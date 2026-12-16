import * as ort from 'qwen-ort/jspi'
import wasm from 'qwen-ort/ort-wasm-simd-threaded.jspi.wasm?url'
import mjs from 'qwen-ort/ort-wasm-simd-threaded.jspi.mjs?url'
import { Tokenizer } from '@huggingface/tokenizers'

import { revision, qwenPath } from '../../../server/qwen-assets'
const base = 'https://huggingface.co' + qwenPath
type Provider = 'webgpu' | 'webnn'
type Message = { role: string; content: string }
type Input = { name: string; dims: (string | number)[] }
let session: ort.InferenceSession, tokenizer: Tokenizer, inputs: Input[], provider: Provider
let cached = 0
const metric = (stats: Record<string, string>) => postMessage({ stats })
const gib = (bytes: number) => (bytes / 2 ** 30).toFixed(2) + ' GiB'

async function load(selected: Provider) {
  provider = selected
  if (typeof WebAssembly.Suspending !== 'function')
    throw Error('Questo modello richiede WebAssembly JSPI.')
  if (!self.caches) throw Error('Cache Storage richiede un contesto sicuro.')
  if (provider === 'webgpu') {
    const adapter = await navigator.gpu?.requestAdapter({ powerPreference: 'high-performance' })
    if (!adapter?.features.has('shader-f16')) throw Error('Serve una GPU WebGPU con shader-f16.')
    const { maxBufferSize, maxStorageBufferBindingSize } = adapter.limits
    const device = await adapter.requestDevice({
      requiredFeatures: adapter.features.has('subgroups')
        ? ['shader-f16', 'subgroups']
        : ['shader-f16'],
      requiredLimits: { maxBufferSize, maxStorageBufferBindingSize },
    })
    ort.env.webgpu.device = device
    metric({
      Adattatore: adapter.info.description || adapter.info.vendor || 'WebGPU',
      'Buffer GPU massimo': gib(maxBufferSize),
    })
  } else if (!navigator.ml) throw Error('WebNN non disponibile nel worker di questo browser.')
  ort.env.wasm.numThreads = 1
  ort.env.wasm.wasmPaths = { wasm, mjs }
  const cache = await caches.open('atlante-qwen-' + revision)
  async function asset(file: string, size?: number) {
    const url = base + file
    let response = await cache.match(url)
    metric({ Fase: (response ? 'Lettura cache · ' : 'Download · ') + file })
    if (!response) {
      const remote = await fetch(import.meta.env.BASE_URL + 'api/model?' + new URLSearchParams({ path: qwenPath + file }))
      if (!remote.ok) throw Error(file + ' · HTTP ' + remote.status)
      await cache.put(url, remote)
      response = await cache.match(url)
    }
    const blob = await response!.blob()
    if (size !== undefined && blob.size !== size) {
      await cache.delete(url)
      throw Error('Dimensione errata: ' + file)
    }
    cached += blob.size
    metric({ 'File modello in cache': gib(cached) })
    return blob
  }
  const manifest = JSON.parse(await (await asset('manifest.json')).text())
  const graph = manifest.graphs.find((g: { file: string }) => g.file === 'model.browser.onnx')
  const size = (file: string) => manifest.files.find((f: { name: string }) => f.name === file).bytes
  const get = (file: string) => asset(file, size(file))
  tokenizer = new Tokenizer(
    JSON.parse(await (await get('tokenizer.json')).text()),
    JSON.parse(await (await get('tokenizer_config.json')).text()),
  )
  const weights = []
  for (const path of graph.externalData) weights.push({ path, data: await get(path) })
  inputs = graph.inputs
  metric({ Fase: 'Compilazione ' + provider.toUpperCase() })
  session = await ort.InferenceSession.create(
    new Uint8Array(await (await get(graph.file)).arrayBuffer()),
    {
      executionProviders: [provider],
      externalData: weights,
      freeDimensionOverrides: { batch_size: 1 },
      preferredOutputLocation: Object.fromEntries(
        graph.outputs.map(({ name }: { name: string }) => [
          name,
          name === 'logits' ? 'cpu' : provider === 'webgpu' ? 'gpu-buffer' : 'ml-tensor',
        ]),
      ),
      extra: { session: { disable_cpu_ep_fallback: '1' } },
    },
  )
  metric({ Backend: provider === 'webgpu' ? 'WebGPU' : 'WebNN', Fase: 'Modello pronto' })
}

function argmax(tensor: ort.Tensor) {
  const values = tensor.data as Uint16Array | Float32Array
  const count = tensor.dims.at(-1)!
  let best = -Infinity,
    token = -1
  for (let i = 0; i < count; i++) {
    const bits = values[values.length - count + i]
    const exponent = (bits >> 10) & 31,
      frac = bits & 1023
    const score =
      values instanceof Uint16Array
        ? (bits & 32768 ? -1 : 1) *
          (exponent === 31
            ? frac
              ? NaN
              : Infinity
            : exponent
              ? 2 ** (exponent - 15) * (1 + frac / 1024)
              : (2 ** -14 * frac) / 1024)
        : bits
    if (score > best) {
      best = score
      token = i
    }
  }
  if (token < 0) throw Error('Logits non validi')
  return token
}
async function generate(messages: Message[], schema: unknown) {
  const text =
    messages
      .map(
        (m, i) =>
          '<|im_start|>' +
          m.role +
          '\n' +
          m.content +
          (i === 0
            ? '\nRestituisci solo un oggetto JSON conforme a ' + JSON.stringify(schema)
            : '') +
          '<|im_end|>\n',
      )
      .join('') + '<|im_start|>assistant\n<think>\n\n</think>\n\n'
  const prompt = tokenizer.encode(text, { add_special_tokens: false }).ids
  const state: Record<string, ort.Tensor> = {}
  for (const input of inputs.filter((i) => i.name.startsWith('past'))) {
    const dims = input.dims.map((d) =>
      typeof d === 'number' ? d : { batch_size: 1, past_sequence_length: 0, kv_cache_dim: 256 }[d],
    )
    state[input.name] = new ort.Tensor(
      'float16',
      new Uint16Array(dims.reduce((a, b) => a * b, 1)),
      dims,
    )
  }
  let offset = 0,
    chunk: number[] = [],
    consumed = 0
  const generated: number[] = [],
    start = performance.now()
  try {
    while (generated.length < 2048) {
      if (consumed < prompt.length) {
        chunk = prompt.slice(consumed, consumed + 32)
        consumed += chunk.length
      }
      const n = chunk.length,
        positions = chunk.map((_, i) => BigInt(offset + i))
      const temporary = {
        input_ids: new ort.Tensor('int64', BigInt64Array.from(chunk, BigInt), [1, n]),
        position_ids: new ort.Tensor(
          'int64',
          BigInt64Array.from([...positions, ...positions, ...positions]),
          [3, 1, n],
        ),
        seqlens_k: new ort.Tensor('int32', Int32Array.of(offset + n - 1), [1]),
        total_sequence_length: new ort.Tensor('int32', Int32Array.of(offset + n), []),
      }
      let out: ort.InferenceSession.OnnxValueMapType
      try {
        out = await session.run({ ...state, ...temporary })
      } finally {
        Object.values(temporary).forEach((t) => t.dispose())
      }
      try {
        for (const name of Object.keys(state)) {
          const key = name.replace(/^past(_key_values)?\./, 'present.')
          state[name].dispose()
          state[name] = out[key]
          delete out[key]
        }
        offset += n
        if (consumed < prompt.length) continue
        const token = argmax(out.logits)
        if (token === 248046 || token === 248044) break
        generated.push(token)
        chunk = [token]
        if (generated.length === 1 || generated.length % 8 === 0) {
          const bytes = Object.values(state).reduce((sum, t) => sum + t.size * 2, 0)
          metric({
            Fase: 'Generazione',
            'Token generati': String(generated.length),
            'Token/s (con prefill)': (
              (1000 * generated.length) /
              (performance.now() - start)
            ).toFixed(1),
            'Stato decoder sul dispositivo': gib(bytes),
          })
        }
      } finally {
        Object.values(out).forEach((t) => t.dispose())
      }
    }
    return tokenizer.decode(generated, { skip_special_tokens: true })
  } finally {
    Object.values(state).forEach((t) => t.dispose())
  }
}
self.onmessage = async ({ data }) => {
  try {
    if (!session) await load(data.provider)
    postMessage({ answer: await generate(data.messages, data.schema) })
  } catch (e) {
    postMessage({ error: String(e) })
  }
}

import React, { useEffect, useRef, useState } from 'react'
import { LGraph, LGraphNode, LGraphCanvas } from 'litegraph.js'
import schema from 'onnx-schema'
import type { onnx as OnnxTypes } from '../../node_modules/onnxruntime-web/lib/onnxjs/ort-schema/protobuf/onnx.js'
const { onnx } = schema
import wasm from '../../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.jsep.wasm?url'
import mjs from '../../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.jsep.mjs?url'

const notes: Record<string, string> = {
  Input: 'Riceve un tensore in ingresso.',
  Output: 'Espone un risultato del grafo.',
  Initializer: 'Fornisce un parametro memorizzato nel modello.',
  MatMul: 'Calcola il prodotto matriciale.',
  Relu: 'Sostituisce i valori negativi con zero.',
  Softmax: 'Normalizza i valori lungo un asse.',
  Conv: 'Applica filtri di convoluzione.',
  Add: 'Somma i tensori elemento per elemento.',
  Mul: 'Moltiplica elemento per elemento.',
  Reshape: 'Cambia la forma conservando i valori.',
  Transpose: 'Permuta gli assi del tensore.',
  Gemm: 'Calcola una trasformazione affine.',
  Gather: 'Seleziona elementi tramite indici.',
  Constant: 'Produce un valore costante.',
}
const demo = onnx.ModelProto.fromObject({
  graph: {
    name: 'Classificatore lineare',
    input: [{ name: 'x' }],
    initializer: [{ name: 'W' }],
    output: [{ name: 'p' }],
    node: [
      { opType: 'MatMul', input: ['x', 'W'], output: ['logits'] },
      { opType: 'Softmax', input: ['logits'], output: ['p'] },
    ],
  },
})
type Item = {
  kind: string
  name: string
  ins: string[]
  outs: string[]
  doc: string
  attrs: string[]
  domain?: string
}
function items(g: OnnxTypes.IGraphProto): Item[] {
  const boundary = (kind: string, name: string): Item => ({
    kind,
    name,
    ins: kind === 'Output' ? [name] : [],
    outs: kind === 'Output' ? [] : [name],
    doc: '',
    attrs: [],
  })
  const weights = new Set((g.initializer || []).map((t) => t.name!))
  return [
    ...(g.input || []).filter((t) => !weights.has(t.name!)).map((t) => boundary('Input', t.name!)),
    ...Array.from(weights, (n) => boundary('Initializer', n)),
    ...(g.node || []).map((n) => ({
      kind: n.opType!,
      name: n.name || n.opType!,
      ins: n.input || [],
      outs: n.output || [],
      doc: n.docString || '',
      domain: n.domain || '',
      attrs: (n.attribute || []).map((a) => a.name!),
    })),
    ...(g.output || []).map((t) => boundary('Output', t.name!)),
  ]
}
const describe = (n: Item) =>
  n.doc ||
  (!n.domain && notes[n.kind]) ||
  `L’operatore ${n.kind} del dominio ${n.domain || 'ONNX'} riceve ${n.ins.filter(Boolean).length} ingressi e produce ${n.outs.filter(Boolean).length} uscite.`
export default function Explorer() {
  const [model, setModel] = useState(demo),
    [selected, select] = useState<Item>(),
    [url, setUrl] = useState(''),
    [status, msg] = useState(''),
    [busy, lock] = useState(false),
    [bytes, save] = useState<Uint8Array>()
  const canvas = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const graph = new LGraph(),
      view = new LGraphCanvas(canvas.current!, graph),
      ports = new Map<string, [LGraphNode, number, number]>(),
      rows: number[] = []
    view.allow_searchbox = false
    const list = items(model.graph!)
    select(list.find((n) => n.ins.length) || list[0])
    for (const item of list) {
      const node = new LGraphNode(item.kind),
        depth = item.ins.reduce((d, s) => Math.max(d, (ports.get(s)?.[2] ?? -1) + 1), 0)
      node.pos = [36 + depth * 235, 70 + (rows[depth] || 0)]
      node.color = '#264c47'
      node.bgcolor = '#182d30'
      item.ins.forEach((s) => node.addInput(s || '—', 0))
      item.outs.forEach((s) => node.addOutput(s || '—', 0))
      node.size = [200, Math.max(60, node.computeSize()[1])]
      rows[depth] = (rows[depth] || 0) + node.size[1] + 72
      node.onSelected = () => select(item)
      graph.add(node)
      item.ins.forEach((s, i) => {
        const p = ports.get(s)
        if (p) p[0].connect(p[1], node, i)
      })
      item.outs.forEach((s, i) => {
        if (s) ports.set(s, [node, i, depth])
      })
    }
    const resize = new ResizeObserver(() =>
      view.resize(
        canvas.current!.parentElement!.clientWidth,
        canvas.current!.parentElement!.clientHeight,
      ),
    )
    resize.observe(canvas.current!.parentElement!)
    return () => {
      resize.disconnect()
      view.stopRendering()
      view.unbindEvents()
      graph.clear()
    }
  }, [model])
  async function load(file?: File) {
    lock(true)
    msg('Caricamento…')
    try {
      let buffer: ArrayBuffer
      if (file) buffer = await file.arrayBuffer()
      else {
        const u = new URL(url)
        if (u.origin !== 'https://huggingface.co')
          throw Error('Inserisci un link HTTPS a huggingface.co')
        if (/GGUF(?:\/|$)/i.test(u.pathname) || /\.gguf$/i.test(u.pathname))
          throw Error('Modello GGUF: apri Console agenti e seleziona Ollama locale. Per WebGPU o WebNN seleziona Browser nella console; il modello ONNX viene scaricato automaticamente.')
        u.pathname = u.pathname.replace('/blob/', '/resolve/')
        const r = await fetch(import.meta.env.BASE_URL + 'api/model?' + new URLSearchParams({ path: u.pathname }))
        if (!r.ok) throw Error((await r.text()) || 'Download HTTP ' + r.status)
        buffer = await r.arrayBuffer()
      }
      const data = new Uint8Array(buffer),
        parsed = onnx.ModelProto.decode(data)
      if (!parsed.graph) throw Error('Grafo ONNX assente')
      save(data)
      setModel(parsed)
      msg('')
    } catch (e) {
      msg(String(e))
    } finally {
      lock(false)
    }
  }
  async function gpu() {
    lock(true)
    msg('Preparazione WebGPU…')
    try {
      const ort = await import('onnxruntime-web/webgpu')
      ort.env.wasm.wasmPaths = { wasm, mjs }
      ort.env.wasm.numThreads = 1
      const session = await ort.InferenceSession.create(bytes!, { executionProviders: ['webgpu'] })
      await session.release()
      msg('Sessione WebGPU creata correttamente.')
    } catch (e) {
      msg(String(e))
    } finally {
      lock(false)
    }
  }
  return (
    <>
      <header>
        <b>◈　Atlante ONNX</b>
        <a href={import.meta.env.BASE_URL + 'harness'}>Console agenti ↗</a>
      </header>
      <main>
        <form
          onSubmit={(e) => {
            e.preventDefault()
            load()
          }}
        >
          <label htmlFor="url">Modello da Hugging Face</label>
          <div className="controls">
            <input
              id="url"
              required
              type="url"
              placeholder="https://huggingface.co/…/resolve/main/model.onnx"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
            />
            <button disabled={busy}>Scarica</button>
            <label className="file">
              Apri file
              <input
                disabled={busy}
                type="file"
                accept=".onnx"
                onChange={(e) => {
                  if (e.target.files?.[0]) load(e.target.files[0])
                  e.target.value = ''
                }}
              />
            </label>
          </div>
        </form>
        <h1>{model.graph?.name || 'Grafo ONNX'}</h1>
        <p>
          {bytes ? 'Modello caricato' : 'Schema di esempio'} · {model.graph?.node?.length} operatori
        </p>
        <section>
          <div className="viewport">
            <canvas ref={canvas} />
          </div>
          <aside>
            <small>ISPETTORE DEL NODO</small>
            <h2>{selected?.kind}</h2>
            <strong>{selected?.name}</strong>
            <p>{selected && describe(selected)}</p>
            {selected &&
              [
                ['Ingressi', selected.ins],
                ['Uscite', selected.outs],
                ['Attributi', selected.attrs],
              ].map(([k, v]) => (
                <div key={String(k)}>
                  <h4>{k}</h4>
                  <code>{(v as string[]).join(', ') || '—'}</code>
                </div>
              ))}
          </aside>
        </section>
        <footer>
          Rotella per zoomare · Trascina lo sfondo per spostarti
          <button disabled={!bytes || busy} onClick={gpu}>
            Verifica WebGPU
          </button>
        </footer>
        <p role="status">{status}</p>
      </main>
    </>
  )
}

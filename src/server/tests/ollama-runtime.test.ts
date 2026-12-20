import assert from 'node:assert/strict'
import test from 'node:test'
import { runAgentLoop, type AgentMessage } from '../harness/runtime/agent-loop.ts'
import { ollamaComplete } from '../harness/runtime/provider.ts'

test('Ollama separa thinking, risposta e tool call e conserva il thinking nel turno successivo', async (context) => {
  const requests: Record<string, unknown>[] = []
  const frames = [
    [
      { message: { role: 'assistant', thinking: 'Verifico ' } },
      { message: { role: 'assistant', thinking: 'il file.' } },
      {
        message: {
          role: 'assistant',
          tool_calls: [{ function: { name: 'read', arguments: { path: 'index.js' } } }],
        },
      },
    ],
    [{ message: { role: 'assistant', content: 'Letto' } }],
  ]
  context.mock.method(globalThis, 'fetch', async (_input, options) => {
    requests.push(JSON.parse(options.body))
    return new Response(
      frames
        .shift()!
        .map((chunk) => JSON.stringify(chunk))
        .join('\n'),
    )
  })
  const thinking: string[] = []
  const answers: string[] = []
  const messages: AgentMessage[] = [{ role: 'user', content: 'Leggi index.js' }]
  await runAgentLoop({
    messages,
    tools: [
      {
        name: 'read',
        description: 'Legge un file',
        parameters: {
          type: 'object',
          properties: { path: { type: 'string' } },
          required: ['path'],
        },
        execute: async ({ path }) => {
          assert.equal(path, 'index.js')
          return 'Contenuto'
        },
      },
    ],
    complete: (current, tools, signal, onDelta) =>
      ollamaComplete('http://ollama.test', 'mock', current, tools, signal, onDelta, (text) =>
        thinking.push(text),
      ),
    emit: (event) => {
      if (event.type === 'stream_delta') answers.push(String(event.text))
    },
  })
  assert.equal(requests[0].think, true)
  assert.deepEqual(thinking, ['Verifico ', 'il file.'])
  assert.deepEqual(answers, ['Letto'])
  const history = requests[1].messages as Array<{
    role: string
    thinking?: string
    content: string
  }>
  assert.equal(history[1].thinking, 'Verifico il file.')
  assert.equal(history[2].content, 'Contenuto')
})

test('una bozza testuale provoca un nuovo tentativo e un errore se il tool richiesto non viene chiamato', async () => {
  const emitted: string[] = []
  let attempts = 0
  await assert.rejects(
    runAgentLoop({
      messages: [{ role: 'user', content: 'Crea un file' }],
      tools: [],
      checkCompletion: (used) =>
        used.some(({ name }) => name === 'write') ? undefined : 'Scrivi il file',
      complete: async () => {
        attempts++
        return { role: 'assistant', content: '{"name":"write","arguments":{"path":"index.js"}}' }
      },
      emit: ({ type }) => emitted.push(type),
    }),
    /Il modello non ha completato le chiamate richieste/,
  )
  assert.equal(attempts, 2)
  assert.equal(emitted.filter((type) => type === 'completion_retry').length, 1)
  assert.ok(!emitted.includes('tool_start'))
})

test('un modello che rifiuta il thinking può comunque rispondere', async (context) => {
  const values: boolean[] = []
  context.mock.method(globalThis, 'fetch', async (_input, options) => {
    const { think } = JSON.parse(options.body)
    values.push(think)
    if (think) return Response.json({ error: 'model does not support thinking' }, { status: 400 })
    return Response.json({ message: { role: 'assistant', content: 'Risposta' } })
  })
  const message = await ollamaComplete(
    'http://ollama.test',
    'mock',
    [],
    [],
    AbortSignal.timeout(1000),
    undefined,
    () => assert.fail('Questo modello non restituisce thinking'),
  )
  assert.deepEqual(values, [true, false])
  assert.equal(message.content, 'Risposta')
})

test('Ollama interrompe una frase ripetuta e riprende mantenendo i risultati dei tool', async (context) => {
  const requestBodies: Array<{ messages: AgentMessage[] }> = []
  const encoder = new TextEncoder()
  let cancelled = false
  let retries = 0
  let display = ''
  context.mock.method(globalThis, 'fetch', async (_input, options) => {
    requestBodies.push(JSON.parse(options.body))
    if (requestBodies.length === 2)
      return Response.json({ message: { role: 'assistant', content: 'File salvato.' } })
    const fragments = ['Il file è ', 'stato salvato. ']
    let index = 0
    return new Response(
      new ReadableStream({
        pull(controller) {
          const content = fragments[index++ % fragments.length]
          controller.enqueue(
            encoder.encode(JSON.stringify({ message: { role: 'assistant', content } }) + '\n'),
          )
        },
        cancel() {
          cancelled = true
        },
      }),
    )
  })

  const messages: AgentMessage[] = [
    { role: 'user', content: 'Salva il file' },
    { role: 'tool', content: 'File scritto', toolName: 'write_file' },
  ]
  const response = await ollamaComplete(
    'http://ollama.test',
    'mock',
    messages,
    [],
    AbortSignal.timeout(1000),
    (text) => {
      display += text
    },
    undefined,
    {
      onRepetition: () => {
        retries++
        display = ''
      },
    },
  )
  assert.equal(cancelled, true)
  assert.equal(retries, 1)
  assert.equal(requestBodies.length, 2)
  assert.equal(requestBodies[1].messages[1].content, 'File scritto')
  assert.match(requestBodies[1].messages[2].content, /senza ripetere operazioni/)
  assert.equal(messages.length, 2)
  assert.equal(response.content, 'File salvato.')
  assert.equal(display, 'File salvato.')
})

test('una seconda ripetizione durante il thinking termina con un errore', async (context) => {
  let requests = 0
  let retries = 0
  context.mock.method(globalThis, 'fetch', async () => {
    requests++
    return Response.json({
      message: { role: 'assistant', thinking: 'Devo verificare il contenuto. '.repeat(7) },
    })
  })
  await assert.rejects(
    ollamaComplete(
      'http://ollama.test',
      'mock',
      [],
      [],
      AbortSignal.timeout(1000),
      undefined,
      () => {},
      {
        onRepetition: () => {
          retries++
        },
      },
    ),
    /ripetizioni consecutive/,
  )
  assert.equal(requests, 2)
  assert.equal(retries, 1)
})

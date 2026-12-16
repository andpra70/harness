import React, { useEffect, useRef, useState } from 'react'
import './console.css'
import Editor from './Editor'
import { infer, releaseEngine } from './inference/client'

type Entry = {
  inference?: string
  messages?: unknown
  schema?: unknown
  approval?: string
  risk?: string
  time?: string
  title: string
  detail?: string
  end?: boolean
  ok?: boolean
  answer?: string
}
export default function Harness() {
  const [executor, setExecutor] = useState('ollama')
  const [metrics, setMetrics] = useState<Record<string, string>>({})
  const browser = executor !== 'ollama'
  useEffect(() => {
    if (!browser) return
    function update() {
      const ram = (navigator as Navigator & { deviceMemory?: number }).deviceMemory
      const heap = (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory
      setMetrics((old) => ({
        ...old,
        'RAM dispositivo (stima)': ram ? ram + ' GiB' : 'non esposta',
        'Heap JS pagina': heap
          ? (heap.usedJSHeapSize / 2 ** 20).toFixed(0) + ' MiB'
          : 'non esposto',
        'VRAM totale / libera': 'non esposta',
      }))
    }
    update()
    const timer = setInterval(update, 2000)
    return () => {
      clearInterval(timer)
      releaseEngine()
    }
  }, [executor])
  const [tab, setTab] = useState('Attività')
  const [model, setModel] = useState('9b'),
    [repo, setRepo] = useState(''),
    [quant, setQuant] = useState('Q4_K_M')
  const [task, setTask] = useState(''),
    [logs, setLogs] = useState<Entry[]>([]),
    [answer, setAnswer] = useState('')
  const [status, setStatus] = useState('Pronto'),
    [busy, setBusy] = useState(false)
  const [pending, setPending] = useState<Entry>(),
    [sending, setSending] = useState(false)
  async function decide(allow: boolean) {
    if (!pending || sending) return
    setSending(true)
    try {
      const response = await fetch(import.meta.env.BASE_URL + 'api/harness/decision', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ approval: pending.approval, allow }),
      })
      if (!response.ok) throw Error(await response.text())
      setPending((current) => (current?.approval === pending.approval ? undefined : current))
    } catch (error) {
      setStatus(String(error))
    } finally {
      setSending(false)
    }
  }
  const controller = useRef<AbortController | null>(null)
  useEffect(() => () => controller.current?.abort(), [])
  async function run(e: React.FormEvent) {
    e.preventDefault()
    const abort = new AbortController()
    controller.current = abort
    setBusy(true)
    setStatus('In esecuzione')
    setAnswer('')
    setLogs([])
    try {
      const response = await fetch(import.meta.env.BASE_URL + 'api/harness', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: abort.signal,
        body: JSON.stringify({
          executor,
          model: browser ? '9b' : model === 'collection' ? repo : model,
          quant,
          task,
        }),
      })
      if (!response.ok) throw Error(await response.text())
      const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader()
      let buffer = '',
        finished = false
      while (true) {
        const { value, done } = await reader.read()
        if (done) break
        const lines = (buffer + value).split('\n')
        buffer = lines.pop()!
        for (const line of lines) {
          const entry: Entry = JSON.parse(line)
          if (entry.inference) {
            setStatus('Inferenza nel browser')
            const text = await infer(
              executor,
              { messages: entry.messages, schema: entry.schema },
              (values) => setMetrics((old) => ({ ...old, ...values })),
              abort.signal,
            )
            const sent = await fetch(import.meta.env.BASE_URL + 'api/harness/generation', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ id: entry.inference, text }),
              signal: abort.signal,
            })
            if (!sent.ok) throw Error(await sent.text())
            setStatus('In esecuzione')
            continue
          }
          if (entry.approval) setPending(entry)
          if (entry.end) {
            finished = true
            setAnswer(entry.answer || '')
            setStatus(entry.ok ? 'Completato' : 'Errore di esecuzione')
          } else setLogs((list) => [...list, entry])
        }
      }
      if (!finished) throw Error('Connessione interrotta.')
    } catch (error) {
      setStatus(abort.signal.aborted ? 'Interrotto' : String(error))
      abort.abort()
    } finally {
      setPending(undefined)
      setBusy(false)
      controller.current = null
    }
  }
  return (
    <div className="console">
      <header>
        <b>◈　Atlante</b>
        <a href={import.meta.env.BASE_URL}>Esploratore ONNX ↗</a>
      </header>
      <main>
        <div className="columns studio">
          <form onSubmit={run}>
            <h1>Chat agente</h1>
            <fieldset disabled={busy}>
              <label>
                Esecutore
                <select
                  value={executor}
                  onChange={(e) => {
                    setMetrics({})
                    setExecutor(e.target.value)
                  }}
                >
                  <option value="ollama">Ollama locale</option>
                  <option value="webgpu">Browser · WebGPU</option>
                  <option value="webnn">Browser · WebNN (sperimentale)</option>
                </select>
              </label>
              {!browser && (
                <>
                  <label>
                    Modello
                    <select value={model} onChange={(e) => setModel(e.target.value)}>
                      <option value="9b">Qwen3.5 · 9B</option>
                      <option value="14b">Qwen3 · 14B</option>
                      <option value="collection">Collezione Qwen4</option>
                    </select>
                  </label>
                  {model === 'collection' && (
                    <label>
                      Repository GGUF
                      <input
                        required
                        value={repo}
                        placeholder="huihui-ai/…"
                        onChange={(e) => setRepo(e.target.value)}
                      />
                    </label>
                  )}
                  <label>
                    Quantizzazione
                    <input required value={quant} onChange={(e) => setQuant(e.target.value)} />
                  </label>
                </>
              )}
              <label>
                Richiesta
                <textarea
                  required
                  rows={2}
                  placeholder="Esamina il progetto e spiegami come avviarlo"
                  value={task}
                  onChange={(e) => setTask(e.target.value)}
                />
              </label>
            </fieldset>
            {browser && (
              <div className="engine-stats">
                <strong>Qwen3.5 · 9B INT4</strong>
                <p>
                  Primo avvio · circa 5,14 GB. I file vengono conservati nella cache di questo
                  browser.
                </p>
                <dl>
                  {Object.entries(metrics).map(([label, value]) => (
                    <div key={label}>
                      <dt>{label}</dt>
                      <dd>{value}</dd>
                    </div>
                  ))}
                </dl>
              </div>
            )}
            {busy ? (
              <button type="button" onClick={() => controller.current?.abort()}>
                Interrompi
              </button>
            ) : (
              <button disabled={!task.trim()}>Avvia esecuzione →</button>
            )}
            {answer && (
              <div className="result">
                <h2>Risposta finale</h2>
                <pre>{answer}</pre>
              </div>
            )}
          </form>
          <article>
            <div className="loghead">
              <h2>Attività</h2>
              <output>{pending ? 'In attesa di permesso' : status}</output>
            </div>
            {pending && (
              <div
                className="permission"
                role="group"
                aria-label="Autorizzazione MCP"
                data-risk={pending.risk}
              >
                <strong>{pending.title}</strong>
                <pre>{pending.detail}</pre>
                <div>
                  <button disabled={sending} onClick={() => decide(true)}>
                    Consenti una volta
                  </button>
                  <button disabled={sending} onClick={() => decide(false)}>
                    Nega e interrompi
                  </button>
                </div>
              </div>
            )}
            <nav aria-label="Viste della console" className="view-tabs">
              {['Attività', 'Editor'].map((view) => (
                <button key={view} aria-pressed={tab === view} onClick={() => setTab(view)}>
                  {view}
                </button>
              ))}
            </nav>
            <div hidden={tab !== 'Editor'}>
              <Editor />
            </div>
            <div hidden={tab !== 'Attività'}>
              {logs.length === 0 ? (
                <p>Qui appariranno le chiamate agli strumenti e i messaggi degli agenti.</p>
              ) : (
                <ol>
                  {logs.map((l, i) => (
                    <li key={i} data-risk={l.risk}>
                      <time>{l.time}</time>
                      {l.detail ? (
                        <details>
                          <summary>{l.title}</summary>
                          <pre>{l.detail}</pre>
                        </details>
                      ) : (
                        <span>{l.title}</span>
                      )}
                    </li>
                  ))}
                </ol>
              )}
            </div>
          </article>
        </div>
      </main>
    </div>
  )
}

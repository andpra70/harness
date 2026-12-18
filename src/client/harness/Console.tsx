import React, { useEffect, useRef, useState } from 'react'
import './console.css'
import Editor from './Editor'
import Terminal from './Terminal'
import FileTree from './FileTree'

type Entry = {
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
  const [models, setModels] = useState<string[]>([])
  const [model, setModel] = useState('')
  const [task, setTask] = useState('')
  const [logs, setLogs] = useState<Entry[]>([])
  const [answer, setAnswer] = useState('')
  const [status, setStatus] = useState('Pronto')
  const [busy, setBusy] = useState(false)
  const [pending, setPending] = useState<Entry>()
  const [approvals, setApprovals] = useState<Entry[]>([])
  const [sending, setSending] = useState(false)
  const [terminalOpened, setTerminalOpened] = useState(false)
  const [rightTab, setRightTab] = useState<'log' | 'terminal' | 'settings'>('log')
  const [ollamaUrl, setOllamaUrl] = useState('http://127.0.0.1:11434')
  const [settingsStatus, setSettingsStatus] = useState('')
  const [leftWidth, setLeftWidth] = useState(244)
  const [rightWidth, setRightWidth] = useState(390)
  const controller = useRef<AbortController | null>(null)
  async function loadModels(endpoint = ollamaUrl) {
    setOllamaUrl(endpoint)
    const response = await fetch(import.meta.env.BASE_URL + 'api/harness/models')
    if (!response.ok) throw Error(await response.text())
    const data = await response.json()
    const names = data.models?.map((item: { name: string }) => item.name) || []
    setModels(names)
    setModel((current) =>
      names.includes(current)
        ? current
        : names.find((name: string) => name === 'llama3.2') || names[0] || '',
    )
  }
  useEffect(() => {
    fetch(import.meta.env.BASE_URL + 'api/harness/settings')
      .then((r) => r.json())
      .then((data) => {
        setOllamaUrl(data.ollamaUrl)
        return loadModels(data.ollamaUrl)
      })
      .catch(() => setStatus('Ollama non disponibile'))
  }, [])
  useEffect(() => () => controller.current?.abort(), [])
  async function decide(approval: string, allow: boolean) {
    if (sending) return
    setSending(true)
    try {
      const response = await fetch(import.meta.env.BASE_URL + 'api/harness/decision', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ approval, allow }),
      })
      if (!response.ok) throw Error(await response.text())
      setPending((current) => (current?.approval === approval ? undefined : current))
      setApprovals((current) => current.filter((entry) => entry.approval !== approval))
    } catch (error) {
      setStatus(String(error))
    } finally {
      setSending(false)
    }
  }
  async function saveSettings(e: React.FormEvent) {
    e.preventDefault()
    setSettingsStatus('Salvataggio e verifica…')
    try {
      const saved = await fetch(import.meta.env.BASE_URL + 'api/harness/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ollamaUrl }),
      })
      if (!saved.ok) throw Error(await saved.text())
      const data = await saved.json()
      setOllamaUrl(data.ollamaUrl)
      await loadModels(data.ollamaUrl)
      setSettingsStatus('Connessione riuscita')
    } catch (error) {
      setSettingsStatus('Connessione non riuscita: ' + String(error))
    }
  }
  async function run(e: React.FormEvent) {
    e.preventDefault()
    setRightTab('log')
    if (!model) {
      setStatus('Installa almeno un modello in Ollama')
      return
    }
    const abort = new AbortController()
    controller.current = abort
    setBusy(true)
    setStatus('In esecuzione')
    setAnswer('')
    setLogs([])
    setApprovals([])
    try {
      const response = await fetch(import.meta.env.BASE_URL + 'api/harness', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: abort.signal,
        body: JSON.stringify({ model, task, ollamaUrl }),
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
          if (!line) continue
          const entry: Entry = JSON.parse(line)
          if (entry.approval) {
            setPending(entry)
            setApprovals((current) => [...current, entry])
            setRightTab('log')
          }
          if (entry.end) {
            finished = true
            setAnswer(entry.answer || '')
            setStatus(entry.ok ? 'Completato' : 'Errore')
          } else setLogs((old) => [...old, entry])
        }
      }
      if (!finished) throw Error('Connessione interrotta.')
    } catch (error) {
      setStatus(abort.signal.aborted ? 'Interrotto' : String(error))
      abort.abort()
    } finally {
      setPending(undefined)
      setApprovals([])
      setBusy(false)
      controller.current = null
    }
  }
  function resize(edge: 'left' | 'right', event: React.PointerEvent) {
    event.preventDefault()
    const move = (current: PointerEvent) =>
      edge === 'left'
        ? setLeftWidth(
            Math.max(
              190,
              Math.min(420, Math.min(current.clientX, window.innerWidth - rightWidth - 260)),
            ),
          )
        : setRightWidth(
            Math.max(
              300,
              Math.min(
                560,
                Math.min(window.innerWidth - current.clientX, window.innerWidth - leftWidth - 260),
              ),
            ),
          )
    const stop = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', stop)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', stop)
  }
  const workspaceStyle = {
    '--left-width': `${leftWidth}px`,
    '--right-width': `${rightWidth}px`,
  } as React.CSSProperties
  return (
    <div className="console">
      <header className="topbar">
        <b className="brand">◈ Atlante</b>
        <nav className="topnav">
          <button aria-pressed={rightTab === 'log'} onClick={() => setRightTab('log')}>
            Progetto
          </button>
          <button>Sessione</button>
          <button>Modello</button>
          <button
            aria-pressed={rightTab === 'terminal'}
            onClick={() => {
              setTerminalOpened(true)
              setRightTab('terminal')
            }}
          >
            TERMINALE
          </button>
          <button aria-pressed={rightTab === 'settings'} onClick={() => setRightTab('settings')}>
            SETTINGS
          </button>
        </nav>
        <span className="connection">
          <i /> localhost · {status}
        </span>
      </header>
      <main className="workspace" style={workspaceStyle} hidden={rightTab !== 'log'}>
        <aside className="left-rail">
          <div className="activity-bar">
            <button title="Explorer" className="active">
              ▤
            </button>
            <button title="Ricerca">⌕</button>
            <button title="Controllo sorgente">⑂</button>
          </div>
          <div className="files-panel">
            <FileTree />
          </div>
          <div
            className="column-resizer left-resizer"
            onPointerDown={(event) => resize('left', event)}
          />
        </aside>
        <section className="editor-panel">
          <div className="panel-title">
            <span>EDITOR</span>
            <small>Monaco</small>
          </div>
          <Editor />
        </section>
        <aside className="right-rail">
          <section className="right-tools">
            <nav className="right-tabs">
              <button
                className={rightTab === 'log' ? 'active' : ''}
                onClick={() => setRightTab('log')}
              >
                LOG OPERAZIONI
              </button>
            </nav>
            <div className="right-tab-content">
              <article className="activity-panel" hidden={rightTab !== 'log'}>
                <div className="loghead">
                  <h2>OPERAZIONI</h2>
                  <output>{pending ? 'Autorizzazione richiesta' : status}</output>
                </div>
                {logs.length === 0 ? (
                  <p>Nessuna operazione nella sessione.</p>
                ) : (
                  <ol>
                    {logs.map((entry, index) => (
                      <li key={index}>
                        <time>{entry.time}</time>
                        {entry.detail ? (
                          <details open>
                            <summary>{entry.title}</summary>
                            <pre>{entry.detail}</pre>
                          </details>
                        ) : (
                          <span>{entry.title}</span>
                        )}
                        {entry.approval &&
                          approvals.some((item) => item.approval === entry.approval) && (
                            <div className="permission">
                              <strong>Autorizza questa operazione · {entry.risk}</strong>
                              <div>
                                <button
                                  disabled={sending}
                                  onClick={() => decide(entry.approval!, true)}
                                >
                                  Consenti
                                </button>
                                <button
                                  disabled={sending}
                                  onClick={() => decide(entry.approval!, false)}
                                >
                                  Nega
                                </button>
                              </div>
                            </div>
                          )}
                      </li>
                    ))}
                  </ol>
                )}
                {answer && (
                  <div className="result">
                    <h2>Risposta AI</h2>
                    <pre>{answer}</pre>
                  </div>
                )}
              </article>
            </div>
          </section>
          <form className="ai-chat" onSubmit={run}>
            <div className="panel-title">
              <span>CHAT AI</span>
              <small>{model || 'nessun modello'}</small>
            </div>
            <fieldset disabled={busy}>
              <select required value={model} onChange={(e) => setModel(e.target.value)}>
                <option value="" disabled>
                  Seleziona modello Ollama
                </option>
                {models.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </select>
              <textarea
                required
                value={task}
                onChange={(e) => setTask(e.target.value)}
                placeholder="Chiedi qualcosa al progetto…"
              />
            </fieldset>
            {models.length === 0 && (
              <p className="model-warning">
                Avvia Ollama e installa un modello con <code>ollama pull nome-modello</code>.
              </p>
            )}
            {busy ? (
              <button type="button" onClick={() => controller.current?.abort()}>
                Interrompi
              </button>
            ) : (
              <button disabled={!task.trim() || !model}>Invia richiesta</button>
            )}
          </form>
          <div
            className="column-resizer right-resizer"
            onPointerDown={(event) => resize('right', event)}
          />
        </aside>
      </main>
      <div className="fullscreen-terminal" hidden={rightTab !== 'terminal'}>
        {terminalOpened && <Terminal active={rightTab === 'terminal'} />}
      </div>
      <section className="fullscreen-settings" hidden={rightTab !== 'settings'}>
        <form onSubmit={saveSettings}>
          <h1>Connessione Ollama</h1>
          <p>Indirizzo del server Ollama usato per elenco modelli e chat.</p>
          <label htmlFor="ollama-url">Indirizzo e porta</label>
          <input
            id="ollama-url"
            type="url"
            required
            value={ollamaUrl}
            onChange={(event) => setOllamaUrl(event.target.value)}
            placeholder="http://127.0.0.1:11434"
          />
          <small>Locale: http://127.0.0.1:11434 · Docker: http://127.0.0.1:11434</small>
          <button type="submit">Salva e verifica</button>
          <output>{settingsStatus}</output>
          <h2>Modelli disponibili</h2>
          {models.length ? (
            <ul>
              {models.map((name) => (
                <li key={name}>{name}</li>
              ))}
            </ul>
          ) : (
            <p>Nessun modello rilevato.</p>
          )}
        </form>
      </section>
    </div>
  )
}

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
function readableDetail(detail: string) {
  try {
    const value = JSON.parse(detail)
    if (!value || typeof value !== 'object' || Array.isArray(value)) return detail
    return Object.entries(value)
      .map(([key, item]) => `${key}: ${typeof item === 'string' ? item : JSON.stringify(item, null, 2)}`)
      .join('\n')
  } catch {
    return detail
  }
}
function operationTitle(title: string) {
  return title
    .replace(/^Agente /, '')
    .replace(/ · MCP /, ' · ')
    .replace(/ · autorizzazione richiesta/, ' · In attesa di approvazione')
    .replace(/ · autorizzata/, ' · Approvata')
    .replace(/ · negata/, ' · Negata')
}
function fileChange(detail = '') {
  const marker = '\n@@FILE_SUMMARY@@ '
  const index = detail.indexOf(marker)
  if (index < 0) return undefined
  try {
    return JSON.parse(detail.slice(index + marker.length)) as {
      path: string
      added: number
      removed: number
    }
  } catch {
    return undefined
  }
}
type SessionSummary = { id: string; title: string; updatedAt: string }
type SessionData = {
  id: string
  turns: Array<{ user: string; assistant: string; operations?: Entry[] }>
}
const UI_STATE_KEY = 'atlante.ui-state.v1'
function readUiState() {
  try {
    return JSON.parse(localStorage.getItem(UI_STATE_KEY) || '{}') as Record<string, unknown>
  } catch {
    return {}
  }
}
export default function Harness() {
  const [savedUi] = useState(readUiState)
  const [models, setModels] = useState<string[]>([])
  const [model, setModel] = useState(typeof savedUi.model === 'string' ? savedUi.model : '')
  const [agents, setAgents] = useState<Record<string, { model: string; skill: string }>>({})
  const [agentsStatus, setAgentsStatus] = useState('')
  const [task, setTask] = useState(typeof savedUi.task === 'string' ? savedUi.task : '')
  const [selectedAgent, setSelectedAgent] = useState(typeof savedUi.selectedAgent === 'string' ? savedUi.selectedAgent : '')
  const taskInput = useRef<HTMLTextAreaElement>(null)
  const [logs, setLogs] = useState<Entry[]>([])
  const [answer, setAnswer] = useState('')
  const [status, setStatus] = useState('Pronto')
  const [busy, setBusy] = useState(false)
  const [pending, setPending] = useState<Entry>()
  const [approvals, setApprovals] = useState<Entry[]>([])
  const [sending, setSending] = useState(false)
  const [terminalOpened, setTerminalOpened] = useState(false)
  const [rightTab, setRightTab] = useState<'log' | 'terminal' | 'settings' | 'agents'>(
    ['log', 'terminal', 'settings', 'agents'].includes(String(savedUi.rightTab)) ? savedUi.rightTab as 'log' | 'terminal' | 'settings' | 'agents' : 'log',
  )
  const [ollamaUrl, setOllamaUrl] = useState('http://127.0.0.1:11434')
  const [settingsStatus, setSettingsStatus] = useState('')
  const [sessions, setSessions] = useState<SessionSummary[]>([])
  const [sessionId, setSessionId] = useState(typeof savedUi.sessionId === 'string' ? savedUi.sessionId : '')
  const [leftWidth, setLeftWidth] = useState(typeof savedUi.leftWidth === 'number' ? savedUi.leftWidth : 244)
  const [rightWidth, setRightWidth] = useState(typeof savedUi.rightWidth === 'number' ? savedUi.rightWidth : 390)
  const controller = useRef<AbortController | null>(null)
  const logBottom = useRef<HTMLDivElement>(null)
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
  useEffect(() => {
    fetch(import.meta.env.BASE_URL + 'api/harness/agents')
      .then(async (response) => {
        if (!response.ok) throw Error(await response.text())
        return response.json()
      })
      .then(setAgents)
      .catch((error) => setAgentsStatus(String(error)))
  }, [])
  async function saveAgents() {
    setAgentsStatus('Salvataggio…')
    try {
      const response = await fetch(import.meta.env.BASE_URL + 'api/harness/agents', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ agents }),
      })
      if (!response.ok) throw Error(await response.text())
      setAgents(await response.json())
      setAgentsStatus('Configurazione salvata')
    } catch (error) {
      setAgentsStatus('Salvataggio non riuscito: ' + String(error))
    }
  }
  async function loadSession(id: string) {
    const response = await fetch(import.meta.env.BASE_URL + 'api/harness/sessions/' + id)
    if (!response.ok) throw Error(await response.text())
    const session: SessionData = await response.json()
    setSessionId(session.id)
    setLogs(
      session.turns.flatMap((turn) => [
        { title: 'Richiesta · ' + turn.user },
        ...(turn.operations || []),
        ...(turn.assistant ? [{ title: 'Risposta AI', detail: turn.assistant }] : []),
      ]),
    )
    setAnswer('')
  }
  async function refreshSessions() {
    const response = await fetch(import.meta.env.BASE_URL + 'api/harness/sessions')
    if (!response.ok) throw Error(await response.text())
    const items: SessionSummary[] = await response.json()
    setSessions(items)
    return items
  }
  async function createSession() {
    const response = await fetch(import.meta.env.BASE_URL + 'api/harness/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    })
    if (!response.ok) throw Error(await response.text())
    const session = await response.json()
    setSessions((current) => [session, ...current])
    await loadSession(session.id)
  }
  async function deleteCurrentSession() {
    if (!sessionId || busy) return
    const response = await fetch(import.meta.env.BASE_URL + 'api/harness/sessions/' + sessionId, {
      method: 'DELETE',
    })
    if (!response.ok) {
      setStatus(await response.text())
      return
    }
    const remaining = await refreshSessions()
    if (remaining.length) await loadSession(remaining[0].id)
    else await createSession()
  }
  useEffect(() => {
    let active = true
    void (async () => {
      try {
        const items = await refreshSessions()
        if (!active) return
        const preferred = items.find((item) => item.id === savedUi.sessionId)
        if (preferred) await loadSession(preferred.id)
        else if (items.length) await loadSession(items[0].id)
        else await createSession()
      } catch (error) {
        if (active) setStatus('Sessioni non disponibili: ' + String(error))
      }
    })()
    return () => {
      active = false
    }
  }, [])
  useEffect(() => {
    localStorage.setItem(UI_STATE_KEY, JSON.stringify({
      model, task, selectedAgent, rightTab, sessionId, leftWidth, rightWidth,
      terminalOpened,
    }))
  }, [model, task, selectedAgent, rightTab, sessionId, leftWidth, rightWidth, terminalOpened])
  useEffect(() => () => controller.current?.abort(), [])
  useEffect(() => {
    if (rightTab === 'log') logBottom.current?.scrollIntoView({ block: 'end' })
  }, [logs, approvals, answer, rightTab])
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
    if (!sessionId) {
      setStatus('Crea o seleziona una sessione')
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
        body: JSON.stringify({ model, task, ollamaUrl, sessionId, agent: selectedAgent }),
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
      if (sessionId) {
        await loadSession(sessionId).catch(() => {})
        await refreshSessions().catch(() => {})
      }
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
          <label className="session-switcher">
            <span>Sessione</span>
            <select
              value={sessionId}
              disabled={busy}
              onChange={(event) => void loadSession(event.target.value)}
            >
              {sessions.map((session) => (
                <option key={session.id} value={session.id}>
                  {session.title}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            disabled={busy}
            onClick={() => void createSession()}
            title="Nuova sessione"
          >
            +
          </button>
          <button
            aria-pressed={rightTab === 'agents'}
            onClick={() => setRightTab('agents')}
          >
            Modello
          </button>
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
                  <div><h2>OPERAZIONI</h2><output>{pending ? 'Autorizzazione richiesta' : status}</output></div>
                  <button className="delete-session" type="button" disabled={busy || !sessionId} onClick={() => void deleteCurrentSession()} title="Elimina sessione" aria-label="Elimina sessione">🗑</button>
                </div>
                {logs.length === 0 ? (
                  <p>Nessuna operazione nella sessione.</p>
                ) : (
                  <ol className="operation-list">
                    {logs.map((entry, index) => {
                      const change = fileChange(entry.detail)
                      if (change) return null
                      const followingChanges = logs
                        .slice(index)
                        .map((item) => fileChange(item.detail))
                        .filter((item): item is NonNullable<typeof item> => Boolean(item))
                      const firstChangeIndex = logs.findIndex((item) => Boolean(fileChange(item.detail)))
                      if (index === firstChangeIndex && followingChanges.length)
                        return (
                          <li className="operation-card files-summary-card" key="files-summary">
                            <div className="files-summary-heading"><span>▧</span><div><strong>Edited {followingChanges.length} {followingChanges.length === 1 ? 'file' : 'files'}</strong><small>+{followingChanges.reduce((sum, item) => sum + item.added, 0)} <i>−{followingChanges.reduce((sum, item) => sum + item.removed, 0)}</i></small></div></div>
                            <ul>{followingChanges.map((item) => <li key={item.path}><span>{item.path}</span><small>+{item.added} <i>−{item.removed}</i></small></li>)}</ul>
                          </li>
                        )
                      return (
                      <li
                        key={index}
                        aria-label={operationTitle(entry.title)}
                        className={
                          entry.approval && entry.approval === pending?.approval
                            ? 'operation-card approval-required'
                            : 'operation-card'
                        }
                      >
                        <div className="operation-heading">
                          <span className="operation-icon">{entry.title.startsWith('Richiesta') ? '↗' : entry.title.startsWith('Risposta') ? '✦' : '•'}</span>
                          <span className="operation-title">{operationTitle(entry.title)}</span>
                          {entry.time && <time>{entry.time}</time>}
                        </div>
                        {entry.detail && !change && <pre className="operation-detail">{readableDetail(entry.detail)}</pre>}
                        {entry.approval && entry.approval === pending?.approval && (
                            <div className="permission-actions" aria-label="Autorizza operazione">
                              <button
                                className="approve-action"
                                type="button"
                                disabled={sending}
                                onClick={() => decide(entry.approval!, true)}
                                aria-label="Consenti operazione"
                                title="Consenti"
                              >
                                Approva
                              </button>
                              <button
                                className="deny-action"
                                type="button"
                                disabled={sending}
                                onClick={() => decide(entry.approval!, false)}
                                aria-label="Nega operazione"
                                title="Nega"
                              >
                                Nega
                              </button>
                            </div>
                          )}
                      </li>
                      )
                    })}
                  </ol>
                )}
                {answer && (
                  <div className="result">
                    <h2>Risposta AI</h2>
                    <pre>{answer}</pre>
                  </div>
                )}
                <div ref={logBottom} />
              </article>
            </div>
          </section>
          <form className="ai-chat" onSubmit={run}>
            <div className="chat-caption">
              <span>CHAT AI</span>
              <label className="chat-selectors">
                <select aria-label="Agente" value={selectedAgent} disabled={busy} onChange={(event) => setSelectedAgent(event.target.value)}>
                  <option value="">Multiagente</option>
                  {['analyst', 'planner', 'developer', 'tester', 'deployer', 'security'].map((name) => <option key={name} value={name}>{name}</option>)}
                </select>
                <select aria-label="Modello Ollama" required value={model} disabled={busy} onChange={(event) => setModel(event.target.value)}>
                  <option value="" disabled>Modello</option>
                  {models.map((name) => <option key={name} value={name}>{name}</option>)}
                </select>
              </label>
            </div>
            <div className="chat-composer">
              <textarea
                ref={taskInput}
                rows={5}
                required
                disabled={busy}
                value={task}
                onChange={(e) => setTask(e.target.value)}
                placeholder="Chiedi qualcosa al progetto…"
              />
              {busy ? (
                <button
                  className="chat-send chat-stop"
                  type="button"
                  onClick={() => controller.current?.abort()}
                  aria-label="Interrompi richiesta"
                  title="Interrompi"
                >
                  ■
                </button>
              ) : (
                <button
                  className="chat-send"
                  type="submit"
                  disabled={!task.trim() || !model || !sessionId}
                  aria-label="Invia messaggio"
                  title="Invia"
                >
                  ↑
                </button>
              )}
            </div>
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
      <section className="fullscreen-settings agents-settings" hidden={rightTab !== 'agents'}>
        <form onSubmit={(event) => { event.preventDefault(); void saveAgents() }}>
          <h1>Agenti e skill</h1>
          <p>Assegna un modello Ollama e una skill indipendente a ogni fase.</p>
          {(['analyst', 'planner', 'developer', 'tester', 'deployer', 'security'] as const).map((role) => (
            <fieldset className="agent-card" key={role}>
              <legend>{role}</legend>
              <label htmlFor={'agent-model-' + role}>Modello Ollama</label>
              <select
                id={'agent-model-' + role}
                value={agents[role]?.model || model}
                onChange={(event) => setAgents((current) => ({
                  ...current,
                  [role]: { ...current[role], model: event.target.value, skill: current[role]?.skill || '' },
                }))}
              >
                {models.map((name) => <option key={name} value={name}>{name}</option>)}
              </select>
              <label htmlFor={'agent-skill-' + role}>Skill Markdown</label>
              <textarea
                id={'agent-skill-' + role}
                rows={5}
                value={agents[role]?.skill || ''}
                onChange={(event) => setAgents((current) => ({
                  ...current,
                  [role]: { model: current[role]?.model || model, skill: event.target.value },
                }))}
                placeholder={'Istruzioni specifiche per ' + role}
              />
            </fieldset>
          ))}
          <button type="submit">Salva agenti</button>
          <output>{agentsStatus}</output>
        </form>
      </section>
    </div>
  )
}

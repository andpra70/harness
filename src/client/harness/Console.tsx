import React, { useEffect, useRef, useState } from 'react'
import './console.css'
import Editor from './Editor'
import Terminal from './Terminal'
import FileTree from './FileTree'

type Entry = {
  approval?: string
  manualBrowser?: boolean
  risk?: string
  time?: string
  title: string
  detail?: string
  end?: boolean
  ok?: boolean
  answer?: string
  delta?: string
  thinkingDelta?: string
  resetAnswer?: boolean
  operationId?: string
  done?: boolean
  failed?: boolean
  context?: { tokens: number; windowTokens: number; compacted?: boolean }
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
function isTechnicalEntry(title: string) {
  return /^(?:Agente · (?:avvio|arresto|completato)|Turno ·|Modello ·|Contesto ·|Evento ·|Risultato ·|Prompt Ollama|Risposta Ollama|Piano ·|Progetto · pianificazione)/i.test(
    title,
  )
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
type SkillSummary = { name: string; description: string }
type SessionSummary = { id: string; title: string; updatedAt: string }
type SessionData = {
  id: string
  turns: Array<{ user: string; assistant: string; thinking?: string; operations?: Entry[] }>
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
  const [skills, setSkills] = useState<SkillSummary[]>([])
  const [model, setModel] = useState(typeof savedUi.model === 'string' ? savedUi.model : '')
  const [task, setTask] = useState(typeof savedUi.task === 'string' ? savedUi.task : '')
  const taskInput = useRef<HTMLTextAreaElement>(null)
  const [logs, setLogs] = useState<Entry[]>([])
  const [answer, setAnswer] = useState('')
  const [thinking, setThinking] = useState('')
  const [contextTokens, setContextTokens] = useState(0)
  const [contextWindowTokens, setContextWindowTokens] = useState(30000)
  const [compactionQueued, setCompactionQueued] = useState(false)
  const [status, setStatus] = useState('Pronto')
  const [busy, setBusy] = useState(false)
  const [deletingSession, setDeletingSession] = useState(false)
  const [pending, setPending] = useState<Entry>()
  const [approvals, setApprovals] = useState<Entry[]>([])
  const [sending, setSending] = useState(false)
  const [terminalOpened, setTerminalOpened] = useState(false)
  const [rightTab, setRightTab] = useState<'log' | 'terminal' | 'settings'>(
    ['log', 'terminal', 'settings'].includes(String(savedUi.rightTab)) ? savedUi.rightTab as 'log' | 'terminal' | 'settings' : 'log',
  )
  const [ollamaUrl, setOllamaUrl] = useState('http://127.0.0.1:11434')
  const [ollamaThinking, setOllamaThinking] = useState(true)
  const [settingsStatus, setSettingsStatus] = useState('')
  const [sessions, setSessions] = useState<SessionSummary[]>([])
  const [sessionId, setSessionId] = useState(typeof savedUi.sessionId === 'string' ? savedUi.sessionId : '')
  const [leftWidth, setLeftWidth] = useState(typeof savedUi.leftWidth === 'number' ? savedUi.leftWidth : 244)
  const [rightWidth, setRightWidth] = useState(typeof savedUi.rightWidth === 'number' ? savedUi.rightWidth : 390)
  const controller = useRef<AbortController | null>(null)
  const logBottom = useRef<HTMLDivElement>(null)
  const pendingAnswerDelta = useRef('')
  const answerFrame = useRef<number | null>(null)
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
        setOllamaThinking(data.ollamaThinking !== false)
        return loadModels(data.ollamaUrl)
      })
      .catch(() => setStatus('Ollama non disponibile'))
  }, [])
  useEffect(() => {
    fetch(import.meta.env.BASE_URL + 'api/harness/skills')
      .then(async (response) => {
        if (response.ok) setSkills(await response.json())
      })
      .catch(() => {})
  }, [])
  async function loadSession(id: string) {
    const response = await fetch(import.meta.env.BASE_URL + 'api/harness/sessions/' + id)
    if (!response.ok) throw Error(await response.text())
    const session: SessionData = await response.json()
    setSessionId(session.id)
    setLogs(
      session.turns.flatMap((turn) => [
        { title: 'Richiesta · ' + turn.user },
        ...(turn.thinking ? [{ title: 'Thinking di Ollama', detail: turn.thinking }] : []),
        ...(turn.operations || []),
        ...(turn.assistant ? [{ title: 'Risposta AI', detail: turn.assistant }] : []),
      ]),
    )
    setAnswer('')
    setThinking('')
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
  async function removeSession() {
    const session = sessions.find(({ id }) => id === sessionId)
    if (!session || busy || deletingSession) return
    if (!window.confirm(`Eliminare definitivamente la sessione “${session.title}” e il suo log?`)) return
    setDeletingSession(true)
    try {
      const response = await fetch(import.meta.env.BASE_URL + 'api/harness/sessions/' + session.id, {
        method: 'DELETE',
      })
      if (!response.ok) throw Error(await response.text())
      setSessions((current) => current.filter(({ id }) => id !== session.id))
      setSessionId('')
      setLogs([])
      setAnswer('')
      setThinking('')
      const remaining = await refreshSessions()
      if (remaining.length) await loadSession(remaining[0].id)
      setStatus('Sessione eliminata')
    } catch (error) {
      setStatus('Errore nelle sessioni: ' + String(error))
    } finally {
      setDeletingSession(false)
    }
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
      model, task, rightTab, sessionId, leftWidth, rightWidth,
      terminalOpened,
    }))
  }, [model, task, rightTab, sessionId, leftWidth, rightWidth, terminalOpened])
  useEffect(() => () => controller.current?.abort(), [])
  useEffect(() => {
    if (rightTab === 'log') logBottom.current?.scrollIntoView({ block: 'end' })
  }, [logs, approvals, thinking, rightTab])
  function flushAnswerDelta() {
    if (answerFrame.current !== null) cancelAnimationFrame(answerFrame.current)
    answerFrame.current = null
    const delta = pendingAnswerDelta.current
    pendingAnswerDelta.current = ''
    if (delta) setAnswer((current) => current + delta)
  }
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
        body: JSON.stringify({ ollamaUrl, ollamaThinking }),
      })
      if (!saved.ok) throw Error(await saved.text())
      const data = await saved.json()
      setOllamaUrl(data.ollamaUrl)
      setOllamaThinking(data.ollamaThinking !== false)
      try {
        await loadModels(data.ollamaUrl)
        setSettingsStatus('Impostazioni salvate · Connessione riuscita')
      } catch {
        setSettingsStatus('Impostazioni salvate · Ollama non disponibile')
      }
    } catch (error) {
      setSettingsStatus('Salvataggio non riuscito: ' + String(error))
    }
  }
  async function compactContext() {
    if (!busy || !sessionId || compactionQueued) return
    setCompactionQueued(true)
    try {
      const response = await fetch(import.meta.env.BASE_URL + 'api/harness/compact', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId }),
      })
      if (!response.ok) throw Error(await response.text())
      setStatus('Compattazione in coda')
    } catch (error) {
      setCompactionQueued(false)
      setStatus(String(error))
    }
  }
  async function run(e: React.FormEvent) {
    e.preventDefault()
    setRightTab('log')
    if (!model) {
      setStatus('Installa almeno un modello in Ollama')
      return
    }
    if (deletingSession) return
    if (!sessionId) {
      setStatus('Crea o seleziona una sessione')
      return
    }
    const abort = new AbortController()
    controller.current = abort
    setBusy(true)
    setStatus('In esecuzione')
    setAnswer('')
    setThinking('')
    pendingAnswerDelta.current = ''
    if (answerFrame.current !== null) cancelAnimationFrame(answerFrame.current)
    answerFrame.current = null
    setContextTokens(0)
    setCompactionQueued(false)
    setLogs([])
    setApprovals([])
    try {
      const response = await fetch(import.meta.env.BASE_URL + 'api/harness', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: abort.signal,
        body: JSON.stringify({ model, task, ollamaUrl, sessionId }),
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
          if (entry.operationId && typeof entry.done === 'boolean') {
            setLogs((current) =>
              current.map((item) =>
                item.operationId === entry.operationId
                  ? {
                      ...item,
                      done: entry.done,
                      failed: entry.failed,
                      detail: entry.detail || item.detail,
                    }
                  : item,
              ),
            )
            continue
          }
          if (entry.context) {
            setContextTokens(entry.context.tokens)
            setContextWindowTokens(entry.context.windowTokens)
            if (entry.context.compacted) {
              setCompactionQueued(false)
              setStatus('Contesto compattato')
            }
            continue
          }
          if (entry.approval) {
            setPending(entry)
            setApprovals((current) => [...current, entry])
            setRightTab('log')
          }
          if (typeof entry.thinkingDelta === 'string') {
            setThinking((current) => current + entry.thinkingDelta)
            continue
          }
          if (entry.resetAnswer) {
            pendingAnswerDelta.current = ''
            if (answerFrame.current !== null) cancelAnimationFrame(answerFrame.current)
            answerFrame.current = null
            setAnswer('')
            continue
          }
          if (entry.end) {
            finished = true
            pendingAnswerDelta.current = ''
            if (answerFrame.current !== null) cancelAnimationFrame(answerFrame.current)
            answerFrame.current = null
            setAnswer(entry.answer || '')
            setStatus(entry.ok ? 'Completato' : 'Errore')
          } else if (typeof entry.delta === 'string') {
            pendingAnswerDelta.current += entry.delta
            if (answerFrame.current === null) {
              answerFrame.current = requestAnimationFrame(() => {
                const delta = pendingAnswerDelta.current
                pendingAnswerDelta.current = ''
                answerFrame.current = null
                if (delta) setAnswer((current) => current + delta)
              })
            }
          } else setLogs((old) => [...old, entry])
        }
      }
      if (!finished) throw Error('Connessione interrotta.')
    } catch (error) {
      setStatus(abort.signal.aborted ? 'Interrotto' : String(error))
      abort.abort()
    } finally {
      flushAnswerDelta()
      if (sessionId) {
        await loadSession(sessionId).catch(() => {})
        await refreshSessions().catch(() => {})
      }
      setPending(undefined)
      setApprovals([])
      setBusy(false)
      setCompactionQueued(false)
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
              aria-label="Sessione"
              disabled={busy || deletingSession}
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
            disabled={busy || deletingSession}
            onClick={() => void createSession()}
            title="Nuova sessione"
          >
            +
          </button>
          <button
            type="button"
            disabled={busy || deletingSession || !sessionId}
            onClick={() => void removeSession()}
            aria-label="Elimina sessione"
            title="Elimina sessione"
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor"
              strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M3 6h18M8 6V3h8v3m3 0-1 15H6L5 6m5 4v7m4-7v7" />
            </svg>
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
                  <h2>OPERAZIONI</h2>
                  <output>{pending?.manualBrowser ? 'In attesa nel browser' : pending ? 'Autorizzazione richiesta' : status}</output>
                </div>
                {logs.length === 0 ? (
                  <p>Nessuna operazione nella sessione.</p>
                ) : (
                  <ol className="operation-list">
                    {logs.map((entry, index) => {
                      if (isTechnicalEntry(entry.title)) return null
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
                          <span className="operation-icon">{entry.failed ? '!' : entry.done ? '✓' : entry.approval ? '↗' : '•'}</span>
                          <span className="operation-title">{operationTitle(entry.title)}</span>
                          {entry.time && <time>{entry.time}</time>}
                        </div>
                        {entry.detail && !change && <pre className="operation-detail">{readableDetail(entry.detail)}</pre>}
                        {entry.approval && entry.approval === pending?.approval && (
                            <div className="permission-actions" aria-label={entry.manualBrowser ? 'Intervento nel browser' : 'Autorizza operazione'}>
                              <button
                                className="approve-action"
                                type="button"
                                disabled={sending}
                                onClick={() => decide(entry.approval!, true)}
                                aria-label={entry.manualBrowser ? 'Continua dopo lo sblocco' : 'Consenti operazione'}
                                title={entry.manualBrowser ? 'Continua' : 'Consenti'}
                              >
                                {entry.manualBrowser ? 'Continua' : 'Approva'}
                              </button>
                              <button
                                className="deny-action"
                                type="button"
                                disabled={sending}
                                onClick={() => decide(entry.approval!, false)}
                                aria-label={entry.manualBrowser ? 'Annulla intervento nel browser' : 'Nega operazione'}
                                title={entry.manualBrowser ? 'Annulla' : 'Nega'}
                              >
                                {entry.manualBrowser ? 'Annulla' : 'Nega'}
                              </button>
                            </div>
                          )}
                      </li>
                      )
                    })}
                  </ol>
                )}
                {thinking && (
                  <details className="result" open>
                    <summary>Thinking di Ollama</summary>
                    <pre>{thinking}</pre>
                  </details>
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
                <select aria-label="Modello Ollama" required value={model} disabled={busy} onChange={(event) => setModel(event.target.value)}>
                  <option value="" disabled>Modello</option>
                  {models.map((name) => <option key={name} value={name}>{name}</option>)}
                </select>
              </label>
              {skills.length > 0 && (
                <label className="chat-selectors">
                  <select
                    aria-label="Skill"
                    disabled={busy}
                    value={task.match(/^\s*\/skill:([^\s]+)/)?.[1] ?? ''}
                    onChange={(event) => {
                      const name = event.target.value
                      const request = task.replace(/^\s*\/skill:[^\s]+\s*/, '')
                      setTask(name ? `/skill:${name} ${request}` : request)
                      taskInput.current?.focus()
                    }}
                  >
                    <option value="">Skill</option>
                    {skills.map(({ name, description }) => (
                      <option key={name} value={name} title={description}>{name}</option>
                    ))}
                  </select>
                </label>
              )}
              <small className="chat-context" title="Stima token del contesto rispetto al limite Harness">
                ~{contextTokens.toLocaleString('it-IT')} / {contextWindowTokens.toLocaleString('it-IT')} tok
              </small>
              <button
                className="context-compact"
                type="button"
                disabled={!busy || compactionQueued}
                onClick={() => void compactContext()}
                aria-label="Compatta contesto"
                title="Compatta il contesto alla prossima pausa"
              >
                ↧
              </button>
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
                  disabled={!task.trim() || !model || !sessionId || deletingSession}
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
          <label className="settings-checkbox">
            <input
              type="checkbox"
              checked={ollamaThinking}
              onChange={(event) => setOllamaThinking(event.target.checked)}
            />
            Thinking
          </label>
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

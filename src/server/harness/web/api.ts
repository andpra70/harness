import { discoverSkills } from '../runtime/skills'
import { listSources, readSource, writeSource, makeDirectory } from '../../mcp/workspace'
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import type { Connect } from 'vite'
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { resolve, basename } from 'node:path'
import { randomUUID } from 'node:crypto'
import {
  createSession,
  deleteSession,
  isSessionId,
  listSessions,
  readSession,
  saveSession,
  sessionFile,
} from './sessions'

const workspaceRoot = resolve(process.env.HARNESS_WORKSPACE_ROOT || 'workspace')
const projectName = process.env.HARNESS_PROJECT || 'prototype'
const projectDirectory = resolve(workspaceRoot, projectName)
if (projectDirectory !== workspaceRoot && projectDirectory.startsWith(workspaceRoot + '/'))
  await mkdir(projectDirectory, { recursive: true })

const decisions = new Map<string, (approved: boolean) => void>()
const activeSessions = new Set<string>()
const deletingSessions = new Set<string>()
const activeProcesses = new Map<string, ReturnType<typeof spawn>>()

let ollamaUrl = process.env.OLLAMA_BASE_URL || 'http://127.0.0.1:11434'
let ollamaThinking = true
const settingsPath = resolve(workspaceRoot, '.atlante', 'settings.json')
try {
  const saved = JSON.parse(await readFile(settingsPath, 'utf8'))
  if (typeof saved.ollamaUrl === 'string') ollamaUrl = saved.ollamaUrl
  if (typeof saved.ollamaThinking === 'boolean') ollamaThinking = saved.ollamaThinking
} catch {}

export const harnessApi: Connect.NextHandleFunction = async (req, res) => {
  const reply = (status: number, text: string) => {
    res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8' }).end(text)
  }
  const host = req.headers.host || ''
  if (
    (!/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(host) &&
      process.env.HARNESS_DOCKER !== '1') ||
    (req.headers.origin &&
      req.headers.origin !== 'http://' + host &&
      req.headers.origin !== 'https://' + host)
  ) {
    return reply(403, 'Interfaccia disponibile su localhost.')
  }
  if (req.method === 'GET' && req.url === '/projects') {
    const projects = await readdir(workspaceRoot, { withFileTypes: true }).catch(() => [])
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(
      JSON.stringify({
        active: basename(projectDirectory),
        projects: projects.filter((item) => item.isDirectory()).map((item) => item.name),
      }),
    )
    return
  }
  if (req.method === 'GET' && req.url === '/sessions') {
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify(await listSessions(projectDirectory)))
    return
  }
  const sessionMatch = req.url?.match(/^\/sessions\/([^/?]+)$/)
  if (req.method === 'DELETE' && sessionMatch) {
    const id = sessionMatch[1]
    if (!isSessionId(id)) return reply(400, 'Seleziona una sessione valida.')
    const sessionKey = projectDirectory + ':' + id
    if (activeSessions.has(sessionKey) || deletingSessions.has(sessionKey))
      return reply(409, 'Sessione occupata.')
    deletingSessions.add(sessionKey)
    try {
      await deleteSession(projectDirectory, id)
      res.writeHead(204).end()
    } catch (error) {
      return reply(500, 'Eliminazione della sessione non riuscita: ' + String(error))
    } finally {
      deletingSessions.delete(sessionKey)
    }
    return
  }
  if (req.method === 'GET' && sessionMatch) {
    try {
      const session = await readSession(projectDirectory, decodeURIComponent(sessionMatch[1]))
      const sessionKey = projectDirectory + ':' + session.id
      if (!activeSessions.has(sessionKey)) {
        const now = new Date().toISOString()
        let changed = false
        for (const turn of session.turns) {
          if (turn.status === 'running') {
            turn.status = 'interrupted'
            turn.updatedAt = now
            changed = true
          }
        }
        if (changed) {
          session.updatedAt = now
        }
      }
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(session))
    } catch {
      reply(404, 'Sessione non trovata.')
    }
    return
  }
  if (req.method === 'GET' && req.url === '/skills') {
    const skills = await discoverSkills(projectDirectory)
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify(skills.map(({ name, description }) => ({ name, description }))))
    return
  }
  if (req.method === 'GET' && req.url === '/models') {
    try {
      const response = await fetch(ollamaUrl + '/api/tags')
      res.writeHead(response.ok ? 200 : 502, { 'Content-Type': 'application/json' })
      res.end(await response.text())
    } catch (error) {
      reply(502, 'Ollama non disponibile: ' + String(error))
    }
    return
  }
  if (req.url === '/settings' && req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ ollamaUrl, ollamaThinking }))
    return
  }
  if (req.method !== 'POST' || req.headers['content-type'] !== 'application/json')
    return reply(400, 'Richiesta non valida.')
  try {
    let data = ''
    req.setEncoding('utf8')
    for await (const part of req) {
      data += part
      if (
        data.length > (req.url === '/editor' ? 8 * 1024 * 1024 : 20000)
      )
        return reply(413, 'Richiesta troppo lunga.')
    }
    const body = JSON.parse(data)
    if (req.url?.split('?')[0] === '/compact') {
      if (!isSessionId(body.sessionId)) return reply(400, 'Seleziona una sessione valida.')
      const sessionKey = projectDirectory + ':' + body.sessionId
      const activeProcess = activeProcesses.get(sessionKey)
      if (!activeProcess?.pid || activeProcess.exitCode !== null)
        return reply(409, 'Nessuna esecuzione attiva da compattare.')
      if (!activeProcess.kill('SIGUSR1')) return reply(409, 'Richiesta di compattazione non inviata.')
      return reply(202, 'Compattazione richiesta.')
    }
    if (req.url === '/sessions') {
      const session = await createSession(projectDirectory)
      res.writeHead(201, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(session))
      return
    }
    if (req.url === '/settings') {
      if (typeof body.ollamaUrl !== 'string') return reply(400, 'Indirizzo Ollama richiesto.')
      if (body.ollamaThinking !== undefined && typeof body.ollamaThinking !== 'boolean')
        return reply(400, 'Il thinking di Ollama richiede un valore booleano.')
      let parsed: URL
      try {
        parsed = new URL(body.ollamaUrl)
      } catch {
        return reply(400, 'Indirizzo Ollama non valido.')
      }
      if (
        !['http:', 'https:'].includes(parsed.protocol) ||
        parsed.username ||
        parsed.password ||
        parsed.pathname !== '/' ||
        parsed.search ||
        parsed.hash
      )
        return reply(
          400,
          'Inserisci solo schema, host e porta, per esempio http://127.0.0.1:11434.',
        )
      const settings = { ollamaUrl: parsed.origin, ollamaThinking: body.ollamaThinking ?? ollamaThinking }
      await mkdir(resolve(workspaceRoot, '.atlante'), { recursive: true })
      await writeFile(settingsPath, JSON.stringify(settings, null, 2), { mode: 0o600 })
      ollamaUrl = settings.ollamaUrl
      ollamaThinking = settings.ollamaThinking
      return reply(200, JSON.stringify(settings))
    }
    if (req.url?.split('?')[0] === '/decision') {
      const decide = decisions.get(body.approval)
      if (!decide || typeof body.allow !== 'boolean') return reply(409, 'Richiesta scaduta.')
      decide(body.allow)
      return reply(200, 'OK')
    }
    if (req.url === '/editor') {
      try {
        const { action, path, content, version } = body
        if (typeof path !== 'string') throw Error('Percorso richiesto')
        if (action === 'list') return reply(200, JSON.stringify(await listSources(path)))
        if (action === 'read') return reply(200, JSON.stringify(await readSource(path)))
        if (body.confirmed !== true) throw Error('Conferma richiesta')
        if (action === 'mkdir') await makeDirectory(path)
        else if (
          action === 'write' &&
          typeof content === 'string' &&
          (version === null || typeof version === 'string')
        )
          await writeSource(path, content, version !== null, version ?? undefined)
        else throw Error('Azione non valida')
        return reply(200, '{}')
      } catch (error) {
        return reply(400, String(error))
      }
    }
    const { model, task } = body
    if (
      typeof task !== 'string' ||
      !task.trim() ||
      typeof model !== 'string' ||
      !model ||
      typeof model !== 'string'
    )
      return reply(400, 'Specifica un modello Ollama e una richiesta.')
    if (!isSessionId(body.sessionId)) return reply(400, 'Seleziona una sessione valida.')
    const sessionKey = projectDirectory + ':' + body.sessionId
    if (activeSessions.has(sessionKey) || deletingSessions.has(sessionKey))
      return reply(409, 'Sessione occupata.')
    activeSessions.add(sessionKey)
    let session
    try {
      session = await readSession(projectDirectory, body.sessionId)
    } catch {
      activeSessions.delete(sessionKey)
      return reply(404, 'Sessione non trovata.')
    }
    const timestamp = new Date().toISOString()
    const turnId = randomUUID()
    session.turns.push({
      id: turnId,
      user: task.trim(),
      assistant: '',
      status: 'running',
      createdAt: timestamp,
      updatedAt: timestamp,
    })
    if (session.title === 'Nuova sessione') session.title = task.trim().slice(0, 60)
    session.updatedAt = timestamp
    try {
      await saveSession(projectDirectory, session)
    } catch (error) {
      activeSessions.delete(sessionKey)
      throw error
    }
    let proc: ReturnType<typeof spawn>
    try {
      proc = spawn(
        'node',
        [resolve(import.meta.dirname, '../runtime/run.ts'), '--model', model, '--', task],
        {
          cwd: projectDirectory,
          env: {
            ...process.env,
            HARNESS_PROJECT_DIR: projectDirectory,
            HARNESS_WORKSPACE_ROOT: workspaceRoot,
            OLLAMA_BASE_URL: typeof body.ollamaUrl === 'string' ? body.ollamaUrl : ollamaUrl,
            HARNESS_OLLAMA_THINKING: ollamaThinking ? '1' : '0',
            PLAYWRIGHT_VISIBLE: process.env.HARNESS_DOCKER === '1' ? '0' : '1',
            HARNESS_EVENT_LOG: sessionFile(projectDirectory, body.sessionId).replace(/\.json$/, '.jsonl'),
          },
          detached: true,
          stdio: ['pipe', 'pipe', 'pipe'],
        },
      )
    } catch (error) {
      activeSessions.delete(sessionKey)
      session.turns.at(-1)!.status = 'error'
      session.turns.at(-1)!.updatedAt = new Date().toISOString()
      await saveSession(projectDirectory, session)
      return reply(500, 'Avvio dell’agente non riuscito: ' + String(error))
    }
    activeProcesses.set(sessionKey, proc)
    res.writeHead(200, { 'Content-Type': 'application/x-ndjson', 'Cache-Control': 'no-store' })
    res.flushHeaders()
    const operations: Array<{
      title: string
      detail?: string
      time?: string
      risk?: string
      operationId?: string
      done?: boolean
      failed?: boolean
    }> = []
    const send = (entry: object) => {
      const value = entry as {
        title?: unknown
        detail?: unknown
        time?: unknown
        risk?: unknown
        operationId?: unknown
        done?: unknown
        failed?: unknown
      }
      if (typeof value.title === 'string')
        operations.push({
          title: value.title,
          ...(typeof value.detail === 'string' ? { detail: value.detail } : {}),
          ...(typeof value.time === 'string' ? { time: value.time } : {}),
          ...(typeof value.risk === 'string' ? { risk: value.risk } : {}),
          ...(typeof value.operationId === 'string' ? { operationId: value.operationId } : {}),
        })
      if (typeof value.operationId === 'string' && value.done === true) {
        const operation = operations.find((item) => item.operationId === value.operationId)
        if (operation) {
          operation.done = true
          operation.failed = value.failed === true
          if (operation.failed && typeof value.detail === 'string') operation.detail = value.detail
        }
      }
      if (!res.destroyed) res.write(JSON.stringify(entry) + '\n')
    }
    const pending = new Set<string>()
    let processClosed = false
    let clientDisconnected = false
    proc.stdin.on('error', () => {})
    res.on('close', () => {
      if (!processClosed) clientDisconnected = true
      for (const approval of pending) {
        const decide = decisions.get(approval)
        decisions.delete(approval)
        decide?.(false)
      }
      if (proc.pid && proc.exitCode === null) {
        try {
          process.kill(-proc.pid, 'SIGTERM')
        } catch {}
      }
    })
    let thinking = ''
    createInterface({ input: proc.stderr }).on('line', (line) => {
      try {
        const entry = JSON.parse(line)
        if (typeof entry.thinkingDelta === 'string') {
          thinking += entry.thinkingDelta
          send({ thinkingDelta: entry.thinkingDelta })
          return
        }
        if (entry.resetAnswer === true) {
          send({ resetAnswer: true })
          delete entry.resetAnswer
        }
        if (typeof entry.delta === 'string') {
          send({ delta: entry.delta })
          return
        }
        if (entry.approval) {
          const approval = entry.approval
          pending.add(approval)
          decisions.set(approval, (allow) => {
            pending.delete(approval)
            decisions.delete(approval)
            if (proc.stdin.writable)
              proc.stdin.write((allow ? 'allow ' : 'deny ') + approval + '\n')
          })
        }
        send(entry)
      } catch {
        send({ title: line })
      }
    })
    let answer = ''
    proc.stdout.setEncoding('utf8').on('data', (chunk) => (answer += chunk))
    proc.on('error', (e) => send({ title: e.message }))
    proc.on('close', (code) => {
      processClosed = true
      activeProcesses.delete(sessionKey)
      void readSession(projectDirectory, body.sessionId)
        .then((current) => {
          const turn = current.turns.find((entry) => entry.id === turnId)
          if (turn) {
            turn.status = clientDisconnected ? 'interrupted' : code === 0 ? 'complete' : 'error'
            turn.assistant = code === 0 ? answer.trim() : ''
            if (thinking) turn.thinking = thinking
            turn.operations = operations
            turn.updatedAt = new Date().toISOString()
            current.updatedAt = turn.updatedAt
            return saveSession(projectDirectory, current)
          }
        })
        .catch((error) => send({ title: 'Sessione · errore salvataggio · ' + String(error) }))
        .finally(() => {
          activeSessions.delete(sessionKey)
          send({ end: true, ok: code === 0, answer })
          res.end()
        })
    })
  } catch {
    reply(400, 'Impossibile leggere la richiesta.')
  }
}

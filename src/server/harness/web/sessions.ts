import { randomUUID } from 'node:crypto'
import { mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'

export type SessionTurn = {
  id: string
  user: string
  assistant: string
  thinking?: string
  status: 'running' | 'complete' | 'error' | 'interrupted'
  createdAt: string
  updatedAt: string
  operations?: Array<{ title: string; detail?: string; time?: string; risk?: string }>
}

export type ChatSession = {
  id: string
  title: string
  createdAt: string
  updatedAt: string
  turns: SessionTurn[]
}

const idPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

function directory(projectDirectory: string) {
  return resolve(projectDirectory, '.atlante', 'sessions')
}

export function isSessionId(value: unknown): value is string {
  return typeof value === 'string' && idPattern.test(value)
}

export function sessionFile(projectDirectory: string, id: string) {
  if (!isSessionId(id)) throw Error('ID sessione non valido')
  return join(directory(projectDirectory), id + '.json')
}

export async function readSession(projectDirectory: string, id: string): Promise<ChatSession> {
  const session = JSON.parse(await readFile(sessionFile(projectDirectory, id), 'utf8'))
  if (session.id !== id || !Array.isArray(session.turns)) throw Error('Sessione non valida')
  return session as ChatSession
}

export async function saveSession(projectDirectory: string, session: ChatSession) {
  const folder = directory(projectDirectory)
  await mkdir(folder, { recursive: true })
  const target = sessionFile(projectDirectory, session.id)
  const temporary = target + '.' + randomUUID() + '.tmp'
  await writeFile(temporary, JSON.stringify(session, null, 2), { mode: 0o600 })
  await rename(temporary, target)
}

export async function createSession(projectDirectory: string): Promise<ChatSession> {
  const now = new Date().toISOString()
  const session: ChatSession = {
    id: randomUUID(),
    title: 'Nuova sessione',
    createdAt: now,
    updatedAt: now,
    turns: [],
  }
  await saveSession(projectDirectory, session)
  return session
}

export async function deleteSession(projectDirectory: string, id: string) {
  const target = sessionFile(projectDirectory, id)
  await rm(target.replace(/\.json$/, '.jsonl'), { force: true })
  await rm(target, { force: true })
}

export async function listSessions(projectDirectory: string) {
  const folder = directory(projectDirectory)
  const files = await readdir(folder).catch(() => [])
  const sessions = await Promise.all(
    files
      .filter((name) => name.endsWith('.json') && isSessionId(name.slice(0, -5)))
      .map((name) => readSession(projectDirectory, name.slice(0, -5)).catch(() => undefined)),
  )
  return sessions
    .filter((session): session is ChatSession => Boolean(session))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .map(({ id, title, createdAt, updatedAt }) => ({ id, title, createdAt, updatedAt }))
}

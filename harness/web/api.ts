import { listSources, readSource, writeSource, makeDirectory } from '../mcp/workspace'
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import type { Connect } from 'vite'

const decisions = new Map<string, (approved: boolean) => void>()

const generations = new Map<string, (text: string) => void>()

export const harnessApi: Connect.NextHandleFunction = async (req, res) => {
  const reply = (status: number, text: string) => {
    res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8' }).end(text)
  }
  const host = req.headers.host || ''
  if (
    !/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(host) ||
    (req.headers.origin &&
      req.headers.origin !== 'http://' + host &&
      req.headers.origin !== 'https://' + host)
  ) {
    return reply(403, 'Interfaccia disponibile su localhost.')
  }
  if (req.method !== 'POST' || req.headers['content-type'] !== 'application/json')
    return reply(400, 'Richiesta non valida.')
  try {
    let data = ''
    req.setEncoding('utf8')
    for await (const part of req) {
      data += part
      if (
        data.length > (req.url === '/editor' || req.url === '/generation' ? 8 * 1024 * 1024 : 20000)
      )
        return reply(413, 'Richiesta troppo lunga.')
    }
    const body = JSON.parse(data)
    if (req.url === '/generation') {
      const send = generations.get(body.id)
      if (!send || typeof body.text !== 'string') return reply(409, 'Generazione scaduta')
      generations.delete(body.id)
      send(body.text)
      return reply(200, 'OK')
    }
    if (req.url?.split('?')[0] === '/decision') {
      const decide = decisions.get(body.approval)
      if (!decide || typeof body.allow !== 'boolean') return reply(409, 'Richiesta scaduta.')
      decisions.delete(body.approval)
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
    const { model, quant, task } = body
    if (
      typeof task !== 'string' ||
      !task.trim() ||
      typeof model !== 'string' ||
      !model ||
      typeof quant !== 'string'
    )
      return reply(400, 'Specifica modello, quantizzazione e richiesta.')
    const proc = spawn('node', ['harness/cli.ts', '--model', model, '--quant', quant, '--', task], {
      env: {
        ...process.env,
        HARNESS_EVENTS: '1',
        HARNESS_BROWSER: ['webnn', 'webgpu'].includes(body.executor) ? body.executor : '',
      },
      detached: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    })
    res.writeHead(200, { 'Content-Type': 'application/x-ndjson', 'Cache-Control': 'no-store' })
    res.flushHeaders()
    const send = (entry: object) => {
      if (!res.destroyed) res.write(JSON.stringify(entry) + '\n')
    }
    let pending = '',
      generation = ''
    proc.stdin.on('error', () => {})
    res.on('close', () => {
      decisions.delete(pending)
      generations.delete(generation)
      if (proc.pid && proc.exitCode === null) {
        try {
          process.kill(-proc.pid, 'SIGTERM')
        } catch {}
      }
    })
    createInterface({ input: proc.stderr }).on('line', (line) => {
      try {
        const entry = JSON.parse(line)
        if (entry.inference) {
          generation = entry.inference
          generations.set(generation, (text) =>
            proc.stdin.write(JSON.stringify({ id: entry.inference, text }) + '\n'),
          )
        }
        if (entry.approval) {
          pending = entry.approval
          decisions.set(pending, (allow) =>
            proc.stdin.write((allow ? 'allow ' : 'deny ') + entry.approval + '\n'),
          )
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
      send({ end: true, ok: code === 0, answer })
      res.end()
    })
  } catch {
    reply(400, 'Impossibile leggere la richiesta.')
  }
}

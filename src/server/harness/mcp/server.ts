import { isExcludedName } from './source-name.ts'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { z } from 'zod'
import { realpath, readdir, open } from 'node:fs/promises'
import { resolve, relative, sep } from 'node:path'
import { execFileSync } from 'node:child_process'
import { lookup } from 'node:dns/promises'
import {
  arch,
  cpus,
  freemem,
  hostname,
  loadavg,
  networkInterfaces,
  platform,
  release,
  totalmem,
  uptime,
} from 'node:os'
import { writeSource, makeDirectory } from './workspace.ts'
import { commands } from './mcp-risk.ts'

const server = new McpServer({ name: 'strumenti-locali', version: '1.0.0' })
const root = await realpath(process.cwd())
const reply = (text: string) => ({ content: [{ type: 'text' as const, text }] })
async function visible(path: string) {
  const full = await realpath(resolve(root, path))
  if (
    relative(root, full)
      .split(sep)
      .some(isExcludedName)
  )
    throw Error('Percorso fuori dal workspace visibile')
  return full
}
server.tool(
  'files_list',
  'Elenca una directory del progetto',
  { path: z.string() },
  async ({ path }) =>
    reply(
      (await readdir(await visible(path)))
        .filter((n) => !isExcludedName(n))
        .slice(0, 300)
        .join('\n'),
    ),
)
server.tool(
  'files_read',
  'Leggi le prime 12 KiB di un file del progetto',
  { path: z.string() },
  async ({ path }) => {
    const file = await open(await visible(path), 'r')
    try {
      if (!(await file.stat()).isFile()) throw Error('Richiesto file regolare')
      const data = Buffer.alloc(12288)
      const { bytesRead } = await file.read(data)
      return reply(data.toString('utf8', 0, bytesRead))
    } finally {
      await file.close()
    }
  },
)
server.tool(
  'file_write',
  'Crea un file UTF-8 e le directory genitrici mancanti. Per sostituire un file esistente indica overwrite=true.',
  { path: z.string().min(1), content: z.string(), overwrite: z.boolean().optional() },
  async ({ path, content, overwrite }) => {
    await writeSource(path, content, overwrite)
    return reply('File salvato: ' + path)
  },
)
server.tool(
  'file_mkdir',
  'Crea una directory nel percorso indicato',
  { path: z.string().min(1) },
  async ({ path }) => {
    await makeDirectory(path)
    return reply('Directory creata: ' + path)
  },
)
server.tool(
  'bash_info',
  'Esegue una diagnostica Bash predefinita',
  { check: z.enum(['directory', 'runtime', 'sistema']) },
  async ({ check }) => {
    return reply(
      execFileSync('bash', ['--noprofile', '--norc', '-c', commands[check]], {
        encoding: 'utf8',
        timeout: 5000,
        env: { PATH: process.env.PATH },
      }),
    )
  },
)
server.tool(
  'system_info',
  'Legge informazioni di sistema in sola lettura; non esegue comandi o script forniti dal modello',
  { section: z.enum(['system', 'cpu', 'memory', 'network']) },
  async ({ section }) => {
    const info = {
      system: () => ({
        hostname: hostname(),
        platform: platform(),
        release: release(),
        arch: arch(),
        uptimeSeconds: uptime(),
        loadAverage: loadavg(),
      }),
      cpu: () => cpus().map(({ model, speed }) => ({ model, speedMHz: speed })),
      memory: () => ({ totalBytes: totalmem(), freeBytes: freemem() }),
      network: () =>
        Object.fromEntries(
          Object.entries(networkInterfaces()).map(([name, addresses]) => [
            name,
            (addresses ?? []).map(({ address, family, internal, netmask }) => ({
              address,
              family,
              internal,
              netmask,
            })),
          ]),
        ),
    }[section]()
    return reply(JSON.stringify(info, null, 2))
  },
)
const hosts = ['huggingface.co', 'docs.ollama.com', 'modelcontextprotocol.io', 'bun.sh'] as const
server.tool(
  'network_dns',
  'Verifica il DNS dei servizi supportati',
  { host: z.enum(hosts) },
  async ({ host }) => reply(JSON.stringify(await lookup(host, { all: true }))),
)
server.tool(
  'web_read',
  'Legge una pagina di documentazione o una scheda Hugging Face',
  { url: z.string().url() },
  async ({ url }) => {
    const u = new URL(url)
    if (
      u.protocol !== 'https:' ||
      !hosts.some((h) => h === u.hostname) ||
      u.port ||
      u.username ||
      u.password
    )
      throw Error('Origine non supportata')
    const r = await fetch(u, { redirect: 'error', signal: AbortSignal.timeout(15000) })
    if (!r.ok || !/text\/|json/.test(r.headers.get('content-type') || ''))
      throw Error('Pagina non leggibile: ' + r.status)
    const reader = r.body!.getReader(),
      chunks: Buffer[] = []
    let size = 0
    try {
      while (size < 131072) {
        const { value, done } = await reader.read()
        if (done) break
        chunks.push(Buffer.from(value.subarray(0, 131072 - size)))
        size += value.length
      }
    } finally {
      await reader.cancel()
    }
    return reply(
      Buffer.concat(chunks)
        .toString()
        .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ')
        .replace(/<[^>]*>/g, ' ')
        .replace(/\s+/g, ' ')
        .slice(0, 12000),
    )
  },
)
await server.connect(new StdioServerTransport())
process.stdin.resume()

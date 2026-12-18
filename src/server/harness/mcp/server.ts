import { isExcludedName } from './source-name.ts'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { z } from 'zod'
import { realpath, readdir, open } from 'node:fs/promises'
import { resolve, relative, sep } from 'node:path'
import { execFileSync } from 'node:child_process'
import { lookup } from 'node:dns/promises'
import { isIP } from 'node:net'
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
const hosts = ['huggingface.co', 'docs.ollama.com', 'modelcontextprotocol.io', 'bun.sh'] as const
async function visible(path: string) {
  const full = await realpath(resolve(root, path))
  if (relative(root, full).split(sep).some(isExcludedName))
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
function publicAddress(address: string) {
  if (isIP(address) === 4) {
    const octets = address.split('.').map(Number)
    const [a, b] = octets
    return !(
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127) ||
      a >= 224
    )
  }
  if (isIP(address) === 6) return /^2[0-9a-f]{3}:/i.test(address)
  return false
}
async function validateWebUrl(url: URL) {
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    (url.port && url.port !== '443') ||
    !url.hostname.includes('.')
  )
    throw Error('URL HTTPS pubblica non supportata')
  const addresses = await lookup(url.hostname, { all: true })
  if (!addresses.length || addresses.some(({ address }) => !publicAddress(address)))
    throw Error('Origine non pubblica o non raggiungibile')
}
server.tool(
  'network_dns',
  'Verifica il DNS dei servizi supportati',
  { host: z.enum(hosts) },
  async ({ host }) => reply(JSON.stringify(await lookup(host, { all: true }))),
)
server.tool(
  'web_read',
  'Legge una pagina web pubblica HTTPS',
  { url: z.string().url() },
  async ({ url }) => {
    let u = new URL(url)
    await validateWebUrl(u)
    let r: Response
    for (let redirects = 0; ; redirects++) {
      r = await fetch(u, { redirect: 'manual', signal: AbortSignal.timeout(15000) })
      if (![301, 302, 303, 307, 308].includes(r.status)) break
      if (redirects >= 4) throw Error('Troppi reindirizzamenti')
      const location = r.headers.get('location')
      if (!location) throw Error('Reindirizzamento senza destinazione')
      u = new URL(location, u)
      await validateWebUrl(u)
    }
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
server.tool(
  'site_mirror',
  'Copia pagine HTML pubbliche dello stesso host nel workspace e produce sitemap.json. Limite massimo 20 pagine e profondità 2.',
  {
    url: z.string().url(),
    outputDir: z.string().min(1).max(180),
    maxPages: z.number().int().min(1).max(20).default(10),
    maxDepth: z.number().int().min(0).max(2).default(1),
  },
  async ({ url, outputDir, maxPages, maxDepth }) => {
    const origin = new URL(url)
    await validateWebUrl(origin)
    const robots = await fetch(new URL('/robots.txt', origin), { signal: AbortSignal.timeout(10000) }).catch(() => undefined)
    if (robots?.ok) {
      const rules = await robots.text()
      if (/User-agent:\s*\*[^]*?Disallow:\s*\//i.test(rules))
        throw Error('Il sito vieta la scansione tramite robots.txt')
    }
    const queue: Array<{ url: URL; depth: number }> = [{ url: origin, depth: 0 }]
    const seen = new Set<string>()
    const pages: Array<{ url: string; path: string; title: string; links: string[]; status: number }> = []
    while (queue.length && pages.length < maxPages) {
      const current = queue.shift()!
      current.url.hash = ''
      const canonical = current.url.href
      if (seen.has(canonical) || current.url.origin !== origin.origin) continue
      seen.add(canonical)
      await validateWebUrl(current.url)
      const response = await fetch(current.url, { redirect: 'follow', signal: AbortSignal.timeout(15000) })
      const contentType = response.headers.get('content-type') || ''
      if (!response.ok || !contentType.includes('text/html')) continue
      const html = (await response.text()).slice(0, 512 * 1024)
      const title = html.match(/<title[^>]*>([\\s\\S]*?)<\\/title>/i)?.[1]?.replace(/<[^>]+>/g, '').trim() || current.url.pathname
      const links: string[] = []
      for (const match of html.matchAll(/<a\\b[^>]*href=["']([^"']+)["'][^>]*>/gi)) {
        try {
          const link = new URL(match[1], current.url)
          link.hash = ''
          if (link.origin === origin.origin && /^https?:$/.test(link.protocol)) {
            links.push(link.href)
            if (current.depth < maxDepth && !seen.has(link.href)) queue.push({ url: link, depth: current.depth + 1 })
          }
        } catch {}
      }
      const relativePath = current.url.pathname.replace(/^\\/+|\\/+$/g, '') || 'index'
      const safePath = relativePath.split('/').map((part) => decodeURIComponent(part).replace(/[^a-zA-Z0-9._-]/g, '_')).join('/')
      const filePath = outputDir.replace(/\\/+$/g, '') + '/' + safePath + (safePath.endsWith('.html') ? '' : '.html')
      const readable = html
        .replace(/<(script|style|noscript)\\b[^>]*>[\\s\\S]*?<\\/\\1>/gi, ' ')
        .replace(/<\\/(p|div|h[1-6]|li|br|tr)>/gi, '\\n')
        .replace(/<[^>]*>/g, ' ')
        .replace(/&nbsp;/g, ' ')
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/\\s+/g, ' ')
        .trim()
      await writeSource(filePath, '<!-- Source: ' + canonical + ' -->\\n<title>' + title.replace(/[<>]/g, '') + '</title>\\n' + readable + '\\n')
      pages.push({ url: canonical, path: filePath, title, links: [...new Set(links)], status: response.status })
    }
    const sitemapPath = outputDir.replace(/\\/+$/g, '') + '/sitemap.json'
    await writeSource(sitemapPath, JSON.stringify({ origin: origin.origin, capturedAt: new Date().toISOString(), maxPages, maxDepth, pages }, null, 2))
    return reply(JSON.stringify({ savedPages: pages.length, sitemap: sitemapPath, pages }, null, 2))
  },
)
await server.connect(new StdioServerTransport())
process.stdin.resume()

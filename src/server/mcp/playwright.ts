import { chromium, type Browser, type Page } from 'playwright'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { z } from 'zod'

const server = new McpServer({ name: 'playwright-browser', version: '1.0.0' })
let browser: Browser | undefined
let page: Page | undefined
function event(title: string, detail = '') {
  console.error(JSON.stringify({ time: new Date().toLocaleTimeString('it-IT'), title, detail }))
}
async function currentPage() {
  const visible = process.env.PLAYWRIGHT_VISIBLE === '1'
  if (!browser) {
    event('Playwright · avvio Chromium ' + (visible ? 'visibile' : 'headless'))
    try {
      browser = await chromium.launch({
        headless: !visible,
        timeout: 15000,
        ...(process.env.PLAYWRIGHT_EXECUTABLE_PATH
          ? { executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH }
          : {}),
      })
      event('Playwright · Chromium avviato')
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      event('Playwright · avvio Chromium fallito', message)
      throw Error(
        'Avvio Chromium ' + (visible ? 'visibile' : 'headless') + ' non riuscito: ' + message,
      )
    }
  }
  page ??= await browser.newPage()
  return page
}
const result = (text: string) => ({ content: [{ type: 'text' as const, text }] })
async function navigate(url: URL) {
  if (!['http:', 'https:'].includes(url.protocol)) throw Error('Protocollo URL non supportato')
  const tab = await currentPage()
  event('Playwright · apro pagina', url.href)
  try {
    const response = await tab.goto(url.href, { waitUntil: 'domcontentloaded', timeout: 20000 })
    event('Playwright · pagina caricata', (await tab.title()) + ' · ' + tab.url())
    return { tab, response }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    event('Playwright · apertura pagina fallita', url.href + '\n' + message)
    throw Error('Apertura pagina non riuscita: ' + message)
  }
}
server.tool(
  'browser_navigate',
  'Apri un URL nel browser Playwright',
  { url: z.string().url() },
  async ({ url }) => {
    const { tab, response } = await navigate(new URL(url))
    const text = (await tab.locator('body').innerText({ timeout: 15000 })).slice(0, 20000)
    const status = response && !response.ok() ? 'HTTP ' + response.status() + '\n' : ''
    return result((await tab.title()) + '\n' + tab.url() + '\n' + status + text)
  },
)
server.tool(
  'browser_search',
  'Cerca sul web con l’API JSON di SearXNG. Restituisce i titoli e gli URL dei risultati.',
  { query: z.string().trim().min(1).max(500) },
  async ({ query }) => {
    const base = process.env.SEARXNG_BASE_URL || 'http://127.0.0.1:8080'
    const url = new URL(base.replace(/\/+$/, '') + '/search')
    if (!['http:', 'https:'].includes(url.protocol)) throw Error('URL SearXNG non valido')
    url.searchParams.set('q', query)
    url.searchParams.set('format', 'json')
    let response: Response
    try {
      response = await fetch(url, { signal: AbortSignal.timeout(20000) })
    } catch (error) {
      throw Error('SearXNG non raggiungibile su ' + url.origin, { cause: error })
    }
    if (!response.ok) {
      const hint = response.status === 403 ? ' · Verifica che search.formats includa json.' : ''
      throw Error('SearXNG ha risposto HTTP ' + response.status + hint)
    }
    const data = (await response.json()) as { results?: Array<{ title?: unknown; url?: unknown }> }
    if (!Array.isArray(data.results))
      throw Error('Risposta JSON SearXNG senza risultati strutturati')
    const results = data.results
      .filter(
        ({ title, url }) =>
          typeof title === 'string' &&
          title.trim() &&
          typeof url === 'string' &&
          /^https?:\/\//i.test(url) &&
          url.length <= 500,
      )
      .slice(0, 10)
      .map(({ title, url }) => ({ title: (title as string).trim().slice(0, 180), url }))
    return result(JSON.stringify({ query, searchUrl: url.href, results }))
  },
)
server.tool('browser_snapshot', 'Leggi testo e URL della pagina corrente', {}, async () => {
  const tab = await currentPage()
  return result(
    (await tab.title()) +
      '\n' +
      tab.url() +
      '\n' +
      (await tab.locator('body').innerText()).slice(0, 20000),
  )
})
server.tool(
  'browser_click',
  'Clicca un elemento individuato dal testo accessibile',
  { name: z.string().min(1) },
  async ({ name }) => {
    await (await currentPage()).getByText(name, { exact: true }).first().click({ timeout: 10000 })
    return result('Clic eseguito: ' + name)
  },
)
server.tool(
  'browser_fill',
  'Compila un campo accessibile',
  { label: z.string().min(1), value: z.string() },
  async ({ label, value }) => {
    await (await currentPage()).getByLabel(label, { exact: true }).fill(value)
    return result('Campo compilato: ' + label)
  },
)
server.tool(
  'browser_press',
  'Premi un tasto nella pagina corrente',
  { key: z.string().min(1) },
  async ({ key }) => {
    await (await currentPage()).keyboard.press(key)
    return result('Tasto premuto: ' + key)
  },
)
server.tool('browser_close', 'Chiudi la sessione Playwright', {}, async () => {
  await browser?.close()
  browser = undefined
  page = undefined
  return result('Browser chiuso')
})
await server.connect(new StdioServerTransport())
process.stdin.resume()

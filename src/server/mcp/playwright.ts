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
    const { tab } = await navigate(new URL(url))
    const text = (await tab.locator('body').innerText({ timeout: 15000 })).slice(0, 20000)
    return result((await tab.title()) + '\n' + tab.url() + '\n' + text)
  },
)
server.tool(
  'browser_search',
  'Cerca sul web con SearXNG nel browser. Restituisce i titoli e gli URL dei risultati.',
  { query: z.string().trim().min(1).max(500) },
  async ({ query }) => {
    const base = process.env.SEARXNG_BASE_URL || 'http://127.0.0.1:8080'
    const url = new URL(base.replace(/\/+$/, '') + '/search')
    url.searchParams.set('q', query)
    const { tab, response } = await navigate(url)
    if (!response?.ok()) throw Error('SearXNG non disponibile: HTTP ' + (response?.status() ?? '?'))
    const results = await tab.locator('article.result h3 a').evaluateAll((anchors) =>
      anchors.slice(0, 10).flatMap((anchor) => {
        const link = anchor as HTMLAnchorElement
        return /^https?:/.test(link.href) && link.textContent?.trim()
          ? [{ title: link.textContent.trim(), url: link.href }]
          : []
      }),
    )
    return result(JSON.stringify({ query, searchUrl: tab.url(), results }))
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

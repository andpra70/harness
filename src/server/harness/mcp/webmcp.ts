import { chromium, type Browser, type Page } from 'playwright'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { z } from 'zod'

const server = new McpServer({ name: 'webmcp-browser', version: '1.0.0' })
let browser: Browser | undefined
let page: Page | undefined
async function tab() {
  if (!browser)
    browser = await chromium.launch({
      headless: process.env.PLAYWRIGHT_VISIBLE !== '1',
      ...(process.env.PLAYWRIGHT_EXECUTABLE_PATH
        ? { executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH }
        : {}),
    })
  if (!page) page = await browser.newPage()
  return page
}
const result = (text: string) => ({ content: [{ type: 'text' as const, text }] })
server.tool(
  'webmcp_navigate',
  'Apri una pagina per interagire con le sue capability WebMCP',
  { url: z.string().url() },
  async ({ url }) => {
    const parsed = new URL(url)
    if (!['http:', 'https:'].includes(parsed.protocol)) throw Error('Protocollo URL non supportato')
    const current = await tab()
    await current.goto(parsed.href, { waitUntil: 'domcontentloaded', timeout: 30000 })
    return result('Pagina: ' + current.url() + '\n' + (await current.title()))
  },
)
server.tool(
  'webmcp_list_tools',
  'Elenca gli strumenti WebMCP dichiarati dalla pagina. Richiede il supporto WebMCP del browser e del sito.',
  {},
  async () => {
    const current = await tab()
    const tools = await current.evaluate(async () => {
      const modelContext = (
        navigator as Navigator & { modelContext?: { listTools?: () => Promise<unknown> } }
      ).modelContext
      if (!modelContext?.listTools) return null
      return modelContext.listTools()
    })
    if (tools === null)
      return result(
        'Questa pagina non espone navigator.modelContext.listTools() o il browser non abilita WebMCP.',
      )
    return result(JSON.stringify(tools, null, 2))
  },
)
server.tool(
  'webmcp_call_tool',
  'Invoca uno strumento WebMCP esposto dalla pagina corrente',
  { name: z.string().min(1), arguments: z.record(z.unknown()).default({}) },
  async ({ name, arguments: args }) => {
    const current = await tab()
    const response = await current.evaluate(
      async ({ name, args }) => {
        const modelContext = (
          navigator as Navigator & {
            modelContext?: {
              listTools?: () => Promise<Array<{ name: string }>>
              callTool?: (name: string, input: unknown) => Promise<unknown>
            }
          }
        ).modelContext
        if (!modelContext?.listTools || !modelContext.callTool)
          throw Error('WebMCP non disponibile')
        const tools = await modelContext.listTools()
        if (!tools.some((tool) => tool.name === name))
          throw Error('Strumento non dichiarato dalla pagina')
        return modelContext.callTool(name, args)
      },
      { name, args },
    )
    return result(JSON.stringify(response, null, 2))
  },
)
server.tool('webmcp_close', 'Chiudi il browser WebMCP', {}, async () => {
  await browser?.close()
  browser = undefined
  page = undefined
  return result('Browser chiuso')
})
await server.connect(new StdioServerTransport())
process.stdin.resume()

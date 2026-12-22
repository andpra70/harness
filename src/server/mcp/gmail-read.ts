import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { z } from 'zod'

const server = new McpServer({ name: 'gmail-readonly', version: '1.0.0' })
const api = 'https://gmail.googleapis.com/gmail/v1/users/me'
function token() {
  const value = process.env.GMAIL_ACCESS_TOKEN
  if (!value) throw Error('Imposta GMAIL_ACCESS_TOKEN con un token OAuth Gmail read-only')
  return value
}
async function gmail<T>(path: string): Promise<T> {
  const response = await fetch(api + path, {
    headers: { Authorization: 'Bearer ' + token() },
    signal: AbortSignal.timeout(15000),
  })
  if (!response.ok)
    throw Error('Gmail API ' + response.status + ': ' + (await response.text()).slice(0, 500))
  return response.json() as Promise<T>
}
const reply = (text: string) => ({ content: [{ type: 'text' as const, text }] })
server.tool(
  'gmail_search',
  'Cerca email usando la sintassi Gmail. Accesso in sola lettura.',
  {
    query: z.string().max(500).default(''),
    maxResults: z.number().int().min(1).max(25).default(10),
  },
  async ({ query, maxResults }) => {
    const search = new URLSearchParams({ q: query, maxResults: String(maxResults) })
    const data = await gmail<{ messages?: Array<{ id: string; threadId: string }> }>(
      '/messages?' + search,
    )
    const messages = await Promise.all(
      (data.messages ?? []).map(({ id }) =>
        gmail<{
          id: string
          snippet?: string
          payload?: { headers?: Array<{ name: string; value: string }> }
        }>(
          '/messages/' +
            encodeURIComponent(id) +
            '?format=metadata&metadataHeaders=From&metadataHeaders=To&metadataHeaders=Subject&metadataHeaders=Date',
        ),
      ),
    )
    return reply(
      JSON.stringify(
        messages.map((message) => ({
          id: message.id,
          snippet: message.snippet,
          headers: message.payload?.headers,
        })),
        null,
        2,
      ),
    )
  },
)
server.tool(
  'gmail_read',
  'Leggi il testo di una email per ID. Non modifica né invia email.',
  { id: z.string().min(1) },
  async ({ id }) => {
    const message = await gmail<{
      id: string
      snippet?: string
      payload?: {
        mimeType?: string
        headers?: Array<{ name: string; value: string }>
        body?: { data?: string }
        parts?: Array<{ mimeType?: string; body?: { data?: string } }>
      }
    }>('/messages/' + encodeURIComponent(id) + '?format=full')
    const headers = message.payload?.headers ?? []
    const parts = [message.payload, ...(message.payload?.parts ?? [])]
    const body = parts
      .filter((part) => part?.mimeType === 'text/plain')
      .map((part) => part?.body?.data)
      .filter(Boolean)
      .map((value) => Buffer.from(value!, 'base64url').toString('utf8'))
      .join('\n')
      .slice(0, 30000)
    return reply(
      JSON.stringify({ id: message.id, headers, snippet: message.snippet, body }, null, 2),
    )
  },
)
await server.connect(new StdioServerTransport())
process.stdin.resume()

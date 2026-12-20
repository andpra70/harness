import { randomUUID } from 'node:crypto'
import type { AgentMessage } from './agent-loop.ts'

const searchTool = 'mcp_playwright_browser_search'
const navigateTool = 'mcp_playwright_browser_navigate'
const queryFormat = {
  type: 'object',
  properties: { query: { type: 'string', minLength: 1, maxLength: 500 } },
  required: ['query'],
  additionalProperties: false,
}

function toolCall(name: string, args: Record<string, unknown>): AgentMessage {
  return {
    role: 'assistant',
    content: '',
    toolCalls: [{ id: randomUUID(), name, arguments: args }],
  }
}

export function playwrightFlow(
  task: string,
  plan: (request: string, format: typeof queryFormat, signal: AbortSignal) => Promise<string>,
) {
  const request = task.match(/^\/skill:playwright\s+([\s\S]+)/)?.[1].trim()
  if (!request) return
  const visit = /\b(naviga|apri|visita|vai|navigate|open|visit)\b/i.test(request)
  const search = /\b(cerca|ricerca|trova|search|find)\b/i.test(request)
  if (/^(come|how|perché|why|spiega|explain)\b/i.test(request)) return

  const url = request.match(/https?:\/\/[^\s<>"']+/i)?.[0].replace(/[),.;]+$/, '')
  const interact =
    /\b(interagisci|clicca|compila|digita|premi|interact|click|fill|type|press)\b/i.test(request)
  if (!visit && !search && !(url && interact)) return
  return async (messages: AgentMessage[], signal: AbortSignal) => {
    const searchResult = messages.find(
      ({ role, toolName }) => role === 'tool' && toolName === searchTool,
    )
    const navigation = messages.find(
      ({ role, toolName }) => role === 'tool' && toolName === navigateTool,
    )
    if (navigation?.content.startsWith('Errore:')) throw Error(navigation.content)
    if (navigation) return
    if (url) return toolCall(navigateTool, { url })

    if (!searchResult) {
      const proposed = await plan(request, queryFormat, signal)
      let query = request
      try {
        const parsed = JSON.parse(proposed)
        if (typeof parsed.query === 'string' && parsed.query.trim()) query = parsed.query.trim()
      } catch {
        // The original request remains a valid SearXNG query.
      }
      return toolCall(searchTool, { query: query.slice(0, 500) })
    }

    if (searchResult.content.startsWith('Errore:')) throw Error(searchResult.content)
    if (!visit && !interact) return
    const { results } = JSON.parse(searchResult.content) as { results: Array<{ url: string }> }
    const first = results[0]
    if (!first) throw Error('SearXNG non ha restituito risultati da aprire.')
    return toolCall(navigateTool, { url: first.url })
  }
}

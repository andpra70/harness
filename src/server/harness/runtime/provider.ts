import type { AgentMessage, AgentTool } from './agent-loop.ts'
import { randomUUID } from 'node:crypto'

type OllamaMessage = { role: string; content: string; tool_calls?: unknown[]; tool_name?: string }
function fromOllama(message: OllamaMessage): AgentMessage {
  const calls = (message.tool_calls || []).map((item: any) => ({
    id:
      item.id || (item.function?.index !== undefined ? String(item.function.index) : randomUUID()),
    name: String(item.function?.name || ''),
    arguments: item.function?.arguments || {},
  }))
  return {
    role: message.role as AgentMessage['role'],
    content: message.content || '',
    ...(calls.length ? { toolCalls: calls } : {}),
    ...(message.tool_name ? { toolCallId: message.tool_name } : {}),
  }
}
export async function ollamaComplete(
  baseUrl: string,
  model: string,
  messages: AgentMessage[],
  tools: AgentTool[],
  signal: AbortSignal,
  onDelta: (text: string) => void = () => {},
): Promise<AgentMessage> {
  const response = await fetch(baseUrl.replace(/\/$/, '') + '/api/chat', {
    method: 'POST',
    signal,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model,
      stream: true,
      messages: messages.map((message) => ({
        role: message.role,
        content: message.content,
        ...(message.toolCalls
          ? {
              tool_calls: message.toolCalls.map((call) => ({
                id: call.id,
                type: 'function',
                function: { name: call.name, arguments: call.arguments },
              })),
            }
          : {}),
        ...(message.toolName ? { tool_name: message.toolName } : {}),
      })),
      tools: tools.map((tool) => ({
        type: 'function',
        function: { name: tool.name, description: tool.description, parameters: tool.parameters },
      })),
      options: { temperature: 0 },
    }),
  })
  if (!response.ok) throw Error(response.status + ' ' + (await response.text()).slice(0, 1000))
  if (!response.body) throw Error('Risposta Ollama senza stream')
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let content = ''
  let finalMessage: OllamaMessage | undefined
  while (true) {
    const { value, done } = await reader.read()
    buffer += decoder.decode(value, { stream: !done })
    const lines = buffer.split('\n')
    buffer = lines.pop() || ''
    for (const line of lines) {
      if (!line.trim()) continue
      const chunk = JSON.parse(line) as { message?: OllamaMessage; error?: string }
      if (chunk.error) throw Error(chunk.error)
      if (chunk.message) {
        finalMessage = chunk.message
        if (chunk.message.content) {
          content += chunk.message.content
          onDelta(chunk.message.content)
        }
      }
    }
    if (done) break
  }
  if (buffer.trim()) {
    const chunk = JSON.parse(buffer) as { message?: OllamaMessage; error?: string }
    if (chunk.error) throw Error(chunk.error)
    if (chunk.message) {
      finalMessage = chunk.message
      if (chunk.message.content) {
        content += chunk.message.content
        onDelta(chunk.message.content)
      }
    }
  }
  if (!finalMessage) throw Error('Risposta Ollama senza messaggio')
  return fromOllama({ ...finalMessage, content })
}

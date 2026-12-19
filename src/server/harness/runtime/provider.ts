import type { AgentMessage, AgentTool } from './agent-loop.ts'
import { randomUUID } from 'node:crypto'

type OllamaMessage = {
  role: string
  content: string
  tool_calls?: unknown[]
  tool_name?: string
}
function fromOllama(message: OllamaMessage): AgentMessage {
  const calls = (message.tool_calls || []).map((item: any) => {
    let args = item.function?.arguments || {}
    if (typeof args === 'string') {
      try {
        args = JSON.parse(args)
      } catch {
        args = {}
      }
    }
    return {
      id: item.id || randomUUID(),
      name: String(item.function?.name || ''),
      arguments: args,
    }
  })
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
  const requestSignal = AbortSignal.any([signal, AbortSignal.timeout(300_000)])
  const response = await fetch(baseUrl.replace(/\/$/, '') + '/api/chat', {
    method: 'POST',
    signal: requestSignal,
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
      think: false,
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
  const toolCalls = new Map<number, any>()
  const collect = (message: OllamaMessage) => {
    finalMessage = { ...(finalMessage || {}), ...message, content }
    for (const [position, call] of (message.tool_calls || []).entries()) {
      const index = call.index ?? call.function?.index ?? position
      const previous = toolCalls.get(index) || { function: { name: '', arguments: {} } }
      const nextName = call.function?.name
      const nextArgs = call.function?.arguments
      let args = previous.function.arguments
      if (typeof nextArgs === 'string') {
        args = (typeof args === 'string' ? args : '') + nextArgs
      } else if (nextArgs && typeof nextArgs === 'object') {
        args = { ...(typeof args === 'object' ? args : {}), ...nextArgs }
      }
      toolCalls.set(index, {
        id: call.id || previous.id,
        type: call.type || 'function',
        function: {
          name: nextName
            ? previous.function.name && nextName.startsWith(previous.function.name)
              ? nextName
              : previous.function.name + nextName
            : previous.function.name,
          arguments: args,
        },
      })
    }
  }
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
        if (chunk.message.content) {
          content += chunk.message.content
          onDelta(chunk.message.content)
        }
        collect(chunk.message)
      }
    }
    if (done) break
  }
  if (buffer.trim()) {
    const chunk = JSON.parse(buffer) as { message?: OllamaMessage; error?: string }
    if (chunk.error) throw Error(chunk.error)
    if (chunk.message) {
      if (chunk.message.content) {
        content += chunk.message.content
        onDelta(chunk.message.content)
      }
      collect(chunk.message)
    }
  }
  if (!finalMessage) throw Error('Risposta Ollama senza messaggio')
  return fromOllama({ ...finalMessage, content, tool_calls: [...toolCalls.values()] })
}

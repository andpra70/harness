import type { AgentMessage, AgentTool } from './agent-loop.ts'
import { randomUUID } from 'node:crypto'

type OllamaMessage = {
  role: string
  content: string
  thinking?: string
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
    ...(message.thinking ? { thinking: message.thinking } : {}),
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
  onThinking?: (text: string) => void,
  generation: { format?: Record<string, unknown>; maxTokens?: number } = {},
): Promise<AgentMessage> {
  const requestSignal = AbortSignal.any([signal, AbortSignal.timeout(300_000)])
  const request = (think: boolean) =>
    fetch(baseUrl.replace(/\/$/, '') + '/api/chat', {
      method: 'POST',
      signal: requestSignal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        stream: true,
        messages: messages.map((message) => ({
          role: message.role,
          content: message.content,
          ...(message.thinking ? { thinking: message.thinking } : {}),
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
        think,
        ...(generation.format ? { format: generation.format } : {}),
        options: {
          temperature: 0,
          ...(generation.maxTokens ? { num_predict: generation.maxTokens } : {}),
        },
      }),
    })
  let response = await request(Boolean(onThinking))
  if (!response.ok) {
    const error = await response.text()
    if (!onThinking || response.status !== 400 || !/does not support thinking/i.test(error))
      throw Error(response.status + ' ' + error.slice(0, 1000))
    response = await request(false)
    if (!response.ok) throw Error(response.status + ' ' + (await response.text()).slice(0, 1000))
  }
  if (!response.body) throw Error('Risposta Ollama senza stream')
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let content = ''
  let thinking = ''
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
  function consume(line: string) {
    if (!line.trim()) return
    const { message, error } = JSON.parse(line) as { message?: OllamaMessage; error?: string }
    if (error) throw Error(error)
    if (!message) return
    if (message.thinking) {
      thinking += message.thinking
      onThinking?.(message.thinking)
    }
    if (message.content) {
      content += message.content
      onDelta(message.content)
    }
    collect(message)
  }
  while (true) {
    const { value, done } = await reader.read()
    buffer += decoder.decode(value, { stream: !done })
    const lines = buffer.split('\n')
    buffer = lines.pop() || ''
    for (const line of lines) consume(line)
    if (done) break
  }
  consume(buffer)
  if (!finalMessage) throw Error('Risposta Ollama senza messaggio')
  return fromOllama({ ...finalMessage, content, thinking, tool_calls: [...toolCalls.values()] })
}

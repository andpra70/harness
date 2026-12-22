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
class OllamaRepetitionError extends Error {
  constructor() {
    super('Generazione Ollama interrotta per ripetizioni consecutive.')
  }
}

function repeatsAtEnd(text: string) {
  const tail = text.slice(-1200).replace(/\s+/g, ' ').trimEnd().toLowerCase()
  const copies = 5
  const maxLength = Math.min(200, Math.floor(tail.length / copies))
  for (let length = 12; length <= maxLength; length++) {
    const phrase = tail.slice(-length)
    if (tail.endsWith(phrase, tail.length - length) && tail.endsWith(phrase.repeat(copies)))
      return true
  }
  return false
}

type GenerationOptions = {
  format?: Record<string, unknown>
  maxTokens?: number
  onRepetition?: () => void
}

export async function ollamaComplete(
  baseUrl: string,
  model: string,
  messages: AgentMessage[],
  tools: AgentTool[],
  signal: AbortSignal,
  onDelta: (text: string) => void = () => {},
  onThinking?: (text: string) => void,
  generation: GenerationOptions = {},
): Promise<AgentMessage> {
  const complete = (context: AgentMessage[]) =>
    streamOllama(baseUrl, model, context, tools, signal, onDelta, onThinking, generation)
  try {
    return await complete(messages)
  } catch (error) {
    if (!(error instanceof OllamaRepetitionError) || !generation.onRepetition || signal.aborted)
      throw error
    generation.onRepetition()
    return complete([
      ...messages,
      {
        role: 'user',
        content:
          'La generazione precedente è stata interrotta per ripetizioni. Riprendi dai risultati disponibili, senza ripetere operazioni già riuscite. Rispondi in modo conciso.',
      },
    ])
  }
}

async function streamOllama(
  baseUrl: string,
  model: string,
  messages: AgentMessage[],
  tools: AgentTool[],
  signal: AbortSignal,
  onDelta: (text: string) => void = () => {},
  onThinking?: (text: string) => void,
  generation: GenerationOptions = {},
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
      if (repeatsAtEnd(thinking)) throw new OllamaRepetitionError()
      onThinking?.(message.thinking)
    }
    if (message.content) {
      content += message.content
      if (repeatsAtEnd(content)) throw new OllamaRepetitionError()
      onDelta(message.content)
    }
    collect(message)
  }
  try {
    while (true) {
      const { value, done } = await reader.read()
      buffer += decoder.decode(value, { stream: !done })
      const lines = buffer.split('\n')
      buffer = lines.pop() || ''
      for (const line of lines) consume(line)
      if (done) break
    }
    consume(buffer)
  } finally {
    await reader.cancel().catch(() => {})
    reader.releaseLock()
  }
  if (!finalMessage) throw Error('Risposta Ollama senza messaggio')
  return fromOllama({ ...finalMessage, content, thinking, tool_calls: [...toolCalls.values()] })
}

import { randomUUID } from 'node:crypto'
import { appendFile, mkdir } from 'node:fs/promises'
import { dirname } from 'node:path'

type AgentToolCall = { id: string; name: string; arguments: Record<string, unknown> }

export type AgentMessage = {
  role: 'system' | 'user' | 'assistant' | 'tool'
  content: string
  thinking?: string
  toolCalls?: AgentToolCall[]
  toolCallId?: string
  toolName?: string
}
export type AgentTool = {
  name: string
  aliases?: string[]
  description: string
  parameters: Record<string, unknown>
  execute: (args: Record<string, unknown>) => Promise<string>
}
export type AgentEvent = { type: string; [key: string]: unknown }
export type AgentLoopOptions = {
  messages: AgentMessage[]
  tools: AgentTool[]
  complete: (
    messages: AgentMessage[],
    tools: AgentTool[],
    signal: AbortSignal,
    onDelta: (text: string) => void,
  ) => Promise<AgentMessage>
  emit?: (event: AgentEvent) => void
  signal?: AbortSignal
  logFile?: string
  checkCompletion?: (successfulCalls: readonly AgentToolCall[]) => string | undefined
  maxContextChars?: number
  summarize?: (messages: AgentMessage[], signal: AbortSignal) => Promise<string>
  model?: string
  rootParentId?: string | null
  onQueues?: (queues: {
    steeringQueue: ReturnType<typeof createQueue>
    followUpQueue: ReturnType<typeof createQueue>
    requestCompact: () => void
  }) => void
}

export function createQueue() {
  const messages: AgentMessage[] = []
  return {
    push: (message: AgentMessage) => messages.push(message),
    drain: () => messages.splice(0),
    get length() {
      return messages.length
    },
  }
}

export async function runAgentLoop(options: AgentLoopOptions) {
  const { messages, tools } = options
  const controller = new AbortController()
  const abort = () => controller.abort(options.signal?.reason)
  options.signal?.addEventListener('abort', abort, { once: true })
  if (options.signal?.aborted) abort()
  const steeringQueue = createQueue()
  const followUpQueue = createQueue()
  let compactRequested = false
  const requestCompact = () => {
    compactRequested = true
  }
  options.onQueues?.({ steeringQueue, followUpQueue, requestCompact })
  let parentId: string | null = options.rootParentId ?? null
  let persistence = Promise.resolve()
  const emit = (event: AgentEvent) => {
    options.emit?.(event)
    if (!options.logFile || event.type === 'stream_delta') return
    const row = { id: randomUUID(), parentId, timestamp: new Date().toISOString(), ...event }
    parentId = row.id
    persistence = persistence.then(async () => {
      await mkdir(dirname(options.logFile!), { recursive: true })
      await appendFile(options.logFile!, JSON.stringify(row) + '\n', { mode: 0o600 })
    })
  }
  const persistMessage = (message: AgentMessage) => emit({ type: 'message', message })
  emit({ type: 'agent_start' })
  if (options.model) emit({ type: 'model_switch', model: options.model })
  for (const message of messages) persistMessage(message)
  let emptyResponses = 0
  let completionRetried = false
  const successfulCalls: AgentToolCall[] = []
  try {
    while (!controller.signal.aborted) {
      const maxChars = options.maxContextChars ?? 120_000
      const contextChars = messages.reduce((total, item) => total + JSON.stringify(item).length, 0)
      const estimatedTokens = Math.ceil(contextChars / 4)
      const manual = compactRequested
      let compacted = false
      if ((contextChars > maxChars || manual) && options.summarize) {
        compactRequested = false
        const keepCount = Math.max(1, messages.length - 9)
        const keep = messages.splice(1, keepCount)
        const summary = await options.summarize(keep, controller.signal)
        const compactedMessage: AgentMessage = {
          role: 'system',
          content: 'Sintesi del contesto precedente:\n' + summary,
        }
        messages.splice(1, 0, compactedMessage)
        emit({ type: 'context_compacted', removedMessages: keep.length, estimatedTokens, summary, manual })
        persistMessage(compactedMessage)
        compacted = true
      }
      const currentChars = messages.reduce((total, item) => total + JSON.stringify(item).length, 0)
      emit({
        type: 'context_usage',
        estimatedTokens: Math.ceil(currentChars / 4),
        windowTokens: Math.ceil(maxChars / 4),
        compacted,
      })
      emit({ type: 'turn_start' })
      const assistant = await options.complete(messages, tools, controller.signal, (text) =>
        emit({ type: 'stream_delta', text }),
      )
      messages.push(assistant)
      persistMessage(assistant)
      const calls = assistant.toolCalls || []
      if (!calls.length) {
        if (!assistant.content.trim()) {
          if (emptyResponses++ === 0) {
            const retry: AgentMessage = {
              role: 'user',
              content:
                'La risposta precedente era vuota. Completa la richiesta con una risposta testuale oppure usa uno strumento disponibile.',
            }
            messages.push(retry)
            persistMessage(retry)
            continue
          }
          throw Error('Il modello ha restituito una risposta vuota senza chiamare strumenti.')
        }
        emptyResponses = 0
        const missing = options.checkCompletion?.(successfulCalls)
        if (missing) {
          if (completionRetried) throw Error(missing + ' Il modello non ha completato le chiamate richieste.')
          completionRetried = true
          const retry: AgentMessage = {
            role: 'user',
            content: missing + ' Usa ora chiamate reali agli strumenti disponibili. Attendi il risultato di ogni operazione prima di passare a quella che ne dipende.',
          }
          emit({ type: 'completion_retry' })
          messages.push(retry)
          persistMessage(retry)
          continue
        }
        if (compactRequested) continue
        if (followUpQueue.length) {
          for (const message of followUpQueue.drain()) {
            messages.push(message)
            persistMessage(message)
          }
          emit({ type: 'turn_end' })
          continue
        }
        emit({ type: 'terminate' })
        break
      }
      for (const call of calls)
        emit({
          type: 'tool_start',
          tool: call.name,
          callId: call.id,
          arguments: call.arguments,
        })
      const results = await Promise.all(
        calls.map(async (call) => {
          const tool = tools.find((candidate) => candidate.name === call.name) ??
            tools.find((candidate) => candidate.aliases?.includes(call.name))
          if (!tool) return { call, error: 'Strumento sconosciuto: ' + call.name }
          const invalid = validateArguments(call.arguments, tool.parameters)
          if (invalid) return { call, error: invalid }
          try {
            const output = await tool.execute(call.arguments)
            return { call, output, toolName: tool.name }
          } catch (error) {
            return { call, error: error instanceof Error ? error.message : String(error) }
          }
        }),
      )
      for (const result of results) {
        if (result.toolName) successfulCalls.push({ ...result.call, name: result.toolName })
        const output = result.error ? 'Errore: ' + result.error : result.output || ''
        emit({
          type: 'tool_result',
          tool: result.call.name,
          callId: result.call.id,
          error: Boolean(result.error),
          output,
        })
        const message: AgentMessage = {
          role: 'tool',
          toolCallId: result.call.id,
          toolName: result.call.name,
          content: output,
        }
        messages.push(message)
        persistMessage(message)
      }
      if (steeringQueue.length)
        for (const message of steeringQueue.drain()) {
          messages.push(message)
          persistMessage(message)
        }
      emit({ type: 'turn_end' })
    }
  } finally {
    emit({ type: 'agent_end', aborted: controller.signal.aborted })
    await persistence
    options.signal?.removeEventListener('abort', abort)
  }
  return { messages, steeringQueue, followUpQueue, abort: () => controller.abort() }
}

function validateArguments(args: unknown, schema: Record<string, any>): string | undefined {
  return validateSchema(args, schema, 'args')
}

function validateSchema(
  value: unknown,
  schema: Record<string, any>,
  path: string,
): string | undefined {
  const expected = Array.isArray(schema.type) ? schema.type : schema.type ? [schema.type] : []
  const actual = value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value
  const typeMatches =
    expected.includes(actual) ||
    (expected.includes('integer') && typeof value === 'number' && Number.isInteger(value))
  if (expected.length && !typeMatches) return path + ' deve essere ' + expected.join(' o ')
  if (
    schema.enum &&
    !schema.enum.some((candidate: unknown) => JSON.stringify(candidate) === JSON.stringify(value))
  )
    return path + ' non è un valore ammesso'
  if (typeof value === 'string') {
    if (schema.minLength !== undefined && value.length < schema.minLength)
      return path + ' è troppo corto'
    if (schema.maxLength !== undefined && value.length > schema.maxLength)
      return path + ' è troppo lungo'
  }
  if (typeof value === 'number') {
    if (schema.minimum !== undefined && value < schema.minimum)
      return path + ' è inferiore al minimo'
    if (schema.maximum !== undefined && value > schema.maximum) return path + ' supera il massimo'
  }
  if (Array.isArray(value) && schema.items) {
    for (let index = 0; index < value.length; index++) {
      const error = validateSchema(value[index], schema.items, path + '[' + index + ']')
      if (error) return error
    }
  }
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const objectValue = value as Record<string, unknown>
    const properties = schema.properties || {}
    for (const key of schema.required || [])
      if (!(key in objectValue)) return path + '.' + key + ' è obbligatorio'
    for (const [key, item] of Object.entries(objectValue)) {
      if (properties[key]) {
        const error = validateSchema(item, properties[key], path + '.' + key)
        if (error) return error
      } else if (schema.additionalProperties === false) return path + '.' + key + ' non è previsto'
      else if (schema.additionalProperties && typeof schema.additionalProperties === 'object') {
        const error = validateSchema(item, schema.additionalProperties, path + '.' + key)
        if (error) return error
      }
    }
  }
}

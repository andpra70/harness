import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { runAgentLoop, type AgentEvent, type AgentMessage } from './agent-loop.ts'
import { loadAgentInstructions } from './instructions.ts'
import { discoverSkills, prepareSkills } from './skills.ts'
import { nativeTools } from './native-tools.ts'
import { ollamaComplete } from './provider.ts'
import { createMcpAdapter } from './mcp-adapter.ts'

let compactBeforeLoop = false
let requestCompactCurrent = () => {
  compactBeforeLoop = true
}
process.on('SIGUSR1', () => requestCompactCurrent())

const { values, positionals } = parseArgs({
  args: process.argv.slice(2),
  allowPositionals: true,
  options: { model: { type: 'string' } },
})
async function json(url: string) {
  const response = await fetch(url, { signal: AbortSignal.timeout(30000) })
  if (!response.ok) throw Error(response.status + ' ' + (await response.text()).slice(0, 500))
  return response.json()
}
async function main() {
  const base = (process.env.OLLAMA_BASE_URL || 'http://127.0.0.1:11434').replace(/\/$/, '')
  const task = positionals.join(' ').trim()
  const model = values.model
  const eventLog = process.env.HARNESS_EVENT_LOG
  if (!task || !model || !eventLog) throw Error('Parametri di esecuzione incompleti')
  const installed = await json(base + '/api/tags')
  if (
    !installed.models.some(
      (item: { name: string }) => item.name.toLowerCase() === model.toLowerCase(),
    )
  )
    throw Error('Modello non installato in Ollama: ' + model)
  const cwd = resolve(process.env.HARNESS_PROJECT_DIR || process.cwd())
  const instructions = await loadAgentInstructions(cwd)
  const skills = await prepareSkills(await discoverSkills(cwd), task)
  const mcp = await createMcpAdapter(cwd)
  const basePrompt =
    'Sei un agente di coding. Risolvi la richiesta usando solo gli strumenti necessari. Per elencare file chiama direttamente il tool MCP workspace files_list (esposto tra i tool disponibili); usa read per leggerli. Se il tool MCP non è disponibile, usa bash con ls o find. Modifica solo quanto richiesto e verifica il risultato. Gli strumenti read, write, edit e bash operano nella directory del progetto; usa percorsi relativi. Rispondi in modo conciso con risultati e verifiche.'
  const messages: AgentMessage[] = [
    { role: 'system', content: basePrompt },
    ...(instructions || mcp.summaries
      ? [
          {
            role: 'system' as const,
            content:
              (instructions ? 'Istruzioni del progetto:\n' + instructions : '') +
              (mcp.summaries ? '\n\nServer MCP disponibili su richiesta:\n' + mcp.summaries : ''),
          },
        ]
      : []),
    ...(skills.catalog.length
      ? [{
          role: 'system' as const,
          content: 'Carica con read_skill le skill pertinenti prima di seguirne le istruzioni. ' +
            'Il catalogo contiene solo metadati. I percorsi delle risorse di una skill sono relativi alla sua directory.\n' +
            JSON.stringify(skills.catalog),
        }]
      : []),
    { role: 'user', content: skills.task },
  ]
  const controller = new AbortController()
  process.once('SIGINT', () => controller.abort('SIGINT'))
  process.once('SIGTERM', () => controller.abort('SIGTERM'))
  const tools = [
    ...nativeTools(cwd),
    ...mcp.directTools,
    ...(mcp.tool ? [mcp.tool] : []),
    ...(skills.tool ? [skills.tool] : []),
  ]
  let rootParentId: string | null = null
  try {
    const rows = (await readFile(eventLog, 'utf8')).trim().split('\n')
    rootParentId = JSON.parse(rows.at(-1) || 'null')?.id || null
  } catch {}
  let updated: AgentMessage[]
  try {
    ;({ messages: updated } = await runAgentLoop({
      messages,
      tools,
      signal: controller.signal,
      logFile: eventLog,
      rootParentId,
      model,
      onQueues: ({ requestCompact }) => {
        requestCompactCurrent = requestCompact
        if (compactBeforeLoop) {
          compactBeforeLoop = false
          requestCompact()
        }
      },
      complete: async (context, availableTools, signal, onDelta) => {
        let deltaBuffer = ''
        let deltaTimer: ReturnType<typeof setTimeout> | undefined
        const flushDelta = () => {
          if (!deltaBuffer) return
          const delta = deltaBuffer
          deltaBuffer = ''
          onDelta(delta)
        }
        try {
          return await ollamaComplete(base, model, context, availableTools, signal, (delta) => {
            deltaBuffer += delta
            if (!deltaTimer) deltaTimer = setTimeout(() => {
              deltaTimer = undefined
              flushDelta()
            }, 40)
          })
        } finally {
          if (deltaTimer) clearTimeout(deltaTimer)
          flushDelta()
        }
      },
      summarize: async (older, signal) => {
        const summary = await ollamaComplete(
          base,
          model,
          [
            {
              role: 'system',
              content:
                'Riassumi il contesto preservando istruzioni, vincoli, fatti, decisioni, file e attività aperte. Sii conciso.',
            },
            ...older,
          ],
          [],
          signal,
        )
        return summary.content
      },
      emit: (event: AgentEvent) => {
        if (event.type === 'stream_delta') {
          console.error(JSON.stringify({ delta: String(event.text || '') }))
          return
        }
        if (event.type === 'context_usage') {
          console.error(JSON.stringify({
            context: {
              tokens: event.estimatedTokens,
              windowTokens: event.windowTokens,
              compacted: event.compacted === true,
            },
          }))
          return
        }
        if (event.type === 'tool_start') {
          const tool = String(event.tool || '')
          const args = (event.arguments || {}) as Record<string, unknown>
          const path = typeof args.path === 'string' ? args.path : ''
          const labels: Record<string, string> = {
            read: 'Legge',
            write: 'Scrive',
            edit: 'Modifica',
            bash: 'Esegue comando',
            read_skill: 'Carica skill',
            mcp_execute: 'Usa strumenti MCP',
          }
          const title =
            labels[tool] ||
            (tool.startsWith('mcp_')
              ? 'Usa MCP · ' + tool.slice(4).replaceAll('_', ' · ')
              : 'Usa strumento')
          const detail =
            path ||
            (tool === 'bash' && typeof args.command === 'string' ? args.command.slice(0, 120) : '')
          console.error(
            JSON.stringify({
              operationId: event.callId,
              title: title + (path ? ' ' + path : ''),
              detail: path ? '' : detail,
            }),
          )
          return
        }
        if (event.type === 'tool_result')
          console.error(
            JSON.stringify({
              operationId: event.callId,
              done: true,
              failed: Boolean(event.error),
              ...(event.error ? { detail: String(event.output || '') } : {}),
            }),
          )
      },
    }))
  } finally {
    try {
      await mcp.close()
    } finally {
      process.stdin.destroy()
    }
  }
  const answer =
    [...updated].reverse().find((message) => message.role === 'assistant' && !message.toolCalls)
      ?.content || ''
  console.log(answer)
}
main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = 1
})

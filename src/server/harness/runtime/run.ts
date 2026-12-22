import { playwrightFlow } from './playwright-flow.ts'
import { randomUUID } from 'node:crypto'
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
  const thinkingEnabled = process.env.HARNESS_OLLAMA_THINKING !== '0'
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
  const controller = new AbortController()
  process.once('SIGINT', () => controller.abort('SIGINT'))
  process.once('SIGTERM', () => controller.abort('SIGTERM'))
  const mcp = await createMcpAdapter(cwd, controller.signal)
  const analystRequest = task.match(/^\/skill:analyst\s+([\s\S]+)/)?.[1] || ''
  const mirrorUrl = /copia|clona|scarica|mirror|mappa del sito|sitemap/i.test(analystRequest)
    ? analystRequest.match(/https?:\/\/[^\s"'<>]+/i)?.[0].replace(/[),.;]+$/, '')
    : undefined
  const basePrompt = [
    `Sei un agente di coding. La directory di lavoro del progetto è ${cwd}.`,
    'Le directory delle skill contengono istruzioni e risorse. Crea e modifica i file nel progetto usando percorsi relativi.',
    'Gli strumenti base sono sempre disponibili in questa sessione. Usa list_files per elencare, read_file per leggere, make_directory per creare directory, write_file o edit_file per salvare, bash_exec per eseguire comandi nel workspace.',
    'Quando la richiesta richiede azioni, invoca gli strumenti disponibili tramite chiamate strutturate. Scrivere JSON o comandi nella risposta non li esegue. Non inventare nomi di strumenti.',
    'Per una richiesta di creare un programma salva prima i file. Dopo la scrittura usa bash_exec per un controllo sintattico, una build o i test appropriati. Avvia il programma nel workspace quando richiesto o quando è una verifica locale priva di effetti esterni.',
    'Modifica solo quanto richiesto. Verifica gli esiti prima di dichiarare il lavoro completato.',
  ].join(' ')
  const prepareBrowser = playwrightFlow(task, async (request, format, signal) =>
    (await ollamaComplete(
      base,
      model,
      [
        { role: 'system', content: 'Trasforma la richiesta in una breve query web per SearXNG. Mantieni l’argomento, i nomi propri e i vincoli della ricerca. Ometti le azioni da fare dopo aver trovato la pagina. Restituisci solo un oggetto JSON con il campo query.' },
        { role: 'user', content: request },
      ],
      [],
      signal,
      undefined,
      undefined,
      { format, maxTokens: 120 },
    )).content,
  )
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
    ...(skills.catalog.length && !prepareBrowser
      ? [{
          role: 'system' as const,
          content: 'Carica con read_skill le skill pertinenti prima di seguirne le istruzioni. ' +
            'Il catalogo contiene solo metadati. I percorsi delle risorse di una skill sono relativi alla sua directory.\n' +
            skills.catalog.map(({ name, description }) => name + ' · ' + description.slice(0, 160)).join('\n'),
        }]
      : []),
    ...(prepareBrowser ? [{
      role: 'system' as const,
      content: 'Usa i risultati MCP della richiesta corrente. Riporta l’URL aperto e rispondi in italiano in poche frasi, con fatti presenti nella pagina. Se un dato manca o è bloccato, dichiaralo.',
    }] : []),
    { role: 'user', content: skills.task },
  ]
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
  const request = task.replace(/^\/skill:[^\s]+\s*/, '')
  const writesFiles =
    /\b(salva|salvalo|salvali|save|scrivi|write|crea|create|genera|generate|fai|aggiungi|modifica|implementa)\b[\s\S]*\b(file|folder|directory|cartell[ae]|programma|program|script)\b/i.test(request)
  const needsFile = /\b(programma|program|script|file)\b/i.test(request)
  const runsProgram =
    writesFiles &&
    /\b(programma|program|script|esegui(?:lo|la)?|compila(?:lo|la)?|run|compile|lancia(?:lo|la)?)\b/i.test(request) &&
    !/\b(?:senza (?:eseguire|compilare)|without (?:running|compiling)|non (?:eseguire|compilare))\b/i.test(request)
  const exampleOnly =
    /\b(?:mostrami|fammi vedere|show me|esempio di|example of|come posso|how (?:can|do) i|senza salvare|without saving|non salvare)\b/i.test(request)
  let updated: AgentMessage[]
  try {
    const target = mirrorUrl ? new URL(mirrorUrl) : undefined
    if (target && target.protocol !== 'https:')
      throw Error('La copia del sito richiede un URL HTTPS pubblico.')
    if (target && !mcp.tool) throw Error('Il server MCP del workspace non è configurato.')
    const outputDir = target
      ? 'site-analysis/' + target.hostname.replace(/[^a-zA-Z0-9.-]/g, '_')
      : undefined
    const mirrorCall = target && mcp.tool && {
      id: randomUUID(),
      name: mcp.tool.name,
      arguments: {
        script: 'return await mcp.call("workspace", "site_mirror", ' +
          JSON.stringify({ url: target.href, outputDir, maxPages: 20, maxDepth: 2 }) + ')',
      },
    }
    if (outputDir)
      messages.push({
        role: 'system',
        content: 'Leggi sitemap.json e le pagine acquisite in ' + outputDir +
          ' con read_file. Basa la sintesi sui contenuti salvati.',
      })
    let mirrorStarted = false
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
      checkCompletion: (successfulCalls) => {
        if (mirrorCall) {
          const reads = successfulCalls.filter(({ name }) =>
            name === 'read_file' || name === 'mcp_workspace_files_read',
          ).map(({ arguments: args }) => String(args.path).replace(/^\.\//, ''))
          const sitemap = outputDir + '/sitemap.json'
          if (!reads.includes(sitemap) || !reads.some((path) =>
            path.startsWith(outputDir + '/') && path.endsWith('.html'),
          ))
            return 'Prima della sintesi leggi sitemap.json e le pagine HTML acquisite.'
          return
        }
        if (exampleOnly || !writesFiles) return
        const writeIndex = successfulCalls.findLastIndex(({ name, arguments: args }) =>
          name === 'write_file' || name === 'edit_file' || (!needsFile && name === 'make_directory') ||
          (needsFile ? /_file_write$/ : /_file_(?:write|mkdir)$/).test(name) ||
          (name === 'mcp_execute' &&
            (needsFile ? /\bfile_write\b/ : /\bfile_(?:write|mkdir)\b/).test(String(args.script))) ||
          (name === 'bash_exec' &&
            (/(?:\btee\b|\btouch\b|(?:^|\s)>{1,2}\s*[^&])/.test(String(args.command)) ||
              (!needsFile && /\bmkdir\b/.test(String(args.command))))),
        )
        if (writeIndex < 0)
          return 'La richiesta prevede modifiche al progetto e non risulta una chiamata di scrittura riuscita. Crea e salva i file nel workspace.'
        if (runsProgram && !successfulCalls.slice(writeIndex).some(({ name, arguments: args }) =>
          name === 'bash_exec' && /(?:^|[;&|\n])\s*(?:(?:bun|node|npm|npx|deno|bash|sh|python3?|make|cargo|go|java|ruby)\b|\.\/)/.test(String(args.command)),
        ))
          return 'Verifica il programma salvato. Esegui con bash_exec il controllo sintattico o la build appropriata, quindi avvia il programma dal workspace.'
      },
      complete: async (context, availableTools, signal, onDelta) => {
        if (mirrorCall && !mirrorStarted) {
          mirrorStarted = true
          return { role: 'assistant', content: '', toolCalls: [mirrorCall] }
        }
        const mirrorResult = mirrorCall && context.find(({ toolCallId }) => toolCallId === mirrorCall.id)
        if (mirrorResult && mirrorResult.content.startsWith('Errore:'))
          throw Error(mirrorResult.content)
        const browserCall = await prepareBrowser?.(context, signal)
        if (browserCall) return browserCall
        let answerBuffer = ''
        let thinkingBuffer = ''
        let timer: ReturnType<typeof setTimeout> | undefined
        const flush = () => {
          timer = undefined
          if (thinkingBuffer) console.error(JSON.stringify({ thinkingDelta: thinkingBuffer }))
          if (answerBuffer) onDelta(answerBuffer)
          answerBuffer = ''
          thinkingBuffer = ''
        }
        const scheduleFlush = () => {
          timer ??= setTimeout(flush, 40)
        }
        try {
          return await ollamaComplete(
            base, model, context, availableTools, signal,
            (delta) => { answerBuffer += delta; scheduleFlush() },
            thinkingEnabled
              ? (delta) => { thinkingBuffer += delta; scheduleFlush() }
              : undefined,
            {
              ...(prepareBrowser ? { maxTokens: 512 } : {}),
              onRepetition: () => {
                if (timer) clearTimeout(timer)
                timer = undefined
                answerBuffer = ''
                thinkingBuffer = ''
                console.error(JSON.stringify({
                  resetAnswer: true,
                  title: 'Ollama · ripetizione interrotta, nuovo tentativo',
                }))
              },
            },
          )
        } finally {
          if (timer) clearTimeout(timer)
          flush()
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
        if (event.type === 'completion_retry') {
          console.error(JSON.stringify({ resetAnswer: true, title: 'Operazioni richieste · nuovo tentativo' }))
          return
        }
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
            read_file: 'Legge',
            list_files: 'Elenca file',
            make_directory: 'Crea directory',
            write: 'Scrive',
            write_file: 'Scrive',
            edit: 'Modifica',
            edit_file: 'Modifica',
            bash: 'Esegue comando',
            bash_exec: 'Esegue comando',
            read_skill: 'Carica skill',
            playwright_wait_for_user: 'Attende intervento nel browser',
            mcp_execute: 'Usa strumenti MCP',
          }
          const title =
            labels[tool] ||
            (tool.startsWith('mcp_')
              ? 'Usa MCP · ' + tool.slice(4).replaceAll('_', ' · ')
              : 'Usa strumento')
          const detail =
            path ||
            ((tool === 'bash' || tool === 'bash_exec') && typeof args.command === 'string' ? args.command.slice(0, 120) : '')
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

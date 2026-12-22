import { planSchema, planPrompt, type WriteTarget } from './write-plan.ts'
import { resolve } from 'node:path'
import { log, toolText, brief, timed } from './log.ts'
import { commands, riskOf } from '../mcp/mcp-risk.ts'
import { randomUUID } from 'node:crypto'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { readFile } from 'node:fs/promises'
import { parseArgs } from 'node:util'
import { createInterface } from 'node:readline/promises'

class PermissionDenied extends Error {}
const { values, positionals } = parseArgs({
  args: process.argv.slice(2),
  allowPositionals: true,
  options: {
    model: { type: 'string' },
    help: { type: 'boolean' },
    list: { type: 'boolean' },
  },
})
async function json(url: string, options: RequestInit = {}) {
  const r = await fetch(url, { signal: AbortSignal.timeout(300000), ...options })
  if (!r.ok) throw Error(r.status + ' ' + (await r.text()).slice(0, 500))
  return r.json()
}
async function main() {
  if (values.help) {
    console.log('node src/server/cli.ts [--list] --model NOME_OLLAMA "richiesta"')
    return
  }
  if (values.list) {
    const installed = await json(
      (process.env.OLLAMA_BASE_URL || 'http://127.0.0.1:11434') + '/api/tags',
    )
    console.log(installed.models.map((item: { name: string }) => item.name).join('\n'))
    return
  }
  const task = positionals.join(' ').trim()
  if (!task) throw Error('Indica la richiesta, oppure usa --help')
  let priorTurns: Array<{ user: string; assistant: string; status: string }> = []
  if (process.env.HARNESS_SESSION_FILE) {
    const saved = JSON.parse(await readFile(process.env.HARNESS_SESSION_FILE, 'utf8'))
    if (Array.isArray(saved.turns)) priorTurns = saved.turns
  }
  const contextTurns = priorTurns
    .filter((turn) => turn.status === 'complete' && turn.user && turn.assistant)
    .slice(-6)
  const contextText = (value: string) =>
    value.length > 3000 ? value.slice(0, 3000) + '\n[contenuto precedente abbreviato]' : value
  const contextMessages = contextTurns.flatMap((turn) => [
    { role: 'user', content: contextText(turn.user) },
    { role: 'assistant', content: contextText(turn.assistant) },
  ])
  let model = values.model
  if (!model) {
    if (!process.stdin.isTTY) throw Error('Specifica --model')
    const rl = createInterface({ input: process.stdin, output: process.stderr })
    try {
      const installed = await json(
        (process.env.OLLAMA_BASE_URL || 'http://127.0.0.1:11434') + '/api/tags',
      )
      const list = installed.models.map((item: { name: string }) => item.name)
      list.forEach((s: string, i: number) => console.error(i + 1, s))
      model = list[Number(await rl.question('Modello: ')) - 1]
    } finally {
      rl.close()
    }
  }
  if (!model) throw Error('Modello Ollama non selezionato')
  const base = (process.env.OLLAMA_BASE_URL || 'http://127.0.0.1:11434') + '/api'
  const installed = await json(base + '/tags')
  if (!installed.models.some((m: any) => m.name.toLowerCase() === model.toLowerCase())) {
    throw Error('Modello non installato in Ollama: ' + model)
  }
  log('Modello ' + model + ' · workspace ' + process.cwd())
  let agentConfig: Record<string, { model?: string; skill?: string }> = {}
  if (process.env.HARNESS_AGENT_CONFIG) {
    try {
      agentConfig = JSON.parse(await readFile(process.env.HARNESS_AGENT_CONFIG, 'utf8'))
    } catch {}
  }
  const defaultSkills: Record<string, string> = {
    analyst: 'Analizza il problema prima dell’esecuzione. Esplora repository e siti/documentazione pubblici richiesti. Puoi usare bash_info per identificare strumenti open source presenti e per scaricare contenuti pubblici in modo limitato e rispettoso; non eseguire contenuti scaricati. Ricostruisci struttura, componenti, dipendenze, workflow e relazioni. Produci sintesi con fonti; non modificare il progetto.',
    planner: 'Scomponi la richiesta in passi verificabili. Pianifica solo file richiesti esplicitamente; per richieste informative non proporre scritture.',
    developer: 'Opera nel workspace con gli strumenti disponibili. Segui il piano, verifica i risultati MCP e riferisci i file modificati.',
    tester: 'Verifica il risultato del developer con letture e controlli disponibili. Non modificare file; segnala evidenze, errori e limiti.',
    deployer: 'Valuta il risultato del tester. Fornisci istruzioni di rilascio solo quando richieste e supportate; non dichiarare deploy eseguiti senza evidenza.',
    security: 'Esegui solo assessment difensivi autorizzati e non distruttivi. Richiedi perimetro esplicito; non fare stealth, evasione IDS/IPS, exploit, persistenza, accesso a credenziali o esfiltrazione. Fornisci inventario, controlli non invasivi, evidenze redatte e mitigazioni.',
  }
  const client = new Client({ name: 'harness', version: '1.0.0' })
  const extraClients = new Map<string, Client>()
  try {
    await client.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: [import.meta.dirname + '/../mcp/server.ts'],
      }),
    )
    const { tools } = await client.listTools()
    const externalTools = []
    for (const [prefix, file] of Object.entries({
      browser: 'playwright.ts',
      mail: 'gmail-read.ts',
      webmcp: 'webmcp.ts',
    })) {
      const extra = new Client({ name: 'harness-' + prefix, version: '1.0.0' })
      await extra.connect(
        new StdioClientTransport({
          command: process.execPath,
          args: [import.meta.dirname + '/../mcp/' + file],
          env: {
            ...process.env,
            PLAYWRIGHT_VISIBLE: process.env.PLAYWRIGHT_VISIBLE === '1' ? '1' : '0',
          },
        }),
      )
      extraClients.set(prefix, extra)
      const listed = await extra.listTools()
      externalTools.push(
        ...listed.tools.map((tool) => ({ ...tool, name: prefix + '__' + tool.name })),
      )
    }
    const allTools = [...tools, ...externalTools]
    async function execute(role: string, name: string, args: Record<string, unknown>) {
      const risk = riskOf(name),
        approval = randomUUID()
      const command =
        name === 'bash_info' ? commands[args.check as keyof typeof commands] : undefined
      const title = role + ' · MCP ' + name + ' · ' + risk
      const detail = JSON.stringify(args, null, 2) + (command ? '\nComando Bash: ' + command : '')
      const web = process.env.HARNESS_EVENTS === '1'
      const input = createInterface({
        input: process.stdin,
        output: web ? undefined : process.stderr,
      })
      let allowed = false
      try {
        log(title + ' · autorizzazione richiesta', detail, { risk, approval })
        if (web || process.stdin.isTTY) {
          const answer = await input.question(web ? '' : 'Eseguire questa operazione? [s/N] ')
          allowed = web ? answer === 'allow ' + approval : /^(s|si|sì)$/i.test(answer.trim())
        }
      } finally {
        input.close()
      }
      log(title + (allowed ? ' · autorizzata' : ' · negata'), '', { risk })
      if (!allowed) throw new PermissionDenied('Esecuzione interrotta. Permesso MCP negato.')
      return timed(role + ' MCP ' + name, async () => {
        const [prefix, toolName] = name.includes('__') ? name.split('__', 2) : ['', name]
        const result = await (extraClients.get(prefix) ?? client).callTool({
          name: toolName,
          arguments: args,
        })
        if (result.isError) throw Error(toolText(result.content))
        return result
      })
    }
    const selectedAgent = process.env.HARNESS_SELECTED_AGENT || ''
    if (selectedAgent) {
      const toolsByAgent: Record<string, string[]> = {
        analyst: ['files_list', 'files_read', 'web_read', 'site_mirror', 'bash_info', 'system_info', 'browser__browser_navigate', 'browser__browser_snapshot'],
        planner: ['files_list', 'files_read'],
        developer: ['files_list', 'files_read', 'file_write', 'file_mkdir', 'bash_info', 'system_info'],
        tester: ['files_list', 'files_read', 'bash_info'],
        deployer: ['files_list', 'files_read', 'bash_info'],
        security: ['files_list', 'files_read', 'system_info', 'network_dns'],
      }
      const result = await agent(selectedAgent, toolsByAgent[selectedAgent] || [], task)
      console.log(result)
      return
    }
    const analystReport = await agent(
      'analyst',
      ['files_list', 'files_read', 'web_read'],
      'Analizza la richiesta e il contesto del workspace. Per siti e workflow remoti usa le fonti e gli strumenti di navigazione disponibili quando richiesto. Restituisci: problema, struttura coinvolta, relazioni, workflow, vincoli e domande aperte. Richiesta: ' + task,
    )
    const planningMessages = [
      {
        role: 'system',
        content:
          (agentConfig.planner?.skill || defaultSkills.planner) + '\n' + planPrompt +
          '\nAnalisi contestuale dell’agente analyst:\n' + analystReport +
          '\nUsa la cronologia precedente per risolvere riferimenti e richieste di continuazione.',
      },
      ...contextMessages,
      { role: 'user', content: task + '\n\nAnalisi dell’analyst:\n' + analystReport },
    ]
    log('Progetto · pianificazione · ' + contextTurns.length + ' turni precedenti')
    const planning = await timed('Piano delle scritture', () =>
      json(base + '/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: agentConfig.planner?.model || model,
          messages: planningMessages,
          format: planSchema,
          stream: false,
          think: false,
          options: { temperature: 0 },
        }),
      }),
    )
    const targets: WriteTarget[] = JSON.parse(planning.message.content).targets
    if (
      !Array.isArray(targets) ||
      targets.some(
        (t) =>
          !t ||
          !['file_write', 'file_mkdir'].includes(t.tool) ||
          typeof t.path !== 'string' ||
          !t.path.trim(),
      )
    )
      throw Error('Piano delle scritture non valido.')
    log('Piano · ' + targets.length + ' operazioni')
    async function agent(role: string, names: string[], request: string) {
      const requestedText = (task + '\n' + request).toLowerCase()
      const browserRequested =
        role === 'ricerca' &&
        /playwright|browser|navig|sito web|pagina web|google|internet|online|ricerc|cerc|hotel|albergo|prezz|disponibil|viagg|voli|ristorant/.test(
          requestedText,
        )
      const googleSearchRequested =
        role === 'ricerca' && /google|cerc|ricerc|search|internet|online/.test(requestedText)
      const mailRequested = /email|e-mail|gmail|posta elettronica|inbox/.test(requestedText)
      const webmcpRequested = /webmcp|strumenti della pagina|tool della pagina/.test(requestedText)
      const enabledExternal = [
        ...(browserRequested
          ? allTools.filter((tool) => tool.name.startsWith('browser__')).map((tool) => tool.name)
          : []),
        ...(mailRequested
          ? allTools.filter((tool) => tool.name.startsWith('mail__')).map((tool) => tool.name)
          : []),
        ...(webmcpRequested
          ? allTools.filter((tool) => tool.name.startsWith('webmcp__')).map((tool) => tool.name)
          : []),
      ]
      names = [...names, ...enabledExternal]
      if (googleSearchRequested) names = names.filter((name) => name !== 'web_read')
      log('Agente ' + role + ' · ' + names.length + ' strumenti disponibili')
      const available = allTools.filter((t) => names.includes(t.name))
      const evidence: string[] = []
      const explicitlyRequested = names.filter((name) => task.includes(name))
      const used = new Set<string>()
      const configured = agentConfig[role]
      const skill =
        configured?.skill || defaultSkills[role] ||
        await readFile(import.meta.dirname + '/../../skills/' + role + '.md', 'utf8').catch(() => '')
      const browserInstruction = googleSearchRequested
        ? ' Avvia la ricerca con browser__browser_navigate usando l’URL Google fornito dal sistema; non usare web_read per questa ricerca.'
        : ''
      const messages = [
        {
          role: 'system',
          content:
            skill +
            browserInstruction +
            ' Workspace: ' +
            process.cwd() +
            '. Rispondi con JSON {"final":"testo"} oppure {"tool":"nome","args":{...}}. Strumenti: ' +
            available
              .map(
                (t) =>
                  t.name + ' — ' + t.description + ' ' + JSON.stringify(t.inputSchema.properties),
              )
              .join('\n'),
        },
        ...contextMessages,
        { role: 'user', content: request },
      ]
      let requiredMirror = false
      if (role === 'analyst' && names.includes('site_mirror')) {
        const urls = [...request.matchAll(/https?:\/\/[^\s"'<>]+/g)].map((match) => {
          try {
            return new URL(match[0].replace(/[),.;]+$/, ''))
          } catch {
            return undefined
          }
        }).filter((url): url is URL => Boolean(url))
        const requestedCopy = /copia|clona|scarica|mirror|mappa del sito|sitemap/i.test(request)
        if (requestedCopy && urls.length) {
          requiredMirror = true
          const target = urls[0]
          if (target.protocol !== 'https:') throw Error('La copia del sito richiede un URL HTTPS pubblico.')
          const outputDir = 'site-analysis/' + target.hostname.replace(/[^a-zA-Z0-9.-]/g, '_')
          const mirrorResult = await execute(role, 'site_mirror', {
            url: target.href,
            outputDir,
            maxPages: 20,
            maxDepth: 2,
          })
          const mirrorText = toolText(mirrorResult.content)
          evidence.push('site_mirror ' + target.href + '\n' + mirrorText)
          messages.push({ role: 'user', content: 'Copia e sitemap creati da site_mirror:\n' + mirrorText + '\nOra leggi sitemap.json e le pagine salvate sotto ' + outputDir + ' con files_list/files_read. Basa la sintesi solo su quei contenuti.' })
          used.add('site_mirror')
        }
      }
      if (googleSearchRequested) {
        const searchUrl = new URL('https://www.google.com/search')
        searchUrl.searchParams.set('q', task)
        const result = await execute(role, 'browser__browser_navigate', { url: searchUrl.href })
        used.add('browser__browser_navigate')
        const record = 'Ricerca Google ' + searchUrl.href + '\n' + toolText(result.content)
        evidence.push(record)
        messages.push({ role: 'user', content: 'Risultato MCP: ' + record })
      }
      const remaining = role === 'progetto' ? [...targets] : []
      if (role === 'progetto' && !remaining.length) {
        const inspect = async (name: string, path: string) => {
          const args = { path }
          const result = await execute(role, name, args)
          used.add(name)
          const record = name + ' ' + path + '\n' + toolText(result.content)
          evidence.push(record)
          messages.push({ role: 'user', content: 'Risultato MCP: ' + record })
          return result.content
        }
        const entries = await inspect('files_list', '.')
        if (
          Array.isArray(entries) &&
          entries.some((e) => e.type === 'text' && e.text.split('\n').includes('package.json'))
        )
          await inspect('files_read', 'package.json')
      }
      const finalSchema = {
        type: 'object',
        properties: { final: { type: 'string', minLength: 1 } },
        required: ['final'],
        additionalProperties: false,
      }
      const actions = available.map((t) => ({
        type: 'object',
        properties: { tool: { const: t.name }, args: t.inputSchema },
        required: ['tool', 'args'],
        additionalProperties: false,
      }))
      let displayed = 0
      const budget = 9 + remaining.length
      for (let step = 0; step < budget; step++) {
        const next = remaining[0]
        if (next)
          messages.push({
            role: 'user',
            content:
              'Operazione da eseguire ora: ' +
              JSON.stringify(next) +
              '. Usa il contenuto richiesto.',
          })
        if (step === budget - 1) messages.push({ role: 'user', content: 'Termina ora con final.' })
        const label = role + ' [' + (step + 1) + '/' + budget + ']'
        const planned = next ? available.find((t) => t.name === next.tool) : undefined
        const format = planned
          ? {
              type: 'object',
              required: ['tool', 'args'],
              additionalProperties: false,
              properties: {
                tool: { const: next.tool },
                args: {
                  ...planned.inputSchema,
                  properties: { ...planned.inputSchema.properties, path: { const: next.path } },
                },
              },
            }
          : step === budget - 1 || !actions.length
            ? finalSchema
            : { oneOf: [finalSchema, ...actions] }
        const payload = {
          model: configured?.model || model,
          messages,
          format,
          options: { temperature: 0 },
          stream: false,
          think: false,
        }
        const body = JSON.stringify(payload)
        log(
          label + ' · Prompt Ollama (' + messages.length + ' messaggi)',
          messages
            .slice(displayed)
            .map((m) => m.role.toUpperCase() + '\n' + m.content)
            .join('\n\n'),
        )
        displayed = messages.length
        const r = await timed(label + ' Ollama', () =>
          json(base + '/chat', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body,
          }),
        )
        const raw = r.message?.content
        log(label + ' · Risposta Ollama', raw || '(vuota)')
        try {
          if (typeof raw !== 'string' || !raw.trim())
            throw Error('Risposta vuota. Ripeti con un oggetto JSON completo.')
          const fenced = raw.trim().match(/^`{3}(?:json)?[ \t]*\r?\n([\s\S]*?)\r?\n`{3}$/i)
          const action = JSON.parse(fenced ? fenced[1] : raw)
          if (
            Object.keys(action).length === 1 &&
            typeof action.final === 'string' &&
            action.final.trim()
          ) {
            if (requiredMirror && !used.has('files_read'))
              throw Error('Prima della sintesi devi leggere sitemap.json e le pagine acquisite con files_list/files_read.')
            if (remaining.length) throw Error('Operazioni ancora da eseguire')
            if (explicitlyRequested.some((name) => !used.has(name)))
              throw Error('Esegui prima gli strumenti richiesti: ' + explicitlyRequested.join(', '))
            if (role === 'ricerca' && !evidence.length) return 'Nessuna fonte esterna verificata.'
            return [action.final, ...evidence].join('\n')
          }
          if (
            (!next && step === budget - 1) ||
            !names.includes(action.tool) ||
            !action.args ||
            typeof action.args !== 'object' ||
            Object.keys(action).some((k) => !['tool', 'args'].includes(k))
          )
            throw Error('Strumento non disponibile per questo ruolo')
          if (
            next &&
            (action.tool !== next.tool ||
              typeof action.args.path !== 'string' ||
              resolve(action.args.path) !== resolve(next.path))
          )
            throw Error('Operazione diversa dal piano')
          const result = await execute(role, action.tool, action.args)
          messages.push({ role: 'assistant', content: raw })
          if (next) remaining.shift()
          used.add(action.tool)
          let record = action.tool + ' ' + JSON.stringify(action.args) + '\n' + toolText(result.content)
          if (action.tool === 'file_write' && typeof action.args.content === 'string') {
            const filePath = String(action.args.path)
            const after = action.args.content as string
            const beforeText = evidence.find((item) => item.startsWith('files_read ' + JSON.stringify({ path: filePath })))
            const beforeMatch = beforeText?.match(/\n([\s\S]*)$/)
            const before = beforeMatch?.[1] || ''
            const oldLines = before ? before.split('\n') : []
            const newLines = after ? after.split('\n') : []
            let prefix = 0
            while (prefix < oldLines.length && prefix < newLines.length && oldLines[prefix] === newLines[prefix]) prefix++
            let suffix = 0
            while (suffix < oldLines.length - prefix && suffix < newLines.length - prefix && oldLines[oldLines.length - 1 - suffix] === newLines[newLines.length - 1 - suffix]) suffix++
            record += '\n@@FILE_SUMMARY@@ ' + JSON.stringify({
              path: filePath,
              added: newLines.length - prefix - suffix,
              removed: oldLines.length - prefix - suffix,
            })
          }
          evidence.push(record)
          messages.push({ role: 'user', content: 'Risultato MCP: ' + record })
        } catch (e) {
          if (e instanceof PermissionDenied) throw e
          log(label + ' · azione respinta · ' + brief(String(e)))
          messages.push({ role: 'user', content: 'Errore: ' + String(e) })
        }
      }
      log(role + ' · raggiunto il limite di 9 iterazioni · risultati raccolti ' + evidence.length)
      if (
        !remaining.length &&
        evidence.length &&
        explicitlyRequested.every((name) => used.has(name))
      )
        return 'Budget esaurito. Risultati MCP raccolti:\n' + evidence.join('\n')
      throw Error(
        'Limite di iterazioni per ' +
          role +
          (remaining.length ? ' · operazioni incomplete: ' + JSON.stringify(remaining) : ''),
      )
    }
    const project = await agent(
      'developer',
      ['files_list', 'files_read', 'file_write', 'file_mkdir', 'bash_info', 'system_info'],
      task,
    )
    const research = await agent('tester', ['files_list', 'files_read', 'bash_info'],
      task + '\nVerifica il lavoro del developer. Rapporto progetto:\n' + project)
    console.log(
      await agent(
        'deployer',
        [],
        [task, 'Rapporto progetto', project, 'Verifica tester', research,
          'Indica i passaggi di deploy solo se richiesti e supportati dalle evidenze.'].join('\n\n'),
      ),
    )
  } finally {
    await Promise.all([...extraClients.values()].map((extra) => extra.close()))
    await client.close()
  }
}
main().catch((e) => {
  console.error(e.message)
  process.exitCode = 1
})

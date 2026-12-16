import { planSchema, planPrompt, type WriteTarget } from './write-plan.ts'
import { resolve } from 'node:path'
import { log, toolText, brief, timed } from './log.ts'
import { commands, riskOf } from '../mcp/mcp-risk.ts'
import { randomUUID } from 'node:crypto'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { readFile } from 'node:fs/promises'
import { spawnSync } from 'node:child_process'
import { parseArgs } from 'node:util'
import { createInterface } from 'node:readline/promises'

class PermissionDenied extends Error {}
const repos = [
  'Abiray/Qwen3.5-9B-abliterated-GGUF',
  'bartowski/huihui-ai_Qwen3-14B-abliterated-GGUF',
]
const browserProvider = ['webgpu', 'webnn'].includes(process.env.HARNESS_BROWSER || '')
  ? process.env.HARNESS_BROWSER
  : undefined
const executorName = browserProvider?.toUpperCase() || 'Ollama'
const collection = 'huihui-ai/qwen4-abliterated'
const { values, positionals } = parseArgs({
  args: process.argv.slice(2),
  allowPositionals: true,
  options: {
    model: { type: 'string' },
    quant: { type: 'string', default: 'Q4_K_M' },
    help: { type: 'boolean' },
    list: { type: 'boolean' },
  },
})
async function json(url: string, options: RequestInit = {}) {
  if (browserProvider && url.endsWith('/chat')) {
    const { messages, format } = JSON.parse(String(options.body))
    const id = randomUUID()
    const rl = createInterface({ input: process.stdin })
    try {
      const answer = rl.question('')
      console.error(JSON.stringify({ inference: id, messages, schema: format }))
      const result = JSON.parse(await answer)
      if (result.id !== id || typeof result.text !== 'string')
        throw Error('Risposta browser non valida')
      return { message: { content: result.text }, done_reason: 'stop' }
    } finally {
      rl.close()
    }
  }
  const r = await fetch(url, { signal: AbortSignal.timeout(300000), ...options })
  if (!r.ok) throw Error(r.status + ' ' + (await r.text()).slice(0, 500))
  return r.json()
}
async function choices() {
  const data = await json('https://huggingface.co/api/collections/' + collection)
  return [
    ...repos,
    ...data.items
      .filter((i: any) => i.type === 'model' && /GGUF/i.test(i.id))
      .map((i: any) => i.id),
  ]
}
async function main() {
  if (values.help) {
    console.log('node harness/cli.ts [--list] [--model 9b|14b|REPO] [--quant Q4_K_M] "richiesta"')
    return
  }
  if (values.list) {
    console.log((await choices()).join('\n'))
    return
  }
  const task = positionals.join(' ').trim()
  if (!task) throw Error('Indica la richiesta, oppure usa --help')
  let repo = values.model
  if (repo === '9b') repo = repos[0]
  if (repo === '14b') repo = repos[1]
  if (!repo || !repos.includes(repo)) {
    const list = await choices()
    if (!repo) {
      if (!process.stdin.isTTY) throw Error('Specifica --model')
      const rl = createInterface({ input: process.stdin, output: process.stderr })
      try {
        list.forEach((s, i) => console.error(i + 1, s))
        repo = list[Number(await rl.question('Modello: ')) - 1]
      } finally {
        rl.close()
      }
    }
    if (!list.includes(repo)) throw Error('Modello non presente nel catalogo GGUF')
  }
  if (!/^[a-zA-Z0-9_.-]+$/.test(values.quant!)) throw Error('Tag di quantizzazione non valido')
  const model = browserProvider
    ? 'Qwen3.5-9B-ONNX-WebGPU-INT4'
    : 'hf.co/' + repo + ':' + values.quant
  const base = 'http://127.0.0.1:11434/api'
  log('Modello ' + model + ' · workspace ' + process.cwd())
  const installed = browserProvider ? { models: [{ name: model }] } : await json(base + '/tags')
  if (!installed.models.some((m: any) => m.name.toLowerCase() === model.toLowerCase())) {
    console.error('Download tramite Ollama:', model)
    const p = spawnSync('ollama', ['pull', model], {
      env: { ...process.env, OLLAMA_HOST: '127.0.0.1:11434' },
      stdio: 'inherit',
    })
    if (p.status !== 0) throw Error('Download fallito. Verifica tag e versione di Ollama.')
  }
  const client = new Client({ name: 'harness', version: '1.0.0' })
  try {
    await client.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: [import.meta.dirname + '/../server.ts'],
      }),
    )
    const { tools } = await client.listTools()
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
        const result = await client.callTool({ name, arguments: args })
        if (result.isError) throw Error(toolText(result.content))
        return result
      })
    }
    const planningMessages = [
      { role: 'system', content: planPrompt },
      { role: 'user', content: task },
    ]
    log('Progetto · pianificazione', planPrompt + '\n' + task)
    const planning = await timed('Piano delle scritture', () =>
      json(base + '/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model,
          messages: planningMessages,
          format: planSchema,
          stream: false,
          think: false,
          options: { temperature: 0 },
        }),
      }),
    )
    log('Piano · risposta ' + executorName, planning.message.content)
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
    async function agent(role: string, names: string[], request: string) {
      log('Agente ' + role + ' · strumenti ' + (names.join(', ') || 'nessuno'))
      const available = tools.filter((t) => names.includes(t.name))
      const evidence: string[] = []
      const explicitlyRequested = names.filter((name) => task.includes(name))
      const used = new Set<string>()
      const skill = await readFile(import.meta.dirname + '/../skills/' + role + '.md', 'utf8')
      const messages = [
        {
          role: 'system',
          content:
            skill +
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
        { role: 'user', content: request },
      ]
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
          model,
          messages,
          format,
          options: { temperature: 0 },
          stream: false,
          think: false,
        }
        const body = JSON.stringify(payload)
        log(
          label + ' · Prompt ' + executorName + ' (' + messages.length + ' messaggi)',
          messages
            .slice(displayed)
            .map((m) => m.role.toUpperCase() + '\n' + m.content)
            .join('\n\n'),
        )
        displayed = messages.length
        const r = await timed(label + ' ' + executorName, () =>
          json(base + '/chat', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body,
          }),
        )
        const raw = r.message?.content
        log(label + ' · Risposta ' + executorName, raw || '(vuota)')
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
          const record =
            action.tool + ' ' + JSON.stringify(action.args) + '\n' + toolText(result.content)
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
      'progetto',
      ['files_list', 'files_read', 'file_write', 'file_mkdir', 'bash_info'],
      task,
    )
    const research = await agent(
      'ricerca',
      ['network_dns', 'web_read'],
      task + '\nRapporto progetto:\n' + project,
    )
    console.log(
      await agent(
        'sintesi',
        [],
        [task, 'Rapporto progetto', project, 'Rapporto ricerca', research].join('\n\n'),
      ),
    )
  } finally {
    await client.close()
  }
}
main().catch((e) => {
  console.error(e.message)
  process.exitCode = 1
})

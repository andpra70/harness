import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { runInNewContext } from 'node:vm'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { SSEClientTransport } from '@modelcontextprotocol/sdk/client/sse.js'
import type { AgentTool } from './agent-loop.ts'
import { randomUUID } from 'node:crypto'
import { createInterface } from 'node:readline'

type McpServerConfig = {
  command?: string
  args?: string[]
  env?: Record<string, string>
  url?: string
  transport?: 'stdio' | 'streamable-http' | 'sse'
  keepAlive?: boolean
  approveTools?: 'destructive' | boolean
  summary?: string
  directTools?: string[]
  directReadOnlyTools?: boolean
  directToolSchemas?: Record<string, { description?: string; inputSchema: Record<string, unknown> }>
}
type RunningServer = { client: Client; config: McpServerConfig }

export async function createMcpAdapter(cwd: string, signal?: AbortSignal) {
  const defaultConfigPath = resolve(import.meta.dirname, '../../../../mcp.json')
  let config: { mcpServers?: Record<string, McpServerConfig> } = {}
  try {
    config = JSON.parse(await readFile(defaultConfigPath, 'utf8'))
  } catch {}
  for (const file of [resolve(cwd, 'mcp.json'), resolve(cwd, '.atlante', 'mcp.json')]) {
    try {
      const projectConfig = JSON.parse(await readFile(file, 'utf8'))
      config = {
        ...config,
        ...projectConfig,
        mcpServers: { ...config.mcpServers, ...projectConfig.mcpServers },
      }
      break
    } catch {}
  }
  const servers = config.mcpServers || {}
  const active = new Map<string, RunningServer>()
  const toolCachePath = resolve(cwd, '.atlante', 'mcp-tools.json')
  let toolCache: Record<
    string,
    Array<{ name: string; description?: string; inputSchema: Record<string, unknown> }>
  > = {}
  try {
    toolCache = JSON.parse(await readFile(toolCachePath, 'utf8'))
  } catch {}
  let approvalChain = Promise.resolve()
  const descriptions = Object.entries(servers)
    .map(
      ([name, item]) =>
        '- ' + name + ': ' + (item.summary || 'MCP server; tool schemas caricate al primo uso.'),
    )
    .join('\n')
  async function connect(name: string, setting: McpServerConfig) {
    const cached = active.get(name)
    if (cached) return cached
    const client = new Client({ name: 'atlante-' + name, version: '1.0.0' })
    let transport
    if (setting.url) {
      const url = new URL(setting.url)
      transport =
        setting.transport === 'sse'
          ? new SSEClientTransport(url)
          : new StreamableHTTPClientTransport(url)
    } else {
      if (!setting.command) throw Error('Configurazione MCP senza command o url: ' + name)
      transport = new StdioClientTransport({
        command: setting.command,
        args: (setting.args || []).map((value) =>
          value.replace(/\$\{([A-Z0-9_]+)\}/g, (_, key: string) =>
            key === 'HARNESS_REPO_ROOT' ? resolve(import.meta.dirname, '../../../../') : process.env[key] || '',
          ),
        ),
        env: { ...process.env, HARNESS_REPO_ROOT: resolve(import.meta.dirname, '../../../../'), ...setting.env },
        cwd,
      })
    }
    await client.connect(transport)
    const connected = { client, config: setting }
    active.set(name, connected)
    return connected
  }
  async function cacheTools(name: string, listed: Awaited<ReturnType<Client['listTools']>>) {
    toolCache[name] = listed.tools.map((item) => ({
      name: item.name,
      description: item.description,
      inputSchema: item.inputSchema as Record<string, unknown>,
    }))
    await mkdir(resolve(cwd, '.atlante'), { recursive: true })
    await writeFile(toolCachePath, JSON.stringify(toolCache, null, 2), { mode: 0o600 })
    return toolCache[name]
  }
  async function discover(name: string) {
    const setting = servers[name]
    if (!setting) throw Error('Server MCP non configurato: ' + name)
    const server = await connect(name, setting)
    try {
      return await cacheTools(name, await server.client.listTools())
    } finally {
      if (!setting.keepAlive) {
        active.delete(name)
        await server.client.close()
      }
    }
  }
  async function getCachedTools(name: string) {
    const setting = servers[name]
    if (!setting) throw Error('Server MCP non configurato: ' + name)
    const cached = toolCache[name]
    if (cached?.length) return cached
    return discover(name)
  }
  async function waitForDecision(entry: { title: string; detail: string; manualBrowser?: boolean }) {
    const approval = randomUUID()
    const previous = approvalChain
    let finish!: () => void
    approvalChain = new Promise<void>((resolveNext) => {
      finish = resolveNext
    })
    await previous
    try {
      signal?.throwIfAborted()
      return await new Promise<boolean>((resolveAnswer) => {
        const input = createInterface({ input: process.stdin })
        const abort = () => input.close()
        input.once('close', () => {
          signal?.removeEventListener('abort', abort)
          resolveAnswer(false)
        })
        input.once('line', (line) => {
          resolveAnswer(line === 'allow ' + approval)
          input.close()
        })
        signal?.addEventListener('abort', abort, { once: true })
        console.error(JSON.stringify({ ...entry, approval }))
      })
    } finally {
      finish()
    }
  }

  async function invoke(serverName: string, toolName: string, args: Record<string, unknown>) {
    const setting = servers[serverName]
    if (!setting) throw Error('Server MCP non configurato: ' + serverName)
    const server = await connect(serverName, setting)
    const listed = await server.client.listTools()
    await cacheTools(serverName, listed)
    const target = listed.tools.find((item) => item.name === toolName)
    if (!target) throw Error('Tool MCP inesistente: ' + serverName + '.' + toolName)
    const destructive = isDestructiveTool(target)
    if (setting.approveTools === true || (setting.approveTools === 'destructive' && destructive)) {
      const approved = await waitForDecision({
        title: 'MCP · autorizzazione richiesta',
        detail: serverName + '.' + toolName + '\n' + JSON.stringify(args, null, 2),
      })
      if (!approved) throw Error('Operazione MCP negata')
    }
    try {
      const result = await server.client.callTool({ name: toolName, arguments: args })
      if (result.isError)
        throw Error(
          result.content.map((item) => (item.type === 'text' ? item.text : '')).join('\n'),
        )
      return result.content
        .map((item) => (item.type === 'text' ? item.text : JSON.stringify(item)))
        .join('\n')
        .slice(0, 12000)
    } finally {
      if (!setting.keepAlive) {
        active.delete(serverName)
        await server.client.close()
      }
    }
  }
  const directTools: AgentTool[] = Object.entries(servers).flatMap(([serverName, setting]) => {
    const selected = setting.directTools || []
    const knownTools = new Map(
      (toolCache[serverName] || []).map((item) => [item.name, item]),
    )
    for (const [name, schema] of Object.entries(setting.directToolSchemas || {}))
      if (!knownTools.has(name)) knownTools.set(name, { name, ...schema })
    return [...knownTools.values()]
      .filter(
        (item) =>
          selected.includes(item.name) ||
          selected.includes(serverName + '/' + item.name) ||
          (setting.directReadOnlyTools === true && !isDestructiveTool(item)),
      )
      .map((item) => ({
        name:
          'mcp_' +
          serverName.replace(/[^a-zA-Z0-9_-]/g, '_') +
          '_' +
          item.name.replace(/[^a-zA-Z0-9_-]/g, '_'),
        description: item.description || 'Tool MCP ' + serverName + '.' + item.name,
        parameters: item.inputSchema,
        execute: (args: Record<string, unknown>) => invoke(serverName, item.name, args),
      }))
  })
  if (
    servers.playwright?.keepAlive &&
    process.env.HARNESS_DOCKER !== '1' &&
    (servers.playwright.env?.PLAYWRIGHT_VISIBLE ?? process.env.PLAYWRIGHT_VISIBLE) === '1'
  ) {
    directTools.push({
      name: 'playwright_wait_for_user',
      description: 'Mantiene aperto Chromium mentre l’utente risolve manualmente una verifica nella pagina. Dopo Continua, legge la stessa pagina.',
      parameters: { type: 'object', properties: {}, additionalProperties: false },
      execute: async () => {
        if (!active.has('playwright')) throw Error('Apri prima la pagina con Playwright.')
        const continued = await waitForDecision({
          title: 'Playwright · intervento manuale',
          detail: 'Completa la verifica nella finestra di Chromium. Poi fai clic su Continua per riprendere dalla stessa pagina.',
          manualBrowser: true,
        })
        if (!continued) throw Error('Intervento manuale annullato.')
        return invoke('playwright', 'browser_snapshot', {})
      },
    })
  }
  const tool: AgentTool | undefined = Object.keys(servers).length
    ? {
        name: 'mcp_execute',
        description:
          'Esegue uno script JavaScript asincrono. Scopri gli schemi al primo uso con `await mcp.tools(server)`, poi concatena chiamate con `await mcp.call(server, tool, args)` e restituisci un risultato compatto. Server configurati:\n' +
          descriptions,
        parameters: {
          type: 'object',
          properties: {
            script: {
              type: 'string',
              description:
                'Snippet JavaScript; usa await mcp.tools(server) per i JSON schema, await mcp.call(server, tool, args) e return per il risultato.',
            },
          },
          required: ['script'],
          additionalProperties: false,
        },
        execute: async ({ script }) => {
          if (typeof script !== 'string' || script.length > 12000)
            throw Error('Script MCP non valido o troppo lungo')
          const bridge = async (serverName: unknown, toolName: unknown, args: unknown) => {
            if (
              typeof serverName !== 'string' ||
              typeof toolName !== 'string' ||
              !args ||
              typeof args !== 'object'
            )
              throw Error('Chiamata MCP non valida')
            return invoke(serverName, toolName, args as Record<string, unknown>)
          }
          const discoverTools = async (serverName: unknown) => {
            if (typeof serverName !== 'string') throw Error('Nome server MCP non valido')
            return getCachedTools(serverName)
          }
          const sandbox = { mcp: Object.freeze({ call: bridge, tools: discoverTools }) }
          const result = await runInNewContext('(async () => {\n' + script + '\n})()', sandbox, {
            timeout: 30000,
            contextCodeGeneration: { strings: false, wasm: false },
          })
          return (typeof result === 'string' ? result : JSON.stringify(result ?? null)).slice(
            0,
            12000,
          )
        },
      }
    : undefined
  return {
    tool,
    directTools,
    summaries: descriptions,
    close: async () => {
      const running = [...active.values()]
      active.clear()
      await Promise.all(running.map(({ client }) => client.close()))
    },
  }
}

function isDestructiveTool(tool: {
  name: string
  annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean }
}) {
  if (tool.annotations?.readOnlyHint === true) return false
  if (tool.annotations?.destructiveHint === true) return true
  return /delete|remove|write|create|update|send|run|execute|mkdir|edit/i.test(tool.name)
}

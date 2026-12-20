import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, realpath, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { fileURLToPath } from 'node:url'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'

async function connect(
  context: TestContext,
  server: string,
  fixture: string | undefined,
  tools: string[],
  { token = '', directory }: { token?: string; directory?: string } = {},
) {
  const workspace =
    directory ?? (await realpath(await mkdtemp(join(tmpdir(), 'atlante-mcp-suite-'))))
  const client = new Client({ name: 'atlante-tests', version: '1.0.0' })
  context.after(async () => {
    try {
      await client.close()
    } finally {
      if (!directory) await rm(workspace, { recursive: true, force: true })
    }
  })
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [
      ...(fixture
        ? ['--import', fileURLToPath(new URL('./fixtures/' + fixture + '.ts', import.meta.url))]
        : []),
      fileURLToPath(new URL('../' + server + '.ts', import.meta.url)),
    ],
    cwd: workspace,
    env: {
      HARNESS_PROJECT_DIR: workspace,
      GMAIL_ACCESS_TOKEN: token,
      PLAYWRIGHT_VISIBLE: '0',
      SEARXNG_BASE_URL: 'https://mcp.test',
      ...(process.env.PLAYWRIGHT_BROWSERS_PATH
        ? { PLAYWRIGHT_BROWSERS_PATH: process.env.PLAYWRIGHT_BROWSERS_PATH }
        : {}),
      ...(process.env.PLAYWRIGHT_EXECUTABLE_PATH
        ? { PLAYWRIGHT_EXECUTABLE_PATH: process.env.PLAYWRIGHT_EXECUTABLE_PATH }
        : {}),
    },
    stderr: 'pipe',
  })
  let stderr = ''
  transport.stderr?.on('data', (chunk) => {
    stderr = (stderr + chunk).slice(-4000)
  })
  try {
    await client.connect(transport, { timeout: 10000 })
  } catch (error) {
    throw new Error('Avvio MCP fallito: ' + stderr, { cause: error })
  }
  assert.deepEqual((await client.listTools()).tools.map(({ name }) => name).sort(), tools.sort())
  return {
    workspace,
    close: () => client.close(),
    async call(name: string, args: Record<string, unknown> = {}, error?: RegExp) {
      const response = await client.callTool({ name, arguments: args }, undefined, {
        timeout: 35000,
      })
      assert.ok(Array.isArray(response.content), JSON.stringify(response))
      const [content] = response.content
      assert.equal(content?.type, 'text', JSON.stringify(response))
      assert.equal(typeof content.text, 'string', JSON.stringify(response))
      const text: string = content.text
      assert.equal(Boolean(response.isError), Boolean(error), text)
      if (error) assert.match(text, error)
      return text
    },
  }
}

const workspaceTools = [
  'files_list',
  'files_read',
  'file_write',
  'file_mkdir',
  'bash_info',
  'system_info',
  'network_dns',
  'web_read',
  'site_mirror',
]

test('MCP salva i byte su disco e li ricarica dopo il riavvio del server', async (context) => {
  const directory = await realpath(await mkdtemp(join(tmpdir(), 'atlante-mcp-io-')))
  context.after(() => rm(directory, { recursive: true, force: true }))
  const workspace = join(directory, 'progetto')
  await mkdir(workspace)

  const path = 'dati/archivio.txt'
  const destination = join(workspace, path)
  const original = 'prima riga\r\nCaffè e ☕\n\n'
  const updated = 'seconda versione\r\nCittà: Bologna\n'
  const outside = join(directory, 'esterno.txt')
  await writeFile(outside, 'Sentinella esterna')

  const writer = await connect(context, 'mcp-server', undefined, workspaceTools, {
    directory: workspace,
  })
  await writer.call('file_write', { path, content: original })
  assert.deepEqual(await readFile(destination), Buffer.from(original, 'utf8'))
  await writer.call('file_write', { path, content: updated }, /EEXIST|esiste/i)
  assert.deepEqual(await readFile(destination), Buffer.from(original, 'utf8'))
  await writer.call('file_write', { path, content: updated, overwrite: true })
  assert.deepEqual(await readFile(destination), Buffer.from(updated, 'utf8'))
  await writer.call(
    'file_write',
    { path: '../esterno.txt', content: 'sostituzione', overwrite: true },
    /workspace/i,
  )
  assert.equal(await readFile(outside, 'utf8'), 'Sentinella esterna')
  await writer.close()

  const reader = await connect(context, 'mcp-server', undefined, workspaceTools, {
    directory: workspace,
  })
  assert.equal(await reader.call('files_list', { path: 'dati' }), 'archivio.txt')
  assert.equal(await reader.call('files_read', { path }), updated)
  const fromDisk = 'creato fuori da MCP\n'
  await writeFile(join(workspace, 'dati', 'disco.txt'), fromDisk, 'utf8')
  assert.equal(await reader.call('files_read', { path: 'dati/disco.txt' }), fromDisk)
  await reader.call('files_read', { path: 'dati/assente.txt' }, /ENOENT/)
  await reader.call('files_read', { path: '../esterno.txt' }, /workspace/i)
  await symlink(outside, join(workspace, 'dati', 'collegamento.txt'))
  await reader.call('files_read', { path: 'dati/collegamento.txt' }, /workspace/i)
  await reader.close()
})

test(
  'MCP workspace legge, scrive e interroga sistema e rete',
  { timeout: 45000 },
  async (context) => {
    const { call, workspace } = await connect(context, 'mcp-server', 'mcp-network', workspaceTools)
    await call('file_mkdir', { path: 'note' })
    assert.ok((await stat(join(workspace, 'note'))).isDirectory())
    await call('file_mkdir', { path: '../esterno' }, /percorso|workspace/i)
    const path = 'note/testo.txt'
    await call('file_write', { path, content: 'prima' })
    await call('file_write', { path, content: 'seconda' }, /EEXIST|esiste/i)
    assert.equal(await readFile(join(workspace, path), 'utf8'), 'prima')
    await call('file_write', { path, content: 'seconda', overwrite: true })
    await call('file_write', { path: '../esterno.txt', content: 'test' }, /percorso|workspace/i)
    await writeFile(join(workspace, 'note/.privato'), 'nascosto')
    assert.equal(await call('files_list', { path: 'note' }), 'testo.txt')
    assert.equal(await call('files_read', { path }), 'seconda')
    await call('files_read', { path: 'note/.privato' }, /workspace/i)
    assert.equal((await call('bash_info', { check: 'directory' })).trim(), workspace)
    assert.ok(JSON.parse(await call('system_info', { section: 'memory' })).totalBytes > 0)
    assert.deepEqual(JSON.parse(await call('network_dns', { host: 'bun.sh' })), [
      { address: '93.184.216.34', family: 4 },
    ])
    const text = await call('web_read', { url: 'https://docs.ollama.com/redirect' })
    assert.match(text, /Pagina iniziale/)
    assert.doesNotMatch(text, /scartami/)
    await call('web_read', { url: 'http://docs.ollama.com/' }, /HTTPS/)
    const mirror = JSON.parse(
      await call('site_mirror', {
        url: 'https://docs.ollama.com/',
        outputDir: 'copia',
        maxPages: 2,
        maxDepth: 1,
      }),
    )
    assert.equal(mirror.savedPages, 2)
    const sitemap = JSON.parse(await readFile(join(workspace, 'copia/sitemap.json'), 'utf8'))
    assert.deepEqual(
      sitemap.pages.map(({ path }: { path: string }) => path),
      ['copia/index.html', 'copia/guida.html'],
    )
    assert.match(await readFile(join(workspace, 'copia/guida.html'), 'utf8'), /Testo della guida/)
    const index = await readFile(join(workspace, 'copia/index.html'), 'utf8')
    assert.match(index, /<title>Indice<\/title>\n/)
    assert.doesNotMatch(index, /scartami/)
  },
)

const gmailTools = ['gmail_search', 'gmail_read']
test('MCP Gmail cerca metadati e legge il testo semplice', async (context) => {
  const { call } = await connect(context, 'mcp/gmail-read', 'mcp-network', gmailTools, {
    token: 'test-token',
  })
  const matches = JSON.parse(
    await call('gmail_search', { query: 'from:test@example.test', maxResults: 2 }),
  )
  assert.deepEqual(matches, [
    {
      id: 'mail/1',
      snippet: 'Anteprima',
      headers: [{ name: 'Subject', value: 'Messaggio di prova' }],
    },
  ])
  const message = JSON.parse(await call('gmail_read', { id: 'mail/1' }))
  assert.equal(message.id, 'mail/1')
  assert.equal(message.body, 'Testo è leggibile')
  await call('gmail_read', { id: 'missing' }, /Gmail API 404/)
})

test('MCP Gmail richiede il token', async (context) => {
  const { call } = await connect(context, 'mcp/gmail-read', 'mcp-network', gmailTools)
  await call('gmail_read', { id: 'mail/1' }, /GMAIL_ACCESS_TOKEN/)
})

test('MCP Playwright naviga e interagisce con un modulo', { timeout: 45000 }, async (context) => {
  const { call } = await connect(context, 'mcp/playwright', 'mcp-browser', [
    'browser_navigate',
    'browser_search',
    'browser_snapshot',
    'browser_click',
    'browser_fill',
    'browser_press',
    'browser_close',
  ])
  await call('browser_navigate', { url: 'file:///tmp/test.html' }, /Protocollo/)
  try {
    const search = JSON.parse(await call('browser_search', { query: 'Bologna & pioggia' }))
    assert.equal(new URL(search.searchUrl).searchParams.get('q'), 'Bologna & pioggia')
    assert.deepEqual(search.results, [{ title: 'Bologna', url: 'https://meteo.test/bologna' }])
    assert.match(await call('browser_navigate', { url: 'https://mcp.test/' }), /Modulo MCP/)
    await call('browser_fill', { label: 'Nome', value: 'Ada' })
    await call('browser_click', { name: 'Conferma' })
    assert.match(await call('browser_snapshot'), /Confermato: Ada/)
    await call('browser_press', { key: 'Escape' })
    assert.match(await call('browser_snapshot'), /Annullato/)
  } finally {
    assert.match(await call('browser_close'), /Browser chiuso/)
  }
})

test(
  'MCP WebMCP elenca e chiama le capability dichiarate dalla pagina',
  { timeout: 45000 },
  async (context) => {
    const { call } = await connect(context, 'mcp/webmcp', 'mcp-browser', [
      'webmcp_navigate',
      'webmcp_list_tools',
      'webmcp_call_tool',
      'webmcp_close',
    ])
    await call('webmcp_navigate', { url: 'file:///tmp/test.html' }, /Protocollo/)
    try {
      await call('webmcp_navigate', { url: 'https://mcp.test/' })
      assert.match(await call('webmcp_list_tools'), /non espone|non abilita/)
      await call('webmcp_call_tool', { name: 'echo' }, /WebMCP non disponibile/)
      assert.match(await call('webmcp_navigate', { url: 'https://mcp.test/tools' }), /Modulo MCP/)
      assert.deepEqual(JSON.parse(await call('webmcp_list_tools')), [{ name: 'echo' }])
      const result = await call('webmcp_call_tool', { name: 'echo', arguments: { value: 'prova' } })
      assert.deepEqual(JSON.parse(result), { name: 'echo', value: 'prova' })
      await call('webmcp_call_tool', { name: 'ignoto' }, /Strumento non dichiarato/)
    } finally {
      assert.match(await call('webmcp_close'), /Browser chiuso/)
    }
  },
)

test('la configurazione predefinita espone Playwright senza una cache MCP', async (context) => {
  const { createMcpAdapter } = await import('../harness/runtime/mcp-adapter.ts')
  const workspace = await mkdtemp(join(tmpdir(), 'atlante-mcp-config-'))
  const adapter = await createMcpAdapter(workspace)
  context.after(async () => {
    try {
      await adapter.close()
    } finally {
      await rm(workspace, { recursive: true, force: true })
    }
  })
  const navigate = adapter.directTools.find(
    ({ name }) => name === 'mcp_playwright_browser_navigate',
  )
  assert.ok(navigate)
  assert.deepEqual(navigate.parameters.required, ['url'])
  assert.ok(adapter.directTools.some(({ name }) => name === 'mcp_playwright_browser_snapshot'))
  assert.ok(adapter.directTools.some(({ name }) => name === 'mcp_playwright_browser_search'))
  await assert.rejects(navigate.execute({ url: 'file:///tmp/test.html' }), /Protocollo URL/)
})

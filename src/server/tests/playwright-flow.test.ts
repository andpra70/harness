import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)

test(
  'la skill Playwright passa da SearXNG JSON a Chromium via MCP con un modello solo testuale',
  { timeout: 60000 },
  async (context) => {
    const workspace = await mkdtemp(join(tmpdir(), 'atlante-browser-flow-'))
    let base = ''
    let searchCalls = 0
    let pageCalls = 0
    let planCalls = 0
    let completionCalls = 0
    let rejectJson = false
    let interact = false
    let finalMessages: Array<{ role: string; tool_name?: string; content: string }> = []

    const server = createServer(async (req, res) => {
      const url = new URL(req.url ?? '/', base)
      if (url.pathname === '/api/tags')
        return res.end(JSON.stringify({ models: [{ name: 'mock' }] }))
      if (url.pathname === '/search') {
        searchCalls++
        if (rejectJson) return res.writeHead(403).end()
        if (
          url.searchParams.get('format') !== 'json' ||
          url.searchParams.get('q') !== 'documentazione Node.js'
        )
          return res.writeHead(400).end('Query inattesa')
        return res.end(
          JSON.stringify({ results: [{ title: 'Documentazione Node.js', url: base + '/guida' }] }),
        )
      }
      if (url.pathname === '/guida') {
        pageCalls++
        return res.writeHead(200, { 'Content-Type': 'text/html' })
          .end(`<title>Documentazione Node.js</title><p>Guida Node.js</p>
            <label>Argomento <input></label><button>Mostra guida</button><output></output>
            <script>
              document.querySelector('button').onclick = () => {
                document.querySelector('output').textContent = 'Aperta la guida ' + document.querySelector('input').value
              }
            </script>`)
      }
      if (url.pathname === '/api/chat') {
        let input = ''
        for await (const chunk of req) input += chunk
        const request = JSON.parse(input)
        if (request.format) {
          planCalls++
          return res.end(
            JSON.stringify({
              message: { role: 'assistant', content: '{"query":"documentazione Node.js"}' },
            }) + '\n',
          )
        }
        for (const name of [
          'read_file',
          'list_files',
          'write_file',
          'edit_file',
          'make_directory',
          'bash_exec',
        ]) {
          assert.ok(
            request.tools.some(
              ({ function: tool }: { function: { name: string } }) => tool.name === name,
            ),
          )
        }
        if (interact) {
          const toolResults = request.messages.filter(
            ({ role }: { role: string }) => role === 'tool',
          )
          const actions = [
            {
              name: 'mcp_playwright_browser_fill',
              arguments: { label: 'Argomento', value: 'File system' },
            },
            { name: 'mcp_playwright_browser_click', arguments: { name: 'Mostra guida' } },
            { name: 'mcp_playwright_browser_snapshot', arguments: {} },
          ]
          const action = actions[toolResults.length - 1]
          if (action) {
            assert.ok(
              request.tools.some(
                ({ function: tool }: { function: { name: string } }) => tool.name === action.name,
              ),
            )
            return res.end(
              JSON.stringify({
                message: { role: 'assistant', tool_calls: [{ function: action }] },
              }) + '\n',
            )
          }
        }
        completionCalls++
        finalMessages = request.messages
        return res.end(
          JSON.stringify({
            message: { role: 'assistant', content: 'Letta la guida Node.js.' },
          }) + '\n',
        )
      }
      return res.writeHead(404).end()
    })
    context.after(async () => {
      await new Promise<void>((done) => server.close(() => done()))
      await rm(workspace, { recursive: true, force: true })
    })
    await new Promise<void>((done, fail) => {
      server.once('error', fail)
      server.listen(0, '127.0.0.1', done)
    })
    const address = server.address()
    assert.ok(address && typeof address !== 'string')
    base = 'http://127.0.0.1:' + address.port

    const run = (log: string, task = 'Cerca e apri la documentazione Node.js') =>
      execFileAsync(
        process.execPath,
        [
          fileURLToPath(new URL('../harness/runtime/run.ts', import.meta.url)),
          '--model',
          'mock',
          '--',
          '/skill:playwright ' + task,
        ],
        {
          cwd: workspace,
          env: {
            ...process.env,
            HARNESS_PROJECT_DIR: workspace,
            HARNESS_EVENT_LOG: log,
            HARNESS_OLLAMA_THINKING: '0',
            OLLAMA_BASE_URL: base,
            SEARXNG_BASE_URL: base,
            PLAYWRIGHT_VISIBLE: '0',
          },
          timeout: 30000,
        },
      )
    const log = join(workspace, 'eventi.jsonl')
    const { stdout } = await run(log)
    assert.match(stdout, /guida Node.js/)
    assert.equal(searchCalls, 1)
    assert.equal(pageCalls, 1)
    assert.equal(planCalls, 1)
    assert.equal(completionCalls, 1)
    const messages = finalMessages.filter(({ role }) => role === 'tool')
    assert.deepEqual(
      messages.map(({ tool_name }) => tool_name),
      ['mcp_playwright_browser_search', 'mcp_playwright_browser_navigate'],
    )
    assert.match(messages[0].content, /\/guida/)
    assert.match(messages[1].content, /Guida Node.js/)
    const events = (await readFile(log, 'utf8'))
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line))
    assert.equal(events.filter(({ type }) => type === 'tool_result').length, 2)

    interact = true
    await run(
      join(workspace, 'interazione.jsonl'),
      'Compila Argomento e clicca Mostra guida su ' + base + '/guida',
    )
    const interactions = finalMessages.filter(({ role }) => role === 'tool')
    assert.deepEqual(
      interactions.map(({ tool_name }) => tool_name),
      [
        'mcp_playwright_browser_navigate',
        'mcp_playwright_browser_fill',
        'mcp_playwright_browser_click',
        'mcp_playwright_browser_snapshot',
      ],
    )
    assert.match(interactions.at(-1)?.content ?? '', /Aperta la guida File system/)
    assert.equal(searchCalls, 1)
    assert.equal(planCalls, 1)
    assert.equal(pageCalls, 2)
    interact = false

    rejectJson = true
    await assert.rejects(
      run(join(workspace, 'errore.jsonl')),
      /HTTP 403 · Verifica che search\.formats includa json/,
    )
    assert.equal(searchCalls, 2)
    assert.equal(pageCalls, 2)
    assert.equal(completionCalls, 2)
  },
)

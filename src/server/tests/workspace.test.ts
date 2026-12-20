import assert from 'node:assert/strict'
import { mkdtemp, readFile, realpath, rm, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

test('creazione annidata, tentativi ripetuti e confini del workspace', async () => {
  const work = await mkdtemp(join(tmpdir(), 'atlante-mcp-'))
  const previous = process.cwd()
  try {
    process.chdir(work)
    const { makeDirectory, writeSource, readSource, listSources } =
      await import('../mcp/workspace.ts')
    const path = './pippo/descrizione.md'
    await writeSource(path, 'prima', true)
    assert.equal(await readFile(path, 'utf8'), 'prima')
    await writeSource(path, 'seconda', true)
    assert.equal(await readFile(path, 'utf8'), 'seconda')
    await rm(path)
    await assert.rejects(writeSource(path, 'obsoleto', true, 'versione precedente'), {
      code: 'ENOENT',
    })
    const ignore = '# Pippo project\nnode_modules/\n.env\n.git\n.gitignore\n.DS_Store\n*~*\n*.log'
    await writeSource('./pippo/.gitignore', ignore)
    assert.equal((await readSource('./pippo/.gitignore')).content, ignore)
    assert.deepEqual(await listSources('pippo'), [{ name: '.gitignore', directory: false }])
    await assert.rejects(writeSource('./pippo/.env', 'test'))
    await assert.rejects(writeSource('./pippo/.git/config', 'test'))
    await writeSource('nuova/cartella/profonda/file.txt', 'contenuto')
    assert.equal(await readFile('nuova/cartella/profonda/file.txt', 'utf8'), 'contenuto')
    await makeDirectory('esempi/demo')
    await makeDirectory('esempi/demo')
    await writeSource('esempi/demo/testo.txt', 'ciao')
    await assert.rejects(writeSource('esempi/demo/testo.txt', 'altro'), { code: 'EEXIST' })
    assert.equal(await readFile('esempi/demo/testo.txt', 'utf8'), 'ciao')
    await assert.rejects(makeDirectory('../esterno'))
    await symlink(previous, 'collegamento')
    await assert.rejects(makeDirectory('collegamento/esterno'))
    await assert.rejects(writeSource('collegamento/esterno/file.txt', 'test'))
    const { nativeTools } = await import('../harness/runtime/native-tools.ts')
    const { runAgentLoop } = await import('../harness/runtime/agent-loop.ts')
    const tools = nativeTools(work)
    assert.deepEqual(
      tools.map(({ name }) => name),
      ['read_file', 'write_file', 'edit_file', 'list_files', 'make_directory', 'bash_exec'],
    )
    const steps = [
      ['make_directory', { path: 'base' }],
      ['write_file', { path: 'base/testo.txt', content: 'iniziale' }],
      ['edit_file', { path: 'base/testo.txt', oldText: 'iniziale', newText: 'finale' }],
      ['read_file', { path: 'base/testo.txt' }],
      ['list_files', { path: 'base' }],
      ['bash_exec', { command: 'pwd' }],
      ['read', { path: 'base/testo.txt' }],
    ] as const
    const completed = await runAgentLoop({
      messages: [{ role: 'user', content: 'Verifica gli strumenti di base' }],
      tools,
      complete: async (messages) => {
        const index = messages.filter(({ role }) => role === 'tool').length
        const step = steps[index]
        return {
          role: 'assistant',
          content: step ? '' : 'Verificato',
          ...(step
            ? { toolCalls: [{ id: String(index), name: step[0], arguments: step[1] }] }
            : {}),
        }
      },
    })
    const output = completed.messages
      .filter(({ role }) => role === 'tool')
      .map(({ content }) => content)
    assert.equal(output[3], 'finale')
    assert.deepEqual(JSON.parse(output[4]), [{ name: 'testo.txt', directory: false }])
    assert.equal(output[5].trim(), await realpath(work))
    assert.equal(output[6], 'finale')
    assert.equal(await readFile('base/testo.txt', 'utf8'), 'finale')
  } finally {
    process.chdir(previous)
    await rm(work, { recursive: true, force: true })
  }
})

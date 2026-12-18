import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

test('creazione annidata, tentativi ripetuti e confini del workspace', async () => {
  const work = await mkdtemp(join(tmpdir(), 'atlante-mcp-'))
  const previous = process.cwd()
  try {
    process.chdir(work)
    const { makeDirectory, writeSource, readSource, listSources } = await import('../harness/mcp/workspace.ts')
    const path = './pippo/descrizione.md'
    await writeSource(path, 'prima', true)
    assert.equal(await readFile(path, 'utf8'), 'prima')
    await writeSource(path, 'seconda', true)
    assert.equal(await readFile(path, 'utf8'), 'seconda')
    await rm(path)
    await assert.rejects(writeSource(path, 'obsoleto', true, 'versione precedente'), { code: 'ENOENT' })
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
  } finally {
    process.chdir(previous)
    await rm(work, { recursive: true, force: true })
  }
})

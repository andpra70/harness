import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { discoverSkills, prepareSkills } from '../harness/runtime/skills.ts'

test('scoperta, precedenza e caricamento su richiesta delle skill', async (context) => {
  const root = await mkdtemp(join(tmpdir(), 'atlante-skills-'))
  context.after(() => rm(root, { recursive: true, force: true }))
  const home = join(root, 'home')
  const repository = join(root, 'repo')
  const project = join(repository, 'packages', 'app')
  const write = async (path: string, text: string) => {
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, text)
  }

  await mkdir(join(repository, '.git'), { recursive: true })
  await write(
    join(project, '.agents/skills/report/SKILL.md'),
    '---\nname: report\ndescription: >\n  Produce un rapporto\n  del progetto\n---\n\nISTRUZIONI DEL PROGETTO',
  )
  await write(
    join(home, '.agents/skills/report/SKILL.md'),
    '---\nname: report\ndescription: Versione globale\n---\nISTRUZIONI GLOBALI',
  )
  await write(
    join(repository, '.pi/skills/publish.md'),
    '---\nname: publish\ndescription: Pubblica un rapporto\ndisable-model-invocation: true\n---\nISTRUZIONI DI PUBBLICAZIONE',
  )
  await write(
    join(home, '.pi/agent/skills/global.md'),
    '---\nname: global\ndescription: Skill Pi utente\n---\nISTRUZIONI PI',
  )
  await write(
    join(root, '.agents/skills/outside/SKILL.md'),
    '---\nname: outside\ndescription: Fuori dal repository\n---\nISTRUZIONI',
  )
  await write(join(project, '.agents/skills/invalid/SKILL.md'), 'File senza frontmatter')
  await symlink(join(project, '.agents/skills'), join(project, '.agents/skills/cycle'), 'dir')

  const skills = await discoverSkills(project, home)
  assert.ok(skills.some(({ name }) => name === 'developer'))
  assert.ok(skills.some(({ name }) => name === 'global'))
  assert.ok(!skills.some(({ name }) => ['outside', 'invalid'].includes(name)))
  const prepared = await prepareSkills(skills, 'Prepara un rapporto')
  assert.equal(prepared.task, 'Prepara un rapporto')
  assert.equal(
    prepared.catalog.find(({ name }) => name === 'report')?.description,
    'Produce un rapporto del progetto',
  )
  assert.ok(!prepared.catalog.some(({ name }) => name === 'publish'))
  assert.doesNotMatch(JSON.stringify(prepared.catalog), /ISTRUZIONI/)
  assert.ok(prepared.tool)
  const loaded = JSON.parse(await prepared.tool.execute({ name: 'report' }))
  assert.equal(loaded.instructions, 'ISTRUZIONI DEL PROGETTO')
  assert.equal(loaded.skillResourceDirectory, join(project, '.agents/skills/report'))
  await assert.rejects(prepared.tool.execute({ name: 'publish' }), /non disponibile/)

  const explicit = await prepareSkills(skills, '/skill:publish Pubblica la versione 1.2.3')
  assert.match(explicit.task, /ISTRUZIONI DI PUBBLICAZIONE/)
  assert.match(explicit.task, /Pubblica la versione 1\.2\.3/)
  await assert.rejects(prepareSkills(skills, '/skill:assente'), /Skill sconosciuta/)
})

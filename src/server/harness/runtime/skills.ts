import { readdir, readFile, realpath, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parse } from 'yaml'
import type { AgentTool } from './agent-loop.ts'

type Skill = {
  name: string
  description: string
  path: string
  explicitOnly: boolean
}

const repository = fileURLToPath(new URL('../../../../', import.meta.url))
const skillName = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

function frontmatter(source: string) {
  return source.match(/^\uFEFF?---[ \t]*\r?\n([\s\S]*?)^---[ \t]*(?:\r?\n|$)/m)
}

async function readMetadata(path: string): Promise<Skill | undefined> {
  const source = await readFile(path, 'utf8')
  const header = frontmatter(source)
  if (header?.index !== 0) return
  const metadata = parse(header[1], { maxAliasCount: 0 })
  const { name, description } = metadata ?? {}
  if (
    typeof name !== 'string' ||
    name.length > 64 ||
    !skillName.test(name) ||
    typeof description !== 'string' ||
    !description.trim()
  )
    return
  return {
    name,
    description: description.trim(),
    path,
    explicitOnly: metadata['disable-model-invocation'] === true,
  }
}

export async function discoverSkills(cwd: string, home = homedir()) {
  const roots: Array<{ path: string; standalone?: boolean }> = []
  for (let directory = resolve(cwd); ; directory = dirname(directory)) {
    roots.push(
      { path: join(directory, '.pi', 'skills'), standalone: true },
      { path: join(directory, '.agents', 'skills') },
    )
    if (
      dirname(directory) === directory ||
      (await stat(join(directory, '.git')).catch(() => undefined))
    )
      break
  }
  roots.push(
    { path: join(home, '.pi', 'agent', 'skills'), standalone: true },
    { path: join(home, '.agents', 'skills') },
    { path: join(repository, 'src', 'server', 'skills') },
    { path: join(repository, '.atlante', 'anthropic-skills', 'skills') },
  )

  const skills = new Map<string, Skill>()
  const visited = new Set<string>()
  async function add(path: string) {
    try {
      const skill = await readMetadata(path)
      if (!skill) {
        console.error('Skill ignorata per frontmatter non valido: ' + path)
      } else if (skills.has(skill.name) && skills.get(skill.name)?.path !== path) {
        console.error('Skill duplicata ignorata: ' + path)
      } else {
        skills.set(skill.name, skill)
      }
    } catch (error) {
      console.error('Skill non leggibile: ' + path + ' · ' + String(error))
    }
  }
  async function scan(path: string, standalone = false) {
    const directory = await realpath(path).catch(() => undefined)
    if (!directory || visited.has(directory)) return
    visited.add(directory)
    const entries = await readdir(directory, { withFileTypes: true }).catch(() => [])
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (entry.name.startsWith('.') || entry.name === 'node_modules') continue
      const child = join(directory, entry.name)
      const kind = entry.isSymbolicLink() ? await stat(child).catch(() => undefined) : entry
      if (kind?.isDirectory()) await scan(child)
      else if (
        kind?.isFile() &&
        (entry.name === 'SKILL.md' || (standalone && entry.name.endsWith('.md')))
      )
        await add(child)
    }
  }

  for (const { path, standalone } of roots) await scan(path, standalone)
  return [...skills.values()]
}

async function loadSkill(skill: Skill) {
  const source = await readFile(skill.path, 'utf8')
  const header = frontmatter(source)
  const instructions = header?.index === 0 ? source.slice(header[0].length).trim() : source.trim()
  return JSON.stringify({ name: skill.name, skillResourceDirectory: dirname(skill.path), instructions })
}

export async function prepareSkills(skills: Skill[], task: string) {
  const command = task.match(/^\/skill:([^\s]*)(?:\s+([\s\S]*))?$/)
  const selected = command && skills.find(({ name }) => name === command[1])
  if (command && !selected) throw Error('Skill sconosciuta: ' + command[1])
  const automatic = new Map(
    skills.filter(({ explicitOnly }) => !explicitOnly).map((skill) => [skill.name, skill]),
  )
  const catalog = [...automatic.values()].map(({ name, description, path }) => ({
    name,
    description,
    path,
  }))
  const tool: AgentTool | undefined = automatic.size
    ? {
        name: 'read_skill',
        description: 'Carica le istruzioni complete di una skill elencata nel catalogo.',
        parameters: {
          type: 'object',
          properties: { name: { type: 'string' } },
          required: ['name'],
          additionalProperties: false,
        },
        execute: async ({ name }) => {
          const skill = typeof name === 'string' ? automatic.get(name) : undefined
          if (!skill) throw Error('Skill non disponibile per il caricamento automatico')
          return loadSkill(skill)
        },
      }
    : undefined
  return {
    catalog,
    tool,
    task: selected
      ? 'Skill selezionata esplicitamente:\n' +
        (await loadSkill(selected)) +
        '\n\nRichiesta:\n' +
        (command[2]?.trim() || 'Applica le istruzioni della skill.')
      : task,
  }
}

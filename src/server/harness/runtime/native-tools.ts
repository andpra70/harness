import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { resolve, relative, sep } from 'node:path'
import type { AgentTool } from './agent-loop.ts'
import { isExcludedName } from '../../mcp/source-name.ts'
import { listSources, makeDirectory, readSource, writeSource } from '../../mcp/workspace.ts'

const execFileAsync = promisify(execFile)
export function nativeTools(cwd: string): AgentTool[] {
  const root = resolve(cwd)
  function safePath(path: unknown) {
    if (typeof path !== 'string' || !path.trim()) throw Error('Percorso richiesto')
    const target = resolve(root, path)
    const relativePath = relative(root, target)
    const parts = relativePath.split(sep)
    if (
      target !== root &&
      (relativePath === '..' || relativePath.startsWith('..' + sep) || parts.some(isExcludedName))
    )
      throw Error('Percorso fuori dal workspace')
    return target
  }
  return [
    {
      name: 'read_file',
      aliases: ['read'],
      description: 'Legge un file UTF-8 del workspace.',
      parameters: {
        type: 'object',
        properties: { path: { type: 'string' } },
        required: ['path'],
        additionalProperties: false,
      },
      execute: async ({ path }) => {
        const content = (await readSource(relative(root, safePath(path)))).content
        return content.length > 48_000
          ? content.slice(0, 48_000) + '\n[contenuto abbreviato]'
          : content
      },
    },
    {
      name: 'write_file',
      aliases: ['write'],
      description: 'Crea o sovrascrive un file UTF-8 nel workspace.',
      parameters: {
        type: 'object',
        properties: { path: { type: 'string' }, content: { type: 'string' } },
        required: ['path', 'content'],
        additionalProperties: false,
      },
      execute: async ({ path, content }) => {
        if (typeof content !== 'string') throw Error('Contenuto testuale richiesto')
        const target = safePath(path)
        await writeSource(relative(root, target), content, true)
        return 'File scritto: ' + relative(root, target)
      },
    },
    {
      name: 'edit_file',
      aliases: ['edit'],
      description: 'Sostituisce una stringa esatta in un file; richiede una sola corrispondenza.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string' },
          oldText: { type: 'string' },
          newText: { type: 'string' },
        },
        required: ['path', 'oldText', 'newText'],
        additionalProperties: false,
      },
      execute: async ({ path, oldText, newText }) => {
        if (typeof oldText !== 'string' || !oldText || typeof newText !== 'string')
          throw Error('Testi di modifica non validi')
        const target = safePath(path)
        const current = await readSource(relative(root, target))
        const original = current.content
        const first = original.indexOf(oldText)
        if (first < 0 || original.indexOf(oldText, first + oldText.length) >= 0)
          throw Error('Il testo deve comparire una sola volta')
        await writeSource(
          relative(root, target),
          original.slice(0, first) + newText + original.slice(first + oldText.length),
          true,
          current.version,
        )
        return 'Modifica applicata: ' + relative(root, target)
      },
    },
    {
      name: 'list_files',
      description:
        'Elenca file e directory visibili del workspace. Ometti path per partire dalla radice.',
      parameters: {
        type: 'object',
        properties: { path: { type: 'string' } },
        additionalProperties: false,
      },
      execute: async ({ path = '.' }) => {
        const entries = await listSources(relative(root, safePath(path)))
        return JSON.stringify(entries.slice(0, 300))
      },
    },
    {
      name: 'make_directory',
      description: 'Crea una directory nel workspace e le directory genitrici mancanti.',
      parameters: {
        type: 'object',
        properties: { path: { type: 'string', minLength: 1 } },
        required: ['path'],
        additionalProperties: false,
      },
      execute: async ({ path }) => {
        const destination = relative(root, safePath(path))
        await makeDirectory(destination)
        return 'Directory disponibile: ' + (destination || '.')
      },
    },
    {
      name: 'bash_exec',
      aliases: ['bash'],
      description: 'Esegue un comando Bash nella directory del workspace.',
      parameters: {
        type: 'object',
        properties: { command: { type: 'string' } },
        required: ['command'],
        additionalProperties: false,
      },
      execute: async ({ command }) => {
        if (typeof command !== 'string' || !command.trim()) throw Error('Comando richiesto')
        const result = await execFileAsync('bash', ['-c', command], {
          cwd: root,
          timeout: 120_000,
          maxBuffer: 2 * 1024 * 1024,
        })
        return [result.stdout, result.stderr].filter(Boolean).join('\n').slice(0, 20000)
      },
    },
  ]
}

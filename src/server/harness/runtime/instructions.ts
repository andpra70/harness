import { homedir } from 'node:os'
import { readFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'

export async function loadAgentInstructions(cwd: string) {
  const home = resolve(homedir())
  const globalFiles = [
    resolve(home, 'AGENTS.md'),
    resolve(home, '.config', 'AGENTS.md'),
    resolve(home, '.agents', 'AGENTS.md'),
  ]
  const dirs: string[] = []
  let current = resolve(cwd)
  while (true) {
    dirs.unshift(current)
    const parent = dirname(current)
    if (parent === current) break
    current = parent
  }
  const paths = [...globalFiles, ...dirs.map((directory) => resolve(directory, 'AGENTS.md'))]
  const unique = [...new Set(paths)]
  const loaded = await Promise.all(
    unique.map(async (path) => {
      try {
        return '# ' + path + '\n' + (await readFile(path, 'utf8'))
      } catch {
        return ''
      }
    }),
  )
  return loaded.filter(Boolean).join('\n\n')
}

import { isExcludedName } from './source-name.ts'
import { lstat, mkdir, open, readdir, realpath, rename, unlink, link } from 'node:fs/promises'
import { resolve, relative, sep, dirname, join } from 'node:path'
import { randomUUID, createHash } from 'node:crypto'
import { constants } from 'node:fs'

const root = resolve(process.env.HARNESS_PROJECT_DIR || process.cwd())
function workspacePath(path: string) {
  const absolute = resolve(root, path)
  if (relative(root, absolute).split(sep).some(isExcludedName))
    throw Error('Percorso fuori dal workspace visibile')
  return absolute
}
async function location(path: string) {
  const absolute = workspacePath(path)
  const ancestor = absolute === root ? root : dirname(absolute)
  if ((await realpath(ancestor)) !== ancestor) throw Error('Directory collegata non consentita')
  return absolute
}
export async function listSources(path: string) {
  const dir = await location(path)
  if (!(await lstat(dir)).isDirectory()) throw Error('Directory richiesta')
  return (await readdir(dir, { withFileTypes: true }))
    .filter((e) => !isExcludedName(e.name) && (e.isFile() || e.isDirectory()))
    .map((e) => ({ name: e.name, directory: e.isDirectory() }))
    .sort((a, b) => Number(b.directory) - Number(a.directory) || a.name.localeCompare(b.name))
}
export async function readSource(path: string) {
  const file = await open(
    await location(path),
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  )
  try {
    const stat = await file.stat()
    if (!stat.isFile() || stat.size > 1024 * 1024)
      throw Error('Editor disponibile per file di testo fino a 1 MiB')
    const bytes = await file.readFile()
    if (bytes.includes(0)) throw Error('File binario')
    return {
      content: new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes),
      version: createHash('sha256').update(bytes).digest('hex'),
    }
  } finally {
    await file.close()
  }
}
export async function makeDirectory(path: string) {
  const destination = workspacePath(path)
  let current = root
  for (const part of relative(root, destination).split(sep).filter(Boolean)) {
    current = join(current, part)
    try {
      await mkdir(await location(current))
    } catch (error) {
      if (
        (error as NodeJS.ErrnoException).code !== 'EEXIST' ||
        !(await lstat(current)).isDirectory()
      )
        throw error
    }
  }
}
const pending = new Set<string>()
export async function writeSource(
  path: string,
  content: string,
  overwrite = false,
  version?: string,
) {
  const dest = workspacePath(path)
  if (Buffer.byteLength(content) > 1024 * 1024) throw Error('Limite di scrittura 1 MiB')
  if (pending.has(dest)) throw Error('Scrittura già in corso')
  pending.add(dest)
  const tmp = join(dirname(dest), '.edit-' + randomUUID())
  try {
    if (version === undefined) await makeDirectory(dirname(dest))
    await location(dest)
    const existing = overwrite
      ? await lstat(dest).catch((error: NodeJS.ErrnoException) => {
          if (error.code === 'ENOENT' && version === undefined) return undefined
          throw error
        })
      : undefined
    if (existing && !existing.isFile()) throw Error('File regolare richiesto')
    const file = await open(tmp, 'wx', existing?.mode ?? 0o666)
    try {
      await file.writeFile(content)
      if (existing) await file.chmod(existing.mode & 0o777)
    } finally {
      await file.close()
    }
    if (version !== undefined && (await readSource(path)).version !== version)
      throw Error('Il file è cambiato sul disco. Riaprilo prima di salvare.')
    if (existing) await rename(tmp, dest)
    else await link(tmp, dest)
  } finally {
    pending.delete(dest)
    await unlink(tmp).catch(() => {})
  }
}

import { existsSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

try {
  await import('node-pty')
} catch {
  const root = fileURLToPath(new URL('../../', import.meta.url))
  const result = spawnSync(
    process.execPath,
    [
      'node_modules/node-gyp/bin/node-gyp.js',
      'rebuild',
      '--directory',
      'node_modules/node-pty',
      ...(existsSync('/usr/include/node/node.h') ? ['--nodedir=/usr'] : []),
    ],
    { cwd: root, stdio: 'inherit' },
  )
  if (result.error)
    throw new Error('Compilazione del terminale non riuscita', { cause: result.error })
  if (result.status !== 0) process.exit(result.status || 1)
}

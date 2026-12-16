export function log(title: string, detail = '', meta: { risk?: string; approval?: string } = {}) {
  const time = new Date().toLocaleTimeString('it-IT')
  if (process.env.HARNESS_EVENTS === '1') {
    console.error(JSON.stringify({ time, title, detail, ...meta }))
  } else {
    const color =
      process.stderr.isTTY && meta.risk
        ? { lettura: '\x1b[32m', pericolosa: '\x1b[33m', 'molto pericolosa': '\x1b[31m' }[
            meta.risk
          ] || ''
        : ''
    console.error(
      time +
        '  ' +
        color +
        title +
        (color ? '\x1b[0m' : '') +
        (detail
          ? '\n' +
            detail
              .split('\n')
              .map((line) => '    ' + line)
              .join('\n') +
            '\n'
          : ''),
    )
  }
}
export function toolText(content: unknown) {
  if (!Array.isArray(content)) return JSON.stringify(content)
  return content
    .map((block) => (block.type === 'text' ? block.text : JSON.stringify(block)))
    .join('\n')
}
export function brief(value: unknown) {
  return (JSON.stringify(value) ?? '').slice(0, 600)
}
export async function timed<T>(label: string, operation: () => Promise<T>) {
  const start = Date.now()
  const seconds = () => ((Date.now() - start) / 1000).toFixed(1) + ' s'
  log(label + ' · avvio')
  const timer = setInterval(() => log(label + ' · in attesa da ' + seconds()), 10000)
  try {
    const result = await operation()
    log(label + ' · completato in ' + seconds())
    return result
  } catch (error) {
    log(label + ' · errore dopo ' + seconds() + ' · ' + brief(String(error)))
    throw error
  } finally {
    clearInterval(timer)
  }
}

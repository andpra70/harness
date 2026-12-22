export function log(title: string, detail = '', meta: { risk?: string; approval?: string } = {}) {
  const time = new Date().toLocaleTimeString('it-IT')
  console.error(JSON.stringify({ time, title, detail, ...meta }))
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
  try {
    const result = await operation()
    log(label + ' · completato in ' + seconds())
    return result
  } catch (error) {
    log(label + ' · errore dopo ' + seconds() + ' · ' + brief(String(error)))
    throw error
  }
}

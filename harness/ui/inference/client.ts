let engine: Worker | undefined,
  activeProvider = ''
export function releaseEngine() {
  engine?.terminate()
  engine = undefined
  activeProvider = ''
}
export function infer(
  provider: string,
  request: { messages: unknown; schema: unknown },
  stats: (values: Record<string, string>) => void,
  signal: AbortSignal,
) {
  signal.throwIfAborted()
  if (activeProvider !== provider) releaseEngine()
  engine ??= new Worker(new URL('./qwen.worker.ts', import.meta.url), { type: 'module' })
  activeProvider = provider
  return new Promise<string>((resolve, reject) => {
    const stop = () => {
      releaseEngine()
      reject(new Error('Generazione interrotta'))
    }
    signal.addEventListener('abort', stop, { once: true })
    engine!.onmessage = ({ data }) => {
      if (data.stats) {
        stats(data.stats)
        return
      }
      signal.removeEventListener('abort', stop)
      if (data.error) {
        releaseEngine()
        reject(new Error(data.error))
      } else resolve(data.answer)
    }
    engine!.onerror = (e) => {
      signal.removeEventListener('abort', stop)
      releaseEngine()
      reject(Error(e.message))
    }
    engine!.postMessage({ ...request, provider })
  })
}

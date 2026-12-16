import type { IncomingMessage, ServerResponse } from 'node:http'
import { Readable } from 'node:stream'
import { isQwenAsset } from './qwen-assets.ts'
import { pipeline } from 'node:stream/promises'

export async function downloadModel(req: IncomingMessage, res: ServerResponse) {
  const path = new URL(req.url || '/', 'http://localhost').searchParams.get('path') || ''
  const target = new URL('https://huggingface.co')
  target.pathname = path
  if (
    req.method !== 'GET' ||
    (!isQwenAsset(target.pathname) && !/^\/(?:[\w.-]+\/){1,2}resolve\/[^/]+\/.+\.onnx$/i.test(target.pathname))
  ) {
    res.writeHead(400).end('Inserisci il link a un file .onnx pubblico.')
    return
  }
  const controller = new AbortController()
  res.once('close', () => controller.abort())
  try {
    let remote = target
    for (let hop = 0; hop < 8; hop++) {
      const response = await fetch(remote, { redirect: 'manual', signal: controller.signal })
      if ([301, 302, 303, 307, 308].includes(response.status)) {
        await response.body?.cancel()
        remote = new URL(response.headers.get('location') || '', remote)
        if (
          remote.protocol !== 'https:' ||
          remote.port ||
          !/(^|\.)(huggingface\.co|hf\.co)$/.test(remote.hostname)
        )
          break
        continue
      }
      if (!response.ok || !response.body) {
        res.writeHead(response.status).end('Hugging Face: HTTP ' + response.status)
        await response.body?.cancel()
        return
      }
      res.writeHead(200, { 'Content-Type': 'application/octet-stream' })
      await pipeline(Readable.fromWeb(response.body), res)
      return
    }
    throw Error('Redirect')
  } catch {
    if (!res.headersSent && !res.destroyed)
      res.writeHead(502).end('Download da Hugging Face non riuscito.')
    else res.destroy()
  }
}


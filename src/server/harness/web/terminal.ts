import type { Server } from 'node:http'
import { spawn } from 'node-pty'
import { WebSocketServer, WebSocket } from 'ws'

// Only the local, same-origin UI may open an interactive shell.
export function attachTerminal(server: Server, path: string) {
  const sockets = new WebSocketServer({ noServer: true, maxPayload: 65536 })
  server.on('upgrade', (request, socket, head) => {
    if (request.url !== path) return
    const host = request.headers.host || ''
    const address = request.socket.remoteAddress || ''
    if (
      (process.env.HARNESS_DOCKER !== '1' &&
        !['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(address)) ||
      !/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(host) ||
      !['http://' + host, 'https://' + host].includes(request.headers.origin || '')
    ) {
      socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n')
      return
    }
    sockets.handleUpgrade(request, socket, head, (client) => sockets.emit('connection', client))
  })
  sockets.on('connection', (socket) => {
    let shell: ReturnType<typeof spawn>
    try {
      shell = spawn('/bin/bash', ['-i'], {
        cwd: process.env.HARNESS_PROJECT_DIR || process.cwd(),
        name: 'xterm-256color',
        cols: 80,
        rows: 24,
        env: { ...process.env, COLORTERM: 'truecolor' },
      })
    } catch (error) {
      socket.send(JSON.stringify({ type: 'error', message: String(error) }))
      socket.close()
      return
    }
    const output = shell.onData((data) => {
      if (socket.readyState !== WebSocket.OPEN) return
      if (socket.bufferedAmount > 4 * 1024 * 1024) {
        socket.close(1013, 'Output troppo rapido')
        return
      }
      socket.send(JSON.stringify({ type: 'output', data }))
    })
    const exit = shell.onExit(({ exitCode }) => {
      if (socket.readyState === WebSocket.OPEN) {
        socket.send(JSON.stringify({ type: 'exit', code: exitCode }))
        socket.close()
      }
    })
    socket.on('message', (raw) => {
      try {
        const message = JSON.parse(raw.toString())
        if (message.type === 'input' && typeof message.data === 'string') shell.write(message.data)
        else if (
          message.type === 'resize' &&
          Number.isInteger(message.cols) &&
          Number.isInteger(message.rows) &&
          message.cols >= 2 &&
          message.cols <= 500 &&
          message.rows >= 1 &&
          message.rows <= 300
        )
          shell.resize(message.cols, message.rows)
        else socket.close(1008, 'Messaggio non valido')
      } catch {
        socket.close(1008, 'Messaggio non valido')
      }
    })
    socket.on('error', () => socket.close())
    socket.on('close', () => {
      output.dispose()
      exit.dispose()
      shell.kill()
    })
  })
  server.on('close', () => {
    for (const client of sockets.clients) client.terminate()
    sockets.close()
  })
}

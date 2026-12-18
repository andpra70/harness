import React, { useEffect, useRef } from 'react'
import { Terminal as XTerm } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import '@xterm/xterm/css/xterm.css'

export default function Terminal({ active }: { active: boolean }) {
  const host = useRef<HTMLDivElement>(null)
  const focus = useRef<() => void>(() => {})
  useEffect(() => {
    if (!host.current) return
    const terminal = new XTerm({
      cursorBlink: true,
      fontSize: 13,
      fontFamily: 'ui-monospace, monospace',
      scrollback: 5000,
      theme: { background: '#1e1e1e', foreground: '#cccccc' },
    })
    const fit = new FitAddon()
    terminal.loadAddon(fit)
    terminal.open(host.current)
    const url = new URL(import.meta.env.BASE_URL + 'api/harness/terminal', location.href)
    url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:'
    const socket = new WebSocket(url)
    const send = (message: object) => {
      if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message))
    }
    const resize = () => {
      if (!host.current?.clientWidth || !host.current?.clientHeight) return
      fit.fit()
      send({ type: 'resize', cols: terminal.cols, rows: terminal.rows })
    }
    focus.current = () => {
      resize()
      terminal.focus()
    }
    const observer = new ResizeObserver(resize)
    observer.observe(host.current)
    socket.onopen = resize
    socket.onmessage = ({ data }) => {
      const message = JSON.parse(data)
      if (message.type === 'output') terminal.write(message.data)
      if (message.type === 'error') terminal.writeln(message.message)
      if (message.type === 'exit') terminal.writeln('\r\nSessione terminata: ' + message.code)
    }
    socket.onerror = () => terminal.writeln('\r\nConnessione al terminale non riuscita.')
    socket.onclose = () =>
      terminal.writeln('\r\nTerminale disconnesso. Ricarica la pagina per riaprirlo.')
    const input = terminal.onData((data) => send({ type: 'input', data }))
    return () => {
      observer.disconnect()
      input.dispose()
      socket.onclose = null
      socket.onerror = null
      socket.onmessage = null
      socket.close()
      terminal.dispose()
    }
  }, [])
  useEffect(() => {
    if (active) focus.current()
  }, [active])
  return (
    <section className="terminal" aria-label="Shell Bash">
      <div className="xterm-host" ref={host} />
    </section>
  )
}

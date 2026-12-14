import { useEffect, useRef, useState } from 'react'
import { Terminal as XTerm } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import '@xterm/xterm/css/xterm.css'
import type { TerminalServerMessage } from '@cloudmac/shared'
import { send, socket } from '../store/system'
const keys: Record<string, string> = {
  Esc: '\x1b',
  Tab: '\t',
  Ctrl: '',
  '↑': '\x1b[A',
  '↓': '\x1b[B',
  '←': '\x1b[D',
  '→': '\x1b[C',
  '/': '/',
  '-': '-',
}
export default function Terminal() {
  const box = useRef<HTMLDivElement>(null),
    term = useRef<XTerm | null>(null)
  const [retry, connect] = useState(0),
    [closed, setClosed] = useState(false)
  const [ctrl, setCtrl] = useState(false)
  const control = useRef(false)
  function toggle(v: boolean) {
    control.current = v
    setCtrl(v)
  }
  useEffect(() => {
    const node = box.current!
    const x = new XTerm({
      cursorBlink: true,
      fontSize: 14,
      theme: { background: '#10141e' },
      scrollback: 4000,
    })
    term.current = x
    const fit = new FitAddon()
    x.loadAddon(fit)
    x.open(node)
    const ws = socket('terminal')
    const resize = () => {
      if (node.offsetWidth && node.offsetHeight) {
        fit.fit()
        send(ws, { type: 'resize', cols: x.cols, rows: x.rows })
      }
    }
    const observer = new ResizeObserver(resize)
    observer.observe(node)
    ws.onopen = () => {
      resize()
      x.focus()
    }
    ws.onmessage = (e) => {
      const msg: TerminalServerMessage = JSON.parse(e.data)
      if (msg.type === 'output') x.write(msg.data)
      else x.writeln('\r\n进程退出，状态码 ' + msg.code)
    }
    ws.onclose = () => setClosed(true)
    x.onData((data) => {
      if (control.current) {
        if (/^[a-zA-Z@_\[\]\\^]$/.test(data))
          data = String.fromCharCode(data.toUpperCase().charCodeAt(0) & 31)
        toggle(false)
      }
      send(ws, { type: 'input', data })
    })
    return () => {
      observer.disconnect()
      ws.onclose = null
      ws.close()
      x.dispose()
    }
  }, [retry])
  return (
    <main className="h-full flex flex-col text-white bg-[#10141e]">
      <div ref={box} className="flex-1 min-h-0 m-2" />
      {closed && (
        <button
          className="p-2 bg-slate-600"
          onClick={() => {
            setClosed(false)
            connect(retry + 1)
          }}
        >
          连接已关闭 · 重新连接
        </button>
      )}
      <div className="lg:hidden flex bg-slate-800">
        {Object.entries(keys).map(([label, value]) => (
          <button
            key={label}
            className={'flex-1 h-11 ' + (label === 'Ctrl' && ctrl ? 'bg-blue-500' : '')}
            onPointerDown={(e) => e.preventDefault()}
            onClick={() => {
              if (label === 'Ctrl') toggle(!ctrl)
              else term.current?.input(value, true)
              term.current?.focus()
            }}
          >
            {label}
          </button>
        ))}
      </div>
    </main>
  )
}

import { useEffect, useRef, useState } from 'react'
import { Terminal as XTerm } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import '@xterm/xterm/css/xterm.css'
import type { TerminalServerMessage } from '@cloudmac/shared'
import { send, socket } from '../../api'
import { useDeviceMode } from '../../hooks/useDeviceMode'
const keys: Record<string, string> = {
  Esc: '\x1b',
  Tab: '\t',
  Ctrl: '',
  Enter: '\r',
  '↑': '\x1b[A',
  '↓': '\x1b[B',
  '←': '\x1b[D',
  '→': '\x1b[C',
  '/': '/',
  '-': '-',
  '~': '~',
}
export default function Terminal() {
  return <TerminalView />
}
export function TerminalView({ endpoint = 'terminal' }: { endpoint?: 'terminal' | 'deepseek' }) {
  const { mode } = useDeviceMode()
  const box = useRef<HTMLDivElement>(null),
    term = useRef<XTerm | null>(null)
  const [retry, connect] = useState(0),
    [status, setStatus] = useState('')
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
      fontFamily: 'Menlo, Consolas, "Liberation Mono", monospace',
      theme: { background: '#10141e' },
      scrollback: 5000,
    })
    term.current = x
    const fit = new FitAddon()
    x.loadAddon(fit)
    x.open(node)
    const ws = socket(endpoint)
    let timer: number,
      exited = false,
      disposed = false
    function resize() {
      if (!node.clientWidth || !node.clientHeight || disposed) return
      fit.fit()
      send(ws, { type: 'resize', cols: x.cols, rows: x.rows })
    }
    function schedule() {
      clearTimeout(timer)
      timer = window.setTimeout(resize, 75)
    }
    const observer = new ResizeObserver(schedule)
    observer.observe(node)
    document.fonts.ready.then(() => {
      if (!disposed) schedule()
    })
    ws.onopen = () => {
      resize()
      x.focus()
    }
    ws.onmessage = (e) => {
      const msg: TerminalServerMessage = JSON.parse(e.data)
      if (msg.type === 'output') x.write(msg.data)
      else {
        exited = true
        setStatus('进程已退出，状态码 ' + msg.code)
      }
    }
    ws.onclose = () => {
      if (!exited) setStatus('终端连接已断开')
    }
    x.onData((data) => {
      if (control.current) {
        if (/^[a-zA-Z@_\[\]\\^]$/.test(data))
          data = String.fromCharCode(data.toUpperCase().charCodeAt(0) & 31)
        toggle(false)
      }
      send(ws, { type: 'input', data })
    })
    return () => {
      disposed = true
      clearTimeout(timer)
      observer.disconnect()
      ws.onopen = ws.onclose = ws.onmessage = null
      ws.close()
      x.dispose()
      term.current = null
    }
  }, [retry, endpoint])
  return (
    <main className="terminal h-full flex flex-col text-white bg-[#10141e]">
      {status && (
        <div role="status" className="bg-slate-700 text-sm flex items-center justify-between pl-3">
          {status}
          <button
            onClick={() => {
              toggle(false)
              setStatus('')
              connect((n) => n + 1)
            }}
            className="p-3 text-sky-200 font-bold"
          >
            重新连接
          </button>
        </div>
      )}
      <div ref={box} className="flex-1 min-h-0 m-2" />
      {mode !== 'desktop' && (
        <div
          aria-label="终端快捷键"
          className="flex overflow-x-auto shrink-0 bg-slate-800 p-1 gap-1"
        >
          {Object.entries(keys).map(([label, value]) => (
            <button
              key={label}
              disabled={!!status}
              aria-pressed={label === 'Ctrl' ? ctrl : undefined}
              className={
                'flex-1 min-w-11 px-3 h-11 rounded-lg ' +
                (label === 'Ctrl' && ctrl ? 'bg-blue-500' : 'bg-slate-700 active:bg-slate-500')
              }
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
      )}
    </main>
  )
}

import { createRoot } from 'react-dom/client'
import { useState, useEffect } from 'react'
import { Cloud, Wifi, WifiOff, BatteryFull } from 'lucide-react'
import { useSystem, api, socket } from './store/system'
import { Lock, time, date } from './shell/Lock'
import Desktop from './shell/Desktop'
import { useDeviceMode } from './hooks/useDeviceMode'
import type { Session, Update } from '@cloudmac/shared'
import './style.css'
function System() {
  const { session, login, setPrefs, windows, home } = useSystem()
  const [now, tick] = useState(new Date()),
    [online, setOnline] = useState(navigator.onLine),
    [ready, setReady] = useState(false)
  const screen = useDeviceMode()
  useEffect(() => {
    api<Session>('auth/me')
      .then(login)
      .catch(() => {})
      .finally(() => setReady(true))
    const id = setInterval(() => {
      tick(new Date())
      setOnline(navigator.onLine)
    }, 1000)
    return () => clearInterval(id)
  }, [])
  useEffect(() => {
    if (!session) return
    let ws: WebSocket,
      retry: number,
      dead = false
    function connect() {
      ws = socket('events')
      ws.onopen = () => {
        api<Session>('auth/me')
          .then((s) => {
            if (!dead) setPrefs(s.preferences)
          })
          .catch(() => {})
        window.dispatchEvent(new Event('refresh-notes'))
      }
      ws.onmessage = (e) => {
        const data: Update = JSON.parse(e.data)
        if (data.type === 'settings') setPrefs(data.preferences)
        else window.dispatchEvent(new CustomEvent('notes', { detail: data }))
      }
      ws.onclose = () => {
        if (!dead) {
          api('auth/me').catch(() => {})
          retry = window.setTimeout(connect, 3000)
        }
      }
    }
    connect()
    return () => {
      dead = true
      clearTimeout(retry)
      ws.close()
    }
  }, [session?.username])
  const active = !home && windows.findLast((w) => !w.hidden)
  const phone = screen.mode === 'phone'
  return (
    <div
      className={'os ' + screen.mode + (session?.preferences.theme === 'dark' ? ' dark' : '')}
      style={{
        backgroundImage: 'url(/' + (session?.preferences.wallpaper ?? 0) + '.jpg)',
        maxHeight: screen.height,
      }}
    >
      <header
        className={
          'bar flex items-center gap-3 text-white ' +
          (session ? 'bg-black/20 backdrop-blur-xl' : '')
        }
      >
        {phone && session ? (
          <b>{time(now)}</b>
        ) : (
          <div className="flex gap-2 items-center font-semibold">
            <Cloud fill="white" size={23} />
            CloudMac OS
          </div>
        )}
        {session && !phone && <b className="ml-3">{active ? active.app.name : '桌面'}</b>}
        <span className="flex-1" />
        {online ? <Wifi size={18} /> : <WifiOff size={18} />}
        <BatteryFull size={22} />
        {session && !phone && (
          <span>
            {date(now)}　{time(now)}
          </span>
        )}
        {session && (
          <button
            onClick={() =>
              api('auth/logout', {})
                .then(() => login())
                .catch((e) => alert(e.message))
            }
          >
            退出登录
          </button>
        )}
      </header>
      {ready && (session ? <Desktop screen={screen} /> : <Lock now={now} />)}
    </div>
  )
}
createRoot(document.getElementById('root')!).render(<System />)

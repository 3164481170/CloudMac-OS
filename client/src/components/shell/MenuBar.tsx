import { LogOut, Sun, Moon, Image, Check, Wifi, WifiOff, PanelsTopLeft } from 'lucide-react'
import { useState, useEffect } from 'react'
import { useSystemStore, wallpapers } from '../../store/system'
import { useAuthStore } from '../../store/auth'
import { Clock } from '../Clock'

export function MenuBar({
  mobile,
  title,
  onTasks,
}: {
  mobile: boolean
  title: string
  onTasks: () => void
}) {
  const { save, wallpaper, saving, theme, error } = useSystemStore()
  const { logout, isLoading } = useAuthStore()
  const dark = theme === 'dark'
  const [choose, toggle] = useState(false)
  const [online, setOnline] = useState(navigator.onLine)
  useEffect(() => {
    const update = () => setOnline(navigator.onLine)
    const dismiss = (e: KeyboardEvent) => {
      if (e.key === 'Escape') toggle(false)
    }
    window.addEventListener('keydown', dismiss)
    window.addEventListener('online', update)
    window.addEventListener('offline', update)
    return () => {
      window.removeEventListener('keydown', dismiss)
      window.removeEventListener('online', update)
      window.removeEventListener('offline', update)
    }
  }, [])
  return (
    <>
      <header
        className={
          'bar flex items-center text-white ' + (mobile ? 'status-bar' : 'backdrop-blur-2xl')
        }
      >
        {mobile ? (
          <Clock compact />
        ) : (
          <>
            <img src="/cloud.svg" alt="CloudMac OS" width="24" />
            <b>{title}</b>
          </>
        )}
        <div className="flex-1" />
        {mobile && (
          <button title="任务切换" onClick={onTasks}>
            <PanelsTopLeft size={18} />
          </button>
        )}
        <button title="切换壁纸" aria-expanded={choose} onClick={() => toggle(!choose)}>
          <Image size={18} />
        </button>
        <button
          disabled={saving}
          title={dark ? '切换浅色模式' : '切换深色模式'}
          onClick={() => save({ theme: dark ? 'light' : 'dark' })}
        >
          {dark ? <Sun size={18} /> : <Moon size={18} />}
        </button>
        {!mobile && (
          <>
            {online ? <Wifi size={18} /> : <WifiOff size={18} />}
            <Clock />
          </>
        )}
        <button
          title="退出登录"
          disabled={isLoading}
          onClick={() => logout().catch(() => alert('退出失败，请检查网络后重试'))}
        >
          <LogOut size={17} />
          {!mobile && '退出登录'}
        </button>
      </header>
      {choose && (
        <div className="absolute inset-0 z-50" onClick={() => toggle(false)}>
          <section
            className="wallpapers backdrop-blur-2xl"
            aria-label="桌面壁纸"
            onClick={(e) => e.stopPropagation()}
          >
            {wallpapers.map((wall, i) => (
              <button
                key={wall.url}
                aria-pressed={wallpaper === i}
                disabled={saving}
                onClick={() => {
                  void save({ wallpaper: i })
                  toggle(false)
                }}
              >
                <img src={wall.url} alt="" />
                {wall.name}
                {wallpaper === i && (
                  <Check
                    className="bg-blue-600 rounded-full p-1 absolute top-1 right-1"
                    size={20}
                  />
                )}
              </button>
            ))}
          </section>
        </div>
      )}
      {error && (
        <button
          role="alert"
          className="absolute top-14 right-2 bg-zinc-800 text-white px-4 py-2 rounded-lg z-50"
          onClick={() => useSystemStore.setState({ error: '' })}
        >
          {error} ×
        </button>
      )}
    </>
  )
}

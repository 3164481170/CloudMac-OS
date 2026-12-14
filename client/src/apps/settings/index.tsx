import { useState } from 'react'
import { Moon, Sun, Check, LogOut, HardDrive, UserRound } from 'lucide-react'
import { useSystemStore, wallpapers } from '../../store/system'
import { useAuthStore } from '../../store/auth'

export default function Settings() {
  const { user, logout, isLoading } = useAuthStore()
  const { theme, wallpaper, save, saving } = useSystemStore()
  const [url, input] = useState(typeof wallpaper === 'string' ? wallpaper : '')
  const [error, setError] = useState(''),
    [checking, check] = useState(false)
  async function custom() {
    setError('')
    try {
      const parsed = new URL(url.trim())
      if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password)
        throw Error()
      check(true)
      const img = new Image()
      img.referrerPolicy = 'no-referrer'
      img.src = parsed.href
      await img.decode()
      await save({ wallpaper: parsed.href })
    } catch {
      setError('图片无法加载，请检查图片直链和协议。')
    } finally {
      check(false)
    }
  }
  return (
    <main className="settings h-full overflow-auto p-5 [container-type:inline-size]">
      <h2 className="font-bold text-base mb-3">外观</h2>
      <div className="flex gap-3">
        {[Sun, Moon].map((Icon, i) => {
          const value = i ? 'dark' : 'light'
          return (
            <button
              key={value}
              aria-pressed={theme === value}
              disabled={saving}
              onClick={() => save({ theme: value })}
              className={
                'flex gap-2 flex-1 items-center justify-center p-3 rounded-xl ' +
                (i ? 'bg-zinc-800 text-white' : 'bg-slate-100 text-black') +
                (theme === value ? ' ring-2 ring-blue-500' : '')
              }
            >
              <Icon size={20} />
              {i ? '深色' : '浅色'}
            </button>
          )
        })}
      </div>
      <h2 className="font-bold text-base mt-6 mb-3">桌面壁纸</h2>
      <div className="grid gap-3 grid-cols-[repeat(auto-fit,minmax(min(120px,100%),1fr))]">
        {wallpapers.map(({ name, url }, i) => (
          <button
            key={i}
            disabled={saving}
            aria-pressed={wallpaper === i}
            onClick={() => save({ wallpaper: i })}
            className="relative text-xs"
          >
            <img
              src={url}
              alt=""
              className={
                'w-full aspect-[1.5] object-cover rounded-xl mb-2 ' +
                (wallpaper === i ? 'ring-2 ring-blue-500' : '')
              }
            />
            {wallpaper === i && (
              <Check className="absolute top-2 right-2 rounded-full bg-blue-500 text-white p-1" />
            )}
            {name}
          </button>
        ))}
      </div>
      <form
        className="flex gap-2 mt-4"
        onSubmit={(e) => {
          e.preventDefault()
          void custom()
        }}
      >
        <input
          type="url"
          aria-label="自定义壁纸 URL"
          required
          maxLength={2048}
          placeholder="自定义壁纸 URL"
          className="flex-1 min-w-0 bg-zinc-500/10 rounded-xl px-3"
          value={url}
          onChange={(e) => input(e.target.value)}
        />
        <button
          disabled={saving || checking}
          className="rounded-xl bg-blue-600 px-4 h-11 text-white"
        >
          {checking ? '加载中…' : '应用'}
        </button>
      </form>
      {error && (
        <p role="alert" className="text-red-500 mt-2">
          {error}
        </p>
      )}
      <h2 className="font-bold text-base mt-6 mb-3">系统与账号</h2>
      <div className="bg-zinc-500/10 rounded-xl p-4 space-y-3">
        <p className="flex gap-3">
          <UserRound size={18} />
          当前用户 <b className="ml-auto break-all">{user?.username}</b>
        </p>
        <p className="flex gap-3">
          <HardDrive size={18} />
          工作目录{' '}
          <code className="flex-1 break-all select-text text-right">{user?.workspace}</code>
        </p>
      </div>
      <button
        disabled={isLoading}
        className="flex gap-2 items-center py-4 text-red-500"
        onClick={() => logout().catch(() => alert('退出失败，请重试'))}
      >
        <LogOut size={18} />
        退出登录
      </button>
    </main>
  )
}

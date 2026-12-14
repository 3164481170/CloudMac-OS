import { Moon, Sun, Check } from 'lucide-react'
import { useSystem, api } from '../store/system'
import type { SystemSettings } from '@cloudmac/shared'
export default function Settings() {
  const { session, setPrefs } = useSystem()
  const prefs = session!.preferences
  const save = (patch: Partial<SystemSettings>) =>
    api<SystemSettings>('settings', { ...prefs, ...patch }, 'PUT')
      .then(setPrefs)
      .catch((e) => alert(e.message))
  return (
    <main className="h-full overflow-auto p-6">
      <h2 className="text-lg font-bold mb-4">{session!.username} · 外观</h2>
      <div className="flex gap-3">
        {[Sun, Moon].map((Icon, i) => (
          <button
            key={i}
            onClick={() => save({ theme: i ? 'dark' : 'light' })}
            className={
              'flex gap-3 flex-1 items-center justify-center p-5 rounded-xl ' +
              (i ? 'bg-zinc-800 text-white' : 'bg-slate-100 text-black') +
              ((prefs.theme === 'dark') === !!i ? ' ring-2 ring-blue-500' : '')
            }
          >
            <Icon />
            {i ? '深色' : '浅色'}
          </button>
        ))}
      </div>
      <h2 className="text-lg font-bold mt-8 mb-4">桌面壁纸</h2>
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
        {['星夜雪山', '静谧湖畔', '晨曦原野'].map((title, i) => (
          <button key={i} onClick={() => save({ wallpaper: i })} className="relative">
            <img
              src={'/' + i + '.jpg'}
              alt=""
              className={
                'w-full aspect-[1.45] object-cover rounded-xl mb-2 ' +
                (prefs.wallpaper === i ? 'ring-2 ring-blue-500' : '')
              }
            />
            {prefs.wallpaper === i && (
              <Check className="absolute top-2 right-2 rounded-full bg-blue-500 text-white p-1" />
            )}
            {title}
          </button>
        ))}
      </div>
    </main>
  )
}

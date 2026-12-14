import { Suspense, useState } from 'react'
import { ArrowRight } from 'lucide-react'
import type { AppDefinition } from '../../registry/apps'
import { AppIcon } from './AppIcon'

export function AppPlaceholder({ app }: { app: AppDefinition }) {
  const [started, start] = useState(false)
  const View = app.component
  if (started || !app.placeholder)
    return (
      <Suspense fallback={<p className="p-4">正在载入…</p>}>
        <View />
      </Suspense>
    )
  return (
    <main className="placeholder">
      <div className="m-auto flex flex-col items-center p-4">
        <AppIcon app={app} />
        <h2 className="mt-5 text-2xl font-semibold">{app.name}</h2>
        <p className="mt-2 mb-6 opacity-70">{app.placeholder}</p>
        <button
          className="flex items-center gap-2 bg-blue-600 hover:bg-blue-700 text-white px-5 py-3 rounded-xl"
          onClick={() => start(true)}
        >
          打开{app.name}
          <ArrowRight size={16} />
        </button>
      </div>
    </main>
  )
}

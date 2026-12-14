import { useLayoutEffect, useRef, useState } from 'react'
import { apps, type Size } from '../../registry/apps'
import { useWindowStore } from '../../store/windows'
import type { DeviceMode } from '../../hooks/useDeviceMode'
import { useEvents } from '../../hooks/useEvents'
import { MenuBar } from './MenuBar'
import { Dock } from './Dock'
import { MacWindow } from './MacWindow'
import { Tasks } from './Tasks'
import { AppIcon } from './AppIcon'

export function Shell({ mode }: { mode: DeviceMode }) {
  useEvents()
  const { windows, home, openApp } = useWindowStore()
  const [tasks, show] = useState(false)
  const desktop = mode === 'desktop',
    phone = mode === 'phone'
  const active = !desktop && home ? undefined : windows.findLast((w) => !w.isMinimized)
  const chrome = !phone || !active
  const workspace = useRef<HTMLDivElement>(null)
  const [area, measure] = useState<Size>()
  useLayoutEffect(() => {
    const node = workspace.current!
    const observer = new ResizeObserver(() =>
      measure({ width: node.clientWidth, height: node.clientHeight }),
    )
    observer.observe(node)
    return () => observer.disconnect()
  }, [])
  return (
    <div className={'shell flex flex-col h-full ' + (chrome ? 'with-dock' : '')}>
      {chrome && (
        <MenuBar mobile={phone} title={active?.title ?? '桌面'} onTasks={() => show(true)} />
      )}
      <div ref={workspace} className="workspace relative flex-1 min-h-0">
        {(desktop || !active) && (
          <div className={'grid-launch ' + (desktop ? 'shortcuts' : '')}>
            {apps.map((app) => (
              <button key={app.id} onClick={() => openApp(app.id)}>
                <AppIcon app={app} />
                {app.name}
              </button>
            ))}
          </div>
        )}
        {area &&
          windows.map((win) => (
            <MacWindow
              key={win.id}
              win={win}
              area={area}
              mode={mode}
              active={win === active}
              onTasks={() => show(true)}
            />
          ))}
      </div>
      {chrome && <Dock mode={mode} onTasks={() => show(true)} />}
      {tasks && <Tasks dismiss={() => show(false)} />}
    </div>
  )
}

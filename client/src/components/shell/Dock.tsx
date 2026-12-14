import { motion } from 'framer-motion'
import { PanelsTopLeft } from 'lucide-react'
import { apps } from '../../registry/apps'
import type { DeviceMode } from '../../hooks/useDeviceMode'
import { useWindowStore } from '../../store/windows'
import { AppIcon } from './AppIcon'

export function Dock({ mode, onTasks }: { mode: DeviceMode; onTasks: () => void }) {
  const { windows, openApp } = useWindowStore()
  const phone = mode === 'phone'
  const pinned = apps.filter((app) => app.pinToDock)
  const items = phone
    ? pinned.slice(0, 4)
    : apps.filter((a) => a.pinToDock || windows.some((w) => w.appId === a.id))
  return (
    <nav className="dock flex items-center backdrop-blur-2xl" aria-label="Dock">
      {items.map((app) => (
        <motion.button
          key={app.id}
          title={app.name}
          aria-label={app.name}
          whileHover={mode === 'desktop' ? { scale: 1.24, y: -10 } : undefined}
          transition={{ type: 'spring', stiffness: 410, damping: 24 }}
          whileTap={{ scale: 0.91 }}
          onClick={() => openApp(app.id)}
        >
          <AppIcon app={app} />
          {windows.some((w) => w.appId === app.id) && <i aria-label="运行中" />}
        </motion.button>
      ))}
      {!phone && (
        <button title="任务切换" className="tasks-btn" onClick={onTasks}>
          <PanelsTopLeft />
        </button>
      )}
    </nav>
  )
}

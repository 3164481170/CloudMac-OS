import { createRoot } from 'react-dom/client'
import { useEffect, useState } from 'react'
import { MotionConfig } from 'framer-motion'
import { useAuthStore } from './store/auth'
import { useSystemStore } from './store/system'
import { useDeviceMode } from './hooks/useDeviceMode'
import { LockScreen } from './components/LockScreen'
import { Shell } from './components/shell/Shell'
import './style.css'

function System() {
  const { isAuthenticated, initialize } = useAuthStore()
  const { theme, wallpaperUrl } = useSystemStore()
  const screen = useDeviceMode()
  const [ready, setReady] = useState(false)
  useEffect(() => {
    void initialize().finally(() => setReady(true))
  }, [initialize])
  return (
    <MotionConfig reducedMotion="user">
      <div
        className={`os h-[100dvh] w-screen overflow-hidden select-none ${screen.mode} ${theme}`}
        style={{
          backgroundImage: 'url(' + JSON.stringify(wallpaperUrl) + ')',
          maxHeight: screen.height,
        }}
      >
        {ready && (isAuthenticated ? <Shell mode={screen.mode} /> : <LockScreen />)}
      </div>
    </MotionConfig>
  )
}
createRoot(document.getElementById('root')!).render(<System />)

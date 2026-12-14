import { useState, useLayoutEffect } from 'react'
const measure = () => ({
  width: innerWidth,
  height: window.visualViewport?.height ?? innerHeight,
  mode: innerWidth >= 1024 ? 'desktop' : innerWidth >= 768 ? 'tablet' : 'phone',
})
export function useDeviceMode() {
  const [screen, set] = useState(measure)
  useLayoutEffect(() => {
    const update = () => set(measure())
    window.addEventListener('resize', update)
    window.visualViewport?.addEventListener('resize', update)
    return () => {
      window.removeEventListener('resize', update)
      window.visualViewport?.removeEventListener('resize', update)
    }
  }, [])
  return screen
}

import { create } from 'zustand'
import { appById, type Size } from '../registry/apps'

interface Bounds {
  position: { x: number; y: number }
  size: Size
}
export interface AppWindow extends Bounds {
  id: number
  appId: string
  revealPath?: string
  title: string
  zIndex: number
  isMinimized: boolean
  isMaximized: boolean
}
interface WindowState {
  windows: AppWindow[]
  home: boolean
  showHome: () => void
  openApp: (appId: string, newInstance?: boolean, revealPath?: string) => void
  closeWindow: (id: number) => void
  focusWindow: (id: number) => void
  toggleMinimize: (id: number) => void
  toggleMaximize: (id: number) => void
  updateBounds: (id: number, bounds: Partial<Bounds>) => void
  reset: () => void
}
let serial = 0
// Order and z-index are kept in sync, keeping z-index below the shell's own layer.
function stack(windows: AppWindow[]) {
  return windows.map((w, i) => (w.zIndex === i + 1 ? w : { ...w, zIndex: i + 1 }))
}
export const useWindowStore = create<WindowState>((set, get) => {
  function change(id: number, patch: Partial<AppWindow>, raise = false) {
    const windows = get().windows
    const target = windows.find((w) => w.id === id)
    if (!target) return
    const updated = { ...target, ...patch }
    if (raise)
      set({ home: false, windows: stack([...windows.filter((w) => w !== target), updated]) })
    else set({ windows: windows.map((w) => (w === target ? updated : w)) })
  }
  return {
    windows: [],
    home: false,
    reset: () => set({ windows: [], home: false }),
    showHome: () => set({ home: true }),
    openApp(appId, newInstance = false, revealPath) {
      const { windows, focusWindow } = get()
      const app = appById(appId)
      const existing =
        windows.findLast((w) => w.appId === appId && w.isMinimized) ??
        windows.findLast((w) => w.appId === appId)
      if (existing && (!app.allowMultiple || !newInstance)) return focusWindow(existing.id)
      const size = app.defaultSize,
        offset = (windows.length % 5) * 24
      const position = {
        x: Math.max(0, (innerWidth - size.width) / 2 + offset),
        y: Math.max(0, (innerHeight - size.height - 140) / 2 + offset),
      }
      const win = {
        id: ++serial,
        appId,
        revealPath,
        title: app.name,
        zIndex: windows.length + 1,
        isMinimized: false,
        isMaximized: false,
        position,
        size,
      }
      set({ home: false, windows: [...windows, win] })
    },
    closeWindow: (id) => set((s) => ({ windows: stack(s.windows.filter((w) => w.id !== id)) })),
    focusWindow: (id) => change(id, { isMinimized: false }, true),
    toggleMinimize(id) {
      const minimized = !get().windows.find((w) => w.id === id)?.isMinimized
      change(id, { isMinimized: minimized }, !minimized)
    },
    toggleMaximize(id) {
      change(
        id,
        { isMaximized: !get().windows.find((w) => w.id === id)?.isMaximized, isMinimized: false },
        true,
      )
    },
    updateBounds: (id, bounds) => change(id, bounds),
  }
})

import { create } from 'zustand'
import type { SystemSettings } from '@cloudmac/shared'
import { settingsApi } from '../api'

export const wallpapers = ['星夜雪山', '静谧湖畔', '晨曦原野', '极光海岸', '暮色流云'].map(
  (name, index) => ({
    name,
    url: '/' + index + (index < 3 ? '.jpg' : '.svg'),
  }),
)
interface SystemState extends SystemSettings {
  wallpaperUrl: string
  saving: boolean
  error: string
  apply: (settings: SystemSettings) => void
  load: () => Promise<void>
  save: (patch: Partial<SystemSettings>) => Promise<void>
  reset: () => void
}
const initial = {
  wallpaper: 0,
  theme: 'light' as const,
  wallpaperUrl: wallpapers[0].url,
  saving: false,
  error: '',
}
let revision = 0
export const useSystemStore = create<SystemState>((set, get) => ({
  ...initial,
  reset() {
    revision++
    set(initial)
  },
  apply(settings) {
    revision++
    set({
      ...settings,
      wallpaperUrl:
        typeof settings.wallpaper === 'string'
          ? settings.wallpaper
          : (wallpapers[settings.wallpaper]?.url ?? initial.wallpaperUrl),
      error: '',
      saving: false,
    })
  },
  async load() {
    if (get().saving) return
    const current = revision
    try {
      const settings = await settingsApi.get()
      if (current === revision) get().apply(settings)
    } catch {
      if (current === revision) set({ error: '外观加载失败，请检查连接' })
    }
  },
  async save(patch) {
    if (get().saving) return
    const current = ++revision
    set({ saving: true, error: '' })
    try {
      const settings = await settingsApi.put(patch)
      if (current === revision) get().apply(settings)
    } catch {
      if (current === revision) set({ saving: false, error: '外观保存失败，请重试' })
    }
  },
}))

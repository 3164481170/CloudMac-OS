import { create } from 'zustand'
import type { Session, SystemSettings, TerminalClientMessage, ApiResponse } from '@cloudmac/shared'
import type { App } from '../registry/apps'
type Win = {
  id: number
  app: App
  x: number
  y: number
  width: number
  height: number
  max: boolean
  hidden: boolean
}
type System = {
  session?: Session
  windows: Win[]
  home: boolean
  login: (session?: Session) => void
  setPrefs: (preferences: SystemSettings) => void
  open: (app: App, multiple?: boolean) => void
  focus: (id: number) => void
  change: (id: number, values: Partial<Win>) => void
  close: (id: number) => void
}
let serial = 0
export const useSystem = create<System>((set, get) => ({
  windows: [],
  home: false,
  login: (session) => set({ session, windows: [], home: false }),
  setPrefs: (preferences) =>
    set((s) => (s.session ? { session: { ...s.session, preferences } } : {})),
  open: (app, multiple = false) => {
    const { windows, focus } = get()
    const existing =
      windows.findLast((w) => w.app === app && w.hidden) ?? windows.findLast((w) => w.app === app)
    if (existing && (!app.allowMultiple || !multiple)) return focus(existing.id)
    const { width, height } = app.defaultSize
    const offset = (windows.length % 5) * 24
    set({
      home: false,
      windows: [
        ...windows,
        {
          app,
          id: ++serial,
          width,
          height,
          x: Math.max(0, (innerWidth - width) / 2 + offset),
          y: Math.max(0, (innerHeight - height - 130) / 2 + offset),
          max: false,
          hidden: false,
        },
      ],
    })
  },
  focus: (id) =>
    set(({ windows }) => {
      const active = windows.find((w) => w.id === id)
      return active
        ? {
            home: false,
            windows: [...windows.filter((w) => w !== active), { ...active, hidden: false }],
          }
        : {}
    }),
  change: (id, values) =>
    set((s) => ({ windows: s.windows.map((w) => (w.id === id ? { ...w, ...values } : w)) })),
  close: (id) => set((s) => ({ windows: s.windows.filter((w) => w.id !== id) })),
}))
export async function api<T>(
  url: string,
  body?: unknown,
  method = body ? 'POST' : 'GET',
): Promise<T> {
  const form = body instanceof FormData
  const r = await fetch('/api/' + url, {
    method,
    headers: {
      'x-cloudmac': '1',
      ...(body && !form ? { 'Content-Type': 'application/json' } : {}),
    },
    body: form ? body : JSON.stringify(body),
  })
  if (r.status === 401) useSystem.getState().login()
  const response: ApiResponse<T> = await r.json()
  if (!response.success) throw Error(response.error)
  return response.data
}
export function socket(path: string) {
  return new WebSocket(
    (location.protocol === 'https:' ? 'wss://' : 'ws://') +
      location.host +
      (path === 'terminal' ? '/ws/' : '/api/') +
      path,
  )
}
export function send(ws: WebSocket, input: TerminalClientMessage) {
  if (ws.readyState === 1) ws.send(JSON.stringify(input))
}

import type { ApiResponse, Session, SystemSettings, TerminalClientMessage } from '@cloudmac/shared'

// Only requests from the current session can expire it.
let generation = 0
let onUnauthorized = () => {}
export function configureUnauthorized(handler: () => void) {
  onUnauthorized = handler
}
export function resetSession() {
  generation++
}
export async function request(url: string, options: RequestInit = {}) {
  const started = generation
  const response = await fetch(url, { ...options, credentials: 'include' })
  if (started === generation && response.status === 401) onUnauthorized()
  return response
}
export async function api<T>(
  url: string,
  body?: unknown,
  method = body ? 'POST' : 'GET',
): Promise<T> {
  const form = body instanceof FormData
  const res = await request('/api/' + url, {
    method,
    headers: body && !form ? { 'Content-Type': 'application/json' } : {},
    body: form ? body : JSON.stringify(body),
  })
  const response: ApiResponse<T> = await res.json()
  if (!response.success) throw Error(response.error)
  return response.data
}
export const authApi = {
  me: () => api<Session>('auth/me'),
  login: (username: string, password: string) => api<Session>('auth/login', { username, password }),
  logout: () => api<{ ok: boolean }>('auth/logout', {}),
}
export const settingsApi = {
  get: () => api<SystemSettings>('settings'),
  put: (patch: Partial<SystemSettings>) => api<SystemSettings>('settings', patch, 'PUT'),
}
export function socket(path: 'events' | 'terminal') {
  const url = new URL(path === 'terminal' ? '/ws/terminal' : '/api/events', location.href)
  url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:'
  return new WebSocket(url)
}
export function send(ws: WebSocket, input: TerminalClientMessage) {
  if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(input))
}

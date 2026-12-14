import { create } from 'zustand'
import type { Session } from '@cloudmac/shared'
import { authApi, configureUnauthorized, resetSession } from '../api'
import { useSystemStore } from './system'
import { useWindowStore } from './windows'
interface AuthState {
  user: Pick<Session, 'username' | 'workspace'> | null
  isAuthenticated: boolean
  isLoading: boolean
  initialize: () => Promise<void>
  login: (username: string, password: string) => Promise<void>
  logout: () => Promise<void>
  lock: () => void
}
export const useAuthStore = create<AuthState>((set, get) => {
  function accept(session: Session) {
    resetSession()
    useSystemStore.getState().apply(session.preferences)
    set({
      user: { username: session.username, workspace: session.workspace },
      isAuthenticated: true,
      isLoading: false,
    })
  }
  return {
    user: null,
    isAuthenticated: false,
    isLoading: true,
    async initialize() {
      try {
        accept(await authApi.me())
      } catch {
        get().lock()
      }
    },
    async login(username, password) {
      set({ isLoading: true })
      try {
        accept(await authApi.login(username, password))
      } finally {
        set({ isLoading: false })
      }
    },
    async logout() {
      set({ isLoading: true })
      try {
        await authApi.logout()
        get().lock()
      } finally {
        set({ isLoading: false })
      }
    },
    lock() {
      resetSession()
      set({ user: null, isAuthenticated: false, isLoading: false })
      useWindowStore.getState().reset()
      useSystemStore.getState().reset()
    },
  }
})
configureUnauthorized(() => useAuthStore.getState().lock())

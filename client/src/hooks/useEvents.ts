import { useEffect } from 'react'
import type { Update } from '@cloudmac/shared'
import { socket } from '../api'
import { useSystemStore } from '../store/system'

export function useEvents() {
  useEffect(() => {
    let ws: WebSocket,
      retry: number,
      disposed = false
    function connect() {
      ws = socket('events')
      ws.onopen = () => {
        if (disposed) return
        void useSystemStore.getState().load()
        window.dispatchEvent(new Event('refresh-notes'))
      }
      ws.onmessage = (e) => {
        if (disposed) return
        const update: Update = JSON.parse(e.data)
        if (update.type === 'settings') useSystemStore.getState().apply(update.preferences)
        else window.dispatchEvent(new CustomEvent('notes', { detail: update }))
      }
      ws.onclose = () => {
        if (disposed) return
        // HTTP exposes a rejected WebSocket handshake's session state.
        void useSystemStore.getState().load()
        retry = window.setTimeout(connect, 3000)
      }
    }
    connect()
    return () => {
      disposed = true
      clearTimeout(retry)
      ws.close()
    }
  }, [])
}

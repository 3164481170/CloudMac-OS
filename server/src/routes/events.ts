import type { FastifyInstance } from 'fastify'
import type { WebSocket } from 'ws'
import type { Update } from '@cloudmac/shared'
import { attach } from './auth.js'
const listeners = new Set<WebSocket>()
export function publish(event: Update) {
  for (const socket of listeners) socket.send(JSON.stringify(event))
}
export function events(api: FastifyInstance) {
  api.get('/api/events', { websocket: true }, (socket, req) => {
    if (!attach(req, socket)) return
    listeners.add(socket)
    socket.once('close', () => listeners.delete(socket))
  })
}

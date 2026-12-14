import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import cookie from '@fastify/cookie'
import jwt from '@fastify/jwt'
import rate from '@fastify/rate-limit'
import bcrypt from 'bcryptjs'
import { z } from 'zod'
import type { WebSocket } from 'ws'
import { admin, preferences, secret, workspace, username } from '../db/index.js'

const secure = process.env.COOKIE_SECURE === 'true'
const sessions = new Map<string, { lifetime: AbortController; sockets: Set<WebSocket> }>()
function revoke(id: string) {
  const session = sessions.get(id)
  sessions.delete(id)
  session?.lifetime.abort()
  session?.sockets.forEach((socket) => socket.terminate())
}
function sessionId(req: FastifyRequest) {
  return (req.user as { sid: string }).sid
}
export function sessionSignal(req: FastifyRequest) {
  return sessions.get(sessionId(req))?.lifetime.signal ?? AbortSignal.abort()
}
export function attach(req: FastifyRequest, socket: WebSocket) {
  const group = sessions.get(sessionId(req))?.sockets
  if (!group) {
    socket.terminate()
    return false
  }
  group.add(socket)
  socket.on('error', () => socket.terminate())
  socket.once('close', () => group.delete(socket))
  return true
}
export async function requireAuth(req: FastifyRequest, res: FastifyReply) {
  res.header('Cache-Control', 'no-store').header('X-Content-Type-Options', 'nosniff')
  const origin = req.headers.origin
  if (
    (origin && origin !== (secure ? 'https://' : 'http://') + req.headers.host) ||
    req.headers['sec-fetch-site'] === 'cross-site'
  ) {
    return res.code(403).send({ error: '来源无效' })
  }
  if (req.routeOptions.url === '/api/auth/login') return
  try {
    const { sid } = await req.jwtVerify<{ sid: string }>({ onlyCookie: true })
    if (sessions.has(sid)) return
  } catch {}
  return res.code(401).send({ error: '请重新登录' })
}
export async function auth(api: FastifyInstance) {
  await api.register(cookie)
  await api.register(jwt, { secret: secret!, cookie: { cookieName: 'session', signed: false } })
  await api.register(rate, { global: false })
  api.addHook('onRequest', requireAuth)
  const profile = () => ({ username, workspace, preferences: preferences() })
  api.post(
    '/api/auth/login',
    { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } },
    async (req, res) => {
      const input = z
        .object({
          username: z.string(),
          password: z.string().refine((s) => Buffer.byteLength(s) <= 72),
        })
        .parse(req.body)
      if (!(await bcrypt.compare(input.password, admin().password)) || input.username !== username)
        return res.code(401).send({ error: '账号或密码错误' })
      const sid = crypto.randomUUID()
      sessions.set(sid, { sockets: new Set(), lifetime: new AbortController() })
      setTimeout(() => revoke(sid), 43200000).unref()
      res.setCookie('session', api.jwt.sign({ sid }, { expiresIn: '12h' }), {
        httpOnly: true,
        secure,
        sameSite: 'strict',
        path: '/',
        maxAge: 43200,
      })
      return profile()
    },
  )
  api.get('/api/auth/me', async () => profile())
  api.post('/api/auth/logout', async (req, res) => {
    revoke(sessionId(req))
    res.clearCookie('session', { path: '/' })
    return { ok: true }
  })
}

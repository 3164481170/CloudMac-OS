import { deepseekShell } from './routes/deepseek-shell.js'
import { project } from './db/index.js'
import Fastify from 'fastify'
import websocket from '@fastify/websocket'
import assets from '@fastify/static'
import { resolve } from 'node:path'
import { existsSync } from 'node:fs'
import { z } from 'zod'
import type { ApiResponse } from '@cloudmac/shared'
import { auth } from './routes/auth.js'
import { files } from './routes/files.js'
import { noteRoutes } from './routes/notes.js'
import { settingsRoutes } from './routes/settings.js'
import { terminal } from './routes/terminal.js'
import { events } from './routes/events.js'
import { preview } from './routes/preview.js'
import { webNav } from './routes/web-nav.js'
const app = Fastify({ forceCloseConnections: true, routerOptions: { maxParamLength: 128 } })
await app.register(websocket, { options: { maxPayload: 1024 * 1024 } })
app.setErrorHandler((err: any, req, res) => {
  const status =
    err instanceof z.ZodError
      ? 400
      : (
          {
            ENOENT: 404,
            EEXIST: 409,
            ENOTEMPTY: 409,
            ELOOP: 403,
            EACCES: 403,
            ENOTDIR: 400,
            EISDIR: 400,
            EINVAL: 400,
            ENAMETOOLONG: 400,
            EXDEV: 400,
          } as Record<string, number>
        )[err.code] ||
        err.statusCode ||
        500
  if (status >= 500) console.error(err)
  res.code(status).send({
    error:
      (
        {
          400: '参数或路径无效',
          401: '请重新登录',
          403: '访问被拒绝',
          404: '内容不存在',
          409: '目标已存在',
          413: '超出大小限制',
          429: '请求过于频繁',
        } as Record<number, string>
      )[status] || '操作失败',
  })
})
await app.register(async (api) => {
  api.addHook('preSerialization', async (_req, res, payload): Promise<ApiResponse<unknown>> => {
    if (res.statusCode >= 400)
      return { success: false, error: (payload as { error: string }).error }
    return { success: true, data: payload }
  })
  await auth(api)
  preview(api)
  webNav(api)
  deepseekShell(api)
  await files(api)
  noteRoutes(api)
  settingsRoutes(api)
  terminal(api)
  events(api)
})
const root = resolve(project, 'client/dist')
if (existsSync(root)) await app.register(assets, { root })
await app.listen({ host: process.env.HOST || '127.0.0.1', port: Number(process.env.PORT || 3000) })
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => void app.close())
}

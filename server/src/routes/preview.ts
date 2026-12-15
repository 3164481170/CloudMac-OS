import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { request as httpRequest, type IncomingHttpHeaders } from 'node:http'
import { pipeline } from 'node:stream'
import { sessionSignal } from './auth.js'

const PREFIX = '/api/preview'
const HOST = '127.0.0.1'

// 转发请求头前移除逐跳头与 host，由 http.request 依据 127.0.0.1:port 重新生成。
function forwardHeaders(headers: IncomingHttpHeaders) {
  const copy = { ...headers }
  for (const key of [
    'host',
    'connection',
    'keep-alive',
    'transfer-encoding',
    'upgrade',
    'proxy-connection',
    'proxy-authorization',
    'proxy-authenticate',
    'te',
    'trailer',
    'expect',
    ...(headers.connection ?? '').toLowerCase().split(','),
  ])
    delete copy[key.trim()]
  // 不把 CloudMac 的登录 Cookie 泄露给被代理的本地服务；其它 Cookie 原样转发。
  if (copy.cookie) {
    const cookie = copy.cookie
      .split(/;\s*/)
      .filter((item) => !item.startsWith('session='))
      .join('; ')
    if (cookie) copy.cookie = cookie
    else delete copy.cookie
  }
  return copy
}

// 去掉阻止 iframe 嵌套的响应头；CSP 只移除 frame-ancestors 指令，其余策略原样保留。
function responseHeaders(headers: IncomingHttpHeaders) {
  const copy = { ...headers }
  delete copy['x-frame-options']
  for (const key of ['content-security-policy', 'content-security-policy-report-only']) {
    const policy = copy[key]
    if (typeof policy !== 'string') continue
    const remaining = policy
      .split(';')
      .map((part) => part.trim())
      .filter((part) => part && !/^frame-ancestors\b/i.test(part))
      .join('; ')
    if (remaining) copy[key] = remaining
    else delete copy[key]
  }
  return copy
}

function sendError(res: FastifyReply, code: number, error: string) {
  return res
    .code(code)
    .header('Cache-Control', 'no-store')
    .header('Content-Type', 'application/json; charset=utf-8')
    .send({ success: false, error })
}

type PortCheck = { ok: true; port: number } | { ok: false; code: 400 | 403; error: string }

function validatePort(rawPort: string, selfPort: number | undefined): PortCheck {
  if (!/^\d{1,5}$/.test(rawPort))
    return { ok: false, code: 400, error: '端口必须是 1024–65535 之间的整数' }
  const port = Number(rawPort)
  if (!Number.isInteger(port) || port < 1024 || port > 65535)
    return { ok: false, code: 400, error: '端口必须是 1024–65535 之间的整数' }
  if (port === Number(process.env.PORT || 3000) || port === selfPort)
    return { ok: false, code: 403, error: '禁止代理 CloudMac 自身监听的端口' }
  return { ok: true, port }
}

function proxy(req: FastifyRequest, res: FastifyReply) {
  const rawPort = (req.params as { port: string }).port
  const checked = validatePort(rawPort, req.raw.socket.localPort)
  if (!checked.ok) return sendError(res, checked.code, checked.error)
  const port = checked.port

  // req.url 保留原始路径与查询串：/api/preview/<port><子路径><?query>
  const suffix = req.url.slice(PREFIX.length + 1 + rawPort.length)
  const path = suffix === '' ? '/' : suffix.startsWith('/') ? suffix : '/' + suffix
  const signal = sessionSignal(req)
  const raw = req.raw
  const out = res.raw

  const upstream = httpRequest({
    host: HOST,
    port,
    path,
    method: req.method,
    headers: forwardHeaders(req.headers),
    signal,
  })
  res.hijack()
  // 仅在响应头返回前设置空闲超时，避免切断流式响应。
  upstream.setTimeout(120000, () => upstream.destroy(new Error('upstream timeout')))

  function fail() {
    if (out.destroyed || out.writableEnded) return
    if (out.headersSent) {
      out.destroy()
      return
    }
    out.writeHead(502, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    })
    out.end(
      JSON.stringify({
        success: false,
        error: '无法连接本地预览端口 ' + port + '，请确认该端口上的服务已启动。',
      }),
    )
  }

  upstream.on('error', fail)
  out.on('close', () => {
    upstream.destroy()
  })
  upstream.on('response', (response) => {
    upstream.setTimeout(0)
    out.writeHead(response.statusCode ?? 502, responseHeaders(response.headers))
    out.flushHeaders()
    pipeline(response, out, () => {})
  })
  raw.once('error', () => upstream.destroy())
  raw.pipe(upstream)
}

export function preview(api: FastifyInstance) {
  // 注册在 auth(api) 之后，继承其 onRequest 钩子 requireAuth：未登录请求在进入代理前即被拒绝。
  for (const path of [PREFIX + '/:port', PREFIX + '/:port/*']) {
    api.all(
      path,
      {
        onRequest: async (req, res) => {
          proxy(req, res)
        },
      },
      async () => {},
    )
  }
}

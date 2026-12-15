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

const FRAME_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36'

// 判断响应头是否禁止被其它源的页面嵌套（X-Frame-Options / CSP frame-ancestors）。
function frameDirective(headers: IncomingHttpHeaders, pageProtocol: string): string {
  const xfo = String(headers['x-frame-options'] ?? '').toUpperCase()
  if (xfo.includes('DENY') || xfo.includes('SAMEORIGIN'))
    return 'X-Frame-Options: ' + (xfo.includes('DENY') ? 'DENY' : 'SAMEORIGIN')
  const csp = String(headers['content-security-policy'] ?? '')
  const match = /(?:^|;)\s*frame-ancestors\s+([^;]+)/i.exec(csp)
  if (!match) return ''
  const value = match[1].trim().toLowerCase()
  const tokens = value.split(/\s+/).filter(Boolean)
  if (!tokens.length || tokens.includes("'none'")) return 'CSP frame-ancestors ' + value
  if (tokens.includes('*')) return ''
  // 仅当指令里写明了与 CloudMac 页面相同的协议源（如 https:）时视为允许；
  // 写死域名白名单的情况不包含 CloudMac，按禁止处理。
  if (tokens.includes(pageProtocol + ':')) return ''
  return 'CSP frame-ancestors ' + value
}

// 服务端预检外部网址能否嵌入：只读响应头，不下载正文。
// frameable=null 表示检查失败（超时/无法访问），前端此时仍直接尝试加载。
async function checkFrame(raw: unknown, pageProtocol: string) {
  if (typeof raw !== 'string' || !raw.trim())
    return { frameable: false, reason: '缺少 url 参数', finalUrl: '' }
  let current: URL
  try {
    current = new URL(raw.trim())
  } catch {
    return { frameable: false, reason: '网址格式无效', finalUrl: '' }
  }
  if (current.protocol !== 'http:' && current.protocol !== 'https:')
    return { frameable: false, reason: '仅支持 http/https 网址', finalUrl: current.toString() }
  const deadline = Date.now() + 8000
  for (let hop = 0; hop < 6; hop++) {
    const remaining = deadline - Date.now()
    if (remaining <= 0)
      return { frameable: null, reason: '检查站点超时', finalUrl: current.toString() }
    let response: Response
    try {
      response = await fetch(current, {
        redirect: 'manual',
        headers: {
          'User-Agent': FRAME_UA,
          Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5',
        },
        signal: AbortSignal.timeout(remaining),
      })
    } catch {
      return { frameable: null, reason: '服务器侧无法访问该站点', finalUrl: current.toString() }
    }
    const location = response.headers.get('location')
    await response.body?.cancel().catch(() => {})
    if (response.status >= 300 && response.status < 400 && location) {
      try {
        current = new URL(location, current)
      } catch {
        break
      }
      if (current.protocol !== 'http:' && current.protocol !== 'https:') break
      continue
    }
    const headers: IncomingHttpHeaders = {}
    response.headers.forEach((value, key) => {
      headers[key] = value
    })
    const directive = frameDirective(headers, pageProtocol)
    return {
      frameable: !directive,
      reason: directive ? '对方响应头 ' + directive + ' 禁止嵌入' : '',
      finalUrl: current.toString(),
    }
  }
  return { frameable: null, reason: '重定向次数过多', finalUrl: current.toString() }
}

export function preview(api: FastifyInstance) {
  // 外部站点嵌入预检（鉴权同样由 auth(api) 的 onRequest 钩子继承）。
  api.get('/api/frame-check', async (req) => {
    const query = (req.query ?? {}) as { url?: string }
    return checkFrame(query.url, req.protocol === 'https' ? 'https' : 'http')
  })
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

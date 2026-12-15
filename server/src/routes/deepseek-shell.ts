import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { request, type IncomingMessage, type IncomingHttpHeaders } from 'node:http'
import { pipeline, Transform } from 'node:stream'
import { createGunzip, createBrotliDecompress, createInflate } from 'node:zlib'
import { DeepSeekService, HarnessError, publicConfig } from '../services/deepseek.js'
import { sessionSignal } from './auth.js'
import { openPty } from './terminal.js'

const prefix = '/api/deepseek-proxy'
const host = '127.0.0.1'
const heads = new WeakMap<IncomingMessage, Buffer>()
function captureHead(req: IncomingMessage, _socket: unknown, head: Buffer) {
  if (req.url?.startsWith(prefix)) heads.set(req, head)
}
function endToEnd(headers: IncomingHttpHeaders) {
  const copy = { ...headers }
  for (const key of [
    'connection',
    'keep-alive',
    'transfer-encoding',
    'upgrade',
    'proxy-connection',
    'proxy-authorization',
    'proxy-authenticate',
    'te',
    'trailer',
    ...(headers.connection ?? '').toLowerCase().split(','),
  ])
    delete copy[key.trim()]
  return copy
}
function upstreamHeaders(req: FastifyRequest, port: number) {
  const headers = endToEnd(req.headers)
  headers.host = host + ':' + port
  headers['accept-encoding'] = 'identity'
  headers['x-forwarded-prefix'] = prefix
  if (headers.origin) headers.origin = 'http://' + headers.host
  delete headers.referer
  // Never forward the CloudMac login cookie to the harness.
  const cookie = headers.cookie
    ?.split(/;\s*/)
    .filter((c) => !c.startsWith('session='))
    .map((c) => c.replace(/^deepseek-session=/, 'session='))
    .join('; ')
  if (cookie) headers.cookie = cookie
  else delete headers.cookie
  if (req.ws) {
    headers.connection = 'Upgrade'
    headers.upgrade = 'websocket'
  }
  return headers
}
function downstreamHeaders(response: IncomingMessage, port: number) {
  const headers = endToEnd(response.headers)
  delete headers['x-frame-options']
  for (const key of ['content-security-policy', 'content-security-policy-report-only']) {
    const policy = headers[key]
    if (typeof policy !== 'string') continue
    const remaining = policy
      .split(';')
      .map((s) => s.trim())
      .filter((s) => s && !/^frame-ancestors\b/i.test(s))
      .join('; ')
    if (remaining) headers[key] = remaining
    else delete headers[key]
  }
  if (headers['set-cookie'])
    headers['set-cookie'] = headers['set-cookie'].map(
      (c) =>
        c.replace(/^session=/, 'deepseek-session=').replace(/;\s*(domain|path)=[^;]*/gi, '') +
        '; Path=' +
        prefix +
        '/',
    )
  if (headers.location) {
    const value = headers.location
      .replace('http://' + host + ':' + port + '/', '/')
      .replace('http://localhost:' + port + '/', '/')
    if (/^\/(?!\/)/.test(value) && !value.startsWith(prefix + '/'))
      headers.location = prefix + value
  }
  delete headers['clear-site-data']
  delete headers['service-worker-allowed']
  headers['cache-control'] = 'no-store'
  headers['x-accel-buffering'] = 'no'
  return headers
}

// Buffer only the start of HTML, leaving the body and all other streams untouched.
function injectBase() {
  let initial: Buffer[] | undefined = [],
    size = 0
  function flush() {
    const head = Buffer.concat(initial!)
    initial = undefined
    const text = head.toString('latin1')
    if (/<base\b/i.test(text)) return head
    const tag = /<head\b[^>]*>/i.exec(text)
    if (!tag) return head
    const end = tag.index + tag[0].length
    return Buffer.concat([
      head.subarray(0, end),
      Buffer.from('<base href="' + prefix + '/">'),
      head.subarray(end),
    ])
  }
  return new Transform({
    transform(chunk: Buffer, _encoding, done) {
      if (!initial) return done(null, chunk)
      initial.push(chunk)
      size += chunk.length
      if (size >= 262144 || /<\/head\s*>|<body\b/i.test(Buffer.concat(initial).toString('latin1')))
        done(null, flush())
      else done()
    },
    flush(done) {
      done(null, initial ? flush() : undefined)
    },
  })
}
function proxy(req: FastifyRequest, res: FastifyReply, service: DeepSeekService) {
  const { mode, port } = service.config
  if (mode !== 'web' || !port || port === req.raw.socket.localPort)
    return res.code(409).send({ error: '请配置 Web 服务端口' })
  const signal = AbortSignal.any([sessionSignal(req), service.signal])
  const raw = req.raw,
    socket = raw.socket,
    out = res.raw
  const suffix = req.url.slice(prefix.length)
  let path = suffix.startsWith('/') ? suffix : '/' + suffix
  if (service.config.managed && req.method === 'GET' && path === '/?cloudmac_open=1') {
    const entry = service.entryPath()
    if (!entry) return res.code(409).send({ error: '官方服务未就绪，请重新打开 DeepSeek。' })
    path = entry
  }
  const upstream = request({
    host,
    port,
    path,
    method: req.method,
    headers: upstreamHeaders(req, port),
    signal,
  })
  res.hijack()
  // Apply an idle timeout before response headers, not a deadline on streaming uploads.
  upstream.setTimeout(120000, () => upstream.destroy(new Error('upstream timeout')))
  function fail() {
    if (out.destroyed || out.writableEnded) return
    if (out.headersSent) {
      out.destroy()
      return
    }
    out.writeHead(502, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' })
    out.end('DeepSeek 本地服务不可用，请检查端口或重新启动。')
  }
  upstream.on('error', fail)
  out.on('close', () => {
    upstream.destroy()
  })
  upstream.on('response', (response) => {
    upstream.setTimeout(0)
    const headers = downstreamHeaders(response, port)
    const transforms: Transform[] = []
    if (
      req.method !== 'HEAD' &&
      response.statusCode !== 206 &&
      /^text\/html\b/i.test(headers['content-type'] ?? '')
    ) {
      const encoding = headers['content-encoding']?.toLowerCase()
      if (encoding === 'gzip') transforms.push(createGunzip())
      if (encoding === 'br') transforms.push(createBrotliDecompress())
      if (encoding === 'deflate') transforms.push(createInflate())
      if (!encoding || encoding === 'identity' || transforms.length) {
        for (const key of ['content-length', 'content-encoding', 'etag', 'content-md5'])
          delete headers[key]
        transforms.push(injectBase())
      }
    }
    out.writeHead(response.statusCode ?? 502, headers)
    out.flushHeaders()
    pipeline([response, ...transforms, out], () => {})
  })
  if (req.ws) {
    upstream.on('upgrade', (response, remote, head) => {
      remote.setTimeout(0)
      if (signal.aborted || socket.destroyed) {
        remote.destroy()
        return
      }
      const headers = downstreamHeaders(response, port)
      const lines = [
        'HTTP/1.1 101 Switching Protocols',
        'Connection: Upgrade',
        'Upgrade: websocket',
      ]
      for (const [key, value] of Object.entries(headers)) {
        if (value !== undefined) for (const v of [value].flat()) lines.push(key + ': ' + v)
      }
      // Fastify already authenticated this upgrade. Relay the original handshake,
      // negotiated subprotocol, compression and any bytes after either header.
      out.detachSocket(socket)
      const close = () => {
        socket.destroy()
        remote.destroy()
        signal.removeEventListener('abort', close)
      }
      signal.addEventListener('abort', close, { once: true })
      socket.once('close', close)
      remote.once('close', close)
      remote.once('error', close)
      socket.once('error', close)
      socket.write(lines.join('\r\n') + '\r\n\r\n', 'latin1')
      if (head.length) socket.write(head)
      const early = heads.get(raw)
      if (early?.length) remote.write(early)
      socket.pipe(remote).pipe(socket)
    })
    upstream.end()
  } else {
    raw.once('error', () => upstream.destroy())
    raw.pipe(upstream)
  }
}

export function deepseekShell(api: FastifyInstance) {
  const service = new DeepSeekService()
  // @fastify/websocket dispatches upgrades through the same requireAuth hook
  // as HTTP. Retain any early frames without installing a second upgrade router.
  api.server.prependListener('upgrade', captureHead)
  api.addHook('preClose', async () => {
    api.server.removeListener('upgrade', captureHead)
    await Promise.all([service.stop(), service.installer.shutdown()])
  })
  api.get('/api/deepseek-shell/runtime', async () => service.installer.status())
  api.post('/api/deepseek-shell/install', async () => service.installer.begin())
  api.get('/api/deepseek-shell/config', async () => publicConfig(service.config))
  api.post('/api/deepseek-shell/config', async (req, res) => {
    try {
      return service.save(req.body, req.raw.socket.localPort!)
    } catch (err) {
      if (err instanceof HarnessError) return res.code(400).send({ error: err.message })
      throw err
    }
  })
  api.post('/api/deepseek-shell/ensure-running', async (_req, res) => {
    try {
      await service.ensure()
      return { ready: true }
    } catch (err) {
      return res
        .code(503)
        .send({ error: err instanceof HarnessError ? err.message : '配置已更改，请重试' })
    }
  })
  api.get('/api/deepseek-shell/tui', { websocket: true }, (socket, req) => {
    const config = service.config
    if (config.mode !== 'tui' || !config.startCommand) {
      socket.close(1008)
      return
    }
    const signal = service.signal
    const stop = () => socket.terminate()
    signal.addEventListener('abort', stop, { once: true })
    socket.once('close', () => signal.removeEventListener('abort', stop))
    openPty(socket, req, config)
  })
  // After the inherited requireAuth hook but before Fastify parses any bodies.
  for (const path of [prefix, prefix + '/*']) {
    api.all(
      path,
      {
        onRequest: async (req, res) => {
          proxy(req, res, service)
        },
      },
      async () => {},
    )
  }
}

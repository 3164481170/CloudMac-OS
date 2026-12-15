import { chromium } from 'playwright-core'
import { WebSocket, WebSocketServer } from 'ws'
import { createServer } from 'node:http'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  appendFileSync,
  statSync,
  rmSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { setTimeout as delay } from 'node:timers/promises'
import { gzipSync } from 'node:zlib'
import assert from 'node:assert/strict'

function fixture() {
  appendFileSync('launches', '1')
  const server = createServer((req, res) => {
    if (req.url === '/echo?q=a%20b') {
      res.setHeader('x-verb', req.method)
      req.pipe(res)
    } else if (req.url === '/stream') {
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      res.write('data: ready\n\n')
      // The client must see the event before the response ends.
    } else if (req.url === '/cookie') {
      res.end(req.headers.cookie || '')
    } else if (req.url === '/asset.js') {
      res.setHeader('Content-Type', 'application/javascript')
      res.end(`const url=new URL('socket?test=1',document.baseURI)
      url.protocol='ws:'
      const socket=new WebSocket(url,'native')
      socket.onopen=()=>socket.send('frame')
      socket.onmessage=e=>document.querySelector('output').textContent=e.data`)
    } else if (req.url === '/redirect') {
      res.writeHead(302, { location: '/home' })
      res.end()
    } else if (req.url === '/existing') {
      res.writeHead(200, { 'content-type': 'text/html', 'content-encoding': 'gzip' })
      res.end(gzipSync('<head><base href="/original/"></head>'))
    } else {
      res.writeHead(200, {
        'content-type': 'text/html; charset=utf-8',
        'X-Frame-Options': 'DENY',
        'Content-Security-Policy': "frame-ancestors 'none'; script-src 'self'",
        'set-cookie': 'session=harness; Path=/; HttpOnly',
      })
      res.write('<!doctype html><html><he')
      res.end(
        'ad lang="en"><title>Harness</title></head><body><output></output><script src="asset.js"></script></body></html>',
      )
    }
  })
  const wss = new WebSocketServer({ server })
  wss.on('connection', (ws, req) =>
    ws.on('message', (data, binary) => {
      if (binary) ws.send(data)
      else
        ws.send(
          [
            req.url,
            ws.protocol,
            data,
            process.env.DEEPSEEK_API_KEY ? 'configured' : 'missing',
          ].join(' '),
        )
    }),
  )
  server.listen(Number(process.env.PORT), '127.0.0.1')
}
if (process.argv.includes('--fixture')) fixture()
else await test()

async function test() {
  const root = mkdtempSync(tmpdir() + '/deepseek-shell-'),
    workspace = root + '/work'
  mkdirSync(workspace)
  // Exercise installation and launch offline, including the official Web entry redirect.
  writeFileSync(
    root + '/npm',
    `#!/bin/sh
set -e
test -z "$DEEPSEEK_API_KEY$JWT_SECRET$ADMIN_PASSWORD"
for pkg; do :; done
echo "$pkg" >> "${root}/installs"
case "$pkg" in
  node-linux-*@*)
    mkdir -p "node_modules/\${pkg%@*}/bin"
    ln -s "${process.execPath}" "node_modules/\${pkg%@*}/bin/node" ;;
  @deepseek-ai/dsh@*)
    mkdir -p node_modules/@deepseek-ai/dsh/lib
    cat >node_modules/@deepseek-ai/dsh/lib/bin.js <<'JS'
const fs = require('node:fs')
const http = require('node:http')
if (process.argv.includes('--help')) process.exit(0)
const overlay = JSON.parse(fs.readFileSync(process.argv[process.argv.indexOf('--patch')+1]))
if (overlay[0].config.documentsDirectory !== process.cwd()) process.exit(1)
const port = process.env.PORT
http.createServer((req,res)=>{
  if (req.url === '/?launch=test') {
    res.writeHead(303, {location:'/', 'set-cookie':'dsh=ok; HttpOnly; Path=/'})
    res.end()
  } else {
    res.end(req.headers.cookie?.includes('dsh=ok') && process.env.DEEPSEEK_API_KEY ? 'managed-ready' : 'missing')
  }
}).listen(Number(port), '127.0.0.1', () => console.log('dsh web: http://127.0.0.1:'+port+'/?launch=test'))
JS
    ;;
  *) exit 1 ;;
esac
`,
    { mode: 0o700 },
  )
  const key = crypto.randomUUID(),
    password = crypto.randomUUID()
  const origin = 'http://127.0.0.1:39176',
    prefix = origin + '/api/deepseek-proxy',
    configUrl = origin + '/api/deepseek-shell/config',
    ensure = origin + '/api/deepseek-shell/ensure-running'
  const portServer = createServer()
  portServer.listen(0, '127.0.0.1')
  await once(portServer, 'listening')
  const port = portServer.address().port
  portServer.close()
  const server = spawn(process.execPath, ['../server/dist/index.js'], {
    stdio: 'inherit',
    env: {
      ...process.env,
      PATH: root + ':' + process.env.PATH,
      HOST: '127.0.0.1',
      PORT: '39176',
      COOKIE_SECURE: 'false',
      WORKSPACE_DIR: workspace,
      DATA_DIR: root + '/data',
      ADMIN_USERNAME: 'admin',
      ADMIN_PASSWORD: password,
      JWT_SECRET: crypto.randomUUID(),
    },
  })
  let browser
  try {
    for (let i = 0; i < 100; i++) {
      if (server.exitCode !== null) throw Error('Server failed to start')
      try {
        await fetch(origin)
        break
      } catch {
        await delay(100)
      }
    }
    for (const [url, method] of [
      [configUrl, 'GET'],
      [configUrl, 'POST'],
      [ensure, 'POST'],
      [origin + '/api/deepseek-shell/runtime', 'GET'],
      [origin + '/api/deepseek-shell/install', 'POST'],
      [prefix + '/', 'GET'],
      [prefix + '/echo', 'PUT'],
    ]) {
      assert.equal((await fetch(url, { method })).status, 401)
    }
    for (const url of [prefix + '/socket', origin + '/api/deepseek-shell/tui']) {
      const ws = new WebSocket(url.replace('http:', 'ws:'), { origin })
      const [, response] = await once(ws, 'unexpected-response')
      assert.equal(response.statusCode, 401)
      response.resume()
    }
    browser = await chromium.launch({
      executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium',
    })
    const page = await browser.newPage({ viewport: { width: 1360, height: 900 }, hasTouch: true })
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    page.setDefaultTimeout(9000)
    const shot = async (name) => {
      if (process.env.SCREENSHOT_DIR)
        await page
          .locator('.panel.focused')
          .screenshot({ path: process.env.SCREENSHOT_DIR + '/' + name + '.png' })
    }
    await page.goto(origin)
    await page.fill('[name=username]', 'admin')
    await page.fill('[name=password]', password)
    await page.click('.submit')
    await page.click('nav [title="DeepSeek"]')
    await page.getByRole('dialog').waitFor()
    await delay(300)
    await shot('ds-intro')
    const api = page.request
    assert.equal((await api.post(configUrl, { data: { mode: 'web', port: 39176 } })).status(), 400)
    assert.equal(await page.getByLabel('Web 服务').inputValue(), 'managed')
    assert.equal(await page.getByLabel('本地端口').inputValue(), '3080')
    await page.getByLabel('Web 服务').selectOption('external')
    await page.getByLabel('本地端口').fill(String(port))
    await page
      .getByLabel('启动命令', { exact: true })
      .fill('node "' + import.meta.filename + '" --fixture')
    await page.getByLabel('DEEPSEEK_API_KEY', { exact: true }).fill(key)
    await page.getByText('保存并打开').click()
    const frame = page.frameLocator('iframe')
    await frame.getByText('/socket?test=1 native frame configured').waitFor()
    const saved = await (await api.get(configUrl)).json()
    assert.equal(saved.data.cwd, workspace)
    assert.ok(!JSON.stringify(saved).includes(key))
    assert.equal(statSync(root + '/data/.deepseek-shell/config.json').mode & 0o777, 0o600)
    await Promise.all([api.post(ensure), api.post(ensure)])
    assert.equal(readFileSync(workspace + '/launches', 'utf8'), '1')
    const html = await api.get(prefix + '/')
    assert.match(await html.text(), /<head lang="en"><base href="\/api\/deepseek-proxy\/">/)
    assert.equal(html.headers()['x-frame-options'], undefined)
    assert.equal(html.headers()['content-security-policy'], "script-src 'self'")
    assert.equal(await (await api.get(prefix + '/cookie')).text(), 'session=harness')
    assert.equal(
      await (await api.get(prefix + '/existing')).text(),
      '<head><base href="/original/"></head>',
    )
    assert.equal(
      (await api.get(prefix + '/redirect', { maxRedirects: 0 })).headers().location,
      '/api/deepseek-proxy/home',
    )
    const bytes = Buffer.alloc(1500000, 91)
    const echo = await api.put(prefix + '/echo?q=a%20b', { data: bytes })
    assert.equal(echo.headers()['x-verb'], 'PUT')
    assert.ok(bytes.equals(await echo.body()))
    const cookie = (await page.context().cookies(origin)).find((c) => c.name === 'session')
    const headers = { cookie: 'session=' + cookie.value }
    const stream = await fetch(prefix + '/stream', { headers, signal: AbortSignal.timeout(3000) })
    const reader = stream.body.getReader()
    assert.equal(new TextDecoder().decode((await reader.read()).value), 'data: ready\n\n')
    await reader.cancel()
    const ws = new WebSocket(prefix.replace('http:', 'ws:') + '/socket', { headers, origin })
    await once(ws, 'open')
    ws.send(bytes)
    assert.ok(bytes.equals((await once(ws, 'message'))[0]))
    const closed = once(ws, 'close')
    const popup = page.waitForEvent('popup')
    await page.click('[title="新标签页全屏打开"]')
    const tab = await popup
    await tab.getByText('/socket?test=1 native frame configured').waitFor()
    await tab.close()
    await page.click('[title="刷新原页面"]')
    await frame.getByText('/socket?test=1 native frame configured').waitFor()
    await page.setViewportSize({ width: 375, height: 812 })
    await page.click('[title="DeepSeek 配置"]')
    await page.getByText('终端 TUI', { exact: true }).click()
    await page
      .getByLabel('启动命令', { exact: true })
      .fill(
        'test -t 0 && test -n "$DEEPSEEK_API_KEY" && echo native-ready && pwd && read answer && echo "got $answer"',
      )
    await shot('ds-mobile')
    const output = []
    page.on('websocket', (socket) => {
      if (socket.url().endsWith('/api/deepseek-shell/tui'))
        socket.on('framereceived', (event) => {
          const msg = JSON.parse(event.payload)
          if (msg.type === 'output') output.push(msg.data)
        })
    })
    await page.getByText('保存并打开').click()
    await page.waitForSelector('.ds-shell .xterm')
    await Promise.race([
      closed,
      delay(1500).then(() => {
        throw Error('old WS still open')
      }),
    ])
    for (let i = 0; i < 50 && !output.join('').includes(workspace); i++) await delay(80)
    assert.match(output.join(''), /native-ready/)
    assert.ok(output.join('').includes(workspace))
    await page.keyboard.type('hello')
    await page.getByText('Enter', { exact: true }).tap()
    await page.getByText('重新连接').waitFor()
    assert.match(output.join(''), /got hello/)
    assert.equal((await api.get(prefix + '/')).status(), 409)
    // The previous managed service must release its port on a mode switch.
    const existing = createServer((req, res) => res.end('already running'))
    existing.listen(port, '127.0.0.1')
    await once(existing, 'listening')
    try {
      assert.ok((await api.post(configUrl, { data: { mode: 'web', port } })).ok())
      assert.ok((await api.post(ensure)).ok())
      assert.equal(await (await api.get(prefix + '/')).text(), 'already running')
      assert.ok(
        (
          await api.post(configUrl, {
            data: { mode: 'tui', startCommand: 'pwd', envVars: { DEEPSEEK_API_KEY: key } },
          })
        ).ok(),
      )
      assert.ok(existing.listening)
    } finally {
      existing.close()
    }
    await page.click('[title="DeepSeek 配置"]')
    await page.getByText('Web 网页', { exact: true }).click()
    await page.getByLabel('Web 服务').selectOption('managed')
    await page.getByLabel('本地端口').fill(String(port))
    await page.getByText('安装并打开').click()
    await frame.getByText('managed-ready').waitFor()
    const managed = (await (await api.get(configUrl)).json()).data
    assert.equal(managed.managed, true)
    assert.equal(managed.startCommand, '')
    assert.ok(!JSON.stringify(managed).includes(key))
    assert.equal(
      (await (await api.get(origin + '/api/deepseek-shell/runtime')).json()).data.phase,
      'ready',
    )
    await page.click('[title="刷新原页面"]')
    await frame.getByText('managed-ready').waitFor()
    assert.equal(
      readFileSync(root + '/installs', 'utf8')
        .trim()
        .split('\n').length,
      2,
    )
    assert.deepEqual(errors, [])
    console.log(
      'PASS: DeepSeek shell auth, managed install, launch, HTTP streaming, HTML, cookies, WS binary and subprotocol, iframe, popup, mobile PTY',
    )
  } finally {
    await browser?.close()
    if (server.exitCode === null) {
      server.kill()
      await once(server, 'exit')
    }
    rmSync(root, { recursive: true, force: true })
  }
}

import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, mkdirSync, symlinkSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { setTimeout as delay } from 'node:timers/promises'
import WebSocket from 'ws'
import assert from 'node:assert/strict'
import { once } from 'node:events'
const tmp = mkdtempSync(tmpdir() + '/cloudmac-')
const work = tmp + '/work'
mkdirSync(work)
symlinkSync(tmp, work + '/link')
const password = crypto.randomUUID()
const env = {
  ...process.env,
  ADMIN_USERNAME: 'admin',
  ADMIN_PASSWORD: password,
  JWT_SECRET: crypto.randomUUID(),
  WORKSPACE_DIR: work,
  DATA_DIR: tmp + '/data',
  MAX_UPLOAD_MB: '1',
  PORT: '39173',
  HOST: '127.0.0.1',
  COOKIE_SECURE: 'false',
}
const server = spawn(process.execPath, ['dist/index.js'], { env, stdio: 'inherit' })
const deadline = setTimeout(() => server.kill(), 30000)
try {
  for (let i = 0; i < 100; i++) {
    if (server.exitCode !== null) throw Error('Server failed to start')
    try {
      await fetch('http://127.0.0.1:39173/api/auth/me')
      break
    } catch {
      await delay(100)
    }
  }
  const origin = 'http://127.0.0.1:39173',
    headers = { 'x-cloudmac': '1' }
  async function call(path, body, status = 200, method = body ? 'POST' : 'GET') {
    const r = await fetch(origin + '/api/' + path, {
      method,
      headers: {
        ...headers,
        ...(body && !(body instanceof FormData) ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body instanceof FormData ? body : JSON.stringify(body ?? undefined),
    })
    const text = await r.text()
    assert.equal(r.status, status, path + ' ' + text)
    if (path === 'auth/login' && r.ok) {
      const cookie = r.headers.get('set-cookie')
      assert.match(cookie, /HttpOnly/i)
      headers.cookie = cookie.split(';')[0]
    }
    if (path.startsWith('files/download') && r.ok) {
      assert.match(r.headers.get('content-type'), /^text\/plain/)
      return text
    }
    const result = JSON.parse(text)
    assert.equal(result.success, r.ok, text)
    if (!r.ok) assert.equal(typeof result.error, 'string')
    return result.data
  }
  for (const url of ['auth/me', 'files/list', 'notes', 'settings']) await call(url, null, 401)
  const socket = (source = origin) =>
    new WebSocket('ws://127.0.0.1:39173/ws/terminal', { headers, origin: source })
  async function rejectSocket(ws, status) {
    const [req, res] = await once(ws, 'unexpected-response')
    assert.equal(res.statusCode, status)
    res.resume()
    req.destroy()
  }
  await rejectSocket(socket(), 401)
  await call('auth/login', { username: 'admin', password: 'invalid' }, 401)
  await call('auth/login', { username: 'admin', password })
  await rejectSocket(socket('https://invalid.example'), 403)
  assert.equal((await call('auth/me')).username, 'admin')
  assert.equal((await call('auth/me')).workspace, work)
  await call('files/list?path=..%2Fetc', null, 400)
  await call('files/list?path=link', null, 400)
  await call('files/download?path=link', null, 403)
  await call('files', { path: '/' }, 403, 'DELETE')
  await call('files/mkdir', { path: 'dir' })
  await call('files/mkdir', { path: 'dir', name: 'nested' })
  const form = new FormData()
  form.append('file', new Blob(['ok']), 'a.txt')
  await call('files/upload?path=', form)
  await call('files/upload?path=', form, 409)
  const large = new FormData()
  large.append('file', new Blob([new Uint8Array(1024 * 1024 + 1)]), 'large')
  await call('files/upload', large, 413)
  const list = await call('files/list?path=/')
  assert.deepEqual(
    list.map((e) => e.path),
    ['dir', 'a.txt'],
  )
  assert.equal(list[1].size, 2)
  const move = (newPath, status) =>
    call('files/rename', { oldPath: 'a.txt', newPath }, status, 'PATCH')
  await move('../escape', 400)
  await move('link/escape', 400)
  await move('dir/nested/b.txt', 200)
  assert.equal(await call('files/download?path=dir/nested/b.txt', null), 'ok')
  symlinkSync(tmp, work + '/dir/nested/outside')
  const zip = await fetch(origin + '/api/files/download?path=dir', { headers })
  assert.equal(zip.headers.get('content-type'), 'application/zip')
  const bytes = Buffer.from(await zip.arrayBuffer())
  assert.ok(bytes.includes('dir/nested/b.txt') && !bytes.includes('outside'))
  await call('files', { path: 'dir' }, 200, 'DELETE')
  assert.deepEqual(await call('files/list'), [])
  const note = await call('notes', { title: 'abc', content: 'Hi there' })
  const url = 'notes/' + note.id
  assert.deepEqual(await call('notes?q=THERE'), [note])
  assert.deepEqual(await call('notes?keyword=xyz'), [])
  await call(url, { ...note, title: 'test' }, 200, 'PUT')
  await call(url, note, 409, 'PUT')
  await call(url, null, 200, 'DELETE')
  const settings = { theme: 'dark', wallpaper: 1 }
  await call('settings', settings, 200, 'PUT')
  assert.deepEqual(await call('settings'), settings)
  const custom = 'https://example.com/cloud.jpg'
  await call('settings', { wallpaper: custom }, 200, 'PUT')
  assert.equal((await call('settings')).wallpaper, custom)
  await call('settings', { wallpaper: 'file:///invalid' }, 400, 'PUT')
  await call('settings', { wallpaper: 4 }, 200, 'PUT')
  assert.equal((await call('settings')).wallpaper, 4)
  const open = async () => {
    const ws = socket()
    let output = '',
      code
    ws.on('message', (buf) => {
      const event = JSON.parse(buf.toString())
      if (event.type === 'output') output += event.data
      else if (event.type === 'exit') code = event.code
    })
    await once(ws, 'open')
    return {
      ws,
      send: (data) => ws.send(JSON.stringify(data)),
      output: () => output,
      code: () => code,
    }
  }
  const terminal = await open()
  terminal.send({ type: 'resize', cols: 99, rows: 33 })
  terminal.send({ type: 'resize', cols: -1, rows: 0 })
  terminal.send({ type: 'input', data: 'pwd; stty size; echo "$TERM $LANG"; exit 7\r' })
  await once(terminal.ws, 'close')
  assert.equal(terminal.code(), 7)
  assert.ok(terminal.output().includes(work))
  assert.match(terminal.output(), /33 99/)
  assert.match(terminal.output(), /xterm-256color C.UTF-8/)
  const running = await open()
  running.send({ type: 'input', data: 'echo SHELLPID=$$\r' })
  for (let i = 0; i < 100 && !/SHELLPID=\d+/.test(running.output()); i++) await delay(20)
  const pid = Number(running.output().match(/SHELLPID=(\d+)/)[1])
  const closed = once(running.ws, 'close')
  await call('auth/logout', {})
  await closed
  await call('auth/me', null, 401)
  for (let i = 0; i < 100 && existsSync('/proc/' + pid); i++) await delay(20)
  assert.ok(!existsSync('/proc/' + pid), 'PTY shell leaked')
  for (let i = 0; i < 8; i++) await call('auth/login', {}, 400)
  await call('auth/login', {}, 429)
  console.log('PASS: auth, files, notes, settings, PTY exit, cleanup and rate limit')
} finally {
  clearTimeout(deadline)
  if (server.exitCode === null && server.signalCode === null) {
    server.kill()
    await once(server, 'exit')
  }
  rmSync(tmp, { recursive: true, force: true })
}

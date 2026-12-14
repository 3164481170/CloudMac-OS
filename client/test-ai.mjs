import { chromium } from 'playwright-core'
import { createServer } from 'node:http'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, statSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { setTimeout as delay } from 'node:timers/promises'
import assert from 'node:assert/strict'

const root = mkdtempSync(tmpdir() + '/studio-')
const workspace = root + '/work'
mkdirSync(workspace + '/app', { recursive: true })
writeFileSync(workspace + '/app/readme.txt', 'one\ntwo\nthree\n')
writeFileSync(
  workspace + '/ask.mjs',
  `
  console.log(process.argv[2],process.env.HTTPS_PROXY)
  process.stderr.write('Continue? (y/')
  setTimeout(()=>process.stderr.write('n)'),50)
  process.stdin.once('data',v=>{console.log('choice='+v.toString().trim());process.exit(0)})
`,
)
writeFileSync(root + '/codex', '#!/bin/sh\nprintf "codex mock %s %s" "$1" "$HTTP_PROXY"\n', {
  mode: 0o700,
})
const password = crypto.randomUUID(),
  key = crypto.randomUUID()
const origin = 'http://127.0.0.1:39176'
let toolRounds = 0
const mock = createServer(async (req, res) => {
  let data = ''
  for await (const chunk of req) data += chunk
  const body = JSON.parse(data)
  if (req.url !== '/chat/completions' || req.headers.authorization !== 'Bearer ' + key) {
    res.writeHead(401)
    res.end()
    return
  }
  if (!body.stream) {
    res.end(JSON.stringify({ choices: [{ message: { content: 'OK' } }] }))
    return
  }
  res.writeHead(200, { 'Content-Type': 'text/event-stream' })
  const emit = (delta) =>
    res.write('data: ' + JSON.stringify({ choices: [{ delta }] }) + '\r\n\r\n')
  if (body.messages[1].content === 'loop') {
    if (body.tools) {
      emit({
        tool_calls: [
          { index: 0, id: 'step' + ++toolRounds, function: { name: 'list_dir', arguments: '{}' } },
        ],
      })
    } else emit({ content: 'stopped' })
    res.end('data: [DONE]\n\n')
    return
  }
  const results = body.messages.filter((m) => m.role === 'tool')
  if (!results.length) {
    emit({ reasoning_content: '检查目录' })
    const calls = [
      ['list_dir', {}],
      ['search_text', { keyword: 'two' }],
      ['read_file', { path: 'app/readme.txt', startLine: 2, endLine: 2 }],
      ['write_file', { path: 'app/readme.txt', content: 'TWO', oldText: 'two' }],
      ['run_command', { command: 'pwd' }],
    ]
    calls.forEach(([name, args], index) => {
      const raw = JSON.stringify(args)
      emit({
        tool_calls: [{ index, id: 'tool' + index, function: { name, arguments: raw.slice(0, 1) } }],
      })
      emit({ tool_calls: [{ index, function: { arguments: raw.slice(1) } }] })
    })
  } else {
    assert.equal(results[2].content, 'two')
    assert.match(results[1].content, /readme.txt:2/)
    assert.match(results[4].content, /拒绝/)
    assert.equal(body.messages.find((m) => m.tool_calls).reasoning_content, '检查目录')
    emit({ content: '操作' })
    emit({ content: '完成' })
  }
  res.end('data: [DONE]\n\n')
})
mock.listen(0, '127.0.0.1')
await once(mock, 'listening')
const base = 'http://127.0.0.1:' + mock.address().port
const server = spawn(process.execPath, ['../server/dist/index.js'], {
  stdio: 'inherit',
  env: {
    ...process.env,
    HOST: '127.0.0.1',
    PORT: '39176',
    ADMIN_USERNAME: 'admin',
    ADMIN_PASSWORD: password,
    JWT_SECRET: crypto.randomUUID(),
    COOKIE_SECURE: 'false',
    WORKSPACE_DIR: workspace,
    DATA_DIR: root + '/data',
    PATH: root + ':' + process.env.PATH,
  },
})
let browser
try {
  for (let i = 0; i < 100; i++) {
    try {
      await fetch(origin)
      break
    } catch {
      await delay(100)
    }
  }
  for (const [path, method] of [
    ['config', 'GET'],
    ['config', 'POST'],
    ['chat', 'POST'],
    ['files', 'GET'],
    ['test-deepseek', 'POST'],
    ['sessions/id/approve', 'POST'],
  ]) {
    assert.equal((await fetch(origin + '/api/ai-studio/' + path, { method })).status, 401)
  }
  browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium',
  })
  const page = await browser.newPage({ viewport: { width: 1320, height: 890 }, hasTouch: true })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.setDefaultTimeout(8000)
  const shot = async (name) => {
    if (process.env.SCREENSHOT_DIR)
      await page
        .locator('.ai-studio')
        .screenshot({ path: process.env.SCREENSHOT_DIR + '/' + name + '.png' })
  }
  await page.goto(origin)
  await page.fill('[name=username]', 'admin')
  await page.fill('[name=password]', password)
  await page.click('.submit')
  await page.click('nav [title="AI 工作台"]')
  await page.waitForSelector('.ai-intro')
  await delay(450)
  await shot('ai-desktop')
  await page.click('[title="工作台设置"]')
  await page.getByLabel('DeepSeek API Key').fill(key)
  await page.getByLabel('API 基础地址').fill(base)
  await page.getByLabel('自定义 CLI 命令').fill('node ask.mjs {prompt}')
  await page.getByLabel('Codex 局部代理地址').fill('http://127.0.0.1:10809')
  await page.getByText('测试连接', { exact: true }).click()
  await page.getByText('连接成功').waitFor()
  await page.getByText('保存', { exact: true }).click()
  await page.waitForSelector('.ai-settings', { state: 'detached' })
  const config = await (await page.request.get(origin + '/api/ai-studio/config')).json()
  assert.equal(config.data.deepseekApiKey, '****' + key.slice(-4))
  assert.equal(config.data.environmentRoot, root)
  assert.equal(statSync(root + '/data/.ai-studio/config.json').mode & 0o777, 0o600)
  assert.equal(
    (
      await page.request.post(origin + '/api/ai-studio/chat', {
        data: { cwd: '/', engine: 'deepseek', message: 'test' },
      })
    ).status(),
    400,
  )
  const loop = await page.request.post(origin + '/api/ai-studio/chat', {
    data: { engine: 'deepseek', message: 'loop' },
  })
  assert.match(await loop.text(), /stopped/)
  assert.equal(toolRounds, 15)
  await page.setViewportSize({ width: 390, height: 844 })
  await delay(450)
  await shot('ai-phone')
  await page.getByLabel('模型', { exact: true }).selectOption('deepseek-reasoner')
  await page.fill('.ai-compose textarea', '检查 @read')
  await page.locator('.ai-matches button').first().click()
  await page.click('.ai-send')
  await page.getByText(/写入文件 · app/).waitFor()
  await shot('ai-approval')
  await page.getByText('同意执行').click()
  await page.getByText(/执行命令 ·/).waitFor()
  await page.getByText('拒绝', { exact: true }).click()
  await page.getByText('操作完成').waitFor()
  assert.equal(readFileSync(workspace + '/app/readme.txt', 'utf8'), 'one\nTWO\nthree\n')
  await shot('ai-diff')
  await page.getByText('在访达中定位').click()
  await page.locator('.finder .file-open[title="readme.txt"]').waitFor()
  await page.locator('.panel.focused [title="关闭"]').click()
  await page.getByLabel('引擎', { exact: true }).selectOption('custom-cli')
  await page.fill('.ai-compose textarea', 'hello world')
  await page.click('.ai-send')
  await page.getByText('同意执行').click()
  await page.getByText(/choice=y/).waitFor()
  await page.fill('.ai-compose textarea', 'decline')
  await page.click('.ai-send')
  await page.getByText('拒绝', { exact: true }).click()
  await page.getByText(/choice=n/).waitFor()
  await page.fill('.ai-compose textarea', 'cancel')
  await page.click('.ai-send')
  await page.locator('.ai-approval [title="停止任务"]').click()
  await page.getByText('任务已停止').waitFor()
  await page.getByLabel('引擎', { exact: true }).selectOption('codex')
  await page.getByLabel('工作目录').selectOption('root')
  await page.fill('.ai-compose textarea', 'test')
  await page.click('.ai-send')
  await page.getByText('codex mock exec http://127.0.0.1:10809').waitFor()
  assert.deepEqual(errors, [])
  console.log(
    'PASS: AI Studio auth, settings, SSE, tools, approval, Finder, CLI, Codex and mobile UI',
  )
} finally {
  await browser?.close()
  if (server.exitCode === null) {
    server.kill()
    await once(server, 'exit')
  }
  mock.close()
  rmSync(root, { recursive: true, force: true })
}

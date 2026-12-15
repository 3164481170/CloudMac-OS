import { chromium } from 'playwright-core'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { setTimeout as delay } from 'node:timers/promises'
import assert from 'node:assert/strict'

const root = mkdtempSync(tmpdir() + '/cloudmac-shell-')
const password = crypto.randomUUID()
const origin = 'http://127.0.0.1:39174'
const server = spawn(process.execPath, ['../server/dist/index.js'], {
  stdio: 'inherit',
  env: {
    ...process.env,
    HOST: '127.0.0.1',
    PORT: '39174',
    COOKIE_SECURE: 'false',
    JWT_SECRET: crypto.randomUUID(),
    ADMIN_USERNAME: 'admin',
    ADMIN_PASSWORD: password,
    DATA_DIR: root + '/data',
    WORKSPACE_DIR: root + '/work',
  },
})
let browser
try {
  for (let i = 0; i < 100; i++) {
    if (server.exitCode !== null) throw Error('Server failed to start')
    try {
      await fetch(origin + '/api/auth/me')
      break
    } catch {
      await delay(100)
    }
  }
  browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium',
  })
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, hasTouch: true })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.setDefaultTimeout(5000)
  const click = (selector) => page.click(selector)
  const shot = async (name) => {
    if (process.env.SCREENSHOT_DIR)
      await page.screenshot({ path: process.env.SCREENSHOT_DIR + '/' + name + '.png' })
  }
  const resize = async (width, height = 840) => {
    await page.setViewportSize({ width, height })
    await delay(370)
  }
  const focused = page.locator('.panel.focused')
  const box = async () => {
    await delay(340)
    return focused.boundingBox()
  }
  const drag = async (x, y, dx, dy) => {
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x + dx, y + dy, { steps: 8 })
    await page.mouse.up()
  }
  await page.goto(origin)
  await page.waitForSelector('.login')
  await shot('Lock')
  for (const [width, height] of [
    [320, 568],
    [667, 375],
    [390, 844],
  ]) {
    await resize(width, height)
    const submit = await page.locator('.submit').boundingBox()
    assert.ok(submit.y + submit.height <= height && submit.x + submit.width <= width)
  }
  await shot('LockPhone')
  await resize(1440, 900)
  const manifest = await (await page.request.get(origin + '/manifest.json')).json()
  assert.equal(manifest.display, 'standalone')
  for (const icon of manifest.icons)
    assert.equal((await page.request.get(origin + icon.src)).status(), 200)
  await page.fill('[name=username]', 'admin')
  await page.fill('[name=password]', 'incorrect')
  await page.press('[name=password]', 'Enter')
  await page.getByText('账号或密码错误').waitFor()
  await page.fill('[name=password]', password)
  await click('.submit')
  await page.waitForSelector('.desktop .dock')
  await shot('Desktop')
  for (const title of ['访达', '备忘录', '终端', 'DeepSeek', '系统设置']) {
    await click('nav [title="' + title + '"]')
    assert.equal(await focused.getAttribute('aria-label'), title)
    await focused.locator('main').waitFor()
    assert.equal(await page.locator('.dock i').count(), 1)
    await focused.locator('[title=关闭]').click()
  }
  await click('nav [title=访达]')
  const first = await box()
  await drag(first.x + 150, first.y + 20, -130, -60)
  const moved = await box()
  assert.ok(moved.x < first.x && moved.y < first.y)
  await drag(moved.x + moved.width - 2, moved.y + moved.height - 2, 42, 42)
  const resized = await box()
  assert.ok(resized.width > first.width && resized.height > first.height)
  await click('nav [title=系统设置]')
  await box()
  await shot('Windows')
  await page.mouse.click(resized.x + 30, resized.y + 100)
  assert.equal(await focused.getAttribute('aria-label'), '访达')
  await focused.locator('[title=最小化]').click()
  assert.equal(await page.locator('.dock i').count(), 2)
  await click('nav [title=访达]')
  await focused.locator('[title=最大化或还原]').click()
  assert.equal((await box()).width, 1440)
  await focused.locator('[title=最大化或还原]').click()
  assert.deepEqual(await box(), resized)
  await focused.locator('[title=新窗口]').click()
  assert.equal(await page.locator('.panel').count(), 3)
  await focused.locator('[title=关闭]').click()
  await resize(1024)
  await page.waitForSelector('.desktop .lights')
  for (const width of [1023, 768]) {
    await resize(width)
    assert.equal((await box()).width, width)
    await page.waitForSelector('.tablet .dock')
  }
  await shot('Tablet')
  for (const width of [767, 390]) {
    await resize(width)
    assert.deepEqual(await box(), { x: 0, y: 0, width, height: 840 })
    assert.equal(await page.locator('.bar').count(), 0)
  }
  await page.tap('[aria-label=主屏幕]:visible')
  assert.equal(await page.locator('.phone .dock button').count(), 5)
  await shot('Home')
  await page.getByRole('button', { name: '备忘录', exact: true }).first().tap()
  await box()
  await shot('Phone')
  await page.tap('[aria-label=切换任务]:visible')
  await page.locator('.tasks').getByText(/访达/).tap()
  await box()
  await resize(1440, 900)
  assert.deepEqual(await box(), resized)
  await click('[title=切换深色模式]')
  await page.waitForSelector('.os.dark')
  await click('[title=切换壁纸]')
  await page.locator('.wallpapers').getByText('静谧湖畔').click()
  await page.waitForSelector('.os[style*="1.jpg"]')
  await page.reload()
  await page.waitForSelector('.os.dark[style*="1.jpg"]')
  await click('nav [title=备忘录]')

  await page.waitForSelector('.notes')
  const edits = []
  page.on('request', (r) => {
    if (r.method() === 'PUT' && r.url().includes('/api/notes/')) edits.push(r.url())
  })
  await click('[title=新建备忘录]')
  await page.fill('[placeholder=标题]', '项目计划')
  await page.fill('.notes textarea', '# 下一步\n\n- 测试窗口\n- 检查同步')
  await page.getByText('保存中...', { exact: true }).waitFor()
  await delay(350)
  assert.equal(edits.length, 0)
  await page.getByText('已保存', { exact: true }).waitFor()
  assert.equal(edits.length, 1)
  await click('[title=分栏]')
  await page.locator('.markdown h1').waitFor()
  await shot('Notes')
  await resize(390)
  await click('[title=返回列表]')
  await page.getByText('项目计划').click()
  await click('[title=预览]')
  await page.locator('.markdown h1').waitFor()
  await shot('NotesPhone')
  await resize(1440, 900)
  await focused.locator('[title=关闭]').click()
  await click('nav [title=访达]')
  page.once('dialog', (d) => d.accept('项目资料'))
  await click('[title=新建文件夹]')
  await page.locator('.file-row').getByText('项目资料').waitFor()
  await page.locator('.file-row').getByText('项目资料').click()
  await page.getByText('文件夹为空').waitFor()
  const transfer = await page.evaluateHandle(() => {
    const dt = new DataTransfer()
    dt.items.add(new File(['drop test'], 'notes.txt', { type: 'text/plain' }))
    return dt
  })
  await page.dispatchEvent('.finder', 'drop', { dataTransfer: transfer })
  await page.getByText('notes.txt').waitFor()
  await page.locator('.finder .tools').getByText('云盘').click()
  await click('[aria-label="项目资料 更多操作"]')
  const downloading = page.waitForEvent('download')
  await page.getByRole('menuitem', { name: '下载 ZIP' }).click()
  const zip = await downloading
  assert.equal(zip.suggestedFilename(), '项目资料.zip')
  assert.equal(await zip.failure(), null)
  const data = (name, content) => ({ name, mimeType: 'text/plain', buffer: Buffer.from(content) })
  await page.setInputFiles('.finder input[type=file]', [
    data('开发日志.md', '# 阶段四'),
    data('setup.sh', 'echo ok'),
    data(
      'mark.svg',
      '<svg xmlns="http://www.w3.org/2000/svg" width="60" height="60"><circle cx="30" cy="30" r="25" fill="blue"/></svg>',
    ),
  ])
  await page.getByText('mark.svg').waitFor()
  await page.getByText('开发日志.md').click()
  await page.getByText('阶段四').waitFor()
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  await click('[title=复制文本]')
  await page.getByText('已复制').waitFor()
  await click('[title=关闭预览]')
  await page.getByText('mark.svg').click()
  await page.waitForFunction(
    () => document.querySelector('.finder .markdown img')?.naturalWidth === 60,
  )
  await click('[title=关闭预览]')
  await click('[title=网格视图]')
  await shot('Finder')
  await page.getByText('setup.sh').click({ button: 'right' })
  page.once('dialog', (d) => d.accept('install.sh'))
  await page.getByText('重命名').click()
  await page.getByText('install.sh').waitFor()
  await resize(390)
  assert.equal(await page.locator('.finder aside').isVisible(), false)
  await page.tap('[aria-label="install.sh 更多操作"]')
  await shot('FileMenu')
  page.once('dialog', (d) => d.accept())
  await page.getByRole('menuitem', { name: '删除' }).click()
  await page.getByText('install.sh').waitFor({ state: 'detached' })
  await resize(1440, 900)
  await focused.locator('[title=关闭]').click()
  await click('nav [title=系统设置]')
  const settings = page.locator('.settings')
  await settings.getByText('极光海岸').click()
  await page.waitForSelector('.os[style*="3.svg"]')
  await settings.locator('input').fill(origin + '/4.svg')
  await settings.getByText('应用', { exact: true }).click()
  await page.waitForSelector('.os[style*="4.svg"]')
  await settings.getByText(root + '/work').waitFor()
  await shot('Settings')
  await focused.locator('[title=关闭]').click()
  const frames = []
  page.on('websocket', (ws) => {
    if (ws.url().endsWith('/ws/terminal'))
      ws.on('framesent', (frame) => frames.push(JSON.parse(frame.payload)))
  })
  await click('nav [title=终端]')
  await page.waitForSelector('.xterm')
  await delay(550)
  const cols = () => frames.findLast((f) => f.type === 'resize').cols
  const original = cols()
  await focused.locator('[title=最大化或还原]').click()
  await delay(380)
  assert.ok(cols() > original)
  await focused.locator('[title=最大化或还原]').click()
  await delay(380)
  assert.equal(cols(), original)
  await resize(390)
  assert.deepEqual(await page.locator('.terminal button').allTextContents(), [
    'Esc',
    'Tab',
    'Ctrl',
    'Enter',
    '↑',
    '↓',
    '←',
    '→',
    '/',
    '-',
    '~',
  ])
  await page.getByText('Ctrl', { exact: true }).tap()
  await page.keyboard.press('c')
  await delay(150)
  assert.ok(frames.some((f) => f.type === 'input' && f.data === '\x03'))
  await page.keyboard.type('exit 4')
  await page.getByText('Enter', { exact: true }).tap()
  await page.getByText('重新连接').waitFor()
  await page.getByText('重新连接').tap()
  await delay(500)
  await page.waitForSelector('.xterm')
  await shot('Terminal')
  await resize(1440, 900)
  await focused.locator('[title=关闭]').click()
  await click('nav [title=系统设置]')
  await page.locator('.settings').getByText('退出登录').click()
  await page.waitForSelector('.login')
  await page.fill('[name=username]', 'admin')
  await page.fill('[name=password]', password)
  await click('.submit')
  await click('nav [title=访达]')
  await page.context().clearCookies()
  await click('[title=切换浅色模式]')
  await page.waitForSelector('.login')
  assert.equal(await page.locator('.panel').count(), 0)
  assert.deepEqual(errors, [])
  console.log(
    'PASS: login, PWA, windows, responsive shell, Finder, Notes, Terminal, Settings, logout and 401',
  )
} finally {
  await browser?.close()
  if (server.exitCode === null && server.signalCode === null) {
    server.kill()
    await once(server, 'exit')
  }
  rmSync(root, { recursive: true, force: true })
}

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
  for (const title of ['访达', '备忘录', '终端', '系统设置']) {
    await click('nav [title="' + title + '"]')
    await focused.getByRole('heading', { name: title }).waitFor()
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
  assert.equal(await page.locator('.phone .dock button').count(), 4)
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
  await page.getByText('静谧湖畔').click()
  await page.waitForSelector('.os[style*="1.jpg"]')
  await page.reload()
  await page.waitForSelector('.os.dark[style*="1.jpg"]')
  await click('nav [title=备忘录]')
  await focused.getByText('打开备忘录').click()
  await page.waitForSelector('.notes')
  await click('[title=退出登录]')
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
  console.log('PASS: login, PWA, windows, responsive shell, settings, logout and 401')
} finally {
  await browser?.close()
  if (server.exitCode === null && server.signalCode === null) {
    server.kill()
    await once(server, 'exit')
  }
  rmSync(root, { recursive: true, force: true })
}

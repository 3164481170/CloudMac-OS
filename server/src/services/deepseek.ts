import { spawn, type ChildProcess } from 'node:child_process'
import { mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { join, isAbsolute } from 'node:path'
import { createConnection } from 'node:net'
import { setTimeout as delay } from 'node:timers/promises'
import { z } from 'zod'
import type { DeepSeekConfig } from '@cloudmac/shared'
import { data, workspace } from '../db/index.js'

const dir = join(data, '.deepseek-shell')
const file = join(dir, 'config.json')
const mask = '••••••••'
const text = z
  .string()
  .max(16384)
  .refine((v) => !v.includes('\0'))
const schema = z.object({
  mode: z.enum(['web', 'tui']),
  port: z.number().int().min(1).max(65535).nullable().default(null),
  startCommand: text.transform((s) => s.trim()).default(''),
  cwd: z.string().max(4096).refine(isAbsolute).default(workspace),
  envVars: z.record(z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/), text).default({}),
})
function load(): DeepSeekConfig {
  try {
    return schema.parse(JSON.parse(readFileSync(file, 'utf8')))
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return schema.parse({ mode: 'web' })
    throw new Error('DeepSeek 配置读取失败')
  }
}
export function publicConfig(config: DeepSeekConfig) {
  return {
    ...config,
    envVars: Object.fromEntries(Object.keys(config.envVars).map((k) => [k, mask])),
  }
}
export class HarnessError extends Error {}
function listening(port: number) {
  return new Promise<boolean>((resolve) => {
    const socket = createConnection({ host: '127.0.0.1', port })
    const finish = (ready: boolean) => {
      socket.destroy()
      resolve(ready)
    }
    socket.setTimeout(450, () => finish(false))
    socket.once('connect', () => finish(true))
    socket.once('error', () => finish(false))
  })
}
function terminate(child: ChildProcess, signal: NodeJS.Signals) {
  if (child.pid)
    try {
      process.kill(-child.pid, signal)
    } catch {}
}
export class DeepSeekService {
  config = load()
  private child?: ChildProcess
  private pending?: Promise<void>
  private stopping = Promise.resolve()
  private lifetime = new AbortController()
  get signal() {
    return this.lifetime.signal
  }
  save(body: unknown, cloudPort: number) {
    const next = schema.parse(body)
    if (next.mode === 'web' && (!next.port || next.port === cloudPort))
      throw new HarnessError('请填写与 CloudMac 不同的本地端口')
    if (next.mode === 'tui' && !next.startCommand) throw new HarnessError('请填写 TUI 启动命令')
    if (!statSync(next.cwd, { throwIfNoEntry: false })?.isDirectory())
      throw new HarnessError('工作目录不存在')
    for (const [key, value] of Object.entries(next.envVars)) {
      if (value === mask) next.envVars[key] = this.config.envVars[key] ?? ''
      if (!next.envVars[key]) delete next.envVars[key]
    }
    mkdirSync(dir, { mode: 0o700, recursive: true })
    const tmp = file + '.' + crypto.randomUUID()
    writeFileSync(tmp, JSON.stringify(next), { mode: 0o600, flag: 'wx' })
    renameSync(tmp, file)
    void this.stop()
    this.config = next
    this.lifetime = new AbortController()
    return publicConfig(next)
  }
  stop() {
    this.lifetime.abort()
    this.pending = undefined
    const child = this.child
    this.child = undefined
    if (child) {
      this.stopping = new Promise<void>((resolve) => {
        terminate(child, 'SIGTERM')
        const timer = setTimeout(() => {
          terminate(child, 'SIGKILL')
          resolve()
        }, 1500)
        child.once('exit', () => {
          clearTimeout(timer)
          resolve()
        })
      })
    }
    return this.stopping
  }
  ensure() {
    if (!this.pending) {
      const run = this.start(this.config, this.signal).finally(() => {
        if (this.pending === run) this.pending = undefined
      })
      this.pending = run
    }
    return this.pending
  }
  private async start(config: DeepSeekConfig, signal: AbortSignal) {
    const { port, startCommand, envVars, cwd } = config
    if (config.mode !== 'web' || !port || port === Number(process.env.PORT || 3000))
      throw new HarnessError('请先配置 Web 端口')
    await this.stopping
    if (await listening(port)) return
    signal.throwIfAborted()
    if (!startCommand)
      throw new HarnessError('端口尚未监听。请先启动原版服务，或在配置中填写启动命令。')
    const child = spawn(process.env.SHELL || '/bin/sh', ['-c', startCommand], {
      cwd,
      detached: true,
      stdio: 'ignore',
      env: {
        HOME: process.env.HOME,
        PATH: process.env.PATH,
        LANG: 'C.UTF-8',
        PORT: String(port),
        HOST: '127.0.0.1',
        ...envVars,
      },
    })
    this.child = child
    let failed = false
    const exited = () => {
      failed = true
      if (this.child === child) this.child = undefined
    }
    child.once('error', exited)
    child.once('exit', exited)
    const deadline = Date.now() + 20000
    while (Date.now() < deadline) {
      await delay(150, undefined, { signal })
      if (await listening(port)) return
      if (failed) throw new HarnessError('启动命令已退出，请检查命令、依赖和工作目录。')
    }
    if (this.child === child) {
      const stopping = this.stop()
      this.lifetime = new AbortController()
      await stopping
    }
    throw new HarnessError('等待服务启动超时，请检查端口和启动命令。')
  }
}

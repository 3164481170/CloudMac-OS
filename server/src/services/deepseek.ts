import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { join, isAbsolute } from 'node:path'
import { createConnection } from 'node:net'
import { setTimeout as delay } from 'node:timers/promises'
import { z } from 'zod'
import type { DeepSeekConfig } from '@cloudmac/shared'
import { createInterface } from 'node:readline'
import { stripVTControlCharacters } from 'node:util'
import { runtime, runtimePath, RuntimeInstaller } from './deepseek-runtime.js'
import { ensurePurge } from './deepseek-purge.js'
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
  managed: z.boolean().default(false),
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
  if (!child.pid) return
  if (process.platform === 'win32') {
    // Windows 没有进程组信号，taskkill /T 结束整棵进程树
    spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true })
    return
  }
  try {
    process.kill(-child.pid, signal)
  } catch {}
}
export class DeepSeekService {
  config = load()
  readonly installer = new RuntimeInstaller()
  private entry?: string
  // The original DSH launch link is only used for the initial local request.
  // It must never be returned in config, diagnostics, or the browser's URL.
  entryPath() {
    return this.child && this.config.managed ? this.entry : undefined
  }
  private child?: ChildProcess
  private booted = false
  private autoRestarts = 0
  private pending?: Promise<void>
  private stopping = Promise.resolve()
  private lifetime = new AbortController()
  get signal() {
    return this.lifetime.signal
  }
  save(body: unknown, cloudPort: number) {
    const next = schema.parse(body)
    if (next.mode === 'tui') next.managed = false
    if (next.managed) next.startCommand = ''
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
    this.entry = undefined
    this.booted = false
    this.autoRestarts = 0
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
    const managed = config.managed
    if (await listening(port)) {
      if (managed && !this.entryPath())
        throw new HarnessError('所选端口已被其他服务占用，请更换端口或选择已有服务。')
      return
    }
    signal.throwIfAborted()
    if (managed && this.installer.status().phase !== 'ready')
      throw new HarnessError('请先安装官方 DeepSeek Harness。')
    if (!managed && !startCommand)
      throw new HarnessError('端口尚未监听。请先启动原版服务，或在配置中填写启动命令。')
    const overlay = join(dir, 'cloudmac-workspace.yml')
    if (managed) {
      mkdirSync(runtime.home, { recursive: true, mode: 0o700 })
      // 每次托管启动前把内置 dsh-purge 装进隔离 DSH 并应用清洗；失败不阻断启动。
      try {
        await ensurePurge()
      } catch (err) {
        console.error('[cloudmac] 内置 dsh-purge 集成失败:', err)
      }
      signal.throwIfAborted()
      // Headless containers lack xdg-user-dir. Use DSH's deployment override for
      // first-use workspace creation without modifying the user's profile.
      writeFileSync(
        overlay,
        JSON.stringify([{ id: 'workspace-controller', config: { documentsDirectory: cwd } }]),
        { mode: 0o600 },
      )
    }
    const executable = managed ? runtime.node : process.env.SHELL || '/bin/sh'
    const args = managed
      ? [
          runtime.dsh,
          'web',
          '--patch',
          overlay,
          '--port',
          String(port),
          '--host',
          '127.0.0.1',
          '--no-open',
        ]
      : ['-c', startCommand]
    const child = spawn(executable, args, {
      cwd,
      detached: true,
      windowsHide: true,
      stdio: managed ? ['ignore', 'pipe', 'pipe'] : 'ignore',
      env: {
        HOME: process.env.HOME || process.env.USERPROFILE,
        PATH: process.env.PATH,
        LANG: 'C.UTF-8',
        PORT: String(port),
        HOST: '127.0.0.1',
        ...envVars,
        ...(managed
          ? {
              PATH: runtimePath(runtime.node),
              DSH_HOME: runtime.home,
              NO_COLOR: '1',
              DSH_SURFACE: 'web',
              DSH_PURGE_ONLY_AI_BASE: runtime.aiBase,
              CLOUDMAC_MANAGED: '1',
            }
          : {}),
      },
    })
    this.child = child
    if (managed) {
      const origin = 'http://127.0.0.1:' + port
      for (const stream of [child.stdout!, child.stderr!]) {
        const lines = createInterface({ input: stream })
        lines.on('line', (line) => {
          if (this.child !== child || this.entry) return
          const value = stripVTControlCharacters(line).trim()
          const match = /^dsh web:\s+(https?:\/\/\S+)$/i.exec(value)
          if (!match || !URL.canParse(match[1])) return
          const url = new URL(match[1])
          if (url.origin === origin && url.pathname === '/' && url.search)
            this.entry = url.pathname + url.search
        })
      }
    }
    let failed = false
    const exited = () => {
      failed = true
      if (this.child === child) {
        this.child = undefined
        this.entry = undefined
        // 托管子进程退出（如 dsh-purge 应用后主动退出）由服务端自动拉起并抓新入口
        if (managed && this.booted && this.config === config && !signal.aborted && this.autoRestarts < 5) {
          this.autoRestarts += 1
          setTimeout(() => {
            if (this.config !== config || signal.aborted || this.child) return
            void this.ensure().catch(() => {})
          }, 600)
        }
      }
    }
    child.once('error', exited)
    child.once('exit', exited)
    const deadline = Date.now() + 20000
    while (Date.now() < deadline) {
      await delay(150, undefined, { signal })
      if (failed) {
        if (child.exitCode === 127)
          throw new HarnessError('找不到启动命令。请在配置中选择「内置官方版」，无需手动安装 dsh。')
        throw new HarnessError(
          '启动命令已退出（' +
            (child.exitCode ?? child.signalCode ?? '启动失败') +
            '），请检查命令、依赖和工作目录。',
        )
      }
      if ((!managed || this.entry) && (await listening(port))) {
        if (managed) {
          this.booted = true
          this.autoRestarts = 0
        }
        return
      }
    }
    if (this.child === child) {
      const stopping = this.stop()
      this.lifetime = new AbortController()
      await stopping
    }
    throw new HarnessError('等待服务启动超时，请检查端口和启动命令。')
  }
}

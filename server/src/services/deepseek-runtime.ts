import { spawn, spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, rename, rm } from 'node:fs/promises'
import { join, dirname, delimiter } from 'node:path'
import type { DeepSeekRuntime } from '@cloudmac/shared'
import { data } from '../db/index.js'

const nodeVersion = '24.22.3'
const dshVersion = '0.3.0-rc.2'
const windows = process.platform === 'win32'
// npm 上的平台包名是 node-linux-* 与 node-win-*（win32 不带 32）
const platform = 'node-' + (windows ? 'win' : process.platform) + '-' + process.arch
const root = join(data, '.deepseek-shell')
const destination = join(root, platform + '-' + nodeVersion + '-dsh-' + dshVersion)
function binaries(dir: string) {
  return {
    node: join(dir, 'node_modules', platform, 'bin', windows ? 'node.exe' : 'node'),
    dsh: join(dir, 'app/node_modules/@deepseek-ai/dsh/lib/bin.js'),
  }
}
export const runtime = {
  ...binaries(destination),
  home: join(root, 'profile'),
  aiBase: join(destination, 'app', 'node_modules', '@deepseek-ai'),
}
const basePath = process.env.PATH || '/usr/local/bin:/usr/bin:/bin'
export function runtimePath(node: string) {
  return dirname(node) + delimiter + basePath
}
function killTree(child: ReturnType<typeof spawn>, signal: NodeJS.Signals) {
  if (!child.pid) return
  if (windows) {
    // Windows 没有进程组信号，taskkill /T 结束整棵进程树
    spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true })
    return
  }
  try {
    process.kill(-child.pid, signal)
  } catch {}
}

function installError(log: string) {
  if (log.includes('ENOSPC')) return '磁盘空间不足，请清理空间后重试。'
  if (/EACCES|EPERM/.test(log)) return '无法写入安装目录，请检查服务账号权限。'
  if (/ETIMEDOUT|EAI_AGAIN|ECONN|ENOTFOUND|CERT_/.test(log))
    return '无法访问 npm，请检查服务器网络和 npm 源。'
  return '安装失败，请确认 npm 源可下载官方版本，或切换到自定义服务。'
}
// Use fixed package names and a private prefix. Never expose CloudMac or model keys to npm.
async function run(bin: string, args: string[], cwd: string, path: string, signal: AbortSignal) {
  signal.throwIfAborted()
  const env: NodeJS.ProcessEnv = {
    PATH: path,
    HOME: process.env.HOME || process.env.USERPROFILE,
    LANG: 'C.UTF-8',
  }
  // Windows 下 npm / node 还依赖这些系统变量（cmd、用户目录、临时目录）
  if (windows)
    for (const key of ['SYSTEMROOT', 'COMSPEC', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'TEMP', 'TMP'])
      if (process.env[key]) env[key] = process.env[key]
  for (const key of [
    'NODE_EXTRA_CA_CERTS',
    'NPM_CONFIG_REGISTRY',
    'npm_config_registry',
    'HTTPS_PROXY',
    'HTTP_PROXY',
    'NO_PROXY',
  ]) {
    if (process.env[key]) env[key] = process.env[key]
  }
  // Windows 上 npm 是 npm.cmd：Node 不能直接 spawn，优先用当前 Node 执行 npm-cli.js
  let command = bin
  let commandArgs = args
  let shell = false
  if (bin === 'npm' && windows) {
    const npmCli = join(dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js')
    if (existsSync(npmCli)) {
      command = process.execPath
      commandArgs = [npmCli, ...args]
    } else {
      command = 'npm.cmd'
      shell = true
    }
  }
  await new Promise<void>((resolve, reject) => {
    const child = spawn(command, commandArgs, {
      cwd,
      env,
      detached: true,
      shell,
      windowsHide: true,
      stdio: ['ignore', 'ignore', 'pipe'],
    })
    let tail = ''
    child.stderr.setEncoding('utf8').on('data', (chunk) => {
      tail = (tail + chunk).slice(-4096)
    })
    const abort = () => killTree(child, 'SIGKILL')
    signal.addEventListener('abort', abort, { once: true })
    child.once('error', (err: NodeJS.ErrnoException) =>
      reject(
        new Error(
          err.code === 'ENOENT' && bin === 'npm'
            ? '找不到 npm，请在 CloudMac 服务环境中安装 npm。'
            : '无法启动安装程序。',
        ),
      ),
    )
    child.once('close', (code) => {
      signal.removeEventListener('abort', abort)
      if (code === 0) resolve()
      else reject(new Error(installError(tail)))
    })
  })
}
export class RuntimeInstaller {
  private pending?: Promise<void>
  private controller = new AbortController()
  private phase: DeepSeekRuntime['phase'] = 'missing'
  private error = ''
  status(): DeepSeekRuntime {
    const installed = existsSync(runtime.node) && existsSync(runtime.dsh)
    return {
      phase: installed ? 'ready' : this.phase,
      error: this.error,
      version: dshVersion,
      nodeVersion,
    }
  }
  begin() {
    if (!this.pending && this.status().phase !== 'ready') {
      this.error = ''
      this.phase = 'node'
      const signal = AbortSignal.any([this.controller.signal, AbortSignal.timeout(1800000)])
      this.pending = this.install(signal)
        .catch((e) => {
          this.phase = 'failed'
          this.error = signal.aborted
            ? '安装超时或已取消，请重试。'
            : e.code
              ? installError(e.code)
              : e.message
        })
        .finally(() => {
          this.pending = undefined
        })
    }
    return this.status()
  }
  async shutdown() {
    this.controller.abort()
    await this.pending
  }
  private async install(signal: AbortSignal) {
    if (!['linux', 'win32'].includes(process.platform) || !['x64', 'arm64'].includes(process.arch))
      throw new Error('内置版支持 Linux 与 Windows 的 x64 和 arm64。')
    await mkdir(root, { recursive: true, mode: 0o700 })
    const dir = await mkdtemp(join(root, '.install-'))
    const app = join(dir, 'app')
    const { node, dsh } = binaries(dir)
    const flags = [
      'install',
      '--no-save',
      '--no-fund',
      '--no-audit',
      '--package-lock=false',
      '--prefer-offline',
      '--fetch-retries=2',
    ]
    try {
      await run(
        'npm',
        [...flags, '--prefix', dir, '--ignore-scripts', platform + '@' + nodeVersion],
        dir,
        basePath,
        signal,
      )
      this.phase = 'harness'
      await mkdir(app)
      await run(
        'npm',
        [...flags, '--prefix', app, '@deepseek-ai/dsh@' + dshVersion],
        app,
        runtimePath(node),
        signal,
      )
      this.phase = 'checking'
      await run(node, [dsh, '--help'], app, runtimePath(node), signal)
      signal.throwIfAborted()
      if (existsSync(destination)) await rm(destination, { recursive: true, force: true })
      await rename(dir, destination)
      this.phase = 'missing' // Readiness is determined by the installed files.
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  }
}

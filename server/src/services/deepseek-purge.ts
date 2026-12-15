import { execFile } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { project } from '../db/index.js'
import { runtime } from './deepseek-runtime.js'

const run = promisify(execFile)
const source = resolve(project, 'server/resources/dsh-purge')
const applyScript = resolve(project, 'server/resources/purge-apply.mjs')
const PURGE_VERSION = '1.1.71'

function manifestPath(profile: string) {
  return join(profile, 'package.json')
}

// 把内置的 dsh-purge 装进托管 DSH 的隔离目录：插件文件 + web profile bundle + 对隔离 @deepseek-ai 的清洗。
// 幂等；每次托管启动前调用，版本升级或首次安装都会自动补齐。
export async function ensurePurge() {
  if (!existsSync(source)) throw new Error('缺少内置 dsh-purge 资源')
  const home = runtime.home
  const aiBase = runtime.aiBase
  if (!existsSync(runtime.node) || !existsSync(runtime.dsh)) throw new Error('运行时尚未安装')
  mkdirSync(join(home, 'plugins'), { recursive: true })
  cpSync(source, join(home, 'plugins', 'dsh-purge'), { recursive: true, force: true })

  const profile = join(home, 'profiles', 'web')
  mkdirSync(join(profile, 'node_modules'), { recursive: true })
  cpSync(source, join(profile, 'node_modules', 'dsh-purge'), { recursive: true, force: true })

  let manifest: any = {
    name: 'dsh-profile-web',
    private: true,
    dependencies: {},
    dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app'] } },
  }
  const file = manifestPath(profile)
  if (existsSync(file)) {
    try {
      manifest = JSON.parse(readFileSync(file, 'utf8'))
    } catch {
      /* 损坏的清单用默认值重建 */
    }
  }
  manifest.dependencies = { ...(manifest.dependencies ?? {}) }
  manifest.dependencies['dsh-purge'] = 'file:../../plugins/dsh-purge'
  manifest.dsh = { ...(manifest.dsh ?? {}) }
  manifest.dsh.profile = { ...(manifest.dsh.profile ?? {}) }
  const bundles: string[] = Array.isArray(manifest.dsh.profile.bundles)
    ? [...manifest.dsh.profile.bundles]
    : ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app']
  if (!bundles.includes('dsh-purge')) bundles.push('dsh-purge')
  manifest.dsh.profile.bundles = bundles
  writeFileSync(file, JSON.stringify(manifest, null, 2) + '\n')

  const { stdout } = await run(runtime.node, [applyScript, home, aiBase], {
    env: {
      ...process.env,
      DSH_HOME: home,
      DSH_BASE: aiBase,
      DSH_SURFACE: 'web',
      DSH_PURGE_ONLY_AI_BASE: aiBase,
    },
    timeout: 120_000,
    windowsHide: true,
  })
  const line = stdout.trim().split('\n').pop() ?? '{}'
  return JSON.parse(line) as { applied: number; already: number; failed: number }
}

export const purgeVersion = PURGE_VERSION
export const purgeSource = source

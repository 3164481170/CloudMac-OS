import { mkdirSync, readFileSync, writeFileSync, renameSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { z } from 'zod'
import { data, workspace } from '../../db/index.js'
import type { AISettings, AIConfig } from '@cloudmac/shared'

const directory = join(data, '.ai-studio')
const file = join(directory, 'config.json')
export const environmentRoot = dirname(workspace) === '/' ? workspace : dirname(workspace)
export const model = z.enum(['deepseek-chat', 'deepseek-reasoner'])
const url = z
  .string()
  .trim()
  .max(2048)
  .url()
  .refine((value) => {
    if (!URL.canParse(value)) return false
    const u = new URL(value)
    return (
      !u.username && !u.password && !u.hash && !u.search && ['http:', 'https:'].includes(u.protocol)
    )
  })
const schema = z.object({
  deepseekApiKey: z
    .string()
    .trim()
    .max(1024)
    .regex(/^[!-~]*$/),
  deepseekBaseUrl: url
    .refine((value) => {
      if (!URL.canParse(value)) return false
      const u = new URL(value)
      return u.protocol === 'https:' || ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname)
    })
    .transform((s) => s.replace(/\/+$/, '')),
  model,
  customCliCommand: z.string().trim().max(4096),
  codexProxyUrl: z.union([z.literal(''), url]),
  requireCommandApproval: z.boolean(),
})
const defaults: AISettings = {
  deepseekApiKey: '',
  deepseekBaseUrl: 'https://api.deepseek.com',
  model: 'deepseek-chat',
  customCliCommand: '',
  codexProxyUrl: '',
  requireCommandApproval: true,
}
export function settings(patch: unknown = {}): AISettings {
  let current = defaults
  try {
    current = schema.parse(JSON.parse(readFileSync(file, 'utf8')))
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw Error('无法读取 AI 工作台配置')
  }
  const updates = schema.partial().parse(patch)
  if (updates.deepseekApiKey === mask(current.deepseekApiKey) && current.deepseekApiKey)
    delete updates.deepseekApiKey
  if (
    updates.deepseekBaseUrl &&
    new URL(updates.deepseekBaseUrl).origin !== new URL(current.deepseekBaseUrl).origin &&
    updates.deepseekApiKey === undefined
  ) {
    updates.deepseekApiKey = ''
  }
  return { ...current, ...updates }
}
function mask(key: string) {
  return key ? '****' + (key.length > 8 ? key.slice(-4) : '') : ''
}
export function publicConfig(s: AISettings): AIConfig {
  return { ...s, deepseekApiKey: mask(s.deepseekApiKey), workspace, environmentRoot }
}
export function save(input: unknown) {
  const s = settings(input)
  mkdirSync(directory, { recursive: true, mode: 0o700 })
  const tmp = file + '.' + crypto.randomUUID()
  writeFileSync(tmp, JSON.stringify(s), { mode: 0o600, flag: 'wx' })
  renameSync(tmp, file)
  return publicConfig(s)
}

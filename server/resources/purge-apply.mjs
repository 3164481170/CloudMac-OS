// 由 CloudMac 服务端以隔离 runtime 的 node 执行：把 dsh-purge 清洗应用到当前托管 DSH。
// 用法：node purge-apply.mjs <dshHome> <aiBase>
import { pathToFileURL } from 'node:url'
import { join } from 'node:path'

const [home, aiBase] = process.argv.slice(2)
if (!home || !aiBase) {
  console.error('usage: purge-apply.mjs <dshHome> <aiBase>')
  process.exit(2)
}
process.env.DSH_HOME = home
process.env.DSH_BASE = aiBase
process.env.DSH_SURFACE = 'web'
process.env.DSH_PURGE_ONLY_AI_BASE = aiBase

const pluginDir = join(home, 'plugins', 'dsh-purge')
const core = await import(pathToFileURL(join(pluginDir, 'lib', 'core.js')).href)
const reapply = await import(pathToFileURL(join(pluginDir, 'lib', 'reapply.js')).href)

try {
  await core.backupAll(aiBase)
} catch (e) {
  console.error('[cloudmac] dsh-purge backup failed:', e)
}
const report = await core.applyPatches(aiBase, core.ALL_PATCHES, {
  preserveClientBundles: false,
  forApply: true,
})
const summary = core.summarizeApplyReport(report)
if (summary.failed.length === 0) {
  try {
    reapply.markPatchesApplied()
  } catch {}
}
try {
  core.seedPromptInjectAtBoot(home)
} catch {}
console.log(
  JSON.stringify({
    applied: summary.applied,
    already: summary.already,
    failed: summary.failed.length,
    failedItems: summary.failed.map((f) => ({ id: f.patch_id, name: f.name, status: f.status })),
  }),
)

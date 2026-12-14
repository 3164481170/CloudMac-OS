import { lstat, readdir, readFile, mkdir, writeFile, rename } from 'node:fs/promises'
import { dirname, relative, resolve, sep } from 'node:path'
import { z } from 'zod'
import { data, workspace } from '../../db/index.js'
import { execute } from './process.js'
import { TaskError, type Task } from './task.js'

const string = { type: 'string' },
  line = { type: 'integer', minimum: 1 }
function tool(name: string, description: string, properties: object, required: string[] = []) {
  return {
    type: 'function',
    function: {
      name,
      description,
      parameters: { type: 'object', properties, required, additionalProperties: false },
    },
  }
}
export const tools = [
  tool('list_dir', '列出目录，默认当前目录。', { path: string }),
  tool(
    'read_file',
    '读取 UTF-8 文本，可选起止行（从 1 起，含结束行）。',
    { path: string, startLine: line, endLine: line },
    ['path'],
  ),
  tool(
    'write_file',
    '创建或覆盖文件。若给出非空 oldText，则仅将其唯一一次出现替换为 content。',
    { path: string, content: string, oldText: string },
    ['path', 'content'],
  ),
  tool('search_text', '递归搜索文本关键词，最多返回 60 行。', { path: string, keyword: string }, [
    'keyword',
  ]),
  tool('run_command', '在当前目录执行 shell 命令，最多 30 秒。', { command: string }, ['command']),
]
const input = z.object({
  path: z.string().max(4096).default('.'),
  keyword: z.string().min(1).optional(),
  startLine: z.number().int().positive().default(1),
  endLine: z.number().int().positive().optional(),
  command: z.string().trim().min(1).max(8192).optional(),
  content: z.string().max(262144).optional(),
  oldText: z.string().min(1).optional(),
})
function within(root: string, file: string) {
  return root === file || file.startsWith(root + sep)
}
// Some native installations place the workspace inside DATA_DIR.
function privateData(file: string) {
  if (!within(data, file)) return false
  if (!within(data, workspace)) return true
  return /^cloud(?:mac)?\.db(?:-|$)/.test(relative(data, file))
}
const hidden = (name: string) =>
  /^\.env($|\.)/.test(name) ||
  ['.ai-studio', '.ssh', '.codex', '.git', '.npm-global'].includes(name)
async function checked(root: string, path: string, create = false) {
  const file = resolve(root, path)
  if (!within(root, file) || privateData(file)) throw new TaskError('路径不在可访问范围内')
  let current = root
  for (const part of relative(root, file).split(sep).filter(Boolean)) {
    if (hidden(part)) throw new TaskError('已跳过私密目录或配置')
    current = resolve(current, part)
    const s = await lstat(current).catch((e) => {
      if (e.code === 'ENOENT' && create) return
      throw e
    })
    if (s && !s.isDirectory() && (!s.isFile() || s.nlink !== 1))
      throw new TaskError('不支持链接或特殊文件')
  }
  return file
}
async function read(file: string) {
  const s = await lstat(file)
  if (!s.isFile() || s.nlink !== 1 || s.size > 524288)
    throw new TaskError('仅支持 512 KiB 以内的普通文本文件')
  const bytes = await readFile(file)
  if (bytes.includes(0)) throw new TaskError('不支持二进制文件')
  return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
}
async function entries(dir: string) {
  return (await readdir(dir, { withFileTypes: true })).filter(
    (e) => (e.isFile() || e.isDirectory()) && !hidden(e.name) && !privateData(resolve(dir, e.name)),
  )
}
async function scan(root: string, query: string, signal: AbortSignal, filesOnly = false) {
  const dirs = [root],
    found: string[] = []
  let count = 0,
    bytes = 0
  while (dirs.length && count < 1500 && found.length < 60 && bytes < 8000000) {
    signal.throwIfAborted()
    const dir = dirs.shift()!
    const list = await entries(dir).catch(() => [])
    for (const entry of list) {
      if (++count > 1500 || found.length >= 60 || bytes >= 8000000) break
      const file = resolve(dir, entry.name),
        path = relative(root, file)
      if (entry.isDirectory()) {
        if (!['node_modules', 'dist', '.cache'].includes(entry.name)) dirs.push(file)
      } else if (filesOnly) {
        if (path.toLowerCase().includes(query.toLowerCase())) found.push(path)
      } else {
        const text = await read(file).catch(() => '')
        bytes += text.length
        for (const [i, s] of text.split('\n').entries()) {
          if (s.includes(query)) found.push(path + ':' + (i + 1) + ' ' + s.slice(0, 240))
          if (found.length >= 60) break
        }
      }
    }
  }
  return found
}
export async function suggestions(query: string, signal: AbortSignal) {
  return (await scan(workspace, query, signal, true)).slice(0, 10)
}
function diff(before: string, after: string) {
  if (before === after) return '内容未变化'
  const a = before ? before.split('\n') : [],
    b = after ? after.split('\n') : []
  let i = 0,
    j = a.length,
    k = b.length
  while (i < j && i < k && a[i] === b[i]) i++
  while (j > i && k > i && a[j - 1] === b[k - 1]) {
    j--
    k--
  }
  const lines = (arr: string[], end: number, mark: string) =>
    arr.slice(i, Math.min(end, i + 40)).map((s) => mark + s.slice(0, 240))
  return [
    '@@ 第 ' + (i + 1) + ' 行  −' + (j - i) + '  +' + (k - i) + ' @@',
    ...lines(a, j, '- '),
    ...lines(b, k, '+ '),
    ...(Math.max(j, k) - i > 40 ? ['… 已截断'] : []),
  ].join('\n')
}
export async function runTool(task: Task, name: string, args: string) {
  const { cwd, emit, config, signal } = task
  signal.throwIfAborted()
  const p = input.parse(JSON.parse(args))
  emit({ type: 'tool', name, detail: p.command ?? p.path })
  if (name === 'run_command' && p.command) {
    if (
      config.requireCommandApproval &&
      !(await task.approve('执行命令 · ' + cwd + '\n' + p.command))
    )
      throw new TaskError('用户已拒绝执行，请勿重试')
    return execute(task, p.command)
  }
  const file = await checked(cwd, p.path, name === 'write_file')
  if (name === 'list_dir')
    return (await entries(file))
      .slice(0, 300)
      .map((e) => e.name + (e.isDirectory() ? '/' : ''))
      .join('\n')
  if (name === 'search_text' && p.keyword)
    return (await scan(file, p.keyword, signal)).join('\n') || '扫描范围内未找到匹配'
  if (name === 'read_file')
    return (await read(file))
      .split('\n')
      .slice(p.startLine - 1, p.endLine)
      .join('\n')
  if (name === 'write_file' && p.content !== undefined && file !== cwd) {
    const before = await read(file).catch((err) => {
      if (err.code === 'ENOENT') return undefined
      throw err
    })
    if (p.oldText && before?.split(p.oldText).length !== 2)
      throw new TaskError('oldText 必须恰好匹配一次')
    const after = p.oldText ? before!.replace(p.oldText, () => p.content!) : p.content
    if (Buffer.byteLength(after) > 524288) throw new TaskError('写入超过 512 KiB 限制')
    const path = relative(cwd, file),
      preview = diff(before ?? '', after)
    if (
      config.requireCommandApproval &&
      !(await task.approve('写入文件 · ' + path + '\n' + preview))
    )
      throw new TaskError('用户已拒绝写入，请勿重试')
    signal.throwIfAborted()
    await checked(cwd, p.path, true)
    await mkdir(dirname(file), { recursive: true })
    if (before === undefined) await writeFile(file, after, { flag: 'wx', mode: 0o600 })
    else if (before !== after) {
      if ((await read(file)) !== before) throw new TaskError('文件已变化，请重新读取')
      const tmp = file + '.' + crypto.randomUUID()
      await writeFile(tmp, after, { flag: 'wx', mode: (await lstat(file)).mode & 0o777 })
      await rename(tmp, file)
    }
    emit({
      type: 'diff',
      path,
      preview,
      finderPath: within(workspace, file) ? relative(workspace, file) : undefined,
    })
    return '已写入 ' + path + '\n' + preview.split('\n')[0]
  }
  throw new TaskError('工具或参数无效')
}

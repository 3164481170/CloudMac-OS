import type { FastifyInstance } from 'fastify'
import { ZipFile } from 'yazl'
import { Readable } from 'node:stream'
import multipart from '@fastify/multipart'
import {
  constants as C,
  openSync,
  closeSync,
  fstatSync,
  lstatSync,
  readdirSync,
  renameSync,
  mkdirSync,
  rmdirSync,
  unlinkSync,
  createReadStream,
  createWriteStream,
  linkSync,
} from 'node:fs'
import { pipeline } from 'node:stream/promises'
import { z } from 'zod'
import { workspace } from '../db/index.js'
import { resolve, sep } from 'node:path'
import mime from 'mime'
import type { FileItem } from '@cloudmac/shared'
const temporary = '.cloudmac-upload-'
const name = z
  .string()
  .min(1)
  .max(255)
  .regex(/^[^/\\\x00-\x1f]+$/)
  .refine((s) => s !== '.' && s !== '..')
// A single leading slash denotes the virtual root. Never normalize away traversal.
export function sandbox(input: string) {
  const relative = input.replace(/^\//, '').replace(/\/$/, '')
  if (input.startsWith('//') || relative.includes('\\') || /^[a-z]:/i.test(relative)) deny()
  const parts = relative ? relative.split('/') : []
  for (const part of parts) {
    name.parse(part)
    if (part.startsWith(temporary)) deny()
  }
  const target = resolve(workspace, relative)
  if (target !== workspace && !target.startsWith(workspace + sep)) deny()
  return parts
}
const path = z.string().max(4096).transform(sandbox)
// POSIX 用目录描述符钉住路径；Windows 没有 /proc/self/fd，改为逐级 lstat 检查后使用路径。
const posixFd = process.platform !== 'win32'
const flags = C.O_DIRECTORY | C.O_NOFOLLOW
const root = posixFd ? openSync(workspace, flags) : -1
const pinned = (fd: number) => '/proc/self/fd/' + fd
const rooted = posixFd ? pinned(root) : workspace
function deny(): never {
  throw Object.assign(Error(), { statusCode: 403 })
}
// Walk one component per open. Pin each parent until the next descriptor is acquired.
function inside<T>(parts: string[], run: (dir: string) => T) {
  if (!posixFd) {
    let dir = workspace
    for (const part of parts) {
      dir = dir + '/' + part
      const info = lstatSync(dir)
      if (!info.isDirectory() || info.isSymbolicLink()) deny()
    }
    return run(dir)
  }
  let fd = root
  try {
    for (const part of parts) {
      const next = openSync(pinned(fd) + '/' + part, flags)
      if (fd !== root) closeSync(fd)
      fd = next
    }
    return run(pinned(fd))
  } finally {
    if (fd !== root) closeSync(fd)
  }
}
function stat(file: string) {
  const info = lstatSync(file)
  if (!info.isDirectory() && (!info.isFile() || info.nlink !== 1)) deny()
  return info
}
// Mutating operations must never target the workspace itself.
function target<T>(parts: string[], run: (file: string, base: string) => T) {
  const base = parts.at(-1)
  if (!base) deny()
  return inside(parts.slice(0, -1), (dir) => run(dir + '/' + base, base))
}
function child(parent: string[], base: string) {
  return [...parent, name.parse(base)].join('/')
}
function ensureFree(file: string) {
  if (lstatSync(file, { throwIfNoEntry: false })) throw Object.assign(Error(), { statusCode: 409 })
}
// Remove links as directory entries, never traverse their targets.
function remove(file: string) {
  if (!posixFd) {
    const info = lstatSync(file)
    if (!info.isDirectory() || info.isSymbolicLink()) return unlinkSync(file)
    for (const entry of readdirSync(file)) remove(file + '/' + entry)
    rmdirSync(file)
    return
  }
  if (!lstatSync(file).isDirectory()) return unlinkSync(file)
  const fd = openSync(file, flags)
  try {
    const dir = pinned(fd)
    for (const entry of readdirSync(dir)) remove(dir + '/' + entry)
  } finally {
    closeSync(fd)
  }
  rmdirSync(file)
}
function list(parts: string[]) {
  return inside(parts, (dir) => {
    const items: FileItem[] = []
    for (const entry of readdirSync(dir)) {
      if (entry.startsWith(temporary) || !name.safeParse(entry).success) continue
      try {
        const s = stat(dir + '/' + entry)
        items.push({
          name: entry,
          path: child(parts, entry),
          type: s.isDirectory() ? 'directory' : 'file',
          size: s.size,
          modifiedAt: s.mtimeMs,
        })
      } catch (e) {
        if (
          (e as NodeJS.ErrnoException).code !== 'ENOENT' &&
          (e as { statusCode?: number }).statusCode !== 403
        )
          throw e
      }
    }
    return items.sort((a, b) => a.type.localeCompare(b.type) || a.name.localeCompare(b.name))
  })
}
function openRegular(file: string) {
  const fd = openSync(file, C.O_RDONLY | C.O_NOFOLLOW | C.O_NONBLOCK)
  const s = fstatSync(fd)
  if (!s.isFile() || s.nlink !== 1) {
    closeSync(fd)
    deny()
  }

  return fd
}
// Each ZIP entry is opened lazily through the same descriptor-based sandbox as downloads.
function archive(parts: string[]) {
  const zip = new ZipFile()
  const output = zip.outputStream as Readable
  zip.on('error', (error) => output.destroy(error))
  let current: Readable | undefined
  output.on('close', () => current?.destroy())
  function add(folder: string[], prefix: string) {
    zip.addEmptyDirectory(prefix)
    for (const entry of list(folder)) {
      const key = prefix + '/' + entry.name
      const path = [...folder, entry.name]
      if (entry.type === 'directory') add(path, key)
      else
        zip.addReadStreamLazy(key, { mtime: new Date(entry.modifiedAt) }, (cb) => {
          if (output.destroyed) return
          try {
            current = target(path, (file) => createReadStream('', { fd: openRegular(file) }))
            current.on('error', (error) => output.destroy(error))
            cb(null, current)
          } catch (error) {
            output.destroy(error as Error)
          }
        })
    }
  }
  add(parts, parts.at(-1)!)
  zip.end()
  return output
}
export async function files(api: FastifyInstance) {
  const maxMB = z.coerce
    .number()
    .int()
    .positive()
    .max(1048576)
    .parse(process.env.MAX_UPLOAD_MB ?? 500)
  const limit = maxMB * 1024 * 1024
  // Busboy marks an exact-limit stream truncated. Accept the boundary, reject the next byte.
  await api.register(multipart, { limits: { files: 1, fileSize: limit + 1, fields: 4 } })
  api.get('/api/files/list', async (req) => {
    const parts = z.object({ path: path.default([]) }).parse(req.query).path
    return list(parts)
  })
  api.post('/api/files/mkdir', async (req) => {
    const q = z.object({ path: path.default([]), name: name.optional() }).parse(req.body)
    const parts = q.name ? sandbox(child(q.path, q.name)) : q.path
    target(parts, (file) => mkdirSync(file))
    return { path: parts.join('/') }
  })
  api.post('/api/files/upload', async (req, res) => {
    const q = z.object({ path: z.string().optional(), name: name.optional() }).parse(req.query)
    let parent = q.path,
      filename = q.name
    const temp = rooted + '/' + temporary + crypto.randomUUID()
    let created = false
    try {
      for await (const part of req.parts()) {
        if (part.type === 'field') {
          if (part.fieldname === 'path') parent = z.string().parse(part.value)
          continue
        }
        filename = name.parse(filename ?? part.filename)
        const fd = openSync(temp, 'wx', 0o600)
        created = true
        const out = createWriteStream('', { fd })
        await pipeline(part.file, out)
        if (part.file.truncated || out.bytesWritten > limit)
          return res.code(413).send({ error: '文件超过 ' + maxMB + ' MiB' })
      }
      if (!created || !filename) return res.code(400).send({ error: '请选择文件' })
      const parts = sandbox(child(path.parse(parent ?? ''), filename))
      // link publishes a completed upload without overwriting an existing destination.
      target(parts, (file) => linkSync(temp, file))
      return { path: parts.join('/') }
    } finally {
      if (created && lstatSync(temp, { throwIfNoEntry: false })) unlinkSync(temp)
    }
  })
  api.get('/api/files/download', async (req, res) => {
    const q = z
      .object({ path, preview: z.enum(['1', 'true', '0', 'false']).optional() })
      .parse(req.query)
    return target(q.path, (file, base) => {
      if (stat(file).isDirectory()) {
        const stream = archive(q.path)
        res
          .type('application/zip')
          .header(
            'Content-Disposition',
            "attachment; filename*=UTF-8''" +
              encodeURIComponent(base).replaceAll("'", '%27') +
              '.zip',
          )
        return res.send(stream)
      }
      const fd = openRegular(file)
      const s = fstatSync(fd)
      const type = mime.getType(base) || 'application/octet-stream'
      const inline =
        (q.preview === '1' || q.preview === 'true') &&
        /^(image\/(png|jpeg|webp|gif|avif)|text\/(plain|markdown)|audio\/.*|video\/.*|application\/pdf)$/.test(
          type,
        )
      res
        .type(type)
        .header('Content-Length', s.size)
        .header('Content-Security-Policy', "sandbox; default-src 'none'")
        .header(
          'Content-Disposition',
          (inline ? 'inline' : 'attachment') +
            "; filename*=UTF-8''" +
            encodeURIComponent(base).replaceAll("'", '%27'),
        )
      return res.send(createReadStream('', { fd }))
    })
  })
  api.patch('/api/files/rename', async (req) => {
    const q = z.object({ oldPath: path, newPath: path }).parse(req.body)
    target(q.oldPath, (file) => {
      stat(file)
      target(q.newPath, (dest) => {
        ensureFree(dest)
        renameSync(file, dest)
      })
    })
    return { path: q.newPath.join('/') }
  })
  api.delete('/api/files', async (req) => {
    const parts = z.object({ path }).parse(req.body ?? req.query).path
    target(parts, (file) => {
      stat(file)
      remove(file)
    })
    return { path: parts.join('/') }
  })
}

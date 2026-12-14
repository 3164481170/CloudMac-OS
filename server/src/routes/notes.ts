import type { FastifyInstance } from 'fastify'
import type { NoteItem } from '@cloudmac/shared'
import { eq, desc, sql } from 'drizzle-orm'
import { z } from 'zod'
import { db, notes } from '../db/index.js'
import { publish } from './events.js'
const fields = z.object({ title: z.string().max(200), content: z.string().max(200000) })
const params = z.object({ id: z.uuid() })
export function noteRoutes(api: FastifyInstance) {
  api.get('/api/notes', async (req) => {
    const { q, keyword } = z
      .object({ q: z.string().optional(), keyword: z.string().optional() })
      .parse(req.query)
    const term = (q ?? keyword ?? '').trim()
    return db
      .select()
      .from(notes)
      .where(
        term
          ? sql`instr(lower(${notes.title}),lower(${term})) or instr(lower(${notes.content}),lower(${term}))`
          : undefined,
      )
      .orderBy(desc(notes.updatedAt))
      .all()
  })
  api.post('/api/notes', async (req) => {
    const now = Date.now()
    const note: NoteItem = {
      id: crypto.randomUUID(),
      title: '',
      content: '',
      ...fields.partial().parse(req.body ?? {}),
      createdAt: now,
      updatedAt: now,
    }
    db.insert(notes).values(note).run()
    publish({ type: 'note', note })
    return note
  })
  api.put('/api/notes/:id', async (req, res) => {
    const { id } = params.parse(req.params)
    const { updatedAt, ...input } = fields
      .partial()
      .extend({ updatedAt: z.number().int().optional() })
      .parse(req.body)
    const previous = db.select().from(notes).where(eq(notes.id, id)).get()
    if (!previous) return res.code(404).send({ error: '备忘录已删除' })
    if (updatedAt !== undefined && previous.updatedAt !== updatedAt)
      return res.code(409).send({ error: '其他设备已修改，请复制草稿后重新加载' })
    const note = { ...previous, ...input, updatedAt: Math.max(Date.now(), previous.updatedAt + 1) }
    db.update(notes).set(note).where(eq(notes.id, id)).run()
    publish({ type: 'note', note })
    return note
  })
  api.delete('/api/notes/:id', async (req, res) => {
    const { id } = params.parse(req.params)
    if (!db.delete(notes).where(eq(notes.id, id)).run().changes)
      return res.code(404).send({ error: '备忘录不存在' })
    publish({ type: 'delete', id })
    return { id }
  })
}

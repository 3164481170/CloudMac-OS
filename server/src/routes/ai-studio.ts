import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { workspace } from '../db/index.js'
import { sessionSignal } from './auth.js'
import { settings, save, publicConfig, environmentRoot, model } from '../services/harness/config.js'
import { testDeepSeek, deepseek } from '../services/harness/deepseek.js'
import { execute } from '../services/harness/process.js'
import { suggestions } from '../services/harness/tools.js'
import { type Task, TaskError } from '../services/harness/task.js'

const chat = z.object({
  engine: z.enum(['deepseek', 'custom-cli', 'codex']),
  cwd: z.enum([workspace, environmentRoot]).default(workspace),
  message: z.string().trim().min(1).max(32000),
  model: model.optional(),
  history: z
    .array(z.object({ role: z.enum(['user', 'assistant']), content: z.string().max(32000) }))
    .max(12)
    .default([]),
})
type Pending = { owner: AbortSignal; id: string; answer: (approved: boolean) => void }
const pending = new Map<string, Pending>()
const failure = (e: unknown) =>
  e instanceof TaskError ? e.message : '请求失败，请检查服务地址、网络或配置'

// Registered in the API scope after auth() installs its requireAuth onRequest hook.
export function aiStudio(api: FastifyInstance) {
  api.get('/api/ai-studio/config', async () => publicConfig(settings()))
  api.post('/api/ai-studio/config', async (req) => save(req.body))
  api.get('/api/ai-studio/files', async (req) => {
    const { q } = z.object({ q: z.string().max(255).default('') }).parse(req.query)
    return suggestions(q, sessionSignal(req))
  })
  api.post('/api/ai-studio/test-deepseek', async (req, res) => {
    const config = settings(req.body ?? {})
    try {
      await testDeepSeek(config, sessionSignal(req))
      return { ok: true }
    } catch (e) {
      return res.code(400).send({ error: failure(e) })
    }
  })
  api.post('/api/ai-studio/sessions/:id/approve', async (req, res) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params)
    const { approvalId, approved } = z
      .object({ approvalId: z.string().uuid(), approved: z.boolean() })
      .parse(req.body)
    const item = pending.get(id)
    if (!item || item.owner !== sessionSignal(req) || item.id !== approvalId)
      return res.code(409).send({ error: '确认请求已失效' })
    item.answer(approved)
    return { ok: true }
  })
  api.post('/api/ai-studio/chat', async (req, res) => {
    const { engine, cwd, model, message, history } = chat.parse(req.body)
    const config = settings()
    if (model) config.model = model
    const owner = sessionSignal(req),
      id = crypto.randomUUID(),
      controller = new AbortController()
    const signal = AbortSignal.any([owner, controller.signal, AbortSignal.timeout(900000)])
    res.hijack()
    const stream = res.raw
    stream.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-store, no-transform',
      'X-Accel-Buffering': 'no',
      'X-Content-Type-Options': 'nosniff',
    })
    stream.on('close', () => controller.abort())
    const ping = setInterval(() => stream.write(': keepalive\n\n'), 15000)
    const emit: Task['emit'] = (event) => {
      if (!stream.destroyed && !stream.writableEnded)
        stream.write('data: ' + JSON.stringify(event) + '\n\n')
    }
    const approve: Task['approve'] = async (prompt) => {
      signal.throwIfAborted()
      const approvalId = crypto.randomUUID()
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => controller.abort(), 180000)
        function cleanup() {
          clearTimeout(timer)
          pending.delete(id)
          signal.removeEventListener('abort', cancel)
        }
        function cancel() {
          cleanup()
          reject(new TaskError('已取消'))
        }
        pending.set(id, {
          owner,
          id: approvalId,
          answer(approved) {
            cleanup()
            emit({ type: 'decision', approved })
            resolve(approved)
          },
        })
        signal.addEventListener('abort', cancel, { once: true })
        emit({ type: 'approval', id: approvalId, prompt })
      })
    }
    const task = { config, cwd, signal, approve, emit }
    try {
      emit({ type: 'session', id })
      if (engine === 'deepseek')
        await deepseek(task, [...history, { role: 'user', content: message }])
      else {
        if (engine === 'custom-cli' && !config.customCliCommand)
          throw new TaskError('请先在设置中填写自定义 CLI 命令')
        await execute(task, config.customCliCommand, message, engine === 'codex')
      }
    } catch (e) {
      emit({ type: 'error', text: signal.aborted ? '任务超时或已取消' : failure(e) })
    } finally {
      clearInterval(ping)
      controller.abort()
      emit({ type: 'done' })
      stream.end()
    }
  })
}

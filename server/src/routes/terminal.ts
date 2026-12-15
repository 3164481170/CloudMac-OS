import type { WebSocket } from 'ws'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { spawn } from 'node-pty'
import { userInfo } from 'node:os'
import { z } from 'zod'
import type { TerminalClientMessage, TerminalServerMessage } from '@cloudmac/shared'
import { workspace } from '../db/index.js'
import { attach } from './auth.js'
const dimension = z.number().int().positive().max(65535)
const message: z.ZodType<TerminalClientMessage> = z.discriminatedUnion('type', [
  z.object({ type: z.literal('input'), data: z.string() }),
  z.object({ type: z.literal('resize'), cols: dimension, rows: dimension }),
])
export function terminal(api: FastifyInstance) {
  api.get('/ws/terminal', { websocket: true }, (socket, req) => {
    openPty(socket, req)
  })
}
export function openPty(
  socket: WebSocket,
  req: FastifyRequest,
  options?: { cwd: string; startCommand: string; envVars: Record<string, string> },
) {
  if (!attach(req, socket)) return
  const shell = process.env.SHELL || userInfo().shell || '/bin/bash'
  const term = spawn(shell, options ? ['-c', options.startCommand] : ['-i'], {
    cwd: options?.cwd ?? workspace,
    name: 'xterm-256color',
    env: {
      HOME: process.env.HOME,
      PATH: process.env.PATH,
      ...(process.env.CODEX_HOME && { CODEX_HOME: process.env.CODEX_HOME }),
      ...(process.env.NPM_CONFIG_PREFIX && { NPM_CONFIG_PREFIX: process.env.NPM_CONFIG_PREFIX }),
      ...(process.env.CODEX_LOCAL_PROXY && { CODEX_LOCAL_PROXY: process.env.CODEX_LOCAL_PROXY }),
      ...options?.envVars,
      SHELL: shell,
      TERM: 'xterm-256color',
      LANG: 'C.UTF-8',
    },
  })
  function send(event: TerminalServerMessage) {
    if (socket.readyState !== socket.OPEN) return
    if (socket.bufferedAmount > 4194304) socket.terminate()
    else socket.send(JSON.stringify(event))
  }
  let exited = false
  term.onData((data) => send({ type: 'output', data }))
  term.onExit(({ exitCode }) => {
    exited = true
    send({ type: 'exit', code: exitCode })
    socket.close()
  })
  socket.once('close', () => {
    if (exited) return
    // Windows ConPTY 的 kill() 不接受信号名，传信号会直接抛异常并拖垮服务
    if (process.platform === 'win32') term.kill()
    else term.kill('SIGKILL')
  })
  socket.on('message', (buf) => {
    try {
      const parsed = message.safeParse(JSON.parse(buf.toString()))
      if (!parsed.success) return
      const m = parsed.data
      if (m.type === 'input') term.write(m.data)
      else term.resize(m.cols, m.rows)
    } catch {
      socket.close(1003)
    }
  })
}

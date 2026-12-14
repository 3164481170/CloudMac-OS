import { spawn } from 'node:child_process'
import { stripVTControlCharacters } from 'node:util'
import { type Task, TaskError } from './task.js'

export function execute(task: Task, command: string, prompt?: string, codex = false) {
  const { config, signal, cwd, emit } = task
  signal.throwIfAborted()
  const cli = prompt !== undefined
  const env: NodeJS.ProcessEnv = { LANG: 'C.UTF-8', TERM: 'dumb', NO_COLOR: '1' }
  for (const key of ['PATH', 'HOME', 'SHELL', 'NPM_CONFIG_PREFIX', 'CODEX_HOME']) {
    if (process.env[key]) env[key] = process.env[key]
  }
  if (cli && config.codexProxyUrl) {
    env.HTTP_PROXY = env.HTTPS_PROXY = env.http_proxy = env.https_proxy = config.codexProxyUrl
    env.CODEX_LOCAL_PROXY = config.codexProxyUrl
  }
  let executable = '/bin/sh',
    args = ['-c', command]
  if (codex) {
    executable = 'codex'
    args = ['exec', '--skip-git-repo-check', '--color', 'never', '--', prompt!]
  } else if (cli) {
    // Only the administrator's template is shell syntax. Task text stays in argv.
    const placeholder = /(["']?)\{prompt\}\1/g
    const script = command.includes('{prompt}')
      ? command.replace(placeholder, () => '"$1"')
      : command + ' "$1"'
    args = ['-c', script, 'ai-studio', prompt]
  }
  return new Promise<string>((resolve, reject) => {
    const child = spawn(executable, args, { env, cwd, detached: true, stdio: 'pipe' })
    let output = '',
      tail = '',
      waiting = false,
      finished = false
    const timer = setTimeout(() => end('执行超时，已终止'), cli ? 600000 : 30000)
    function cancel() {
      end('任务已停止')
    }
    function end(error?: string) {
      if (finished) return
      finished = true
      clearTimeout(timer)
      signal.removeEventListener('abort', cancel)
      if (child.pid)
        try {
          process.kill(-child.pid, 'SIGKILL')
        } catch {}
      child.stdin.destroy()
      child.stdout.destroy()
      child.stderr.destroy()
      if (error) reject(new TaskError(error))
      else resolve(output)
    }
    signal.addEventListener('abort', cancel, { once: true })
    child.on('error', () => end('无法启动进程，请检查命令与工作目录'))
    child.stdin.on('error', () => end('无法向进程发送确认'))
    if (!cli || codex) child.stdin.end()
    child.on('close', (code) => {
      if (code !== 0 && cli) end('CLI 退出，状态码 ' + code)
      else {
        if (!cli) output += '\n退出码 ' + code
        end()
      }
    })
    function receive(chunk: string, stderr: boolean) {
      if (finished) return
      const text = stripVTControlCharacters(chunk)
      output += text
      if (output.length > (cli ? 256000 : 24000)) return end('输出超过限制，进程已终止')
      if (!cli) return
      emit({ type: stderr ? 'log' : 'text', text })
      if (codex || waiting) return
      tail = (tail + text).slice(-1200)
      if (!/\b(?:y(?:es)?\s*\/\s*n(?:o)?|n(?:o)?\s*\/\s*y(?:es)?)\b[\])?:： >]*\s*$/i.test(tail))
        return
      waiting = true
      task
        .approve(tail.trim())
        .then((ok) => {
          tail = ''
          waiting = false
          if (!finished) child.stdin.write(ok ? 'y\n' : 'n\n')
        })
        .catch(cancel)
    }
    child.stdout.setEncoding('utf8').on('data', (s) => receive(s, false))
    child.stderr.setEncoding('utf8').on('data', (s) => receive(s, true))
  })
}

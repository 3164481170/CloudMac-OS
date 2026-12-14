import { useEffect, useRef, useState } from 'react'
import {
  ArrowUp,
  ArrowUpRight,
  AtSign,
  Brain,
  Check,
  ChevronDown,
  FileCode2,
  FolderOpen,
  HardDrive,
  LoaderCircle,
  Network,
  Plus,
  Settings2,
  ShieldCheck,
  Sparkles,
  Square,
  Terminal,
  X,
} from 'lucide-react'
import type { AIConfig, AIEvent, AIEngine, AIMessage } from '@cloudmac/shared'
import { api, request } from '../../api'
import { useWindowStore } from '../../store/windows'
import { Settings } from './Settings'
import './studio.css'

type Item = AIEvent | { type: 'user'; text: string }
const starters = [
  { icon: FileCode2, title: '分析当前项目代码结构' },
  { icon: HardDrive, title: '检查磁盘与后台进程' },
  { icon: Network, title: '诊断并修复本地代理配置' },
]
function Card({ item }: { item: Item }) {
  switch (item.type) {
    case 'user':
    case 'text':
    case 'error':
      return <div className={'ai-' + item.type}>{item.text}</div>
    case 'reasoning':
    case 'log':
    case 'result':
      return (
        <details className="ai-card">
          <summary>
            {item.type === 'reasoning' ? <Brain /> : <Terminal />}
            {item.type === 'reasoning'
              ? '模型思考'
              : item.type === 'log'
                ? '运行日志'
                : item.name + (item.failed ? ' · 失败' : ' · 结果')}
            <ChevronDown />
          </summary>
          <pre>{item.text || '无输出'}</pre>
        </details>
      )
    case 'tool':
      return (
        <div className="ai-tool">
          <Terminal size={15} />
          <b>{item.name}</b>
          <span>{item.detail}</span>
        </div>
      )
    case 'diff':
      return (
        <details className="ai-card" open>
          <summary>
            <FileCode2 />
            {item.path}
            <ChevronDown />
          </summary>
          <pre>
            {item.preview.split('\n').map((line, i) => (
              <span
                key={i}
                className={line.startsWith('+') ? 'ai-add' : line.startsWith('-') ? 'ai-del' : ''}
              >
                {line + '\n'}
              </span>
            ))}
          </pre>
          {item.finderPath ? (
            <button
              onClick={() => useWindowStore.getState().openApp('finder', true, item.finderPath)}
            >
              <FolderOpen size={15} />
              在访达中定位
            </button>
          ) : (
            <small>该文件位于访达工作区之外</small>
          )}
        </details>
      )
    case 'decision':
      return (
        <div className="ai-tool">
          <ShieldCheck size={15} />
          {item.approved ? '已同意执行' : '已拒绝'}
        </div>
      )
    default:
      return null
  }
}

async function stream(body: unknown, signal: AbortSignal, receive: (item: AIEvent) => void) {
  const res = await request('/api/ai-studio/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal,
  })
  if (!res.ok || !res.body) throw Error((await res.json()).error || '请求失败')
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader()
  let buffer = ''
  while (true) {
    const { value, done } = await reader.read()
    if (done) throw Error('连接已中断')
    const frames = (buffer + value).split('\n\n')
    buffer = frames.pop()!
    for (const frame of frames) {
      if (!frame.startsWith('data:')) continue
      const event: AIEvent = JSON.parse(frame.slice(5))
      if (event.type === 'done') return
      receive(event)
    }
  }
}
export default function AIStudio() {
  const [config, setConfig] = useState<AIConfig>()
  const [engine, choose] = useState<AIEngine>('deepseek')
  const [root, selectRoot] = useState(false)
  const [settings, configure] = useState(false)
  const [message, edit] = useState('')
  const [items, setItems] = useState<Item[]>([])
  const [busy, run] = useState(false)
  const [approving, respond] = useState(false)
  const [approval, ask] = useState<Extract<AIEvent, { type: 'approval' }>>()
  const [paths, suggest] = useState<string[]>([])
  const [cursor, position] = useState(0)
  const input = useRef<HTMLTextAreaElement>(null),
    feed = useRef<HTMLDivElement>(null)
  const active = useRef<AbortController | undefined>(undefined),
    session = useRef(''),
    history = useRef<AIMessage[]>([])
  const follow = useRef(true)
  const cwd = root ? config?.environmentRoot : config?.workspace
  const mention = message.slice(0, cursor).match(/(?:^|\s)@([^\s@]*)$/)?.[1]
  const error = (text: string) => setItems((old) => [...old, { type: 'error', text }])
  useEffect(() => {
    api<AIConfig>('ai-studio/config')
      .then(setConfig)
      .catch((e) => error(e.message))
    return () => active.current?.abort()
  }, [])
  useEffect(() => {
    suggest([])
    if (mention === undefined) return
    let live = true
    const id = setTimeout(
      () =>
        api<string[]>('ai-studio/files?q=' + encodeURIComponent(mention))
          .then((list) => {
            if (live) suggest(list)
          })
          .catch(() => {}),
      140,
    )
    return () => {
      live = false
      clearTimeout(id)
    }
  }, [mention])
  useEffect(() => {
    if (feed.current && follow.current) feed.current.scrollTop = feed.current.scrollHeight
  }, [items, approval])
  function insert(path?: string) {
    const start = path ? cursor - (mention?.length ?? 0) - 1 : cursor
    const file =
      path && root && config && config.environmentRoot !== config.workspace
        ? config.workspace.slice(config.environmentRoot.length + 1) + '/' + path
        : path
    const token = file
      ? '@' + (file.includes(' ') ? JSON.stringify(file) : file) + ' '
      : start && !/\s/.test(message[start - 1])
        ? ' @'
        : '@'
    edit(message.slice(0, start) + token + message.slice(cursor))
    const next = start + token.length
    position(next)
    requestAnimationFrame(() => {
      input.current?.focus()
      input.current?.setSelectionRange(next, next)
    })
  }
  async function send(value = message) {
    const text = value.trim()
    if (!text || busy || !config) return
    if (
      (engine === 'deepseek' && !config.deepseekApiKey) ||
      (engine === 'custom-cli' && !config.customCliCommand)
    ) {
      edit(text)
      configure(true)
      return
    }
    follow.current = true
    const controller = new AbortController()
    active.current = controller
    setItems((old) => [...old, { type: 'user', text }])
    edit('')
    position(0)
    run(true)
    let failed = false
    let answer = ''
    try {
      await stream(
        { engine, message: text, cwd, model: config.model, history: history.current },
        controller.signal,
        (event) => {
          if (event.type === 'session') {
            session.current = event.id
            return
          }
          if (event.type === 'approval') {
            ask(event)
            return
          }
          if (event.type === 'decision') ask(undefined)
          if (event.type === 'error') failed = true
          if (event.type === 'text') answer += event.text
          setItems((old) => {
            const last = old.at(-1)
            if (
              (event.type === 'reasoning' || event.type === 'text' || event.type === 'log') &&
              last?.type === event.type
            )
              return [...old.slice(0, -1), { ...event, text: last.text + event.text }]
            return [...old, event]
          })
        },
      )
      if (!failed && answer && engine === 'deepseek')
        history.current = [
          ...history.current,
          { role: 'user' as const, content: text },
          { role: 'assistant' as const, content: answer.slice(-16000) },
        ].slice(-12)
    } catch (e) {
      error(controller.signal.aborted ? '任务已停止' : (e as Error).message)
    } finally {
      run(false)
      ask(undefined)
      active.current = undefined
    }
  }
  async function decide(approved: boolean) {
    if (!approval || approving) return
    respond(true)
    try {
      await api('ai-studio/sessions/' + session.current + '/approve', {
        approved,
        approvalId: approval.id,
      })
    } catch (e) {
      error((e as Error).message)
    } finally {
      respond(false)
    }
  }
  function reset() {
    history.current = []
    setItems([])
    edit('')
    position(0)
  }
  return (
    <main className="ai-studio">
      <div className="ai-bar" inert={settings}>
        <div className="ai-engine">
          <Sparkles size={17} />
          <select
            aria-label="引擎"
            disabled={busy}
            value={engine}
            onChange={(e) => {
              choose(e.target.value as AIEngine)
              reset()
            }}
          >
            <option value="deepseek">DeepSeek Harness (内置直连)</option>
            <option value="custom-cli">自定义 CLI Harness</option>
            <option value="codex">Codex CLI</option>
          </select>
        </div>
        <div className="ai-dir">
          <FolderOpen size={16} />
          <select
            aria-label="工作目录"
            title={cwd}
            disabled={busy}
            value={root ? 'root' : 'workspace'}
            onChange={(e) => {
              selectRoot(e.target.value === 'root')
              reset()
            }}
          >
            <option value="workspace">工作区 · {config?.workspace}</option>
            <option value="root">环境根目录 · {config?.environmentRoot}</option>
          </select>
        </div>
        <button title="新会话" disabled={busy} onClick={reset}>
          <Plus size={19} />
        </button>
        <button title="工作台设置" disabled={!config || busy} onClick={() => configure(true)}>
          <Settings2 size={18} />
          设置
        </button>
      </div>
      <div
        className="ai-feed"
        inert={settings}
        ref={feed}
        onScroll={(e) => {
          const el = e.currentTarget
          follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 72
        }}
      >
        {!items.length ? (
          <div className="ai-intro">
            <div className="ai-mark">
              <Sparkles size={31} strokeWidth={1.8} />
            </div>
            <h2>今天想完成什么？</h2>
            <p>
              {engine === 'deepseek'
                ? '让 DeepSeek 帮你读代码、改文件或运行命令。'
                : '将当前任务发送给外部命令行工具。'}
            </p>
            <div className="ai-starters">
              {starters.map(({ icon: Icon, title }) => (
                <button key={title} disabled={!config} onClick={() => send(title)}>
                  <Icon size={17} />
                  {title}
                  <ArrowUpRight size={16} />
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="ai-history">
            {items.map((item, i) => (
              <Card key={i} item={item} />
            ))}
            {busy && !approval && (
              <div className="ai-tool">
                <LoaderCircle className="animate-spin" size={15} />
                正在处理…
              </div>
            )}
          </div>
        )}
      </div>
      <div className="ai-bottom" inert={settings}>
        {approval ? (
          <div className="ai-approval">
            <strong>
              <ShieldCheck size={17} />
              需要你的确认
              <button title="停止任务" className="ml-auto" onClick={() => active.current?.abort()}>
                <Square size={13} />
                停止
              </button>
            </strong>
            <pre>{approval.prompt}</pre>
            <div>
              <button disabled={approving} onClick={() => decide(false)}>
                <X size={18} />
                拒绝
              </button>
              <button className="ai-primary" disabled={approving} onClick={() => decide(true)}>
                <Check size={18} />
                同意执行
              </button>
            </div>
          </div>
        ) : (
          <div className="ai-compose">
            {!!paths.length && (
              <div className="ai-matches">
                {paths.map((path) => (
                  <button key={path} onClick={() => insert(path)}>
                    <FileCode2 size={15} />
                    {path}
                  </button>
                ))}
              </div>
            )}
            <textarea
              rows={2}
              maxLength={32000}
              ref={input}
              value={message}
              placeholder="描述任务，输入 @ 引用工作区文件"
              aria-label="任务指令"
              onChange={(e) => {
                edit(e.target.value)
                position(e.target.selectionStart)
              }}
              onSelect={(e) => position(e.currentTarget.selectionStart)}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing) return
                if (e.key === 'Escape') suggest([])
                if (paths.length && (e.key === 'Tab' || e.key === 'Enter')) {
                  e.preventDefault()
                  insert(paths[0])
                  return
                }
                if (e.key === 'Enter' && !e.shiftKey && !matchMedia('(pointer: coarse)').matches) {
                  e.preventDefault()
                  void send()
                }
              }}
            />
            <div className="ai-actions">
              <button title="引用文件" onClick={() => insert()}>
                <AtSign size={18} />
              </button>
              {engine === 'deepseek' && config && (
                <select
                  aria-label="模型"
                  disabled={busy}
                  value={config.model}
                  onChange={(e) =>
                    setConfig({ ...config, model: e.target.value as AIConfig['model'] })
                  }
                >
                  <option>deepseek-chat</option>
                  <option>deepseek-reasoner</option>
                </select>
              )}
              {busy ? (
                <button
                  className="ai-send"
                  title="停止任务"
                  onClick={() => active.current?.abort()}
                >
                  <Square size={15} fill="currentColor" />
                </button>
              ) : (
                <button
                  className="ai-send"
                  disabled={!config || !message.trim()}
                  title="发送"
                  onClick={() => send()}
                >
                  <ArrowUp size={20} />
                </button>
              )}
            </div>
          </div>
        )}
        <div className="ai-foot">
          <ShieldCheck size={13} />
          {engine === 'deepseek'
            ? config?.requireCommandApproval
              ? '写入文件与运行命令前需确认'
              : '已关闭命令确认'
            : '外部 CLI 使用自身的权限与确认策略'}
        </div>
      </div>
      {settings && config && (
        <Settings config={config} close={() => configure(false)} save={setConfig} />
      )}
    </main>
  )
}

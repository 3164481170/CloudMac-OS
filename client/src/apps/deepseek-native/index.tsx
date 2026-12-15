import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  ExternalLink,
  Globe,
  KeyRound,
  LoaderCircle,
  RefreshCw,
  Settings2,
  SquareTerminal,
  X,
} from 'lucide-react'
import type { DeepSeekConfig, DeepSeekRuntime } from '@cloudmac/shared'
import { api } from '../../api'
import { TerminalView } from '../terminal'
import './shell.css'

const proxyUrl = '/api/deepseek-proxy/'
const steps = {
  missing: '正在准备安装…',
  node: '正在安装独立 Node.js 24…',
  harness: '正在安装官方 DeepSeek Harness…',
  checking: '正在验证安装…',
  ready: '正在启动 DeepSeek…',
  failed: '安装失败',
}
function configured(config: DeepSeekConfig) {
  return config.mode === 'web' ? !!config.port : !!config.startCommand
}
function Configure({
  initial,
  onSave,
  onCancel,
}: {
  initial: DeepSeekConfig
  onSave: (value: DeepSeekConfig) => void
  onCancel: () => void
}) {
  const [mode, choose] = useState(initial.mode)
  const [port, setPort] = useState(initial.port?.toString() ?? '3080')
  const [managed, selectManaged] = useState(initial.managed || !configured(initial))
  const [installed, setInstalled] = useState(false)
  useEffect(() => {
    let live = true
    api<DeepSeekRuntime>('deepseek-shell/runtime')
      .then((s) => {
        if (live) setInstalled(s.phase === 'ready')
      })
      .catch(() => {})
    return () => {
      live = false
    }
  }, [])
  const [commands, setCommands] = useState({
    web: '',
    tui: '',
    [initial.mode]: initial.startCommand,
  })
  const [cwd, setCwd] = useState(initial.cwd)
  const [key, setKey] = useState('')
  const [remove, clear] = useState(false)
  const [saving, wait] = useState(false)
  const [error, showError] = useState('')
  const hasKey = !!initial.envVars.DEEPSEEK_API_KEY
  const web = mode === 'web'
  const canCancel = configured(initial)
  async function save() {
    wait(true)
    showError('')
    const envVars = { ...initial.envVars }
    if (remove) delete envVars.DEEPSEEK_API_KEY
    else if (key.trim()) envVars.DEEPSEEK_API_KEY = key.trim()
    try {
      const config: DeepSeekConfig = {
        mode,
        managed: web && managed,
        port: port ? Number(port) : null,
        startCommand: commands[mode].trim(),
        cwd: cwd.trim(),
        envVars,
      }
      onSave(await api<DeepSeekConfig>('deepseek-shell/config', config))
    } catch (e) {
      showError((e as Error).message)
      wait(false)
    }
  }
  return (
    <div
      className="ds-dimmer"
      onKeyDown={(e) => {
        if (canCancel && e.key === 'Escape' && !saving) onCancel()
      }}
    >
      <form
        role="dialog"
        aria-modal="true"
        aria-label="DeepSeek 配置"
        onSubmit={(e) => {
          e.preventDefault()
          void save()
        }}
      >
        <header>
          <span>
            <SquareTerminal size={23} />
          </span>
          <div>
            <h2>{canCancel ? 'DeepSeek 配置' : '连接 DeepSeek Harness'}</h2>
            <p>在 CloudMac 中打开原版界面</p>
          </div>
          {canCancel && (
            <button type="button" title="关闭配置" disabled={saving} onClick={onCancel}>
              <X size={17} />
            </button>
          )}
        </header>
        <div className="ds-modes">
          <button type="button" aria-pressed={web} onClick={() => choose('web')}>
            <Globe size={16} />
            Web 网页
          </button>
          <button type="button" aria-pressed={!web} onClick={() => choose('tui')}>
            <SquareTerminal size={16} />
            终端 TUI
          </button>
        </div>
        {web && (
          <label>
            Web 服务
            <select
              aria-label="Web 服务"
              value={managed ? 'managed' : 'external'}
              onChange={(e) => selectManaged(e.target.value === 'managed')}
            >
              <option value="managed">内置官方版</option>
              <option value="external">已有服务 / 自定义命令</option>
            </select>
          </label>
        )}
        {web && managed && (
          <p>
            {installed
              ? '独立运行环境已安装，可直接启动。'
              : '首次安装会下载 Node.js 24 和官方 Harness，建议预留 2 GB 空间。'}
          </p>
        )}
        {web && (
          <label>
            本地端口
            <div className="ds-port">
              <span>127.0.0.1 :</span>
              <input
                aria-label="本地端口"
                type="number"
                min="1"
                max="65535"
                inputMode="numeric"
                value={port}
                onChange={(e) => setPort(e.target.value)}
                placeholder="3080"
                required
              />
            </div>
          </label>
        )}
        {(!web || !managed) && (
          <label>
            启动命令{web && <small>可选</small>}
            <input
              aria-label="启动命令"
              required={!web}
              value={commands[mode]}
              onChange={(e) => setCommands({ ...commands, [mode]: e.target.value })}
              placeholder={web ? '服务已在运行时留空' : '输入已安装的终端程序命令'}
              spellCheck={false}
              autoComplete="off"
            />
          </label>
        )}
        {(!web || managed || commands.web) && (
          <label>
            工作目录
            <input
              required
              value={cwd}
              onChange={(e) => setCwd(e.target.value)}
              spellCheck={false}
            />
          </label>
        )}
        <label>
          DEEPSEEK_API_KEY<small>可选</small>
          <div className="ds-key">
            <KeyRound size={15} />
            <input
              aria-label="DEEPSEEK_API_KEY"
              type="password"
              autoComplete="new-password"
              value={key}
              onChange={(e) => {
                clear(false)
                setKey(e.target.value)
              }}
              placeholder={
                remove ? '保存时移除密钥' : hasKey ? '已保存，留空保持不变' : '输入 API Key'
              }
            />
          </div>
        </label>
        {hasKey && (
          <button
            type="button"
            className="ds-clear"
            onClick={() => {
              clear(!remove)
              setKey('')
            }}
          >
            {remove ? '撤销移除' : '移除已保存的密钥'}
          </button>
        )}
        <p>
          {web && managed
            ? '使用隔离的运行环境，不修改系统 Node.js。'
            : web
              ? '仅连接受信任的本地服务。密钥只传给由 CloudMac 启动的进程。'
              : '命令将在真实终端中运行，使用服务账号的文件权限。'}
        </p>
        {error && <p role="alert">{error}</p>}
        <footer>
          {canCancel && (
            <button type="button" disabled={saving} onClick={onCancel}>
              取消
            </button>
          )}
          <button type="submit" disabled={saving || (!web && !commands.tui.trim())}>
            {saving ? '正在保存…' : web && managed && !installed ? '安装并打开' : '保存并打开'}
          </button>
        </footer>
      </form>
    </div>
  )
}

export default function DeepSeek({ actions }: { actions?: HTMLDivElement | null }) {
  const [config, setConfig] = useState<DeepSeekConfig>()
  const [edit, configure] = useState(false)
  const [revision, reload] = useState(0)
  const [ready, setReady] = useState(false)
  const [error, setError] = useState('')
  const [progress, setProgress] = useState('')
  const url = config?.managed ? proxyUrl + '?cloudmac_open=1' : proxyUrl
  function refresh() {
    setProgress('')
    setReady(false)
    setError('')
    reload((n) => n + 1)
  }
  useEffect(() => {
    let live = true
    async function open() {
      const current = await api<DeepSeekConfig>('deepseek-shell/config')
      if (!live) return
      setConfig(current)
      if (!configured(current)) {
        configure(true)
        return
      }
      if (current.mode === 'web') {
        if (current.managed) {
          let status = await api<DeepSeekRuntime>('deepseek-shell/install', {})
          while (live && status.phase !== 'ready') {
            if (status.phase === 'failed') throw Error(status.error)
            setProgress(steps[status.phase])
            await new Promise((resolve) => setTimeout(resolve, 1800))
            if (!live) return
            status = await api<DeepSeekRuntime>('deepseek-shell/runtime')
          }
          if (!live) return
          setProgress(steps.ready)
        }
        await api('deepseek-shell/ensure-running', {})
      }
      if (live) setReady(true)
    }
    open().catch((e) => {
      if (live) setError(e.message)
    })
    return () => {
      live = false
    }
  }, [revision])
  return (
    <main className="ds-shell">
      {actions &&
        createPortal(
          <>
            {ready && config?.mode === 'web' && (
              <>
                <button title="刷新原页面" disabled={edit} onClick={refresh}>
                  <RefreshCw size={16} />
                </button>
                <button
                  title="新标签页全屏打开"
                  disabled={edit}
                  onClick={() => window.open(url, '_blank', 'noopener,noreferrer')}
                >
                  <ExternalLink size={16} />
                </button>
              </>
            )}
            <button
              title="DeepSeek 配置"
              disabled={!config || edit}
              onClick={() => configure(true)}
            >
              <Settings2 size={17} />
            </button>
          </>,
          actions,
        )}
      <div className="h-full" inert={edit}>
        {ready && config ? (
          config.mode === 'web' ? (
            <iframe title="DeepSeek Harness" src={url} className="w-full h-full border-0 block" />
          ) : (
            <TerminalView endpoint="deepseek" />
          )
        ) : (
          !edit && (
            <div className="ds-status">
              {error ? (
                <>
                  <p role="alert">{error}</p>
                  <div>
                    <button onClick={refresh}>重试</button>
                    {config && (
                      <button onClick={() => configure(true)}>
                        {!config.managed && /^dsh web(?: |$)/.test(config.startCommand)
                          ? '配置内置官方版'
                          : '配置'}
                      </button>
                    )}
                  </div>
                </>
              ) : (
                <>
                  <LoaderCircle size={24} className="animate-spin" />
                  {progress || '正在连接 DeepSeek…'}
                  {progress && progress !== steps.ready && (
                    <p>首次安装可能需要几分钟。关闭窗口后安装会继续。</p>
                  )}
                </>
              )}
            </div>
          )
        )}
      </div>
      {edit && config && (
        <Configure
          initial={
            error && !config.managed && /^dsh web(?: |$)/.test(config.startCommand)
              ? { ...config, managed: true }
              : config
          }
          onCancel={() => configure(false)}
          onSave={(value) => {
            setConfig(value)
            configure(false)
            refresh()
          }}
        />
      )}
    </main>
  )
}

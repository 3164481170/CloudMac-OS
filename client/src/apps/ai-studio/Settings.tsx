import { useState } from 'react'
import { X, PlugZap, ShieldCheck } from 'lucide-react'
import type { AIConfig } from '@cloudmac/shared'
import { api } from '../../api'

export function Settings({
  config,
  close,
  save,
}: {
  config: AIConfig
  close: () => void
  save: (config: AIConfig) => void
}) {
  const [form, update] = useState(config)
  const [key, setKey] = useState('')
  const [remove, clear] = useState(false)
  const [status, notify] = useState('')
  const [busy, wait] = useState(false)
  async function submit(test = false) {
    const body = { ...form, deepseekApiKey: remove ? '' : key || undefined }
    wait(true)
    notify('')
    try {
      if (test) {
        await api('ai-studio/test-deepseek', body)
        notify('连接成功')
      } else {
        save(await api<AIConfig>('ai-studio/config', body))
        close()
      }
    } catch (e) {
      notify((e as Error).message)
    } finally {
      wait(false)
    }
  }
  return (
    <div
      className="ai-overlay"
      onKeyDown={(e) => {
        if (e.key === 'Escape') close()
      }}
    >
      <form
        className="ai-settings"
        role="dialog"
        aria-modal="true"
        aria-label="工作台设置"
        onSubmit={(e) => {
          e.preventDefault()
          void submit()
        }}
      >
        <header>
          <strong>工作台设置</strong>
          <button type="button" autoFocus aria-label="关闭设置" onClick={close}>
            <X size={18} />
          </button>
        </header>
        <div className="ai-fields">
          <h3>DeepSeek · 内置引擎</h3>
          <label>
            DeepSeek API Key
            <input
              type="password"
              autoComplete="off"
              value={key}
              onChange={(e) => {
                setKey(e.target.value)
                clear(false)
              }}
              placeholder={remove ? '保存后将移除密钥' : config.deepseekApiKey || '输入 API Key'}
            />
          </label>
          {config.deepseekApiKey && (
            <button
              type="button"
              onClick={() => {
                clear(!remove)
                setKey('')
              }}
            >
              {remove ? '撤销移除' : '移除已保存的密钥'}
            </button>
          )}
          <label>
            API 基础地址
            <input
              required
              type="url"
              value={form.deepseekBaseUrl}
              onChange={(e) => update({ ...form, deepseekBaseUrl: e.target.value })}
            />
          </label>
          <small>更换服务域名需重新输入密钥。连接测试会发出一次短请求。</small>
          <label>
            默认模型
            <select
              value={form.model}
              onChange={(e) => update({ ...form, model: e.target.value as AIConfig['model'] })}
            >
              <option>deepseek-chat</option>
              <option>deepseek-reasoner</option>
            </select>
          </label>
          <h3>外部 CLI</h3>
          <label>
            自定义 CLI 命令
            <input
              placeholder="python3 /opt/harness.py {prompt}"
              value={form.customCliCommand}
              onChange={(e) => update({ ...form, customCliCommand: e.target.value })}
            />
          </label>
          <small>
            使用独立参数 {'{prompt}'} 传入任务，省略时追加在末尾。只填写你信任的启动命令。
          </small>
          <label>
            Codex 局部代理地址
            <input
              type="url"
              placeholder="http://127.0.0.1:10809"
              value={form.codexProxyUrl}
              onChange={(e) => update({ ...form, codexProxyUrl: e.target.value })}
            />
          </label>
          <small>仅用于外部 CLI。留空时 Codex 沿用容器设置。</small>
          <label className="ai-toggle">
            <ShieldCheck size={18} />
            命令执行前需确认
            <input
              type="checkbox"
              role="switch"
              checked={form.requireCommandApproval}
              onChange={(e) => update({ ...form, requireCommandApproval: e.target.checked })}
            />
          </label>
          <small>
            内置引擎执行 Shell 或写文件前暂停。外部 CLI 由程序自身发起确认。工作目录不限制系统权限。
          </small>
        </div>
        <footer>
          <button type="button" disabled={busy} onClick={() => submit(true)}>
            <PlugZap size={16} />
            测试连接
          </button>
          <span role="status">{busy ? '请稍候…' : status}</span>
          <button className="ai-primary" disabled={busy}>
            保存
          </button>
        </footer>
      </form>
    </div>
  )
}

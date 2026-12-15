import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  BookmarkPlus,
  Compass,
  ExternalLink,
  Globe,
  Layers,
  Plus,
  RotateCw,
  Trash2,
  X,
} from 'lucide-react'
import './safari.css'

type Tab = {
  id: string
  title: string
  url: string
  refreshKey: number
  history: string[]
  historyIndex: number
}
type Bookmark = { id: string; name: string; url: string; builtin?: boolean }

const STORAGE_KEY = 'cloudmac.safari.bookmarks'
const BUILTIN_BOOKMARKS: Bookmark[] = [
  { id: 'builtin-5173', name: '本地预览 :5173', url: '/api/preview/5173/', builtin: true },
  { id: 'builtin-8080', name: '本地预览 :8080', url: '/api/preview/8080/', builtin: true },
  { id: 'builtin-mdn', name: 'MDN Web Docs', url: 'https://developer.mozilla.org/', builtin: true },
  { id: 'builtin-react', name: 'React 文档', url: 'https://react.dev/', builtin: true },
  { id: 'builtin-vite', name: 'Vite 文档', url: 'https://vite.dev/', builtin: true },
  { id: 'builtin-node', name: 'Node.js 文档', url: 'https://nodejs.org/docs/latest/api/', builtin: true },
]

function newId() {
  return typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : Math.random().toString(36).slice(2) + Date.now().toString(36)
}

function createTab(): Tab {
  return { id: newId(), title: '起始页', url: '', refreshKey: 0, history: [''], historyIndex: 0 }
}

const LOCAL_WITH_HOST = /^(?:https?:\/\/)?(?:localhost|127\.0\.0\.1):(\d{1,5})([/?#][^\s]*)?$/i
const LOCAL_PORT_ONLY = /^:(\d{1,5})([/?#][^\s]*)?$/
const DOMAIN_LIKE = /^(?:[a-zA-Z0-9-]+\.)+[a-zA-Z]{2,}(?::\d+)?(?:[/?#]\S*)?$/
const IPV4_LIKE = /^\d{1,3}(?:\.\d{1,3}){3}(?::\d+)?(?:[/?#]\S*)?$/

const SEARCH_ENGINES = [
  { id: 'baidu', name: '百度', url: 'https://www.baidu.com/s?wd=' },
  { id: 'bing', name: '必应', url: 'https://www.bing.com/search?q=' },
  { id: 'google', name: 'Google', url: 'https://www.google.com/search?q=' },
] as const
type EngineId = (typeof SEARCH_ENGINES)[number]['id']
const ENGINE_KEY = 'cloudmac.safari.engine'

function loadEngine(): EngineId {
  try {
    const saved = localStorage.getItem(ENGINE_KEY)
    if (saved && SEARCH_ENGINES.some((item) => item.id === saved)) return saved as EngineId
  } catch {
    /* ignore */
  }
  return 'baidu'
}

/** 地址栏归一化：:5173 / localhost:5173 → /api/preview/5173/...；域名补 https://；其余文字走内置搜索引擎。 */
export function normalizeAddress(raw: string, engine: EngineId = 'baidu'): string {
  const value = raw.trim()
  if (!value) return ''
  const match = LOCAL_WITH_HOST.exec(value) ?? LOCAL_PORT_ONLY.exec(value)
  if (match) {
    const port = Number(match[1])
    if (port >= 1024 && port <= 65535) {
      const tail = match[2] ? (match[2].startsWith('/') ? match[2] : '/' + match[2]) : '/'
      return '/api/preview/' + port + tail
    }
  }
  if (/^https?:\/\//i.test(value) || value.startsWith('/')) return value
  if (DOMAIN_LIKE.test(value) || IPV4_LIKE.test(value)) return 'https://' + value
  const template = SEARCH_ENGINES.find((item) => item.id === engine)?.url ?? SEARCH_ENGINES[0].url
  return template + encodeURIComponent(value)
}

// 外部网页经 CloudMac 同源代理加载（服务端去掉嵌套限制并注入链接拦截脚本），本地预览保持直连代理路径。
function frameSource(url: string) {
  if (!url) return ''
  if (url.startsWith('/')) return url
  return '/api/web-nav?url=' + encodeURIComponent(url)
}

function titleFor(url: string) {
  if (!url) return '起始页'
  const preview = /^\/api\/preview\/(\d+)/.exec(url)
  if (preview) return '本地预览 :' + preview[1]
  try {
    return new URL(url).hostname || url
  } catch {
    return url
  }
}

function loadCustomBookmarks(): Bookmark[] {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]')
    if (!Array.isArray(raw)) return []
    return raw
      .filter(
        (item): item is Bookmark =>
          !!item &&
          typeof item.id === 'string' &&
          typeof item.name === 'string' &&
          typeof item.url === 'string',
      )
      .map((item) => ({ id: item.id, name: item.name, url: item.url }))
  } catch {
    return []
  }
}

function StartPage({
  bookmarks,
  engine,
  onEngine,
  onOpen,
  onAdd,
  onDelete,
}: {
  bookmarks: Bookmark[]
  engine: EngineId
  onEngine: (engine: EngineId) => void
  onOpen: (url: string) => void
  onAdd: (name: string, url: string) => void
  onDelete: (id: string) => void
}) {
  const [name, setName] = useState('')
  const [address, setAddress] = useState('')
  const [error, setError] = useState('')
  function submit(event: FormEvent) {
    event.preventDefault()
    const url = normalizeAddress(address, engine)
    if (!url) {
      setError('请输入书签地址')
      return
    }
    setError('')
    onAdd(name.trim() || titleFor(url), url)
    setName('')
    setAddress('')
  }
  return (
    <div className="safari-start">
      <div className="safari-start-inner">
        <div className="safari-start-head">
          <span className="safari-start-logo">
            <Compass size={22} />
          </span>
          <div>
            <h2>起始页</h2>
            <p>快速打开本地端口预览与常用文档</p>
          </div>
          <label className="safari-engine">
            搜索引擎
            <select
              aria-label="搜索引擎"
              value={engine}
              onChange={(e) => onEngine(e.target.value as EngineId)}
            >
              {SEARCH_ENGINES.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
          </label>
        </div>
        <h3>书签</h3>
        <div className="safari-bookmarks">
          {bookmarks.map((bookmark) => (
            <div className="safari-bookmark" key={bookmark.id}>
              <button
                type="button"
                className="safari-bookmark-open"
                onClick={() => onOpen(bookmark.url)}
                title={bookmark.url}
              >
                <span className="safari-bookmark-icon">
                  {bookmark.url.startsWith('/api/preview/') ? (
                    <Layers size={17} />
                  ) : (
                    <Globe size={17} />
                  )}
                </span>
                <span className="safari-bookmark-text">
                  <strong>{bookmark.name}</strong>
                  <small>{bookmark.url}</small>
                </span>
              </button>
              {!bookmark.builtin && (
                <button
                  type="button"
                  className="safari-bookmark-del"
                  aria-label={'删除书签 ' + bookmark.name}
                  onClick={() => onDelete(bookmark.id)}
                >
                  <Trash2 size={15} />
                </button>
              )}
            </div>
          ))}
        </div>
        <form className="safari-add" onSubmit={submit}>
          <input
            aria-label="书签名称"
            placeholder="书签名称（可选）"
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={60}
            spellCheck={false}
          />
          <input
            aria-label="书签地址"
            placeholder="地址，如 :3000 或 https://example.com"
            value={address}
            onChange={(e) => {
              setAddress(e.target.value)
              setError('')
            }}
            spellCheck={false}
            autoComplete="off"
            autoCapitalize="off"
          />
          <button type="submit">
            <BookmarkPlus size={16} />
            添加书签
          </button>
        </form>
        {error && (
          <p className="safari-add-error" role="alert">
            {error}
          </p>
        )}
      </div>
    </div>
  )
}

export default function Safari() {
  const [tabs, setTabs] = useState<Tab[]>(() => [createTab()])
  const [activeId, setActiveId] = useState(() => tabs[0].id)
  const [draft, setDraft] = useState('')
  const [tabsOpen, setTabsOpen] = useState(false)
  const [customBookmarks, setCustomBookmarks] = useState<Bookmark[]>(loadCustomBookmarks)
  const [engine, setEngine] = useState<EngineId>(loadEngine)
  const iframeRef = useRef<HTMLIFrameElement | null>(null)

  const active = tabs.find((tab) => tab.id === activeId) ?? tabs[0]
  const activeIndex = Math.max(
    0,
    tabs.findIndex((tab) => tab.id === active.id),
  )
  const canBack = active.historyIndex > 0
  const canForward = active.historyIndex < active.history.length - 1

  useEffect(() => {
    setDraft(active.url)
  }, [active.id, active.url])

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(customBookmarks))
    } catch {
      /* 隐私模式或配额不足时忽略持久化失败 */
    }
  }, [customBookmarks])

  useEffect(() => {
    try {
      localStorage.setItem(ENGINE_KEY, engine)
    } catch {
      /* ignore */
    }
  }, [engine])

  // 被代理页面加载后通过 postMessage 回传真实标题（沙箱里无法直接读 contentDocument.title）。
  useEffect(() => {
    function onMessage(event: MessageEvent) {
      if (!iframeRef.current || event.source !== iframeRef.current.contentWindow) return
      const data = event.data as { type?: string; title?: string } | null
      if (!data || data.type !== 'cloudmac-webnav' || typeof data.title !== 'string') return
      const title = data.title.trim()
      if (!title) return
      patchTab(activeId, (tab) => (tab.title === title ? tab : { ...tab, title }))
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [activeId])

  const bookmarks = useMemo(
    () => [...BUILTIN_BOOKMARKS, ...customBookmarks],
    [customBookmarks],
  )

  function patchTab(id: string, changes: Partial<Tab> | ((tab: Tab) => Tab)) {
    setTabs((old) =>
      old.map((tab) =>
        tab.id === id ? (typeof changes === 'function' ? changes(tab) : { ...tab, ...changes }) : tab,
      ),
    )
  }

  function navigateTo(id: string, rawTarget: string, alreadyNormalized = false) {
    const target = alreadyNormalized ? rawTarget.trim() : normalizeAddress(rawTarget, engine)
    patchTab(id, (tab) => {
      if (target === tab.url) return { ...tab, refreshKey: tab.refreshKey + 1 }
      const history = [...tab.history.slice(0, tab.historyIndex + 1), target]
      return {
        ...tab,
        url: target,
        title: titleFor(target),
        history,
        historyIndex: history.length - 1,
      }
    })
  }

  function addTab() {
    const tab = createTab()
    setTabs((old) => [...old, tab])
    setActiveId(tab.id)
    setTabsOpen(false)
  }

  function closeTab(id: string) {
    if (tabs.length <= 1) return
    const index = tabs.findIndex((tab) => tab.id === id)
    const next = tabs.filter((tab) => tab.id !== id)
    setTabs(next)
    if (id === activeId) setActiveId(next[Math.min(index, next.length - 1)].id)
  }

  function step(delta: -1 | 1) {
    patchTab(active.id, (tab) => {
      const index = tab.historyIndex + delta
      if (index < 0 || index >= tab.history.length) return tab
      const url = tab.history[index]
      return { ...tab, url, title: titleFor(url), historyIndex: index }
    })
  }

  function addBookmark(name: string, url: string) {
    setCustomBookmarks((old) => [{ id: 'custom-' + newId(), name, url }, ...old])
  }

  function openExternal() {
    if (!active.url) return
    const target = active.url.startsWith('/') ? window.location.origin + active.url : active.url
    window.open(target, '_blank', 'noopener,noreferrer')
  }

  return (
    <div className="safari h-full">
      <div className="safari-bar">
        <div className="safari-tabs" role="tablist" aria-label="标签页">
          {tabs.map((tab) => (
            <div
              key={tab.id}
              role="tab"
              tabIndex={0}
              aria-selected={tab.id === active.id}
              className={'safari-tab' + (tab.id === active.id ? ' is-active' : '')}
              title={tab.title + (tab.url ? ' — ' + tab.url : '')}
              onClick={() => setActiveId(tab.id)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault()
                  setActiveId(tab.id)
                }
              }}
            >
              <span className="safari-tab-title">{tab.title}</span>
              <button
                type="button"
                className="safari-tab-close"
                aria-label={'关闭标签页 ' + tab.title}
                disabled={tabs.length === 1}
                onClick={(e) => {
                  e.stopPropagation()
                  closeTab(tab.id)
                }}
              >
                <X size={13} />
              </button>
            </div>
          ))}
          <button
            type="button"
            className="safari-tab-new"
            title="新建标签页"
            aria-label="新建标签页"
            onClick={addTab}
          >
            <Plus size={16} />
          </button>
        </div>
        <button
          type="button"
          className="safari-tabs-toggle"
          aria-label={'切换标签页，当前第 ' + (activeIndex + 1) + ' 个，共 ' + tabs.length + ' 个'}
          aria-expanded={tabsOpen}
          onClick={() => setTabsOpen((v) => !v)}
        >
          <Layers size={16} />
          <span>
            {activeIndex + 1}/{tabs.length}
          </span>
        </button>
        <div className="safari-nav">
          <button type="button" title="后退" aria-label="后退" disabled={!canBack} onClick={() => step(-1)}>
            <ArrowLeft size={18} />
          </button>
          <button
            type="button"
            title="前进"
            aria-label="前进"
            disabled={!canForward}
            onClick={() => step(1)}
          >
            <ArrowRight size={18} />
          </button>
          <button
            type="button"
            title="刷新"
            aria-label="刷新"
            onClick={() => patchTab(active.id, (tab) => ({ ...tab, refreshKey: tab.refreshKey + 1 }))}
          >
            <RotateCw size={17} />
          </button>
          <form
            className="safari-address"
            onSubmit={(e) => {
              e.preventDefault()
              navigateTo(active.id, draft)
            }}
          >
            <Globe size={15} className="safari-address-icon" />
            <input
              aria-label="地址"
              inputMode="url"
              placeholder="输入网址或搜索内容，如 :5173 / 天气"
              value={draft}
              spellCheck={false}
              autoCapitalize="off"
              autoCorrect="off"
              autoComplete="off"
              onChange={(e) => setDraft(e.target.value)}
              onFocus={(e) => e.currentTarget.select()}
            />
          </form>
          <button
            type="button"
            title="在外部新标签页打开"
            aria-label="在外部新标签页打开"
            disabled={!active.url}
            onClick={openExternal}
          >
            <ExternalLink size={17} />
          </button>
        </div>
      </div>
      {tabsOpen && (
        <div className="safari-tab-panel" role="menu" aria-label="标签页列表">
          {tabs.map((tab) => (
            <div className={'safari-tab-row' + (tab.id === active.id ? ' is-active' : '')} key={tab.id}>
              <button
                type="button"
                className="safari-tab-row-open"
                onClick={() => {
                  setActiveId(tab.id)
                  setTabsOpen(false)
                }}
              >
                <strong>{tab.title}</strong>
                <small>{tab.url || '起始页'}</small>
              </button>
              <button
                type="button"
                className="safari-tab-row-close"
                aria-label={'关闭标签页 ' + tab.title}
                disabled={tabs.length === 1}
                onClick={() => closeTab(tab.id)}
              >
                <X size={15} />
              </button>
            </div>
          ))}
          <button type="button" className="safari-tab-row-new" onClick={addTab}>
            <Plus size={16} />
            新建标签页
          </button>
        </div>
      )}
      <div className="safari-view">
        {active.url === '' ? (
          <StartPage
            bookmarks={bookmarks}
            engine={engine}
            onEngine={setEngine}
            onOpen={(url) => navigateTo(active.id, url, true)}
            onAdd={addBookmark}
            onDelete={(id) => setCustomBookmarks((old) => old.filter((item) => item.id !== id))}
          />
        ) : (
          <div className="safari-page">
            {/^https?:\/\//i.test(active.url) && (
              <p className="safari-tip">
                <Globe size={12} />
                外部页面经 CloudMac 代理加载；需要登录或安全验证的站点可能显示不全，可点右上角
                <ExternalLink size={12} />
                在新标签页打开。
              </p>
            )}
            <iframe
              key={active.id + ':' + active.refreshKey}
              ref={iframeRef}
              className="safari-frame"
              src={frameSource(active.url)}
              sandbox={
                active.url.startsWith('/') ? undefined : 'allow-scripts allow-forms allow-modals'
              }
              title={active.title}
              onLoad={(e) => {
                try {
                  const title = e.currentTarget.contentDocument?.title?.trim()
                  if (title) patchTab(active.id, (tab) => (tab.title === title ? tab : { ...tab, title }))
                } catch {
                  /* 沙箱页面读不到标题，由代理页 postMessage 回传 */
                }
              }}
            />
          </div>
        )}
      </div>
    </div>
  )
}

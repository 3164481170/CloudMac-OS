import { useEffect, useRef, useState } from 'react'
import Markdown from 'react-markdown'
import { SquarePen, Trash2, ChevronLeft, Eye, Columns2, PenLine } from 'lucide-react'
import type { NoteItem, Update } from '@cloudmac/shared'
import { api } from '../../api'
type Draft = { value: NoteItem; saving: boolean; timer?: number; error?: string }
export default function Notes() {
  const [notes, set] = useState<NoteItem[]>([]),
    [id, choose] = useState(''),
    [query, search] = useState(''),
    [mode, view] = useState('edit')
  const [list, toggle] = useState(true)
  const drafts = useRef(new Map<string, Draft>()).current
  const selected = notes.find((n) => n.id === id)
  const pending = drafts.get(id)
  const version = useRef(0)
  function merge(note: NoteItem) {
    set((old) =>
      old.some((n) => n.id === note.id && n.updatedAt > note.updatedAt)
        ? old
        : [note, ...old.filter((n) => n.id !== note.id)],
    )
  }
  async function save(d: Draft) {
    if (d.saving || !drafts.has(d.value.id)) return
    d.saving = true
    const snapshot = d.value
    try {
      const saved = await api<NoteItem>('notes/' + snapshot.id, snapshot, 'PUT')
      d.saving = false
      if (!drafts.has(snapshot.id)) return
      if (d.value === snapshot) {
        drafts.delete(snapshot.id)
        merge(saved)
      } else {
        d.value = { ...d.value, updatedAt: saved.updatedAt }
        if (d.timer === undefined) void save(d)
      }
    } catch (e) {
      d.saving = false
      d.error = (e as Error).message
      set((old) => [...old])
    }
  }
  function edit(data: Partial<NoteItem>) {
    const draft = drafts.get(id) ?? { value: selected!, saving: false }
    draft.value = { ...draft.value, ...data }
    draft.error = undefined
    drafts.set(id, draft)
    merge(draft.value)
    clearTimeout(draft.timer)
    draft.timer = window.setTimeout(() => {
      draft.timer = undefined
      void save(draft)
    }, 800)
  }
  useEffect(() => {
    let live = true
    function sync() {
      const requested = version.current
      api<NoteItem[]>('notes')
        .then((rows) => {
          if (!live) return
          if (requested !== version.current) {
            sync()
            return
          }
          set([
            ...Array.from(drafts.values(), (d) => d.value),
            ...rows.filter((n) => !drafts.has(n.id)),
          ])
        })
        .catch((e) => alert(e.message))
    }
    function event(e: Event) {
      const data = (e as CustomEvent<Update>).detail
      version.current++
      if (data.type === 'note' && !drafts.has(data.note.id)) merge(data.note)
      if (data.type === 'delete' && !drafts.has(data.id))
        set((old) => old.filter((n) => n.id !== data.id))
    }
    const flush = () =>
      drafts.forEach((d) => {
        clearTimeout(d.timer)
        d.timer = undefined
        void save(d)
      })
    const warn = (e: BeforeUnloadEvent) => {
      if (drafts.size) {
        flush()
        e.preventDefault()
        e.returnValue = true
      }
    }
    window.addEventListener('notes', event)
    window.addEventListener('refresh-notes', sync)
    window.addEventListener('beforeunload', warn)
    sync()
    return () => {
      live = false
      flush()
      window.removeEventListener('notes', event)
      window.removeEventListener('refresh-notes', sync)
      window.removeEventListener('beforeunload', warn)
    }
  }, [])
  async function create() {
    try {
      const n = await api<NoteItem>('notes', {})
      merge(n)
      choose(n.id)
      toggle(false)
      search('')
      view('edit')
    } catch (e) {
      alert((e as Error).message)
    }
  }
  async function remove() {
    if (!confirm('删除这条备忘录？')) return
    try {
      await api('notes/' + id, undefined, 'DELETE')
      drafts.delete(id)
      set((old) => old.filter((n) => n.id !== id))
      choose('')
      toggle(true)
    } catch (e) {
      alert((e as Error).message)
    }
  }
  return (
    <main className={'app-layout notes ' + (list || !selected ? 'listing' : 'editing')}>
      <aside>
        <div className="tools">
          <strong className="flex-1">备忘录</strong>
          <button title="新建备忘录" onClick={create}>
            <SquarePen />
          </button>
        </div>
        <input
          placeholder="搜索标题"
          className="bg-zinc-500/10 p-2 rounded-lg w-full my-2"
          value={query}
          onChange={(e) => search(e.target.value)}
        />
        {notes
          .filter((n) => n.title.toLowerCase().includes(query.toLowerCase()))
          .map((n) => (
            <button
              key={n.id}
              className={id === n.id ? 'bg-amber-400/30' : ''}
              onClick={() => {
                choose(n.id)
                toggle(false)
              }}
            >
              <span className="truncate text-left">
                <b>{n.title || '无标题'}</b>
                <br />
                <small className="opacity-60">
                  {new Date(n.updatedAt).toLocaleDateString()}　{n.content.slice(0, 32)}
                </small>
              </span>
            </button>
          ))}
        {!notes.length && <button onClick={create}>＋ 新建备忘录</button>}
      </aside>
      <section className="flex flex-1 min-w-0 flex-col">
        {!selected ? (
          <button className="m-auto text-amber-600" onClick={create}>
            ＋ 新建备忘录
          </button>
        ) : (
          <>
            <div className="tools overflow-auto">
              <button className="return" title="返回列表" onClick={() => toggle(true)}>
                <ChevronLeft />
                返回列表
              </button>
              <small role="status" className="flex-1 text-zinc-500 whitespace-nowrap">
                {pending ? (pending.error ? '保存失败' : '保存中...') : '已保存'}
              </small>
              {(
                [
                  ['edit', '编辑', PenLine],
                  ['split', '分栏', Columns2],
                  ['preview', '预览', Eye],
                ] as const
              ).map(([key, name, Icon]) => (
                <button
                  title={name}
                  aria-pressed={mode === key}
                  className={mode === key ? 'text-amber-500' : ''}
                  key={key}
                  onClick={() => view(key)}
                >
                  <Icon />
                </button>
              ))}
              <button title="删除备忘录" onClick={remove}>
                <Trash2 />
              </button>
            </div>
            {pending?.error && (
              <p className="text-red-500 px-3">
                {pending.error} <button onClick={() => save(pending)}>重试</button>
              </p>
            )}
            <input
              className="text-xl font-bold p-4 outline-none bg-transparent"
              placeholder="标题"
              maxLength={200}
              value={selected.title}
              onChange={(e) => edit({ title: e.target.value })}
            />
            <div className="flex-1 flex min-h-0">
              {mode !== 'preview' && (
                <textarea
                  maxLength={200000}
                  placeholder="用 Markdown 记录…"
                  className="outline-none bg-transparent resize-none p-4 flex-1 min-w-0 leading-7"
                  value={selected.content}
                  onChange={(e) => edit({ content: e.target.value })}
                />
              )}
              {mode !== 'edit' && (
                <div className="markdown p-4 flex-1 min-w-0 overflow-auto bg-zinc-500/5">
                  <Markdown skipHtml components={{ img: () => null }}>
                    {selected.content}
                  </Markdown>
                </div>
              )}
            </div>
          </>
        )}
      </section>
    </main>
  )
}

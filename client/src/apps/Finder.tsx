import { useEffect, useState, useRef } from 'react'
import {
  Folder,
  FileText,
  ChevronRight,
  FolderPlus,
  Upload,
  RefreshCw,
  Ellipsis,
  Download,
  Trash2,
  Pencil,
  X,
  HardDrive,
  ArrowLeft,
} from 'lucide-react'
import Markdown from 'react-markdown'
import type { FileItem } from '@cloudmac/shared'
import { api, request } from '../api'
const label = (size: number) =>
  size >= 1048576
    ? (size / 1048576).toFixed(1) + ' MB'
    : size > 1023
      ? Math.ceil(size / 1024) + ' KB'
      : size + ' B'
function glyph(entry: FileItem) {
  return entry.type === 'directory' ? (
    <Folder className="text-sky-500" fill="#70ccfa" />
  ) : (
    <FileText className="text-slate-400" />
  )
}
export default function Finder() {
  const [path, go] = useState(''),
    [entries, set] = useState<FileItem[]>([]),
    [dirs, sidebar] = useState<FileItem[]>([])
  const [item, select] = useState<FileItem>(),
    [preview, show] = useState(''),
    [busy, loading] = useState(false),
    [revision, refresh] = useState(0)
  const picker = useRef<HTMLInputElement>(null)
  const parts = path ? path.split('/') : []
  const query = (name: string) => new URLSearchParams({ path, name }).toString()
  const download = (name: string) =>
    '/api/files/download?path=' + encodeURIComponent([...parts, name].join('/'))
  const reload = () => refresh((n) => n + 1)
  useEffect(() => {
    let live = true
    set([])
    api<FileItem[]>('files/list?path=' + encodeURIComponent(path))
      .then((list) => {
        if (!live) return
        list.sort(
          (a, b) =>
            Number(b.type === 'directory') - Number(a.type === 'directory') ||
            a.name.localeCompare(b.name),
        )
        set(list)
        if (!path) sidebar(list.filter((e) => e.type === 'directory'))
      })
      .catch((e) => {
        alert(e.message)
        go('')
      })
    return () => {
      live = false
    }
  }, [path, revision])
  useEffect(() => {
    show('')
    if (!item || item.type === 'directory') return
    const img = /\.(png|jpe?g|webp|gif|avif)$/i.test(item.name)
    if (
      item.size > (img ? 20 : 2) * 1024 * 1024 ||
      (!img && !/\.(md|markdown|txt|json|csv|log|ts|js|py|css|html|yaml|yml|sh)$/i.test(item.name))
    )
      return
    let live = true,
      url = ''
    request(download(item.name))
      .then(async (r) => {
        if (!r.ok) throw Error('无法打开文件')
        const data = img ? await r.blob() : await r.text()
        if (live) show(typeof data === 'string' ? data : (url = URL.createObjectURL(data)))
      })
      .catch((e) => alert(e.message))
    return () => {
      live = false
      if (url) URL.revokeObjectURL(url)
    }
  }, [item])
  async function action(action: string) {
    const name = action === 'mkdir' ? prompt('新建文件夹名称') : item?.name
    if (!name) return
    const to = action === 'rename' ? prompt('新名称', name) : undefined
    if (
      (action === 'rename' && !to) ||
      (action === 'delete' &&
        !confirm(
          '永久删除 “' + name + '”' + (item?.type === 'directory' ? ' 及其全部内容' : '') + '？',
        ))
    )
      return
    try {
      const oldPath = [...parts, name].join('/')
      if (action === 'mkdir') await api('files/mkdir', { path, name })
      else if (action === 'rename')
        await api('files/rename', { oldPath, newPath: [...parts, to].join('/') }, 'PATCH')
      else await api('files', { path: oldPath }, 'DELETE')
      select(undefined)
      reload()
    } catch (e) {
      alert((e as Error).message)
    }
  }
  async function upload(files: File[]) {
    loading(true)
    try {
      for (const file of files) {
        const form = new FormData()
        form.append('file', file)
        await api('files/upload?' + query(file.name), form)
      }
    } catch (e) {
      alert((e as Error).message)
    } finally {
      loading(false)
      reload()
    }
  }
  return (
    <main
      className="app-layout finder"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault()
        upload(Array.from(e.dataTransfer.files))
      }}
    >
      <aside>
        <strong>常用位置</strong>
        <button onClick={() => go('')}>
          <HardDrive />
          云盘
        </button>
        {dirs.map((d) => (
          <button key={d.name} onClick={() => go(d.name)}>
            {glyph(d)}
            <span className="truncate">{d.name}</span>
          </button>
        ))}
      </aside>
      <section className="flex-1 min-w-0 flex flex-col">
        <div className="tools">
          <button title="上一级" disabled={!path} onClick={() => go(parts.slice(0, -1).join('/'))}>
            <ArrowLeft />
          </button>
          <div className="flex flex-1 overflow-auto items-center">
            {['云盘', ...parts].map((p, i) => (
              <button key={i} onClick={() => go(parts.slice(0, i).join('/'))}>
                {i > 0 && <ChevronRight />}
                {p}
              </button>
            ))}
          </div>
          <button title="刷新" onClick={reload}>
            <RefreshCw />
          </button>
          <button title="新建文件夹" onClick={() => action('mkdir')}>
            <FolderPlus />
          </button>
          <button title="上传" disabled={busy} onClick={() => picker.current?.click()}>
            <Upload />
          </button>
          <input
            hidden
            multiple
            type="file"
            ref={picker}
            onChange={(e) => {
              upload(Array.from(e.target.files || []))
              e.target.value = ''
            }}
          />
        </div>
        <div className="overflow-auto flex-1 p-2">
          {!entries.length && (
            <p className="text-center mt-16 text-zinc-500">文件夹为空，可上传文件</p>
          )}
          {entries.map((e) => (
            <div
              key={e.name}
              className="flex items-center rounded-lg hover:bg-sky-400/10 gap-2 px-2"
            >
              <button
                className="flex flex-1 gap-3 min-w-0 items-center py-3"
                onClick={() =>
                  e.type === 'directory' ? go([...parts, e.name].join('/')) : select(e)
                }
              >
                {glyph(e)}
                <span className="truncate">{e.name}</span>
              </button>
              <small className="opacity-60">
                {e.type === 'directory' ? '文件夹' : label(e.size)}
              </small>
              <button className="p-2" title="更多操作" onClick={() => select(e)}>
                <Ellipsis />
              </button>
            </div>
          ))}
        </div>
        <div className="text-center text-xs opacity-60 p-2">
          {busy ? '上传中…' : entries.length + ' 个项目'}
        </div>
      </section>
      {item && (
        <div className="absolute inset-0 flex flex-col bg-white dark:bg-zinc-900">
          <div className="tools">
            <button title="关闭预览" onClick={() => select(undefined)}>
              <X />
            </button>
            <b className="truncate flex-1">{item.name}</b>
            {item.type !== 'directory' && (
              <a title="下载" href={download(item.name)} download={item.name}>
                <Download />
              </a>
            )}
            <button title="重命名" onClick={() => action('rename')}>
              <Pencil />
            </button>
            <button title="删除" onClick={() => action('delete')}>
              <Trash2 />
            </button>
          </div>
          <div className="overflow-auto p-5 markdown">
            {!preview ? (
              <p>{item.type === 'directory' ? '删除将包含文件夹内的所有内容' : '暂无预览'}</p>
            ) : /\.(png|jpe?g|webp|gif|avif)$/i.test(item.name) ? (
              <img className="mx-auto" src={preview} />
            ) : /\.m(arkdown|d)$/i.test(item.name) ? (
              <Markdown skipHtml components={{ img: () => null }}>
                {preview}
              </Markdown>
            ) : (
              <pre>{preview}</pre>
            )}
          </div>
        </div>
      )}
    </main>
  )
}

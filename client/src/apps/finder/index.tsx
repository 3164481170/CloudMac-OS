import { useEffect, useRef, useState, type MouseEvent } from 'react'
import {
  ArrowLeft,
  ChevronRight,
  Folder,
  FileText,
  Image,
  Ellipsis,
  Download,
  FolderPlus,
  HardDrive,
  Upload,
  Pencil,
  Trash2,
  LayoutGrid,
  List,
  RefreshCw,
  FolderOpen,
} from 'lucide-react'
import type { FileItem } from '@cloudmac/shared'
import { api, uploadFile } from '../../api'
import { download, imagePattern, Preview } from './Preview'
import './finder.css'

function glyph(entry: FileItem) {
  if (entry.type === 'directory') return <Folder className="text-sky-500" fill="#70ccfa" />
  return imagePattern.test(entry.name) ? (
    <Image className="text-teal-500" />
  ) : (
    <FileText className="text-slate-400" />
  )
}
function size(n: number) {
  if (n < 1024) return n + ' B'
  if (n < 1048576) return Math.ceil(n / 1024) + ' KB'
  return (n / 1048576).toFixed(1) + ' MB'
}
type Menu = { x: number; y: number; item: FileItem }
export default function Finder({ revealPath }: { revealPath?: string }) {
  const [path, go] = useState(revealPath?.split('/').slice(0, -1).join('/') ?? ''),
    [entries, set] = useState<FileItem[]>([]),
    [dirs, sidebar] = useState<FileItem[]>([])
  const [grid, view] = useState(false),
    [preview, show] = useState<FileItem>(),
    [menu, options] = useState<Menu>()
  const [busy, loading] = useState(true),
    [drag, highlight] = useState(false),
    [revision, refresh] = useState(0)
  const [progress, report] = useState<{ label: string; percent: number }>()
  const root = useRef<HTMLElement>(null),
    picker = useRef<HTMLInputElement>(null),
    crumbs = useRef<HTMLDivElement>(null)
  const selected = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!busy) selected.current?.scrollIntoView({ block: 'nearest' })
  }, [busy])
  const parts = path ? path.split('/') : []
  const reload = () => refresh((n) => n + 1)
  useEffect(() => {
    let live = true
    loading(true)
    crumbs.current?.scrollTo({ left: crumbs.current.scrollWidth })
    api<FileItem[]>('files/list?path=' + encodeURIComponent(path))
      .then((list) => {
        if (!live) return
        set(list)
        if (!path) sidebar(list.filter((d) => d.type === 'directory'))
      })
      .catch((e) => {
        if (live) {
          alert(e.message)
          set([])
          go('')
        }
      })
      .finally(() => {
        if (live) loading(false)
      })
    return () => {
      live = false
    }
  }, [path, revision])
  function open(item: FileItem) {
    options(undefined)
    if (item.type === 'directory') go(item.path)
    else show(item)
  }
  function context(e: MouseEvent, item: FileItem) {
    e.preventDefault()
    const rect = root.current!.getBoundingClientRect()
    options({
      item,
      x: Math.max(4, Math.min(rect.width - 184, e.clientX - rect.left)),
      y: Math.max(4, Math.min(rect.height - 204, e.clientY - rect.top)),
    })
  }
  async function action(kind: 'mkdir' | 'rename' | 'delete') {
    const item = menu?.item
    options(undefined)
    try {
      if (kind === 'mkdir') {
        const name = prompt('新建文件夹名称')
        if (!name) return
        await api('files/mkdir', { path, name })
      } else if (item && kind === 'rename') {
        const name = prompt('新名称', item.name)
        if (!name || name === item.name) return
        if (/[\\/]/.test(name)) throw Error('名称不能包含路径分隔符')
        await api(
          'files/rename',
          { oldPath: item.path, newPath: [...parts, name].join('/') },
          'PATCH',
        )
      } else if (item) {
        if (
          !confirm(
            '永久删除“' +
              item.name +
              '”' +
              (item.type === 'directory' ? '及其全部内容' : '') +
              '？',
          )
        )
          return
        await api('files', { path: item.path }, 'DELETE')
      }
      reload()
    } catch (e) {
      alert((e as Error).message)
    }
  }
  async function upload(files: File[]) {
    if (!files.length || progress) return
    const failures: string[] = []
    const total = files.reduce((n, f) => n + Math.max(f.size, 1), 0)
    let done = 0
    for (const [i, file] of files.entries()) {
      const weight = Math.max(file.size, 1)
      const update = (ratio: number) =>
        report({
          label: i + 1 + '/' + files.length + ' · ' + file.name,
          percent: Math.floor(((done + weight * ratio) * 100) / total),
        })
      update(0)
      try {
        await uploadFile(path, file, update)
      } catch (e) {
        failures.push(file.name + '：' + (e as Error).message)
      }
      done += weight
    }
    report(undefined)
    reload()
    if (failures.length) alert(failures.join('\n'))
  }
  return (
    <main
      ref={root}
      className={'app-layout finder ' + (drag ? 'dropping' : '')}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          show(undefined)
          options(undefined)
        }
      }}
      onDragOver={(e) => {
        e.preventDefault()
        if (!progress) highlight(true)
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) highlight(false)
      }}
      onDrop={(e) => {
        e.preventDefault()
        highlight(false)
        void upload(Array.from(e.dataTransfer.files))
      }}
    >
      <aside>
        <strong>常用位置</strong>
        <button aria-current={!path} onClick={() => go('')}>
          <HardDrive />
          云盘
        </button>
        {dirs.map((d) => (
          <button key={d.path} aria-current={d.path === path} onClick={() => open(d)}>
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
          <div ref={crumbs} className="flex flex-1 overflow-auto items-center">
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
          <button
            className="view-mode"
            title={grid ? '列表视图' : '网格视图'}
            onClick={() => view(!grid)}
          >
            {grid ? <List /> : <LayoutGrid />}
          </button>
          <button title="新建文件夹" onClick={() => action('mkdir')}>
            <FolderPlus />
          </button>
          <button title="上传" disabled={!!progress} onClick={() => picker.current?.click()}>
            <Upload />
          </button>
          <input
            hidden
            multiple
            type="file"
            ref={picker}
            onChange={(e) => {
              void upload(Array.from(e.target.files || []))
              e.target.value = ''
            }}
          />
        </div>
        <div className="overflow-auto flex-1 p-2">
          {busy ? (
            <p className="p-4">读取中…</p>
          ) : entries.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center gap-3">
              <FolderOpen className="text-sky-400" size={48} strokeWidth={1.4} />
              <b>文件夹为空</b>
              <button
                className="text-blue-500 p-2"
                disabled={!!progress}
                onClick={() => picker.current?.click()}
              >
                上传文件
              </button>
            </div>
          ) : (
            <div className={grid ? 'files-grid' : 'files-list'}>
              {entries.map((item) => (
                <div
                  className={'file-row ' + (item.path === revealPath ? 'bg-blue-500/20' : '')}
                  ref={item.path === revealPath ? selected : undefined}
                  key={item.path}
                  onContextMenu={(e) => context(e, item)}
                >
                  <button className="file-open" title={item.name} onClick={() => open(item)}>
                    {glyph(item)}
                    <span className="truncate max-w-full">{item.name}</span>
                  </button>
                  <small className="opacity-60">
                    {item.type === 'directory' ? '文件夹' : size(item.size)}
                  </small>
                  <button
                    className="more"
                    aria-label={item.name + ' 更多操作'}
                    title="更多操作"
                    aria-haspopup="menu"
                    onClick={(e) => context(e, item)}
                  >
                    <Ellipsis size={19} />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
        <footer className="text-center text-xs p-2 border-t border-zinc-400/20">
          {progress ? (
            <div role="status" className="flex items-center gap-3">
              <span className="truncate flex-1">上传中 {progress.label}</span>
              <progress value={progress.percent} max="100" className="w-1/3" />
              {progress.percent}%
            </div>
          ) : (
            entries.length + ' 个项目'
          )}
        </footer>
      </section>
      {menu && (
        <div
          className="absolute inset-0"
          onClick={() => options(undefined)}
          onContextMenu={(e) => {
            e.preventDefault()
            options(undefined)
          }}
        >
          <div
            className="file-menu bg-white dark:bg-zinc-800"
            style={{ left: menu.x, top: menu.y }}
            role="menu"
          >
            <button autoFocus role="menuitem" onClick={() => open(menu.item)}>
              <FolderOpen />
              打开
            </button>
            <a
              role="menuitem"
              href={download(menu.item)}
              download={menu.item.name + (menu.item.type === 'directory' ? '.zip' : '')}
            >
              <Download />
              {menu.item.type === 'directory' ? '下载 ZIP' : '下载'}
            </a>
            <button role="menuitem" onClick={() => action('rename')}>
              <Pencil />
              重命名
            </button>
            <button className="text-red-500" role="menuitem" onClick={() => action('delete')}>
              <Trash2 />
              删除
            </button>
          </div>
        </div>
      )}
      {preview && <Preview item={preview} close={() => show(undefined)} />}
    </main>
  )
}

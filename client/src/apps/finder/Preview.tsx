import { useState, useEffect } from 'react'
import { Check, Copy, Download, X } from 'lucide-react'
import Markdown from 'react-markdown'
import type { FileItem } from '@cloudmac/shared'
import { request } from '../../api'

export function download(item: FileItem) {
  return '/api/files/download?path=' + encodeURIComponent(item.path)
}
export const imagePattern = /\.(png|jpe?g|webp|gif|avif|svg)$/i
const textPattern =
  /\.(md|markdown|txt|json|jsonl|csv|log|ts|tsx|js|mjs|jsx|py|css|html|xml|toml|yaml|yml|sh|go|rs|c|cpp|java|sql|ini|conf)$/i
export function Preview({ item, close }: { item: FileItem; close: () => void }) {
  const image = imagePattern.test(item.name)
  const [data, set] = useState<string>(),
    [status, info] = useState('读取中…'),
    [copied, mark] = useState(false)
  useEffect(() => {
    if (!image && !textPattern.test(item.name)) {
      info('此格式暂不支持预览，可下载后打开')
      return
    }
    const max = (image ? 20 : 2) * 1024 * 1024
    if (item.size > max) {
      info('文件较大，请下载后打开')
      return
    }
    const controller = new AbortController()
    let url = ''
    async function load() {
      const r = await request(download(item), { signal: controller.signal })
      if (!r.ok || Number(r.headers.get('Content-Length')) > max) throw Error()
      const content = image ? await r.blob() : await r.text()
      if (controller.signal.aborted) return
      if (typeof content === 'string') set(content)
      else if (/\.svg$/i.test(item.name)) {
        // Decode SVG only in an image context. Never inject markup into this origin.
        const reader = new FileReader()
        reader.onload = () => set(String(reader.result))
        reader.readAsDataURL(content)
      } else {
        url = URL.createObjectURL(content)
        set(url)
      }
    }
    load().catch(() => info('读取失败，请重新打开'))
    return () => {
      controller.abort()
      if (url) URL.revokeObjectURL(url)
    }
  }, [item, image])
  async function copy() {
    if (data === undefined) return
    try {
      if (navigator.clipboard) await navigator.clipboard.writeText(data)
      else {
        const input = document.createElement('textarea')
        input.value = data
        document.body.append(input)
        try {
          input.select()
          if (!document.execCommand('copy')) throw Error()
        } finally {
          input.remove()
        }
      }
      mark(true)
    } catch {
      alert('无法访问剪贴板，请选中文本复制')
    }
  }
  return (
    <div
      role="dialog"
      aria-label="文件预览"
      className="absolute inset-0 flex flex-col bg-white dark:bg-zinc-900"
    >
      <div className="tools">
        <button title="关闭预览" autoFocus onClick={close}>
          <X />
        </button>
        <b className="truncate flex-1">{item.name}</b>
        {!image && data !== undefined && (
          <button title="复制文本" onClick={copy}>
            {copied ? <Check /> : <Copy />}
            {copied ? '已复制' : '复制'}
          </button>
        )}
        <a title="下载" href={download(item)} download={item.name}>
          <Download />
        </a>
      </div>
      <div className="overflow-auto p-5 markdown flex-1">
        {data === undefined ? (
          <p>{status}</p>
        ) : image ? (
          <img
            alt={item.name}
            className="mx-auto max-h-full object-contain"
            src={data}
            onError={() => {
              set(undefined)
              info('图片解码失败')
            }}
          />
        ) : /\.m(arkdown|d)$/i.test(item.name) ? (
          <Markdown skipHtml components={{ img: () => null }}>
            {data}
          </Markdown>
        ) : (
          <pre>{data}</pre>
        )}
      </div>
    </div>
  )
}

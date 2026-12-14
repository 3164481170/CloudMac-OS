import { useEffect, useRef } from 'react'
import { X } from 'lucide-react'
import { appById } from '../../registry/apps'
import { useWindowStore } from '../../store/windows'
import { AppIcon } from './AppIcon'
export function Tasks({ dismiss }: { dismiss: () => void }) {
  const ref = useRef<HTMLDialogElement>(null)
  const { windows, focusWindow, closeWindow } = useWindowStore()
  useEffect(() => {
    ref.current?.showModal()
  }, [])
  return (
    <dialog
      ref={ref}
      className="tasks backdrop-blur-xl"
      aria-label="任务切换"
      onCancel={dismiss}
      onClick={(e) => {
        if (e.target === e.currentTarget) dismiss()
      }}
    >
      <div className="p-4">
        <div className="flex justify-between items-center mb-2">
          <b>运行中的应用</b>
          <button aria-label="返回" onClick={dismiss}>
            <X />
          </button>
        </div>
        {!windows.length && <p className="pb-3">暂无运行中的应用</p>}
        {windows.toReversed().map((w) => (
          <div className="flex items-center gap-4" key={w.id}>
            <button
              className="flex flex-1 items-center gap-3 py-2"
              onClick={() => {
                focusWindow(w.id)
                dismiss()
              }}
            >
              <AppIcon app={appById(w.appId)} />
              {w.title} · {w.id}
              {w.isMinimized && <small>已最小化</small>}
            </button>
            <button aria-label={'关闭' + w.title} onClick={() => closeWindow(w.id)}>
              <X size={18} />
            </button>
          </div>
        ))}
      </div>
    </dialog>
  )
}

import { motion } from 'framer-motion'
import { Rnd } from 'react-rnd'
import { Minus, Plus, X, ChevronLeft, Maximize2, Copy } from 'lucide-react'
import { appById, type Size } from '../../registry/apps'
import type { DeviceMode } from '../../hooks/useDeviceMode'
import { useWindowStore, type AppWindow } from '../../store/windows'
import { Suspense, useState } from 'react'

interface Props {
  win: AppWindow
  mode: DeviceMode
  area: Size
  active: boolean
  onTasks: () => void
}
export function MacWindow({ win, mode, area, active, onTasks }: Props) {
  const {
    focusWindow,
    updateBounds,
    toggleMinimize,
    toggleMaximize,
    closeWindow,
    openApp,
    showHome,
  } = useWindowStore()
  const { id, appId, position, size, isMaximized, isMinimized, zIndex, title } = win
  const app = appById(appId)
  const [actions, setActions] = useState<HTMLDivElement | null>(null)
  const desktop = mode === 'desktop',
    phone = mode === 'phone'
  const full = isMaximized || !desktop
  const visible = desktop ? !isMinimized : active
  const width = full ? area.width : Math.min(area.width, size.width)
  const height = full ? area.height : Math.min(area.height, size.height)
  const x = full ? 0 : Math.min(area.width - width, Math.max(0, position.x))
  const y = full ? 0 : Math.min(area.height - height, Math.max(0, position.y))
  const maximize = () => desktop && toggleMaximize(id)
  return (
    <Rnd
      size={{ width, height }}
      position={{ x, y }}
      bounds="parent"
      disableDragging={full}
      enableResizing={!full}
      dragHandleClassName="drag"
      cancel="button,input"
      minWidth={Math.min(area.width, app.minSize.width)}
      minHeight={Math.min(area.height, app.minSize.height)}
      style={{
        zIndex,
        visibility: visible ? 'visible' : 'hidden',
        pointerEvents: visible ? 'auto' : 'none',
      }}
      onPointerDownCapture={() => {
        if (!active) focusWindow(id)
      }}
      onDragStop={(_, d) => updateBounds(id, { position: { x: d.x, y: d.y } })}
      onResizeStop={(_, __, el, ___, position) =>
        updateBounds(id, { position, size: { width: el.offsetWidth, height: el.offsetHeight } })
      }
    >
      <motion.section
        className={
          'panel flex flex-col h-full bg-white dark:bg-zinc-900 dark:text-white ' +
          (active ? 'focused' : '')
        }
        aria-label={title}
        inert={!visible}
        initial={{ opacity: 0, scale: desktop ? 0.9 : 1, x: phone ? '100%' : 0 }}
        animate={{
          opacity: visible ? 1 : 0,
          scale: visible || !desktop ? 1 : 0.85,
          x: phone && !visible ? '100%' : 0,
        }}
        transition={{ duration: 0.24, ease: 'easeOut' }}
      >
        <div
          className="drag flex items-center shrink-0 justify-between bg-zinc-100 dark:bg-zinc-800"
          onDoubleClick={(e) => {
            if (e.target === e.currentTarget) maximize()
          }}
        >
          {desktop ? (
            <div className="lights flex">
              <button title="关闭" onClick={() => closeWindow(id)}>
                <X />
              </button>
              <button title="最小化" onClick={() => toggleMinimize(id)}>
                <Minus />
              </button>
              <button title="最大化或还原" onClick={maximize}>
                <Maximize2 />
              </button>
            </div>
          ) : (
            <button onClick={showHome}>
              <ChevronLeft />
              主屏
            </button>
          )}
          <b
            className={
              appId === 'deepseek' && !desktop
                ? 'hidden min-[440px]:block'
                : 'absolute left-1/2 -translate-x-1/2 pointer-events-none'
            }
          >
            {title}
          </b>
          <div className="flex">
            <div ref={setActions} className="flex items-center" />
            {app.allowMultiple && (
              <button title="新窗口" onClick={() => openApp(appId, true)}>
                <Plus size={19} />
              </button>
            )}
            {!desktop && (
              <button title="关闭" onClick={() => closeWindow(id)}>
                <X size={20} />
              </button>
            )}
          </div>
        </div>
        <div className="flex-1 min-h-0 overflow-hidden">
          <Suspense fallback={<p className="p-5">正在载入…</p>}>
            <app.component revealPath={win.revealPath} actions={actions} />
          </Suspense>
        </div>
        {phone && (
          <div className="flex justify-center relative items-center h-11 shrink-0">
            <button className="px-8 py-4" aria-label="主屏幕" onClick={showHome}>
              <div className="w-28 h-1 rounded bg-current" />
            </button>
            <button aria-label="切换任务" className="absolute right-2 p-3" onClick={onTasks}>
              <Copy size={19} />
            </button>
          </div>
        )}
      </motion.section>
    </Rnd>
  )
}

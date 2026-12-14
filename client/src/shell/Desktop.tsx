import { Suspense, useState } from 'react'
import { motion } from 'framer-motion'
import { Rnd } from 'react-rnd'
import { Minus, Plus, X, PanelsTopLeft, ChevronLeft, Maximize2, Copy } from 'lucide-react'
import { apps, type App } from '../registry/apps'
import { useSystem } from '../store/system'
import type { useDeviceMode } from '../hooks/useDeviceMode'
function Icon({ app }: { app: App }) {
  return (
    <span className="app-icon" style={{ background: app.color }}>
      <app.icon size="63%" strokeWidth={1.7} />
    </span>
  )
}
export default function Desktop({ screen }: { screen: ReturnType<typeof useDeviceMode> }) {
  const { windows, home, open, focus, close, change } = useSystem()
  const [tasks, show] = useState(false)
  const desktop = screen.mode === 'desktop',
    phone = screen.mode === 'phone'
  const active = home ? undefined : windows.findLast((w) => !w.hidden)
  const goHome = () => {
    useSystem.setState({ home: true })
    show(false)
  }
  const dock = !phone || !active
  const H = Math.max(100, screen.height - (desktop ? 36 : 44) - (phone ? 0 : desktop ? 94 : 112))
  return (
    <>
      {(!desktop || !active) && (
        <div className={'grid-launch ' + (desktop ? 'shortcuts' : '')}>
          {apps.map((app) => (
            <button key={app.id} onClick={() => open(app)}>
              <Icon app={app} />
              {app.name}
            </button>
          ))}
        </div>
      )}
      <div className="relative pointer-events-none" style={{ height: H }}>
        {windows.map((w, i) => {
          const full = w.max || !desktop,
            visible = desktop ? !w.hidden : active === w
          const width = full ? screen.width : Math.min(screen.width, w.width),
            height = full ? H : Math.min(H, w.height)
          const x = full ? 0 : Math.min(screen.width - width, Math.max(0, w.x)),
            y = full ? 0 : Math.min(H - height, Math.max(0, w.y))
          const hide = () => change(w.id, { hidden: true })
          const maximize = () => desktop && change(w.id, { max: !w.max })
          const App = w.app.component
          return (
            <Rnd
              key={w.id}
              size={{ width, height }}
              position={{ x, y }}
              bounds="parent"
              disableDragging={full}
              enableResizing={!full}
              dragHandleClassName="drag"
              cancel="button,input"
              minWidth={Math.min(screen.width, w.app.minSize.width)}
              minHeight={Math.min(H, w.app.minSize.height)}
              style={{
                zIndex: i + 1,
                visibility: visible ? 'visible' : 'hidden',
                pointerEvents: visible ? 'auto' : 'none',
              }}
              onPointerDownCapture={() => {
                if (w !== active) focus(w.id)
              }}
              onDragStop={(_, d) => change(w.id, { x: d.x, y: d.y })}
              onResizeStop={(_, __, el, ___, p) =>
                change(w.id, { ...p, width: el.offsetWidth, height: el.offsetHeight })
              }
            >
              <motion.section
                className="panel flex flex-col h-full bg-white dark:bg-zinc-900 dark:text-white"
                initial={{ opacity: 0, scale: desktop ? 0.88 : 1, x: phone ? '100%' : 0 }}
                animate={{ opacity: visible ? 1 : 0, scale: 1, x: 0 }}
                transition={{ duration: 0.22 }}
              >
                <div
                  className="drag flex items-center shrink-0 justify-between bg-zinc-100 dark:bg-zinc-800"
                  onDoubleClick={maximize}
                >
                  {desktop ? (
                    <div className="lights flex">
                      <button title="关闭" onClick={() => close(w.id)}>
                        <X />
                      </button>
                      <button title="最小化" onClick={hide}>
                        <Minus />
                      </button>
                      <button title="最大化或还原" onClick={maximize}>
                        <Maximize2 />
                      </button>
                    </div>
                  ) : (
                    <button onClick={goHome}>
                      <ChevronLeft />
                      主屏
                    </button>
                  )}
                  <b className="absolute left-1/2 -translate-x-1/2 pointer-events-none">
                    {w.app.name}
                  </b>
                  <div className="flex">
                    {w.app.allowMultiple && (
                      <button title="新窗口" onClick={() => open(w.app, true)}>
                        <Plus size={19} />
                      </button>
                    )}
                    {!desktop && (
                      <button title="关闭" onClick={() => close(w.id)}>
                        <X size={20} />
                      </button>
                    )}
                  </div>
                </div>
                <div className="flex-1 min-h-0 overflow-hidden">
                  <Suspense fallback={<p className="p-4">正在载入…</p>}>
                    <App />
                  </Suspense>
                </div>
                {phone && (
                  <div className="flex justify-center relative items-center h-11 shrink-0">
                    <button className="px-8 py-4" aria-label="主屏幕" onClick={goHome}>
                      <div className="w-28 h-1 rounded bg-current" />
                    </button>
                    <button
                      aria-label="切换任务"
                      className="absolute right-3 p-2"
                      onClick={() => show(true)}
                    >
                      <Copy size={18} />
                    </button>
                  </div>
                )}
              </motion.section>
            </Rnd>
          )
        })}
      </div>
      {dock && (
        <nav className="dock flex items-center backdrop-blur-2xl">
          {apps.map((app) => (
            <motion.button
              key={app.id}
              title={app.name}
              aria-label={app.name}
              whileHover={desktop ? { scale: 1.27, y: -10 } : {}}
              whileTap={{ scale: 0.9 }}
              onClick={() => open(app)}
            >
              <Icon app={app} />
              {windows.some((w) => w.app === app) && <i />}
            </motion.button>
          ))}
          <button title="任务切换" className="tasks-btn" onClick={() => show(!tasks)}>
            <PanelsTopLeft />
          </button>
        </nav>
      )}
      {tasks && (
        <div className="overlay" onClick={() => show(false)}>
          <div className="tasks backdrop-blur-xl" onClick={(e) => e.stopPropagation()}>
            <div className="flex justify-between items-center mb-3">
              <b>运行中的应用</b>
              <button onClick={() => show(false)}>
                <X />
              </button>
            </div>
            {!windows.length && <p>暂无运行中的应用</p>}
            {windows.map((w) => (
              <div className="flex items-center gap-4" key={w.id}>
                <button
                  className="flex flex-1 items-center gap-3 py-2"
                  onClick={() => {
                    focus(w.id)
                    show(false)
                  }}
                >
                  <Icon app={w.app} />
                  {w.app.name} · {w.id}
                </button>
                <button aria-label="关闭" onClick={() => close(w.id)}>
                  <X size={18} />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}
    </>
  )
}

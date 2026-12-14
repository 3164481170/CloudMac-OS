import { lazy, type ComponentType } from 'react'
import { Folder, NotebookPen, SquareTerminal, Settings, type LucideIcon } from 'lucide-react'
export type Size = { width: number; height: number }
export interface AppDefinition {
  id: string
  name: string
  icon: LucideIcon
  color?: string
  placeholder?: string
  component: ComponentType
  defaultSize: Size
  minSize: Size
  pinToDock: boolean
  allowMultiple: boolean
}
export const apps: AppDefinition[] = [
  {
    id: 'finder',
    placeholder: '浏览和整理工作区中的文件',
    name: '访达',
    icon: Folder,
    color: 'linear-gradient(#72daff,#1675ee)',
    component: lazy(() => import('../apps/Finder')),
    defaultSize: { width: 850, height: 540 },
    minSize: { width: 340, height: 300 },
    pinToDock: true,
    allowMultiple: true,
  },
  {
    id: 'notes',
    placeholder: '用 Markdown 记下想法，随时查看',
    name: '备忘录',
    icon: NotebookPen,
    color: 'linear-gradient(#ffdc58,#f99b0d)',
    component: lazy(() => import('../apps/Notes')),
    defaultSize: { width: 900, height: 590 },
    minSize: { width: 360, height: 300 },
    pinToDock: true,
    allowMultiple: false,
  },
  {
    id: 'terminal',
    placeholder: '在工作区启动交互式 Shell',
    name: '终端',
    icon: SquareTerminal,
    color: 'linear-gradient(#444851,#0c0e16)',
    component: lazy(() => import('../apps/Terminal')),
    defaultSize: { width: 730, height: 460 },
    minSize: { width: 320, height: 240 },
    pinToDock: true,
    allowMultiple: true,
  },
  {
    id: 'settings',
    placeholder: '选择桌面壁纸与外观模式',
    name: '系统设置',
    icon: Settings,
    color: 'linear-gradient(#acb7ca,#536174)',
    component: lazy(() => import('../apps/Settings')),
    defaultSize: { width: 610, height: 430 },
    minSize: { width: 350, height: 280 },
    pinToDock: true,
    allowMultiple: false,
  },
]

export function appById(id: string) {
  const app = apps.find((item) => item.id === id)
  if (!app) throw Error('未注册的应用 ' + id)
  return app
}

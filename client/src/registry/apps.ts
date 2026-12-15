import { lazy, type ComponentType } from 'react'
import {
  Folder,
  NotebookPen,
  SquareTerminal,
  Sparkles,
  Settings,
  type LucideIcon,
} from 'lucide-react'
export type Size = { width: number; height: number }
export interface AppDefinition {
  id: string
  name: string
  icon: LucideIcon
  color?: string
  component: ComponentType<{ revealPath?: string; actions?: HTMLDivElement | null }>
  defaultSize: Size
  minSize: Size
  pinToDock: boolean
  allowMultiple: boolean
}
export const apps: AppDefinition[] = [
  {
    id: 'finder',
    name: '访达',
    icon: Folder,
    color: 'linear-gradient(#72daff,#1675ee)',
    component: lazy(() => import('../apps/finder')),
    defaultSize: { width: 850, height: 540 },
    minSize: { width: 340, height: 300 },
    pinToDock: true,
    allowMultiple: true,
  },
  {
    id: 'notes',
    name: '备忘录',
    icon: NotebookPen,
    color: 'linear-gradient(#ffdc58,#f99b0d)',
    component: lazy(() => import('../apps/notes')),
    defaultSize: { width: 900, height: 590 },
    minSize: { width: 360, height: 300 },
    pinToDock: true,
    allowMultiple: false,
  },
  {
    id: 'terminal',
    name: '终端',
    icon: SquareTerminal,
    color: 'linear-gradient(#444851,#0c0e16)',
    component: lazy(() => import('../apps/terminal')),
    defaultSize: { width: 730, height: 460 },
    minSize: { width: 320, height: 240 },
    pinToDock: true,
    allowMultiple: true,
  },
  {
    id: 'deepseek',
    name: 'DeepSeek',
    icon: Sparkles,
    color: 'linear-gradient(145deg,#68b9ff,#4469fa 58%,#2049d6)',
    component: lazy(() => import('../apps/deepseek-native')),
    defaultSize: { width: 930, height: 660 },
    minSize: { width: 360, height: 380 },
    pinToDock: true,
    allowMultiple: false,
  },
  {
    id: 'settings',
    name: '系统设置',
    icon: Settings,
    color: 'linear-gradient(#acb7ca,#536174)',
    component: lazy(() => import('../apps/settings')),
    defaultSize: { width: 760, height: 620 },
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

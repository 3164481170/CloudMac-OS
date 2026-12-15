export type ApiResponse<T> = { success: true; data: T } | { success: false; error: string }
export interface FileItem {
  name: string
  path: string
  type: 'directory' | 'file'
  size: number
  modifiedAt: number
}
export interface NoteItem {
  id: string
  title: string
  content: string
  createdAt: number
  updatedAt: number
}
export interface SystemSettings {
  wallpaper: number | string
  theme: 'light' | 'dark'
}
export type Session = { username: string; workspace: string; preferences: SystemSettings }
export type Update =
  | { type: 'note'; note: NoteItem }
  | { type: 'delete'; id: string }
  | { type: 'settings'; preferences: SystemSettings }
export type TerminalClientMessage =
  { type: 'input'; data: string } | { type: 'resize'; cols: number; rows: number }
export type TerminalServerMessage =
  { type: 'output'; data: string } | { type: 'exit'; code: number }

export interface DeepSeekConfig {
  managed?: boolean
  mode: 'web' | 'tui'
  port: number | null
  startCommand: string
  cwd: string
  envVars: Record<string, string>
}

export interface DeepSeekRuntime {
  phase: 'missing' | 'node' | 'harness' | 'checking' | 'ready' | 'failed'
  error: string
  version: string
  nodeVersion: string
}

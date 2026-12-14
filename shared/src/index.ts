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

export type AIEngine = 'deepseek' | 'custom-cli' | 'codex'
export type AIModel = 'deepseek-chat' | 'deepseek-reasoner'
export interface AISettings {
  deepseekApiKey: string
  deepseekBaseUrl: string
  model: AIModel
  customCliCommand: string
  codexProxyUrl: string
  requireCommandApproval: boolean
}
export interface AIConfig extends AISettings {
  workspace: string
  environmentRoot: string
}
export type AIMessage = { role: 'user' | 'assistant'; content: string }
export type AIEvent =
  | { type: 'session'; id: string }
  | { type: 'reasoning'; text: string }
  | { type: 'text'; text: string }
  | { type: 'log'; text: string }
  | { type: 'error'; text: string }
  | { type: 'tool'; name: string; detail: string }
  | { type: 'result'; name: string; text: string; failed: boolean }
  | { type: 'diff'; path: string; preview: string; finderPath?: string }
  | { type: 'approval'; id: string; prompt: string }
  | { type: 'decision'; approved: boolean }
  | { type: 'done' }

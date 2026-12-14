import type { AIEvent, AISettings } from '@cloudmac/shared'
export interface Task {
  config: AISettings
  cwd: string
  signal: AbortSignal
  emit: (event: AIEvent) => void
  approve: (prompt: string) => Promise<boolean>
}
export class TaskError extends Error {}

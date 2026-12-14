import type { AppDefinition } from '../../registry/apps'
export function AppIcon({ app }: { app: AppDefinition }) {
  return (
    <span aria-hidden="true" className="app-icon" style={{ background: app.color ?? '#307afa' }}>
      <app.icon size="63%" strokeWidth={1.7} />
    </span>
  )
}

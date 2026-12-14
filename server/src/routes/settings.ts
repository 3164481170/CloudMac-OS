import type { FastifyInstance } from 'fastify'
import { eq } from 'drizzle-orm'
import { z } from 'zod'
import { db, preferences, settings, username } from '../db/index.js'
import { publish } from './events.js'
export function settingsRoutes(api: FastifyInstance) {
  api.get('/api/settings', async () => preferences())
  api.put('/api/settings', async (req) => {
    const patch = z
      .object({ wallpaper: z.number().int().min(0).max(2), theme: z.enum(['light', 'dark']) })
      .partial()
      .strict()
      .parse(req.body)
    const updated = { ...preferences(), ...patch }
    db.update(settings).set(updated).where(eq(settings.username, username)).run()
    publish({ type: 'settings', preferences: updated })
    return updated
  })
}

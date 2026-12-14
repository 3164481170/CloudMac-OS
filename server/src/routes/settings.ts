import type { FastifyInstance } from 'fastify'
import { eq } from 'drizzle-orm'
import { z } from 'zod'
import { db, preferences, settings, username } from '../db/index.js'
import { publish } from './events.js'
export function settingsRoutes(api: FastifyInstance) {
  api.get('/api/settings', async () => preferences())
  api.put('/api/settings', async (req) => {
    const patch = z
      .object({
        wallpaper: z.union([
          z.number().int().min(0).max(4),
          z
            .string()
            .max(2048)
            .url()
            .refine((value) => {
              if (!URL.canParse(value)) return false
              const url = new URL(value)
              return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password
            }),
        ]),
        theme: z.enum(['light', 'dark']),
      })
      .partial()
      .strict()
      .parse(req.body)
    const updated = { ...preferences(), ...patch }
    const { theme, wallpaper } = updated
    db.update(settings)
      .set(
        typeof wallpaper === 'string'
          ? { theme, wallpaperUrl: wallpaper }
          : { theme, wallpaper, wallpaperUrl: null },
      )
      .where(eq(settings.username, username))
      .run()
    publish({ type: 'settings', preferences: updated })
    return updated
  })
}

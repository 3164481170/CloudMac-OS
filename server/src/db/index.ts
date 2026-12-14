import dotenv from 'dotenv'
import { resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { existsSync, mkdirSync, realpathSync } from 'node:fs'
import Database from 'better-sqlite3'
import { drizzle } from 'drizzle-orm/better-sqlite3'
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import bcrypt from 'bcryptjs'
import type { SystemSettings } from '@cloudmac/shared'

export const project = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')
dotenv.config({ path: [resolve(project, 'server/.env'), resolve(project, '.env')], quiet: true })
const env = process.env
function directory(value: string) {
  const path = resolve(project, value)
  mkdirSync(path, { recursive: true, mode: 0o700 })
  return realpathSync(path)
}
export const workspace = directory(env.WORKSPACE_DIR || 'workspace')
export const data = directory(env.DATA_DIR || 'data')
if (workspace === '/' || (data + '/').startsWith(workspace + '/'))
  throw Error('Separate DATA_DIR from workspace')
export const secret = env.JWT_SECRET
if (!secret || secret.length < 32) throw Error('Provide JWT_SECRET (32+ characters)')

export const users = sqliteTable('users', {
  username: text().primaryKey(),
  password: text().notNull(),
})
export const notes = sqliteTable('notes', {
  id: text().primaryKey(),
  title: text().notNull(),
  content: text().notNull(),
  createdAt: integer('created_at').notNull(),
  updatedAt: integer('updated_at').notNull(),
})
export const settings = sqliteTable('settings', {
  username: text()
    .primaryKey()
    .references(() => users.username),
  wallpaperUrl: text('wallpaper_url'),
  wallpaper: integer().notNull().default(0),
  theme: text({ enum: ['light', 'dark'] })
    .notNull()
    .default('light'),
})
const file = resolve(data, 'cloudmac.db')
const legacy = resolve(data, 'cloud.db')
// SQLite backup also includes committed WAL pages. Keep the old database untouched.
if (!existsSync(file) && existsSync(legacy)) {
  const old = new Database(legacy, { readonly: true })
  try {
    await old.backup(file)
  } finally {
    old.close()
  }
}
const sqlite = new Database(file)
sqlite.pragma('journal_mode = WAL')
sqlite.transaction(() => {
  const migrate = sqlite.prepare("SELECT 1 FROM pragma_table_info('notes') WHERE name='body'").get()
  if (migrate)
    sqlite.exec(
      'ALTER TABLE users RENAME TO legacy_users; ALTER TABLE notes RENAME TO legacy_notes;',
    )
  sqlite.exec(`
 CREATE TABLE IF NOT EXISTS users(username TEXT PRIMARY KEY,password TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS notes(id TEXT PRIMARY KEY,title TEXT NOT NULL,content TEXT NOT NULL,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS settings(username TEXT PRIMARY KEY REFERENCES users(username),wallpaper INTEGER NOT NULL DEFAULT 0,theme TEXT NOT NULL DEFAULT 'light');`)
  if (migrate)
    sqlite.exec(`
 INSERT INTO users SELECT username,password FROM legacy_users;
 INSERT INTO notes SELECT id,title,body,updated,updated FROM legacy_notes;
 INSERT INTO settings SELECT username,json_extract(preferences,'$.wallpaper'),CASE WHEN json_extract(preferences,'$.dark') THEN 'dark' ELSE 'light' END FROM legacy_users;
 DROP TABLE legacy_notes; DROP TABLE legacy_users;`)
  if (
    !sqlite.prepare("SELECT 1 FROM pragma_table_info('settings') WHERE name='wallpaper_url'").get()
  ) {
    sqlite.exec('ALTER TABLE settings ADD COLUMN wallpaper_url TEXT')
  }
})()
export const db = drizzle(sqlite)
export const admin = () => db.select().from(users).get()!
if (!admin()) {
  const { ADMIN_USERNAME: username, ADMIN_PASSWORD: password } = env
  if (!username?.trim() || !password || password.length < 12 || Buffer.byteLength(password) > 72)
    throw Error('Provide admin username and password (12+ characters, max 72 bytes)')
  db.insert(users)
    .values({ username, password: await bcrypt.hash(password, 12) })
    .run()
}
export const username = admin().username
db.insert(settings).values({ username }).onConflictDoNothing().run()
export function preferences(): SystemSettings {
  const row = db.select().from(settings).get()!
  return { wallpaper: row.wallpaperUrl ?? row.wallpaper, theme: row.theme }
}

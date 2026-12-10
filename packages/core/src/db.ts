import pg from 'pg'
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import { fileURLToPath } from 'node:url'
import * as schema from './schema.ts'

export const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL ?? 'postgres://botyard:botyard@localhost:5432/botyard' })
export const db = drizzle(pool, { schema })

export const migrateDb = () => migrate(db, { migrationsFolder: process.env.HENCHLY_MIGRATIONS_DIR ?? fileURLToPath(new URL('../drizzle', import.meta.url)) })

// Worker -> API events. Payload carries ids only (NOTIFY is capped at 8 KB); the API reads the row.
export type BusEvent =
  | { botId: string; event: 'item'; itemId: string }
  | { botId: string; event: 'thinking'; task: string }
  | { botId: string; event: 'paused' | 'done' }
  | { botId: string; event: 'error'; message: string }
  | { botId: string; event: 'key-test'; ok: boolean; message: string }

export const CHANNEL = 'henchly_events'
export const publish = (e: BusEvent) => pool.query('select pg_notify($1, $2)', [CHANNEL, JSON.stringify(e)])

export const JOB_RUN = 'run'
export const JOB_KEY_TEST = 'key-test'

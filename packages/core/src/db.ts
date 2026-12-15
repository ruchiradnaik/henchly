import pg from 'pg'
import { drizzle } from 'drizzle-orm/node-postgres'
import { and, desc, eq } from 'drizzle-orm'
import { randomUUID } from 'node:crypto'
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
  | { botId: string; event: 'routine'; name: string; status: string } // a routine run ended
  | { botId: string; event: 'widget' } // a widget changed; the Board reloads

export const CHANNEL = 'henchly_events'
export const publish = (e: BusEvent) => pool.query('select pg_notify($1, $2)', [CHANNEL, JSON.stringify(e)])

export const JOB_RUN = 'run'
export const JOB_KEY_TEST = 'key-test'
export const JOB_ROUTINE = 'routine' // data: { routineId, manual? }; one pg-boss schedule per scheduled routine, key = routine id
export const JOB_POLL = 'routine-poll' // every 5 minutes: email and meeting triggers
export const JOB_EMAIL = 'email-poll' // every minute: the email channel (HENCHLY_EMAIL_CHANNEL=on)

export const newId = (p: string) => `${p}_${randomUUID().slice(0, 8)}`

// The bot's current chat, made on first use.
export async function currentChat(botId: string) {
  const bot = await db.query.bots.findFirst({ where: eq(schema.bots.id, botId), columns: { currentChatId: true } })
  if (bot?.currentChatId) return bot.currentChatId
  const id = newId('c')
  await db.insert(schema.chats).values({ id, botId })
  await db.update(schema.bots).set({ currentChatId: id }).where(eq(schema.bots.id, botId))
  return id
}

// A hand-off (ask_bot) ended: put the helper's last reply on the main bot's "Asked" step.
// Returns the main bot's run id to resume, or null when nothing is waiting on this run.
export async function handoffDone(childRunId: string, fallback = 'The other bot stopped without an answer.') {
  const child = await db.query.runs.findFirst({ where: eq(schema.runs.id, childRunId), columns: { parentRunId: true, status: true, error: true } })
  if (!child?.parentRunId) return null
  const parent = await db.query.runs.findFirst({ where: eq(schema.runs.id, child.parentRunId) })
  const p = parent?.pending as { kind?: string; itemId?: string; childRunId?: string } | null
  if (!parent || parent.status !== 'waiting' || p?.kind !== 'delegation' || p.childRunId !== childRunId || !p.itemId) return null
  const last = await db.select().from(schema.items).where(and(eq(schema.items.runId, childRunId), eq(schema.items.kind, 'bot'))).orderBy(desc(schema.items.createdAt)).limit(1)
  const result = child.error === 'Stopped by the person' ? 'The person stopped this task.' : String(last[0]?.data.text ?? fallback)
  const card = await db.query.items.findFirst({ where: eq(schema.items.id, p.itemId) })
  if (!card) return null
  const ok = child.status === 'done' && child.error !== 'Stopped by the person'
  await db.update(schema.items).set({ data: { ...card.data, status: ok ? 'ok' : 'fail', result } }).where(eq(schema.items.id, card.id))
  await db.insert(schema.audit).values({ botId: parent.botId, runId: parent.id, action: 'handoff-done', detail: { childRunId, ok } })
  await publish({ botId: parent.botId, event: 'item', itemId: card.id })
  return parent.id
}

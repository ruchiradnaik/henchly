// Routine fields and their pg-boss schedule. A scheduled routine is one schedule keyed by its id;
// email and meeting routines have none (the worker's 5-minute poll finds them).
import type { PgBoss } from 'pg-boss'
import { JOB_ROUTINE, type routines, type Trigger } from '@henchly/core'

export type RoutineInput = { name?: string; instruction?: string; trigger?: string; cron?: string; timeZone?: string; query?: string; minutesBefore?: number; enabled?: boolean }
const TRIGGERS: Trigger[] = ['schedule', 'email', 'meeting']
export function routineFields(b: RoutineInput, creating: boolean) {
  const out: Partial<typeof routines.$inferInsert> = {}
  if (creating || b.name !== undefined) { if (!b.name?.trim()) throw new Error('Name is required'); out.name = b.name.trim().slice(0, 80) }
  if (creating || b.instruction !== undefined) { if (!b.instruction?.trim()) throw new Error('Say what the bot should do'); out.instruction = b.instruction.trim().slice(0, 2000) }
  if (creating || b.trigger !== undefined) { if (!TRIGGERS.includes(b.trigger as Trigger)) throw new Error(`Trigger must be one of ${TRIGGERS.join(', ')}`); out.trigger = b.trigger as Trigger }
  if (b.cron !== undefined) out.cron = b.cron.trim()
  if (b.timeZone !== undefined) {
    try { new Intl.DateTimeFormat('en', { timeZone: b.timeZone }) } catch { throw new Error(`Unknown time zone ${b.timeZone}`) }
    out.timeZone = b.timeZone
  }
  if (b.query !== undefined) out.query = b.query.trim().slice(0, 500)
  if (b.minutesBefore !== undefined) {
    if (!Number.isInteger(b.minutesBefore) || b.minutesBefore < 1 || b.minutesBefore > 55) throw new Error('Minutes before must be 1 to 55 (the check looks one hour ahead)')
    out.minutesBefore = b.minutesBefore
  }
  if (b.enabled !== undefined) out.enabled = b.enabled === true
  return out
}
export function checkRoutine(boss: PgBoss, r: typeof routines.$inferSelect) {
  if (r.trigger === 'schedule') {
    if (r.cron.split(/\s+/).length !== 5) throw new Error('The schedule needs 5 cron fields, e.g. 0 8 * * *')
    try { boss.previewSchedule(r.cron, { tz: r.timeZone, count: 1 }) } catch (e) { throw new Error(`Bad schedule: ${(e as Error).message}`) }
  }
  if (r.trigger === 'email' && !r.query) throw new Error('Give a Gmail search, e.g. from:landlord@example.com')
}
export async function syncSchedule(boss: PgBoss, r: typeof routines.$inferSelect) {
  if (r.trigger === 'schedule' && r.enabled) await boss.schedule(JOB_ROUTINE, r.cron, { routineId: r.id }, { tz: r.timeZone, key: r.id })
  else await boss.unschedule(JOB_ROUTINE, r.id)
}

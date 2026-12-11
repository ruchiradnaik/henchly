// Integration: needs Postgres (docker compose up postgres). Checks routine schedules in pg-boss.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { PgBoss } from 'pg-boss'
import { JOB_ROUTINE, routines } from '@henchly/core'
import { routineFields, checkRoutine, syncSchedule } from './routines.ts'

const boss = new PgBoss(process.env.DATABASE_URL ?? 'postgres://botyard:botyard@localhost:5432/botyard')
beforeAll(async () => { await boss.start(); await boss.createQueue(JOB_ROUTINE) })
afterAll(async () => { await boss.unschedule(JOB_ROUTINE, 'rt_test'); await boss.stop() })

const routine = (over: Partial<typeof routines.$inferSelect> = {}) => ({
  id: 'rt_test', botId: 'b', name: 'Weather brief', instruction: 'Brief me', trigger: 'schedule' as const, cron: '0 8 * * *', timeZone: 'Europe/London',
  query: '', minutesBefore: 15, enabled: true, chatId: null, seen: [], lastRunAt: null, lastStatus: '', createdAt: new Date(), ...over,
})

describe('routine schedules', () => {
  it('creates, updates and removes the pg-boss schedule', async () => {
    await syncSchedule(boss, routine())
    let s = await boss.getSchedule(JOB_ROUTINE, 'rt_test')
    expect(s).toMatchObject({ cron: '0 8 * * *', data: { routineId: 'rt_test' } })
    expect(s!.options?.tz).toBe('Europe/London')

    await syncSchedule(boss, routine({ cron: '30 7 * * 1-5' }))
    s = await boss.getSchedule(JOB_ROUTINE, 'rt_test')
    expect(s?.cron).toBe('30 7 * * 1-5')

    await syncSchedule(boss, routine({ enabled: false })) // switched off: no schedule
    expect(await boss.getSchedule(JOB_ROUTINE, 'rt_test')).toBeNull()

    await syncSchedule(boss, routine())
    await syncSchedule(boss, routine({ trigger: 'email', query: 'from:x' })) // email routines are polled, not scheduled
    expect(await boss.getSchedule(JOB_ROUTINE, 'rt_test')).toBeNull()
  })

  it('refuses bad input', () => {
    expect(() => checkRoutine(boss, routine({ cron: '61 8 * * *' }))).toThrow(/Bad schedule/)
    expect(() => checkRoutine(boss, routine({ cron: '0 8 * *' }))).toThrow(/5 cron fields/)
    expect(() => checkRoutine(boss, routine({ trigger: 'email', query: '' }))).toThrow(/Gmail search/)
    expect(() => routineFields({ name: 'x', instruction: 'y', trigger: 'webhook' }, true)).toThrow(/Trigger/)
    expect(() => routineFields({ timeZone: 'Mars/Base' }, false)).toThrow(/time zone/)
    expect(() => routineFields({ minutesBefore: 90 }, false)).toThrow(/Minutes before/)
    expect(routineFields({ name: ' Brief ', instruction: 'Do it', trigger: 'meeting', minutesBefore: 10 }, true)).toEqual({ name: 'Brief', instruction: 'Do it', trigger: 'meeting', minutesBefore: 10 })
  })
})

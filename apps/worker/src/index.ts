import { PgBoss } from 'pg-boss'
import { JOB_RUN, JOB_KEY_TEST, JOB_ROUTINE, JOB_POLL, JOB_EMAIL } from '@henchly/core'
import { runRun, testKey, setEnqueue } from './loop.ts'
import { startRoutine, pollTriggers } from './routines.ts'
import { pollEmail, emailOn } from './email.ts'

const boss = new PgBoss(process.env.DATABASE_URL ?? 'postgres://botyard:botyard@localhost:5432/botyard')
boss.on('error', (e) => console.error('queue error:', e.message))
await boss.start()
for (const q of [JOB_RUN, JOB_KEY_TEST, JOB_ROUTINE, JOB_POLL, JOB_EMAIL]) await boss.createQueue(q)
const enqueue = (runId: string) => boss.send(JOB_RUN, { runId })
setEnqueue(enqueue)
await boss.work<{ runId: string }>(JOB_RUN, async ([job]) => runRun(job!.data.runId))
await boss.work<{ botId: string }>(JOB_KEY_TEST, async ([job]) => testKey(job!.data.botId))
// Scheduled routines (one pg-boss schedule each, set by the API) and "Run now".
await boss.work<{ routineId: string; manual?: boolean }>(JOB_ROUTINE, async ([job]) => { await startRoutine(job!.data.routineId, { kind: job!.data.manual ? 'manual' : 'schedule' }, enqueue) })
// Email and meeting triggers: a read-only check every 5 minutes.
await boss.schedule(JOB_POLL, '*/5 * * * *')
await boss.work(JOB_POLL, async () => pollTriggers(enqueue))
// Email channel: errands emailed to yourself, checked every minute.
if (emailOn()) {
  await boss.schedule(JOB_EMAIL, '* * * * *')
  await boss.work(JOB_EMAIL, async () => pollEmail(enqueue))
} else await boss.unschedule(JOB_EMAIL)
console.log('worker ready')

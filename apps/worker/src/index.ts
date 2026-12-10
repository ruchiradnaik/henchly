import { PgBoss } from 'pg-boss'
import { JOB_RUN, JOB_KEY_TEST } from '@henchly/core'
import { runRun, testKey } from './loop.ts'

const boss = new PgBoss(process.env.DATABASE_URL ?? 'postgres://botyard:botyard@localhost:5432/botyard')
boss.on('error', (e) => console.error('queue error:', e.message))
await boss.start()
for (const q of [JOB_RUN, JOB_KEY_TEST]) await boss.createQueue(q)
await boss.work<{ runId: string }>(JOB_RUN, async ([job]) => runRun(job!.data.runId))
await boss.work<{ botId: string }>(JOB_KEY_TEST, async ([job]) => testKey(job!.data.botId))
console.log('worker ready')

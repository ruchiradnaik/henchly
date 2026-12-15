// Integration: needs Postgres (docker compose up postgres). Uses a mocked model, no sandbox.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { MockLanguageModelV4, MockTranscriptionModelV4 } from 'ai/test'
import { eq } from 'drizzle-orm'
import { randomUUID } from 'node:crypto'
import { db, pool, migrateDb, users, bots, runs, items, audit, memory, chats, routines, connections, channelState, widgets } from '@henchly/core'
import { runRun, setEnqueue } from './loop.ts'
import { startRoutine, pollTriggers } from './routines.ts'
import { pollEmail, FOOTER } from './email.ts'

const usage = { inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 5, text: 5, reasoning: 0 } }
const calls = (...cs: [string, unknown][]) => ({
  content: cs.map(([toolName, input], i) => ({ type: 'tool-call' as const, toolCallId: `c${randomUUID().slice(0, 6)}${i}`, toolName, input: JSON.stringify(input) })),
  finishReason: { unified: 'tool-calls' as const, raw: undefined }, usage, warnings: [],
})
const text = (t: string) => ({ content: [{ type: 'text' as const, text: t }], finishReason: { unified: 'stop' as const, raw: undefined }, usage, warnings: [] })

let botId: string
async function newRun(task: string, extra: Partial<typeof runs.$inferInsert> = {}) {
  const id = `run_${randomUUID().slice(0, 8)}`
  await db.insert(runs).values({ id, botId, messages: [{ role: 'user', content: task }], ...extra })
  return id
}
const runOf = async (id: string) => (await db.query.runs.findFirst({ where: eq(runs.id, id) }))!
const calendarMcp = (seen: boolean[] = []) => ({
  tools: new Map([['calendar_create_event', { connector: 'calendar' as const, remote: 'create_event', risk: 'risky' as const, description: 'Create event', inputSchema: {} }]]),
  call: async (_n: string, _i: Record<string, unknown>, approved?: boolean) => { seen.push(!!approved); return 'created' },
  close: async () => {},
})
const runItems = (runId: string) => db.select().from(items).where(eq(items.runId, runId))

beforeAll(async () => {
  await migrateDb()
  await db.insert(users).values({ id: 'owner', email: 'owner@localhost' }).onConflictDoNothing()
  botId = `bot_test_${randomUUID().slice(0, 6)}`
  await db.insert(bots).values({ id: botId, userId: 'owner', name: 'Test', provider: 'ollama', model: 'mock', skills: ['restaurant-booking'], currentChatId: `c_${botId}` })
})
afterAll(async () => { await db.delete(bots).where(eq(bots.id, botId)); await pool.end() })

describe('agent loop', () => {
  it('keeps one widget per title: set, update, remove', async () => {
    const run = (...cs: [string, unknown][]) => newRun('watch the price').then(async (id) => { await runRun(id, { model: new MockLanguageModelV4({ doGenerate: [calls(...cs), text('Done.')] }), mcp: null }); return id })
    await run(['widget_set', { title: 'Lamp price', value: '€50', lines: ['Shop A'] }])
    await run(['widget_set', { title: 'Lamp price', value: '€42' }])
    const rows = await db.select().from(widgets).where(eq(widgets.botId, botId))
    expect(rows.map((w) => [w.title, w.value, w.lines])).toEqual([['Lamp price', '€42', []]])
    await run(['widget_remove', { title: 'Lamp price' }])
    expect(await db.select().from(widgets).where(eq(widgets.botId, botId))).toEqual([])
  })

  it('asks once per connector, then runs it without a card when approved for this chat', async () => {
    const seen: boolean[] = []
    const mcp = calendarMcp(seen)
    const turn = () => new MockLanguageModelV4({ doGenerate: [calls(['calendar_create_event', { summary: 'Q1' }]), text('Booked.')] })

    const first = await newRun('book it', { chatId: `c_${botId}` })
    await runRun(first, { model: turn(), mcp })
    expect((await db.query.runs.findFirst({ where: eq(runs.id, first) }))!.status).toBe('waiting')
    expect((await runItems(first)).find((i) => i.kind === 'approval')!.data.connector).toBe('calendar')

    await db.update(bots).set({ chatGrants: ['calendar'] }).where(eq(bots.id, botId)) // what "Approve all Calendar for this chat" does
    const second = await newRun('book another', { chatId: `c_${botId}` })
    await runRun(second, { model: turn(), mcp })
    expect((await db.query.runs.findFirst({ where: eq(runs.id, second) }))!.status).toBe('done')
    expect((await runItems(second)).some((i) => i.kind === 'approval')).toBe(false)
    expect(seen).toEqual([true])
    expect((await db.select().from(audit).where(eq(audit.runId, second))).map((a) => a.action)).toContain('approval-by-chat-grant')

    // The grant is for the current chat only: a run in another chat (a routine's) still asks.
    const other = await newRun('book from a routine', { chatId: 'c_routine_elsewhere' })
    await runRun(other, { model: turn(), mcp })
    expect((await runOf(other)).status).toBe('waiting')
    expect(seen).toEqual([true])
    await db.update(bots).set({ chatGrants: [] }).where(eq(bots.id, botId))
  })

  it('stops when the person presses Stop mid-run, and stays stopped', async () => {
    const runId = await newRun('keep going')
    let turns = 0
    const model = new MockLanguageModelV4({ doGenerate: async () => {
      turns++
      await db.update(runs).set({ status: 'done' }).where(eq(runs.id, runId)) // what POST /bots/:id/stop does
      return calls(['memory_save', { fact: 'should not be saved' }])
    } })
    await runRun(runId, { model, mcp: null })
    expect(turns).toBe(1)
    expect((await db.query.runs.findFirst({ where: eq(runs.id, runId) }))!.status).toBe('done')
    expect((await runItems(runId)).filter((i) => i.kind === 'step')).toHaveLength(0)
  })

  it('shows every tool call as a step over a 5+ call run', async () => {
    const runId = await newRun('remember things')
    const model = new MockLanguageModelV4({ doGenerate: [
      calls(['skill_load', { name: 'restaurant-booking' }], ['memory_save', { fact: 'Vegetarian' }]),
      calls(['memory_save', { fact: 'Office at 5th & Pine' }], ['memory_save', { fact: 'Usual guests: Sam, Priya' }]),
      calls(['skill_load', { name: 'price-watch' }], ['memory_save', { fact: 'Prefers quiet places' }]),
      text('Saved four facts.'),
    ] })
    await runRun(runId, { model })
    const steps = (await runItems(runId)).filter((i) => i.kind === 'step')
    expect(steps).toHaveLength(6)
    expect(steps.filter((s) => s.data.status === 'fail').map((s) => s.data.label)).toEqual([expect.stringContaining('not assigned')])
    expect((await db.query.runs.findFirst({ where: eq(runs.id, runId) }))!.status).toBe('done')
    expect(await db.select().from(memory).where(eq(memory.botId, botId))).toHaveLength(4)
    const bot = (await runItems(runId)).find((i) => i.kind === 'bot')!
    expect(bot.data).toMatchObject({ text: 'Saved four facts.', skill: 'restaurant-booking' })
  })

  it('pauses a risky call for approval even when the model claims approval, and resumes on deny', async () => {
    const runId = await newRun('book it')
    const model = new MockLanguageModelV4({ doGenerate: [
      calls(['browser_submit', { ref: 7, action: 'Book table', summary: 'Lantern House, Fri 20:00, 4 people', details: ['Free cancellation'], approved: true }]),
      text('Okay, nothing was booked.'),
    ] })
    await runRun(runId, { model })
    let run = (await db.query.runs.findFirst({ where: eq(runs.id, runId) }))!
    expect(run.status).toBe('waiting')
    const card = (await runItems(runId)).find((i) => i.kind === 'approval')!
    expect(card.data).toMatchObject({ action: 'Book table', status: 'pending', details: ['Free cancellation'] })
    expect((await runItems(runId)).filter((i) => i.kind === 'step')).toHaveLength(0)

    // Resuming while still pending does nothing.
    await runRun(runId, { model })
    expect((await db.query.runs.findFirst({ where: eq(runs.id, runId) }))!.status).toBe('waiting')

    await db.update(items).set({ data: { ...card.data, status: 'denied' } }).where(eq(items.id, card.id))
    await runRun(runId, { model })
    run = (await db.query.runs.findFirst({ where: eq(runs.id, runId) }))!
    expect(run.status).toBe('done')
    expect(JSON.stringify(run.messages)).toContain('execution-denied')
    const log = await db.select().from(audit).where(eq(audit.runId, runId))
    expect(log.map((a) => a.action)).toEqual(['approval-requested'])
  })

  it('pauses for takeover and continues after hand-back', async () => {
    const runId = await newRun('log in')
    const model = new MockLanguageModelV4({ doGenerate: [calls(['request_takeover', { reason: 'Enter the 2FA code' }]), text('Thanks, done.')] })
    await runRun(runId, { model })
    const card = (await runItems(runId)).find((i) => i.kind === 'takeover')!
    expect(card.data).toMatchObject({ reason: 'Enter the 2FA code', status: 'pending' })
    await db.update(items).set({ data: { ...card.data, status: 'done' } }).where(eq(items.id, card.id))
    await runRun(runId, { model })
    expect((await db.query.runs.findFirst({ where: eq(runs.id, runId) }))!.status).toBe('done')
  })

  it('stops at the step limit', async () => {
    const runId = await newRun('loop forever')
    await db.update(runs).set({ steps: 30 }).where(eq(runs.id, runId))
    await runRun(runId, { model: new MockLanguageModelV4({ doGenerate: text('never') }) })
    const bot = (await runItems(runId)).find((i) => i.kind === 'bot')!
    expect(String(bot.data.text)).toContain('30-step limit')
  })

  it('a routine run pauses at an approval, never runs the risky tool itself, and records its state', async () => {
    await db.update(runs).set({ status: 'done' }).where(eq(runs.botId, botId)) // earlier tests leave runs waiting; a busy bot skips routines
    const queued: string[] = []
    const [r] = await db.insert(routines).values({ id: `rt_${randomUUID().slice(0, 6)}`, botId, name: 'Morning', instruction: 'Book the standup' }).returning()
    const runId = (await startRoutine(r!.id, { kind: 'schedule' }, async (id) => queued.push(id)))!
    expect(queued).toEqual([runId])
    const run = await runOf(runId)
    const chat = await db.query.chats.findFirst({ where: eq(chats.id, run.chatId!) })
    expect(chat?.title).toBe('Routine: Morning') // its own chat, not the person's
    expect(run.routineId).toBe(r!.id)

    await db.update(bots).set({ chatGrants: ['calendar'] }).where(eq(bots.id, botId)) // even with a chat grant
    const seen: boolean[] = []
    await runRun(runId, { model: new MockLanguageModelV4({ doGenerate: [calls(['calendar_create_event', { summary: 'Standup' }]), text('Booked.')] }), mcp: calendarMcp(seen) })
    await db.update(bots).set({ chatGrants: [] }).where(eq(bots.id, botId))
    expect((await runOf(runId)).status).toBe('waiting')
    expect(seen).toEqual([]) // nothing ran
    expect((await runItems(runId)).find((i) => i.kind === 'approval')?.data.status).toBe('pending')
    expect((await db.query.routines.findFirst({ where: eq(routines.id, r!.id) }))!.lastStatus).toBe('Waiting for you')

    // Due again while waiting: skipped and noted, no second run.
    expect(await startRoutine(r!.id, { kind: 'schedule' }, async (id) => queued.push(id))).toBeNull()
    expect((await db.query.routines.findFirst({ where: eq(routines.id, r!.id) }))!.lastStatus).toMatch(/^Skipped/)
    expect((await db.select().from(audit).where(eq(audit.botId, botId))).map((a) => a.action)).toContain('routine-skipped')
    await db.update(runs).set({ status: 'done' }).where(eq(runs.id, runId))

    // A switched-off routine does not run on schedule, but Run now still works.
    await db.update(routines).set({ enabled: false }).where(eq(routines.id, r!.id))
    expect(await startRoutine(r!.id, { kind: 'schedule' }, async () => {})).toBeNull()
    const manual = await startRoutine(r!.id, { kind: 'manual' }, async () => {})
    expect((await runOf(manual!)).chatId).toBe(run.chatId) // same routine chat every time
    await runRun(manual!, { model: new MockLanguageModelV4({ doGenerate: text('All done.') }), mcp: null })
    expect((await db.query.routines.findFirst({ where: eq(routines.id, r!.id) }))!.lastStatus).toBe('Done')
  })

  it('email trigger: existing mail is not new, each new thread runs once', async () => {
    await db.update(runs).set({ status: 'done' }).where(eq(runs.botId, botId))
    await db.update(bots).set({ connectors: ['gmail'] }).where(eq(bots.id, botId))
    const [r] = await db.insert(routines).values({ id: `rt_${randomUUID().slice(0, 6)}`, botId, name: 'Landlord', instruction: 'Summarise it', trigger: 'email', query: 'from:landlord@example.com' }).returning()
    let threads = [{ id: 't1' }]
    let modelCalls = 0
    const fake = async () => ({ tools: new Map(), close: async () => {}, call: async (name: string) => { expect(name).toBe('gmail_search_threads'); return JSON.stringify({ threads }) } })
    const queued: string[] = []
    const enqueue = async (id: string) => { queued.push(id); modelCalls++; await runRun(id, { model: new MockLanguageModelV4({ doGenerate: text('Summary.') }), mcp: null }) }

    await pollTriggers(enqueue, fake as any)
    expect(queued).toHaveLength(0) // t1 was already there
    threads = [{ id: 't2' }, { id: 't1' }]
    await pollTriggers(enqueue, fake as any)
    await pollTriggers(enqueue, fake as any)
    expect(queued).toHaveLength(1)
    expect(JSON.stringify((await runOf(queued[0]!)).messages)).toContain('Thread id: t2')
    expect(modelCalls).toBe(1)
    await db.delete(routines).where(eq(routines.id, r!.id))
    await db.update(bots).set({ connectors: [] }).where(eq(bots.id, botId))
  })

  it('the main bot hands a task to another bot, pauses, and resumes with its answer', async () => {
    const helper = `bot_help_${randomUUID().slice(0, 6)}`
    await db.insert(bots).values({ id: helper, userId: 'owner', name: 'Pricer', job: 'price checks', provider: 'ollama', model: 'mock' })
    await db.update(bots).set({ isMain: true }).where(eq(bots.id, botId))
    const queued: string[] = []
    setEnqueue(async (id) => { queued.push(id) })
    try {
      const mainRun = await newRun('check the price of the Sony WH-1000XM6')
      const main = new MockLanguageModelV4({ doGenerate: [calls(['ask_bot', { bot: 'pricer', task: 'Price of Sony WH-1000XM6' }]), text('It costs $399.')] })
      await runRun(mainRun, { model: main })
      expect((await runOf(mainRun)).status).toBe('waiting')
      const step = (await runItems(mainRun)).find((i) => i.kind === 'step')!
      expect(step.data).toMatchObject({ tool: 'ask', label: 'Asked Pricer: Price of Sony WH-1000XM6', status: 'run', botId: helper })
      expect(queued).toHaveLength(1)
      const child = await runOf(queued[0]!)
      expect(child).toMatchObject({ botId: helper, parentRunId: mainRun })

      // The helper cannot hand off again: ask_bot is not offered and is refused if called.
      const helperModel = new MockLanguageModelV4({ doGenerate: [calls(['ask_bot', { bot: 'Test', task: 'loop' }]), text('$399 at Example Store.')] })
      await runRun(child.id, { model: helperModel })
      expect((helperModel.doGenerateCalls[0]!.tools ?? []).map((t: any) => t.name)).not.toContain('ask_bot')
      expect(JSON.stringify((await runOf(child.id)).messages)).toContain('Only the main bot')
      expect((await runOf(child.id)).status).toBe('done')
      expect(queued).toEqual([child.id, mainRun]) // finishing woke the main run

      await runRun(mainRun, { model: main })
      const done = await runOf(mainRun)
      expect(done.status).toBe('done')
      expect(JSON.stringify(done.messages)).toContain('$399 at Example Store.')
      expect((await db.query.items.findFirst({ where: eq(items.id, step.id) }))!.data).toMatchObject({ status: 'ok', result: '$399 at Example Store.' })
      expect((await db.select().from(audit).where(eq(audit.runId, mainRun))).map((a) => a.action)).toEqual(expect.arrayContaining(['handoff', 'handoff-done']))
      expect((main.doGenerateCalls[0]!.tools ?? []).map((t: any) => t.name)).toContain('ask_bot')
    } finally {
      setEnqueue(async () => {})
      await db.update(bots).set({ isMain: false }).where(eq(bots.id, botId))
      await db.delete(bots).where(eq(bots.id, helper))
    }
  })
  it('turns a voice note into the message before the model runs, and drops the audio', async () => {
    await db.update(runs).set({ status: 'done' }).where(eq(runs.botId, botId))
    const runId = await newRun('🎤 Voice note', { audio: 'data:audio/ogg;base64,T2dnUw==' })
    await db.insert(items).values({ id: `u_${runId}`, botId, runId, kind: 'user', data: { kind: 'user', id: `u_${runId}`, text: '🎤 Voice note', voice: true } })
    let heard = ''
    const transcriber = new MockTranscriptionModelV4({ doGenerate: async (o: any) => { heard = Buffer.from(o.audio).toString(); return { text: 'Remind me to call Sam', segments: [], language: 'en', durationInSeconds: 2, warnings: [], response: { timestamp: new Date(), modelId: 'mock', headers: {} } } as any } })
    const model = new MockLanguageModelV4({ doGenerate: [text('Okay.')] })
    await runRun(runId, { model, transcriber })
    expect(heard).toBe('OggS')
    expect(JSON.stringify(model.doGenerateCalls[0]!.prompt)).toContain('Remind me to call Sam')
    const r = await runOf(runId)
    expect(r).toMatchObject({ status: 'done', audio: null })
    expect((await db.query.items.findFirst({ where: eq(items.id, `u_${runId}`) }))!.data).toMatchObject({ text: '🎤 Remind me to call Sam', voice: true })
  })

  it('email channel: only new mail to yourself starts a run, and the answer is emailed into the thread', async () => {
    process.env.HENCHLY_EMAIL_CHANNEL = 'on'
    await db.update(runs).set({ status: 'done' }).where(eq(runs.botId, botId))
    await db.insert(connections).values({ userId: 'owner', provider: 'google', refreshEnc: 'x' }).onConflictDoNothing()
    await db.delete(channelState).where(eq(channelState.key, 'email:owner'))
    const msg = (id: string, subject: string, body: string, labels = ['SENT']) => ({ id, labelIds: labels, sender: 'Owner <owner@localhost>', toRecipients: ['owner@localhost'], subject, plaintextBody: body })
    let thread: any[] = [msg('m_old', 'Henchly: old errand', 'from before')]
    const sent: any[] = []
    const open = async () => ({
      tools: new Map(),
      call: async (name: string, input: any, approved?: boolean) => {
        if (name === 'gmail_search_threads') return JSON.stringify({ threads: [{ id: 't1' }] })
        if (name === 'gmail_get_thread') return JSON.stringify({ id: 't1', messages: thread })
        if (name === 'gmail_send_message') { sent.push({ input, approved }); return '{}' }
        throw new Error(name)
      },
      close: async () => {},
    })
    const queued: string[] = []
    const enqueue = async (id: string) => { queued.push(id) }
    await pollEmail(enqueue, open as any)
    expect(queued).toEqual([]) // first look: existing mail is not an errand

    thread = [...thread, msg('m_new', 'Henchly Test: find a dentist', 'near the office'), msg('m_spoof', 'Henchly: spoof', 'x', ['INBOX'])]
    await pollEmail(enqueue, open as any)
    await pollEmail(enqueue, open as any) // seen: no second run
    expect(queued).toHaveLength(1)
    const r = await runOf(queued[0]!)
    expect(r.origin).toEqual({ channel: 'email', threadId: 't1', to: 'owner@localhost', subject: 'Henchly Test: find a dentist' })
    expect(JSON.stringify(r.messages)).toContain('find a dentist\\n\\nnear the office')

    await runRun(r.id, { model: new MockLanguageModelV4({ doGenerate: [text('Dr. Lee, 5 min away.')] }), openEmail: open as any })
    expect(sent).toEqual([{ approved: true, input: { to: ['owner@localhost'], subject: 'Re: Henchly Test: find a dentist', body: `Dr. Lee, 5 min away.\n\n${FOOTER}`, replyThreadId: 't1' } }])
    await db.delete(connections).where(eq(connections.userId, 'owner'))
  })
})

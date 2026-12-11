// Integration: needs Postgres (docker compose up postgres). Uses a mocked model, no sandbox.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { MockLanguageModelV4 } from 'ai/test'
import { eq } from 'drizzle-orm'
import { randomUUID } from 'node:crypto'
import { db, pool, migrateDb, users, bots, runs, items, audit, memory } from '@henchly/core'
import { runRun } from './loop.ts'

const usage = { inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 5, text: 5, reasoning: 0 } }
const calls = (...cs: [string, unknown][]) => ({
  content: cs.map(([toolName, input], i) => ({ type: 'tool-call' as const, toolCallId: `c${randomUUID().slice(0, 6)}${i}`, toolName, input: JSON.stringify(input) })),
  finishReason: { unified: 'tool-calls' as const, raw: undefined }, usage, warnings: [],
})
const text = (t: string) => ({ content: [{ type: 'text' as const, text: t }], finishReason: { unified: 'stop' as const, raw: undefined }, usage, warnings: [] })

let botId: string
async function newRun(task: string) {
  const id = `run_${randomUUID().slice(0, 8)}`
  await db.insert(runs).values({ id, botId, messages: [{ role: 'user', content: task }] })
  return id
}
const runItems = (runId: string) => db.select().from(items).where(eq(items.runId, runId))

beforeAll(async () => {
  await migrateDb()
  await db.insert(users).values({ id: 'owner', email: 'owner@localhost' }).onConflictDoNothing()
  botId = `bot_test_${randomUUID().slice(0, 6)}`
  await db.insert(bots).values({ id: botId, userId: 'owner', name: 'Test', provider: 'ollama', model: 'mock', skills: ['restaurant-booking'] })
})
afterAll(async () => { await db.delete(bots).where(eq(bots.id, botId)); await pool.end() })

describe('agent loop', () => {
  it('asks once per connector, then runs it without a card when approved for this chat', async () => {
    const seen: boolean[] = []
    const mcp = {
      tools: new Map([['calendar_create_event', { connector: 'calendar' as const, remote: 'create_event', risk: 'risky' as const, description: 'Create event', inputSchema: {} }]]),
      call: async (_n: string, _i: Record<string, unknown>, approved?: boolean) => { seen.push(!!approved); return 'created' },
      close: async () => {},
    }
    const turn = () => new MockLanguageModelV4({ doGenerate: [calls(['calendar_create_event', { summary: 'Q1' }]), text('Booked.')] })

    const first = await newRun('book it')
    await runRun(first, { model: turn(), mcp })
    expect((await db.query.runs.findFirst({ where: eq(runs.id, first) }))!.status).toBe('waiting')
    expect((await runItems(first)).find((i) => i.kind === 'approval')!.data.connector).toBe('calendar')

    await db.update(bots).set({ chatGrants: ['calendar'] }).where(eq(bots.id, botId)) // what "Approve all Calendar for this chat" does
    const second = await newRun('book another')
    await runRun(second, { model: turn(), mcp })
    expect((await db.query.runs.findFirst({ where: eq(runs.id, second) }))!.status).toBe('done')
    expect((await runItems(second)).some((i) => i.kind === 'approval')).toBe(false)
    expect(seen).toEqual([true])
    expect((await db.select().from(audit).where(eq(audit.runId, second))).map((a) => a.action)).toContain('approval-by-chat-grant')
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
})

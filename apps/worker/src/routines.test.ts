import { describe, it, expect } from 'vitest'
import { threadIds, events, windowArgs, dueEvents } from './routines.ts'
import { gate, toolSet } from './tools.ts'

describe('trigger parsing', () => {
  it('finds thread ids in JSON and in plain text', () => {
    expect(threadIds(JSON.stringify({ threads: [{ id: 'a1', snippet: 'x' }, { id: 'b2' }] }))).toEqual(['a1', 'b2'])
    expect(threadIds(JSON.stringify({ messages: [{ id: 'm1', threadId: 't9' }] }))).toEqual(['t9'])
    expect(threadIds('Thread ID: 18c2f\nthread_id=19ab-3')).toEqual(['18c2f', '19ab-3'])
    expect(threadIds('No threads found.')).toEqual([])
  })
  it('finds timed events and skips all-day ones', () => {
    const text = JSON.stringify({ events: [
      { id: 'e1', summary: 'Call with Sam', start: { dateTime: '2026-12-12T10:00:00Z' } },
      { id: 'e2', summary: 'Holiday', start: { date: '2026-12-12' } },
    ] })
    expect(events(text)).toEqual([{ id: 'e1', title: 'Call with Sam', start: '2026-12-12T10:00:00Z' }])
  })
  it('names the time window the way the tool schema does', () => {
    const from = new Date('2026-12-12T10:00:00Z'), to = new Date('2026-12-12T11:00:00Z')
    expect(windowArgs({ properties: { startTime: {}, endTime: {} } }, from, to)).toEqual({ startTime: from.toISOString(), endTime: to.toISOString() })
    expect(windowArgs(undefined, from, to)).toEqual({ timeMin: from.toISOString(), timeMax: to.toISOString() })
  })
  it('picks events starting within N minutes, once', () => {
    const now = Date.parse('2026-12-12T10:00:00Z')
    const list = [
      { id: 'soon', title: '', start: '2026-12-12T10:10:00Z' },
      { id: 'later', title: '', start: '2026-12-12T10:40:00Z' },
      { id: 'past', title: '', start: '2026-12-12T09:00:00Z' },
    ]
    expect(dueEvents(list, 15, [], now).map((e) => e.id)).toEqual(['soon'])
    expect(dueEvents(list, 15, ['soon'], now)).toEqual([])
  })
})

describe('ask_bot', () => {
  it('is offered only with a list of helper bots', () => {
    expect(Object.keys(toolSet())).not.toContain('ask_bot')
    const tools = toolSet(undefined, [{ name: 'Pricer', job: 'price checks' }])
    expect(tools.ask_bot?.description).toContain('- Pricer: price checks')
  })
  it('gates into a delegation, never a direct run', () => {
    expect(gate({ toolCallId: 'c', toolName: 'ask_bot', input: { bot: 'Pricer', task: 'Price?' } })).toEqual({ kind: 'delegate', bot: 'Pricer', task: 'Price?' })
    expect(gate({ toolCallId: 'c', toolName: 'ask_bot', input: { bot: 'Pricer' } }).kind).toBe('reject')
  })
})

import { describe, it, expect } from 'vitest'
import { parseChats, parseNewBot, render } from './telegram.ts'

describe('telegram', () => {
  it('parses linked chats and skips bad entries', () => {
    const m = parseChats(' 123:Me@Example.com , -456:team@x.io, abc:bad@x.io, 789:, nocolon')
    expect([...m]).toEqual([['123', 'me@example.com'], ['-456', 'team@x.io']])
  })

  it('sends bot replies and pending cards only', () => {
    expect(render('Ada', { kind: 'bot', text: 'Booked?' })).toEqual({ text: 'Ada: Booked?' })
    expect(render('Ada', { kind: 'step', label: 'Open page', status: 'ok' })).toBeNull()
    expect(render('Ada', { kind: 'approval', id: 'a_1', status: 'approved' })).toBeNull()

    const a = render('Ada', { kind: 'approval', id: 'a_1', status: 'pending', action: 'Book table', summary: 'Friday 20:00', details: ['4 people'] })!
    expect(a.text).toBe('Ada needs your OK: Book table\nFriday 20:00\n- 4 people')
    expect(a.buttons!.map((b) => b.callback_data)).toEqual(['a:a_1:approved', 'a:a_1:denied'])

    const t = render('Ada', { kind: 'takeover', id: 't_1', status: 'pending', reason: 'Enter the verification code' })!
    expect(t.buttons).toEqual([{ text: 'Hand back', callback_data: 't:t_1' }])
  })
})

describe('telegram /newbot', () => {
  it('reads a name and an optional job', () => {
    expect(parseNewBot('/newbot Chef | Plans meals and orders groceries')).toEqual({ name: 'Chef', job: 'Plans meals and orders groceries' })
    expect(parseNewBot('/newbot@henchlybot Chef')).toEqual({ name: 'Chef', job: '' })
    expect(parseNewBot('/newbot')).toBeNull()
    expect(parseNewBot(`/newbot ${'x'.repeat(41)}`)).toBeNull()
  })
})

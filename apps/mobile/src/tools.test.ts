import { describe, it, expect } from 'vitest'
import { MockLanguageModelV4 } from 'ai/test'
import { callUrl, textUrl, mailUrl, calendarUrl, openableUrl, parseSearch, pageText } from './tools.ts'
import { runTurn } from './agent.ts'
import { empty } from './store.ts'

describe('phone links', () => {
  it('builds call, text and mail links, Android and iPhone', () => {
    expect(callUrl('+91 98765-43210')).toBe('tel:+919876543210')
    expect(textUrl('+919876543210', 'Late, 20 min', false)).toBe('sms:+919876543210?body=Late%2C%2020%20min')
    expect(textUrl('+919876543210', 'hi', true)).toBe('sms:+919876543210&body=hi')
    expect(mailUrl('a@b.co', 'Hi', 'x y')).toBe('mailto:a@b.co?subject=Hi&body=x%20y')
  })
  it('refuses numbers and addresses that could change the link', () => {
    expect(() => callUrl('123;rm')).toThrow()
    expect(() => textUrl('12345?body=x', 'y')).toThrow()
    expect(() => mailUrl('a@b.co?bcc=x@y.z', '', '')).toThrow()
  })
  it('makes a one-hour calendar event by default', () => {
    expect(calendarUrl({ title: 'Rent', start: '2026-12-20T09:00:00Z' })).toContain('dates=20261220T090000Z/20261220T100000Z')
    expect(() => calendarUrl({ title: 'x', start: 'tomorrow' })).toThrow()
  })
  it('opens only web and app links', () => {
    expect(openableUrl('https://example.com')).toBe('https://example.com/')
    for (const bad of ['javascript:alert(1)', 'file:///etc/passwd', 'data:text/html,x', 'intent://x#Intent;end']) expect(() => openableUrl(bad)).toThrow()
  })
})

describe('web', () => {
  it('reads search results and decodes DuckDuckGo links', () => {
    const html = '<div class="result"><a class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fex.com%2Fa&rut=1">Ex</a><a class="result__snippet">Snip</a></div>'
    expect(parseSearch(html)).toEqual([{ title: 'Ex', url: 'https://ex.com/a', snippet: 'Snip' }])
  })
  it('keeps page text, drops scripts', () => {
    expect(pageText('<html><head><title>T</title></head><body><script>bad()</script><p>Hello   world</p></body></html>')).toEqual({ title: 'T', text: 'Hello world' })
  })
})

describe('phone bot turn', () => {
  const usage = { inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 1, text: 1, reasoning: 0 } }
  it('opens the text screen, shows steps, remembers, and answers', async () => {
    const state = empty()
    state.bots.push({ id: 'b1', name: 'Pal', job: '', provider: 'anthropic', model: 'm', key: 'k' })
    const opened: string[] = []
    const model = new MockLanguageModelV4({ doGenerate: [
      { content: [{ type: 'tool-call', toolCallId: 't1', toolName: 'phone_text', input: JSON.stringify({ to: '+15551234567', body: 'Late' }) },
        { type: 'tool-call', toolCallId: 't2', toolName: 'memory_save', input: JSON.stringify({ fact: 'Mum is +15551234567' }) }],
        finishReason: { unified: 'tool-calls', raw: undefined }, usage, warnings: [] },
      { content: [{ type: 'text', text: 'Messages is open; press send.' }], finishReason: { unified: 'stop', raw: undefined }, usage, warnings: [] },
    ] })
    await runTurn(state, 'b1', 'text mum I am late', { fetch, open: async (u) => { opened.push(u) }, onChange: () => {}, model })
    expect(opened).toEqual(['sms:+15551234567?body=Late'])
    expect(state.memory.b1).toEqual([{ id: 1, fact: 'Mum is +15551234567' }])
    expect(state.chats.b1!.items.map((i) => i.kind === 'step' ? `${i.status}:${i.label}` : `${i.kind}:${i.text}`))
      .toEqual(['user:text mum I am late', 'ok:Text +15551234567', 'ok:Remember: Mum is +15551234567', 'bot:Messages is open; press send.'])
  })
  it('reports a failure without keeping the broken turn', async () => {
    const state = empty()
    state.bots.push({ id: 'b1', name: 'Pal', job: '', provider: 'anthropic', model: 'm', key: '' })
    await runTurn(state, 'b1', 'hi', { fetch, open: async () => {}, onChange: () => {} })
    expect(state.chats.b1!.items.at(-1)).toMatchObject({ kind: 'bot', text: expect.stringContaining('no API key') })
    expect(state.chats.b1!.messages).toEqual([])
  })
})

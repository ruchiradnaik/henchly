import { describe, it, expect } from 'vitest'
import { SignJWT, generateKeyPair, exportJWK, createLocalJWKSet } from 'jose'
import { parseNewBot, render } from './channels.ts'
import { parseChats, toTelegram } from './telegram.ts'
import { parseUsers as slackUsers, toSlack } from './slack.ts'

const approval = render('Ada', { kind: 'approval', id: 'a_1', status: 'pending', action: 'Book table', summary: 'Friday 20:00', details: ['4 people'] })!

describe('channel cards', () => {
  it('sends bot replies and pending cards only', () => {
    expect(render('Ada', { kind: 'bot', text: '**Booked?**' })).toEqual({ text: 'Ada: Booked?' })
    expect(render('Ada', { kind: 'step', label: 'Open page', status: 'ok' })).toBeNull()
    expect(render('Ada', { kind: 'approval', id: 'a_1', status: 'approved' })).toBeNull()
    expect(approval.text).toBe('Ada needs your OK: Book table\nFriday 20:00\n- 4 people')
    expect(approval.actions!.map((a) => a.data)).toEqual(['a:a_1:approved', 'a:a_1:denied'])
    const t = render('Ada', { kind: 'takeover', id: 't_1', status: 'pending', reason: 'Enter the verification code' })!
    expect(t.actions).toEqual([{ label: 'Hand back', data: 't:t_1' }])
  })

  it('draws the same buttons on Telegram and Slack', () => {
    expect(toTelegram(approval).reply_markup!.inline_keyboard[0]!.map((b) => b.callback_data)).toEqual(['a:a_1:approved', 'a:a_1:denied'])
    const s = toSlack(approval) as { blocks: any[] }
    expect(s.blocks[1].elements.map((e: any) => [e.value, e.style])).toEqual([['a:a_1:approved', 'primary'], ['a:a_1:denied', 'danger']])
    expect(toSlack({ text: 'hi' })).toEqual({ text: 'hi' })
  })
})

describe('channel links', () => {
  it('parses linked Telegram chats and skips bad entries', () => {
    const m = parseChats(' 123:Me@Example.com , -456:team@x.io, abc:bad@x.io, 789:, nocolon')
    expect([...m]).toEqual([['123', 'me@example.com'], ['-456', 'team@x.io']])
  })
  it('accepts only Slack member ids', () => {
    expect([...slackUsers('U0123ABCD:a@x.io, C0123:b@x.io, W99ZZ:c@x.io')]).toEqual([['U0123ABCD', 'a@x.io'], ['W99ZZ', 'c@x.io']])
  })
})

describe('/newbot', () => {
  it('reads a name and an optional job', () => {
    expect(parseNewBot('/newbot Chef | Plans meals and orders groceries')).toEqual({ name: 'Chef', job: 'Plans meals and orders groceries' })
    expect(parseNewBot('/newbot@henchlybot Chef')).toEqual({ name: 'Chef', job: '' })
    expect(parseNewBot('/newbot')).toBeNull()
    expect(parseNewBot(`/newbot ${'x'.repeat(41)}`)).toBeNull()
  })
})

describe('teams', async () => {
  process.env.TEAMS_APP_ID = 'app-123'
  const { verify, toTeams, parseUsers } = await import('./teams.ts')
  const { publicKey, privateKey } = await generateKeyPair('RS256')
  const keys = createLocalJWKSet({ keys: [{ ...(await exportJWK(publicKey)), kid: 'k1', alg: 'RS256' }] })
  const sign = (claims: Record<string, unknown>, iss = 'https://api.botframework.com', aud = 'app-123') =>
    new SignJWT(claims).setProtectedHeader({ alg: 'RS256', kid: 'k1' }).setIssuer(iss).setAudience(aud).setExpirationTime('5m').sign(privateKey)
  const url = 'https://smba.trafficmanager.net/emea/'

  it('accepts only a Bot Framework token for this app and this serviceUrl', async () => {
    expect(await verify(`Bearer ${await sign({ serviceUrl: url })}`, url, keys)).toBe(true)
    expect(await verify(`Bearer ${await sign({ serviceUrl: url })}`, 'https://evil.example/', keys)).toBe(false)
    expect(await verify(`Bearer ${await sign({ serviceUrl: url }, 'https://evil.example')}`, url, keys)).toBe(false)
    expect(await verify(`Bearer ${await sign({ serviceUrl: url }, undefined, 'other-app')}`, url, keys)).toBe(false)
    expect(await verify(undefined, url, keys)).toBe(false)
  })

  it('draws cards as Adaptive Cards and links Entra ids', () => {
    const m = toTeams(approval) as any
    expect(m.attachments[0].content.actions.map((a: any) => a.data.henchly)).toEqual(['a:a_1:approved', 'a:a_1:denied'])
    expect(toTeams({ text: 'hi' })).toEqual({ type: 'message', text: 'hi' })
    expect([...parseUsers('0f4c2a1e-1111-2222-3333-444455556666:a@x.io, nope:b@x.io')]).toEqual([['0f4c2a1e-1111-2222-3333-444455556666', 'a@x.io']])
  })
})

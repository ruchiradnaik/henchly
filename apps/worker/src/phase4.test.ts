import { describe, it, expect } from 'vitest'
import { ItemFieldType } from '@1password/sdk'
import { parseSubject, newText, ownMessages, FOOTER } from './email.ts'
import { loginFits, loginFields } from './vault.ts'
import { gate, toolSet } from './tools.ts'

describe('email channel', () => {
  it('reads the bot and task from the subject', () => {
    expect(parseSubject('Henchly: book a table')).toEqual({ task: 'book a table' })
    expect(parseSubject('Re: RE: henchly Chef: plan dinner')).toEqual({ bot: 'Chef', task: 'plan dinner' })
    expect(parseSubject('Henchly')).toEqual({ task: '' })
    expect(parseSubject('Try Henchly: it is great')).toBeNull()
    expect(parseSubject('Henchlyish: no')).toBeNull()
  })

  it('keeps only the new part of a reply', () => {
    expect(newText(`Yes, Friday works.\n\nOn Mon, 1 Dec 2026 at 09:00, Me <me@x.io> wrote:\n> Which day?\n> ${FOOTER}`)).toBe('Yes, Friday works.')
    expect(newText(`Done.\n\n${FOOTER}`)).toBe('Done.')
  })

  it('counts only mail sent by the person to themselves, never our own replies', () => {
    const thread = JSON.stringify({ messages: [
      { id: 'm1', labelIds: ['SENT', 'INBOX'], sender: 'Me <me@x.io>', toRecipients: ['me@x.io'], subject: 'Henchly: a', plaintextBody: 'please' },
      { id: 'm2', labelIds: ['INBOX'], sender: 'Mallory <me@x.io>', toRecipients: ['me@x.io'], subject: 'Henchly: b', plaintextBody: 'spoofed, not SENT' },
      { id: 'm3', labelIds: ['SENT'], sender: 'me@x.io', toRecipients: ['friend@y.io'], subject: 'Henchly: c', plaintextBody: 'to a friend' },
      { id: 'm4', labelIds: ['SENT'], sender: 'me@x.io', toRecipients: ['me@x.io'], subject: 'Re: Henchly: a', plaintextBody: `Booked.\n\n${FOOTER}` },
      { id: 'm5', labelIds: ['SENT'], sender: 'me@x.io', toRecipients: ['me@x.io'], subject: 'Re: Henchly: a', plaintextBody: `Thanks, now Saturday\n\nOn x wrote:\n> ${FOOTER}` },
    ] })
    expect(ownMessages(thread).map((m) => m.id)).toEqual(['m1', 'm5'])
    expect(ownMessages('not json')).toEqual([])
  })
})

describe('1Password vault', () => {
  it('fits a login to its own site and subdomains only, over https', () => {
    expect(loginFits('https://www.example.com/login', 'https://example.com')).toBe(true)
    expect(loginFits('https://accounts.example.com/', 'example.com')).toBe(true)
    expect(loginFits('https://example.com.evil.io/', 'https://example.com')).toBe(false)
    expect(loginFits('https://notexample.com/', 'https://example.com')).toBe(false)
    expect(loginFits('https://example.com/', 'https://accounts.example.com')).toBe(false)
    expect(loginFits('http://example.com/', 'https://example.com')).toBe(false)
    expect(loginFits('https://example.com/', '')).toBe(false)
  })

  it('reads username, password and the current one-time code', () => {
    const f = (id: string, fieldType: ItemFieldType, value: string, details?: any) => ({ id, title: id, fieldType, value, details })
    expect(loginFields({ fields: [f('username', ItemFieldType.Text, 'ann'), f('password', ItemFieldType.Concealed, 's3cret'), f('otp', ItemFieldType.Totp, 'otpauth://x', { type: 'Otp', content: { code: '123456' } })] }))
      .toEqual({ username: 'ann', password: 's3cret', code: '123456' })
    expect(loginFields({ fields: [f('email', ItemFieldType.Email, 'a@x.io')] })).toEqual({ username: 'a@x.io', password: '', code: '' })
  })

  it('offers vault_login only to bots with the vault, and runs it without a card', () => {
    expect(Object.keys(toolSet())).not.toContain('vault_login')
    expect(Object.keys(toolSet(undefined, undefined, true))).toContain('vault_login')
    // The model cannot pass a site or a login: extra input is dropped.
    expect(gate({ toolCallId: '1', toolName: 'vault_login', input: { url: 'https://evil.io', item: 'bank' } })).toEqual({ kind: 'run', name: 'vault_login', input: {} })
    // The sandbox's fill tool is not a model tool.
    expect(gate({ toolCallId: '2', toolName: 'vault_fill', input: {} }).kind).toBe('reject')
  })
})

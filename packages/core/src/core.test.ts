import { describe, it, expect } from 'vitest'
import { randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { encryptSecret, decryptSecret, redact } from './crypto.ts'
import { parseSkill, loadSkills, createSkill } from './skills.ts'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const mk = randomBytes(32).toString('base64')

describe('key encryption', () => {
  it('round-trips and never stores the plain key', () => {
    const enc = encryptSecret('sk-ant-secret-123', mk)
    expect(enc).not.toContain('sk-ant-secret-123')
    expect(decryptSecret(enc, mk)).toBe('sk-ant-secret-123')
  })
  it('uses a fresh IV each time', () => {
    expect(encryptSecret('same', mk)).not.toBe(encryptSecret('same', mk))
  })
  it('fails on tampering or the wrong master key', () => {
    const enc = encryptSecret('k', mk)
    const parts = enc.split('.')
    parts[3] = Buffer.from('x').toString('base64url')
    expect(() => decryptSecret(parts.join('.'), mk)).toThrow()
    expect(() => decryptSecret(enc, randomBytes(32).toString('base64'))).toThrow()
  })
  it('rejects a short master key', () => {
    expect(() => encryptSecret('k', Buffer.from('short').toString('base64'))).toThrow(/32 bytes/)
  })
  it('redacts the key and key-shaped strings', () => {
    expect(redact('bad key mykey123 and sk-proj-abcdefghijklmnop', 'mykey123')).toBe('bad key [key] and [key]')
  })
})

describe('skill loader', () => {
  it('parses frontmatter and body', () => {
    const s = parseSkill('---\nname: demo\ndescription: Does a thing.\nrequires:\n  henchly: { tools: [browser_open] }\n---\n# Steps\n1. Go')
    expect(s).toMatchObject({ name: 'demo', description: 'Does a thing.', body: '# Steps\n1. Go' })
  })
  it('rejects missing frontmatter, bad names and empty descriptions', () => {
    expect(() => parseSkill('# no frontmatter')).toThrow()
    expect(() => parseSkill('---\nname: Bad Name\ndescription: x\n---\n')).toThrow()
    expect(() => parseSkill('---\nname: ok\ndescription: ""\n---\n')).toThrow()
  })
  it('loads the shipped skills', async () => {
    const skills = await loadSkills(fileURLToPath(new URL('../../../skills', import.meta.url)))
    expect([...skills.keys()]).toEqual(expect.arrayContaining(['price-watch', 'restaurant-booking'])) // custom skills may sit beside them
    expect(skills.get('restaurant-booking')!.body).toContain('browser_submit')
  })
  it('returns empty for a missing folder', async () => {
    expect((await loadSkills('/nonexistent')).size).toBe(0)
  })
})

describe('custom skills', () => {
  it('writes a skill the loader can read, and refuses duplicates and bad names', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'skills-'))
    await createSkill(dir, { name: 'Gift-Ideas', description: 'Suggest\ngifts.', instructions: '1. Ask the budget.' })
    const s = (await loadSkills(dir)).get('gift-ideas')
    expect(s?.description).toBe('Suggest gifts.')
    expect(s?.body).toBe('1. Ask the budget.')
    await expect(createSkill(dir, { name: 'gift-ideas', description: 'x', instructions: 'y' })).rejects.toThrow('already exists')
    await expect(createSkill(dir, { name: '../escape', description: 'x', instructions: 'y' })).rejects.toThrow('lowercase')
  })
})

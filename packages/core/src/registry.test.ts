import { describe, it, expect, vi, afterEach } from 'vitest'
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { skillUrl, fetchSkill, installSkill, uninstallSkill, registryIndex } from './registry.ts'

const SKILL = '---\nname: gift-ideas\ndescription: Suggest gifts.\n---\n1. Ask the budget.\n'
const serve = (body: string, status = 200) => vi.stubGlobal('fetch', vi.fn(async () => new Response(body, { status })))
afterEach(() => vi.unstubAllGlobals())

describe('skill links', () => {
  it('turns GitHub folder and file links into the raw SKILL.md', () => {
    const raw = 'https://raw.githubusercontent.com/o/r/main/skills/x/SKILL.md'
    expect(skillUrl('https://github.com/o/r/tree/main/skills/x')).toBe(raw)
    expect(skillUrl('https://github.com/o/r/tree/main/skills/x/')).toBe(raw)
    expect(skillUrl('https://github.com/o/r/blob/main/skills/x/SKILL.md')).toBe(raw)
    expect(skillUrl(raw)).toBe(raw)
  })
  it('refuses http and links that are not a skill', () => {
    expect(() => skillUrl('http://example.com/SKILL.md')).toThrow(/https/)
    expect(() => skillUrl('https://example.com/readme.md')).toThrow()
    expect(() => skillUrl('https://github.com/o/r')).toThrow()
    expect(() => skillUrl('not a link')).toThrow()
  })
})

describe('install', () => {
  it('fetches, installs, refuses a second install without replace, and removes', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'henchly-reg-'))
    serve(SKILL)
    const f = await fetchSkill('https://github.com/o/r/tree/main/gift-ideas')
    expect(f.skill.name).toBe('gift-ideas')
    await installSkill(dir, f)
    expect(await readFile(join(dir, 'gift-ideas', 'SKILL.md'), 'utf8')).toBe(SKILL)
    await expect(installSkill(dir, f)).rejects.toThrow(/already installed/)
    await installSkill(dir, f, true)
    await uninstallSkill(dir, 'gift-ideas')
    await expect(readFile(join(dir, 'gift-ideas', 'SKILL.md'))).rejects.toThrow()
    await rm(dir, { recursive: true })
  })
  it('never replaces or removes a bundled or custom skill', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'henchly-reg-'))
    await mkdir(join(dir, 'gift-ideas')); await writeFile(join(dir, 'gift-ideas', 'SKILL.md'), 'mine')
    serve(SKILL)
    await expect(installSkill(dir, await fetchSkill('https://x.test/gift-ideas/SKILL.md'), true)).rejects.toThrow(/kept/)
    await expect(uninstallSkill(dir, 'gift-ideas')).rejects.toThrow(/Only skills installed/)
    await expect(uninstallSkill(dir, '../etc')).rejects.toThrow()
    expect(await readFile(join(dir, 'gift-ideas', 'SKILL.md'), 'utf8')).toBe('mine')
    await rm(dir, { recursive: true })
  })
  it('rejects broken skills and missing files', async () => {
    serve('no frontmatter')
    await expect(fetchSkill('https://x.test/a/SKILL.md')).rejects.toThrow(/frontmatter/)
    serve('', 404)
    await expect(fetchSkill('https://x.test/a/SKILL.md')).rejects.toThrow(/404/)
  })
  it('reads the registry index and drops bad entries', async () => {
    serve(JSON.stringify({ skills: [{ name: 'a', description: 'A', url: 'https://x' }, { name: 1 }] }))
    expect(await registryIndex('https://x.test/index.json')).toEqual([{ name: 'a', description: 'A', url: 'https://x' }])
  })
})

describe('registry/index.json in the repo', () => {
  it('lists valid entries whose names match their folders', async () => {
    const idx = JSON.parse(await readFile(new URL('../../../registry/index.json', import.meta.url), 'utf8')) as { skills: { name: string; url: string }[] }
    for (const s of idx.skills) expect(skillUrl(s.url)).toMatch(new RegExp(`/${s.name}/SKILL\\.md$`))
  })
})

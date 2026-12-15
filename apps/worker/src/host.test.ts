import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtemp, mkdir, writeFile, symlink, rm, readdir, realpath } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, parse } from 'node:path'
import { checkFolders } from '@henchly/core'
import { allowed, hostList, hostMkdir, hostMove } from './host.ts'
import { gate } from './tools.ts'

let base: string, ok: string, other: string
beforeEach(async () => {
  base = await realpath(await mkdtemp(join(tmpdir(), 'henchly-host-')))
  ok = join(base, 'Desktop'); other = join(base, 'Secret')
  await mkdir(ok); await mkdir(other)
  await writeFile(join(ok, 'a.txt'), 'a'); await writeFile(join(other, 's.txt'), 's')
})
afterEach(() => rm(base, { recursive: true, force: true }))

describe('allowed folders', () => {
  it('accepts paths inside, and bare names in the first folder', async () => {
    expect(await allowed([ok], join(ok, 'a.txt'))).toBe(join(ok, 'a.txt'))
    expect(await allowed([ok], 'new-folder')).toBe(join(ok, 'new-folder'))
  })
  it('refuses paths outside, including through ..', async () => {
    await expect(allowed([ok], join(other, 's.txt'))).rejects.toThrow(/outside/)
    await expect(allowed([ok], join(ok, '..', 'Secret', 's.txt'))).rejects.toThrow(/outside/)
    await expect(allowed([ok], `${ok}-evil/x`)).rejects.toThrow(/outside/)
  })
  it('refuses a symlink that points outside', async () => {
    await symlink(other, join(ok, 'link'), 'junction') // 'junction' is a Windows junction; ignored elsewhere
    await expect(allowed([ok], join(ok, 'link', 's.txt'))).rejects.toThrow(/outside/)
    await expect(allowed([ok], join(ok, 'link', 'new.txt'))).rejects.toThrow(/outside/)
  })
  it('refuses moving or deleting the allowed folder itself', async () => {
    await expect(allowed([ok], ok, false)).rejects.toThrow(/allowed folders/)
  })
  it('editor list: absolute, deduplicated, no drive roots', () => {
    expect(checkFolders([ok, ` ${ok} `, ''])).toEqual([ok])
    expect(() => checkFolders([parse(base).root])).toThrow(/whole drive/)
    expect(() => checkFolders('x')).toThrow()
  })
})

describe('host tools', () => {
  it('lists, makes folders and moves files', async () => {
    await hostMkdir([ok], join(ok, 'Docs'))
    expect(await hostMove([ok], join(ok, 'a.txt'), join(ok, 'Docs'))).toMatchObject({ to: join(ok, 'Docs', 'a.txt') })
    expect((await hostList([ok], ok)).entries.map((e) => `${e.name}:${e.type}`)).toEqual(['Docs:folder'])
    expect(await readdir(join(ok, 'Docs'))).toEqual(['a.txt'])
  })
  it('never overwrites and never moves a folder into itself', async () => {
    await writeFile(join(ok, 'b.txt'), 'b')
    await expect(hostMove([ok], join(ok, 'a.txt'), join(ok, 'b.txt'))).rejects.toThrow(/already exists/)
    await mkdir(join(ok, 'D'))
    await expect(hostMove([ok], join(ok, 'D'), join(ok, 'D', 'inner'))).rejects.toThrow(/into itself/)
  })
  it('cannot move a file out of the allowed folders', async () => {
    await expect(hostMove([ok], join(ok, 'a.txt'), join(other, 'a.txt'))).rejects.toThrow(/outside/)
  })
  it('delete always waits for the person, with the path on the card', () => {
    expect(gate({ toolCallId: 'c', toolName: 'host_delete', input: { path: '~/Desktop/old', approved: true } })).toMatchObject({ kind: 'approve', details: ['~/Desktop/old'] })
  })
})

describe('desktop icons', () => {
  it('needs the desktop folder in the bot folders', async () => {
    const { desktopArrange } = await import('./host.ts')
    await expect(desktopArrange([ok], 'name')).rejects.toThrow(/needs the desktop folder/)
  })
})

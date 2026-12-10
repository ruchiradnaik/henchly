import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { parse, stringify } from 'yaml'

export type Skill = { name: string; description: string; requires?: unknown; body: string }

export function parseSkill(text: string): Skill {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(text)
  if (!m) throw new Error('SKILL.md needs YAML frontmatter')
  const meta = (parse(m[1]!) ?? {}) as Record<string, unknown>
  if (typeof meta.name !== 'string' || !/^[a-z0-9-]+$/.test(meta.name)) throw new Error('Skill name must be lowercase letters, digits and hyphens')
  if (typeof meta.description !== 'string' || !meta.description.trim()) throw new Error(`Skill ${meta.name} needs a description`)
  return { name: meta.name, description: meta.description.trim(), requires: meta.requires, body: m[2]!.trim() }
}

// Reads skills/<folder>/SKILL.md. A broken skill is skipped with a warning, not fatal.
export async function loadSkills(dir: string): Promise<Map<string, Skill>> {
  const out = new Map<string, Skill>()
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => [])
  for (const e of entries) {
    if (!e.isDirectory()) continue
    try {
      const s = parseSkill(await readFile(join(dir, e.name, 'SKILL.md'), 'utf8'))
      out.set(s.name, s)
    } catch (err) {
      console.warn(`skill ${e.name} skipped: ${(err as Error).message}`)
    }
  }
  return out
}

// Writes skills/<name>/SKILL.md from a form. Refuses to overwrite an existing skill.
export async function createSkill(dir: string, input: { name: string; description: string; instructions: string }): Promise<Skill> {
  const name = input.name.trim().toLowerCase()
  const description = input.description.replace(/\s+/g, ' ').trim()
  const instructions = input.instructions.trim()
  if (!/^[a-z0-9-]{2,40}$/.test(name)) throw new Error('Name must be 2 to 40 lowercase letters, digits or hyphens')
  if (!description || description.length > 300) throw new Error('Description must be 1 to 300 characters')
  if (!instructions || instructions.length > 8000) throw new Error('Instructions must be 1 to 8000 characters')
  const text = `---\n${stringify({ name, description }).trim()}\n---\n${instructions}\n`
  const skill = parseSkill(text) // same rules as skills on disk
  await mkdir(join(dir, name), { recursive: true })
  await writeFile(join(dir, name, 'SKILL.md'), text, { flag: 'wx' }).catch((err: NodeJS.ErrnoException) => {
    throw err.code === 'EEXIST' ? new Error(`A skill named ${name} already exists`) : err
  })
  return skill
}

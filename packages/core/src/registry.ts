// Phase 5: install skills from a registry or a link, and share them. A skill is one SKILL.md (Agent Skills format).
// The registry is a JSON index anyone can host; Henchly's own lives in registry/index.json in the repo.
// Installed text is untrusted: the person reads it before installing, and bots get it as data (see skill_load).
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { parseSkill, type Skill } from './skills.ts'

export const REGISTRY_URL = process.env.HENCHLY_REGISTRY_URL ?? 'https://raw.githubusercontent.com/ruchiradnaik/henchly/main/registry/index.json'
const SOURCE = '.henchly-source' // beside SKILL.md: where an installed skill came from. Bundled and custom skills have none.
const MAX_BYTES = 64_000
const MAX_BODY = 20_000

export type RegistryEntry = { name: string; description: string; url: string }

// A link to a skill, as people paste it, turned into the raw SKILL.md URL. https only.
//   https://github.com/o/r/tree/main/skills/x       (folder)
//   https://github.com/o/r/blob/main/skills/x/SKILL.md
//   https://raw.githubusercontent.com/o/r/main/skills/x/SKILL.md, or any other https URL ending in SKILL.md
export function skillUrl(link: string): string {
  let u: URL
  try { u = new URL(link.trim()) } catch { throw new Error('Paste a link to a skill folder or its SKILL.md') }
  if (u.protocol !== 'https:') throw new Error('Skill links must start with https://')
  if (u.hostname === 'github.com') {
    const m = /^\/([^/]+)\/([^/]+)\/(?:tree|blob)\/(.+?)\/?$/.exec(u.pathname)
    if (!m) throw new Error('Link to a skill folder on GitHub, e.g. https://github.com/owner/repo/tree/main/skills/name')
    const path = m[3]!.endsWith('/SKILL.md') ? m[3]! : `${m[3]}/SKILL.md`
    return `https://raw.githubusercontent.com/${m[1]}/${m[2]}/${path}`
  }
  if (!u.pathname.endsWith('/SKILL.md')) throw new Error('Link to a skill folder on GitHub, or straight to a SKILL.md file')
  return u.href
}

async function get(url: string): Promise<string> {
  const res = await fetch(url, { signal: AbortSignal.timeout(10_000), redirect: 'follow' }).catch((e) => { throw new Error(`Could not reach ${new URL(url).host}: ${(e as Error).message}`) })
  if (!res.ok) throw new Error(`${new URL(url).host} answered ${res.status}${res.status === 404 ? ': no SKILL.md there' : ''}`)
  const text = await res.text()
  if (text.length > MAX_BYTES) throw new Error('That file is too big for a skill')
  return text
}

export async function registryIndex(url = REGISTRY_URL): Promise<RegistryEntry[]> {
  let data: unknown
  try { data = JSON.parse(await get(url)) } catch (e) { throw new Error(`The skill registry is not available: ${(e as Error).message}`) }
  const list = (data as { skills?: unknown })?.skills
  if (!Array.isArray(list)) throw new Error('The skill registry index has no skills list')
  return list.slice(0, 500).flatMap((x) => {
    const e = x as Partial<RegistryEntry>
    return typeof e?.name === 'string' && typeof e.description === 'string' && typeof e.url === 'string' ? [{ name: e.name, description: e.description, url: e.url }] : []
  })
}

// Fetches and checks a skill without saving it, so the person can read it first.
export async function fetchSkill(link: string): Promise<{ skill: Skill; text: string; source: string }> {
  const source = skillUrl(link)
  const text = await get(source)
  const skill = parseSkill(text)
  if (skill.description.length > 1024) throw new Error('The skill description is longer than 1024 characters') // the Agent Skills limit
  if (!skill.body || skill.body.length > MAX_BODY) throw new Error(`The skill steps must be 1 to ${MAX_BODY} characters`)
  return { skill, text, source }
}

export const skillSource = (dir: string, name: string) => readFile(join(dir, name, SOURCE), 'utf8').then((s) => s.trim(), () => null)

// Saves a fetched skill. A bundled or custom skill with the same name is never replaced; an installed one only with replace.
export async function installSkill(dir: string, f: { skill: Skill; text: string; source: string }, replace = false): Promise<Skill> {
  const folder = join(dir, f.skill.name)
  const exists = await readFile(join(folder, 'SKILL.md')).then(() => true, () => false)
  if (exists) {
    if (!(await skillSource(dir, f.skill.name))) throw new Error(`You already have a skill named ${f.skill.name} that was not installed from a link; it is kept`)
    if (!replace) throw new Error(`${f.skill.name} is already installed`)
  }
  await mkdir(folder, { recursive: true })
  await writeFile(join(folder, 'SKILL.md'), f.text)
  await writeFile(join(folder, SOURCE), `${f.source}\n`)
  return f.skill
}

// Removes an installed skill. Bundled and custom skills stay.
export async function uninstallSkill(dir: string, name: string) {
  if (!/^[a-z0-9-]+$/.test(name) || !(await skillSource(dir, name))) throw new Error('Only skills installed from a link can be removed')
  await rm(join(dir, name), { recursive: true })
}

export const skillText = (dir: string, name: string) => {
  if (!/^[a-z0-9-]+$/.test(name)) throw new Error('Unknown skill')
  return readFile(join(dir, name, 'SKILL.md'), 'utf8').catch(() => { throw new Error('Unknown skill') })
}

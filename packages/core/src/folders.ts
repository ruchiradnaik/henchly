// The folders a bot may tidy with the host_* tools (desktop app only; see apps/worker/src/host.ts).
import { homedir } from 'node:os'
import { join, parse, resolve } from 'node:path'

export const expandHome = (p: string) => (p === '~' || p.startsWith('~/') || p.startsWith('~\\') ? join(homedir(), p.slice(1)) : p)

// Checks a folder list from the bot editor. Returns absolute, deduplicated paths. Never a drive or filesystem root.
export function checkFolders(list: unknown): string[] {
  if (!Array.isArray(list) || list.some((x) => typeof x !== 'string')) throw new Error('Folders must be a list of paths')
  const out = [...new Set((list as string[]).map((x) => x.trim()).filter(Boolean).map((x) => resolve(expandHome(x))))]
  if (out.length > 20) throw new Error('At most 20 folders')
  const root = out.find((p) => parse(p).root === p)
  if (root) throw new Error(`${root} is a whole drive; pick a folder inside it`)
  return out
}

// Claude Code and Codex on this machine, signed in with the person's own accounts (desktop app).
// Claude: the long-lived token of `claude setup-token`, saved encrypted in `connections` (provider 'claude').
// Codex: the ChatGPT login of `codex login`, which Codex keeps in its own folder (~/.codex/auth.json).
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, join } from 'node:path'
import { and, eq } from 'drizzle-orm'
import { db } from './db.ts'
import { connections } from './schema.ts'
import { decryptSecret } from './crypto.ts'

export type Agent = 'claude' | 'codex'
export const AGENT_BIN: Record<Agent, () => string> = {
  claude: () => process.env.HENCHLY_CLAUDE_BIN || 'claude',
  codex: () => process.env.HENCHLY_CODEX_BIN || 'codex',
}

// Environment for a CLI child: the desktop app starts without the login shell's PATH, so the usual install folders are added.
// Henchly's own secrets never reach it, and API keys are removed so the CLI uses the person's own sign-in.
export function cliEnv(extra: Record<string, string> = {}) {
  const env: Record<string, string> = {}
  for (const [k, v] of Object.entries(process.env))
    if (v !== undefined && !/^(HENCHLY_|BETTER_AUTH|DATABASE_URL|GOOGLE_CLIENT|TELEGRAM|SLACK|TEAMS|COMPOSIO|OP_SERVICE|ANTHROPIC_API_KEY|OPENAI_API_KEY|CLAUDE_CODE_OAUTH_TOKEN|ANTHROPIC_AUTH_TOKEN)/.test(k)) env[k] = v
  const dirs = [join(homedir(), '.local', 'bin'), join(homedir(), '.claude', 'local'), '/opt/homebrew/bin', '/usr/local/bin', join(homedir(), '.npm-global', 'bin')]
  env.PATH = [env.PATH ?? '', ...dirs].filter(Boolean).join(delimiter)
  return { ...env, ...extra }
}

// Full path of a CLI, or null when it is not installed.
export function whichCli(agent: Agent): string | null {
  const bin = AGENT_BIN[agent]()
  if (bin.includes('/') || bin.includes('\\')) return existsSync(bin) ? bin : null
  const exts = process.platform === 'win32' ? ['.exe', '.cmd', ''] : ['']
  for (const dir of cliEnv().PATH!.split(delimiter)) for (const ext of exts) if (dir && existsSync(join(dir, bin + ext))) return join(dir, bin + ext)
  return null
}

export const codexSignedIn = () => existsSync(join(process.env.CODEX_HOME || join(homedir(), '.codex'), 'auth.json'))

// The person's Claude token, decrypted for one CLI call. Never logged or put in a prompt.
export async function claudeToken(userId: string): Promise<string | null> {
  const row = await db.query.connections.findFirst({ where: and(eq(connections.userId, userId), eq(connections.provider, 'claude')) })
  return row ? decryptSecret(row.refreshEnc) : null
}

// A Claude sign-in token as `claude setup-token` prints it. Terminal colour codes are removed first.
export const CLAUDE_TOKEN_RE = /sk-ant-o?at01-[A-Za-z0-9_-]{20,}/ // newer claude prints sk-ant-at01-, older sk-ant-oat01-
// CSI and OSC codes, charset switches (ESC ( B), and other control characters except newline.
export const stripAnsi = (s: string) => s.replace(/\x1b\[[0-9;?<>=]*[ -/]*[@-~]|\x1b\][^\x07]*\x07|\x1b[()*+][0-9A-Za-z]|\x1b[=>78]|[\x00-\x09\x0b-\x1f\x7f]/g, '')

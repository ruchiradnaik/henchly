// Sign-in for Claude Code and Codex bots (desktop app), and Composio apps for every bot.
// Claude: "Sign in with Claude" runs `claude setup-token` in a terminal; the token is saved encrypted the moment it is printed, and never shown.
// Codex: "Sign in with ChatGPT" runs `codex login`, which keeps its own login in ~/.codex.
import { spawn, type ChildProcess } from 'node:child_process'
import type { Context, Hono } from 'hono'
import { and, eq } from 'drizzle-orm'
import {
  db, audit, connections, encryptSecret, whichCli, cliEnv, codexSignedIn, stripAnsi, CLAUDE_TOKEN_RE,
  composioOn, composioApps, composioConnected, composioLink, composioSearch, composioAdd, type Agent,
} from '@henchly/core'

type App = Hono<{ Variables: { userId: string } }>
export type Job = { running: boolean; code: number | null; lines: string[]; send: (text: string) => void; stop: () => void }

const ARGS: Record<Agent, string[]> = { claude: ['setup-token'], codex: ['login'] }

// Runs a sign-in command under a terminal (both CLIs want one), 1000 columns wide so a token is printed on one line.
// onToken gets a Claude token as soon as it appears; shown lines have it replaced.
export function startSignIn(agent: Agent, onToken?: (token: string) => void): Job {
  const bin = whichCli(agent)
  if (!bin) throw new Error(`${agent === 'claude' ? 'Claude Code' : 'Codex'} is not installed on this computer. Install it, then try again.`)
  const tty = 'stty cols 1000 rows 50 2>/dev/null; exec "$HENCHLY_CLI_BIN" ' + ARGS[agent].join(' ')
  const env = cliEnv({ HENCHLY_CLI_BIN: bin, HENCHLY_TTY: tty, COLUMNS: '1000', LINES: '50' })
  // `script` gives the command a terminal. It refuses sockets (Node's stdio, and macOS named pipes) but takes plain pipes,
  // so input and output go through `cat`. The input feeder is stopped when the command ends, and its exit code is kept.
  const script = process.platform === 'darwin' ? 'script -q /dev/null sh -c "$HENCHLY_TTY"' : 'script -qfec "$HENCHLY_TTY" /dev/null'
  const sh = `set -o pipefail 2>/dev/null; d=$(mktemp -d) || exit 1; exec 3<&0; { cat <&3 & echo $! >"$d/c"; wait; } | { ${script} 2>&1 | cat; s=$?; kill $(cat "$d/c") 2>/dev/null; rm -rf "$d"; exit $s; }`
  let p: ChildProcess
  if (process.platform !== 'win32') p = spawn('sh', ['-c', sh], { env, detached: true }) // own process group, so stop() ends script and the CLI too
  else p = spawn(bin, ARGS[agent], { env, shell: /\.cmd$/i.test(bin) }) // Windows: no terminal; COLUMNS keeps lines wide
  let raw = ''
  let saved = false
  const job: Job = {
    running: true, code: null, lines: [],
    send: (text) => { p.stdin?.write(`${text}\r`) },
    stop: () => { try { if (process.platform !== 'win32' && p.pid) process.kill(-p.pid); else p.kill() } catch { /* already gone */ } },
  }
  const onData = (d: Buffer) => {
    raw = (raw + d.toString()).slice(-200_000)
    const text = stripAnsi(raw)
    const m = text.match(CLAUDE_TOKEN_RE)
    if (m && !saved && agent === 'claude') { saved = true; onToken?.(m[0]) }
    job.lines = text.replace(new RegExp(CLAUDE_TOKEN_RE.source, 'g'), '[token saved]').split('\n').map((l) => l.trimEnd()).filter(Boolean).slice(-60)
  }
  p.stdout?.on('data', onData)
  if (process.platform === 'win32') p.stderr?.on('data', onData) // elsewhere the command's errors already come through script; sh's own job notices are left out
  p.on('error', (e) => { job.lines.push(`Could not start: ${e.message}`); job.running = false })
  p.on('close', (code) => {
    job.running = false; job.code = code
    // Ended without a token: keep the last lines in the log (no token in them) so a failed sign-in can be diagnosed.
    if (agent === 'claude' && !saved) console.error(`claude sign-in ended (exit ${code}) without a token. Last lines:\n${job.lines.slice(-8).join('\n').replace(/sk-ant-[\w-]+/g, '[token]')}`)
  })
  return job
}

async function saveClaudeToken(userId: string, token: string) {
  const row = { userId, provider: 'claude' as const, refreshEnc: encryptSecret(token.trim()), scopes: '' }
  await db.insert(connections).values(row).onConflictDoUpdate({ target: [connections.userId, connections.provider], set: { refreshEnc: row.refreshEnc } })
  await db.insert(audit).values({ botId: '', action: 'claude-signed-in', detail: { userId } })
}

const jobs = new Map<string, Job>() // `${userId}:${agent}`
const isAgent = (s: string): s is Agent => s === 'claude' || s === 'codex'

// Composio sends the browser back here after a connect (no Henchly session in the system browser, so this is public).
export function agentPublicRoutes(app: App, o: { desktop: boolean; appBase: string; page: (c: Context, title: string, text: string) => Response | Promise<Response> }) {
  app.get('/composio/done', (c) => {
    const ok = c.req.query('status') !== 'failed'
    return o.desktop
      ? o.page(c, ok ? 'App connected' : 'App was not connected', ok ? 'Close this tab and go back to the Henchly app.' : 'Return to the Henchly app and try again.')
      : c.redirect(`${o.appBase}/app/?composio=${ok ? 'connected' : 'failed'}`)
  })
}

export function agentRoutes(app: App, o: { desktop: boolean; appBase: string }) {
  app.get('/agents', async (c) => {
    if (!o.desktop) return c.json({ available: false })
    const userId = c.get('userId')
    const signedIn = !!(await db.query.connections.findFirst({ where: and(eq(connections.userId, userId), eq(connections.provider, 'claude')) }))
    const job = (a: Agent) => { const j = jobs.get(`${userId}:${a}`); return j && { running: j.running, code: j.code, lines: j.lines } }
    return c.json({
      available: true,
      claude: { installed: !!whichCli('claude'), signedIn, job: job('claude') },
      codex: { installed: !!whichCli('codex'), signedIn: codexSignedIn(), job: job('codex') },
    })
  })

  app.post('/agents/:who/sign-in', (c) => {
    const who = c.req.param('who')
    if (!o.desktop || !isAgent(who)) return c.json({ error: 'Sign-in for Claude Code and Codex is in the desktop app.' }, 400)
    const userId = c.get('userId')
    const key = `${userId}:${who}`
    jobs.get(key)?.stop()
    try {
      jobs.set(key, startSignIn(who, (t) => { saveClaudeToken(userId, t).catch((e) => console.error(`claude sign-in save failed: ${(e as Error).message}`)) }))
    } catch (e) { return c.json({ error: (e as Error).message }, 400) }
    return c.json({ ok: true })
  })

  // Some sign-ins ask for a code from the browser page: it is typed into the running command.
  app.post('/agents/:who/input', async (c) => {
    const j = jobs.get(`${c.get('userId')}:${c.req.param('who')}`)
    if (!j?.running) return c.json({ error: 'Nothing is waiting for input.' }, 400)
    const { text } = await c.req.json<{ text?: string }>()
    j.send(String(text ?? '').trim())
    return c.json({ ok: true })
  })

  // Fallback: paste the token printed by `claude setup-token` run by hand.
  app.post('/agents/claude/token', async (c) => {
    if (!o.desktop) return c.json({ error: 'Desktop app only.' }, 400)
    const { token } = await c.req.json<{ token?: string }>()
    const t = token?.trim() ?? ''
    if (!CLAUDE_TOKEN_RE.test(t)) return c.json({ error: t.includes('#')
      ? 'That is the code from the browser page. Press Sign in with Claude again, approve in the browser, then paste the code into the code box while sign-in is running.'
      : 'That is not a Claude token (it starts with sk-ant-at01- or sk-ant-oat01-).' }, 400)
    await saveClaudeToken(c.get('userId'), t)
    return c.json({ ok: true })
  })

  app.delete('/agents/claude', async (c) => {
    await db.delete(connections).where(and(eq(connections.userId, c.get('userId')), eq(connections.provider, 'claude')))
    return c.json({ ok: true })
  })

  app.get('/composio', async (c) => {
    if (!composioOn()) return c.json({ available: false, apps: [] })
    const connected = await composioConnected(c.get('userId')).catch((e) => { console.error(`composio: ${(e as Error).message}`); return null })
    return c.json({ available: true, error: connected ? undefined : 'Could not reach Composio.', apps: [...(await composioApps()).keys()].map((slug) => ({ slug, connected: !!connected?.has(slug) })) })
  })

  // Find apps to add, then add one to the Composio project (shared by all bots).
  app.get('/composio/search', async (c) => {
    const q = (c.req.query('q') ?? '').trim().slice(0, 60)
    if (!composioOn()) return c.json({ apps: [] })
    try { return c.json({ apps: await composioSearch(q) }) } catch (e) { return c.json({ error: (e as Error).message }, 502) }
  })

  app.post('/composio/apps', async (c) => {
    if (!composioOn()) return c.json({ error: 'Composio is not set up.' }, 400)
    const { slug } = await c.req.json<{ slug?: string }>().catch(() => ({ slug: undefined }))
    try {
      await composioAdd(String(slug ?? ''))
      await db.insert(audit).values({ botId: '', action: 'composio-app-added', detail: { userId: c.get('userId'), slug } })
      return c.json({ ok: true })
    } catch (e) { return c.json({ error: (e as Error).message }, 400) }
  })

  app.post('/composio/connect/:app', async (c) => {
    try {
      return c.json({ url: await composioLink(c.get('userId'), c.req.param('app'), `${o.appBase}/api/composio/done`) })
    } catch (e) { return c.json({ error: (e as Error).message }, 400) }
  })
}

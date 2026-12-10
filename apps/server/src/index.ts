import { Hono, type Context } from 'hono'
import { streamSSE } from 'hono/streaming'
import { getCookie, setCookie, deleteCookie } from 'hono/cookie'
import { serve } from '@hono/node-server'
import { serveStatic } from '@hono/node-server/serve-static'
import { EventEmitter } from 'node:events'
import { randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import pg from 'pg'
import { PgBoss } from 'pg-boss'
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm'
import {
  db, pool, migrateDb, bots, items, runs, memory, audit, connections, encryptSecret, decryptSecret, loadSkills, createSkill,
  CHANNEL, JOB_RUN, JOB_KEY_TEST, type BusEvent, type Provider,
} from '@henchly/core'
import { startTelegram, forward } from './telegram.ts'

const DB_URL = process.env.DATABASE_URL ?? 'postgres://botyard:botyard@localhost:5432/botyard'
const PROVIDERS: Provider[] = ['anthropic', 'openai', 'google', 'xai', 'openrouter', 'ollama']
const SKILLS_DIR = process.env.HENCHLY_SKILLS_DIR ?? fileURLToPath(new URL('../../../skills', import.meta.url))
await migrateDb()
const { auth, enabledProviders } = await import('./auth.ts') // after migrations, so its tables exist

const boss = new PgBoss(DB_URL)
boss.on('error', (e) => console.error('queue error:', e.message))
await boss.start()
for (const q of [JOB_RUN, JOB_KEY_TEST]) await boss.createQueue(q)

// Worker events arrive over Postgres NOTIFY and fan out per bot.
const bus = new EventEmitter().setMaxListeners(0)
const listener = new pg.Client({ connectionString: DB_URL })
await listener.connect()
await listener.query(`LISTEN ${CHANNEL}`)
listener.on('notification', (n) => { const e = JSON.parse(n.payload ?? '{}') as BusEvent; bus.emit(e.botId, e); forward(e) })

const app = new Hono<{ Variables: { userId: string } }>().basePath('/api')

app.on(['GET', 'POST'], '/auth/*', (c) => auth.handler(c.req.raw))
app.get('/login-options', (c) => c.json({ providers: enabledProviders, emailPassword: true }))

// Everything else needs a signed-in user, and only sees that user's bots.
app.use('*', async (c, next) => {
  const s = await auth.api.getSession({ headers: c.req.raw.headers })
  if (!s) return c.json({ error: 'Sign in first' }, 401)
  c.set('userId', s.user.id)
  await next()
})
const newId = (p: string) => `${p}_${randomUUID().slice(0, 8)}`
const hhmm = () => new Date().toTimeString().slice(0, 5)
const ACTIVE = ['queued', 'running', 'waiting'] as const

// Public shape of a bot. Never includes keyEnc.
async function publicBots(userId: string, botId?: string) {
  const rows = await db.select().from(bots).where(and(eq(bots.userId, userId), botId ? eq(bots.id, botId) : undefined)).orderBy(asc(bots.createdAt))
  const active = await db.select({ botId: runs.botId, status: runs.status }).from(runs).where(inArray(runs.status, [...ACTIVE]))
  return rows.map(({ keyEnc, userId, createdAt, ...b }) => {
    const st = active.filter((r) => r.botId === b.id).map((r) => r.status)
    return { ...b, hasKey: !!keyEnc, state: st.includes('waiting') ? 'needs-you' : st.length ? 'working' : 'idle' }
  })
}
const getBot = (c: Ctx, id: string) => db.query.bots.findFirst({ where: and(eq(bots.id, id), eq(bots.userId, c.get('userId'))) })

type Ctx = Context<{ Variables: { userId: string } }>
type BotInput = { name?: string; job?: string; provider?: string; model?: string; baseUrl?: string | null; apiKey?: string; skills?: string[]; connectors?: string[] }
const CONNECTORS = ['gmail', 'calendar']
async function botFields(b: BotInput, creating: boolean) {
  const out: Partial<typeof bots.$inferInsert> = {}
  if (creating || b.name !== undefined) { if (!b.name?.trim()) throw new Error('Name is required'); out.name = b.name.trim() }
  if (b.job !== undefined) out.job = b.job.trim()
  if (creating || b.provider !== undefined) { if (!PROVIDERS.includes(b.provider as Provider)) throw new Error(`Provider must be one of ${PROVIDERS.join(', ')}`); out.provider = b.provider as Provider }
  if (creating || b.model !== undefined) { if (!b.model?.trim()) throw new Error('Model is required'); out.model = b.model.trim() }
  if (b.baseUrl !== undefined) out.baseUrl = b.baseUrl?.trim() || null
  if (b.apiKey?.trim()) out.keyEnc = encryptSecret(b.apiKey.trim())
  if (b.skills !== undefined) {
    const known = await loadSkills(SKILLS_DIR)
    const bad = b.skills.filter((s) => !known.has(s))
    if (bad.length) throw new Error(`Unknown skills: ${bad.join(', ')}`)
    out.skills = b.skills
  }
  if (b.connectors !== undefined) {
    const bad = b.connectors.filter((x) => !CONNECTORS.includes(x))
    if (bad.length) throw new Error(`Unknown connectors: ${bad.join(', ')}`)
    out.connectors = [...new Set(b.connectors)]
  }
  return out
}
const body = <T>(c: Context) => c.req.json<T>().catch(() => ({}) as T)

app.get('/bots', async (c) => c.json(await publicBots(c.get('userId'))))

app.post('/bots', async (c) => {
  try {
    const f = await botFields(await body<BotInput>(c), true)
    const id = newId('bot')
    await db.insert(bots).values({ ...(f as typeof bots.$inferInsert), id, userId: c.get('userId') })
    return c.json((await publicBots(c.get('userId'), id))[0], 201)
  } catch (e) { return c.json({ error: (e as Error).message }, 400) }
})

app.patch('/bots/:id', async (c) => {
  const id = c.req.param('id')
  if (!(await getBot(c, id))) return c.json({ error: 'Unknown bot' }, 404)
  try {
    const f = await botFields(await body<BotInput>(c), false)
    if (Object.keys(f).length) await db.update(bots).set(f).where(eq(bots.id, id))
    return c.json((await publicBots(c.get('userId'), id))[0])
  } catch (e) { return c.json({ error: (e as Error).message }, 400) }
})

app.get('/skills', async (c) => c.json([...(await loadSkills(SKILLS_DIR)).values()].map(({ name, description }) => ({ name, description }))))

// A custom skill from the bot editor. Saved in the shared skills/ folder; the install has one owner.
app.post('/skills', async (c) => {
  const b = await c.req.json<{ name?: unknown; description?: unknown; instructions?: unknown }>().catch(() => ({}) as Record<string, unknown>)
  if (typeof b.name !== 'string' || typeof b.description !== 'string' || typeof b.instructions !== 'string') return c.json({ error: 'Name, description and instructions are required' }, 400)
  try {
    const s = await createSkill(SKILLS_DIR, { name: b.name, description: b.description, instructions: b.instructions })
    return c.json({ name: s.name, description: s.description }, 201)
  } catch (err) {
    return c.json({ error: (err as Error).message }, 400)
  }
})

// Google for Gmail and Calendar. Our own small OAuth flow (not sign-in), so the refresh token is encrypted with the master key like bot keys.
const G = { id: process.env.GOOGLE_CLIENT_ID, secret: process.env.GOOGLE_CLIENT_SECRET }
const APP_BASE = (process.env.BETTER_AUTH_URL ?? 'http://localhost:5173').replace(/\/$/, '')
const G_REDIRECT = `${APP_BASE}/api/connect/google/callback`
const G_SCOPES = ['gmail.readonly', 'gmail.compose', 'calendar.calendarlist.readonly', 'calendar.events', 'calendar.events.freebusy'].map((s) => `https://www.googleapis.com/auth/${s}`)

app.get('/connections', async (c) => {
  const row = await db.query.connections.findFirst({ where: and(eq(connections.userId, c.get('userId')), eq(connections.provider, 'google')) })
  return c.json({ google: { available: !!(G.id && G.secret), connected: !!row } })
})

app.get('/connect/google', (c) => {
  if (!G.id || !G.secret) return c.json({ error: 'Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in .env first' }, 400)
  const state = randomUUID()
  setCookie(c, 'henchly_google_state', state, { httpOnly: true, sameSite: 'Lax', path: '/api/connect', maxAge: 600, secure: APP_BASE.startsWith('https') })
  const q = new URLSearchParams({ client_id: G.id, redirect_uri: G_REDIRECT, response_type: 'code', scope: G_SCOPES.join(' '), access_type: 'offline', prompt: 'consent', state })
  return c.redirect(`https://accounts.google.com/o/oauth2/v2/auth?${q}`)
})

app.get('/connect/google/callback', async (c) => {
  const back = (result: string) => c.redirect(`${APP_BASE}/app/?google=${result}`)
  const state = getCookie(c, 'henchly_google_state')
  deleteCookie(c, 'henchly_google_state', { path: '/api/connect' })
  if (!state || c.req.query('state') !== state) return back('failed')
  const code = c.req.query('code')
  if (!code) return back(c.req.query('error') === 'access_denied' ? 'denied' : 'failed')
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    body: new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: G_REDIRECT, client_id: G.id ?? '', client_secret: G.secret ?? '' }),
  })
  const tok = (await res.json()) as { refresh_token?: string; scope?: string; error?: string }
  if (!tok.refresh_token) { console.error(`google connect failed: ${tok.error ?? res.status}`); return back('failed') }
  const row = { userId: c.get('userId'), provider: 'google' as const, refreshEnc: encryptSecret(tok.refresh_token), scopes: tok.scope ?? '' }
  await db.insert(connections).values(row).onConflictDoUpdate({ target: [connections.userId, connections.provider], set: { refreshEnc: row.refreshEnc, scopes: row.scopes } })
  await db.insert(audit).values({ botId: '', action: 'google-connected', detail: { userId: row.userId, scopes: row.scopes } })
  return back('connected')
})

// Disconnect: forget the token and ask Google to revoke it (best effort).
app.delete('/connections/google', async (c) => {
  const [row] = await db.delete(connections).where(and(eq(connections.userId, c.get('userId')), eq(connections.provider, 'google'))).returning()
  await db.update(bots).set({ connectors: [] }).where(eq(bots.userId, c.get('userId')))
  if (row) await fetch('https://oauth2.googleapis.com/revoke', { method: 'POST', body: new URLSearchParams({ token: decryptSecret(row.refreshEnc) }) }).catch(() => {})
  return c.json({ ok: true })
})

// The key is decrypted only in the worker, so the test runs there and reports back over the bus.
app.post('/bots/:id/test-key', async (c) => {
  const botId = c.req.param('id')
  if (!(await getBot(c, botId))) return c.json({ error: 'Unknown bot' }, 404)
  const result = await new Promise<{ ok: boolean; message: string }>((resolve) => {
    const timer = setTimeout(() => done({ ok: false, message: 'No answer from the worker. Is it running (pnpm dev)?' }), 30_000)
    const on = (e: BusEvent) => { if (e.event === 'key-test') done(e) }
    const done = (r: { ok: boolean; message: string }) => { clearTimeout(timer); bus.off(botId, on); resolve({ ok: r.ok, message: r.message }) }
    bus.on(botId, on)
    boss.send(JOB_KEY_TEST, { botId }).catch((e: Error) => done({ ok: false, message: e.message }))
  })
  return c.json(result)
})

app.get('/bots/:id/thread', async (c) => {
  const botId = c.req.param('id')
  if (!(await getBot(c, botId))) return c.json({ error: 'Unknown bot' }, 404)
  const rows = await db.select().from(items).where(eq(items.botId, botId)).orderBy(asc(items.createdAt))
  return c.json({ items: rows.map((r) => r.data) })
})

app.get('/bots/:id/memory', async (c) =>
  !(await getBot(c, c.req.param('id'))) ? c.json({ error: 'Unknown bot' }, 404) : c.json(await db.select({ id: memory.id, fact: memory.fact }).from(memory).where(eq(memory.botId, c.req.param('id'))).orderBy(desc(memory.createdAt))))

app.delete('/bots/:id/memory/:factId', async (c) => {
  if (!(await getBot(c, c.req.param('id')))) return c.json({ error: 'Unknown bot' }, 404)
  const gone = await db.delete(memory).where(and(eq(memory.botId, c.req.param('id')), eq(memory.id, Number(c.req.param('factId'))))).returning()
  return gone.length ? c.json({ ok: true }) : c.json({ error: 'Fact not found' }, 404)
})

// Streams a run's events until it pauses, finishes or fails. Subscribes before starting so nothing is missed.
function streamRun(c: Context, botId: string, task: string | null, start: () => Promise<unknown>) {
  return streamSSE(c, async (s) => {
    const queue: BusEvent[] = []
    let wake = () => {}
    const on = (e: BusEvent) => { queue.push(e); wake() }
    bus.on(botId, on)
    s.onAbort(() => { bus.off(botId, on); wake() })
    try {
      if (task) await s.writeSSE({ event: 'thinking', data: JSON.stringify({ task }) })
      await start()
      for (;;) {
        if (!queue.length) await new Promise<void>((r) => { wake = r; setTimeout(r, 15_000) })
        if (s.aborted) return
        if (!queue.length) { await s.writeSSE({ event: 'ping', data: '{}' }); continue }
        const e = queue.shift()!
        if (e.event === 'item') {
          const row = await db.query.items.findFirst({ where: eq(items.id, e.itemId) })
          if (row) await s.writeSSE({ event: 'item', data: JSON.stringify(row.data) })
        } else if (e.event === 'error') {
          await s.writeSSE({ event: 'done', data: JSON.stringify({ error: e.message }) }); return
        } else if (e.event === 'done' || e.event === 'paused') {
          await s.writeSSE({ event: 'done', data: '{}' }); return
        }
      }
    } finally { bus.off(botId, on) }
  })
}

const recentChat = async (botId: string) => {
  const rows = await db.select().from(items).where(and(eq(items.botId, botId), inArray(items.kind, ['user', 'bot']))).orderBy(desc(items.createdAt)).limit(20) // shortcut: last 20 messages as context; summarise older history when threads get long.
  return rows.reverse().map((r) => ({ role: r.kind === 'user' ? 'user' : 'assistant', content: String(r.data.text) }))
}

// Records the person's message and a queued run. The caller sends the job, so a web stream can subscribe first.
async function newRun(userId: string, botId: string, text: string) {
  if (!(await db.query.bots.findFirst({ where: and(eq(bots.id, botId), eq(bots.userId, userId)) }))) return { error: 'Unknown bot', code: 404 as const }
  const busy = await db.query.runs.findFirst({ where: and(eq(runs.botId, botId), inArray(runs.status, [...ACTIVE])) })
  if (busy) return { error: busy.status === 'waiting' ? 'The bot is waiting for you. Answer its card first' : 'The bot is still working', code: 409 as const }

  const runId = newId('run')
  const history = await recentChat(botId)
  const itemId = newId('u')
  await db.insert(items).values({ id: itemId, botId, runId, kind: 'user', data: { kind: 'user', id: itemId, text, time: hhmm() } })
  await db.insert(runs).values({ id: runId, botId, messages: [...history, { role: 'user', content: text }] })
  return { runId }
}

app.post('/bots/:id/messages', async (c) => {
  const botId = c.req.param('id')
  const text = (await body<{ text?: string }>(c)).text?.trim()
  if (!text) return c.json({ error: 'Message is empty' }, 400)
  const r = await newRun(c.get('userId'), botId, text)
  if ('error' in r) return c.json({ error: r.error }, r.code)
  return streamRun(c, botId, text, () => boss.send(JOB_RUN, { runId: r.runId }))
})

// Decides a pending card once (atomic on status) and records it. The caller resumes the run.
async function decide(userId: string, kind: 'approval' | 'takeover', id: string, status: string, channel: 'web' | 'telegram') {
  const [row] = await db.update(items)
    .set({ data: sql`jsonb_set(${items.data}, '{status}', to_jsonb(${status}::text))` })
    .where(and(eq(items.id, id), eq(items.kind, kind), sql`${items.data}->>'status' = 'pending'`,
      inArray(items.botId, db.select({ id: bots.id }).from(bots).where(eq(bots.userId, userId)))))
    .returning()
  if (!row) {
    const found = await db.query.items.findFirst({ where: and(eq(items.id, id), eq(items.kind, kind)) })
    const exists = found && (await db.query.bots.findFirst({ where: and(eq(bots.id, found.botId), eq(bots.userId, userId)) }))
    return { error: exists ? 'Already decided' : `${kind === 'approval' ? 'Approval' : 'Takeover'} not found`, code: exists ? 409 as const : 404 as const }
  }
  await db.insert(audit).values({ botId: row.botId, runId: row.runId, action: kind === 'approval' ? `approval-${status}` : 'takeover-handed-back', detail: { itemId: id, channel } })
  return { row }
}
const resume = (row: typeof items.$inferSelect) => row.runId ? boss.send(JOB_RUN, { runId: row.runId }) : null

async function decideCard(c: Ctx, kind: 'approval' | 'takeover', status: string) {
  const id = c.req.param('id')!
  const r = await decide(c.get('userId'), kind, id, status, 'web')
  if ('error' in r) return c.json({ error: r.error }, r.code)
  return streamRun(c, r.row.botId, null, async () => {
    bus.emit(r.row.botId, { botId: r.row.botId, event: 'item', itemId: id } satisfies BusEvent)
    await resume(r.row)
  })
}

app.post('/approvals/:id', async (c) => {
  const { decision } = await body<{ decision?: string }>(c)
  if (decision !== 'approved' && decision !== 'denied') return c.json({ error: 'Decision must be approved or denied' }, 400)
  return decideCard(c, 'approval', decision)
})

app.post('/takeovers/:id/hand-back', (c) => decideCard(c, 'takeover', 'done'))

startTelegram({
  startRun: async (userId, botId, text) => {
    const r = await newRun(userId, botId, text)
    if (r.error !== undefined) return { error: r.error }
    await boss.send(JOB_RUN, { runId: r.runId })
    return { ok: true }
  },
  decide: async (userId, kind, id, status) => {
    const r = await decide(userId, kind, id, status, 'telegram')
    if (r.error !== undefined) return { error: r.error }
    await resume(r.row)
    return { ok: true }
  },
})

const port = Number(process.env.API_PORT ?? 8787)
// Desktop app: the API also serves the built web app, so pages and /api share one origin (cookies, OAuth callbacks).
const WEB_DIST = process.env.HENCHLY_WEB_DIST
const root = new Hono().route('/', app)
if (WEB_DIST) {
  root.get('/', (c) => c.redirect('/app/'))
  root.use('/*', serveStatic({ root: WEB_DIST }))
}
serve({ fetch: root.fetch, port, ...(process.env.API_HOST && { hostname: process.env.API_HOST }) }, () => console.log(`api on http://localhost:${port}`))
process.on('SIGTERM', () => { boss.stop().finally(() => pool.end()).finally(() => process.exit(0)) })

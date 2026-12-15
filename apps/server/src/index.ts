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
  db, pool, migrateDb, bots, items, runs, chats, memory, widgets, audit, connections, routines, encryptSecret, decryptSecret, loadSkills, createSkill,
  composioApps, checkFolders, registryIndex, fetchSkill, installSkill, uninstallSkill, skillSource, skillText, CHANNEL, JOB_RUN, JOB_KEY_TEST, JOB_ROUTINE, JOB_POLL, JOB_EMAIL, publish, newId, currentChat, handoffDone, type BusEvent, type Provider,
} from '@henchly/core'
import { setChannelDeps, forward } from './channels.ts'
import { startTelegram } from './telegram.ts'
import { startSlack } from './slack.ts'
import { startTeams } from './teams.ts'
import { routineFields, checkRoutine, syncSchedule, type RoutineInput } from './routines.ts'
import { agentRoutes, agentPublicRoutes } from './agents.ts'

const DB_URL = process.env.DATABASE_URL ?? 'postgres://botyard:botyard@localhost:5432/botyard'
const PROVIDERS: Provider[] = ['anthropic', 'openai', 'google', 'xai', 'openrouter', 'ollama', 'claude-code', 'codex']
const CLI_PROVIDERS: Provider[] = ['claude-code', 'codex'] // need the person's own CLI on this machine
const SKILLS_DIR = process.env.HENCHLY_SKILLS_DIR ?? fileURLToPath(new URL('../../../skills', import.meta.url))
await migrateDb()
const { auth, enabledProviders } = await import('./auth.ts') // after migrations, so its tables exist

const boss = new PgBoss(DB_URL)
boss.on('error', (e) => console.error('queue error:', e.message))
await boss.start()
for (const q of [JOB_RUN, JOB_KEY_TEST, JOB_ROUTINE, JOB_POLL, JOB_EMAIL]) await boss.createQueue(q)

// Worker events arrive over Postgres NOTIFY and fan out per bot.
const bus = new EventEmitter().setMaxListeners(0)
const listener = new pg.Client({ connectionString: DB_URL })
await listener.connect()
await listener.query(`LISTEN ${CHANNEL}`)
listener.on('notification', (n) => { const e = JSON.parse(n.payload ?? '{}') as BusEvent; bus.emit(e.botId, e); bus.emit('*', e); forward(e) })

const app = new Hono<{ Variables: { userId: string } }>().basePath('/api')

app.on(['GET', 'POST'], '/auth/*', (c) => auth.handler(c.req.raw))
app.get('/login-options', (c) => c.json({ providers: enabledProviders, emailPassword: true, desktop: DESKTOP }))

// Desktop app: Google refuses sign-in inside embedded app windows, so the app opens /api/desktop/browser/* pages
// in the system browser. The browser does the OAuth round trip; the app then claims the session with a one-time nonce.
const DESKTOP = !!process.env.HENCHLY_DESKTOP
const TTL = 10 * 60_000
const handoffs = new Map<string, { at: number; provider: string; cookie?: string }>()
const tickets = new Map<string, { at: number; userId: string }>()
const gStates = new Map<string, { at: number; userId: string }>()
function live<T extends { at: number }>(m: Map<string, T>, k: string | undefined) {
  const v = k ? m.get(k) : undefined
  if (v && Date.now() - v.at < TTL) return v
  if (k) m.delete(k)
}
const esc = (t: string) => t.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`)
const page = (c: Context, title: string, text: string) => c.html(`<!doctype html><meta charset="utf-8"><meta name="color-scheme" content="light dark"><title>Henchly</title>
<body style="font:16px/1.5 system-ui,sans-serif;display:grid;place-items:center;min-height:90vh;margin:0"><main style="max-width:420px;padding:24px"><h1 style="font-size:22px;margin:0 0 8px">${esc(title)}</h1><p style="margin:0;opacity:.75">${esc(text)}</p></main>`)
const sessionCookie = async () => (await auth.$context).authCookies.sessionToken.name

app.post('/desktop/sign-in', async (c) => {
  const { provider } = await body<{ provider?: string }>(c)
  if (!DESKTOP || !provider || !enabledProviders.includes(provider)) return c.json({ error: 'This sign-in option is not set up' }, 400)
  const nonce = randomUUID()
  handoffs.set(nonce, { at: Date.now(), provider })
  return c.json({ nonce, url: `${APP_BASE}/api/desktop/browser/sign-in/${nonce}` })
})

app.get('/desktop/browser/sign-in/:nonce', async (c) => {
  const nonce = c.req.param('nonce')
  const h = live(handoffs, nonce)
  if (!h) return page(c, 'This link expired', 'Start again from the Henchly app.')
  const res = await auth.api.signInSocial({
    body: { provider: h.provider as 'google', callbackURL: `/api/desktop/browser/signed-in/${nonce}`, errorCallbackURL: '/api/desktop/browser/failed', disableRedirect: true },
    headers: c.req.raw.headers, asResponse: true,
  })
  const { url } = (await res.json().catch(() => ({}))) as { url?: string }
  if (!url) return page(c, 'Sign-in failed', 'Return to the Henchly app and try again.')
  const r = c.redirect(url)
  for (const ck of res.headers.getSetCookie()) r.headers.append('set-cookie', ck) // OAuth state cookie, needed by the callback in this browser
  return r
})

app.get('/desktop/browser/signed-in/:nonce', async (c) => {
  const h = live(handoffs, c.req.param('nonce'))
  const s = await auth.api.getSession({ headers: c.req.raw.headers })
  const token = getCookie(c, await sessionCookie())
  if (!h || !s || !token) return page(c, 'Sign-in failed', 'Return to the Henchly app and try again.')
  h.cookie = token
  return page(c, 'You are signed in', 'Close this tab and go back to the Henchly app.')
})

app.get('/desktop/browser/failed', (c) => page(c, 'Sign-in failed', c.req.query('error_description') ?? c.req.query('error') ?? 'Return to the Henchly app and try again.'))

// The app polls this until the browser has finished. One use only.
app.post('/desktop/claim/:nonce', async (c) => {
  const nonce = c.req.param('nonce')
  const h = live(handoffs, nonce)
  if (!h?.cookie) return c.json({ ready: false })
  handoffs.delete(nonce)
  setCookie(c, await sessionCookie(), h.cookie, { httpOnly: true, sameSite: 'Lax', path: '/', maxAge: 7 * 86400 })
  return c.json({ ready: true })
})

// Connect Google from the desktop app: the app gets a one-use ticket, then opens this page in the system browser.
app.get('/desktop/browser/connect-google/:ticket', (c) => {
  const t = live(tickets, c.req.param('ticket'))
  if (!t) return page(c, 'This link expired', 'Start again from the Henchly app.')
  tickets.delete(c.req.param('ticket'))
  return googleConsent(c, t.userId)
})

// Google's redirect back. The state ties it to the person who started it, so it needs no session (the browser may have none).
app.get('/connect/google/callback', async (c) => {
  const back = (result: 'connected' | 'denied' | 'failed') => DESKTOP
    ? page(c, result === 'connected' ? 'Google is connected' : 'Google was not connected', result === 'connected' ? 'Close this tab and go back to the Henchly app.' : 'Return to the Henchly app and try again.')
    : c.redirect(`${APP_BASE}/app/?google=${result}`)
  const cookieState = getCookie(c, 'henchly_google_state')
  deleteCookie(c, 'henchly_google_state', { path: '/api' })
  const st = live(gStates, c.req.query('state'))
  gStates.delete(c.req.query('state') ?? '')
  if (!st || cookieState !== c.req.query('state')) return back('failed')
  const code = c.req.query('code')
  if (!code) return back(c.req.query('error') === 'access_denied' ? 'denied' : 'failed')
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    body: new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: G_REDIRECT, client_id: G.id ?? '', client_secret: G.secret ?? '' }),
  })
  const tok = (await res.json()) as { refresh_token?: string; scope?: string; error?: string }
  if (!tok.refresh_token) { console.error(`google connect failed: ${tok.error ?? res.status}`); return back('failed') }
  const row = { userId: st.userId, provider: 'google' as const, refreshEnc: encryptSecret(tok.refresh_token), scopes: tok.scope ?? '' }
  await db.insert(connections).values(row).onConflictDoUpdate({ target: [connections.userId, connections.provider], set: { refreshEnc: row.refreshEnc, scopes: row.scopes } })
  await db.insert(audit).values({ botId: '', action: 'google-connected', detail: { userId: row.userId, scopes: row.scopes } })
  return back('connected')
})

// Teams signs its own calls (Bot Framework token), so its endpoint sits before the session check.
startTeams(app)

agentPublicRoutes(app, { desktop: DESKTOP, appBase: (process.env.BETTER_AUTH_URL ?? 'http://localhost:5173').replace(/\/$/, ''), page })

// Everything else needs a signed-in user, and only sees that user's bots.
app.use('*', async (c, next) => {
  const s = await auth.api.getSession({ headers: c.req.raw.headers })
  if (!s) return c.json({ error: 'Sign in first' }, 401)
  c.set('userId', s.user.id)
  await next()
})
const hhmm = () => new Date().toTimeString().slice(0, 5)
const ACTIVE = ['queued', 'running', 'waiting'] as const

// Public shape of a bot. Never includes keyEnc.
async function publicBots(userId: string, botId?: string) {
  const rows = await db.select().from(bots).where(and(eq(bots.userId, userId), botId ? eq(bots.id, botId) : undefined)).orderBy(asc(bots.createdAt))
  const active = await db.select({ botId: runs.botId, status: runs.status, pending: runs.pending }).from(runs).where(inArray(runs.status, [...ACTIVE]))
  return rows.map(({ keyEnc, userId, createdAt, ...b }) => {
    const mine = active.filter((r) => r.botId === b.id)
    // Waiting on another bot (ask_bot) is work in progress, not something the person must answer.
    const needsYou = mine.some((r) => r.status === 'waiting' && (r.pending as { kind?: string } | null)?.kind !== 'delegation')
    return { ...b, hasKey: !!keyEnc, state: needsYou ? 'needs-you' : mine.length ? 'working' : 'idle' }
  })
}
const getBot = (c: Ctx, id: string) => db.query.bots.findFirst({ where: and(eq(bots.id, id), eq(bots.userId, c.get('userId'))) })

type Ctx = Context<{ Variables: { userId: string } }>
type BotInput = { name?: string; job?: string; provider?: string; model?: string; baseUrl?: string | null; apiKey?: string; skills?: string[]; connectors?: string[]; folders?: string[]; isMain?: boolean }
const CONNECTORS = ['gmail', 'calendar', 'vault']
async function botFields(b: BotInput, creating: boolean) {
  const out: Partial<typeof bots.$inferInsert> = {}
  if (creating || b.name !== undefined) { if (!b.name?.trim()) throw new Error('Name is required'); out.name = b.name.trim() }
  if (b.job !== undefined) out.job = b.job.trim()
  if (creating || b.provider !== undefined) { if (!PROVIDERS.includes(b.provider as Provider)) throw new Error(`Provider must be one of ${PROVIDERS.join(', ')}`); out.provider = b.provider as Provider
    if (CLI_PROVIDERS.includes(out.provider) && !DESKTOP) throw new Error('Claude Code and Codex bots run only in the desktop app.') }
  if (creating || b.model !== undefined) { if (!b.model?.trim()) throw new Error('Model is required')
    if (/\s/.test(b.model.trim())) throw new Error('Model must be a model id like claude-sonnet-5-5 or opus, not a display name like "Opus 5.5".') // ids never have spaces
    out.model = b.model.trim() }
  if (b.baseUrl !== undefined) out.baseUrl = b.baseUrl?.trim() || null
  if (b.apiKey?.trim()) out.keyEnc = encryptSecret(b.apiKey.trim())
  if (b.skills !== undefined) {
    const known = await loadSkills(SKILLS_DIR)
    const bad = b.skills.filter((s) => !known.has(s))
    if (bad.length) throw new Error(`Unknown skills: ${bad.join(', ')}`)
    out.skills = b.skills
  }
  if (b.connectors !== undefined) {
    const apps = b.connectors.some((x) => x.startsWith('composio:')) ? await composioApps() : new Map()
    const bad = b.connectors.filter((x) => !CONNECTORS.includes(x) && !(x.startsWith('composio:') && apps.has(x.slice(9))))
    if (bad.length) throw new Error(`Unknown connectors: ${bad.join(', ')}`)
    out.connectors = [...new Set(b.connectors)]
  }
  if (b.folders !== undefined) {
    out.folders = checkFolders(b.folders)
    if (out.folders.length && !DESKTOP) throw new Error('Folders on this computer work only in the desktop app.')
  }
  if (b.isMain !== undefined) out.isMain = b.isMain === true
  return out
}
const body = <T>(c: Context) => c.req.json<T>().catch(() => ({}) as T)

app.get('/bots', async (c) => c.json(await publicBots(c.get('userId'))))

app.post('/bots', async (c) => {
  try {
    const f = await botFields(await body<BotInput>(c), true)
    const id = newId('bot')
    if (f.isMain) await db.update(bots).set({ isMain: false }).where(eq(bots.userId, c.get('userId'))) // one main bot
    await db.insert(bots).values({ ...(f as typeof bots.$inferInsert), id, userId: c.get('userId') })
    return c.json((await publicBots(c.get('userId'), id))[0], 201)
  } catch (e) { return c.json({ error: (e as Error).message }, 400) }
})

app.patch('/bots/:id', async (c) => {
  const id = c.req.param('id')
  if (!(await getBot(c, id))) return c.json({ error: 'Unknown bot' }, 404)
  try {
    const f = await botFields(await body<BotInput>(c), false)
    if (f.isMain) await db.update(bots).set({ isMain: false }).where(eq(bots.userId, c.get('userId'))) // one main bot
    if (Object.keys(f).length) await db.update(bots).set(f).where(eq(bots.id, id))
    return c.json((await publicBots(c.get('userId'), id))[0])
  } catch (e) { return c.json({ error: (e as Error).message }, 400) }
})

app.get('/skills', async (c) => c.json(await Promise.all([...(await loadSkills(SKILLS_DIR)).values()]
  .map(async ({ name, description }) => ({ name, description, source: await skillSource(SKILLS_DIR, name) })))))

// Phase 5: the skill registry. Installing always fetches again on the server; text from the browser is never saved.
app.get('/registry', async (c) => {
  try {
    const have = await loadSkills(SKILLS_DIR)
    return c.json((await registryIndex()).map((e) => ({ ...e, installed: have.has(e.name) })))
  } catch (e) { return c.json({ error: (e as Error).message }, 502) }
})
app.post('/skills/preview', async (c) => {
  const { url } = await body<{ url?: string }>(c)
  try {
    const f = await fetchSkill(String(url ?? ''))
    return c.json({ name: f.skill.name, description: f.skill.description, body: f.skill.body, source: f.source, exists: (await loadSkills(SKILLS_DIR)).has(f.skill.name) })
  } catch (e) { return c.json({ error: (e as Error).message }, 400) }
})
app.post('/skills/install', async (c) => {
  const { url, replace } = await body<{ url?: string; replace?: boolean }>(c)
  try {
    const s = await installSkill(SKILLS_DIR, await fetchSkill(String(url ?? '')), replace === true)
    return c.json({ name: s.name, description: s.description }, 201)
  } catch (e) { return c.json({ error: (e as Error).message }, 400) }
})
app.delete('/skills/:name', async (c) => {
  const name = c.req.param('name')
  try { await uninstallSkill(SKILLS_DIR, name) } catch (e) { return c.json({ error: (e as Error).message }, 400) }
  await db.update(bots).set({ skills: sql`coalesce((select jsonb_agg(x) from jsonb_array_elements_text(${bots.skills}) x where x <> ${name}), '[]'::jsonb)` }).where(eq(bots.userId, c.get('userId')))
  return c.json({ ok: true })
})
// Share: the SKILL.md as text, to paste into a GitHub repo or send to someone.
app.get('/skills/:name/file', async (c) => {
  try { return c.text(await skillText(SKILLS_DIR, c.req.param('name'))) } catch (e) { return c.json({ error: (e as Error).message }, 404) }
})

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
agentRoutes(app, { desktop: DESKTOP, appBase: APP_BASE }) // Claude/Codex sign-in, Composio apps
const G_SCOPES = ['gmail.readonly', 'gmail.compose', 'calendar.calendarlist.readonly', 'calendar.events', 'calendar.events.freebusy'].map((s) => `https://www.googleapis.com/auth/${s}`)

app.get('/connections', async (c) => {
  const mine = await db.select({ provider: connections.provider, scopes: connections.scopes }).from(connections).where(eq(connections.userId, c.get('userId')))
  const speech = mine.find((r) => r.provider === 'speech')
  return c.json({ google: { available: !!(G.id && G.secret), connected: mine.some((r) => r.provider === 'google') }, speech: speech ? speech.scopes : null, desktop: DESKTOP })
})

// Sends the browser to Google's consent page. The state is single-use, kept here with the person's id, and also set as a cookie in this browser.
function googleConsent(c: Context, userId: string) {
  if (!G.id || !G.secret) return page(c, 'Google is not set up', 'Add GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET to the settings file and restart Henchly.')
  const state = randomUUID()
  gStates.set(state, { at: Date.now(), userId })
  setCookie(c, 'henchly_google_state', state, { httpOnly: true, sameSite: 'Lax', path: '/api', maxAge: 600, secure: APP_BASE.startsWith('https') })
  const q = new URLSearchParams({ client_id: G.id, redirect_uri: G_REDIRECT, response_type: 'code', scope: G_SCOPES.join(' '), access_type: 'offline', prompt: 'consent', state })
  return c.redirect(`https://accounts.google.com/o/oauth2/v2/auth?${q}`)
}

app.get('/connect/google', (c) => googleConsent(c, c.get('userId')))

app.post('/connect/google/ticket', (c) => {
  const t = randomUUID()
  tickets.set(t, { at: Date.now(), userId: c.get('userId') })
  return c.json({ url: `${APP_BASE}/api/desktop/browser/connect-google/${t}` })
})

// Disconnect: forget the token and ask Google to revoke it (best effort).
app.delete('/connections/google', async (c) => {
  const [row] = await db.delete(connections).where(and(eq(connections.userId, c.get('userId')), eq(connections.provider, 'google'))).returning()
  // Only the Google connectors go; Composio apps and 1Password stay.
  await db.update(bots).set({ connectors: sql`coalesce((select jsonb_agg(x) from jsonb_array_elements_text(${bots.connectors}) x where x not in ('gmail', 'calendar')), '[]'::jsonb)` }).where(eq(bots.userId, c.get('userId')))
  if (row) await fetch('https://oauth2.googleapis.com/revoke', { method: 'POST', body: new URLSearchParams({ token: decryptSecret(row.refreshEnc) }) }).catch(() => {})
  return c.json({ ok: true })
})

// Speech key for voice notes, used for every bot of this person. Write-only, like bot keys.
const SPEECH = ['openai', 'google', 'xai']
app.put('/connections/speech', async (c) => {
  const { provider, key } = await body<{ provider?: string; key?: string }>(c)
  const k = String(key ?? '').trim()
  if (!SPEECH.includes(String(provider))) return c.json({ error: `Speech provider must be one of ${SPEECH.join(', ')}` }, 400)
  if (!k || k.length > 500) return c.json({ error: 'Paste the API key.' }, 400)
  const row = { userId: c.get('userId'), provider: 'speech' as const, refreshEnc: encryptSecret(k), scopes: String(provider) }
  await db.insert(connections).values(row).onConflictDoUpdate({ target: [connections.userId, connections.provider], set: { refreshEnc: row.refreshEnc, scopes: row.scopes } })
  return c.json({ ok: true })
})
app.delete('/connections/speech', async (c) => {
  await db.delete(connections).where(and(eq(connections.userId, c.get('userId')), eq(connections.provider, 'speech')))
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

const busyRun = (botId: string) => db.query.runs.findFirst({ where: and(eq(runs.botId, botId), inArray(runs.status, [...ACTIVE])) })

app.get('/bots/:id/thread', async (c) => {
  const botId = c.req.param('id')
  if (!(await getBot(c, botId))) return c.json({ error: 'Unknown bot' }, 404)
  const chatId = await currentChat(botId)
  const rows = await db.select().from(items).where(and(eq(items.botId, botId), eq(items.chatId, chatId))).orderBy(asc(items.createdAt))
  return c.json({ items: rows.map((r) => r.data), chatId })
})

// Past and current chats, newest activity first.
app.get('/bots/:id/chats', async (c) => {
  const botId = c.req.param('id')
  if (!(await getBot(c, botId))) return c.json({ error: 'Unknown bot' }, 404)
  const current = await currentChat(botId)
  const rows = await db.select({ id: chats.id, title: chats.title, updatedAt: chats.updatedAt }).from(chats).where(eq(chats.botId, botId)).orderBy(desc(chats.updatedAt)).limit(100)
  return c.json(rows.map((r) => ({ ...r, current: r.id === current })))
})

// New chat or reopening a past one. The model then sees only that chat's messages (memory facts stay),
// and connector approvals given "for this chat" end.
async function switchChat(c: Ctx, botId: string, chatId: string | null) {
  if (!(await getBot(c, botId))) return c.json({ error: 'Unknown bot' }, 404)
  if (await busyRun(botId)) return c.json({ error: 'The bot is still on a task. Stop it first.' }, 409)
  if (chatId && !(await db.query.chats.findFirst({ where: and(eq(chats.id, chatId), eq(chats.botId, botId)) }))) return c.json({ error: 'Chat not found' }, 404)
  const id = chatId ?? newId('c')
  if (!chatId) await db.insert(chats).values({ id, botId })
  await db.update(bots).set({ currentChatId: id, chatStartedAt: sql`now()`, chatGrants: [] }).where(eq(bots.id, botId))
  await db.insert(audit).values({ botId, action: chatId ? 'chat-opened' : 'new-chat', detail: { chatId: id } })
  return c.json({ chatId: id })
}
app.post('/bots/:id/new-chat', (c) => switchChat(c, c.req.param('id'), null))
app.post('/bots/:id/chats/:chatId/open', (c) => switchChat(c, c.req.param('id'), c.req.param('chatId')))

app.get('/bots/:id/memory', async (c) =>
  !(await getBot(c, c.req.param('id'))) ? c.json({ error: 'Unknown bot' }, 404) : c.json(await db.select({ id: memory.id, fact: memory.fact }).from(memory).where(eq(memory.botId, c.req.param('id'))).orderBy(desc(memory.createdAt))))

// The Board: every widget of the person's bots, newest first.
app.get('/widgets', async (c) => c.json(await db.select({ botId: widgets.botId, bot: bots.name, title: widgets.title, value: widgets.value, lines: widgets.lines, updatedAt: widgets.updatedAt })
  .from(widgets).innerJoin(bots, eq(bots.id, widgets.botId)).where(eq(bots.userId, c.get('userId'))).orderBy(desc(widgets.updatedAt))))

app.delete('/bots/:id/widgets/:title', async (c) => {
  if (!(await getBot(c, c.req.param('id')))) return c.json({ error: 'Unknown bot' }, 404)
  await db.delete(widgets).where(and(eq(widgets.botId, c.req.param('id')), eq(widgets.title, c.req.param('title'))))
  return c.json({ ok: true })
})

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
  const chatId = await currentChat(botId)
  const rows = await db.select().from(items).where(and(eq(items.botId, botId), inArray(items.kind, ['user', 'bot']), eq(items.chatId, chatId))).orderBy(desc(items.createdAt)).limit(20) // shortcut: last 20 messages as context; summarise older history when threads get long.
  return rows.reverse().map((r) => ({ role: r.kind === 'user' ? 'user' : 'assistant', content: String(r.data.text) }))
}

// Live updates for an open chat, whoever started the run (web, Telegram). Items as they change; 'state' when a run pauses or ends.
app.get('/bots/:id/events', async (c) => {
  const botId = c.req.param('id')
  if (!(await getBot(c, botId))) return c.json({ error: 'Unknown bot' }, 404)
  return streamSSE(c, async (s) => {
    const queue: BusEvent[] = []
    let wake = () => {}
    const on = (e: BusEvent) => { queue.push(e); wake() }
    bus.on(botId, on)
    s.onAbort(() => { bus.off(botId, on); wake() })
    try {
      for (;;) {
        if (!queue.length) await new Promise<void>((r) => { wake = r; setTimeout(r, 15_000) })
        if (s.aborted) return
        const e = queue.shift()
        if (!e) { await s.writeSSE({ event: 'ping', data: '{}' }); continue }
        if (e.event === 'item') {
          // Only the open chat's items: routine runs and hand-offs write to other chats of this bot.
          const row = await db.query.items.findFirst({ where: eq(items.id, e.itemId) })
          if (row && row.chatId === (await currentChat(botId))) await s.writeSSE({ event: 'item', data: JSON.stringify(row.data) })
        } else if (e.event === 'done' || e.event === 'paused' || e.event === 'error') await s.writeSSE({ event: 'state', data: '{}' })
      }
    } finally { bus.off(botId, on) }
  })
})

// State changes of all the person's bots, for desktop notifications: { botId, event } when a run pauses, ends or fails,
// plus routine results. No item contents.
app.get('/events', async (c) => {
  const userId = c.get('userId')
  let mine = new Set((await db.select({ id: bots.id }).from(bots).where(eq(bots.userId, userId))).map((b) => b.id))
  return streamSSE(c, async (s) => {
    const queue: BusEvent[] = []
    let wake = () => {}
    const on = (e: BusEvent) => { if (e.event !== 'item' && e.event !== 'key-test') { queue.push(e); wake() } }
    bus.on('*', on)
    s.onAbort(() => { bus.off('*', on); wake() })
    try {
      for (;;) {
        if (!queue.length) await new Promise<void>((r) => { wake = r; setTimeout(r, 15_000) })
        if (s.aborted) return
        const e = queue.shift()
        if (!e) { await s.writeSSE({ event: 'ping', data: '{}' }); continue }
        if (!mine.has(e.botId)) mine = new Set((await db.select({ id: bots.id }).from(bots).where(eq(bots.userId, userId))).map((b) => b.id)) // a bot made since
        if (!mine.has(e.botId)) continue
        await s.writeSSE({ event: 'bot', data: JSON.stringify(e.event === 'routine' ? { botId: e.botId, event: 'routine', name: e.name, status: e.status } : { botId: e.botId, event: e.event }) })
      }
    } finally { bus.off('*', on) }
  })
})

// Routines. A scheduled one is a pg-boss schedule keyed by the routine id; email and meeting ones are found by the
// worker's 5-minute poll. Saving or switching off updates or removes the schedule.
const publicRoutine = ({ seen, ...r }: typeof routines.$inferSelect) => r
const getRoutine = (c: Ctx, id: string) => db.select({ r: routines }).from(routines).innerJoin(bots, eq(bots.id, routines.botId))
  .where(and(eq(routines.id, id), eq(bots.userId, c.get('userId')))).then((x) => x[0]?.r)

app.get('/bots/:id/routines', async (c) => {
  const botId = c.req.param('id')
  if (!(await getBot(c, botId))) return c.json({ error: 'Unknown bot' }, 404)
  return c.json((await db.select().from(routines).where(eq(routines.botId, botId)).orderBy(asc(routines.createdAt))).map(publicRoutine))
})

app.post('/bots/:id/routines', async (c) => {
  const botId = c.req.param('id')
  if (!(await getBot(c, botId))) return c.json({ error: 'Unknown bot' }, 404)
  try {
    const f = routineFields(await body<RoutineInput>(c), true)
    const row = { cron: '', timeZone: 'UTC', query: '', minutesBefore: 15, enabled: true, chatId: null, seen: [], lastRunAt: null, lastStatus: '', createdAt: new Date(), ...f, id: newId('rt'), botId } as typeof routines.$inferSelect
    checkRoutine(boss, row)
    const [saved] = await db.insert(routines).values(row).returning()
    await syncSchedule(boss, saved!)
    await db.insert(audit).values({ botId, action: 'routine-created', detail: { routineId: saved!.id, trigger: saved!.trigger } })
    return c.json(publicRoutine(saved!), 201)
  } catch (e) { return c.json({ error: (e as Error).message }, 400) }
})

app.patch('/routines/:id', async (c) => {
  const old = await getRoutine(c, c.req.param('id'))
  if (!old) return c.json({ error: 'Unknown routine' }, 404)
  try {
    const f = routineFields(await body<RoutineInput>(c), false)
    const next = { ...old, ...f }
    if (next.query !== old.query || next.trigger !== old.trigger) f.seen = [] // a new search starts fresh: what matches now is not new
    checkRoutine(boss, next)
    const [saved] = await db.update(routines).set(f).where(eq(routines.id, old.id)).returning()
    await syncSchedule(boss, saved!)
    await db.insert(audit).values({ botId: old.botId, action: 'routine-updated', detail: { routineId: old.id, ...f, seen: undefined } })
    return c.json(publicRoutine(saved!))
  } catch (e) { return c.json({ error: (e as Error).message }, 400) }
})

app.delete('/routines/:id', async (c) => {
  const old = await getRoutine(c, c.req.param('id'))
  if (!old) return c.json({ error: 'Unknown routine' }, 404)
  await boss.unschedule(JOB_ROUTINE, old.id)
  await db.delete(routines).where(eq(routines.id, old.id))
  await db.insert(audit).values({ botId: old.botId, action: 'routine-deleted', detail: { routineId: old.id } })
  return c.json({ ok: true })
})

app.post('/routines/:id/run', async (c) => {
  const r = await getRoutine(c, c.req.param('id'))
  if (!r) return c.json({ error: 'Unknown routine' }, 404)
  if (await busyRun(r.botId)) return c.json({ error: 'The bot is on a task. Try again when it is done.' }, 409)
  await boss.send(JOB_ROUTINE, { routineId: r.id, manual: true })
  return c.json({ ok: true })
})

// Records the person's message and a queued run. The caller sends the job, so a web stream can subscribe first.
// audio: a voice note (data URL) that the worker turns into text before the model sees the message.
async function newRun(userId: string, botId: string, text: string, audio?: string) {
  if (!(await db.query.bots.findFirst({ where: and(eq(bots.id, botId), eq(bots.userId, userId)) }))) return { error: 'Unknown bot', code: 404 as const }
  const busy = await db.query.runs.findFirst({ where: and(eq(runs.botId, botId), inArray(runs.status, [...ACTIVE])) })
  if (busy) return { error: busy.status === 'waiting' ? 'The bot is waiting for you. Answer its card first' : 'The bot is still working', code: 409 as const }

  const runId = newId('run')
  const history = await recentChat(botId)
  const chatId = await currentChat(botId)
  const itemId = newId('u')
  await db.insert(items).values({ id: itemId, botId, runId, chatId, kind: 'user', data: { kind: 'user', id: itemId, text, time: hhmm(), ...(audio && { voice: true }) } })
  await db.insert(runs).values({ id: runId, botId, chatId, audio: audio ?? null, messages: [...history, { role: 'user', content: text }] })
  await db.update(chats).set({ updatedAt: new Date(), title: sql`case when ${chats.title} = '' then ${text.slice(0, 80)} else ${chats.title} end` }).where(eq(chats.id, chatId))
  return { runId, itemId }
}

app.post('/bots/:id/messages', async (c) => {
  const botId = c.req.param('id')
  const text = (await body<{ text?: string }>(c)).text?.trim()
  if (!text) return c.json({ error: 'Message is empty' }, 400)
  const r = await newRun(c.get('userId'), botId, text)
  if ('error' in r) return c.json({ error: r.error }, r.code)
  return streamRun(c, botId, text, () => boss.send(JOB_RUN, { runId: r.runId }))
})

// A voice note from the app's mic button. Same as a message once the worker has transcribed it.
const VOICE = /^data:audio\/[\w.+-]+(;codecs=[\w.,-]+)?;base64,[A-Za-z0-9+/=]+$/
app.post('/bots/:id/voice', async (c) => {
  const botId = c.req.param('id')
  const audio = (await body<{ audio?: string }>(c)).audio
  if (typeof audio !== 'string' || audio.length > 2_800_000 || !VOICE.test(audio)) return c.json({ error: 'Send a voice note under two minutes' }, 400)
  const r = await newRun(c.get('userId'), botId, '🎤 Voice note', audio)
  if ('error' in r) return c.json({ error: r.error }, r.code)
  return streamRun(c, botId, 'Voice note', () => boss.send(JOB_RUN, { runId: r.runId }))
})

// Decides a pending card once (atomic on status) and records it. The caller resumes the run.
async function decide(userId: string, kind: 'approval' | 'takeover', id: string, status: string, channel: string, forChat = false) {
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
  // "Approve for this chat": later actions of this connector run without a card until the next New chat.
  const connector = typeof row.data.connector === 'string' ? row.data.connector : null
  if (forChat && status === 'approved' && connector) {
    await db.update(bots).set({ chatGrants: sql`(select coalesce(jsonb_agg(distinct g), '[]'::jsonb) from jsonb_array_elements_text(${bots.chatGrants} || to_jsonb(${connector}::text)) g)` }).where(eq(bots.id, row.botId))
    await db.insert(audit).values({ botId: row.botId, runId: row.runId, action: 'chat-grant', detail: { connector, itemId: id, channel } })
  }
  return { row }
}
const resume = (row: typeof items.$inferSelect) => row.runId ? boss.send(JOB_RUN, { runId: row.runId }) : null

async function decideCard(c: Ctx, kind: 'approval' | 'takeover', status: string, forChat = false) {
  const id = c.req.param('id')!
  const r = await decide(c.get('userId'), kind, id, status, 'web', forChat)
  if ('error' in r) return c.json({ error: r.error }, r.code)
  return streamRun(c, r.row.botId, null, async () => {
    bus.emit(r.row.botId, { botId: r.row.botId, event: 'item', itemId: id } satisfies BusEvent)
    await resume(r.row)
  })
}

app.post('/approvals/:id', async (c) => {
  const { decision, forChat } = await body<{ decision?: string; forChat?: boolean }>(c)
  if (decision !== 'approved' && decision !== 'denied') return c.json({ error: 'Decision must be approved or denied' }, 400)
  return decideCard(c, 'approval', decision, forChat === true)
})

app.post('/takeovers/:id/hand-back', (c) => decideCard(c, 'takeover', 'done'))

// Stops the bot's active run. Open cards close (approvals count as denied), so nothing waits on the person any more.
// The worker sees the run as done before its next step and stops there.
// Deletes the bot with its chats, runs, memory, routines and usage (the database cascades). The audit log keeps its entries.
app.delete('/bots/:id', async (c) => {
  const bot = await getBot(c, c.req.param('id'))
  if (!bot) return c.json({ error: 'Unknown bot' }, 404)
  if (await busyRun(bot.id)) return c.json({ error: `${bot.name} is on a task. Stop it first, then delete.` }, 409)
  for (const r of await db.select({ id: routines.id }).from(routines).where(eq(routines.botId, bot.id))) await boss.unschedule(JOB_ROUTINE, r.id)
  await db.delete(bots).where(eq(bots.id, bot.id))
  await db.insert(audit).values({ botId: bot.id, action: 'bot-deleted', detail: { name: bot.name } })
  return c.json({ ok: true })
})

app.post('/bots/:id/stop', async (c) => {
  const botId = c.req.param('id')
  if (!(await getBot(c, botId))) return c.json({ error: 'Unknown bot' }, 404)
  const stopped = await db.update(runs).set({ status: 'done', pending: null, error: 'Stopped by the person', updatedAt: new Date() })
    .where(and(eq(runs.botId, botId), inArray(runs.status, [...ACTIVE]))).returning({ id: runs.id, chatId: runs.chatId, routineId: runs.routineId })
  if (!stopped.length) return c.json({ stopped: 0 })
  const ids = stopped.map((r) => r.id)
  await db.update(items).set({ data: sql`jsonb_set(${items.data}, '{status}', to_jsonb((case when ${items.kind} = 'approval' then 'denied' else 'done' end)::text))` })
    .where(and(inArray(items.runId, ids), inArray(items.kind, ['approval', 'takeover']), sql`${items.data}->>'status' = 'pending'`))
  const itemId = newId('b')
  await db.insert(items).values({ id: itemId, botId, runId: ids[0], chatId: stopped[0]!.chatId, kind: 'bot', data: { kind: 'bot', id: itemId, text: 'Stopped. Tell me if you want me to try again.', time: hhmm() } })
  await db.insert(audit).values(ids.map((runId) => ({ botId, runId, action: 'run-stopped', detail: {} })))
  await publish({ botId, event: 'done' }) // ends any open chat stream for this bot
  for (const r of stopped) if (r.routineId) await db.update(routines).set({ lastStatus: 'Stopped' }).where(eq(routines.id, r.routineId))
  // A stopped hand-off answers the main bot, which carries on without it.
  for (const runId of ids) { const parent = await handoffDone(runId); if (parent) await boss.send(JOB_RUN, { runId: parent }) }
  return c.json({ stopped: ids.length })
})

setChannelDeps({
  startRun: async (userId, botId, text, audio) => {
    const r = await newRun(userId, botId, text, audio)
    if (r.error !== undefined) return { error: r.error }
    bus.emit(botId, { botId, event: 'item', itemId: r.itemId! } satisfies BusEvent) // show the phone message in an open web chat
    await boss.send(JOB_RUN, { runId: r.runId })
    return { ok: true }
  },
  decide: async (userId, kind, id, status, channel) => {
    const r = await decide(userId, kind, id, status, channel)
    if (r.error !== undefined) return { error: r.error }
    await resume(r.row)
    return { ok: true }
  },
})
startTelegram()
startSlack()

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

// Composio: hundreds of apps (Slack, Notion, GitHub…) for bots, over Composio's REST API.
// Settings (in .env or the desktop app's henchly.env):
//   COMPOSIO_API_KEY=...                              the project key from the Composio dashboard
//   COMPOSIO_AUTH_CONFIGS=slack:ac_123,notion:ac_456   optional: pin an app to one auth config
// Apps are the project's auth configs in Composio plus the pinned ones; people add more from bot settings (composioAdd).
// A bot's connector for an app is "composio:<toolkit>", e.g. composio:slack.
export type Risk = 'read' | 'write' | 'risky' // same meaning as the worker's tool risk

const BASE = (process.env.COMPOSIO_BASE_URL ?? 'https://backend.composio.dev/api/v3.1').replace(/\/$/, '')

export const composioOn = () => !!process.env.COMPOSIO_API_KEY

// toolkit slug -> auth config id, from COMPOSIO_AUTH_CONFIGS.
export function composioEnvApps(): Map<string, string> {
  const m = new Map<string, string>()
  for (const part of (process.env.COMPOSIO_AUTH_CONFIGS ?? '').split(',')) {
    const [slug, id] = part.split(':').map((s) => s.trim())
    if (slug && id) m.set(slug.toLowerCase(), id)
  }
  return m
}

let cached: { at: number; apps: Map<string, string> } | null = null
const TTL_MS = 30_000
export const forgetComposioApps = () => { cached = null }

// toolkit slug -> auth config id: pinned ones first, then the project's enabled auth configs (first one per app).
// If Composio cannot be reached, only the pinned apps.
export async function composioApps(): Promise<Map<string, string>> {
  if (cached && Date.now() - cached.at < TTL_MS) return cached.apps
  const apps = composioEnvApps()
  try {
    const r = await call<{ items: { id: string; status?: string; toolkit?: { slug?: string } }[] }>('GET', '/auth_configs?limit=200')
    for (const a of r.items ?? []) {
      const slug = a.toolkit?.slug?.toLowerCase()
      if (slug && a.status !== 'DISABLED' && !apps.has(slug)) apps.set(slug, a.id)
    }
    cached = { at: Date.now(), apps }
  } catch (e) { console.error(`composio apps: ${(e as Error).message}`) }
  return apps
}

// Apps a person can add in one click: Composio handles their sign-in (managed OAuth). No query: the most used apps.
export async function composioSearch(q: string): Promise<{ slug: string; name: string; logo: string }[]> {
  const r = await call<{ items: { slug: string; name: string; meta?: { logo?: string }; composio_managed_auth_schemes?: string[] }[] }>(
    'GET', q ? `/toolkits?search=${encodeURIComponent(q)}&limit=20` : '/toolkits?sort_by=usage&limit=50')
  return (r.items ?? []).filter((t) => t.composio_managed_auth_schemes?.length).map((t) => ({ slug: t.slug.toLowerCase(), name: t.name, logo: t.meta?.logo ?? '' }))
}

// Adds an app to the project: one auth config using Composio's own OAuth app. Already added: nothing to do.
export async function composioAdd(slug: string) {
  slug = slug.toLowerCase()
  if (!/^[a-z0-9_]{1,60}$/.test(slug)) throw new Error('Unknown app.')
  if ((await composioApps()).has(slug)) return
  if (!(await composioSearch(slug)).some((t) => t.slug === slug)) throw new Error(`${slug} needs its own credentials; add it in the Composio dashboard.`)
  await call('POST', '/auth_configs', { toolkit: { slug }, auth_config: { type: 'use_composio_managed_auth', name: `henchly-${slug}` } })
  forgetComposioApps()
}

async function call<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: { 'x-api-key': process.env.COMPOSIO_API_KEY ?? '', ...(body !== undefined && { 'content-type': 'application/json' }) },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  }).catch(() => { throw new Error('Could not reach Composio.') })
  const j = (await res.json().catch(() => ({}))) as any
  if (!res.ok) throw new Error(`Composio refused (${res.status}): ${String(j?.error?.message ?? j?.message ?? j?.error ?? '').slice(0, 300)}`)
  return j as T
}

// A hosted sign-in link for one app. Composio sends the person back to callbackUrl when done.
export async function composioLink(userId: string, toolkit: string, callbackUrl: string) {
  const authConfig = (await composioApps()).get(toolkit)
  if (!authConfig) throw new Error(`${toolkit} is not added in Composio.`)
  const r = await call<{ redirect_url: string }>('POST', '/connected_accounts/link', { auth_config_id: authConfig, user_id: userId, callback_url: callbackUrl })
  return r.redirect_url
}

// Which configured apps this person has an active account for.
export async function composioConnected(userId: string): Promise<Set<string>> {
  const apps = await composioApps()
  const byConfig = new Map([...apps].map(([slug, id]) => [id, slug]))
  const r = await call<{ items: { auth_config?: { id?: string }; toolkit?: { slug?: string }; status: string }[] }>(
    'GET', `/connected_accounts?user_ids=${encodeURIComponent(userId)}&statuses=ACTIVE&limit=200`)
  const out = new Set<string>()
  for (const a of r.items ?? []) {
    const slug = (a.auth_config?.id && byConfig.get(a.auth_config.id)) || a.toolkit?.slug?.toLowerCase()
    if (slug && apps.has(slug)) out.add(slug)
  }
  return out
}

// Composio marks no tool read-only, so risk comes from the action word in its slug.
// Anything that is not plainly a read waits for the person's OK.
// A write word anywhere wins, so CALENDAR_LIST_DELETE is not a read.
const READ = /_(GET|LIST|SEARCH|FETCH|FIND|READ|RETRIEVE|QUERY|DESCRIBE|COUNT|LOOKUP|VIEW)(_|$)/
const WRITE = /_(CREATE|INSERT|UPDATE|PATCH|PUT|POST|DELETE|REMOVE|SEND|REPLY|FORWARD|MODIFY|MOVE|TRASH|UNTRASH|ARCHIVE|ADD|SET|STOP|SYNC|DUPLICATE|SHARE|UPLOAD|REGISTER|INITIALIZE|EXECUTE|RUN|MARK|ACCEPT|DECLINE|INVITE|IMPORT|CLEAR|WATCH)(_|$)/
export function composioRisk(slug: string): Risk {
  const s = slug.toUpperCase()
  return READ.test(s) && !WRITE.test(s) ? 'read' : 'risky'
}

export type ComposioTool = { slug: string; toolkit: string; description: string; inputSchema: Record<string, unknown>; risk: Risk }

// The app's main tools only ("important"), so a bot's tool list stays short.
export async function composioTools(toolkit: string): Promise<ComposioTool[]> {
  const r = await call<{ items: { slug: string; name: string; description?: string; input_parameters?: Record<string, unknown> }[] }>(
    'GET', `/tools?toolkit_slug=${encodeURIComponent(toolkit)}&important=true&limit=100`)
  return (r.items ?? []).map((t) => ({
    slug: t.slug, toolkit, description: (t.description || t.name).slice(0, 1000),
    inputSchema: t.input_parameters ?? { type: 'object', properties: {} }, risk: composioRisk(t.slug),
  }))
}

export async function composioExecute(userId: string, slug: string, args: Record<string, unknown>) {
  const r = await call<{ data?: unknown; error?: string | null; successful?: boolean }>('POST', `/tools/execute/${encodeURIComponent(slug)}`, { user_id: userId, arguments: args })
  if (r.successful === false || r.error) throw new Error(String(r.error ?? `${slug} failed`).slice(0, 500))
  return JSON.stringify(r.data ?? {})
}

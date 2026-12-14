// Gmail and Calendar through Google's hosted MCP servers. Only the tools listed here reach the model,
// and their risk is set here, never by the server or the model.
import { createMCPClient, ElicitationRequestSchema, type MCPClient } from '@ai-sdk/mcp'
import { and, eq } from 'drizzle-orm'
import { db, connections, decryptSecret, composioOn, composioApps, composioTools, composioExecute, type bots } from '@henchly/core'
import type { Risk } from './tools.ts'

export const CONNECTORS = {
  gmail: {
    url: 'https://gmailmcp.googleapis.com/mcp/v1',
    tools: {
      search_threads: 'read', get_thread: 'read', get_message: 'read', list_drafts: 'read', get_draft: 'read', list_labels: 'read',
      create_draft: 'write', update_draft: 'write',
      send_message: 'risky', reply: 'risky', forward: 'risky',
    },
  },
  calendar: {
    url: 'https://calendarmcp.googleapis.com/mcp/v1',
    tools: {
      list_calendars: 'read', list_events: 'read', get_event: 'read', search_events: 'read', suggest_time: 'read',
      create_event: 'risky', update_event: 'risky', respond_to_event: 'risky', delete_event: 'risky',
    },
  },
} as const satisfies Record<string, { url: string; tools: Record<string, Risk> }>
export type Connector = keyof typeof CONNECTORS

// One remote tool as the model sees it: name is `<connector>_<tool>`, e.g. gmail_send_message.
// Composio tools: connector `composio:<app>`, name `composio_<slug>`, e.g. composio_slack_send_message.
export type McpTool = { connector: Connector | `composio:${string}`; remote: string; risk: Risk; description: string; inputSchema: Record<string, unknown> }
export type Mcp = { tools: Map<string, McpTool>; call: (name: string, input: Record<string, unknown>, approved?: boolean) => Promise<unknown>; close: () => Promise<void> }

// Swaps the stored refresh token for a one-hour access token. The worker never stores the access token.
async function accessToken(userId: string) {
  const row = await db.query.connections.findFirst({ where: and(eq(connections.userId, userId), eq(connections.provider, 'google')) })
  if (!row) throw new Error('Google is not connected. Connect it in the bot settings.')
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: decryptSecret(row.refreshEnc), client_id: process.env.GOOGLE_CLIENT_ID ?? '', client_secret: process.env.GOOGLE_CLIENT_SECRET ?? '' }),
  })
  const j = (await res.json()) as { access_token?: string; error?: string; error_description?: string }
  if (!j.access_token) throw new Error(`Google refused the saved connection (${j.error ?? res.status}). Connect Google again in the bot settings.`)
  return j.access_token
}

// Google asks the client to confirm writes (MCP elicitation). We say yes only while running a call the person
// already approved in Henchly, and only to a plain confirm form: booleans, defaults, or a confirm-like choice.
// Anything else is declined, so a form we do not understand never gets a made-up answer.
export function confirmForm(schema: any): Record<string, unknown> | null {
  const props: Record<string, any> = schema?.properties ?? {}
  const out: Record<string, unknown> = {}
  for (const [k, p] of Object.entries(props)) {
    const choices: unknown[] = p.enum ?? (p.oneOf ?? []).map((o: any) => o.const)
    // Google's form offers ALLOW_ONCE / ALLOW_*_ALWAYS / DENY_ONCE. Only ever pick a one-time yes: each call gets its own Henchly approval.
    const yes = choices.find((v) => typeof v === 'string' && /^(yes|confirm|confirmed|accept|approve|ok|proceed|allow_once)$/i.test(v))
    if (p.type === 'boolean') out[k] = true
    else if (yes !== undefined) out[k] = yes
    else if (p.default !== undefined) out[k] = p.default
    else if ((schema.required ?? []).includes(k)) return null
  }
  return out
}

// Opens the bot's connectors for one run. Returns null when it has none.
export async function openMcp(bot: Pick<typeof bots.$inferSelect, 'userId' | 'connectors'>): Promise<Mcp | null> {
  const wanted = bot.connectors.filter((c): c is Connector => Object.hasOwn(CONNECTORS, c))
  const added = composioOn() && bot.connectors.some((c) => c.startsWith('composio:')) ? await composioApps() : new Map()
  const apps = bot.connectors.filter((c) => c.startsWith('composio:') && added.has(c.slice(9)))
  if (!wanted.length && !apps.length) return null
  const google = wanted.length ? await openGoogle(bot.userId, wanted) : null
  const tools = new Map(google?.tools)
  for (const app of apps) {
    const list = await composioTools(app.slice(9)).catch((err) => { throw new Error(`Could not load ${app.slice(9)} from Composio: ${(err as Error).message}`) })
    for (const t of list) {
      const name = `composio_${t.slug.toLowerCase()}`
      if (name.length <= 64) tools.set(name, { connector: app as `composio:${string}`, remote: t.slug, risk: t.risk, description: t.description, inputSchema: t.inputSchema })
    }
  }
  return {
    tools,
    async call(name, input, approved = false) {
      const t = tools.get(name)!
      if (t.connector.startsWith('composio:')) return composioExecute(bot.userId, t.remote, input) // risky ones reach here only after the gate's approval
      return google!.call(name, input, approved)
    },
    close: async () => { await google?.close() },
  }
}

async function openGoogle(userId: string, wanted: Connector[]): Promise<Mcp> {
  const token = await accessToken(userId)
  const clients = new Map<Connector, MCPClient>()
  const tools = new Map<string, McpTool>()
  let approvedNow = false // true only during an approved call
  try {
    for (const c of wanted) {
      const client = await createMCPClient({ transport: { type: 'http', url: CONNECTORS[c].url, headers: { Authorization: `Bearer ${token}` } }, capabilities: { elicitation: {} }, name: 'Henchly' })
      client.onElicitationRequest(ElicitationRequestSchema, (req) => {
        const content = approvedNow ? confirmForm(req.params.requestedSchema) : null
        // Google does not document the form; log its shape (not the message, which holds meeting details) so a decline can be diagnosed.
        console.log(`google confirm form (${approvedNow ? 'approved call' : 'not approved'}) -> ${content ? 'accept' : 'decline'}: ${JSON.stringify(req.params.requestedSchema)}`)
        return content ? { action: 'accept', content } : { action: 'decline' }
      })
      clients.set(c, client)
      const allowed: Record<string, Risk> = CONNECTORS[c].tools
      for (const t of (await client.listTools()).tools) {
        const risk = Object.hasOwn(allowed, t.name) ? allowed[t.name]! : undefined
        if (risk) tools.set(`${c}_${t.name}`, { connector: c, remote: t.name, risk, description: t.description ?? t.name, inputSchema: t.inputSchema as Record<string, unknown> })
      }
    }
  } catch (err) {
    await Promise.allSettled([...clients.values()].map((cl) => cl.close()))
    throw new Error(`Could not reach Google: ${(err as Error).message}`)
  }
  return {
    tools,
    async call(name, input, approved = false) {
      const t = tools.get(name)!
      approvedNow = approved && t.risk === 'risky'
      const r = await clients.get(t.connector as Connector)!.callTool({ name: t.remote, arguments: input }).finally(() => { approvedNow = false })
      const text = ((r.content ?? []) as any[]).map((p) => (p.type === 'text' ? p.text : `[${p.type}]`)).join('\n')
      if (r.isError) throw new Error(text.slice(0, 500) || `${name} failed`)
      return text
    },
    close: async () => { await Promise.allSettled([...clients.values()].map((cl) => cl.close())) },
  }
}

// Plain-language card for a risky remote call: the exact inputs, so the person sees what will be sent.
export function mcpCard(name: string, input: Record<string, unknown>) {
  const details = Object.entries(input).map(([k, v]) => `${k}: ${(typeof v === 'string' ? v : JSON.stringify(v)).slice(0, 300)}`)
  if (name.startsWith('composio_')) {
    const [app = '', ...rest] = name.slice(9).split('_')
    const App = app.charAt(0).toUpperCase() + app.slice(1)
    return { action: `${App}: ${rest.join(' ')}`, summary: `The bot wants to ${rest.join(' ')} with your ${App} account.`, details }
  }
  const [connector, ...rest] = name.split('_')
  const action = `${connector === 'gmail' ? 'Gmail' : 'Calendar'}: ${rest.join(' ')}`
  return { action, summary: `The bot wants to ${rest.join(' ')} with your Google account.`, details }
}

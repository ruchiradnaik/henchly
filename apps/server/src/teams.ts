// Microsoft Teams channel: chat with your bots and decide approvals in a Teams personal chat.
// Teams calls POST /api/teams/messages, so this channel needs a public https address (a tunnel works).
// Every call must carry a Bot Framework token signed for this app; anything else is refused before it is read.
import { createRemoteJWKSet, jwtVerify } from 'jose'
import { eq } from 'drizzle-orm'
import type { Hono } from 'hono'
import { db, channelState } from '@henchly/core'
import { addChannel, handleText, handleAction, parseLinks, type Card } from './channels.ts'

const APP_ID = process.env.TEAMS_APP_ID?.trim()
const APP_PASSWORD = process.env.TEAMS_APP_PASSWORD?.trim()
const TENANT = process.env.TEAMS_TENANT_ID?.trim() // single-tenant Azure bot: the tenant that owns the app registration
// TEAMS_USERS="<Entra object id>:email,...": people allowed to use Henchly, each as that account.
export const parseUsers = (s = '') => parseLinks(s, (id) => /^[0-9a-f-]{36}$/i.test(id))
const USERS = parseUsers(process.env.TEAMS_USERS)

const JWKS = createRemoteJWKSet(new URL('https://login.botframework.com/v1/.well-known/keys'))

// Checks the Bot Framework token: signature, issuer, audience = our app id, and that it was issued for this serviceUrl.
// shortcut: the per-channel key endorsements are not checked; check them if other Bot Framework channels are switched on.
export async function verify(authorization: string | undefined, serviceUrl: unknown, keys: Parameters<typeof jwtVerify>[1] = JWKS) {
  const token = authorization?.match(/^Bearer (.+)$/)?.[1]
  if (!token || typeof serviceUrl !== 'string') return false
  try {
    const { payload } = await jwtVerify(token, keys as any, { issuer: 'https://api.botframework.com', audience: APP_ID })
    return payload.serviceUrl === serviceUrl
  } catch { return false }
}

// A card as a Teams message: plain text, or an Adaptive Card whose buttons send the shared action string back.
export function toTeams(c: Card) {
  if (!c.actions) return { type: 'message', text: c.text }
  return {
    type: 'message',
    attachments: [{
      contentType: 'application/vnd.microsoft.card.adaptive',
      content: {
        type: 'AdaptiveCard', version: '1.4',
        body: [{ type: 'TextBlock', text: c.text, wrap: true }],
        actions: c.actions.map((a) => ({ type: 'Action.Submit', title: a.label, data: { henchly: a.data } })),
      },
    }],
  }
}

let token: { value: string; until: number } | null = null
async function botToken() {
  if (token && token.until > Date.now()) return token.value
  const res = await fetch(`https://login.microsoftonline.com/${TENANT}/oauth2/v2.0/token`, {
    method: 'POST',
    body: new URLSearchParams({ grant_type: 'client_credentials', client_id: APP_ID!, client_secret: APP_PASSWORD!, scope: 'https://api.botframework.com/.default' }),
  })
  const j = (await res.json()) as { access_token?: string; expires_in?: number; error?: string }
  if (!j.access_token) throw new Error(`teams token: ${j.error ?? res.status}`)
  token = { value: j.access_token, until: Date.now() + ((j.expires_in ?? 3600) - 300) * 1000 }
  return token.value
}

type Ref = { serviceUrl: string; conversationId: string }
async function post(ref: Ref, card: Card) {
  const res = await fetch(`${ref.serviceUrl.replace(/\/?$/, '/')}v3/conversations/${encodeURIComponent(ref.conversationId)}/activities`, {
    method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${await botToken()}` }, body: JSON.stringify(toTeams(card)),
  })
  if (!res.ok) throw new Error(`teams send: ${res.status}`)
}
// Where to reach each person later. Saved, so bot replies still arrive after a restart.
const saveRef = (aad: string, ref: Ref) => db.insert(channelState).values({ key: `teams:${aad}`, data: ref })
  .onConflictDoUpdate({ target: channelState.key, set: { data: ref, updatedAt: new Date() } })
const loadRef = async (aad: string) => (await db.query.channelState.findFirst({ where: eq(channelState.key, `teams:${aad}`) }))?.data as Ref | undefined

type Activity = { type?: string; text?: string; value?: { henchly?: string }; serviceUrl?: string; from?: { aadObjectId?: string }; conversation?: { id?: string; conversationType?: string } }
async function onActivity(a: Activity) {
  if (a.type !== 'message' || a.conversation?.conversationType !== 'personal' || !a.conversation.id || !a.serviceUrl) return
  const ref = { serviceUrl: a.serviceUrl, conversationId: a.conversation.id }
  const aad = a.from?.aadObjectId ?? ''
  const email = USERS.get(aad)
  if (!email) return post(ref, { text: `You are not linked to Henchly. Add TEAMS_USERS=${aad || '<your Entra object id>'}:<your email> to .env and restart.` })
  await saveRef(aad, ref)
  if (a.value?.henchly) {
    const r = await handleAction('teams', email, a.value.henchly)
    return post(ref, { text: 'error' in r ? r.error : r.outcome })
  }
  const text = a.text?.replace(/<[^>]+>/g, '').trim() // drop <at> mention markup
  if (!text) return
  const reply = await handleText('teams', aad, email, text)
  if (reply) await post(ref, { text: reply })
}

// Registers the messaging endpoint. Call before the sign-in middleware: Teams signs its calls itself.
export function startTeams(app: Hono<any>) {
  if (!APP_ID || !APP_PASSWORD || !TENANT) return
  app.post('/teams/messages', async (c) => {
    const a = await c.req.json<Activity>().catch(() => null)
    if (!a || !(await verify(c.req.header('authorization'), a.serviceUrl))) return c.json({ error: 'Unauthorized' }, 401)
    await onActivity(a).catch((err) => console.error('teams message failed:', (err as Error).message))
    return c.body(null, 200)
  })
  addChannel({ name: 'teams', links: () => USERS, send: async (aad, card) => { const ref = await loadRef(aad); if (ref) await post(ref, card) } })
  console.log('teams channel on')
}

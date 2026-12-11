// Slack channel: direct-message your bots and decide approvals in Slack.
// Socket Mode (an outgoing WebSocket), so like Telegram it needs no public address. Runs inside the API process.
import { addChannel, handleText, handleAction, parseLinks, type Card } from './channels.ts'

const APP_TOKEN = process.env.SLACK_APP_TOKEN?.trim() // xapp-..., connections:write
const BOT_TOKEN = process.env.SLACK_BOT_TOKEN?.trim() // xoxb-..., chat:write, im:history, im:write
// SLACK_USERS="U0123ABCD:email,...": Slack member ids allowed to use Henchly, each as that account.
export const parseUsers = (s = '') => parseLinks(s, (id) => /^[UW][A-Z0-9]{2,}$/.test(id))
const USERS = parseUsers(process.env.SLACK_USERS)

// A card as Slack Block Kit: the text, then one button per action. The button value is the shared action string.
export function toSlack(c: Card) {
  const text = c.text.slice(0, 2900)
  if (!c.actions) return { text }
  return {
    text,
    blocks: [
      { type: 'section', text: { type: 'plain_text', text } },
      { type: 'actions', elements: c.actions.map((a) => ({
        type: 'button', action_id: a.data, value: a.data, text: { type: 'plain_text', text: a.label },
        ...(a.data.endsWith(':approved') && { style: 'primary' }), ...(a.data.endsWith(':denied') && { style: 'danger' }),
      })) },
    ],
  }
}

// Tokens go in the Authorization header only; error messages never include them.
async function api<T = any>(method: string, body: Record<string, unknown>, token = BOT_TOKEN): Promise<T> {
  const res = await fetch(`https://slack.com/api/${method}`, { method: 'POST', headers: { 'content-type': 'application/json; charset=utf-8', authorization: `Bearer ${token}` }, body: JSON.stringify(body) })
  const j = (await res.json()) as { ok: boolean; error?: string } & T
  if (!j.ok) throw new Error(`slack ${method}: ${j.error}`)
  return j
}

const dms = new Map<string, string>() // Slack user id -> DM channel id
async function dm(userId: string) {
  if (!dms.has(userId)) dms.set(userId, (await api<{ channel: { id: string } }>('conversations.open', { users: userId })).channel.id)
  return dms.get(userId)!
}
const post = (channel: string, card: Card) => api('chat.postMessage', { channel, ...toSlack(card) })

async function onEvent(ev: { type?: string; channel_type?: string; channel?: string; user?: string; text?: string; bot_id?: string; subtype?: string }) {
  if (ev.type !== 'message' || ev.channel_type !== 'im' || ev.bot_id || ev.subtype || !ev.user || !ev.channel) return // our own posts and edits too
  const email = USERS.get(ev.user)
  if (!email) return post(ev.channel, { text: `You are not linked to Henchly. Add SLACK_USERS=${ev.user}:<your email> to .env and restart.` })
  dms.set(ev.user, ev.channel)
  const text = ev.text?.trim()
  if (!text) return
  const reply = await handleText('slack', ev.user, email, text)
  if (reply) await post(ev.channel, { text: reply })
}

async function onAction(p: { type?: string; user?: { id: string }; channel?: { id: string }; message?: { ts: string; text?: string }; actions?: { value?: string }[] }) {
  if (p.type !== 'block_actions' || !p.user || !p.channel || !p.message) return
  const email = USERS.get(p.user.id)
  const r = email ? await handleAction('slack', email, p.actions?.[0]?.value ?? '') : { error: 'Not allowed' }
  if ('error' in r) return post(p.channel.id, { text: r.error })
  // Replace the buttons with the outcome, so a card is decided once.
  await api('chat.update', { channel: p.channel.id, ts: p.message.ts, text: `${p.message.text ?? ''}\n\n${r.outcome}`, blocks: [] })
}

// One Socket Mode connection; reconnects when Slack asks or the socket drops.
async function connect() {
  const { url } = await api<{ url: string }>('apps.connections.open', {}, APP_TOKEN)
  const ws = new WebSocket(url)
  await new Promise<void>((resolve) => {
    ws.onmessage = (m) => {
      const env = JSON.parse(String(m.data)) as { type: string; envelope_id?: string; payload?: any }
      if (env.envelope_id) ws.send(JSON.stringify({ envelope_id: env.envelope_id })) // ack within 3 s, before the work
      if (env.type === 'disconnect') ws.close()
      else if (env.type === 'events_api') onEvent(env.payload?.event ?? {}).catch((err) => console.error('slack message failed:', (err as Error).message))
      else if (env.type === 'interactive') onAction(env.payload ?? {}).catch((err) => console.error('slack action failed:', (err as Error).message))
    }
    ws.onclose = () => resolve()
    ws.onerror = () => ws.close()
  })
}

export function startSlack() {
  if (!APP_TOKEN || !BOT_TOKEN) return
  addChannel({ name: 'slack', links: () => USERS, send: async (userId, card) => post(await dm(userId), card) })
  if (!USERS.size) console.warn('SLACK_APP_TOKEN is set but SLACK_USERS is empty: the bot will only tell people their member id.')
  void (async () => {
    for (;;) {
      await connect().catch((err) => console.error('slack connection failed:', (err as Error).message))
      await new Promise((r) => setTimeout(r, 3000))
    }
  })()
  console.log('slack channel on')
}

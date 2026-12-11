// Chat channels (Telegram, Slack, Teams) share one set of commands, cards and decisions.
// A channel turns its own messages into handleText / handleAction calls and draws a Card its own way.
// Each channel answers only addresses linked to a Henchly account by the owner, in .env.
import { asc, eq } from 'drizzle-orm'
import { randomUUID } from 'node:crypto'
import { db, bots, items, users, type BusEvent } from '@henchly/core'

export type Result = { error: string } | { ok: true }
// Button payload: "a:<approval id>:approved|denied" or "t:<takeover id>". Same strings on every channel.
export type Action = { label: string; data: string }
export type Card = { text: string; actions?: Action[] }
export type Channel = {
  name: string
  links: () => Iterable<[address: string, email: string]> // where the owner of `email` gets bot replies and cards
  send: (address: string, card: Card) => Promise<unknown>
}
export type ChannelDeps = {
  startRun: (userId: string, botId: string, text: string, audio?: string) => Promise<Result>
  decide: (userId: string, kind: 'approval' | 'takeover', id: string, status: string, channel: string) => Promise<Result>
}

export const APP_URL = `${(process.env.BETTER_AUTH_URL ?? 'http://localhost:5173').replace(/\/$/, '')}/app/`

// "id:email,id:email" -> Map(id -> lower-case email). Entries whose id fails `idOk` are skipped.
export function parseLinks(s = '', idOk: (id: string) => boolean) {
  const m = new Map<string, string>()
  for (const part of s.split(',')) {
    const i = part.indexOf(':')
    const id = part.slice(0, i).trim(), email = part.slice(i + 1).trim().toLowerCase()
    if (i > 0 && idOk(id) && email) m.set(id, email)
  }
  return m
}

// "/newbot Chef | Plans meals" -> { name: 'Chef', job: 'Plans meals' }. Names are short so /use stays easy to type.
export function parseNewBot(text: string) {
  const [name = '', ...job] = text.replace(/^\/newbot(@\w+)?\s*/i, '').split('|')
  const n = name.trim()
  if (!n || n.length > 40) return null
  return { name: n, job: job.join('|').trim() }
}

// What a thread item looks like in a chat app. Steps and decided cards are not sent.
export function render(botName: string, d: Record<string, any>): Card | null {
  if (d.kind === 'bot') return { text: `${botName}: ${String(d.text).replace(/\*\*|__/g, '')}` } // plain text: drop Markdown bold markers
  if (d.status !== 'pending') return null
  if (d.kind === 'approval') return {
    text: [`${botName} needs your OK: ${d.action ?? 'action'}`, d.summary, ...((d.details as string[] | undefined) ?? []).map((x) => `- ${x}`)].filter(Boolean).join('\n'),
    actions: [{ label: 'Approve', data: `a:${d.id}:approved` }, { label: 'Deny', data: `a:${d.id}:denied` }],
  }
  if (d.kind === 'takeover') return {
    text: `${botName} needs you: ${d.reason}.\nOpen ${APP_URL} on your computer to use its screen, then press Hand back.`,
    actions: [{ label: 'Hand back', data: `t:${d.id}` }],
  }
  return null
}

const channels: Channel[] = []
let deps: ChannelDeps | null = null
export const setChannelDeps = (d: ChannelDeps) => { deps = d }
export const addChannel = (ch: Channel) => { channels.push(ch) }

export const userByEmail = (email: string) => db.query.users.findFirst({ where: eq(users.email, email) })
const botsOf = (userId: string) => db.select({ id: bots.id, name: bots.name, isMain: bots.isMain }).from(bots).where(eq(bots.userId, userId)).orderBy(asc(bots.createdAt))
const chosen = new Map<string, string>() // "<channel>:<address>" -> botId. shortcut: in memory, resets to the main bot on restart; store it if people mind.

// One message from a linked address. Returns the reply to send back, if any.
// audio: a voice note as a data URL; the worker transcribes it with the bot's own model provider.
export async function handleText(channel: string, address: string, email: string, text: string, audio?: string): Promise<string | undefined> {
  const user = await userByEmail(email)
  if (!user) return `No Henchly account for ${email}. Sign up in the app first.`
  const key = `${channel}:${address}`
  const list = await botsOf(user.id)
  const bot = list.find((b) => b.id === chosen.get(key)) ?? list.find((b) => b.isMain) ?? list[0] // the main bot by default
  const [rawCmd = '', ...rest] = text.split(/\s+/)
  const cmd = rawCmd.replace(/@\w+$/, '').toLowerCase() // "/use@henchlybot" in group chats
  if (cmd === '/start' || cmd === '/help') return 'Write a message to give your bot an errand. /bots lists your bots, /use <name> picks one, /newbot <name> | <what it does> makes a new one.'
  if (cmd === '/newbot') {
    const nb = parseNewBot(text)
    if (!nb) return 'Usage: /newbot <name> | <what it does>\nExample: /newbot Chef | Plans meals and orders groceries'
    if (list.some((b) => b.name.toLowerCase() === nb.name.toLowerCase())) return `You already have a bot called ${nb.name}.`
    // The new bot reuses the current bot's model and key, copied encrypted on the server: a key never goes through a chat app.
    const from = bot && (await db.query.bots.findFirst({ where: eq(bots.id, bot.id) }))
    if (!from) return 'Create your first bot in the Henchly app: it needs a model and an API key.'
    const id = `bot_${randomUUID().slice(0, 8)}`
    await db.insert(bots).values({ id, userId: user.id, name: nb.name, job: nb.job, provider: from.provider, model: from.model, baseUrl: from.baseUrl, keyEnc: from.keyEnc })
    chosen.set(key, id)
    return `Created ${nb.name} (${from.provider} ${from.model}, same key as ${from.name}). Now talking to ${nb.name}. Add skills and Gmail or Calendar in the app.`
  }
  if (cmd === '/bots') return list.length ? list.map((b) => `${b.id === bot?.id ? '> ' : '  '}${b.name}`).join('\n') : 'No bots yet. Create one in the app.'
  if (cmd === '/use') {
    const name = rest.join(' ').toLowerCase()
    const pick = list.find((b) => b.name.toLowerCase() === name)
    if (!pick) return `No bot called "${rest.join(' ')}". /bots lists them.`
    chosen.set(key, pick.id)
    return `Now talking to ${pick.name}.`
  }
  if (!bot) return 'No bots yet. Create one in the app.'
  const r = await deps!.startRun(user.id, bot.id, text, audio)
  return 'error' in r ? r.error : undefined
}

// A button press. Returns what to tell the person: an error, or the outcome to show under the card.
export async function handleAction(channel: string, email: string, data: string): Promise<{ error: string } | { outcome: string }> {
  const user = await userByEmail(email)
  const [k, id, status] = data.split(':')
  if (!user || !id || (k !== 'a' && k !== 't') || (k === 'a' && status !== 'approved' && status !== 'denied')) return { error: 'Not allowed' }
  const r = await deps!.decide(user.id, k === 'a' ? 'approval' : 'takeover', id, k === 'a' ? status! : 'done', channel)
  if ('error' in r) return r
  return { outcome: k === 't' ? 'Handed back.' : status === 'approved' ? 'Approved.' : 'Denied.' }
}

// Mirrors bot replies and pending cards to every linked address of the bot's owner, on every channel, in order.
let chain = Promise.resolve()
export function forward(e: BusEvent) {
  if (!channels.length || e.event !== 'item') return
  chain = chain.then(async () => {
    const row = await db.query.items.findFirst({ where: eq(items.id, e.itemId) })
    if (!row || (row.kind !== 'bot' && row.kind !== 'approval' && row.kind !== 'takeover')) return
    const bot = await db.query.bots.findFirst({ where: eq(bots.id, row.botId) })
    const owner = bot && (await db.query.users.findFirst({ where: eq(users.id, bot.userId) }))
    const card = owner && render(bot.name, row.data)
    if (!card) return
    for (const ch of channels)
      for (const [address, email] of ch.links())
        if (email === owner.email.toLowerCase()) await ch.send(address, card).catch((err) => console.error(`${ch.name} send failed:`, (err as Error).message))
  }).catch((err) => console.error('channel forward failed:', (err as Error).message))
}

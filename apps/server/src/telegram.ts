// Telegram channel: chat with your bots and decide approvals from your phone.
// Long polling, so it works on a machine with no public address. Runs inside the API process.
import { asc, eq } from 'drizzle-orm'
import { randomUUID } from 'node:crypto'
import { db, bots, items, users, type BusEvent } from '@henchly/core'

type Button = { text: string; callback_data: string }
type Result = { error: string } | { ok: true }
export type TelegramDeps = {
  startRun: (userId: string, botId: string, text: string) => Promise<Result>
  decide: (userId: string, kind: 'approval' | 'takeover', id: string, status: string) => Promise<Result>
}

const TOKEN = process.env.TELEGRAM_BOT_TOKEN?.trim()
const APP_URL = `${(process.env.BETTER_AUTH_URL ?? 'http://localhost:5173').replace(/\/$/, '')}/app/`

// TELEGRAM_CHATS="chatId:email,chatId:email". Only these chats are answered, each as that account.
export function parseChats(s = '') {
  const m = new Map<string, string>()
  for (const part of s.split(',')) {
    const i = part.indexOf(':')
    const id = part.slice(0, i).trim(), email = part.slice(i + 1).trim().toLowerCase()
    if (i > 0 && /^-?\d+$/.test(id) && email) m.set(id, email)
  }
  return m
}
const CHATS = parseChats(process.env.TELEGRAM_CHATS)

// "/newbot Chef | Plans meals" -> { name: 'Chef', job: 'Plans meals' }. Names are short so /use stays easy to type.
export function parseNewBot(text: string) {
  const [name = '', ...job] = text.replace(/^\/newbot(@\w+)?\s*/i, '').split('|')
  const n = name.trim()
  if (!n || n.length > 40) return null
  return { name: n, job: job.join('|').trim() }
}

// What a thread item looks like on the phone. Steps and decided cards are not sent.
export function render(botName: string, d: Record<string, any>): { text: string; buttons?: Button[] } | null {
  if (d.kind === 'bot') return { text: `${botName}: ${String(d.text).replace(/\*\*|__/g, '')}` } // plain text: drop Markdown bold markers
  if (d.status !== 'pending') return null
  if (d.kind === 'approval') return {
    text: [`${botName} needs your OK: ${d.action ?? 'action'}`, d.summary, ...((d.details as string[] | undefined) ?? []).map((x) => `- ${x}`)].filter(Boolean).join('\n'),
    buttons: [{ text: 'Approve', callback_data: `a:${d.id}:approved` }, { text: 'Deny', callback_data: `a:${d.id}:denied` }],
  }
  if (d.kind === 'takeover') return {
    text: `${botName} needs you: ${d.reason}.\nOpen ${APP_URL} on your computer to use its screen, then tap Hand back.`,
    buttons: [{ text: 'Hand back', callback_data: `t:${d.id}` }],
  }
  return null
}

// The token is in the URL only; error messages never include it.
async function tg<T = any>(method: string, body: Record<string, unknown>): Promise<T> {
  const res = await fetch(`https://api.telegram.org/bot${TOKEN}/${method}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  const j = (await res.json()) as { ok: boolean; result: T; description?: string }
  if (!j.ok) throw new Error(`telegram ${method}: ${j.description}`)
  return j.result
}
const send = (chatId: string, text: string, buttons?: Button[]) =>
  tg('sendMessage', { chat_id: chatId, text: text.slice(0, 4000), ...(buttons && { reply_markup: { inline_keyboard: [buttons] } }) })

const userFor = async (chatId: string) => {
  const email = CHATS.get(chatId)
  return email ? db.query.users.findFirst({ where: eq(users.email, email) }) : undefined
}
const botsOf = (userId: string) => db.select({ id: bots.id, name: bots.name, isMain: bots.isMain }).from(bots).where(eq(bots.userId, userId)).orderBy(asc(bots.createdAt))
const chosen = new Map<string, string>() // chatId -> botId. shortcut: in memory, resets to the main bot on restart; store it if people mind.

async function onMessage(msg: { chat: { id: number }; text?: string }) {
  const chatId = String(msg.chat.id)
  const text = msg.text?.trim()
  if (!text) return
  if (!CHATS.has(chatId)) return send(chatId, `This chat is not linked to Henchly. Add TELEGRAM_CHATS=${chatId}:<your email> to .env and restart.`)
  const user = await userFor(chatId)
  if (!user) return send(chatId, `No Henchly account for ${CHATS.get(chatId)}. Sign up in the web app first.`)
  const list = await botsOf(user.id)
  const bot = list.find((b) => b.id === chosen.get(chatId)) ?? list.find((b) => b.isMain) ?? list[0] // the main bot by default
  const [rawCmd = '', ...rest] = text.split(/\s+/)
  const cmd = rawCmd.replace(/@\w+$/, '') // "/use@henchlybot" in group chats
  if (cmd === '/start' || cmd === '/help') return send(chatId, 'Write a message to give your bot an errand. /bots lists your bots, /use <name> picks one, /newbot <name> | <what it does> makes a new one.')
  if (cmd === '/newbot') {
    const nb = parseNewBot(text)
    if (!nb) return send(chatId, 'Usage: /newbot <name> | <what it does>\nExample: /newbot Chef | Plans meals and orders groceries')
    if (list.some((b) => b.name.toLowerCase() === nb.name.toLowerCase())) return send(chatId, `You already have a bot called ${nb.name}.`)
    // The new bot reuses the current bot's model and key, copied encrypted on the server: a key never goes through Telegram.
    const from = bot && (await db.query.bots.findFirst({ where: eq(bots.id, bot.id) }))
    if (!from) return send(chatId, 'Create your first bot in the Henchly app: it needs a model and an API key.')
    const id = `bot_${randomUUID().slice(0, 8)}`
    await db.insert(bots).values({ id, userId: user.id, name: nb.name, job: nb.job, provider: from.provider, model: from.model, baseUrl: from.baseUrl, keyEnc: from.keyEnc })
    chosen.set(chatId, id)
    return send(chatId, `Created ${nb.name} (${from.provider} ${from.model}, same key as ${from.name}). Now talking to ${nb.name}. Add skills and Gmail or Calendar in the app.`)
  }
  if (cmd === '/bots') return send(chatId, list.length ? list.map((b) => `${b.id === bot?.id ? '> ' : '  '}${b.name}`).join('\n') : 'No bots yet. Create one in the web app.')
  if (cmd === '/use') {
    const name = rest.join(' ').toLowerCase()
    const pick = list.find((b) => b.name.toLowerCase() === name)
    if (!pick) return send(chatId, `No bot called "${rest.join(' ')}". /bots lists them.`)
    chosen.set(chatId, pick.id)
    return send(chatId, `Now talking to ${pick.name}.`)
  }
  if (!bot) return send(chatId, 'No bots yet. Create one in the web app.')
  const r = await deps!.startRun(user.id, bot.id, text)
  if ('error' in r) await send(chatId, r.error)
}

async function onCallback(q: { id: string; data?: string; message?: { chat: { id: number }; message_id: number; text?: string } }) {
  const chatId = q.message ? String(q.message.chat.id) : ''
  const user = await userFor(chatId)
  const [k, id, status] = (q.data ?? '').split(':')
  if (!user || !id || (k !== 'a' && k !== 't')) return tg('answerCallbackQuery', { callback_query_id: q.id, text: 'Not allowed' })
  const r = await deps!.decide(user.id, k === 'a' ? 'approval' : 'takeover', id, k === 'a' ? status! : 'done')
  await tg('answerCallbackQuery', { callback_query_id: q.id, text: 'error' in r ? r.error : 'Done' })
  if ('error' in r) return
  const outcome = k === 't' ? 'Handed back.' : status === 'approved' ? 'Approved.' : 'Denied.'
  await tg('editMessageText', { chat_id: chatId, message_id: q.message!.message_id, text: `${q.message!.text ?? ''}\n\n${outcome}` })
}

// Mirrors bot replies and pending cards to every chat linked to the bot's owner, in order.
let chain = Promise.resolve()
export function forward(e: BusEvent) {
  if (!TOKEN || e.event !== 'item') return
  chain = chain.then(async () => {
    const row = await db.query.items.findFirst({ where: eq(items.id, e.itemId) })
    if (!row || (row.kind !== 'bot' && row.kind !== 'approval' && row.kind !== 'takeover')) return
    const bot = await db.query.bots.findFirst({ where: eq(bots.id, row.botId) })
    const owner = bot && (await db.query.users.findFirst({ where: eq(users.id, bot.userId) }))
    const msg = owner && render(bot.name, row.data)
    if (!msg) return
    for (const [chatId, email] of CHATS) if (email === owner.email.toLowerCase()) await send(chatId, msg.text, msg.buttons)
  }).catch((err) => console.error('telegram forward failed:', (err as Error).message))
}

let deps: TelegramDeps | null = null
export function startTelegram(d: TelegramDeps) {
  if (!TOKEN) return
  deps = d
  if (!CHATS.size) console.warn('TELEGRAM_BOT_TOKEN is set but TELEGRAM_CHATS is empty: the bot will only tell people their chat id.')
  void (async () => {
    let offset = 0
    for (;;) {
      try {
        const updates = await tg<any[]>('getUpdates', { offset, timeout: 50, allowed_updates: ['message', 'callback_query'] })
        for (const u of updates) {
          offset = u.update_id + 1
          await (u.message ? onMessage(u.message) : u.callback_query ? onCallback(u.callback_query) : null)
            ?.catch((err: Error) => console.error('telegram update failed:', err.message))
        }
      } catch (err) {
        console.error('telegram polling failed:', (err as Error).message)
        await new Promise((r) => setTimeout(r, 5000))
      }
    }
  })()
  // The command menu shown in Telegram.
  tg('setMyCommands', { commands: [
    { command: 'bots', description: 'List your bots' },
    { command: 'use', description: 'Talk to a bot: /use <name>' },
    { command: 'newbot', description: 'Make a bot: /newbot <name> | <what it does>' },
    { command: 'help', description: 'How this works' },
  ] }).catch((err: Error) => console.error('telegram commands failed:', err.message))
  console.log('telegram channel on')
}

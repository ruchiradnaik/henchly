// Email channel: give a bot an errand by emailing yourself, and get its answer as a reply in the same thread.
// Subject "Henchly: <task>" goes to the main bot, "Henchly Chef: <task>" to the bot called Chef. Replying in the thread continues.
// Only mail the person sent from their own Google account to themselves counts (Gmail's SENT label, to = from),
// so nobody else can start a run by emailing them. Uses the person's existing Google connection; switched on by HENCHLY_EMAIL_CHANNEL=on.
import { and, asc, desc, eq, inArray } from 'drizzle-orm'
import { db, bots, runs, items, chats, audit, connections, channelState, publish, newId, currentChat, type RunOrigin } from '@henchly/core'
import { openMcp, type Mcp } from './mcp.ts'
import { threadIds, walk, parse } from './routines.ts'

export const emailOn = () => process.env.HENCHLY_EMAIL_CHANNEL === 'on'
export const FOOTER = '-- Sent by Henchly. Reply to this email to continue.'
const OWN = /^-- Sent by Henchly\./m // our own replies; a person's reply only quotes it after "> "
const ACTIVE = ['queued', 'running', 'waiting'] as const
const SEEN_MAX = 500
const hhmm = () => new Date().toTimeString().slice(0, 5)
type Open = (bot: { userId: string; connectors: string[] }) => Promise<Mcp | null>

// "Re: Henchly Chef: plan dinner" -> { bot: 'Chef', task: 'plan dinner' }. null when the subject is not for Henchly.
export function parseSubject(subject: string): { bot?: string; task: string } | null {
  const m = subject.match(/^\s*(?:(?:re|fwd?|aw|sv)\s*:\s*)*henchly\b([^:\n]{0,40}):?(.*)$/i)
  if (!m) return null
  const bot = m[1]!.trim()
  return { ...(bot && { bot }), task: m[2]!.trim() }
}

// The new part of a reply: drops quoted lines, the quoted earlier mail and our own footer.
export function newText(body: string) {
  const out: string[] = []
  for (const line of body.split(/\r?\n/)) {
    if (/^On .+wrote:\s*$/.test(line) || /^-{2,}\s*(Original Message|Sent by Henchly)/i.test(line) || line.startsWith(FOOTER)) break
    if (!line.startsWith('>')) out.push(line)
  }
  return out.join('\n').trim()
}

const address = (s: unknown) => String(s ?? '').match(/[^\s<>"]+@[^\s<>"]+/)?.[0]?.toLowerCase() ?? ''

// Messages in a get_thread result that the person wrote to themselves: id, subject, body, own address.
// shortcut: Google does not document the shape; read as JSON objects with id + labelIds (+ sender, toRecipients, plaintextBody).
export function ownMessages(text: string) {
  const out: { id: string; subject: string; body: string; me: string }[] = []
  walk(parse(text), (o) => {
    if (typeof o.id !== 'string' || !Array.isArray(o.labelIds)) return
    const me = address(o.sender)
    const to = [...(Array.isArray(o.toRecipients) ? o.toRecipients : [])].map(address)
    if (o.labelIds.includes('SENT') && me && to.includes(me) && !OWN.test(String(o.plaintextBody ?? '')))
      out.push({ id: o.id, subject: String(o.subject ?? ''), body: String(o.plaintextBody ?? ''), me })
  })
  return out
}

// Sends the bot's answer into the thread. send_message is a risky tool for bots; here Henchly itself writes to the person.
export async function emailReply(userId: string, origin: RunOrigin, text: string, open: Open = openMcp) {
  const mcp = await open({ userId, connectors: ['gmail'] })
  try {
    await mcp!.call('gmail_send_message', {
      to: [origin.to], subject: /^re:/i.test(origin.subject) ? origin.subject : `Re: ${origin.subject}`,
      body: `${text}\n\n${FOOTER}`, replyThreadId: origin.threadId,
    }, true)
  } finally { await mcp?.close() }
}

async function startEmailRun(userId: string, want: string | undefined, text: string, origin: RunOrigin, enqueue: (runId: string) => Promise<unknown>, open: Open) {
  const list = await db.select().from(bots).where(eq(bots.userId, userId)).orderBy(asc(bots.createdAt))
  const bot = want ? list.find((b) => b.name.toLowerCase() === want.toLowerCase()) : list.find((b) => b.isMain) ?? list[0]
  if (!bot) return emailReply(userId, origin, want ? `You have no bot called ${want}. Your bots: ${list.map((b) => b.name).join(', ')}.` : 'You have no bots yet. Create one in the Henchly app.', open)
  if (await db.query.runs.findFirst({ where: and(eq(runs.botId, bot.id), inArray(runs.status, [...ACTIVE])) }))
    return emailReply(userId, origin, `${bot.name} is busy with another task. Send this again when it is done.`, open)
  const chatId = await currentChat(bot.id)
  const runId = newId('run'), itemId = newId('u')
  await db.insert(items).values({ id: itemId, botId: bot.id, runId, chatId, kind: 'user', data: { kind: 'user', id: itemId, text: `✉️ ${text}`, time: hhmm() } })
  // shortcut: each email starts fresh, without the chat's earlier messages; add them if replies lose the thread's context.
  await db.insert(runs).values({ id: runId, botId: bot.id, chatId, origin, messages: [{ role: 'user', content: `The person emailed you this errand. Your final answer is emailed back to them.\n${text}` }] })
  await db.update(chats).set({ updatedAt: new Date() }).where(eq(chats.id, chatId))
  await db.insert(audit).values({ botId: bot.id, runId, action: 'email-run', detail: { threadId: origin.threadId } })
  await publish({ botId: bot.id, event: 'item', itemId })
  await enqueue(runId)
}

// One pass for every person with Google connected. Runs every minute from a pg-boss schedule.
export async function pollEmail(enqueue: (runId: string) => Promise<unknown>, open: Open = openMcp) {
  if (!emailOn()) return
  for (const { userId } of await db.select({ userId: connections.userId }).from(connections).where(eq(connections.provider, 'google'))) {
    const key = `email:${userId}`
    const state = (await db.query.channelState.findFirst({ where: eq(channelState.key, key) }))?.data ?? {}
    const seen: string[] = state.seen ?? []
    const fresh: { id: string; subject: string; body: string; me: string; threadId: string }[] = []
    let mcp: Mcp | null = null
    try {
      mcp = await open({ userId, connectors: ['gmail'] })
      if (!mcp) continue
      for (const threadId of threadIds(String(await mcp.call('gmail_search_threads', { query: 'in:sent subject:henchly newer_than:2d', pageSize: 20 }))))
        for (const m of ownMessages(String(await mcp.call('gmail_get_thread', { threadId }))))
          if (!seen.includes(m.id)) fresh.push({ ...m, threadId })
    } catch (err) {
      console.error(`email channel check failed: ${(err as Error).message}`)
      continue
    } finally { await mcp?.close() }
    // First look: mail that was already there is not an errand. Only later mail starts runs.
    if (state.seeded) for (const m of fresh) {
      const p = parseSubject(m.subject)
      const text = [p?.task, newText(m.body)].filter(Boolean).join('\n\n').slice(0, 4000)
      if (p && text) await startEmailRun(userId, p.bot, text, { channel: 'email', threadId: m.threadId, to: m.me, subject: m.subject.slice(0, 200) }, enqueue, open)
        .catch((err) => console.error(`email run failed: ${(err as Error).message}`))
    }
    const data = { seeded: true, seen: [...seen, ...fresh.map((m) => m.id)].slice(-SEEN_MAX) }
    await db.insert(channelState).values({ key, data }).onConflictDoUpdate({ target: channelState.key, set: { data, updatedAt: new Date() } })
  }
}

// The text to email back when an email run stops: its last bot message, or why it waits.
export async function emailAnswer(runId: string, how: 'done' | 'waiting' | 'error', botName: string) {
  const last = await db.query.items.findFirst({ where: and(eq(items.runId, runId), inArray(items.kind, how === 'waiting' ? ['approval', 'takeover'] : ['bot'])), orderBy: desc(items.createdAt) })
  const d = last?.data ?? {}
  if (how !== 'waiting') return String(d.text ?? 'Done.')
  return d.kind === 'approval'
    ? `${botName} needs your OK: ${d.action ?? 'an action'}. ${d.summary ?? ''}\nApprove or deny it in the Henchly app (or Telegram, Slack, Teams). I will email the result.`
    : `${botName} needs you: ${d.reason ?? 'help on the screen'}. Open the Henchly app on your computer, then press Hand back.`
}

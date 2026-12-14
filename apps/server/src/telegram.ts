// Telegram channel: chat with your bots and decide approvals from your phone.
// Long polling, so it works on a machine with no public address. Runs inside the API process.
import { addChannel, handleText, handleAction, parseLinks, type Card } from './channels.ts'

const TOKEN = process.env.TELEGRAM_BOT_TOKEN?.trim()
const VOICE_MAX = 2_000_000 // bytes; about two minutes of Telegram voice

// TELEGRAM_CHATS="chatId:email,chatId:email". Only these chats are answered, each as that account.
export const parseChats = (s = '') => parseLinks(s, (id) => /^-?\d+$/.test(id))
const CHATS = parseChats(process.env.TELEGRAM_CHATS)

// A card as Telegram text and an inline keyboard.
export const toTelegram = (c: Card) => ({ text: c.text.slice(0, 4000), ...(c.actions && { reply_markup: { inline_keyboard: [c.actions.map((a) => ({ text: a.label, callback_data: a.data }))] } }) })

// The token is in the URL only; error messages never include it.
async function tg<T = any>(method: string, body: Record<string, unknown>): Promise<T> {
  const res = await fetch(`https://api.telegram.org/bot${TOKEN}/${method}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  const j = (await res.json()) as { ok: boolean; result: T; description?: string }
  if (!j.ok) throw new Error(`telegram ${method}: ${j.description}`)
  return j.result
}
const send = (chatId: string, card: Card) => tg('sendMessage', { chat_id: chatId, ...toTelegram(card) })

// Downloads a voice note as a data URL, or explains why not.
async function voice(v: { file_id: string; file_size?: number; mime_type?: string }): Promise<string | { error: string }> {
  if ((v.file_size ?? 0) > VOICE_MAX) return { error: 'That voice note is too long. Keep it under two minutes.' }
  const f = await tg<{ file_path?: string }>('getFile', { file_id: v.file_id })
  if (!f.file_path) return { error: 'Telegram did not send the voice note. Try again.' }
  const res = await fetch(`https://api.telegram.org/file/bot${TOKEN}/${f.file_path}`)
  const buf = Buffer.from(await res.arrayBuffer())
  if (!res.ok || buf.length > VOICE_MAX) return { error: 'Telegram did not send the voice note. Try again.' }
  return `data:${v.mime_type ?? 'audio/ogg'};base64,${buf.toString('base64')}`
}

type Msg = { chat: { id: number }; text?: string; voice?: { file_id: string; file_size?: number; mime_type?: string } }
async function onMessage(msg: Msg) {
  const chatId = String(msg.chat.id)
  const email = CHATS.get(chatId)
  if (!email) return send(chatId, { text: `This chat is not linked to Henchly. Add TELEGRAM_CHATS=${chatId}:<your email> to .env and restart.` })
  let text = msg.text?.trim(), audio: string | undefined
  if (!text && msg.voice) {
    const v = await voice(msg.voice)
    if (typeof v !== 'string') return send(chatId, { text: v.error })
    text = '🎤 Voice note'
    audio = v
  }
  if (!text) return
  const reply = await handleText('telegram', chatId, email, text, audio)
  if (reply) await send(chatId, { text: reply })
}

async function onCallback(q: { id: string; data?: string; message?: { chat: { id: number }; message_id: number; text?: string } }) {
  const chatId = q.message ? String(q.message.chat.id) : ''
  const email = CHATS.get(chatId)
  const r = email ? await handleAction('telegram', email, q.data ?? '') : { error: 'Not allowed' }
  await tg('answerCallbackQuery', { callback_query_id: q.id, text: 'error' in r ? r.error : 'Done' })
  if ('error' in r) return
  await tg('editMessageText', { chat_id: chatId, message_id: q.message!.message_id, text: `${q.message!.text ?? ''}\n\n${r.outcome}` })
}

export function startTelegram() {
  if (!TOKEN) return
  addChannel({ name: 'telegram', links: () => CHATS, send })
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

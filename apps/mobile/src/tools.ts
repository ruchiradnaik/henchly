// The phone bot's tools. Phone actions open the phone's own screen (dialer, messages, mail, calendar, maps) already
// filled in; the person presses call or send there, so that screen is the approval. Nothing is sent by the bot itself.
import { tool, type ToolSet } from 'ai'
import { z } from 'zod'

export const isIOS = () => typeof navigator !== 'undefined' && /iPhone|iPad|iPod/.test(navigator.userAgent)
const enc = encodeURIComponent

// Phone numbers: digits, +, *, #, and nothing that could change the link.
export function phoneNumber(n: string) {
  const clean = n.replace(/[\s().-]/g, '')
  if (!/^\+?[0-9*#]{3,20}$/.test(clean)) throw new Error(`"${n}" is not a phone number`)
  return clean
}
export const callUrl = (number: string) => `tel:${phoneNumber(number)}`
// iOS reads sms:NUMBER&body=..., Android sms:NUMBER?body=...
export const textUrl = (to: string, body: string, ios = isIOS()) => `sms:${phoneNumber(to)}${ios ? '&' : '?'}body=${enc(body)}`
export const mailUrl = (to: string, subject: string, body: string) => {
  if (!/^[^\s@,;?&]+@[^\s@,;?&]+\.[^\s@,;?&]+$/.test(to)) throw new Error(`"${to}" is not an email address`)
  return `mailto:${to}?subject=${enc(subject)}&body=${enc(body)}`
}
// Google Calendar's "add event" page: works on Android and iPhone, in the app or the browser.
// shortcut: not the phone's own calendar app; use a native calendar plugin if people ask for it.
export function calendarUrl(e: { title: string; start: string; end?: string; details?: string; location?: string }) {
  const t = (iso: string) => { const d = new Date(iso); if (isNaN(+d)) throw new Error(`"${iso}" is not a date and time`); return d.toISOString().replace(/[-:]|\.\d{3}/g, '') }
  const end = e.end ?? new Date(new Date(e.start).getTime() + 60 * 60_000).toISOString()
  return `https://calendar.google.com/calendar/render?action=TEMPLATE&text=${enc(e.title)}&dates=${t(e.start)}/${t(end)}` +
    (e.details ? `&details=${enc(e.details)}` : '') + (e.location ? `&location=${enc(e.location)}` : '')
}
export const directionsUrl = (to: string) => `https://www.google.com/maps/dir/?api=1&destination=${enc(to)}`
// Links the bot may open: web pages and the app links in capabilities/default.json. Never javascript:, file:, data: or intent:.
export function openableUrl(url: string) {
  let u: URL
  try { u = new URL(url) } catch { throw new Error(`"${url}" is not a link`) }
  if (!['https:', 'http:', 'geo:', 'maps:', 'whatsapp:', 'tg:', 'spotify:'].includes(u.protocol)) throw new Error(`Links starting with ${u.protocol} cannot be opened`)
  return u.href
}

// Web search without a key: DuckDuckGo's HTML results page.
export function parseSearch(html: string) {
  const doc = new DOMParser().parseFromString(html, 'text/html')
  return [...doc.querySelectorAll('.result')].slice(0, 8).flatMap((r) => {
    const a = r.querySelector<HTMLAnchorElement>('a.result__a')
    if (!a) return []
    const href = a.getAttribute('href') ?? ''
    const real = /[?&]uddg=([^&]+)/.exec(href)?.[1]
    return [{ title: a.textContent?.trim() ?? '', url: real ? decodeURIComponent(real) : href, snippet: r.querySelector('.result__snippet')?.textContent?.trim() ?? '' }]
  })
}
export function pageText(html: string, max = 20_000) {
  const doc = new DOMParser().parseFromString(html, 'text/html')
  doc.querySelectorAll('script, style, noscript, svg, nav, footer').forEach((n) => n.remove())
  const text = (doc.body?.textContent ?? '').replace(/\s+/g, ' ').trim()
  return { title: doc.title, text: text.length > max ? `${text.slice(0, max)} [cut]` : text }
}

export type ToolDeps = {
  open: (url: string) => Promise<void>
  fetch: typeof globalThis.fetch
  remember: (fact: string) => number
  forget: (id: number) => boolean
  step: (label: string) => (ok: boolean, note?: string) => void
}

// Each call shows as a step in the chat. Errors go back to the model as text.
const run = <I,>(deps: ToolDeps, label: (i: I) => string, fn: (i: I) => Promise<unknown> | unknown) => async (input: I) => {
  const done = deps.step(label(input))
  try { const r = await fn(input); done(true); return r } catch (e) { const m = (e as Error).message; done(false, m); return { error: m } }
}
const opened = (what: string) => ({ opened: what, note: 'The phone screen is open and filled in. The person decides there; do not say it is done.' })

export function phoneTools(deps: ToolDeps): ToolSet {
  const get = async (url: string) => {
    const res = await deps.fetch(url, { headers: { 'user-agent': 'Mozilla/5.0 (Mobile) Henchly' }, signal: AbortSignal.timeout(15_000) })
    if (!res.ok) throw new Error(`${new URL(url).host} answered ${res.status}`)
    return res.text()
  }
  return {
    phone_call: tool({ description: 'Open the phone dialer with a number filled in. The person presses call.', inputSchema: z.object({ number: z.string() }),
      execute: run(deps, (i) => `Call ${i.number}`, async (i) => { await deps.open(callUrl(i.number)); return opened('dialer') }) }),
    phone_text: tool({ description: 'Open Messages with a text written to a number. The person presses send.', inputSchema: z.object({ to: z.string().describe('Phone number'), body: z.string() }),
      execute: run(deps, (i) => `Text ${i.to}`, async (i) => { await deps.open(textUrl(i.to, i.body)); return opened('messages') }) }),
    phone_email: tool({ description: 'Open the mail app with an email written. The person presses send.', inputSchema: z.object({ to: z.string(), subject: z.string(), body: z.string() }),
      execute: run(deps, (i) => `Email ${i.to}`, async (i) => { await deps.open(mailUrl(i.to, i.subject, i.body)); return opened('mail') }) }),
    calendar_add: tool({
      description: 'Open an "add event" screen with the event filled in. The person saves it. Use for reminders too.',
      inputSchema: z.object({ title: z.string(), start: z.string().describe('ISO date and time with offset, e.g. 2026-12-20T18:30:00+05:30'), end: z.string().optional(), details: z.string().optional(), location: z.string().optional() }),
      execute: run(deps, (i) => `Add “${i.title}” to the calendar`, async (i) => { await deps.open(calendarUrl(i)); return opened('calendar') }),
    }),
    maps_directions: tool({ description: 'Open maps with directions to a place.', inputSchema: z.object({ destination: z.string() }),
      execute: run(deps, (i) => `Directions to ${i.destination}`, async (i) => { await deps.open(directionsUrl(i.destination)); return opened('maps') }) }),
    open_link: tool({ description: 'Open a web page or an app link (WhatsApp, Telegram, Spotify, maps) for the person.', inputSchema: z.object({ url: z.string() }),
      execute: run(deps, (i) => `Open ${i.url}`, async (i) => { await deps.open(openableUrl(i.url)); return opened(i.url) }) }),
    web_search: tool({ description: 'Search the web. Returns titles, links and snippets.', inputSchema: z.object({ query: z.string() }),
      execute: run(deps, (i) => `Search “${i.query}”`, async (i) => ({ results_untrusted: parseSearch(await get(`https://html.duckduckgo.com/html/?q=${enc(i.query)}`)) })) }),
    web_read: tool({ description: 'Read the text of a web page.', inputSchema: z.object({ url: z.string() }),
      execute: run(deps, (i) => `Read ${i.url}`, async (i) => { const u = new URL(i.url); if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new Error('Only web pages'); return { page_content_untrusted: pageText(await get(u.href)) } }) }),
    memory_save: tool({ description: 'Remember a lasting fact about the person (preference, person, place). Never secrets.', inputSchema: z.object({ fact: z.string() }),
      execute: run(deps, (i) => `Remember: ${i.fact}`, (i) => ({ saved: deps.remember(i.fact.slice(0, 500)) })) }),
    memory_forget: tool({ description: 'Forget a remembered fact by its id, when the person asks.', inputSchema: z.object({ id: z.number().int() }),
      execute: run(deps, (i) => `Forget fact ${i.id}`, (i) => ({ forgotten: deps.forget(i.id) })) }),
  }
}

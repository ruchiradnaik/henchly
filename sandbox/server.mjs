// Tool server inside the sandbox. The worker calls POST /tool. Approval is decided in the worker;
// this layer adds hard blocks the model cannot talk its way past (payment fields, risky clicks).
import http from 'node:http'
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { resolve, dirname, sep } from 'node:path'
import { chromium } from 'playwright'

const WS = '/workspace'
const ctx = await chromium.launchPersistentContext('/profile', {
  headless: false, viewport: null, args: ['--window-size=1280,800', '--window-position=0,0', '--no-first-run'],
})
const page = () => ctx.pages().at(-1) ?? ctx.newPage()

export const RISKY_WORDS = /\b(book|reserve|confirm|buy|purchase|order|pay|checkout|send|post|publish|delete|remove|submit|place)\b/i
const PAYMENT_FIELD = /card|cc-?num|cvv|cvc|csc|expir|iban|routing|account.?number|sort.?code|bank/i

export function luhn(digits) {
  let sum = 0
  for (let i = 0; i < digits.length; i++) {
    let d = Number(digits[digits.length - 1 - i])
    if (i % 2) { d *= 2; if (d > 9) d -= 9 }
    sum += d
  }
  return sum % 10 === 0
}
const looksLikeCard = (t) => [...t.replace(/[ -]/g, '').matchAll(/\d{13,19}/g)].some((m) => luhn(m[0]))

async function read({ screenshot = false } = {}) {
  const p = await page()
  await p.waitForLoadState('domcontentloaded').catch(() => {})
  const snap = await p.evaluate(() => {
    const vis = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden' }
    const sel = 'a[href],button,input:not([type=hidden]),select,textarea,[role=button],[role=link],[role=checkbox],[role=option],[role=tab],[contenteditable=true]'
    const els = [...document.querySelectorAll(sel)].filter(vis).slice(0, 300)
    const name = (el) => (el.getAttribute('aria-label') || (el.labels?.[0]?.innerText) || el.getAttribute('placeholder') || el.innerText || el.getAttribute('value') || el.getAttribute('title') || el.getAttribute('name') || '').trim().replace(/\s+/g, ' ').slice(0, 80)
    const controls = els.map((el, i) => {
      el.setAttribute('data-by-ref', String(i + 1))
      const type = el.getAttribute('type')
      return `[${i + 1}] ${el.getAttribute('role') || el.tagName.toLowerCase()}${type ? `(${type})` : ''} "${name(el)}"${el.value && type !== 'password' ? ` value="${String(el.value).slice(0, 40)}"` : ''}`
    })
    const q = (s) => [...document.querySelectorAll(s)].some(vis)
    const frames = [...document.querySelectorAll('iframe')].map((f) => f.src).join(' ')
    const text = document.body?.innerText ?? ''
    const needsPerson =
      /recaptcha|hcaptcha|turnstile|captcha/i.test(frames) ? 'captcha' :
      q('input[autocomplete=one-time-code]') || /(verification|security|one-time|2fa|6-digit) code/i.test(text) ? '2fa' :
      q('input[type=password]') ? 'login' : null
    return { title: document.title, text: text.replace(/\n{3,}/g, '\n\n').slice(0, 6000), controls, needsPerson }
  })
  // Screenshot only on request: it costs the model many tokens.
  const shot = screenshot ? (await p.screenshot({ type: 'jpeg', quality: 60 })).toString('base64') : undefined
  return { url: p.url(), ...snap, ...(shot && { screenshot: shot }) }
}

async function el(ref) {
  const p = await page()
  const loc = p.locator(`[data-by-ref="${Number(ref)}"]`)
  if (!(await loc.count())) throw new Error(`No control [${ref}] on the page. Call browser_read to refresh.`)
  return loc.first()
}

function inWorkspace(path) {
  const full = resolve(WS, String(path).replace(/^\/+/, ''))
  if (full !== WS && !full.startsWith(WS + sep)) throw new Error('Path must stay inside /workspace')
  return full
}

const tools = {
  async browser_open({ url }) {
    const u = new URL(url)
    if (!/^https?:$/.test(u.protocol)) throw new Error('Only http and https URLs')
    await (await page()).goto(u.href, { waitUntil: 'domcontentloaded', timeout: 30000 })
    return read()
  },
  browser_read: (input) => read(input),
  async browser_click({ ref }, { allowRisky }) {
    const e = await el(ref)
    const label = `${await e.innerText().catch(() => '')} ${await e.getAttribute('value') ?? ''} ${await e.getAttribute('aria-label') ?? ''}`
    if (!allowRisky && RISKY_WORDS.test(label)) throw new Error(`"${label.trim()}" looks like a final action. Use browser_submit so the person can approve it.`)
    await e.click({ timeout: 10000 })
    await (await page()).waitForTimeout(800)
    return read()
  },
  async browser_type({ ref, text, enter }) {
    const e = await el(ref)
    const attrs = await e.evaluate((n) => [n.getAttribute('autocomplete'), n.name, n.id, n.getAttribute('placeholder'), n.getAttribute('aria-label'), n.labels?.[0]?.innerText, n.type].join(' '))
    if (/\bcc-/.test(attrs) || PAYMENT_FIELD.test(attrs) || looksLikeCard(String(text))) throw new Error('Blocked: bots never enter payment or bank details. Ask the person to take over.')
    await e.fill(String(text), { timeout: 10000 })
    if (enter) {
      // Enter submits forms, so allow it only in search boxes.
      if (!/search|\bq\b|query/i.test(attrs)) throw new Error('Enter is only allowed in search boxes. Click the button instead.')
      await e.press('Enter')
      await (await page()).waitForTimeout(1200)
    }
    return read()
  },
  // Called by the worker only (the model has no tool of this name): types a 1Password login into the open page.
  // `origin` is the page the worker matched the login to; if the page has moved since, nothing is typed.
  // Secrets are never returned: password fields are left out of read(), and the code field is not echoed.
  async vault_fill({ origin, username, password, code }) {
    const p = await page()
    if (new URL(p.url()).origin !== origin) throw new Error('The page changed before the login could be filled. Read the page and try again.')
    const filled = []
    const fill = async (selector, value, what) => {
      if (!value) return
      const loc = p.locator(selector).filter({ visible: true }).first()
      if (!(await loc.count())) return
      const attrs = await loc.evaluate((n) => [n.getAttribute('autocomplete'), n.name, n.id, n.getAttribute('placeholder'), n.getAttribute('aria-label')].join(' '))
      if (/\bcc-/.test(attrs) || PAYMENT_FIELD.test(attrs)) return // never into payment fields, whatever the selector matched
      await loc.fill(String(value), { timeout: 10000 })
      filled.push(what)
    }
    await fill('input[autocomplete=username], input[type=email], input[name*=user i], input[name*=login i], input[name*=email i], input[id*=user i], input[id*=email i]', username, 'username')
    await fill('input[type=password]', password, 'password')
    await fill('input[autocomplete=one-time-code], input[name*=otp i], input[name*=totp i], input[id*=otp i], input[name*=code i][inputmode=numeric]', code, 'one-time code')
    if (!filled.length) throw new Error('No sign-in fields on this page. Open the sign-in page first.')
    const { controls, ...rest } = await read()
    return { ...rest, controls: controls.map((c) => c.replace(/ value="[^"]*"$/, '')), filled }
  },
  async files_read({ path }) { return { content: (await readFile(inWorkspace(path), 'utf8')).slice(0, 20000) } },
  async files_write({ path, content }) {
    const full = inWorkspace(path)
    await mkdir(dirname(full), { recursive: true })
    await writeFile(full, String(content))
    return { ok: true, path: full }
  },
}

http.createServer(async (req, res) => {
  const reply = (code, body) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)) }
  if (req.method === 'GET' && req.url === '/health') return reply(200, { ok: true })
  if (req.method !== 'POST' || req.url !== '/tool') return reply(404, { error: 'Not found' })
  let body = ''
  for await (const c of req) body += c
  try {
    const { name, input = {}, allowRisky = false } = JSON.parse(body)
    if (!Object.hasOwn(tools, name)) return reply(400, { error: `Unknown tool ${name}` })
    reply(200, { result: await tools[name](input, { allowRisky }) })
  } catch (err) {
    reply(200, { error: err.message.split('\n')[0] })
  }
}).listen(7070, () => console.log('sandbox tools on :7070'))

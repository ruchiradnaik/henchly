// 1Password vault: the bot signs in to sites with logins the person saved in 1Password.
// A 1Password service account (OP_SERVICE_ACCOUNT_TOKEN) gives Henchly read access to the vaults the person shares with it,
// ideally one vault made for Henchly. The model never chooses the login and never sees a password or code: the worker
// picks the login whose website matches the open page, and the sandbox types it in.
// Loaded on first use: the SDK reads a .wasm file beside it, which the desktop app's one-file bundle does not carry.
import type { Item } from '@1password/sdk'

const TOKEN = process.env.OP_SERVICE_ACCOUNT_TOKEN?.trim()
export const vaultOn = (bot: { connectors: string[] }) => !!TOKEN && bot.connectors.includes('vault')

const bare = (h: string) => h.toLowerCase().replace(/^www\./, '')
// A saved login for example.com works on example.com and its subdomains (accounts.example.com), never the other way round,
// and never on a look-alike (example.com.evil.io). Plain http pages never get a login.
export function loginFits(pageUrl: string, savedUrl: string) {
  let page: URL, saved: URL
  try { page = new URL(pageUrl); saved = new URL(/^\w+:\/\//.test(savedUrl) ? savedUrl : `https://${savedUrl}`) } catch { return false }
  if (page.protocol !== 'https:') return false
  const p = bare(page.hostname), s = bare(saved.hostname)
  return !!s && (p === s || p.endsWith(`.${s}`))
}

// The fields to type, read from a 1Password Login item.
export function loginFields(item: Pick<Item, 'fields'>) {
  const f = item.fields
  const username = f.find((x) => x.id === 'username')?.value || f.find((x) => x.fieldType === 'Email')?.value || ''
  const password = f.find((x) => x.id === 'password')?.value || f.find((x) => x.fieldType === 'Concealed')?.value || ''
  const otp = f.find((x) => x.fieldType === 'Totp')?.details
  const code = otp && otp.type === 'Otp' ? otp.content.code ?? '' : ''
  return { username, password, code }
}

// Finds the saved login for the page. Throws a plain message when there is none, so the bot asks the person instead.
export async function findLogin(pageUrl: string) {
  if (!TOKEN) throw new Error('1Password is not set up (OP_SERVICE_ACCOUNT_TOKEN).')
  const { createClient } = await import('@1password/sdk').catch(() => { throw new Error('1Password is not available in this install (the desktop app does not include it yet).') })
  const client = await createClient({ auth: TOKEN, integrationName: 'Henchly', integrationVersion: '1' })
  for (const v of await client.vaults.list()) {
    const hit = (await client.items.list(v.id)).find((i) => i.websites.some((w) => loginFits(pageUrl, w.url))) // shortcut: first match wins; let the person pick when one site has several logins
    if (hit) return { title: hit.title, ...loginFields(await client.items.get(v.id, hit.id)) }
  }
  throw new Error(`No 1Password login for ${new URL(pageUrl).hostname}. Ask the person to sign in with request_takeover.`)
}

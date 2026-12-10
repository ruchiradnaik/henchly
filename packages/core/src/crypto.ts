import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'

// AES-256-GCM. Stored form: v1.<iv>.<tag>.<ciphertext>, base64url parts.
function masterKey(raw = process.env.HENCHLY_MASTER_KEY): Buffer {
  if (!raw) throw new Error('HENCHLY_MASTER_KEY is not set')
  const key = Buffer.from(raw, 'base64')
  if (key.length !== 32) throw new Error('HENCHLY_MASTER_KEY must be 32 bytes, base64')
  return key
}

export function encryptSecret(plain: string, raw?: string): string {
  const iv = randomBytes(12)
  const c = createCipheriv('aes-256-gcm', masterKey(raw), iv)
  const body = Buffer.concat([c.update(plain, 'utf8'), c.final()])
  return ['v1', iv, c.getAuthTag(), body].map((p) => (typeof p === 'string' ? p : p.toString('base64url'))).join('.')
}

export function decryptSecret(stored: string, raw?: string): string {
  const [v, iv, tag, body] = stored.split('.')
  if (v !== 'v1' || !iv || !tag || body === undefined) throw new Error('Unreadable secret')
  const d = createDecipheriv('aes-256-gcm', masterKey(raw), Buffer.from(iv, 'base64url'))
  d.setAuthTag(Buffer.from(tag, 'base64url'))
  return Buffer.concat([d.update(Buffer.from(body, 'base64url')), d.final()]).toString('utf8')
}

// Strip a secret (and common key shapes) from text before it is logged or stored.
export function redact(text: string, secret?: string | null): string {
  let out = secret ? text.split(secret).join('[key]') : text
  return out.replace(/\b(sk|xai|gsk|AIza)[-_A-Za-z0-9]{12,}/g, '[key]')
}

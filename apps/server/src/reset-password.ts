// Sets a new password for an account and signs it out everywhere. For self-hosters who are locked out
// (there is no email reset in Phase 1). Usage: pnpm reset-password <email>
// The new password is generated and printed once; it is never passed on the command line, so it stays out of shell history.
import { randomBytes } from 'node:crypto'
import { and, eq } from 'drizzle-orm'
import { hashPassword } from 'better-auth/crypto'
import { db, pool, users, account, session } from '@henchly/core'

const email = process.argv[2]?.trim().toLowerCase()
if (!email) {
  console.error('Usage: pnpm reset-password <email>')
  process.exit(1)
}

try {
  const user = await db.query.users.findFirst({ where: eq(users.email, email) })
  if (!user) throw new Error(`No account with email ${email}`)
  const password = randomBytes(12).toString('base64url') // 16 chars, above the 10-char minimum
  const hash = await hashPassword(password)
  const updated = await db.update(account).set({ password: hash, updatedAt: new Date() })
    .where(and(eq(account.userId, user.id), eq(account.providerId, 'credential'))).returning({ id: account.id })
  // Accounts made with Google, Apple or Microsoft have no password yet: add one so email sign-in works too.
  if (!updated.length) await db.insert(account).values({ id: randomBytes(16).toString('hex'), accountId: user.id, providerId: 'credential', userId: user.id, password: hash })
  const signedOut = await db.delete(session).where(eq(session.userId, user.id)).returning({ id: session.id })
  console.log(`New password for ${email}: ${password}`)
  console.log(`Signed out ${signedOut.length} session(s). Sign in at the app and keep this password somewhere safe.`)
} catch (err) {
  console.error((err as Error).message)
  process.exitCode = 1
} finally {
  await pool.end()
}

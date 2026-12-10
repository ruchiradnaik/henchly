import { betterAuth } from 'better-auth'
import { drizzleAdapter } from 'better-auth/adapters/drizzle'
import { and, count, eq, ne } from 'drizzle-orm'
import { db, users, session, account, verification, bots } from '@henchly/core'

const env = process.env
// Bots made before login existed belong to this placeholder; the first real account claims them.
const LEGACY_OWNER = 'owner'
const baseURL = env.BETTER_AUTH_URL ?? 'http://localhost:5173'
const allowed = (env.HENCHLY_ALLOWED_EMAILS ?? '').split(',').map((e) => e.trim().toLowerCase()).filter(Boolean)

// A provider is on only when its client id and secret are set.
const socialProviders = {
  ...(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET && {
    google: { clientId: env.GOOGLE_CLIENT_ID, clientSecret: env.GOOGLE_CLIENT_SECRET },
  }),
  ...(env.APPLE_CLIENT_ID && env.APPLE_CLIENT_SECRET && {
    // APPLE_CLIENT_SECRET is the signed JWT Apple requires (it expires after at most 6 months).
    apple: { clientId: env.APPLE_CLIENT_ID, clientSecret: env.APPLE_CLIENT_SECRET, ...(env.APPLE_BUNDLE_ID && { appBundleIdentifier: env.APPLE_BUNDLE_ID }) },
  }),
  ...(env.MICROSOFT_CLIENT_ID && env.MICROSOFT_CLIENT_SECRET && {
    microsoft: { clientId: env.MICROSOFT_CLIENT_ID, clientSecret: env.MICROSOFT_CLIENT_SECRET, tenantId: env.MICROSOFT_TENANT_ID || 'common' },
  }),
}
export const enabledProviders = Object.keys(socialProviders)

export const auth = betterAuth({
  baseURL,
  basePath: '/api/auth',
  secret: env.BETTER_AUTH_SECRET,
  trustedOrigins: [baseURL, 'https://appleid.apple.com'],
  database: drizzleAdapter(db, { provider: 'pg', schema: { users, session, account, verification } }),
  emailAndPassword: { enabled: true, minPasswordLength: 10 },
  socialProviders,
  user: {
    modelName: 'users',
    // One self-hoster in Phase 1: the first account becomes the owner, later sign-ups are refused
    // unless HENCHLY_ALLOWED_EMAILS lists them.
    async validateUserInfo({ user, source }) {
      if (source.action !== 'create-user') return
      const email = String(user.email ?? '').toLowerCase()
      if (allowed.length) return allowed.includes(email) ? undefined : { error: 'not_allowed', errorDescription: 'This email is not allowed to sign in here.' }
      const [row] = await db.select({ n: count() }).from(users).where(ne(users.id, LEGACY_OWNER))
      if (row!.n > 0) return { error: 'signups_closed', errorDescription: 'This Henchly already has an owner. Ask them to add your email to HENCHLY_ALLOWED_EMAILS.' }
    },
  },
  databaseHooks: {
    user: {
      create: {
        async after(u) {
          const legacy = await db.update(bots).set({ userId: u.id }).where(eq(bots.userId, LEGACY_OWNER)).returning({ id: bots.id })
          if (legacy.length) await db.delete(users).where(and(eq(users.id, LEGACY_OWNER)))
        },
      },
    },
  },
})

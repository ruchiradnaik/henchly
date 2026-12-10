// One Node process for the desktop app: the API (which runs migrations first), then the worker.
// The Tauri shell starts it with HENCHLY_DATA_DIR (the app's data folder) and HENCHLY_RESOURCES (bundled files).
import { randomBytes } from 'node:crypto'
import { cpSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const data = process.env.HENCHLY_DATA_DIR!
const res = process.env.HENCHLY_RESOURCES!

// Secrets made on first run, kept in the app's data folder, readable only by this user.
// shortcut: a 0600 file, not the OS keychain; move to the keychain before handling shared machines.
const secretsFile = join(data, 'secrets.json')
if (!existsSync(secretsFile))
  writeFileSync(secretsFile, JSON.stringify({ masterKey: randomBytes(32).toString('base64'), authSecret: randomBytes(32).toString('base64') }), { mode: 0o600 })
const secrets = JSON.parse(readFileSync(secretsFile, 'utf8')) as { masterKey: string; authSecret: string }

// Optional settings the person adds by hand (Telegram, Google), same names as .env.example.
const settings = join(data, 'henchly.env')
if (existsSync(settings)) process.loadEnvFile(settings)

// Skills live in the data folder so custom skills can be saved; the bundled ones are copied in once.
const skills = join(data, 'skills')
cpSync(join(res, 'skills'), skills, { recursive: true, force: false })

// Ports match compose.yml and src-tauri/src/main.rs.
Object.assign(process.env, {
  DATABASE_URL: 'postgres://botyard:botyard@127.0.0.1:47873/botyard',
  SANDBOX_URL: 'http://127.0.0.1:47871',
  API_PORT: '47870',
  API_HOST: '127.0.0.1',
  HENCHLY_DESKTOP: '1',
  BETTER_AUTH_URL: 'http://localhost:47870',
  HENCHLY_MASTER_KEY: secrets.masterKey,
  BETTER_AUTH_SECRET: secrets.authSecret,
  HENCHLY_SKILLS_DIR: skills,
  HENCHLY_MIGRATIONS_DIR: join(res, 'drizzle'),
  HENCHLY_WEB_DIST: join(res, 'web'),
})

await import('../server/src/index.ts')
await import('../worker/src/index.ts')

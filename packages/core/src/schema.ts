import { pgTable, text, integer, jsonb, timestamp, serial, index, boolean, primaryKey } from 'drizzle-orm/pg-core'

const created = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow()

const updated = () => timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()

// Better Auth tables (user model is mapped onto `users`). Field names follow Better Auth's schema.
export const users = pgTable('users', {
  id: text('id').primaryKey(),
  name: text('name').notNull().default(''),
  email: text('email').notNull().unique(),
  emailVerified: boolean('email_verified').notNull().default(false),
  image: text('image'),
  createdAt: created(),
  updatedAt: updated(),
})

export const session = pgTable('session', {
  id: text('id').primaryKey(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  token: text('token').notNull().unique(),
  ipAddress: text('ip_address'),
  userAgent: text('user_agent'),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  createdAt: created(),
  updatedAt: updated(),
})

export const account = pgTable('account', {
  id: text('id').primaryKey(),
  accountId: text('account_id').notNull(),
  providerId: text('provider_id').notNull(),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  accessToken: text('access_token'),
  refreshToken: text('refresh_token'),
  idToken: text('id_token'),
  accessTokenExpiresAt: timestamp('access_token_expires_at', { withTimezone: true }),
  refreshTokenExpiresAt: timestamp('refresh_token_expires_at', { withTimezone: true }),
  scope: text('scope'),
  password: text('password'),
  createdAt: created(),
  updatedAt: updated(),
})

export const verification = pgTable('verification', {
  id: text('id').primaryKey(),
  identifier: text('identifier').notNull(),
  value: text('value').notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  createdAt: created(),
  updatedAt: updated(),
})

// claude-code and codex run the person's own CLI login on this machine (desktop app only).
export type Provider = 'anthropic' | 'openai' | 'google' | 'xai' | 'openrouter' | 'ollama' | 'claude-code' | 'codex'

export const bots = pgTable('bots', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull().references(() => users.id),
  name: text('name').notNull(),
  job: text('job').notNull().default(''),
  provider: text('provider').$type<Provider>().notNull(),
  model: text('model').notNull(),
  baseUrl: text('base_url'),
  keyEnc: text('key_enc'), // AES-256-GCM, see crypto.ts. Never select into API responses.
  skills: jsonb('skills').$type<string[]>().notNull().default([]),
  connectors: jsonb('connectors').$type<string[]>().notNull().default([]), // e.g. gmail, calendar; see worker/mcp.ts
  folders: jsonb('folders').$type<string[]>().notNull().default([]), // absolute paths the host_* tools may touch; desktop app only, see worker/host.ts
  // The current chat: thread and model history start here. "New chat" moves it and clears chatGrants.
  chatStartedAt: timestamp('chat_started_at', { withTimezone: true }).notNull().defaultNow(),
  chatGrants: jsonb('chat_grants').$type<string[]>().notNull().default([]), // connectors the person approved for this whole chat
  currentChatId: text('current_chat_id'), // the chat new messages go to; see chats
  isMain: boolean('is_main').notNull().default(false), // the main bot: Telegram's default, and the only one with ask_bot
  createdAt: created(),
})

// A person's link to an outside account: Google (Gmail and Calendar), Claude (the `claude setup-token` token for Claude Code bots),
// or a speech key for voice notes (scopes holds its provider: openai, google or xai).
// The secret in refresh_enc is AES-256-GCM, like bot keys.
export const connections = pgTable('connections', {
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  provider: text('provider').$type<'google' | 'claude' | 'speech'>().notNull(),
  refreshEnc: text('refresh_enc').notNull(),
  scopes: text('scopes').notNull().default(''),
  createdAt: created(),
}, (t) => [primaryKey({ columns: [t.userId, t.provider] })])

// One conversation with a bot. New chat starts one; history lists them; opening one makes it current again.
export const chats = pgTable('chats', {
  id: text('id').primaryKey(),
  botId: text('bot_id').notNull().references(() => bots.id, { onDelete: 'cascade' }),
  title: text('title').notNull().default(''), // first message, shortened
  createdAt: created(),
  updatedAt: updated(),
}, (t) => [index('chats_bot_idx').on(t.botId, t.updatedAt)])

// Thread items in the shape the web app renders (user, bot, step, approval, takeover).
export const items = pgTable('items', {
  id: text('id').primaryKey(),
  botId: text('bot_id').notNull().references(() => bots.id, { onDelete: 'cascade' }),
  runId: text('run_id'),
  chatId: text('chat_id'),
  kind: text('kind').$type<'user' | 'bot' | 'step' | 'approval' | 'takeover'>().notNull(), // a hand-off is a 'step' with tool 'ask'
  data: jsonb('data').$type<Record<string, unknown>>().notNull(),
  createdAt: created(),
}, (t) => [index('items_bot_idx').on(t.botId, t.createdAt)])

export type RunStatus = 'queued' | 'running' | 'waiting' | 'done' | 'error'

export const runs = pgTable('runs', {
  id: text('id').primaryKey(),
  botId: text('bot_id').notNull().references(() => bots.id, { onDelete: 'cascade' }),
  chatId: text('chat_id'),
  status: text('status').$type<RunStatus>().notNull().default('queued'),
  messages: jsonb('messages').$type<unknown[]>().notNull().default([]), // model history
  pending: jsonb('pending').$type<unknown>(), // paused tool calls, see worker/loop.ts
  steps: integer('steps').notNull().default(0),
  error: text('error'),
  routineId: text('routine_id'), // set when a routine started this run
  parentRunId: text('parent_run_id'), // set when another bot handed this run over with ask_bot
  audio: text('audio'), // voice note (base64 data URL) waiting to be transcribed by the worker; cleared once it is text
  origin: jsonb('origin').$type<RunOrigin>(), // set when the email channel started this run, so the worker answers by email
  createdAt: created(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
})

export type RunOrigin = { channel: 'email'; threadId: string; to: string; subject: string }

// Small per-channel state that must survive a restart: Teams conversation references, email channel seen ids.
export const channelState = pgTable('channel_state', {
  key: text('key').primaryKey(), // e.g. teams:<aad object id>, email:<user id>
  data: jsonb('data').$type<Record<string, any>>().notNull().default({}),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
})

export type Trigger = 'schedule' | 'email' | 'meeting'

// Work a bot does on its own: on a schedule, on a new matching email, or before a meeting. See worker/routines.ts.
export const routines = pgTable('routines', {
  id: text('id').primaryKey(),
  botId: text('bot_id').notNull().references(() => bots.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  instruction: text('instruction').notNull(),
  trigger: text('trigger').$type<Trigger>().notNull().default('schedule'),
  cron: text('cron').notNull().default(''), // schedule only, 5 fields
  timeZone: text('time_zone').notNull().default('UTC'),
  query: text('query').notNull().default(''), // email only: a Gmail search
  minutesBefore: integer('minutes_before').notNull().default(15), // meeting only
  enabled: boolean('enabled').notNull().default(true),
  chatId: text('chat_id'), // the routine's own chat, made on first run
  seen: jsonb('seen').$type<string[]>().notNull().default([]), // email thread or event ids already handled, newest last
  lastRunAt: timestamp('last_run_at', { withTimezone: true }),
  lastStatus: text('last_status').notNull().default(''),
  createdAt: created(),
}, (t) => [index('routines_bot_idx').on(t.botId)])

export const memory = pgTable('memory', {
  id: serial('id').primaryKey(),
  botId: text('bot_id').notNull().references(() => bots.id, { onDelete: 'cascade' }),
  fact: text('fact').notNull(),
  createdAt: created(),
})

// Widgets: small cards a bot keeps up to date (a price, today's errands). One per bot and title; the app shows them on the Board.
export const widgets = pgTable('widgets', {
  botId: text('bot_id').notNull().references(() => bots.id, { onDelete: 'cascade' }),
  title: text('title').notNull(),
  value: text('value').notNull().default(''), // the headline, e.g. "€42.90"
  lines: jsonb('lines').$type<string[]>().notNull().default([]),
  updatedAt: updated(),
}, (t) => [primaryKey({ columns: [t.botId, t.title] })])

export const usage = pgTable('usage', {
  id: serial('id').primaryKey(),
  botId: text('bot_id').notNull().references(() => bots.id, { onDelete: 'cascade' }),
  runId: text('run_id').notNull(),
  provider: text('provider').notNull(),
  model: text('model').notNull(),
  inputTokens: integer('input_tokens').notNull().default(0),
  outputTokens: integer('output_tokens').notNull().default(0),
  createdAt: created(),
})

// Append-only. Approvals, decisions, risky executions, takeovers.
export const audit = pgTable('audit', {
  id: serial('id').primaryKey(),
  botId: text('bot_id').notNull(),
  runId: text('run_id'),
  action: text('action').notNull(),
  detail: jsonb('detail').$type<Record<string, unknown>>().notNull().default({}),
  createdAt: created(),
})

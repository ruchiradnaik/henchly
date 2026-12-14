# Phase 4: reach your bots from anywhere, and let them sign in

Goal: talk to your bots where you already are (Slack, Teams, email, voice) and let a bot sign in to sites without handing it the screen.

Who needs it: the owner who uses Henchly daily and keeps getting stopped by login pages, or who lives in Slack, Teams or email rather than Telegram.

Phase 4 is done when the demos in "Done when" work end to end.

## Status (2026-12-11)

All Phase 4 code is built. What is left: the database tests and every demo, which need a running stack plus a real Slack app, Azure bot, Google account and 1Password service account.

### Built

| Part | How | Where |
|---|---|---|
| Shared channel core | Telegram's commands (`/bots`, `/use`, `/newbot`, `/help`), cards and Approve/Deny/Hand back buttons moved to one module. Every channel uses it, and bot replies and cards go to every linked address of the owner. | `apps/server/src/channels.ts` |
| Slack | Socket Mode (outgoing WebSocket, no public address). Direct messages only. Block Kit buttons; a pressed card is replaced by its outcome. `SLACK_USERS=<member id>:<email>` links people. | `apps/server/src/slack.ts` |
| Teams | `POST /api/teams/messages`. Every call is checked first: Bot Framework token signature, issuer, audience = app id, and `serviceUrl` claim = the activity's. Personal chats only. Adaptive Card buttons. Conversation references are saved in `channel_state`, so replies still arrive after a restart. `TEAMS_USERS=<Entra object id>:<email>`. | `apps/server/src/teams.ts` |
| Email | Email yourself with subject `Henchly: <errand>` (or `Henchly <bot>: ...`). Every minute the worker checks the person's Gmail (existing Google connection). Only mail with Gmail's SENT label, sent to the sender's own address, counts, so nobody else can start a run. The answer, or "needs your OK", is emailed into the same thread. Replying continues. Mail that was already there when it was switched on is ignored. `HENCHLY_EMAIL_CHANNEL=on`. | `apps/worker/src/email.ts` |
| Voice notes | Telegram voice messages and a mic button in the app. The audio is stored on the run, and the worker transcribes it with the bot's own provider and key (OpenAI `gpt-4o-mini-transcribe`, Google `gemini-3.5-transcribe`, xAI), then drops it. Other providers get a plain "type it instead". Max about 2 minutes. | `apps/worker/src/loop.ts`, `apps/worker/src/model.ts`, `apps/web/src/App.tsx`, `apps/server/src/telegram.ts` |
| 1Password | `vault_login` tool, switched on per bot. The worker picks the login itself: the item whose website matches the open https page (same site or a subdomain, never a look-alike). The sandbox types username, password and current one-time code into the page. Nothing secret returns to the model. With 1Password on, login and 2FA pages no longer auto-pause; the bot tries `vault_login` and calls `request_takeover` if there is no login. CAPTCHAs still pause. Each use is audited (`vault-login`: site and item title). `OP_SERVICE_ACCOUNT_TOKEN`, worker only. | `apps/worker/src/vault.ts`, `sandbox/server.mjs` (`vault_fill`) |

Migration `0006_phase4`: `runs.audio`, `runs.origin`, table `channel_state`.

### Tests

| Test | Needs | Result on 2026-12-11 |
|---|---|---|
| `apps/server/src/channels.test.ts`: cards, Telegram and Slack buttons, link parsing per channel, `/newbot`; Teams token check accepts only our app's token for the same `serviceUrl` (wrong issuer, audience or serviceUrl, and no token, are refused); Adaptive Card actions | nothing | 7 passed |
| `apps/worker/src/phase4.test.ts`: email subject parsing, reply text without quotes, only self-sent mail counts (spoofed, to-a-friend and our own replies skipped); 1Password site matching (subdomains yes, look-alikes, parent domains and http no), field reading incl. TOTP; `vault_login` offered only with the vault, model input dropped, `vault_fill` not a model tool | nothing | 6 passed |
| `apps/worker/src/tools.test.ts`, `routines.test.ts` (existing) | nothing | 17 passed |
| `packages/core` tests | nothing | 10 passed |
| `pnpm -r typecheck`, `vite build`, desktop sidecar esbuild bundle, `node --check sandbox/server.mjs`, `plutil -lint Info.plist` | nothing | passed |
| `apps/worker/src/loop.test.ts`, new cases: a voice note is transcribed before the model runs, the item shows the words, the audio is cleared; email channel ignores existing mail, starts one run for new self-sent mail, never repeats, ignores a spoofed message, emails the answer into the thread | Postgres | **not run**: Postgres still does not answer (connection times out) |
| Phase 3 database tests | Postgres | **not run**, same reason |
| Desktop build (`cargo`) | Rust | **not run** |

Run at home:

```bash
docker compose up -d postgres
pnpm test
pnpm --filter @henchly/desktop build
```

### Not yet verified

- Slack, Teams, Gmail and 1Password against the real services. In particular: Slack's Socket Mode envelope fields, Teams' activity fields for card submits (`value`), the JSON shape of Gmail MCP `get_thread` (`messages[].labelIds`, `sender`, `toRecipients`, `plaintextBody`), and whether `send_message` asks for a confirm form that `confirmForm` accepts.
- The sandbox's username/password/code field selectors on real sign-in pages, especially two-step pages (email first, password on the next page: call `vault_login` again on each).
- Voice: browser recording formats (Chrome webm/opus, Safari mp4) with each provider; the mic in the Tauri window on macOS (`Info.plist` text added) and Windows.

### Differences from the roadmap

- Voice means voice notes (Telegram and the app), not phone calls. Phone calls need a telephony provider (Twilio) and a public endpoint: later, if voice notes get used.
- Slack and Teams take text only; voice notes there are later (Slack needs `files:read`, Teams attachment download).
- Email answers once per stop (done, waiting for you, failed), not every message. Approvals are decided in the app or a chat channel, not by replying to the email.
- 1Password is not in the desktop app yet: its SDK loads a `.wasm` file the one-file bundle does not carry. `vault_login` says so. The switch is hidden in the desktop app.
- Each email starts a fresh run, without the chat's earlier messages.

## Done when

1. Slack: DM the bot "what's on my calendar tomorrow", get the answer, approve a calendar change with the Slack button.
2. Teams: same in a Teams personal chat, through a tunnel.
3. Email: email yourself "Henchly: find three dentists near the office" and get the answer as a reply in the thread.
4. Voice: send a Telegram voice note and get the errand done.
5. 1Password: a bot signs in to a site with a saved login (and its one-time code) without a takeover.

## Kill criterion

If after two weeks a channel is not used for at least one errand a week, remove it. If `vault_login` fails on most sites people try, drop it and keep takeover.

## Setup

See `.env.example`: `SLACK_*`, `TEAMS_*`, `HENCHLY_EMAIL_CHANNEL`, `OP_SERVICE_ACCOUNT_TOKEN`. Each part stays off until its settings are set.

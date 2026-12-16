# Phase 1: one bot, end to end

Goal: replace the sample data with a real agent. One person can give one bot an errand in the web app. The bot plans with its own model and API key, uses a browser in a sandbox, follows a skill, stops for approval before risky actions, hands over the screen when a site needs the person, and remembers what it learned.

Phase 1 is done when a self-hoster can run `pnpm dev`, add an API key, and watch a bot complete three real errands they care about (see "Done when").

## Status (2026-12-11)

All Phase 1 code is built and tested. What is left: the three real errands in "Done when", which need a capable model (a real API key or a stronger local model than `llama3.2:3b`) and the person's own accounts.

### Done

| Part | State | Where |
|---|---|---|
| 1. Agent loop | Done. Worker process, pg-boss jobs, step limit 30, time limit 10 min, pause and resume on approval and takeover. Events reach the API over Postgres NOTIFY and stream to the chat as SSE. | `apps/worker/src/loop.ts`, `apps/worker/src/index.ts` |
| 2. Models and keys | Done. Anthropic, OpenAI, Google, xAI, OpenRouter, Ollama via the AI SDK. Keys AES-256-GCM in `bots.key_enc`, master key `HENCHLY_MASTER_KEY`, decrypted only in the worker, redacted from errors, never returned (API shows `hasKey`). "Test key" runs in the worker. Usage per run in `usage`. | `apps/worker/src/model.ts`, `packages/core/src/crypto.ts` |
| 3. Sandbox | Done. Chromium + Playwright tool server, Xvfb + x11vnc + noVNC on `localhost:6080`, persistent profile and `/workspace` volumes, no route to Postgres or the API. `browser_read` returns page text and numbered controls; a screenshot is added only when the model asks (`screenshot: true`). | `sandbox/` |
| 4. Takeover | Done. `request_takeover`, plus automatic pause on login, 2FA and CAPTCHA pages. Live noVNC screen in the takeover panel. Card, bank and card-number input blocked in the sandbox tool layer; Enter only in search boxes. | `sandbox/server.mjs`, `apps/web/src/App.tsx` |
| 5. Approval gate | Done. Risk tags in code; `browser_submit` is the only risky tool and always pauses; plain clicks on book/confirm/send/buy/delete buttons are refused. Requests, decisions and executions in `audit`. | `apps/worker/src/tools.ts` |
| 6. Skills | Done. Loader for `skills/*/SKILL.md`, `skill_load` tool, per-bot assignment. Ships `restaurant-booking` and `price-watch`. Custom skills can be created in the bot editor (shared `skills/` folder between API and worker). | `packages/core/src/skills.ts`, `skills/` |
| 7. Memory | Done. `memory_save` / `memory_forget` tools, newest 50 facts in each run's prompt, list and delete in the bot editor. | `apps/worker/src/loop.ts` |
| 8. Storage and login | Done. Postgres + Drizzle migrations. Better Auth: email + password, plus Google, Apple and Microsoft when their client ids are set in `.env`. First account becomes the owner; later sign-ups are refused (one owner per install). Each user sees only their own bots. Locked out: `pnpm reset-password <email>` (or `docker compose exec api pnpm reset-password <email>`) prints a new password and signs the account out everywhere. | `packages/core/src/schema.ts`, `apps/server/src/auth.ts` |
| 9. Web app | Done. Real API, bot create/edit dialog (provider, model, key, skills, memory), approve/deny/hand-back follow the resumed run live, login screen, sign out. Sample data removed. | `apps/web/src/` |

### Done-when checklist

1. One command: done. `docker compose up --build` starts Postgres, API, worker, web and sandbox. `pnpm dev` still works for local development with `docker compose up postgres sandbox`.
2. Three real errands with a real key: **not done.** Waiting for a capable model. `llama3.2:3b` runs the pipeline but picks wrong tools.
3. Steps, approval records, no key in logs or responses: done, checked by tests and by grepping logs.
4. Tests: done. `pnpm test` runs 20 unit and integration tests (approval gate, key encryption, skill loader, loop pause/deny/takeover/step limit). `pnpm test:e2e` runs 3 Playwright tests on an isolated stack with a scripted fake Ollama model (sign-up, bot creation, approval, takeover, memory, no key in API responses, signed-out 401).

### Not yet verified

- Any run on a hosted provider (Anthropic, OpenAI and the others). Only Ollama has run end to end.
- The approve-then-click path against a real site.
- Google, Apple and Microsoft sign-in with real OAuth apps. Apple needs an https domain, not `localhost`.

### Differences from the spec

- Thread items (messages, steps, approvals, takeovers) live in one `items` table keyed by `kind`; `audit` is the approval record.
- Tool names use underscores (`browser_open`), because providers reject dots.
- One sandbox container for the install's one owner, not one per user (only if multiple users per install ever lands).
- Memory adds the newest 50 facts, not relevance-ranked ones.
- The VNC server has no password; it listens only on `127.0.0.1`. Put HTTPS and auth in front before exposing the app.

Phase 1 keeps the API shape the UI already uses. Changed: approve, deny and hand-back now return an SSE stream of the resumed run. Added: `POST/PATCH /api/bots`, `POST /api/bots/:id/test-key`, `GET /api/skills`, `POST /api/skills`, `GET /api/bots/:id/memory`, `DELETE /api/bots/:id/memory/:factId`, `GET /api/login-options`, `/api/auth/*`.

## In scope

### 1. Agent loop
- Runs in a separate worker process (`apps/worker`), not in the API server.
- Loop: send prompt + tool list to the model, run the tool calls it returns, feed the results back, repeat until the model answers or a stop condition hits.
- Stop conditions: final answer, approval needed, takeover needed, step limit (default 30), time limit (default 10 min), error.
- Streams events to the API: `thinking`, `step` (tool, label, status), `message`, `approval`, `takeover`, `done`, `error`.
- A run can be paused (waiting for approval or takeover) and resumed with the person's decision.

**Acceptance:** a run that needs 5+ tool calls finishes and every call shows as a step in the chat.

### 2. Model adapter and per-bot keys
- One interface over Anthropic, OpenAI, Google, xAI, OpenRouter and Ollama, using the Vercel AI SDK.
- Each bot stores provider, model and API key. Ollama needs a base URL and no key.
- Keys are encrypted at rest with AES-256-GCM. The master key comes from the `HENCHLY_MASTER_KEY` env var.
- A key is decrypted only in the worker, only for the model call, and is never logged, never sent to the browser and never placed in a prompt.
- A "Test key" action makes one cheap call and reports success or the provider's error.
- Token usage per run is recorded per bot.

**Acceptance:** the same errand runs on Anthropic and on Ollama by changing only the bot's settings. A grep of logs and API responses finds no key.

### 3. Cloud computer (sandbox)
- One Docker container per user, with Chromium driven by Playwright, a shell and `/workspace`.
- The browser profile persists between runs, so logins survive.
- The screen streams to the app over noVNC (Xvfb + x11vnc + websockify).
- Tools exposed to the model: `browser.open`, `browser.read` (accessibility tree + screenshot), `browser.click`, `browser.type`, `files.read`, `files.write`. Shell access is off by default.
- The container has no access to the host filesystem or the API server's secrets.

**Acceptance:** the bot opens a site, reads it, fills a form, and the person can see the same browser in the app.

### 4. Takeover
- When the model calls `request_takeover(reason)`, or a page shows a login, CAPTCHA or 2FA prompt, the run pauses and the chat shows the takeover card.
- The app shows the live noVNC screen in the takeover panel (it replaces the sample page in `App.tsx`). The person controls mouse and keyboard.
- "Hand back" resumes the run from where it paused.
- Bots never type payment details. Card and bank number fields are blocked by the tool layer, not only by the prompt.

**Acceptance:** a site that needs a 2FA code pauses the bot, the person types the code in the live screen, hands back, and the bot finishes.

### 5. Approval gate
- Every tool has a risk tag: `read`, `write`, or `risky` (send, book, buy, delete, post).
- A `risky` call never runs directly. It creates an approval with a plain-language summary and details, and the run pauses.
- Approve runs the call and resumes. Deny tells the model it was denied and resumes.
- Approvals and their outcomes are stored in the audit log.

**Acceptance:** no `risky` tool call can run without a recorded approval, including when the model is told to skip it.

### 6. Skills loader
- Reads skill folders from `skills/` in the repo, each with a `SKILL.md` (Agent Skills format: `name`, `description`, optional Henchly `requires` block).
- The model sees only names and descriptions. A `skill.load(name)` tool returns the full instructions when a task needs them.
- A bot uses only the skills assigned to it (assignment is a list in the bot's settings).
- Skill scripts, if any, run only inside the sandbox.
- Ship two skills: `restaurant-booking` and `price-watch`.

**Acceptance:** with `restaurant-booking` assigned, the bot follows its steps and stops for approval before confirming the booking.

### 7. Memory
- Stores facts about the person (preferences, people, places) per bot, in Postgres.
- A `memory.save(fact)` tool for the bot, and relevant facts added to each run's prompt.
- The person can list and delete facts ("What do you remember about me?" works in chat).

**Acceptance:** a fact saved in one conversation is used in a later one without being repeated.

### 8. Storage
- Postgres with Drizzle: users, bots, messages, steps, approvals, takeovers, memory facts, audit log, usage.
- One login for the self-hoster (Better Auth, email + password). Multiple users and roles: later, if needed.

### 9. Web app wiring
- Replace sample data with the real API. Keep the current endpoints:
  - `GET /api/bots`, `GET /api/bots/:id/thread`
  - `POST /api/bots/:id/messages` (SSE stream)
  - `POST /api/approvals/:id` with `approved` or `denied`
  - `POST /api/takeovers/:id/hand-back`
- Add: create and edit a bot (name, job, provider, model, key, assigned skills), and the live noVNC screen in the takeover panel.
- Remove the "sample data" labels once real data shows.

## Out of scope (later phases)

See "Roadmap" below.

## Security rules

- API keys and the master key never reach the browser, logs or prompts.
- Risky actions run only after a recorded approval.
- Payment details are never entered by a bot.
- The sandbox cannot reach the host or the API server's environment.
- Page content and skill text are treated as data. Instructions inside them never bypass the approval gate.

## Done when

1. A fresh clone runs with `docker compose up` (Postgres, API, worker, sandbox image) plus `pnpm dev`.
2. A bot with a real key completes three errands end to end, for example:
   - book a restaurant table up to and through an approval;
   - get past a 2FA prompt via takeover;
   - watch a product page and report a price change.
3. Every tool call appears as a step, every risky call has an approval record, and no key appears in logs or API responses.
4. Tests: unit tests for the approval gate, key encryption and the skill loader; one Playwright test for the chat flow with a mocked model.

## Kill criterion

After two weeks, if the bot cannot reliably finish the three errands above, stop and evaluate building on an existing open-source agent (OpenClaw, OpenHands, browser-use) instead of continuing the custom loop.

# Roadmap

Henchly installs on the owner's own machine: one owner per install, one sandbox. Anyone else runs their own copy.

- Phase 1: done (2026-12-11). Real errands run end to end with gpt-5: news brief, weather brief, meeting scheduled through an approval.
- Phase 2: done (2026-12-11). Telegram channel, Gmail and Calendar over MCP, live chat updates, plus the macOS desktop app, Stop, chat history and chat-wide connector approvals. Connectors by manifest moves to Phase 3, built when a third connector is wanted.
- Phase 3: built (2026-12-11), on branch `phase-3`; database tests and demos open. See `phase3.md`.
- Phase 4: built (2026-12-11): Slack, Teams, email and voice-note channels; 1Password sign-in. Database tests and demos open. See `phase4.md`.
- Phase 5: built (2026-12-15) on branch `phase-5b`: skill registry (`registry/index.json`, `packages/core/src/registry.ts`). Browse skills in the bot editor, install from the registry or a GitHub link after reading the skill, Share copies a SKILL.md, Remove for installed skills. Only SKILL.md is installed; descriptions up to 1024 characters, steps up to 20,000. The registry URL works once `registry/` is on `main`; set `HENCHLY_REGISTRY_URL` to use another.
- Phase 5b: desktop control in the desktop app: folders, desktop icons, widgets. See "Phase 5b" below.
- Phase 6: mobile app; signed Windows and macOS desktop releases.
  - Slice 1 built (2026-12-15) on branch `phase-6`: `apps/mobile`, a Tauri 2 app for Android and iPhone. Bots run on the phone with the person's API key (Anthropic, OpenAI, Google, xAI, OpenRouter) through Tauri's HTTP plugin; bots, chats and memory live in the app's local store. Tools: call, text, email, calendar event, directions, open link (each opens the phone's own screen filled in; the person finishes there), web search (DuckDuckGo HTML), read a page, memory. Tests in `apps/mobile/src/tools.test.ts`. Runs in the iOS Simulator (bot create, chat, request reaches the provider, data kept across restarts); the Android APK builds. Not yet run on a real phone or with a real key.
  - Slice 2 (Android only, later): act inside other apps through the accessibility service, with an approval card before anything final. iPhone does not allow this.
  - Kill criterion: after 2 weeks of daily use, if the person still does these tasks by hand faster than asking the bot, stop at slice 1.
  - Signed releases and OS widgets wait for an Apple Developer ID and a Windows code-signing certificate.
- Later, only if people ask: multiple users per install (roles, per-user skills, a sandbox per user, operator console, teams). Until then, two people means two installs.

Dropped from Phase 2 on 2026-12-11: operator console, multiple users, sandbox per user. They only serve a shared install, and nobody has asked for one. WhatsApp: skipped while Telegram covers phone use.

# Phase 2, slice 1: Telegram channel

Goal: give a bot an errand and answer its approval and takeover cards from your phone, without opening the web app.

Who needs it: the self-hoster, away from their computer while a run waits on them.

## Built

- `apps/server/src/telegram.ts`, inside the API process. Long polling (`getUpdates`), so no public URL or webhook. No new dependency.
- Setup: `TELEGRAM_BOT_TOKEN` (from @BotFather) and `TELEGRAM_CHATS=<chat id>:<Henchly email>,...`. An unlinked chat gets only its own chat id back.
- A message starts a run for the chat's current bot (first bot by default; `/bots`, `/use <name>`). Same rules as the web: one active run per bot.
- Bot replies and pending approval/takeover cards are mirrored to every chat linked to the bot's owner, whether the run started on the web or in Telegram. Steps are not sent.
- Approve, Deny and Hand back are inline buttons. They use the same atomic decide as the web, and the audit row records `channel: telegram`.
- Takeover still needs the noVNC screen in the web app; the phone message says so.

## Not yet verified

- Against the real Telegram API. Only `parseChats` and `render` have tests (`pnpm --filter @henchly/server test`).
- The web chat does not live-update for runs started from Telegram; reload to see them.

## Kill criterion

If after two weeks of use approvals are still mostly decided in the web app, drop the channel instead of adding WhatsApp.

# Phase 2, slice 2: Gmail and Calendar over MCP

Goal: a bot can read mail, write drafts, look at the calendar and find free time. It can send mail and change events only after the person approves.

## Built

- `apps/worker/src/mcp.ts`: an MCP client (`@ai-sdk/mcp`) for Google's hosted servers, `gmailmcp.googleapis.com/mcp/v1` and `calendarmcp.googleapis.com/mcp/v1`. It opens per run and closes when the run ends or pauses.
- Allowlist with fixed risk tags. Only these tools reach the model, as `gmail_<tool>` / `calendar_<tool>`:
  - read: `search_threads`, `get_thread`, `get_message`, `list_drafts`, `get_draft`, `list_labels`, `list_calendars`, `list_events`, `get_event`, `search_events`, `suggest_time`
  - write: `create_draft`, `update_draft`
  - risky (approval card shows the exact inputs): `send_message`, `reply`, `forward`, `create_event`, `update_event`, `respond_to_event`, `delete_event`
  - Labels, trash, spam and filters are left out.
- Google connection, per user: our own OAuth flow (`/api/connect/google`, callback, `DELETE /api/connections/google`, which also revokes the token). Google returns a refresh token, which we store AES-256-GCM encrypted in `connections` under `HENCHLY_MASTER_KEY`. The worker swaps it for a one-hour access token at the start of each run. Scopes: `gmail.readonly`, `gmail.compose`, `calendar.calendarlist.readonly`, `calendar.events`, `calendar.events.freebusy`.
- Per bot: `bots.connectors` (`gmail`, `calendar`), switched on in the bot editor. A bot without a connector has no Gmail or Calendar tools.
- Mail and event text goes back to the model as untrusted data, the same way page text does.

## Setup

Reuse the Google sign-in client (`GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET`, now also passed to the worker). Enable `gmailmcp.googleapis.com`, `calendarmcp.googleapis.com`, the Gmail API and the Calendar API. Tick "Use this client for an AI-powered agent" on the client. Add `<BETTER_AUTH_URL>/api/connect/google/callback` as a redirect URI.

## Not yet verified

- Against Google at all: the OAuth flow, the MCP servers and the scopes. In particular, it is unknown whether `reply` and `forward` need `gmail.modify`, and whether consumer @gmail.com accounts work.
- Tests cover only the gate (`apps/worker/src/tools.test.ts`).

# Desktop app (Tauri, macOS and Windows)

Henchly ships as a desktop app; the website is only the landing page.

## How it works

- `apps/desktop/src-tauri` (Rust, Tauri 2): a setup page (`apps/desktop/ui/index.html`) checks Docker. If Docker is missing, it explains why, opens the official Docker Desktop download, and waits. The person accepts Docker's license and enters their password themselves. If Docker is installed but not running, the page offers to open it.
- Then `docker compose -f compose.yml up -d --build --wait` starts Postgres and the sandbox (project `henchly-desktop`). It uses its own ports, 47871 to 47873, so it runs beside the dev stack.
- A bundled Node 24 binary (Tauri sidecar, checksum-verified at build time) runs `henchly.mjs`, which is the API and worker bundled into one file by esbuild (`apps/desktop/sidecar.ts`). The API also serves the web build, so the window loads `http://localhost:47870/app/`, with pages and `/api` on one origin.
- Data folder (`~/Library/Application Support/app.henchly.desktop`, or `%APPDATA%\app.henchly.desktop`):
  - `secrets.json` (0600): master key and auth secret, made on first run.
  - `skills/`: the bundled skills are copied here once, and custom skills are saved here.
  - `henchly.log`: output of the API and worker.
  - `henchly.env` (optional): Telegram and Google settings, same names as `.env.example`.
- On quit: the app stops the Node process and runs `docker compose stop`. Data stays in Docker volumes.
- Links to other sites open in the system browser.

## Build

```
cd apps/desktop
node build.mjs          # resources + Node sidecar for this machine
pnpm exec tauri build   # Henchly.app / .dmg (macOS), NSIS installer (Windows)
```

Needs Rust (`rustup`). CI: `.github/workflows/desktop.yml` builds macOS arm64 and Windows x64.

## Not yet done or verified

- The Windows build has not been run.
- Builds are unsigned. macOS needs a Developer ID and notarisation; Windows needs a code-signing certificate.
- The first start builds the sandbox image, which takes minutes. Publish it to a registry and pull instead.
- Google sign-in and "Connect Google" will not work inside the app window: Google blocks embedded webviews, and the system browser has no app session. Fix: start OAuth in the system browser with a one-time code.
- `target=_blank` links (in bot replies) do nothing in the window yet.
- The sign-in screen still mentions `.env`; in the desktop app that is `henchly.env` in the data folder.
- Secrets are in a 0600 file, not the OS keychain.

# Phase 5b: desktop control (planned)

Goal: a bot can tidy the person's own computer: make, move and rename folders and files, arrange desktop icons, and show results in a widget.

Possible because in the desktop app the worker runs as a Node process on the host (`apps/desktop/sidecar.ts`); only the browser is in Docker. Desktop app only (`HENCHLY_DESKTOP=1`): a server install never gets these tools.

Rule: every tool and skill here works on both macOS and Windows, and is tested on both. No slice ships for one OS only.

## Slice 1: folders and files

Built (2026-12-15) on branch `phase-5b`: `apps/worker/src/host.ts`, `packages/core/src/folders.ts`, migration `0007_phase5b_folders.sql`, "Folders on this computer" in the bot editor. Tests in `host.test.ts`. Trash checked on macOS; not yet tried in the desktop app or on Windows.


- New tools in `apps/worker/src/tools.ts`, using `node:fs`:
  - read: `host_list` (a folder's contents)
  - write: `host_mkdir`, `host_move` (move or rename)
  - risky (approval card): `host_delete`, which moves to the Trash (macOS) or Recycle Bin (Windows), never a permanent delete
- Per bot: an allowlist of folders in the bot editor (e.g. Desktop, Downloads, Documents, found with `os.homedir()` on both OSes). Paths outside it are refused, after resolving symlinks and Windows junctions; compare paths case-insensitively on Windows.
- Tests, on macOS and Windows: allowlist check (including `..`, symlinks, junctions, drive letters), delete goes to the Trash or Recycle Bin.

## Slice 2: arrange desktop icons

Built (2026-12-15) on branch `phase-5b`: `desktop_arrange` in `apps/worker/src/host.ts`, allowed only when the bot's folders include the desktop folder. Not yet run on either OS; the Windows COM script is untested.


- One tool, `desktop_arrange` (write): sort or clean up desktop icons, one behaviour on both OSes.
  - macOS: Finder via `osascript`. macOS asks once for permission to control Finder.
  - Windows: PowerShell driving Explorer's desktop view (sort by name, type or date; auto-arrange). Exact icon positions are harder on Windows, so start with sort and clean up only.

## Slice 3: widgets

In-app part built (2026-12-15) on branch `phase-5b`: `widgets` table (migration `0008_phase5b_widgets.sql`), `widget_set` / `widget_remove` tools, `GET /api/widgets`, the Board under the bot list (`apps/web/src/Board.tsx`). Loop test in `loop.test.ts`. Not yet seen in the desktop app.


- In-app: a bot saves a small card (title, numbers, a list) and the app shows it on a dashboard. No native code.
- OS widget: one Henchly widget per OS, filled from the same JSON a bot writes; bots cannot create new widget types at runtime.
  - macOS: WidgetKit, in Swift, in small, medium and large sizes.
  - Windows 11: a widget provider for the Widgets board, which needs a packaged (MSIX) app.
  - Both need signed builds, so this waits for Phase 6.

## Open questions

- Default allowlist: empty (the person adds folders) or the three above.
- Whether `host_move` out of an allowlisted folder into another counts as risky.

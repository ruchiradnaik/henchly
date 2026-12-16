# Henchly

Open-source AI teammates for your errands. Each bot runs on your model and your API key (or your Claude Code or Codex account), learns new jobs from skill files, and asks before it books, buys or sends. You host it yourself.

Website: https://ruchiradnaik.github.io/henchly/

## What it does

- **Real errands in a sandbox.** Each bot works in its own cloud browser and files, apart from your machine.
- **Asks before anything final.** Sending, booking, buying and deleting wait for your OK. Logins, CAPTCHAs and 2FA hand the screen to you.
- **Your model, per bot.** Anthropic, OpenAI, Google, xAI, OpenRouter, a local Ollama model, or your own Claude Code or Codex sign-in (desktop app).
- **Works on its own.** Routines run on a schedule. Triggers start a run on a new email or before a meeting.
- **Bots hand off to bots.** A main bot passes each task to the right helper and gives you one answer.
- **Reach it anywhere.** Web, desktop app, Telegram, Slack, Teams, email and voice notes.
- **Apps.** Gmail, Calendar and hundreds more through Composio, added from a bot's settings. 1Password sign-in fills logins without the bot seeing the password.
- **Skills.** Teach a bot a new job with one `SKILL.md` file.

## Status

Phases 1 to 4 are built and run on your machine. Expect rough edges: Slack, Teams and 1Password have not yet been checked end to end against the real services, and desktop builds are unsigned. Phase 5 (a skill registry), Phase 5b (folders, desktop icons and widgets in the desktop app) and the first part of the phone app (Phase 6) are built and not yet tested by hand. See [task.md](task.md) for the roadmap and [phase3.md](phase3.md) and [phase4.md](phase4.md) for what each phase built.

## Run it with Docker

```bash
git clone https://github.com/ruchiradnaik/henchly && cd henchly
cp .env.example .env
openssl rand -base64 32   # run twice: paste into HENCHLY_MASTER_KEY and BETTER_AUTH_SECRET in .env
docker compose up --build -d
```

Open http://localhost:5173/app/, create the owner account, then add a bot with your API key or point it at a local Ollama.

Everything else is optional and switched on by settings in `.env`: Google, Microsoft and Apple sign-in, Gmail and Calendar, Composio apps, Telegram, Slack, Teams, the email channel and 1Password. See the comments in [.env.example](.env.example).

## Desktop app (macOS, Windows)

The desktop app runs the same app in a window, starts Postgres and the sandbox in Docker for you, and is the only way to use Claude Code and Codex as a bot's model. You need Docker.

**[Download the latest release](https://github.com/ruchiradnaik/henchly/releases/latest)**: `.dmg` for macOS (Apple silicon), `-setup.exe` for Windows. The builds are not signed yet. On macOS, right-click Henchly.app and choose Open the first time (or run `xattr -cr /Applications/Henchly.app`). On Windows, choose More info, then Run anyway.

To build it yourself instead, you also need Rust (`rustup`):

```bash
pnpm install
cd apps/desktop
pnpm build        # Henchly.app and .dmg on macOS, an installer on Windows
```

Settings go in `henchly.env` in the app's data folder (`~/Library/Application Support/app.henchly.desktop` on macOS), with the same names as `.env.example`.

## Phone app (Android, iPhone)

`apps/mobile` runs bots on the phone itself, with your own API key: web search, reading pages, memory, and calls, texts, emails, calendar events and directions that open the phone's own screen for you to finish. It does not connect to Henchly on your computer. You need Rust, plus the Android SDK and NDK for Android, or Xcode for iPhone.

```bash
cd apps/mobile
pnpm tauri android build --debug --apk --target aarch64   # then: adb install the APK it prints
pnpm tauri ios build --target aarch64-sim                  # iOS Simulator
```

A real iPhone needs your Apple ID added in Xcode, under Settings → Accounts. A free Apple ID works, but the app then stops opening after 7 days until you install it again.

## Develop

Needs Node.js 22+, pnpm and Docker (for Postgres and the sandbox).

```bash
pnpm install
docker compose up -d postgres sandbox
pnpm dev          # web on :5173, API on :8787, worker
pnpm test         # unit tests
pnpm test:e2e     # end-to-end, in an isolated Docker stack
```

| Folder | What it is |
|---|---|
| `apps/web` | Landing page (`/`) and the chat app (`/app/`), Vite + React |
| `apps/server` | Hono API: auth, bots, threads, approvals, skills, routines, channels |
| `apps/worker` | Agent loop: model calls, tools, approvals, memory, routines, hand-offs |
| `apps/desktop` | Tauri desktop app for macOS and Windows |
| `packages/core` | Shared database schema, key encryption, skill loader, Composio |
| `sandbox` | Chromium + Playwright tool server and noVNC screen |
| `skills` | Skill folders (`SKILL.md`, Agent Skills format) |

## Skills

A skill is a folder with a `SKILL.md`: a name, a description and the steps. Write one by hand in `skills/`, or use **New custom skill** in a bot's settings. Scripts in skills run only in the sandbox.

To install someone else's skill, use **Browse skills** in a bot's settings: pick one from the [registry](registry/README.md) or paste a GitHub link to a skill folder. You read the whole skill before it is installed. **Share** copies a skill's `SKILL.md`.

## Safety

Sending, booking, buying and deleting wait for your OK. Logins, CAPTCHAs and 2FA hand the screen to you. Bots never enter payment details. API keys are encrypted at rest and never shown to the model. A bot that takes a task from another bot keeps its own permissions and approvals.

## Licence

[MIT](LICENSE)

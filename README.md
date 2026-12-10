# Henchly

Open-source AI teammates for your errands. Each bot runs on your model and your API key, learns new jobs from skill files, and asks before it books, buys or sends. You host it yourself.

Website: https://ruchiradnaik.github.io/henchly/

> Early. Phase 1 works on your machine: bots with their own model and key, a sandboxed browser, skills, memory, approvals and screen takeover. Expect rough edges. See [task.md](task.md) for the plan.

## Run it with Docker

```bash
git clone https://github.com/ruchiradnaik/henchly && cd henchly
cp .env.example .env
openssl rand -base64 32   # run twice: paste into HENCHLY_MASTER_KEY and BETTER_AUTH_SECRET in .env
docker compose up --build -d
```

Open http://localhost:5173/app/, create the owner account, then add a bot with your API key (Anthropic, OpenAI, Google, xAI, OpenRouter) or point it at a local Ollama.

Optional: Google, Microsoft and Apple sign-in, Gmail and Calendar, and a Telegram channel. Each is switched on by keys in `.env`; see the comments in [.env.example](.env.example).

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
| `apps/server` | Hono API: auth, bots, threads, approvals, skills |
| `apps/worker` | Agent loop: model calls, tools, approvals, memory |
| `packages/core` | Shared database schema, key encryption, skill loader |
| `sandbox` | Chromium + Playwright tool server and noVNC screen |
| `skills` | Skill folders (`SKILL.md`, Agent Skills format) |

## Skills

A skill is a folder with a `SKILL.md`: a name, a description and the steps. Write one by hand in `skills/`, or use **New custom skill** in a bot's settings. Scripts in skills run only in the sandbox.

## Safety

Sending, booking, buying and deleting wait for your OK. Logins, CAPTCHAs and 2FA hand the screen to you. Bots never enter payment details. API keys are encrypted at rest and never shown to the model.

## Licence

[MIT](LICENSE)

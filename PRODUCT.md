# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

Vite + React frontend, Hono API server on Node.js, TypeScript end to end, Postgres (Drizzle), pg-boss for jobs, Vercel AI SDK for models, Playwright + Chromium in a Docker sandbox per user, noVNC for the live screen. pnpm workspaces monorepo. Chosen by the user over Next.js for native WebSocket support and fewer moving parts.

## Users

Self-hosting individuals and small teams, equally, from launch. An individual is operator and user at once. In a team, an operator sets up connectors, skills and keys, and members chat with shared bots. Users bring their own model API keys.

## Product Purpose

Henchly is an open-source, self-hostable platform of AI teammates ("bots") for daily tasks, not only development: booking, inbox triage, bill filing, research, price watching, morning briefs. Each bot has its own model provider and API key, shares one cloud computer (browser, files) per user, remembers preferences, and runs tasks from chat, phone channels or schedules. Success: a person hands a bot a real errand and gets it done, approving only the risky step.

## Positioning

Open source and self-hosted, with a separate model and API key per bot, skills in the portable Agent Skills (SKILL.md) format that anyone can write and assign, plug-and-play connectors defined by manifests, and one operator console. Skills are the headline: they teach bots new jobs without code changes to the core.

## Operating Context

Two areas in one app, behind roles:
- **Bot app:** chat with bots, watch each bot's live cloud-computer screen, approve risky steps, manage routines.
- **Operator console:** connect channels (WhatsApp, Telegram, Slack, Teams, email) and tools (MCP servers such as Gmail, Calendar), install, review and assign skills, set per-bot provider, model, key and spend cap.

Desktop browser first: chat and the live screen side by side on a laptop. On a phone, people mostly reach bots through WhatsApp or Telegram.

## Capabilities and Constraints

- Approval gate: send, book, buy and delete always wait for the user. Payments are never automated.
- API keys are encrypted at rest, decrypted per call, never shown to the model.
- Skill scripts run only in the sandbox; operator approves a skill's declared permissions before assignment.
- The user can take control of the live screen for logins, CAPTCHAs and 2FA.
- Phase 1 scope: one bot, skills loader, memory, approval gate, web chat with live screen.
- Licence: MIT (user decision, 2026-12-11). Code at github.com/ruchiradnaik/henchly (public).
- Undecided: hosting offer. Trademark and domain checks for "Henchly" not done yet.

## Brand Commitments

Name: Henchly (user decision, 2026-12-11; replaced the working name Botyard). Must not use xAI or Grok names, branding, art, mascots, UI or docs text. Exception (user decision, 2026-12-11): xAI stays listed as a model provider people can pick with their own API key.

## Evidence on Hand

No users, testimonials, benchmarks or press exist. Do not fabricate any. Sample data in UI must read as sample.

## Product Principles

- The person stays in charge: every action that leaves the sandbox is visible and approvable.
- Bring your own everything: keys, models, connectors, skills.
- Plug in, don't patch: extensions arrive as manifests and skill folders, not core changes.
- Daily life first, developers second.
- Simple before complete: ship the smallest version that does the job.

## Accessibility & Inclusion

WCAG 2.2 AA.

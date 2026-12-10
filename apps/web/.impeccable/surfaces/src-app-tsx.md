---
version: 1
slug: "src-app-tsx"
primary_target: "src/App.tsx"
related_targets: []
---

# Bot app: chat screen

Scope: the bot app chat screen (apps/web/app, App.tsx). Mode: Operate. Desktop first, works at phone width. Light and dark themes follow the system setting (user decision).

Audience and job: a self-hoster or team member hands a bot an errand, follows what it did, approves risky steps, and takes over the screen when asked.

Content: real bots from the Phase 1 API (names, models, threads, steps, approval and takeover cards). The cloud-computer panel appears only while a takeover is pending (user decision, 2026-12-11).

Constraints: WCAG 2.2 AA. No xAI or Grok names, art, mascots or copy; the user pinned the Grok Bot app's layout style (screenshot) but Botyard must have its own characters and branding.

## Direction contract

THESIS: a chunky, simple, professional chat for AI teammates, where each bot is a character shaped like its job. It refuses both the plain grey chat template and a copy of Grok Bot's blob mascots.

OWN-WORLD: light ground #f7f6f2 / dark #131315, sidebar #efede8 / #19191c, surfaces #e9e7e1 / #222226, raised white / #2b2b30; ink #18181b / #f2f2f4; one brand orange #f26b2a for needs-you and the logo world. Geist Sans 550-650 for UI and headings, Geist Mono only for model names and code. Pill buttons, 18-26px radii, soft shadows. The cast: Primary antenna bot (blue), Errands shopping bag (orange), Inbox envelope (violet), Watcher magnifying lens (teal), Research book (yellow), each with two rounded eyes.

STORY: the visitor picks a bot from big character tiles, reads its bubbles and quiet step rows, approves or denies on a raised card, takes over the screen when asked, and messages the bot from a pill composer.

FIRST VIEWPORT: sidebar 284px: logo, search and new-bot round buttons, three big pinned character tiles, a list of other bots with avatar and last line. Main: centred header chip with avatar, name and model, state on the right; a centred 760px conversation of bot bubbles (left, surface), user bubbles (right, inverted), step rows and cards; pill composer with + and a round send button. Primary action: Approve on a pending card.

FORM: pinned. seed: none (pinned) — user: "I want this type of UI only it looks professional chunky and simple" (Grok Bot app screenshot) and "make sure you do our branding well, even the bots animation please use the bot animation but change it for our project"; user chose "Rounded tool-shaped bots" and "Light and dark modes". Signature move: the cast's motion, eyes that blink, a bob with eyes looking around while working, and a hop with an orange dot when a bot needs you.

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance

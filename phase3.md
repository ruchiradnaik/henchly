# Phase 3: bots that work without being asked

Goal: Henchly does useful work on its own schedule and hands work between bots. A daily brief arrives on your phone at 8:00. A new email from your landlord gets summarised. One main bot passes a request to the right specialist bot and returns one answer.

Who needs it: the owner who already uses a few bots by hand and wants the repeat jobs to happen without opening the app.

Phase 3 is done when the three demos in "Done when" run for three days in a row without help.

## What exists to build on

- Runs, pause and resume, approvals, takeover, Stop: `apps/worker/src/loop.ts`.
- Job queue: pg-boss. It already runs `run` and `key-test` jobs, and has cron schedules built in (`boss.schedule`).
- Chats per bot: `chats`, with `items.chat_id` and `runs.chat_id`.
- Gmail and Calendar tools over MCP: `apps/worker/src/mcp.ts`.
- Telegram: bot replies and pending cards already reach the phone (`apps/server/src/telegram.ts`).
- Live updates to the desktop app: `GET /api/bots/:id/events`.

## In scope

### 1. Routines on a schedule

- New table `routines`: `id`, `bot_id`, `name`, `instruction`, `cron`, `time_zone`, `enabled`, `chat_id`, `last_run_at`, `last_status`.
- Each enabled routine is one pg-boss schedule (`boss.schedule('routine', cron, { routineId }, { tz, key: routineId })`). Saving or disabling a routine updates or removes its schedule.
- A routine run is an ordinary run, posted in the routine's own chat (titled "Routine: <name>"), so history stays readable and normal chats stay clean.
- Approvals still apply. A routine that reaches a risky step pauses, and the card goes to Telegram and the desktop app like any other card.
- Editor: a "Routines" section in the bot editor. Fields: name, instruction, schedule (daily at a time, weekdays, weekly, or a custom cron), on/off, "Run now", and the last result.
- Limits: the normal 30 steps and 10 minutes per run. At most one active run per routine; a run that is due while the previous one is still running is skipped and noted.

Acceptance: a "weather brief" routine at 08:00 posts to Telegram every day without the app being opened.

### 2. Routines on events (two triggers)

- **New email:** a routine with a Gmail search (for example `from:landlord@example.com`). A poll job every 5 minutes calls `search_threads` directly, without the model, and starts a run for each new thread. Seen thread ids are stored on the routine so nothing runs twice.
- **Upcoming meeting:** "N minutes before an event". A poll job every 5 minutes calls `list_events` for the next hour and starts one run per event.
- Polling uses only read tools. The model starts only when something matched, so an idle trigger costs nothing.
- No webhooks: they need a public address, and Henchly runs on a laptop.

Acceptance: an email that matches the search is summarised in the bot's chat and on Telegram within 10 minutes.

### 3. Main bot and hand-offs

- One bot can be marked as the main bot. Telegram messages go to it by default.
- The main bot gets one new tool, `ask_bot(bot, task)`, listing the other bots by name and job.
- `ask_bot` starts a run on the other bot and pauses the main bot's run. This is a new kind of pending step, `delegation`, using the same pause and resume code as approvals. When the other bot's run finishes, its last reply goes back to the main bot as the tool result, and the main run resumes.
- Hand-offs are one level deep: a bot running a hand-off cannot call `ask_bot` itself. Each bot keeps its own skills, connectors and approvals; a hand-off never borrows another bot's permissions.
- The thread shows a step "Asked <bot>: <task>", linking to that bot's chat.

Acceptance: "Schedule a call with Sam tomorrow and check the price of the Sony WH-1000XM6" sent to the main bot hands one task to the meeting bot and one to the price-watch bot. The meeting approval card appears, and one combined answer comes back.

### 4. Notifications

- Desktop: a system notification (Tauri notification plugin) when a bot needs you, and when a routine finishes while the app is in the background.
- Telegram: unchanged. It already gets replies and cards.

### 5. Fix before routines ship

- "Approve all for this chat" grants are stored per bot (`bots.chat_grants`), and the worker checks them for any run of that bot. Once routines run in their own chats, the check must also require `run.chat_id = bot.current_chat_id`. Otherwise a grant given in one chat would apply to unattended routine runs.

## Later, only if needed

- Connectors by manifest (moved from Phase 2): build it when a third connector is actually wanted.
- Hand-offs more than one level deep, workflows with branches, bot-to-bot conversations.
- Webhook triggers.
- Price change as its own trigger. Until then, a scheduled price-watch routine covers it.

## Security rules

- Routines never get standing approval. A risky step in an unattended run always waits for the person.
- Email and calendar text that triggers a routine is data. Instructions inside it never start new tools or skip approvals.
- Hand-offs never widen permissions: the helping bot uses only its own skills and connectors.
- Every routine run, skip and hand-off is in the audit log.

## Plan (about 2 weeks)

1. Week 1: routines table, pg-boss schedules, routine chats, editor section, "Run now", the grant fix, desktop notifications.
2. Week 2: email and meeting triggers, main bot with `ask_bot` and the `delegation` pause, tests for both.

## Done when

1. A daily 08:00 brief arrives on Telegram three days in a row.
2. A matching email is summarised within 10 minutes, three times, with no duplicates.
3. The main bot hands two tasks to two bots and returns one answer, with the approval card shown.
4. Tests: schedule create, update and remove; trigger dedup; a delegation that pauses and resumes; a routine run that pauses at an approval and never runs a risky tool on its own.

## Kill criterion

If, after two weeks of use, the owner keeps fewer than two routines switched on, drop event triggers and hand-offs and keep only scheduled routines.

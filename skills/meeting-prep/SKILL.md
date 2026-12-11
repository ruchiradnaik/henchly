---
name: meeting-prep
description: "Prepare for the next meeting (or one the person names): who is in it, what it is about, and recent emails with those people. Read only."
requires:
  henchly:
    connectors: [composio:googlecalendar, composio:gmail]
---

# Meeting prep

This skill only reads. Never send, reply, draft, change the event, or accept or decline an invite.

1. Find the meeting:
   - If the person names one, search for it with `composio_googlecalendar_find_event` (`query` with the words they gave, `time_min` now, `single_events: true`).
   - Otherwise take the next meeting that has not started yet, from `composio_googlecalendar_events_list_all_calendars` with `time_min` now and `time_max` 7 days from now (RFC 3339 with the time zone offset), `single_events: true`, `calendar_ids: ["primary"]`. Leave `response_detail` out. Skip all-day events and events with no other attendees.
   - If you find none, say so and stop.
2. Get that one event in full with `composio_googlecalendar_events_get` (`event_id`). From it, take the title, the time, the description or agenda, the video call link, and the attendees other than the person.
3. For each attendee (at most 5), find the last 30 days of email with them using `composio_gmail_fetch_emails`, `query: "from:<email> OR to:<email> newer_than:30d"`, `max_results: 5`, `verbose: false`, `include_payload: false`. Open a single message with `composio_gmail_fetch_message_by_message_id` only when its subject is not enough. Also search for the meeting title in the last 30 days.
4. Reply in this order, short:
   - **Meeting:** title, day and time, how to join.
   - **With:** each attendee's name and email.
   - **About:** the agenda in one or two lines. If there is no agenda, say so.
   - **Recent threads:** up to 5 as `Subject (date): one line on where it stands`, with open questions or promises first.
   - **To bring up:** up to 3 points taken only from the agenda and threads above.
5. Do not guess facts about people or invent agenda items. If there is no email history, say "No recent emails with them".

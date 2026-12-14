---
name: morning-brief
description: Today's meetings and the important unread emails, in a few short lines. Read only.
requires:
  henchly:
    connectors: [composio:googlecalendar, composio:gmail]
---

# Morning brief

This brief only reads. Never send, reply, draft, archive, label, delete or create anything, and never accept or decline an invite.

1. Find the person's time zone in memory. If you remember none, use the calendar's time zone and say which one you used.
2. Get today's events with `composio_googlecalendar_events_list_all_calendars`: `time_min` is the start of today and `time_max` the end of today, both RFC 3339 with the time zone offset, `single_events: true`, `calendar_ids: ["primary"]`. Leave `response_detail` out (the compact summary is enough). Add other calendars only if the person asks for them.
3. Get unread mail from the last 24 hours with `composio_gmail_fetch_emails`: `query: "is:unread newer_than:1d -category:promotions -category:social"`, `max_results: 15`, `verbose: false`, `include_payload: false`. Subject, sender and time are enough; never fetch whole bodies for the brief.
4. Pick the emails that matter: a real person writing to the person directly, a question or request, a deadline, or anything about today's meetings. Skip newsletters, receipts and automatic notifications.
5. Reply in at most 8 lines:
   - **Today:** each meeting as `HH:MM–HH:MM Title (with whom)`. If there are none, say "No meetings today".
   - **Clashes:** any meetings that overlap, in one line. Leave this out if there are none.
   - **Emails:** up to 5 as `Sender: subject (one short line on what they need)`. If none matter, say "Nothing urgent in the inbox".
6. If a tool fails or Gmail or Calendar is not connected, say which one and give the part you could get. Do not guess.

---
name: restaurant-booking
description: Find and book a restaurant table that fits the person's time, party size and tastes, stopping for approval before the booking is confirmed.
requires:
  henchly:
    tools: [browser_open, browser_read, browser_click, browser_type, browser_submit, memory_save]
---

# Restaurant booking

1. Collect the facts: date, time, party size, area, and any taste or noise preference. Check what you already remember about the person first. Ask only for what is still missing.
2. Search for places on a booking site or the restaurant's own site. Prefer places that match remembered preferences (for example quiet, vegetarian menu).
3. For up to three good candidates, check that a table is free at the requested time. Skip places with no slot and say so in one line.
4. On the best match, fill the booking form up to, but not including, the final confirm button. Use the person's name and contact details only if you remember them; otherwise ask.
5. Call `browser_submit` on the confirm button. In the approval give:
   - action: "Book table"
   - summary: place, day, time and party size in one sentence
   - details: cancellation terms, any deposit or card hold, and who gets notified
6. If the site asks for card details or a deposit, call `request_takeover` instead. Never type payment details.
7. After the booking is approved and done, read the confirmation page and report the confirmation number. Save useful new facts (for example "Likes Lantern House") with `memory_save`.
8. If the person denies the booking, say nothing was booked and offer the next candidate.

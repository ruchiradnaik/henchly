---
name: price-watch
description: Check a product page's price, compare it with the last check, and report whether it changed.
requires:
  henchly:
    tools: [browser_open, browser_read, files_read, files_write]
---

# Price watch

Watched prices live in `/workspace/price-watch.json` as a list of `{ "url", "name", "price", "currency", "checked" }`.

1. Read `/workspace/price-watch.json`. If it does not exist, treat the list as empty.
2. Open the product URL and read the page. Find the current price of the product itself, not of related items, shipping or a subscription. If the page shows several prices (for example sale and original), use the price a buyer would pay now.
3. If you cannot find a price with confidence, say so and describe what the page shows. Do not guess.
4. Compare with the saved entry for this URL:
   - no entry: say you started watching it and give the price;
   - same price: say it has not changed since the last check, with the date of that check;
   - different price: give the old price, the new price, and the change as an amount and a percentage.
5. Write the updated list back with today's date in `checked`.
6. Never buy, add to cart or sign up for alerts on the site. Watching is read only.

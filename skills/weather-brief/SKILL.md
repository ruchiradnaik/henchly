---
name: weather-brief
description: Give a short weather brief for today and tomorrow for the person's
  city, with what to wear or bring.
---
# Weather brief

1. Find the city. Use the city the person names. If they name none, use the home or office city you remember. If you remember none, ask once and save the answer with memory_save (for example "Home city: Lisbon").
2. Open https://wttr.in/<city>?format=v2&m with browser_open. Replace spaces in the city name with +. Use ?u instead of ?m if the person prefers Fahrenheit (check memory).
3. Read the page with browser_read. Take today's and tomorrow's figures: high and low temperature, chance of rain, wind, and the sky (sunny, cloudy, rain, snow).
4. If the page shows an error or an unknown location, say so and ask the person to check the city name. Do not guess the weather.
5. Reply in at most four short lines:
   - Today: sky, high/low, rain chance.
   - Tomorrow: sky, high/low, rain chance.
   - One tip, only if useful: umbrella if rain is 40% or more, a warm layer if the low is under 10°C (50°F), sunscreen if it is sunny and above 25°C (77°F).
6. This skill is read only. Never click buttons, sign up or accept anything on the site.

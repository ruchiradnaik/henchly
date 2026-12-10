---
name: Henchly
description: Open-source, self-hosted AI teammates for daily errands, on your own models, keys and server.
colors:
  ground: "light-dark(#f7f6f2, #131315)"
  side: "light-dark(#efede8, #19191c)"
  surface: "light-dark(#e9e7e1, #222226)"
  raised: "light-dark(#ffffff, #2b2b30)"
  line: "light-dark(#dcd9d1, #34343a)"
  ink: "light-dark(#18181b, #f2f2f4)"
  mute: "light-dark(#5d5b63, #a3a3ad)"
  bubble: "light-dark(#18181b, #ececef)"
  on-bubble: "light-dark(#f7f6f2, #131315)"
  brand: "#f26b2a"
  brand-ink: "light-dark(#b8460f, #ff9a63)"
  ok: "light-dark(#18794e, #4cc38a)"
  bad: "light-dark(#c4320a, #ff7b61)"
  cast-primary: "#4f8df7"
  cast-errands: "#ff8a3d"
  cast-inbox: "#8b7cf6"
  cast-watcher: "#22b5a3"
  cast-research: "#f4bf3a"
  cast-eyes: "#19191d"
typography:
  display:
    fontFamily: "'Geist Variable', ui-sans-serif, system-ui, sans-serif"
    fontSize: "clamp(44px, 6.4vw, 84px)"
    fontWeight: 650
    lineHeight: 0.98
    letterSpacing: "-0.045em"
  headline:
    fontFamily: "'Geist Variable', ui-sans-serif, system-ui, sans-serif"
    fontSize: "clamp(32px, 4vw, 52px)"
    fontWeight: 650
    lineHeight: 1.02
    letterSpacing: "-0.035em"
  title:
    fontFamily: "'Geist Variable', ui-sans-serif, system-ui, sans-serif"
    fontSize: "17px"
    fontWeight: 600
    letterSpacing: "-0.01em"
  body:
    fontFamily: "'Geist Variable', ui-sans-serif, system-ui, sans-serif"
    fontSize: "15px"
    fontWeight: 400
    lineHeight: 1.5
  label:
    fontFamily: "'Geist Variable', ui-sans-serif, system-ui, sans-serif"
    fontSize: "13px"
    fontWeight: 550
  mono:
    fontFamily: "'Geist Mono Variable', ui-monospace, Menlo, monospace"
    fontSize: "12px"
    fontWeight: 400
rounded:
  field: "12px"
  row: "14px"
  tile: "18px"
  card: "22px"
  window: "26px"
  pill: "999px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "12px"
  lg: "20px"
  xl: "24px"
components:
  button-primary:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.ground}"
    rounded: "{rounded.pill}"
    padding: "0 18px"
    height: "40px"
  button-ghost:
    backgroundColor: "transparent"
    textColor: "{colors.ink}"
    rounded: "{rounded.pill}"
    padding: "0 18px"
    height: "40px"
  button-ghost-hover:
    backgroundColor: "{colors.surface}"
  icon-button:
    backgroundColor: "{colors.raised}"
    rounded: "{rounded.pill}"
    size: "38px"
  bubble-user:
    backgroundColor: "{colors.bubble}"
    textColor: "{colors.on-bubble}"
    padding: "10px 16px"
  bubble-bot:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    padding: "11px 16px"
  request-card:
    backgroundColor: "{colors.raised}"
    rounded: "{rounded.card}"
    padding: "18px 20px 20px"
  composer:
    backgroundColor: "{colors.raised}"
    rounded: "26px"
    padding: "7px"
  chip:
    backgroundColor: "{colors.raised}"
    rounded: "16px"
    padding: "11px 16px"
  bot-tile:
    backgroundColor: "{colors.raised}"
    rounded: "{rounded.tile}"
    padding: "12px 4px 10px"
---

# Design System: Henchly

## Overview

**Creative North Star: "The Workshop Cast"**

Henchly is a chunky, simple, professional chat where every AI teammate is a character shaped like its job. The frame is quiet: warm off-white or near-black grounds, one ink, generous pill shapes, soft shadows. All the personality lives in the cast, five rounded tool-shaped bots with two pill eyes, and in how they move. Nothing else competes with them.

The world runs in light and dark from one set of tokens (`light-dark()`), following the system setting, with `:root[data-theme]` able to force either. Density is calm: a 284px sidebar of big character tiles and bot rows, a centred 760px conversation, a pill composer at the foot. Orange is reserved for the moment a bot needs a human. The plain grey chat template and borrowed mascots are both rejected; the characters are Henchly's own.

**Key Characteristics:**
- Rounded tool-shaped bots (antenna, shopping bag, envelope, magnifying lens, book), each with its own flat hue and the same dark pill eyes.
- Pill buttons, 18-26px radii on containers, 1px hairlines.
- Geist Sans at 550-650 for UI and headings; Geist Mono only for model names, URLs, logs and code.
- Soft, deep, low-contrast shadows on raised things; flat tonal layers everywhere else.
- Motion is character behaviour: blink, bob and look, hop. Off under reduced motion.

## Colors

A warm neutral ladder in two modes, one ink, a single orange signal, and a five-hue cast.

### Primary
- **Ink** (`ink`): text, the primary button fill, the send button. Its inverse, **Bubble** / **On Bubble**, fills the user's own messages so they read as "yours" without a colour accent.

### Secondary
- **Signal Orange** (`brand`): the needs-you dot on an avatar, the needs-you state dot, the takeover viewport's 2px border, focus rings, text selection, form accent colour, and the logo world. **Burnt Orange Ink** (`brand-ink`) is its text-safe partner for needs-you state labels, the latest log line, and the `$` prompt in command pills.

### Tertiary (the cast)
- **Antenna Blue** (`cast-primary`): the Primary coordinator bot.
- **Henchly mark**: the letter H drawn as a henchman (two rounded posts, a crossbar body, two pill eyes on the crossbar) in Signal Orange `#f26b2a`, eyes in `#19191d`. It blinks like the cast. Used in the app sidebar, landing nav, footer and self-host section, the sign-in page and the favicon (`apps/web/public/mark.svg`).
- **Errand Orange** (`cast-errands`): the shopping-bag bot.
- **Envelope Violet** (`cast-inbox`): the inbox bot.
- **Lens Teal** (`cast-watcher`): the watcher bot.
- **Book Yellow** (`cast-research`): the research bot.
- **Eye Ink** (`cast-eyes`): every bot's eyes, in both modes.

### Neutral
- **Ground** (`ground`): page and thread background.
- **Side** (`side`): sidebar, cloud-computer panel, file blocks.
- **Surface** (`surface`): bot bubbles, header chip, hover fills, settled cards, landing cast and roadmap tiles.
- **Raised** (`raised`): cards, composer, chips, the selected tile or row, dialogs.
- **Line** (`line`): 1px borders and dividers, scrollbar thumb.
- **Mute** (`mute`): secondary text, step rows, meta, hints.
- **Ok / Bad** (`ok`, `bad`): done state and step ticks; errors and failed steps.

### Named Rules
**The One Signal Rule.** Orange means "a bot needs you". It appears on the needs-you dot, the needs-you state, the takeover viewport border, focus rings and the logo world. Never as decoration, section colour or a generic CTA.

**The Cast Owns Colour Rule.** The five cast hues live only on the bots themselves (avatars, tiles, logo). The interface chrome stays neutral so the characters carry the colour.

## Typography

**Display Font:** Geist Variable (with ui-sans-serif, system-ui)
**Body Font:** Geist Variable
**Label/Mono Font:** Geist Mono Variable (with ui-monospace, Menlo)

**Character:** One confident grotesque at heavy-medium weights, tight negative tracking on big type, plain at reading sizes. Mono is a utility voice for machine strings.

### Hierarchy
- **Display** (650, clamp(44px, 6.4vw, 84px), 0.98, -0.045em): landing hero only, balanced wrap.
- **Headline** (650, clamp(32px, 4vw, 52px), 1.02, -0.035em): landing section heads. In the app, the empty-state head is 24px / 650 / -0.02em.
- **Title** (600-650, 15-17px): card titles, dialog heads, bot name in the header chip, logo wordmark (650, 17-18px, -0.02em).
- **Body** (400, 15px app / 17px landing, 1.5-1.55): messages run 15.5px. Landing leads cap at 46-62ch.
- **Label** (550, 12-14px): buttons (14px), tiles (13px), state pills (12px), form labels (13px).
- **Mono** (400, 12-14px): model names, URLs, takeover log, code and command pills.

### Named Rules
**The Mono Is For Machines Rule.** Geist Mono appears only on strings a machine produced or a person types into a terminal: model ids, URLs, logs, file contents, commands.

## Layout

App shell is a grid: a 284px sidebar and a fluid thread (260px sidebar under 1100px). A third column (minmax(380px, 42%)) appears only while a bot asks to take over the screen; under 1100px it becomes a 520px slide-over with a 40% black scrim; under 720px the sidebar collapses to a top bar with a dropdown sheet. The conversation column centres at 760px with a min 24px gutter (14px on phones). Bubbles cap at 540-620px; cards at 560px.

Landing uses a 1240px wrap with a `max(16px, 4vw)` gutter, sections spaced clamp(72px, 10vw, 136px), a five-column cast grid that drops to auto-fit then two columns, and a 0.9fr/1.1fr split that stacks under 1000px. Spacing runs on a 4px base: 4, 6, 8, 10, 12, 14, 16, 18, 20, 24.

## Elevation & Depth

Mostly flat tonal layering (ground, side, surface, raised) with one soft shadow for things that sit on top: request cards, the composer, the selected tile or row, dialogs, the current roadmap item. Settled cards drop the shadow and sink to surface.

### Shadow Vocabulary
- **Lift** (`box-shadow: 0 1px 0 rgb(0 0 0 / 0.04), 0 12px 32px -16px rgb(0 0 0 / 0.35)`): every raised element in the app.
- **Showcase** (`box-shadow: 0 40px 80px -48px rgb(0 0 0 / 0.55)`): the landing's app-window figure only.
- **Slide-over** (`box-shadow: -24px 0 48px -24px rgb(0 0 0 / 0.5)`): the mid-width cloud-computer panel.

### Named Rules
**The Raised Means Pending Rule.** A shadow marks something live or selected. Once a request is settled its card goes flat.

## Shapes

Everything is soft. Pills (999px) for buttons, chips in the header, state, skill tags and command lines; circles for icon and send buttons. Containers step up by importance: fields 12px, rows 14px, suggestion chips 16px, tiles and viewport 18px, cards and dialogs 22px, composer and landing window 26px. Message bubbles are 22px with one 6px corner pointing at the speaker. Borders are 1px `line`; the only heavier stroke is the takeover viewport's 2px orange. The bots themselves are built from the same vocabulary: rounded rects (rx 9-15), round caps, pill eyes (5x10, rx 2.5) in a 64x64 viewBox.

## Components

### Buttons
- **Shape:** full pill (999px), 40px tall, 18px side padding; landing `big` size is 48px / 24px / 15px.
- **Primary:** ink fill with ground text, 550 weight; hover deepens to pure black (light) or white (dark).
- **Ghost:** 1px line border, transparent; hover fills surface.
- **Icon / Send:** 38px circles. Icon buttons sit on raised with a hairline; send is ink-filled and dims to 0.3 when empty.
- **Press:** scale(0.97) (send 0.92), 0.15s on `cubic-bezier(0.16, 1, 0.3, 1)`. Disabled drops to 0.45 opacity.

### Chips
- **Header chip:** surface pill with avatar, bot name and mono model id.
- **Suggestion chip:** raised, 1px line, 16px radius, left-aligned prompt text; hover surface.
- **Skill tag:** 1px line pill, 12px text.

### State Pill
An 8px dot plus 12px/550 label in mute. Working pulses the dot; needs-you turns label brand-ink and dot brand; done turns both ok.

### Cards / Containers
- **Request card** (approvals, takeovers): raised, 1px line, 22px radius, 18px 20px 20px padding, Lift shadow; title 17px/600, mute summary, dotted list, pill actions. Settled: flat, surface fill.
- **Dialog** (bot settings): same card skin, 12px-radius fields on ground, brand focus ring and accent.

### Inputs / Fields
- **Composer:** raised pill-rounded field (26px) holding a surface + button, an auto-growing 16px textarea, and the round send button. Focus-within shifts the border to mute.
- **Form fields:** ground fill, 1px line, 12px radius, 9px 12px padding; 2px orange focus outline.

### Navigation
- **Sidebar:** logo row with round icon buttons; three pinned bot tiles (avatar over 13px label, selected tile raised with Lift); then bot rows (avatar, bold name, muted last line), selected row raised. Hover on both fills surface.
- **Landing nav:** logo, muted 15px links that ink on hover, pill actions.

### The Cast (signature)
Five 64x64 SVG characters drawn from rounded primitives, each a flat hue with dark pill eyes, sized by `--s` (default 40px). They carry all the motion:
- **Blink:** eyes squash to 12% height every 5.5s, staggered per bot.
- **Working:** body bobs 6% (1.1s) while eyes look left and right (2.6s).
- **Needs you:** a squash-and-hop every 2.8s, plus an orange dot top-right ringed in the sidebar colour.
- **Landing hover:** the avatar lifts 6px.
All of it stops under `prefers-reduced-motion`.

### Step Row
Quiet 14px mute line with a leading stroke icon, a label, and a trailing ok tick or bad cross; failed steps strike through in line colour.

## Do's and Don'ts

### Do:
- **Do** give every new bot a character from the cast vocabulary: rounded tool silhouette, one flat hue, the shared pill eyes.
- **Do** keep orange for needs-you, focus, the takeover border and the logo world.
- **Do** use the four neutral layers (ground, side, surface, raised) for depth before reaching for a shadow.
- **Do** define every new colour as a `light-dark()` pair so both themes stay in step.
- **Do** keep pills for actions and 18-26px radii for containers.
- **Do** honour reduced motion for every cast animation.

### Don't:
- **Don't** use xAI or Grok names, art, mascots or copy; the layout style is borrowed, the characters are not.
- **Don't** use cast hues on chrome, backgrounds or text.
- **Don't** set Geist Mono on prose, labels or headings.
- **Don't** put white text on Signal Orange; it fails contrast.
- **Don't** shadow settled or static content.

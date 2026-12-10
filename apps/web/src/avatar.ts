// Henchly's cast: each bot is shaped like its job. Static, trusted SVG strings shared by the app and the landing page.
export type Kind = 'primary' | 'errands' | 'inbox' | 'watcher' | 'research' | 'logo'

const INK = '#19191d'

const eyes = (cx: number, cy: number) =>
  `<g class="eyes"><rect x="${cx - 7}" y="${cy - 5}" width="5" height="10" rx="2.5" fill="${INK}"/><rect x="${cx + 2}" y="${cy - 5}" width="5" height="10" rx="2.5" fill="${INK}"/></g>`

const SHAPES: Record<Kind, { color: string; body: string; eyes: [number, number] }> = {
  // The Henchly mark: the letter H as a little henchman, eyes on its crossbar.
  logo: {
    color: '#f26b2a',
    body: '<rect x="7" y="7" width="17" height="50" rx="8.5" fill="currentColor"/><rect x="40" y="7" width="17" height="50" rx="8.5" fill="currentColor"/><rect x="13" y="21" width="38" height="24" rx="10" fill="currentColor"/>',
    eyes: [32, 33],
  },
  // Antenna bot: the coordinator.
  primary: {
    color: '#4f8df7',
    body: '<path d="M32 17V9" stroke="currentColor" stroke-width="4" stroke-linecap="round"/><circle cx="32" cy="8" r="4.5" fill="currentColor"/><rect x="9" y="17" width="46" height="40" rx="15" fill="currentColor"/>',
    eyes: [32, 37],
  },
  // Shopping bag: bookings, orders, comparisons.
  errands: {
    color: '#ff8a3d',
    body: '<path d="M23 25v-5a9 9 0 0 1 18 0v5" fill="none" stroke="currentColor" stroke-width="4.5" stroke-linecap="round"/><path d="M14 23h36a4 4 0 0 1 4 3.6l2.6 25A6 6 0 0 1 50.6 58H13.4a6 6 0 0 1-6-6.4l2.6-25A4 4 0 0 1 14 23z" fill="currentColor"/>',
    eyes: [32, 41],
  },
  // Envelope: email.
  inbox: {
    color: '#8b7cf6',
    body: '<rect x="7" y="15" width="50" height="38" rx="11" fill="currentColor"/><path d="M11 20l21 15 21-15" fill="none" stroke="#000" stroke-opacity=".22" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"/>',
    eyes: [32, 44],
  },
  // Magnifying lens: price drops and page changes.
  watcher: {
    color: '#22b5a3',
    body: '<path d="M44 44l11 11" stroke="currentColor" stroke-width="9" stroke-linecap="round"/><circle cx="28" cy="28" r="21" fill="currentColor"/><circle cx="28" cy="28" r="15" fill="#fff" fill-opacity=".16"/>',
    eyes: [28, 29],
  },
  // Book: answers and summaries.
  research: {
    color: '#f4bf3a',
    body: '<rect x="12" y="8" width="42" height="49" rx="9" fill="currentColor"/><rect x="12" y="8" width="10" height="49" rx="5" fill="#000" fill-opacity=".14"/><path d="M27 50h21" stroke="#000" stroke-opacity=".18" stroke-width="3" stroke-linecap="round"/>',
    eyes: [37, 30],
  },
}

export const KINDS: Record<string, Kind> = { primary: 'primary', errands: 'errands', inbox: 'inbox', watcher: 'watcher', research: 'research' }
const ORDER: Kind[] = ['primary', 'errands', 'inbox', 'watcher', 'research']
// Pick the character by bot name ("Errands" gets the bag); any other bot gets a stable one from its id.
export const kindOf = (key: string): Kind => {
  const k = KINDS[key.trim().toLowerCase()]
  if (k) return k
  let h = 0
  for (const ch of key) h = (h * 31 + ch.charCodeAt(0)) >>> 0
  return ORDER[h % ORDER.length]
}
export const colorOf = (kind: Kind) => SHAPES[kind].color

export function avatarSVG(kind: Kind) {
  const s = SHAPES[kind]
  return `<svg class="av-svg" viewBox="0 0 64 64" aria-hidden="true" style="color:${s.color}"><g class="av-body">${s.body}${eyes(...s.eyes)}</g></svg>`
}

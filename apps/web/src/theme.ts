// Theme: ?theme= in the URL, then the visitor's saved choice, then the system setting.
const KEY = 'henchly-theme'
type Theme = 'light' | 'dark'

const saved = (): Theme | null => {
  try { const t = localStorage.getItem(KEY); return t === 'light' || t === 'dark' ? t : null } catch { return null }
}
const fromUrl = new URLSearchParams(location.search).get('theme')
const initial = fromUrl === 'light' || fromUrl === 'dark' ? fromUrl : saved()
if (initial) document.documentElement.dataset.theme = initial

export const currentTheme = (): Theme =>
  (document.documentElement.dataset.theme as Theme | undefined) ?? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')

export function toggleTheme(): Theme {
  const next: Theme = currentTheme() === 'dark' ? 'light' : 'dark'
  document.documentElement.dataset.theme = next
  try { localStorage.setItem(KEY, next) } catch { /* private mode: the choice lasts this visit only */ }
  return next
}

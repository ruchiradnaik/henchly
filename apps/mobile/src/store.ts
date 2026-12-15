// Everything Henchly keeps on the phone, in one JSON store inside the app's private storage.
// shortcut: API keys sit in the app's sandboxed store, not the Keychain/Keystore; move them there before wider release.
import type { ModelMessage } from 'ai'

export type Provider = 'anthropic' | 'openai' | 'google' | 'xai' | 'openrouter'
export type Bot = { id: string; name: string; job: string; provider: Provider; model: string; key: string }
export type Item =
  | { kind: 'user' | 'bot'; id: string; text: string; time: string }
  | { kind: 'step'; id: string; label: string; status: 'run' | 'ok' | 'fail' }
export type Chat = { items: Item[]; messages: ModelMessage[] }
export type Fact = { id: number; fact: string }
export type State = { bots: Bot[]; chats: Record<string, Chat>; memory: Record<string, Fact[]> }

export const empty = (): State => ({ bots: [], chats: {}, memory: {} })
const inTauri = () => typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window

export async function loadState(): Promise<State> {
  if (!inTauri()) return { ...empty(), ...JSON.parse(localStorage.getItem('henchly') ?? '{}') } // browser preview
  const { load } = await import('@tauri-apps/plugin-store')
  const s = await load('henchly.json', { autoSave: false, defaults: {} })
  return { ...empty(), ...((await s.get<State>('state')) ?? {}) }
}

export async function saveState(state: State) {
  if (!inTauri()) return localStorage.setItem('henchly', JSON.stringify(state))
  const { load } = await import('@tauri-apps/plugin-store')
  const s = await load('henchly.json', { autoSave: false, defaults: {} })
  await s.set('state', state)
  await s.save()
}

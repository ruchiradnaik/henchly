export type Provider = 'anthropic' | 'openai' | 'google' | 'xai' | 'openrouter' | 'ollama' | 'claude-code' | 'codex'
export type Bot = {
  id: string; name: string; provider: Provider; model: string; job: string; state: 'idle' | 'working' | 'needs-you'; preview?: string
  baseUrl: string | null; skills: string[]; connectors: string[]; folders: string[]; hasKey: boolean; isMain: boolean
}
// apiKey is write-only: sent when set or replaced, never returned.
export type BotInput = { name: string; job: string; provider: Provider; model: string; baseUrl: string | null; skills: string[]; connectors: string[]; folders: string[]; isMain: boolean; apiKey?: string }

export type Takeover = { url: string; title: string; prompt: string; log: string[] }

export type Item =
  | { kind: 'user' | 'bot'; id: string; text: string; time: string; skill?: string }
  | { kind: 'step'; id: string; tool: string; label: string; status: 'ok' | 'fail' | 'run'; botId?: string } // tool 'ask': a hand-off to botId
  | { kind: 'approval'; id: string; action: string; summary: string; details: string[]; status: 'pending' | 'approved' | 'denied'; connector?: string }
  | { kind: 'takeover'; id: string; reason: string; screen: Takeover; status: 'pending' | 'done' }

async function json<T>(res: Response): Promise<T> {
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error((data as { error?: string }).error ?? `Request failed (${res.status})`)
  return data as T
}

export const getBots = () => fetch('/api/bots').then((r) => json<Bot[]>(r))

export const getThread = (botId: string) =>
  fetch(`/api/bots/${encodeURIComponent(botId)}/thread`).then((r) => json<{ items: Item[] }>(r))

const send = <T>(method: string, url: string, body?: unknown) =>
  fetch(url, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }).then((r) => json<T>(r))

export const createBot = (b: BotInput) => send<Bot>('POST', '/api/bots', b)
export const updateBot = (id: string, b: Partial<BotInput>) => send<Bot>('PATCH', `/api/bots/${encodeURIComponent(id)}`, b)
export const deleteBot = (id: string) => send('DELETE', `/api/bots/${encodeURIComponent(id)}`)
export const testKey = (id: string) => send<{ ok: boolean; message: string }>('POST', `/api/bots/${encodeURIComponent(id)}/test-key`)
export type SkillInfo = { name: string; description: string; source?: string | null } // source: the link it was installed from
export const getSkills = () => send<SkillInfo[]>('GET', '/api/skills')
export type RegistrySkill = { name: string; description: string; url: string; installed: boolean }
export const getRegistry = () => send<RegistrySkill[]>('GET', '/api/registry')
export type SkillPreview = { name: string; description: string; body: string; source: string; exists: boolean }
export const previewSkill = (url: string) => send<SkillPreview>('POST', '/api/skills/preview', { url })
export const installSkill = (url: string, replace = false) => send<SkillInfo>('POST', '/api/skills/install', { url, replace })
export const removeSkill = (name: string) => send<{ ok: boolean }>('DELETE', `/api/skills/${encodeURIComponent(name)}`)
export const skillFile = (name: string) => fetch(`/api/skills/${encodeURIComponent(name)}/file`).then((r) => (r.ok ? r.text() : Promise.reject(new Error('Could not read the skill'))))
export const createSkill = (s: { name: string; description: string; instructions: string }) =>
  send<{ name: string; description: string }>('POST', '/api/skills', s)
export const getMemory = (id: string) => send<{ id: number; fact: string }[]>('GET', `/api/bots/${encodeURIComponent(id)}/memory`)
export type Widget = { botId: string; bot: string; title: string; value: string; lines: string[]; updatedAt: string }
export const getWidgets = () => send<Widget[]>('GET', '/api/widgets')
export const removeWidget = (botId: string, title: string) => send<{ ok: boolean }>('DELETE', `/api/bots/${encodeURIComponent(botId)}/widgets/${encodeURIComponent(title)}`)
export type Chat = { id: string; title: string; updatedAt: string; current: boolean }
export const getChats = (id: string) => send<Chat[]>('GET', `/api/bots/${encodeURIComponent(id)}/chats`)
export const openChat = (id: string, chatId: string) => send<{ chatId: string }>('POST', `/api/bots/${encodeURIComponent(id)}/chats/${encodeURIComponent(chatId)}/open`)
export const newChat = (id: string) => send<{ ok: true }>('POST', `/api/bots/${encodeURIComponent(id)}/new-chat`)
export const stopBot = (id: string) => send<{ stopped: number }>('POST', `/api/bots/${encodeURIComponent(id)}/stop`)
export const getConnections = () => send<{ google: { available: boolean; connected: boolean }; speech: string | null; desktop: boolean }>('GET', '/api/connections')
export const saveSpeechKey = (provider: string, key: string) => send('PUT', '/api/connections/speech', { provider, key })
export const removeSpeechKey = () => send('DELETE', '/api/connections/speech')
// Desktop app: a one-use link the app opens in the system browser (Google refuses embedded windows).
export const connectGoogleTicket = () => send<{ url: string }>('POST', '/api/connect/google/ticket')
export const disconnectGoogle = () => send('DELETE', '/api/connections/google')
export type Trigger = 'schedule' | 'email' | 'meeting'
export type Routine = {
  id: string; botId: string; name: string; instruction: string; trigger: Trigger; cron: string; timeZone: string; query: string
  minutesBefore: number; enabled: boolean; lastRunAt: string | null; lastStatus: string
}
export type RoutineInput = Pick<Routine, 'name' | 'instruction' | 'trigger' | 'cron' | 'timeZone' | 'query' | 'minutesBefore' | 'enabled'>
export const getRoutines = (botId: string) => send<Routine[]>('GET', `/api/bots/${encodeURIComponent(botId)}/routines`)
export const createRoutine = (botId: string, r: RoutineInput) => send<Routine>('POST', `/api/bots/${encodeURIComponent(botId)}/routines`, r)
export const updateRoutine = (id: string, r: Partial<RoutineInput>) => send<Routine>('PATCH', `/api/routines/${encodeURIComponent(id)}`, r)
export const deleteRoutine = (id: string) => send('DELETE', `/api/routines/${encodeURIComponent(id)}`)
export const runRoutine = (id: string) => send('POST', `/api/routines/${encodeURIComponent(id)}/run`)

export const forget = (id: string, factId: number) => send('DELETE', `/api/bots/${encodeURIComponent(id)}/memory/${factId}`)

export type RunEvent = { event: 'thinking'; task: string } | { event: 'item'; item: Item } | { event: 'done'; error?: string }

// POST + SSE, so EventSource can't be used; parse the stream by hand. Streams until the run pauses or ends.
async function stream(url: string, body: unknown, onEvent: (e: RunEvent) => void) {
  const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  if (!res.ok || !res.body) return void (await json(res))
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader()
  let buf = ''
  for (;;) {
    const { value, done } = await reader.read()
    if (done) break
    buf += value
    let cut
    while ((cut = buf.indexOf('\n\n')) >= 0) {
      const block = buf.slice(0, cut)
      buf = buf.slice(cut + 2)
      const event = /^event: (.*)$/m.exec(block)?.[1]
      const data = JSON.parse(/^data: (.*)$/m.exec(block)?.[1] ?? '{}')
      if (event === 'thinking') onEvent({ event, task: data.task })
      else if (event === 'item') onEvent({ event, item: data })
      else if (event === 'done') onEvent({ event, error: data.error })
    }
  }
}

export const sendMessage = (botId: string, text: string, onEvent: (e: RunEvent) => void) =>
  stream(`/api/bots/${encodeURIComponent(botId)}/messages`, { text }, onEvent)

// A voice note recorded in the app, as a data URL. The worker transcribes it with the bot's provider.
export const sendVoice = (botId: string, audio: string, onEvent: (e: RunEvent) => void) =>
  stream(`/api/bots/${encodeURIComponent(botId)}/voice`, { audio }, onEvent)

// forChat: approve this connector (Gmail, Calendar) for the rest of the chat.
export const decide = (approvalId: string, decision: 'approved' | 'denied', onEvent: (e: RunEvent) => void, forChat = false) =>
  stream(`/api/approvals/${encodeURIComponent(approvalId)}`, { decision, forChat }, onEvent)

export const handBack = (takeoverId: string, onEvent: (e: RunEvent) => void) =>
  stream(`/api/takeovers/${encodeURIComponent(takeoverId)}/hand-back`, {}, onEvent)

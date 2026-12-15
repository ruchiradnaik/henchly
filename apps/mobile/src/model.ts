import type { LanguageModel } from 'ai'
import { createAnthropic } from '@ai-sdk/anthropic'
import { createOpenAI } from '@ai-sdk/openai'
import { createGoogleGenerativeAI } from '@ai-sdk/google'
import { createXai } from '@ai-sdk/xai'
import { createOpenRouter } from '@openrouter/ai-sdk-provider'
import type { Bot } from './store.ts'

export const PROVIDERS: { id: Bot['provider']; label: string; model: string }[] = [
  { id: 'anthropic', label: 'Anthropic', model: 'claude-sonnet-5-5' },
  { id: 'openai', label: 'OpenAI', model: 'gpt-5' },
  { id: 'google', label: 'Google', model: 'gemini-2.5-flash' },
  { id: 'xai', label: 'xAI', model: '' },
  { id: 'openrouter', label: 'OpenRouter', model: '' },
]

// fetch: Tauri's HTTP plugin on the phone, so provider APIs are reached without browser CORS rules.
export function makeModel(bot: Bot, fetch: typeof globalThis.fetch): LanguageModel {
  if (!bot.key) throw new Error(`${bot.name} has no API key. Add one in its settings.`)
  const o = { apiKey: bot.key, fetch }
  switch (bot.provider) {
    case 'anthropic': return createAnthropic({ ...o, headers: { 'anthropic-dangerous-direct-browser-access': 'true' } })(bot.model)
    case 'openai': return createOpenAI(o)(bot.model)
    case 'google': return createGoogleGenerativeAI(o)(bot.model)
    case 'xai': return createXai(o)(bot.model)
    case 'openrouter': return createOpenRouter(o).chat(bot.model)
    default: throw new Error(`Unknown provider ${String(bot.provider)}`)
  }
}

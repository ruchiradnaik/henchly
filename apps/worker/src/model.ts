import type { LanguageModel } from 'ai'
import { createAnthropic } from '@ai-sdk/anthropic'
import { createOpenAI } from '@ai-sdk/openai'
import { createGoogleGenerativeAI } from '@ai-sdk/google'
import { createXai } from '@ai-sdk/xai'
import { createOpenRouter } from '@openrouter/ai-sdk-provider'
import { createOllama } from 'ollama-ai-provider-v2'
import type { Provider } from '@henchly/core'

// The key arrives decrypted for this call only. It must not be logged or put in a prompt.
export function makeModel(bot: { provider: Provider; model: string; baseUrl: string | null }, apiKey: string | null): LanguageModel {
  if (bot.provider !== 'ollama' && !apiKey) throw new Error(`This bot has no API key for ${bot.provider}. Add one in the bot's settings.`)
  const key = apiKey ?? ''
  switch (bot.provider) {
    case 'anthropic': return createAnthropic({ apiKey: key })(bot.model)
    case 'openai': return createOpenAI({ apiKey: key })(bot.model)
    case 'google': return createGoogleGenerativeAI({ apiKey: key })(bot.model)
    case 'xai': return createXai({ apiKey: key })(bot.model)
    case 'openrouter': return createOpenRouter({ apiKey: key }).chat(bot.model)
    case 'ollama': return createOllama({ baseURL: bot.baseUrl || process.env.OLLAMA_BASE_URL || 'http://localhost:11434/api' })(bot.model)
    default: throw new Error(`Unknown provider ${String(bot.provider)}`)
  }
}

// Claude Code and Codex as a bot's brain, through the person's own CLI login on this machine (desktop app).
// The CLI only plans: all its built-in tools are off, and it answers each turn with text plus the tool calls it wants.
// Henchly's loop then runs those calls through the same gate, approvals and takeovers as every other provider.
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { cliEnv, claudeToken } from '@henchly/core'
import type { LanguageModelV4, LanguageModelV4CallOptions, LanguageModelV4Content, LanguageModelV4Prompt } from '@ai-sdk/provider'

export type Engine = 'claude-code' | 'codex'
type Turn = { text: string; tool_calls: { name: string; input_json: string }[] }
type Usage = { input: number; cached: number; output: number }

const NAMES: Record<Engine, string> = { 'claude-code': 'Claude Code', codex: 'Codex' }
const TIMEOUT_MS = 5 * 60_000

// Both CLIs accept this schema (Codex wants every property required and no extra keys).
// input_json is a string so any tool's input fits one fixed schema.
export const TURN_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['text', 'tool_calls'],
  properties: {
    text: { type: 'string', description: 'What to tell the person now. Empty while you are only calling tools.' },
    tool_calls: {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false, required: ['name', 'input_json'],
        properties: { name: { type: 'string' }, input_json: { type: 'string', description: 'The tool input as a JSON object, e.g. {"url":"https://example.com"}' } },
      },
    },
  },
}

// The transcript as plain text. Images are left out: the CLI gets page text only.
// shortcut: no screenshots for CLI bots; pass them as files if pages need to be seen.
export function transcript(prompt: LanguageModelV4Prompt) {
  const system: string[] = []
  const lines: string[] = []
  const out = (o: any): string => {
    if (!o) return ''
    if (o.type === 'text' || o.type === 'error-text') return (o.type === 'error-text' ? 'ERROR: ' : '') + o.value
    if (o.type === 'json' || o.type === 'error-json') return JSON.stringify(o.value)
    if (o.type === 'execution-denied') return `DENIED: ${o.reason ?? 'the person said no'}`
    if (o.type === 'content') return o.value.map((p: any) => (p.type === 'text' ? p.text : '[image left out]')).join('\n')
    return JSON.stringify(o)
  }
  for (const m of prompt) {
    if (m.role === 'system') { system.push(m.content); continue }
    for (const p of m.content as any[]) {
      if (p.type === 'text' && p.text.trim()) lines.push(`${m.role === 'user' ? 'PERSON' : 'YOU'}: ${p.text}`)
      else if (p.type === 'file') lines.push(`${m.role === 'user' ? 'PERSON' : 'YOU'}: [file left out]`)
      else if (p.type === 'tool-call') lines.push(`YOU called ${p.toolName} (call ${p.toolCallId}) with ${JSON.stringify(p.input)}`)
      else if (p.type === 'tool-result') lines.push(`RESULT of ${p.toolName} (call ${p.toolCallId}): ${out(p.output)}`)
    }
  }
  return { system: system.join('\n\n'), conversation: lines.join('\n\n') }
}

function instructions(system: string, tools: LanguageModelV4CallOptions['tools']) {
  const fns = (tools ?? []).filter((t) => t.type === 'function')
  return [
    system,
    '# How you act',
    'You cannot call the actions below as tools: calling one directly fails with "No such tool". Instead, request them in your one structured JSON reply: list each in "tool_calls" with its name and its input as a JSON string in "input_json". You may request several.',
    'Henchly then runs them, and they work: the results arrive in the next message as RESULT lines, and you reply again. "text" is what the person sees now; keep it short while working.',
    'Leave tool_calls empty only when the task is done or you need the person.',
    '# Actions you can request',
    ...fns.map((t) => `- ${t.name}: ${t.description ?? ''}\n  input schema: ${JSON.stringify(t.inputSchema)}`),
  ].join('\n')
}

function run(bin: string, args: string[], input: string, cwd: string, engine: Engine, env: Record<string, string>, abort?: AbortSignal): Promise<string> {
  return new Promise((resolve, reject) => {
    // shortcut: no shell, so on Windows an npm-installed codex.cmd is not found; set HENCHLY_CODEX_BIN to codex.exe.
    const p = spawn(bin, args, { cwd, env, stdio: ['pipe', 'pipe', 'pipe'], signal: abort, timeout: TIMEOUT_MS })
    let stdout = ''
    let stderr = ''
    p.stdout.on('data', (d) => { stdout += d })
    p.stderr.on('data', (d) => { stderr += d })
    p.on('error', (e: NodeJS.ErrnoException) => reject(new Error(e.code === 'ENOENT'
      ? `${NAMES[engine]} is not installed on this computer, or Henchly cannot find it. Install it and sign in, then try again.`
      : `${NAMES[engine]} could not start: ${e.message}`)))
    p.on('close', (code) => code === 0 ? resolve(stdout) : reject(new Error(`${NAMES[engine]} stopped (exit ${code}): ${(stderr || stdout).trim().slice(-400)}`)))
    p.stdin.end(input)
  })
}

async function claudeTurn(model: string, system: string, conversation: string, dir: string, env: Record<string, string>, abort?: AbortSignal): Promise<{ turn: Turn; usage: Usage }> {
  await writeFile(join(dir, 'system.txt'), system)
  const args = ['-p', '--output-format', 'json', '--json-schema', JSON.stringify(TURN_SCHEMA), '--tools', '', '--strict-mcp-config',
    '--setting-sources', '', '--no-session-persistence', '--system-prompt-file', join(dir, 'system.txt'), ...(model && model !== 'default' ? ['--model', model] : [])]
  const raw = await run(process.env.HENCHLY_CLAUDE_BIN || 'claude', args, conversation, dir, 'claude-code', env, abort)
  const j = JSON.parse(raw)
  if (j.is_error) throw new Error(`Claude Code: ${String(j.result ?? j.subtype).slice(0, 400)}`)
  const u = j.usage ?? {}
  return { turn: j.structured_output ?? JSON.parse(j.result), usage: { input: (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0), cached: u.cache_read_input_tokens ?? 0, output: u.output_tokens ?? 0 } }
}

async function codexTurn(model: string, system: string, conversation: string, dir: string, env: Record<string, string>, abort?: AbortSignal): Promise<{ turn: Turn; usage: Usage }> {
  await writeFile(join(dir, 'schema.json'), JSON.stringify(TURN_SCHEMA))
  // Read-only sandbox, shell and web search off: Codex can only answer, never act on this computer.
  const args = ['exec', '--skip-git-repo-check', '--ephemeral', '--sandbox', 'read-only', '--json', '--output-schema', join(dir, 'schema.json'),
    '-o', join(dir, 'last.json'), '-c', 'features.shell_tool=false', '-c', 'web_search="disabled"', ...(model && model !== 'default' ? ['-m', model] : []), '-']
  const raw = await run(process.env.HENCHLY_CODEX_BIN || 'codex', args, `${system}\n\n---\n\n${conversation}`, dir, 'codex', env, abort)
  let usage: Usage = { input: 0, cached: 0, output: 0 }
  let last = ''
  for (const line of raw.split('\n')) {
    if (!line.trim().startsWith('{')) continue
    const e = JSON.parse(line)
    if (e.type === 'turn.failed' || e.type === 'error') throw new Error(`Codex: ${String(e.error?.message ?? e.message ?? 'failed').slice(0, 400)}`)
    if (e.type === 'item.completed' && e.item?.type === 'agent_message') last = e.item.text
    if (e.type === 'turn.completed' && e.usage) usage = { input: e.usage.input_tokens ?? 0, cached: e.usage.cached_input_tokens ?? 0, output: e.usage.output_tokens ?? 0 }
  }
  last = (await readFile(join(dir, 'last.json'), 'utf8').catch(() => '')) || last
  return { turn: JSON.parse(last), usage }
}

// Claude Code signs in with the person's saved Claude token (Sign in with Claude in the bot's settings);
// Codex with its own ChatGPT login (Sign in with ChatGPT runs `codex login`).
async function signIn(engine: Engine, userId: string | undefined) {
  if (engine === 'codex') return cliEnv()
  const token = userId ? await claudeToken(userId) : null
  if (!token) throw new Error('Sign in with Claude first: open this bot’s settings and press Sign in with Claude.')
  return cliEnv(claudeAuthEnv(token))
}

// Newer `claude setup-token` prints sk-ant-at01- tokens, which Claude Code 2.1.x rejects in CLAUDE_CODE_OAUTH_TOKEN
// ("Not logged in") but accepts as a bearer token. Older sk-ant-oat01- tokens still go in CLAUDE_CODE_OAUTH_TOKEN.
export const claudeAuthEnv = (token: string): Record<string, string> =>
  token.startsWith('sk-ant-at01-') ? { ANTHROPIC_AUTH_TOKEN: token } : { CLAUDE_CODE_OAUTH_TOKEN: token }

export function cliModel(engine: Engine, model: string, userId?: string): LanguageModelV4 {
  return {
    specificationVersion: 'v4',
    provider: engine,
    modelId: model,
    supportedUrls: {},
    async doGenerate(opts) {
      const { system, conversation } = transcript(opts.prompt)
      const dir = await mkdtemp(join(tmpdir(), 'henchly-cli-')) // empty folder: no project files or CLAUDE.md for the CLI to pick up
      try {
        const sys = instructions(system, opts.tools)
        const env = await signIn(engine, userId)
        const { turn, usage } = await (engine === 'claude-code' ? claudeTurn : codexTurn)(model, sys, conversation || 'PERSON: (no message)', dir, env, opts.abortSignal)
        const content: LanguageModelV4Content[] = []
        const bad: string[] = []
        for (const c of turn.tool_calls ?? []) {
          try {
            const input = JSON.parse(c.input_json || '{}')
            if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('not an object')
            content.push({ type: 'tool-call', toolCallId: `cli_${randomUUID().slice(0, 8)}`, toolName: c.name, input: JSON.stringify(input) })
          } catch { bad.push(c.name) }
        }
        const text = [turn.text?.trim(), bad.length ? `(I tried to call ${bad.join(', ')} with broken input.)` : ''].filter(Boolean).join('\n')
        if (text) content.unshift({ type: 'text', text })
        const hasCalls = content.some((c) => c.type === 'tool-call')
        return {
          content,
          finishReason: { unified: hasCalls ? 'tool-calls' : 'stop', raw: undefined },
          usage: { inputTokens: { total: usage.input, noCache: usage.input - usage.cached, cacheRead: usage.cached, cacheWrite: undefined }, outputTokens: { total: usage.output, text: undefined, reasoning: undefined } },
          warnings: [],
        }
      } finally {
        await rm(dir, { recursive: true, force: true })
      }
    },
    async doStream() { throw new Error(`${NAMES[engine]} bots do not stream.`) },
  }
}

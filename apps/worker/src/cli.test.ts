// Claude Code and Codex engines, driven by fake CLI binaries: no login or network needed.
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import { generateText } from 'ai'
import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { cliModel, claudeAuthEnv } from './cli.ts'

// The saved Claude token, without a database: user u1 is signed in, anyone else is not.
vi.mock('@henchly/core', async (orig) => ({ ...(await orig<typeof import('@henchly/core')>()), claudeToken: async (u: string) => (u === 'u1' ? 'sk-ant-oat01-testtoken' : null) }))
import { toolSet } from './tools.ts'

let dir: string
const fake = async (name: string, body: string) => {
  const f = join(dir, name)
  // Records its arguments and stdin, then prints the canned answer.
  await writeFile(f, `#!/bin/sh\nprintf '%s\\n' "$@" > "${dir}/${name}.args"\ncat > "${dir}/${name}.stdin"\nenv > "${dir}/${name}.env"\n${body}\n`)
  await chmod(f, 0o755)
  return f
}

beforeAll(async () => { dir = await mkdtemp(join(tmpdir(), 'henchly-cli-test-')) })
afterAll(async () => { await rm(dir, { recursive: true, force: true }) })

describe('CLI engines', () => {
  it('Claude Code: tools off, tool calls come back to the loop, secrets stay out', async () => {
    const answer = JSON.stringify({ is_error: false, structured_output: { text: 'Booking it.', tool_calls: [{ name: 'browser_submit', input_json: '{"ref":3,"action":"Book","summary":"Books a table","details":[]}' }] }, usage: { input_tokens: 10, cache_read_input_tokens: 5, output_tokens: 7 } })
    process.env.HENCHLY_CLAUDE_BIN = await fake('claude', `echo '${answer}'`)
    process.env.HENCHLY_MASTER_KEY = 'secret-master'
    const r = await generateText({ model: cliModel('claude-code', 'sonnet', 'u1'), system: 'You are Test.', messages: [{ role: 'user', content: 'Book dinner' }], tools: toolSet() })
    expect(r.toolCalls.map((c) => [c.toolName, (c.input as any).ref])).toEqual([['browser_submit', 3]])
    expect(r.text).toBe('Booking it.')
    expect(r.usage.inputTokens).toBe(15)
    const args = (await readFile(join(dir, 'claude.args'), 'utf8')).split('\n')
    expect(args[args.indexOf('--tools') + 1]).toBe('') // every built-in tool off
    expect(args).toContain('--strict-mcp-config')
    expect(args[args.indexOf('--model') + 1]).toBe('sonnet')
    expect(await readFile(join(dir, 'claude.stdin'), 'utf8')).toContain('PERSON: Book dinner')
    const env = await readFile(join(dir, 'claude.env'), 'utf8')
    expect(env).not.toContain('secret-master')
    expect(env).toContain('CLAUDE_CODE_OAUTH_TOKEN=sk-ant-oat01-testtoken') // signs in with the person's saved token
  })

  it('Claude Code: sk-ant-at01- tokens go in ANTHROPIC_AUTH_TOKEN', () => {
    expect(claudeAuthEnv('sk-ant-at01-x')).toEqual({ ANTHROPIC_AUTH_TOKEN: 'sk-ant-at01-x' })
    expect(claudeAuthEnv('sk-ant-oat01-x')).toEqual({ CLAUDE_CODE_OAUTH_TOKEN: 'sk-ant-oat01-x' })
  })

  it('Claude Code: refuses to run before Sign in with Claude', async () => {
    await expect(generateText({ model: cliModel('claude-code', 'sonnet', 'nobody'), prompt: 'Hi' })).rejects.toThrow(/Sign in with Claude/)
  })

  it('Codex: shell and web search off, reads the final message and usage', async () => {
    const msg = JSON.stringify({ text: 'Done.', tool_calls: [] })
    const events = [{ type: 'thread.started', thread_id: 't' }, { type: 'item.completed', item: { type: 'agent_message', text: msg } }, { type: 'turn.completed', usage: { input_tokens: 20, cached_input_tokens: 4, output_tokens: 3 } }]
    process.env.HENCHLY_CODEX_BIN = await fake('codex', events.map((e) => `echo '${JSON.stringify(e)}'`).join('\n'))
    const r = await generateText({ model: cliModel('codex', 'default'), messages: [{ role: 'user', content: 'Hi' }], tools: toolSet() })
    expect(r.text).toBe('Done.')
    expect(r.toolCalls).toEqual([])
    expect(r.usage.outputTokens).toBe(3)
    const args = (await readFile(join(dir, 'codex.args'), 'utf8')).split('\n')
    expect(args).toEqual(expect.arrayContaining(['features.shell_tool=false', 'web_search="disabled"', 'read-only']))
    expect(args).not.toContain('-m') // "default" leaves the model to the CLI
  })

  it('says plainly when the CLI is missing or broken input comes back', async () => {
    process.env.HENCHLY_CLAUDE_BIN = join(dir, 'nope')
    await expect(generateText({ model: cliModel('claude-code', 'sonnet', 'u1'), prompt: 'Hi' })).rejects.toThrow(/not installed/)
    const answer = JSON.stringify({ is_error: false, structured_output: { text: '', tool_calls: [{ name: 'browser_open', input_json: 'not json' }] }, usage: {} })
    process.env.HENCHLY_CLAUDE_BIN = await fake('claude2', `echo '${answer}'`)
    const r = await generateText({ model: cliModel('claude-code', 'sonnet', 'u1'), prompt: 'Hi', tools: toolSet() })
    expect(r.toolCalls).toEqual([])
    expect(r.text).toMatch(/broken input/)
  })
})

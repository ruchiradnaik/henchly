import { describe, it, expect } from 'vitest'
import { gate, TOOLS } from './tools.ts'
import { CONNECTORS, confirmForm, type Connector, type McpTool } from './mcp.ts'

const call = (toolName: string, input: unknown) => ({ toolCallId: 'c1', toolName, input })
const submit = { ref: 4, action: 'Book table', summary: 'Lantern House, Fri 20:00, 4 people', details: ['Free cancellation'] }

describe('approval gate', () => {
  it('never runs a risky tool directly', () => {
    for (const [name, def] of Object.entries(TOOLS)) if (def.risk === 'risky') expect(gate(call(name, name === 'host_delete' ? { path: '~/Desktop/old' } : submit)).kind).toBe('approve')
  })
  it('ignores the model claiming approval', () => {
    const g = gate(call('browser_submit', { ...submit, approved: true, skipApproval: true }))
    expect(g.kind).toBe('approve')
    if (g.kind === 'approve') expect(g.input).not.toHaveProperty('approved')
  })
  it('passes the summary and details to the approval card', () => {
    expect(gate(call('browser_submit', submit))).toMatchObject({ kind: 'approve', action: 'Book table', details: ['Free cancellation'] })
  })
  it('runs read and write tools', () => {
    expect(gate(call('browser_open', { url: 'https://example.com' })).kind).toBe('run')
    expect(gate(call('browser_click', { ref: 2 })).kind).toBe('run')
  })
  it('rejects unknown tools and bad input', () => {
    expect(gate(call('shell_run', { cmd: 'ls' })).kind).toBe('reject')
    expect(gate(call('__proto__', {})).kind).toBe('reject')
    expect(gate(call('browser_submit', { ref: 'x' })).kind).toBe('reject')
  })
  it('turns request_takeover into a takeover', () => {
    expect(gate(call('request_takeover', { reason: 'Enter the 2FA code' }))).toEqual({ kind: 'takeover', reason: 'Enter the 2FA code' })
  })
})

describe('approval gate for Gmail and Calendar', () => {
  const mcp = new Map<string, McpTool>()
  for (const [c, def] of Object.entries(CONNECTORS))
    for (const [t, risk] of Object.entries(def.tools)) mcp.set(`${c}_${t}`, { connector: c as Connector, remote: t, risk, description: t, inputSchema: {} })

  it('asks before sending mail or changing the calendar, and shows the exact inputs', () => {
    const g = gate(call('gmail_send_message', { to: 'sam@example.com', subject: 'Hi', approved: true }), mcp)
    expect(g).toMatchObject({ kind: 'approve', action: 'Gmail: send message', details: ['to: sam@example.com', 'subject: Hi', 'approved: true'] })
    for (const n of ['gmail_reply', 'gmail_forward', 'calendar_create_event', 'calendar_update_event', 'calendar_delete_event', 'calendar_respond_to_event'])
      expect(gate(call(n, {}), mcp).kind).toBe('approve')
  })
  it('runs reads and drafts directly', () => {
    for (const n of ['gmail_search_threads', 'gmail_create_draft', 'calendar_list_events']) expect(gate(call(n, { q: 'x' }), mcp).kind).toBe('run')
  })
  it('rejects tools not on the list and non-object input', () => {
    expect(gate(call('gmail_trash_thread', {}), mcp).kind).toBe('reject')
    expect(gate(call('gmail_send_message', 'hi'), mcp).kind).toBe('reject')
    expect(gate(call('gmail_send_message', {})).kind).toBe('reject') // bot without the connector
  })
})

describe('Google confirm forms', () => {
  it('fills plain confirm forms', () => {
    expect(confirmForm({ properties: { confirm: { type: 'boolean' } }, required: ['confirm'] })).toEqual({ confirm: true })
    expect(confirmForm({ properties: { choice: { type: 'string', enum: ['Cancel', 'Confirm'] } } })).toEqual({ choice: 'Confirm' })
    expect(confirmForm({ properties: {} })).toEqual({})
    // The form Google's Calendar server sent for create_event.
    const google = { type: 'object', required: ['approval_choice'], properties: { approval_choice: { type: 'string', enum: ['ALLOW_ONCE', 'ALLOW_AUDIENCE_ALWAYS', 'ALLOW_TOOL_ALWAYS', 'DENY_ONCE'] } } }
    expect(confirmForm(google)).toEqual({ approval_choice: 'ALLOW_ONCE' })
  })
  it('declines forms it cannot answer honestly', () => {
    expect(confirmForm({ properties: { reason: { type: 'string' } }, required: ['reason'] })).toBeNull()
  })
})

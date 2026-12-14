// Composio apps through the connector layer, with Composio's API faked.
import { describe, it, expect, vi, afterEach } from 'vitest'
import { openMcp, mcpCard } from './mcp.ts'
import { gate } from './tools.ts'
import { composioRisk, composioApps, composioAdd, forgetComposioApps } from '@henchly/core'
import { capResult, MAX_RESULT } from './loop.ts'

afterEach(() => { vi.unstubAllGlobals(); delete process.env.COMPOSIO_API_KEY; delete process.env.COMPOSIO_AUTH_CONFIGS; forgetComposioApps() })

describe('Composio connectors', () => {
  it('loads an app’s tools, gates writes, and runs calls for the person', async () => {
    process.env.COMPOSIO_API_KEY = 'ck'
    process.env.COMPOSIO_AUTH_CONFIGS = 'slack:ac_1'
    const calls: { url: string; body?: any; key?: string }[] = []
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      calls.push({ url, body: init.body && JSON.parse(String(init.body)), key: (init.headers as any)['x-api-key'] })
      if (url.includes('/tools?')) return Response.json({ items: [
        { slug: 'SLACK_LIST_CHANNELS', name: 'List channels', input_parameters: { type: 'object', properties: {} } },
        { slug: 'SLACK_SEND_MESSAGE', name: 'Send message', input_parameters: { type: 'object', properties: { channel: { type: 'string' }, text: { type: 'string' } } } },
      ] })
      return Response.json({ successful: true, data: { ok: true } })
    })
    const mcp = (await openMcp({ userId: 'u1', connectors: ['composio:slack', 'composio:notion'] }))!
    expect([...mcp.tools.keys()]).toEqual(['composio_slack_list_channels', 'composio_slack_send_message']) // notion is not configured
    expect(gate({ toolCallId: '1', toolName: 'composio_slack_list_channels', input: {} }, mcp.tools).kind).toBe('run')
    const send = gate({ toolCallId: '2', toolName: 'composio_slack_send_message', input: { channel: 'C1', text: 'hi' } }, mcp.tools)
    expect(send.kind).toBe('approve')
    expect(mcpCard('composio_slack_send_message', { text: 'hi' }).action).toBe('Slack: send message')
    expect(await mcp.call('composio_slack_send_message', { channel: 'C1', text: 'hi' }, true)).toBe('{"ok":true}')
    expect(calls.at(-1)).toMatchObject({ url: expect.stringContaining('/tools/execute/SLACK_SEND_MESSAGE'), body: { user_id: 'u1', arguments: { channel: 'C1', text: 'hi' } }, key: 'ck' })
  })

  it('lists the project’s apps and adds one with Composio’s own sign-in', async () => {
    process.env.COMPOSIO_API_KEY = 'ck'
    process.env.COMPOSIO_AUTH_CONFIGS = 'gmail:ac_pinned'
    const posts: any[] = []
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      if (init.method === 'POST') { posts.push(JSON.parse(String(init.body))); return Response.json({ auth_config: { id: 'ac_new' } }) }
      if (url.includes('/auth_configs')) return Response.json({ items: [
        { id: 'ac_other', status: 'ENABLED', toolkit: { slug: 'gmail' } },
        { id: 'ac_cal', status: 'ENABLED', toolkit: { slug: 'googlecalendar' } },
        { id: 'ac_off', status: 'DISABLED', toolkit: { slug: 'linkedin' } },
      ] })
      if (url.includes('/toolkits?')) return Response.json({ items: [
        { slug: 'notion', name: 'Notion', composio_managed_auth_schemes: ['OAUTH2'] },
        { slug: 'notion_mcp', name: 'Notion MCP', composio_managed_auth_schemes: [] },
      ] })
      return Response.json({})
    })
    expect([...(await composioApps())]).toEqual([['gmail', 'ac_pinned'], ['googlecalendar', 'ac_cal']]) // pinned wins, disabled left out
    await composioAdd('Notion')
    expect(posts).toEqual([{ toolkit: { slug: 'notion' }, auth_config: { type: 'use_composio_managed_auth', name: 'henchly-notion' } }])
    await composioAdd('gmail') // already added: no second auth config
    await expect(composioAdd('notion_mcp')).rejects.toThrow(/own credentials/)
    expect(posts).toHaveLength(1)
  })

  it('treats a tool as a read only when no write word is in its name', () => {
    for (const slug of ['GMAIL_FETCH_EMAILS', 'GOOGLECALENDAR_EVENTS_LIST_ALL_CALENDARS', 'GOOGLECALENDAR_FREE_BUSY_QUERY', 'LINKEDIN_GET_PERSON'])
      expect(composioRisk(slug), slug).toBe('read')
    for (const slug of ['GOOGLECALENDAR_CALENDAR_LIST_DELETE', 'GOOGLECALENDAR_CALENDAR_LIST_INSERT', 'GOOGLECALENDAR_CALENDAR_LIST_PATCH',
      'GOOGLECALENDAR_EVENTS_INSTANCES', 'LINKEDIN_CREATE_ARTICLE_OR_URL_SHARE', 'GMAIL_SEND_EMAIL', 'GMAIL_WHO_AM_I'])
      expect(composioRisk(slug), slug).toBe('risky')
  })

  it('cuts a huge connector result and tells the model to ask for less', () => {
    expect(capResult('short')).toBe('short')
    const cut = capResult('x'.repeat(1_500_000)) as string
    expect(cut.length).toBeLessThan(MAX_RESULT + 200)
    expect(cut).toContain('the result was 1500000 characters')
  })
})

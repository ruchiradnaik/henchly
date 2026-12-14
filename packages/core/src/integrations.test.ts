import { describe, it, expect } from 'vitest'
import { composioRisk, composioEnvApps, stripAnsi, CLAUDE_TOKEN_RE } from './index.ts'

describe('Composio and sign-in helpers', () => {
  it('only plain reads run without approval', () => {
    for (const s of ['SLACK_LIST_CHANNELS', 'NOTION_SEARCH_PAGES', 'GITHUB_GET_A_REPOSITORY', 'GMAIL_FETCH_EMAILS']) expect(composioRisk(s)).toBe('read')
    for (const s of ['SLACK_SEND_MESSAGE', 'GITHUB_CREATE_AN_ISSUE', 'NOTION_DELETE_BLOCK', 'GMAIL_TARGET_LISTENER', 'SOMETHING_UNKNOWN']) expect(composioRisk(s)).toBe('risky')
  })
  it('reads COMPOSIO_AUTH_CONFIGS', () => {
    process.env.COMPOSIO_AUTH_CONFIGS = ' Slack:ac_1, notion:ac_2,bad, '
    expect([...composioEnvApps()]).toEqual([['slack', 'ac_1'], ['notion', 'ac_2']])
  })
  it('finds a Claude token in terminal output', () => {
    const out = stripAnsi('\x1b[32mYour token:\x1b[0m sk-ant-oat01-abcDEF_123-xyzxyzxyzxyzxyz\r\n')
    expect(out.match(CLAUDE_TOKEN_RE)?.[0]).toBe('sk-ant-oat01-abcDEF_123-xyzxyzxyzxyzxyz')
    // Ink switches charsets mid-line (seen in claude setup-token output); the token must still be found whole.
    const ink = stripAnsi('\x1b(B\x0fsk-ant-oat01-abc\x1b(B\x0fDEF_123-xyzxyzxyzxyzxyz\x1b[39m\r\n')
    expect(ink.match(CLAUDE_TOKEN_RE)?.[0]).toBe('sk-ant-oat01-abcDEF_123-xyzxyzxyzxyzxyz')
    expect(stripAnsi('\x1b[>4m\x1b[<u')).toBe('') // kitty keyboard codes on exit
    // claude 2.1.x prints sk-ant-at01- in "...(valid for 1 year):sk-ant-at01-..."
    expect('year):sk-ant-at01-fakeFAKEfake_123-xyzw\nStore'.match(CLAUDE_TOKEN_RE)?.[0]).toBe('sk-ant-at01-fakeFAKEfake_123-xyzw')
  })
})

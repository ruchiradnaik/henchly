import { tool, jsonSchema, type ToolSet } from 'ai'
import { z } from 'zod'
import { mcpCard, type McpTool } from './mcp.ts'

export type Risk = 'read' | 'write' | 'risky'

const TRASH = process.platform === 'win32' ? 'Recycle Bin' : 'Trash'
const ref = z.number().int().describe('Control number from the latest browser_read, e.g. 3 for [3]')

// Every tool the model can call. Risk decides what the gate does; it is set here, never by the model.
export const TOOLS = {
  browser_open: { risk: 'read', description: 'Open a URL in the cloud browser and read the page.', input: z.object({ url: z.string() }) },
  browser_read: { risk: 'read', description: 'Read the current page: title, text and numbered controls. screenshot=true adds an image of the page (use only when the text is not enough).', input: z.object({ screenshot: z.boolean().optional() }) },
  browser_click: { risk: 'write', description: 'Click a control. Final actions (book, buy, send, post, delete, confirm) are refused here; use browser_submit.', input: z.object({ ref }) },
  browser_type: { risk: 'write', description: 'Type into a field. enter=true presses Enter, allowed only in search boxes. Payment and bank fields are blocked.', input: z.object({ ref, text: z.string(), enter: z.boolean().optional() }) },
  browser_submit: {
    risk: 'risky',
    description: 'Click a final button that sends, books, buys, posts or deletes. The person must approve first, so describe it plainly.',
    input: z.object({
      ref,
      action: z.string().describe('Short title, e.g. "Book table"'),
      summary: z.string().describe('One sentence: what will happen'),
      details: z.array(z.string()).describe('Facts the person needs: time, price, cancellation, who gets notified'),
    }),
  },
  files_read: { risk: 'read', description: 'Read a text file from /workspace on the cloud computer.', input: z.object({ path: z.string() }) },
  files_write: { risk: 'write', description: 'Write a text file in /workspace on the cloud computer.', input: z.object({ path: z.string(), content: z.string() }) },
  host_list: { risk: 'read', description: 'List a folder on the person’s own computer. Only the folders listed in your instructions are allowed.', input: z.object({ path: z.string().describe('Full path, e.g. ~/Desktop') }) },
  host_mkdir: { risk: 'write', description: 'Make a folder on the person’s own computer, inside an allowed folder.', input: z.object({ path: z.string() }) },
  host_move: { risk: 'write', description: 'Move or rename a file or folder on the person’s own computer, within the allowed folders. If "to" is a folder, the item goes inside it. Never overwrites.', input: z.object({ from: z.string(), to: z.string() }) },
  host_delete: { risk: 'risky', description: 'Move a file or folder on the person’s own computer to the Trash (Recycle Bin on Windows). The person must approve first.', input: z.object({ path: z.string() }) },
  desktop_arrange: { risk: 'write', description: 'Sort the icons on the person’s desktop and keep them arranged (macOS and Windows). by=off stops keeping them arranged. Needs the desktop folder in your allowed folders.', input: z.object({ by: z.enum(['name', 'kind', 'date', 'size', 'off']) }) },
  widget_set: {
    risk: 'write',
    description: 'Create or update a widget on the person’s Board: a small card you keep current, e.g. a watched price or today’s errands. Same title updates the same widget.',
    input: z.object({ title: z.string().min(1).max(60), value: z.string().max(80).optional().describe('Headline, e.g. "€42.90"'), lines: z.array(z.string().max(120)).max(8).optional().describe('Short lines under the headline') }),
  },
  widget_remove: { risk: 'write', description: 'Remove one of your widgets from the person’s Board, by title.', input: z.object({ title: z.string() }) },
  skill_load: { risk: 'read', description: 'Load the full instructions of one of your skills before following it.', input: z.object({ name: z.string() }) },
  memory_save: { risk: 'write', description: 'Remember a lasting fact about the person (preference, person, place). Never secrets.', input: z.object({ fact: z.string() }) },
  memory_forget: { risk: 'write', description: 'Forget a remembered fact by its id, when the person asks.', input: z.object({ id: z.number().int() }) },
  ask_bot: {
    risk: 'read',
    description: 'Hand one task to another of the person’s bots and wait for its answer. Only the main bot has this.',
    input: z.object({ bot: z.string().describe('The other bot’s name'), task: z.string().describe('The task, complete enough to do without asking back') }),
  },
  vault_login: {
    risk: 'write',
    description: 'Sign in on the open page with the login the person saved in 1Password for this site: fills username, password and one-time code fields. You never see them. Then click the sign-in button.',
    input: z.object({}),
  },
  request_takeover: { risk: 'read', description: 'Pause and hand the screen to the person: logins, 2FA codes, CAPTCHAs, payment.', input: z.object({ reason: z.string().describe('What the person should do, e.g. "Enter the code sent to your phone"') }) },
} as const satisfies Record<string, { risk: Risk; description: string; input: z.ZodObject }>

export type ToolName = keyof typeof TOOLS
export type Call = { toolCallId: string; toolName: string; input: unknown }

export type Gate =
  | { kind: 'run'; name: string; input: Record<string, any> }
  | { kind: 'approve'; name: string; input: Record<string, any>; action: string; summary: string; details: string[] }
  | { kind: 'takeover'; reason: string }
  | { kind: 'delegate'; bot: string; task: string }
  | { kind: 'reject'; error: string }

// The approval gate. Pure: risk comes from TOOLS or the connector list in mcp.ts, input is re-parsed (unknown keys such as "approved" are dropped).
// Remote (MCP) inputs are checked by their server; a risky one shows its exact inputs on the card.
export function gate(call: Call, mcp?: Map<string, McpTool>): Gate {
  const remote = mcp?.get(call.toolName)
  if (remote) {
    const input = call.input && typeof call.input === 'object' && !Array.isArray(call.input) ? (call.input as Record<string, any>) : null
    if (!input) return { kind: 'reject', error: `Bad input for ${call.toolName}: expected an object` }
    if (remote.risk === 'risky') return { kind: 'approve', name: call.toolName, input, ...mcpCard(call.toolName, input) }
    return { kind: 'run', name: call.toolName, input }
  }
  const def = Object.hasOwn(TOOLS, call.toolName) ? TOOLS[call.toolName as ToolName] : undefined
  if (!def) return { kind: 'reject', error: `Unknown tool ${call.toolName}` }
  const parsed = def.input.safeParse(call.input ?? {})
  if (!parsed.success) return { kind: 'reject', error: `Bad input for ${call.toolName}: ${parsed.error.issues.map((i) => i.message).join('; ')}` }
  const input = parsed.data as Record<string, any>
  const name = call.toolName as ToolName
  if (name === 'request_takeover') return { kind: 'takeover', reason: input.reason }
  if (name === 'ask_bot') return { kind: 'delegate', bot: input.bot, task: input.task }
  if (name === 'host_delete')
    return { kind: 'approve', name, input, action: `Move to ${TRASH}`, summary: `Move ${input.path} to the ${TRASH}. You can put it back from there.`, details: [input.path] }
  if (def.risk === 'risky')
    return { kind: 'approve', name, input, action: input.action || name, summary: input.summary || 'The bot wants to take a final action.', details: input.details ?? [] }
  return { kind: 'run', name, input }
}

// Tool definitions for the model. No execute: the loop runs calls itself so the gate sits in between.
// helpers: the other bots, given only to the main bot outside a hand-off; without it ask_bot is left out.
// vault: the bot may use the person's 1Password logins; without it vault_login is left out.
// host: the bot has folders on the person's computer (desktop app); without it the host_ tools are left out.
export const toolSet = (mcp?: Map<string, McpTool>, helpers?: { name: string; job: string }[], vault = false, host = false): ToolSet => ({
  ...Object.fromEntries(Object.entries(TOOLS).filter(([n]) => (n !== 'ask_bot' || helpers?.length) && (n !== 'vault_login' || vault) && (!(n.startsWith('host_') || n === 'desktop_arrange') || host)).map(([n, d]) => [n, tool({
    description: n === 'ask_bot' ? `${d.description} Bots:\n${helpers!.map((h) => `- ${h.name}: ${h.job || 'general errands'}`).join('\n')}` : d.description,
    inputSchema: d.input as z.ZodType<Record<string, unknown>>,
  })])),
  ...Object.fromEntries([...(mcp ?? [])].map(([n, t]) => [n, tool({ description: t.description, inputSchema: jsonSchema(t.inputSchema as any) })])),
})

// Plain-language step label for the chat.
export function label(name: string, input: Record<string, any>): string {
  switch (name) {
    case 'browser_open': return `Open ${input.url}`
    case 'browser_read': return input.screenshot ? 'Look at the page' : 'Read the page'
    case 'browser_click': return `Click [${input.ref}]`
    case 'browser_type': return input.enter ? `Search for “${input.text}”` : `Type into [${input.ref}]`
    case 'browser_submit': return `${input.action} (approved)`
    case 'files_read': return `Read ${input.path}`
    case 'files_write': return `Write ${input.path}`
    case 'host_list': return `Look in ${input.path}`
    case 'host_mkdir': return `Make folder ${input.path}`
    case 'host_move': return `Move ${input.from} to ${input.to}`
    case 'host_delete': return `Move ${input.path} to the ${TRASH} (approved)`
    case 'desktop_arrange': return input.by === 'off' ? 'Stop keeping the desktop arranged' : `Sort the desktop by ${input.by}`
    case 'widget_set': return `Update widget “${input.title}”`
    case 'widget_remove': return `Remove widget “${input.title}”`
    case 'skill_load': return `Load skill ${input.name}`
    case 'memory_save': return `Remember: ${input.fact}`
    case 'memory_forget': return `Forget fact ${input.id}`
    case 'ask_bot': return `Asked ${input.bot}: ${input.task}`
    case 'vault_login': return 'Sign in with 1Password'
    default: return name.replaceAll('_', ' ').replace(/^gmail/, 'Gmail:').replace(/^calendar/, 'Calendar:')
  }
}

export const toolGroup = (name: string) => name.split('_')[0]!

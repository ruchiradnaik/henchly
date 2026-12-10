// A scripted stand-in for Ollama's /api/chat, so the e2e test drives the real stack with a predictable model.
import http from 'node:http'

type Msg = { role: string; content: string; tool_calls?: unknown[] }
type Reply = { text: string } | { tool: string; args: Record<string, unknown> }

// Picks the next reply from the latest user message and how many tool results came back since it.
export function script(messages: Msg[]): Reply {
  const lastUser = messages.map((m) => m.role).lastIndexOf('user')
  const task = messages[lastUser]?.content ?? ''
  const n = messages.slice(lastUser).filter((m) => m.role === 'tool').length
  const system = messages.find((m) => m.role === 'system')?.content ?? ''
  if (task.includes('E2E booking')) {
    return [
      { tool: 'skill_load', args: { name: 'restaurant-booking' } },
      { tool: 'memory_save', args: { fact: 'Prefers quiet tables' } },
      { tool: 'browser_submit', args: { ref: 1, action: 'Book table', summary: 'Test Bistro, Friday 20:00, 2 people.', details: ['Free cancellation until Thursday'], approved: true } },
    ][n] ?? { text: 'Okay, nothing was booked.' }
  }
  if (task.includes('E2E login')) return n === 0 ? { tool: 'request_takeover', args: { reason: 'Enter the 2FA code from your phone' } } : { text: 'Thanks, I am signed in now.' }
  if (task.includes('remember')) return { text: system.includes('Prefers quiet tables') ? 'You prefer quiet tables.' : 'I do not remember anything yet.' }
  return { text: 'Hello from the fake model.' }
}

export function startFakeOllama(port: number) {
  const server = http.createServer(async (req, res) => {
    let body = ''
    for await (const c of req) body += c
    const reply = req.url?.endsWith('/chat') ? script(JSON.parse(body).messages) : { text: 'OK' }
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({
      model: 'mock', created_at: new Date().toISOString(), done: true, done_reason: 'stop', prompt_eval_count: 10, eval_count: 5,
      message: 'tool' in reply
        ? { role: 'assistant', content: '', tool_calls: [{ function: { name: reply.tool, arguments: reply.args } }] }
        : { role: 'assistant', content: reply.text },
    }))
  })
  return new Promise<http.Server>((resolve) => server.listen(port, '0.0.0.0', () => resolve(server)))
}

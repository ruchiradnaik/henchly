import { startFakeOllama } from './fake-ollama'

export default async function () {
  const server = await startFakeOllama(Number(process.env.FAKE_OLLAMA_PORT ?? 11500))
  // The stack is up but the API may still be migrating.
  const base = process.env.E2E_BASE_URL ?? 'http://localhost:5185'
  for (let i = 0; i < 60; i++) {
    if (await fetch(`${base}/api/login-options`).then((r) => r.ok, () => false)) break
    await new Promise((r) => setTimeout(r, 1000))
  }
  return () => new Promise<void>((r) => server.close(() => r()))
}

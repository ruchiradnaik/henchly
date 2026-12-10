import { test, expect, type Page } from '@playwright/test'

// The worker reaches the fake model through this address (host.docker.internal when the worker runs in Docker).
const FAKE_MODEL = process.env.FAKE_OLLAMA_URL ?? 'http://host.docker.internal:11500/api'
const SECRET = 'sk-ant-e2e-NEVER-SHOWN-1234567890'

async function send(page: Page, text: string) {
  const box = page.getByRole('textbox', { name: /^Message/ })
  await box.fill(text)
  await box.press('Enter')
}

test.describe.configure({ mode: 'serial' })

test('owner signs up, creates a bot and runs an errand through approval, takeover and memory', async ({ page }) => {
  await page.goto('/app/')
  await page.getByRole('button', { name: /Create the owner account/ }).click()
  await page.getByLabel('Name').fill('E2E Owner')
  await page.getByLabel('Email').fill('e2e@example.test')
  await page.getByLabel('Password').fill('correct-horse-battery')
  await page.getByRole('button', { name: 'Create account' }).click()

  // Create a bot on the fake Ollama model with the booking skill.
  await page.getByRole('button', { name: 'New bot' }).first().click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Name').fill('Errands')
  await dialog.getByLabel('Provider').selectOption('ollama')
  await dialog.getByLabel('Model').fill('mock')
  await dialog.getByLabel('Ollama URL').fill(FAKE_MODEL)
  await dialog.getByRole('checkbox', { name: /restaurant-booking/ }).check()
  await dialog.getByRole('button', { name: 'Create bot' }).click()
  await expect(dialog).toBeHidden()

  // 1. Every tool call shows as a step; the risky one waits for approval even though the model claimed approval.
  await send(page, 'E2E booking: a quiet table for 2 on Friday at 20:00')
  await expect(page.getByText('Load skill restaurant-booking')).toBeVisible()
  await expect(page.getByText('Remember: Prefers quiet tables')).toBeVisible()
  const card = page.getByRole('listitem').filter({ has: page.getByRole('heading', { name: 'Book table' }) })
  await expect(card.getByText('Test Bistro, Friday 20:00, 2 people.')).toBeVisible()
  await expect(card.getByText('Free cancellation until Thursday')).toBeVisible()
  await card.getByRole('button', { name: 'Deny' }).click()
  await expect(page.getByText('Okay, nothing was booked.')).toBeVisible()
  await expect(card.getByText('Denied')).toBeVisible()

  // 2. Takeover: the live screen opens, the run waits, hand back resumes it.
  await send(page, 'E2E login to my bank')
  await expect(page.getByRole('heading', { name: 'Take over the screen' })).toBeVisible()
  await expect(page.locator('iframe[title^="Live screen"]')).toBeVisible()
  await page.getByRole('button', { name: /^Hand back to/ }).click()
  await expect(page.getByText('Thanks, I am signed in now.')).toBeVisible()

  // 3. Memory saved in one conversation is used in a later one.
  await send(page, 'What do you remember about me?')
  await expect(page.getByText('You prefer quiet tables.')).toBeVisible()
})

test('API keys never come back from the API', async ({ page }) => {
  await page.goto('/app/')
  await page.getByLabel('Email').fill('e2e@example.test')
  await page.getByLabel('Password').fill('correct-horse-battery')
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.getByRole('button', { name: 'New bot' }).first()).toBeVisible()

  const created = await page.request.post('/api/bots', { data: { name: 'Keyed', provider: 'anthropic', model: 'claude-haiku-5-5', apiKey: SECRET } })
  expect(created.ok()).toBeTruthy()
  const bodies = [await created.text(), await (await page.request.get('/api/bots')).text()]
  for (const b of bodies) expect(b).not.toContain(SECRET)
  expect(JSON.parse(bodies[1]!).find((b: { name: string }) => b.name === 'Keyed')).toMatchObject({ hasKey: true })
})

test('signed-out requests are refused', async ({ request }) => {
  expect((await request.get('/api/bots')).status()).toBe(401)
})

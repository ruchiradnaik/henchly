import { defineConfig } from '@playwright/test'

// Runs against a fresh stack: pnpm test:e2e at the repo root starts one.
export default defineConfig({
  testDir: 'e2e',
  globalSetup: './e2e/global-setup.ts',
  timeout: 90_000,
  expect: { timeout: 30_000 },
  use: { baseURL: process.env.E2E_BASE_URL ?? 'http://localhost:5185', viewport: { width: 1400, height: 900 } },
})

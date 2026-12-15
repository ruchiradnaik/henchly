import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// Tauri mobile loads the dev server from the phone, so it listens on the network (TAURI_DEV_HOST) in dev.
const host = process.env.TAURI_DEV_HOST
export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  server: { port: 5174, strictPort: true, host: host || false, hmr: host ? { protocol: 'ws', host, port: 5175 } : undefined },
  test: { environment: 'happy-dom' },
} as any)

import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { resolve } from 'node:path'

// PAGES_BASE (e.g. /henchly/) builds only the static landing page for GitHub Pages; the app needs the API.
const pages = process.env.PAGES_BASE

export default defineConfig({
  base: pages ?? '/',
  plugins: [react()],
  server: { port: 5173, proxy: { '/api': process.env.API_URL ?? 'http://localhost:8787' } },
  build: { rollupOptions: { input: pages ? { site: resolve(__dirname, 'index.html') } : { site: resolve(__dirname, 'index.html'), app: resolve(__dirname, 'app/index.html') } } },
})

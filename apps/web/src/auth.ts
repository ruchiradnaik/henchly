import { createAuthClient } from 'better-auth/react'

// Same origin as the app; Vite proxies /api to the server.
export const authClient = createAuthClient({ basePath: '/api/auth' })

import { defineConfig } from '@playwright/test'

const PORT = 4183

export default defineConfig({
  testDir: 'e2e',
  fullyParallel: true,
  workers: process.env.CI ? 2 : 4,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  timeout: 20_000,
  reporter: process.env.CI ? [['list'], ['github']] : 'list',
  use: {
    baseURL: `http://localhost:${PORT}/`,
    channel: 'chrome',
    actionTimeout: 6_000,
    trace: 'retain-on-failure',
    // The offline test opts back in; elsewhere a worker would bypass the fake Drive routes.
    serviceWorkers: 'block',
  },
  webServer: {
    command: `npx vite build --outDir dist-e2e && npx vite preview --outDir dist-e2e --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}/`,
    env: { VITE_GOOGLE_CLIENT_ID: 'fake-client-for-tests' },
    reuseExistingServer: false,
  },
})

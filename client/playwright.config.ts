import { defineConfig, devices } from '@playwright/test';

const inCi = process.env.CI === 'true';

/**
 * End-to-end tests run against the production build served by `vite preview`,
 * which sends the production CSP (config/security-headers.ts). A policy that
 * breaks the app therefore fails here.
 */
export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  forbidOnly: inCi,
  retries: inCi ? 1 : 0,
  reporter: inCi ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: 'http://localhost:4173',
    trace: 'retain-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: 'npm run build && npm run preview',
    url: 'http://localhost:4173',
    reuseExistingServer: !inCi,
    timeout: 120_000,
  },
});

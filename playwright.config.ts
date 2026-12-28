import { defineConfig, devices } from '@playwright/test';
import { config, PORT } from './e2e/support/config.ts';

// Local runs never retry, so a flaky test shows up instead of being masked.
export default defineConfig({
  testDir: './e2e/tests',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  timeout: 45_000,
  expect: { timeout: 10_000 },
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: config.baseUrl,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  // Serves dist/, so build first (npm run test:e2e does)
  webServer: process.env.BASE_URL ? undefined : {
    command: 'node server/server.ts',
    url: `${config.baseUrl}/api/health`,
    env: {
      PORT: String(PORT),
      DATABASE_PATH: ':memory:',
      CREATE_LIMIT_PER_MINUTE: '100000', // every test creates its own users and polls from one address
    },
  },
});

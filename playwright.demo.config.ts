import { defineConfig } from '@playwright/test';

/** Records the demo video (demo/record-demo.spec.ts). Separate from the test suite: `npm run demo`. */
export default defineConfig({
  testDir: './demo',
  timeout: 30 * 60_000,
  expect: { timeout: 15_000 },
  workers: 1,
  retries: 0,
  reporter: [['list']],
  outputDir: 'test-results/demo',
  use: { trace: 'retain-on-failure', screenshot: 'only-on-failure' },
  webServer: {
    command: 'node e2e/server.mjs',
    url: 'http://127.0.0.1:4517/health',
    reuseExistingServer: true,
    timeout: 20_000,
  },
});

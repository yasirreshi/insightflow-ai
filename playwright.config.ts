import { defineConfig } from '@playwright/test';

/**
 * E2E tests load the unpacked e2e build (.output/chrome-mv3-e2e) into Playwright's Chromium.
 * They never contact chatgpt.com or claude.ai: those hosts are answered by local stubs (see e2e/harness.ts).
 */
export default defineConfig({
  testDir: './e2e',
  timeout: 120_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list'], ['json', { outputFile: 'reports/e2e-results.json' }], ['html', { open: 'never', outputFolder: 'reports/e2e-html' }]],
  outputDir: 'test-results',
  use: { trace: 'retain-on-failure', screenshot: 'only-on-failure' },
  webServer: {
    command: 'node e2e/server.mjs',
    url: 'http://127.0.0.1:4517/health',
    reuseExistingServer: true,
    timeout: 20_000,
  },
});

// Renders the InsightFlow logo SVG to PNG icons with Playwright's Chromium.
import { chromium } from '@playwright/test';
import { mkdirSync } from 'node:fs';

const svg = (size) => `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 32 32">
<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#6366f1"/><stop offset="1" stop-color="#a855f7"/></linearGradient></defs>
<rect width="32" height="32" rx="8" fill="url(#g)"/>
<path d="M8 21c3-6 6-6 8-2s5 4 8-2" fill="none" stroke="#fff" stroke-width="2.6" stroke-linecap="round"/>
<circle cx="10.5" cy="10.5" r="2.2" fill="#fff"/></svg>`;

mkdirSync('public/icons', { recursive: true });
const browser = await chromium.launch();
const page = await browser.newPage();
for (const size of [16, 32, 48, 128]) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<html><body style="margin:0;background:transparent">${svg(size)}</body></html>`);
  await page.locator('svg').screenshot({ path: `public/icons/${size}.png`, omitBackground: true });
}
await browser.close();
console.log('icons written');

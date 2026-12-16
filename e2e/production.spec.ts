import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expectTabOpened, FIXTURES, handoffJobId, launch, openSite, PROD_EXT_DIR, readClipboard, reply, showSourcePicker, type Harness } from './harness';

/**
 * The production build exactly as users install it (.output/chrome-mv3). It has no host
 * permissions, so these tests also prove that InsightFlow cannot read a page without the user's
 * gesture (toolbar button, shortcut or context menu → activeTab).
 */

let h: Harness;
test.beforeEach(async () => {
  h = await launch(undefined, { extDir: PROD_EXT_DIR });
});
test.afterEach(async () => {
  await h?.context.close();
});

test('manifest has least-privilege permissions and no host permissions', async () => {
  const m = await h.sw.evaluate(() => chrome.runtime.getManifest());
  expect(m.host_permissions ?? []).toEqual([]);
  expect([...(m.permissions ?? [])].sort()).toEqual(['activeTab', 'contextMenus', 'scripting', 'sidePanel', 'storage', 'unlimitedStorage']);
  expect(m.optional_host_permissions).toEqual(['https://*/*', 'http://*/*']);
});

test('without a user gesture the page cannot be read, and the panel explains how to grant access', async () => {
  const site = await openSite(h, 'article.html');
  await site.bringToFront();
  // Without "tabs" or host permissions the extension can see the tab id, but not its URL or content.
  const tab = await h.sw.evaluate(async () => {
    const [t] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    return { id: t?.id ?? null, url: t?.url ?? null };
  });
  expect(tab.id).toBeTruthy();
  expect(tab.url).toBeNull();
  const panel = await h.context.newPage();
  await panel.setViewportSize({ width: 400, height: 900 });
  await panel.goto(`chrome-extension://${h.extensionId}/sidepanel.html?tab=${tab.id}`);
  await showSourcePicker(panel);
  await panel.getByTestId('extract-page').click();
  await expect(panel.getByTestId('extract-error')).toContainText('InsightFlow needs your go-ahead to read this tab');
});

test('pasted text → one click (copy & open) → import works in the production build', async () => {
  const panel = await h.context.newPage();
  await panel.setViewportSize({ width: 400, height: 900 });
  await panel.goto(`chrome-extension://${h.extensionId}/sidepanel.html`);
  await showSourcePicker(panel);
  await panel.getByTestId('paste-open').click();
  await panel.getByLabel('Title (optional)').fill('RAG in production (pasted)');
  const html = readFileSync(join(FIXTURES, 'site', 'article.html'), 'utf8');
  const text = html.replace(/<style[\s\S]*?<\/style>/g, '').replace(/<[^>]+>/g, '\n').replace(/\n{2,}/g, '\n\n');
  await panel.getByTestId('paste-text').fill(text);
  await panel.getByTestId('paste-submit').click();
  await expect(panel.getByTestId('doc-title')).toHaveText('RAG in production (pasted)');

  await panel.getByTestId('task-full-pack').click();
  await expectTabOpened(h, panel, 'https://chatgpt.com/');
  const id = await handoffJobId(panel);
  expect(await readClipboard(panel)).toContain(`<<<IF:BEGIN job=${id} task=full-pack>>>`);
  await panel.getByTestId(`import-text-${id}`).fill(reply('chatgpt-full-pack.txt', id));
  await panel.getByTestId(`import-btn-${id}`).click();
  await expect(panel.getByText(/Imported 11 sections/)).toBeVisible();
  for (const tab of ['summary', 'analysis', 'linkedin', 'x', 'visuals']) {
    await panel.getByTestId(`tab-${tab}`).click();
    await expect(panel.getByRole('tabpanel').locator('article').first()).toBeVisible();
  }
  await expect(panel.getByTestId('mermaid-svg').first().locator('svg')).toBeVisible();
});

test('PDF import works in the production build (bundled PDF.js worker, fonts and cMaps)', async () => {
  const panel = await h.context.newPage();
  await panel.setViewportSize({ width: 400, height: 900 });
  await panel.goto(`chrome-extension://${h.extensionId}/sidepanel.html`);
  await showSourcePicker(panel);
  await panel.getByTestId('pdf-input').setInputFiles(join(FIXTURES, 'pdf', 'paper-2col.pdf'));
  await expect(panel.getByText('3 pages')).toBeVisible({ timeout: 60_000 });
  await panel.getByTestId('tab-source').click();
  expect(await panel.getByTestId('source-text').inputValue()).toContain('INTRO-START');
});

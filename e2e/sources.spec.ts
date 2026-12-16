import { test, expect, type Page } from '@playwright/test';
import { extractArticle, launch, openPanel, openSite, showSourcePicker, SITE, type Harness } from './harness';

/** Extraction in real Chromium (real layout, so hidden/off-screen checks run against computed styles). */

// Each test gets a fresh browser profile, so documents and outputs never leak between tests.
let h: Harness;
test.beforeEach(async () => {
  h = await launch();
});
test.afterEach(async () => {
  await h?.context.close();
});

async function extract(url: string): Promise<Page> {
  const site = await openSite(h, url);
  const panel = await openPanel(h, site);
  await showSourcePicker(panel);
  await panel.getByTestId('extract-page').click();
  await expect(panel.getByTestId('extract-running')).toHaveCount(0);
  await expect(panel.getByTestId('doc-title')).toBeVisible();
  await panel.getByTestId('tab-source').click();
  return panel;
}

test('LinkedIn post: adapter extracts author, post and comments', async () => {
  const panel = await extract('https://www.linkedin.com/posts/jordan-okafor_cloud-costs-activity-7300000000000000001');
  await expect(panel.getByTestId('doc-title')).toContainText('Jordan Okafor on LinkedIn');
  await expect(panel.getByText('LinkedIn', { exact: true }).first()).toBeVisible();
  const text = await panel.getByTestId('source-text').inputValue();
  expect(text).toContain('We cut our cloud bill by 38% in one quarter.');
  expect(text).toContain('Mei Chen');
  expect(text).toContain('💡');
  expect(text).not.toContain('View Jordan Okafor’s profile');
});

test('X thread: author posts in order, replies separated, unknown layout falls back with a warning', async () => {
  let panel = await extract('https://x.com/danaruiz_dev/status/1890000000000000001');
  await expect(panel.getByText('X post', { exact: true }).first()).toBeVisible();
  const text = await panel.getByTestId('source-text').inputValue();
  expect(text.indexOf('1/ Most teams')).toBeGreaterThanOrEqual(0);
  expect(text.indexOf('1/ Most teams')).toBeLessThan(text.indexOf('3/ Run the set'));
  expect(text).toContain('🧵');
  await expect(panel.getByTestId('extraction-warnings')).toContainText('Only posts currently loaded');

  panel = await extract('https://x.com/someone/status/1');
  await expect(panel.getByTestId('extraction-warnings')).toContainText('could not recognise this X page layout');
  expect(await panel.getByTestId('source-text').inputValue()).toContain('general extraction should still find this paragraph');
});

test('Reddit thread: post and nested comments', async () => {
  const panel = await extract('https://www.reddit.com/r/programming/comments/abc/is_rust_worth_it/');
  await expect(panel.getByTestId('doc-title')).toHaveText('Is Rust worth it for small backend services?');
  const text = await panel.getByTestId('source-text').inputValue();
  expect(text).toContain('the real pain is memory usage');
  expect(text).toContain('↳u/pragmatic_ops');
});

test('research paper page is recognised and offers the Research Pack', async () => {
  const panel = await extract(`${SITE}/paper.html`);
  await expect(panel.getByText('Research paper', { exact: true }).first()).toBeVisible();
  await expect(panel.getByTestId('task-research-pack')).toBeVisible();
});

test('selected text only', async () => {
  const site = await openSite(h, 'article.html');
  await site.evaluate(() => {
    const p = [...document.querySelectorAll('article p')].find((x) => x.textContent!.startsWith('After six months'))!;
    const r = document.createRange();
    r.selectNodeContents(p);
    getSelection()!.removeAllRanges();
    getSelection()!.addRange(r);
  });
  const selected = await site.evaluate(() => getSelection()!.toString().trim());
  const panel = await openPanel(h, site);
  await showSourcePicker(panel);
  await panel.getByTestId('extract-selection').click();
  await expect(panel.getByText('Selected text', { exact: true }).first()).toBeVisible();
  await panel.getByTestId('tab-source').click();
  expect((await panel.getByTestId('source-text').inputValue()).trim()).toBe(selected);
});

test('selection mode without a selection falls back to the whole page and says so', async () => {
  const site = await openSite(h, 'article.html');
  const panel = await openPanel(h, site);
  await showSourcePicker(panel);
  await panel.getByTestId('extract-selection').click();
  await expect(panel.getByTestId('doc-title')).toContainText('Retrieval-Augmented');
  await panel.getByTestId('tab-source').click();
  await expect(panel.getByTestId('extraction-warnings')).toContainText('No text was selected, so the whole page was extracted instead.');
});

test('short / paywalled page is extracted with honest warnings', async () => {
  const panel = await extract(`${SITE}/short.html`);
  const warnings = panel.getByTestId('extraction-warnings');
  await expect(warnings).toContainText('Only');
  await expect(warnings).toContainText('subscriber-only');
});

test('pasted text becomes a document', async () => {
  const panel = await openPanel(h);
  await showSourcePicker(panel);
  await panel.getByTestId('paste-open').click();
  await panel.getByLabel('Title (optional)').fill('Meeting notes');
  await panel.getByTestId('paste-text').fill('# Decisions\nWe will ship the beta on Friday.\n\n# Risks\nThe import step is untested on Safari.');
  await panel.getByTestId('paste-submit').click();
  await expect(panel.getByTestId('doc-title')).toHaveText('Meeting notes');
  await expect(panel.getByText('Pasted text', { exact: true }).first()).toBeVisible();
});

test('browser pages that extensions may not read give a clear message', async () => {
  const site = await h.context.newPage();
  await site.goto('chrome://version');
  await site.bringToFront();
  // Without the "tabs" permission the extension cannot see this tab's URL, but it can see its id.
  const id = await h.sw.evaluate(async () => (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0]?.id ?? null);
  expect(id).toBeTruthy();
  const panel = await h.context.newPage();
  await panel.goto(`chrome-extension://${h.extensionId}/sidepanel.html?tab=${id}`);
  await showSourcePicker(panel);
  await panel.getByTestId('extract-page').click();
  await expect(panel.getByTestId('extract-error')).toContainText(/Chrome does not allow extensions to read this kind of page|needs your go-ahead/);
});

test('re-capturing a page that changed offers the earlier copy', async () => {
  const { site, panel } = await extractArticle(h);
  await expect(panel.getByTestId('doc-title')).toBeVisible();
  await site.close();
  await panel.close();
  // Same URL, different content: serve a modified article.
  await h.context.route(`${SITE}/article.html`, async (route) => {
    const res = await route.fetch();
    const body = (await res.text()).replace('Top-3 retrieval accuracy', 'Top-3 retrieval accuracy (revised)');
    await route.fulfill({ response: res, body });
  });
  try {
    const { panel: again } = await extractArticle(h);
    await expect(again.getByTestId('duplicate-banner')).toContainText('This page changed since you captured it');
  } finally {
    await h.context.unroute(`${SITE}/article.html`);
  }
});

test('a PDF open in Chrome’s viewer can be read after granting that site', async () => {
  const site = await openSite(h, 'pdf/paper-2col.pdf');
  const panel = await openPanel(h, site);
  await showSourcePicker(panel);
  await panel.getByTestId('extract-page').click();
  // Chrome's PDF viewer is detected: the page itself has no text, so the panel offers to fetch the file.
  const err = panel.getByTestId('extract-error');
  await expect(err).toContainText(/PDF/);
  // "Read this PDF" asks Chrome for this one origin (already granted in the e2e build, so no prompt).
  await err.getByRole('button', { name: 'Read this PDF' }).click();
  await expect(panel.getByText('3 pages')).toBeVisible({ timeout: 30_000 });
  await panel.getByTestId('tab-source').click();
  expect(await panel.getByTestId('source-text').inputValue()).toContain('INTRO-START');
});

import { test, expect, type Page } from '@playwright/test';
import { join } from 'node:path';
import { extractArticle, handoffJobId, launch, reply, ROOT, type Harness } from './harness';

/**
 * Screenshots of the side-panel UI at side-panel widths (320 / 360 / 400 / 600 px) in light and dark mode.
 * These load the extension's own sidepanel.html in a tab sized like the panel; sidepanel.spec.ts
 * captures the real Chrome side panel. Every screen is also a responsive-layout check: nothing may
 * overflow horizontally except the tab strip, which scrolls by design.
 */

const DIR = join(ROOT, 'docs', 'screenshots', 'panel');

async function dismissToasts(panel: Page) {
  for (const b of await panel.getByRole('button', { name: 'Dismiss' }).all()) await b.click().catch(() => undefined);
  await expect(panel.getByRole('button', { name: 'Dismiss' })).toHaveCount(0);
}

async function noHorizontalOverflow(panel: Page) {
  const over = await panel.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(over, 'page must not scroll horizontally').toBeLessThanOrEqual(0);
}

async function populated(h: Harness, width: number): Promise<Page> {
  const { panel } = await extractArticle(h, 'article.html', width);
  await panel.getByTestId('task-full-pack').click();
  const id = await handoffJobId(panel);
  await panel.getByTestId(`import-text-${id}`).fill(reply('chatgpt-full-pack.txt', id));
  await panel.getByTestId(`import-btn-${id}`).click();
  await expect(panel.getByTestId('handoff')).toHaveCount(0);
  await dismissToasts(panel);
  return panel;
}

async function shot(panel: Page, name: string, tab?: string) {
  if (tab) {
    await panel.getByTestId(`tab-${tab}`).click();
    await panel.getByTestId(`tab-${tab}`).evaluate((el) => el.closest('[role=tablist]')!.scrollIntoView({ block: 'start' }));
    if (tab === 'visuals') await expect(panel.getByTestId('mermaid-svg').first().locator('svg')).toBeVisible();
  }
  await noHorizontalOverflow(panel);
  // animations: 'disabled' finishes CSS transitions (tab and button colours) before the capture.
  await panel.screenshot({ path: join(DIR, `${name}.png`), animations: 'disabled' });
}

for (const scheme of ['light', 'dark'] as const) {
  for (const width of [320, 360, 400, 600]) {
    test(`outputs at ${width}px, ${scheme}`, async () => {
      const h = await launch(undefined, { colorScheme: scheme });
      try {
        const panel = await populated(h, width);
        // Top of the panel: the "What do you want?" choices.
        await panel.evaluate(() => window.scrollTo(0, 0));
        await shot(panel, `${width}-${scheme}-start`);
        await shot(panel, `${width}-${scheme}-summary`, 'summary');
        await shot(panel, `${width}-${scheme}-x`, 'x');
        await shot(panel, `${width}-${scheme}-visuals`, 'visuals');
      } finally {
        await h.context.close();
      }
    });
  }
}

test('main screens at 400px (light)', async () => {
  const h = await launch();
  try {
    const { panel: first } = await extractArticle(h);
    await first.close();
    // Empty state.
    const empty = await h.context.newPage();
    await empty.setViewportSize({ width: 400, height: 900 });
    await empty.goto(`chrome-extension://${h.extensionId}/sidepanel.html`);
    await empty.getByTestId('change-source').click();
    await empty.getByText('Close this document').click();
    await shot(empty, '400-light-01-empty');
    await empty.close();

    const { panel } = await extractArticle(h);
    // Capturing the same article again reopens the library copy with a toast; clear it so it does not cover the screens.
    await dismissToasts(panel);
    await shot(panel, '400-light-02-workbench');
    await shot(panel, '400-light-03-source', 'source');
    await panel.getByText('Tone & style').click();
    await panel.getByText('Tone & style').scrollIntoViewIfNeeded();
    await panel.screenshot({ path: join(DIR, '400-light-04-controls.png'), fullPage: false, animations: 'disabled' });
    await panel.getByText('Tone & style').click();
    await panel.getByTestId('task-full-pack').click();
    await expect(panel.getByTestId('handoff')).toBeVisible();
    await shot(panel, '400-light-05-handoff');
    const id = await handoffJobId(panel);
    await panel.getByTestId(`import-text-${id}`).fill(reply('chatgpt-full-pack.txt', id));
    await panel.getByTestId(`import-btn-${id}`).click();
    // Wait for the import's own toast, then clear it, so it cannot appear over a later screenshot.
    await expect(panel.getByText('Imported 11 sections.')).toBeVisible();
    await dismissToasts(panel);
    await shot(panel, '400-light-06-analysis', 'analysis');
    await shot(panel, '400-light-07-linkedin', 'linkedin');
    await panel.getByTestId('open-library').click();
    // The article was captured twice; the second capture reopened the same library copy.
    await expect(panel.getByTestId('library-item')).toHaveCount(1);
    await expect(panel.getByTestId('library')).toContainText('1 document · stored only in this browser');
    await expect(panel.getByTestId('library-item')).toContainText('11 outputs');
    await shot(panel, '400-light-08-library');
    await panel.getByTestId('open-settings').click();
    await shot(panel, '400-light-09-settings');
  } finally {
    await h.context.close();
  }
});

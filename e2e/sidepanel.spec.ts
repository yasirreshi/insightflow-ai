import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expectTabOpened, freePort, launch, openRealSidePanel, openSite, readClipboard, reply, ROOT, tabIdOf, type CdpTarget, type Harness } from './harness';

/**
 * The real Chrome side panel (not the panel page in a tab). Input is sent as trusted mouse and
 * keyboard events through the DevTools protocol, so clipboard writes happen under a genuine user
 * gesture inside the side panel — the same conditions as a person clicking.
 */

const SHOTS = join(ROOT, 'docs', 'screenshots');

let h: Harness;
test.beforeAll(async () => {
  h = await launch(undefined, { debugPort: await freePort(), window: { width: 1280, height: 860 } });
});
test.afterAll(async () => {
  await h?.context.close();
});

async function dismissToasts(panel: CdpTarget) {
  await panel.evaluate(`document.querySelectorAll('button[aria-label="Dismiss"]').forEach((b) => b.click())`);
  await panel.waitFor(`!document.querySelector('button[aria-label="Dismiss"]')`);
}

async function captureViaToolbarFlow(panel: CdpTarget, tabId: number, mode: 'page' | 'selection') {
  // What the toolbar button / Alt+Shift+I / context menu do in background.ts after opening the panel:
  // record a pending capture for this window; the open panel picks it up and extracts the tab.
  await h.sw.evaluate(
    async ({ tabId, mode }) => {
      const t = await chrome.tabs.get(tabId);
      await chrome.storage.session.set({ pendingCapture: { tabId, windowId: t.windowId, mode, url: t.url, at: Date.now() } });
    },
    { tabId, mode },
  );
  void panel;
}

test('real side panel: toolbar capture → one trusted click copies & opens → import → outputs', async () => {
  const site = await openSite(h, 'article.html');
  const panel = await openRealSidePanel(h, site);
  try {
    const size = await panel.evaluate<{ w: number; h: number }>('({ w: innerWidth, h: innerHeight })');
    expect(size.w).toBeGreaterThanOrEqual(300);
    expect(size.w).toBeLessThanOrEqual(700);
    await panel.screenshot(join(SHOTS, 'sidepanel-01-empty.png'));

    await captureViaToolbarFlow(panel, await tabIdOf(h, site), 'page');
    await panel.waitFor(`document.querySelector('[data-testid=doc-title]')?.textContent.includes('Retrieval-Augmented Generation in Production')`);
    await panel.screenshot(join(SHOTS, 'sidepanel-02-extracted.png'));

    // One trusted click inside the real side panel → clipboard write + provider tab + guide.
    await panel.click('[data-testid=task-full-pack]');
    await panel.waitFor(`document.querySelector('[data-testid=handoff]')?.textContent.includes('Prompt copied and ChatGPT opened in a new tab.')`);
    const jobId = await panel.evaluate<string>(`document.querySelector('[data-testid=handoff] [title^="Job ID"]').textContent.trim()`);
    expect(jobId).toMatch(/^IF-[A-Z0-9]{6}$/);
    await panel.screenshot(join(SHOTS, 'sidepanel-03-handoff.png'));

    const reader = await h.context.newPage();
    await reader.goto(`chrome-extension://${h.extensionId}/sidepanel.html?reader=1`);
    await expectTabOpened(h, reader, 'https://chatgpt.com/');
    const prompt = await readClipboard(reader);
    expect(prompt).toContain(`<<<IF:BEGIN job=${jobId} task=full-pack>>>`);
    await reader.close();
    await site.bringToFront();

    // Paste the reply into the real panel's import box (trusted text input) and import it.
    await panel.insertText(`[data-testid="import-text-${jobId}"]`, reply('chatgpt-full-pack.txt', jobId));
    await panel.click(`[data-testid="import-btn-${jobId}"]`);
    await panel.waitFor(`!document.querySelector('[data-testid=handoff]') && document.querySelector('[data-testid="output-summary.thirty_second"]')`);
    await dismissToasts(panel);
    for (const [tab, testId] of [
      ['summary', 'output-summary.key_findings'],
      ['analysis', 'output-analysis.strengths'],
      ['linkedin', 'output-linkedin.post'],
      ['x', 'output-x.thread'],
      ['visuals', 'output-visual.concept_map'],
    ] as const) {
      await panel.click(`[data-testid=tab-${tab}]`);
      await panel.waitFor(`document.querySelector('[data-testid="${testId}"]')`);
      if (tab === 'visuals') await panel.waitFor(`document.querySelector('[data-testid=mermaid-svg] svg')`);
      await panel.evaluate(`document.querySelector('[data-testid=tab-${tab}]').scrollIntoView({ block: 'start' })`);
      await panel.screenshot(join(SHOTS, `sidepanel-04-${tab}.png`));
    }

    // Copy an output from the real side panel (trusted click → clipboard).
    await panel.click('[data-testid=tab-linkedin]');
    await panel.click('[data-testid="output-linkedin.post"] [data-testid=copy-output]');
    const reader2 = await h.context.newPage();
    await reader2.goto(`chrome-extension://${h.extensionId}/sidepanel.html?reader=2`);
    expect(await readClipboard(reader2)).toContain('The model was the easiest part.');
    await reader2.close();

    // Dark mode in the real panel.
    await dismissToasts(panel);
    const taskColour = `getComputedStyle(document.querySelector('[data-testid="task-quick"]')).backgroundColor`;
    const lightColour = await panel.evaluate<string>(taskColour);
    await panel.colorScheme('dark');
    expect(await panel.evaluate<string>(taskColour)).not.toBe(lightColour);
    await panel.click('[data-testid=tab-summary]');
    await panel.evaluate(`document.querySelector('[data-testid=tab-summary]').scrollIntoView({ block: 'start' })`);
    await panel.screenshot(join(SHOTS, 'sidepanel-05-summary-dark.png'));
    await panel.colorScheme('light');
    // Switching back restores the light styles completely.
    expect(await panel.evaluate<string>(taskColour)).toBe(lightColour);

    // A window-style view: the page and the real side panel, captured separately in this session and
    // placed side by side (headless Chrome has no visible window frame to capture in one shot).
    await panel.click('[data-testid=tab-summary]');
    await panel.evaluate(`window.scrollTo(0, 0)`);
    await panel.screenshot(join(SHOTS, 'sidepanel-06-top.png'));
    await site.bringToFront();
    const ph = await panel.evaluate<number>('innerHeight');
    await site.setViewportSize({ width: 900, height: ph });
    const pageShot = (await site.screenshot()).toString('base64');
    const panelShot = readFileSync(join(SHOTS, 'sidepanel-06-top.png')).toString('base64');
    const board = await h.context.newPage();
    await board.setViewportSize({ width: 900 + 1 + size.w, height: ph });
    await board.setContent(`<body style="margin:0;display:flex;background:#cbd5e1"><img src="data:image/png;base64,${pageShot}" style="display:block"><div style="width:1px;background:#94a3b8"></div><img src="data:image/png;base64,${panelShot}" style="display:block"></body>`);
    await board.screenshot({ path: join(SHOTS, 'window-composite.png') });
    await board.close();
  } finally {
    panel.close();
  }
});

test('real side panel: selected text via the context-menu flow', async () => {
  const site = await openSite(h, 'article.html');
  await site.evaluate(() => {
    const p = [...document.querySelectorAll('article p')].find((x) => x.textContent!.startsWith('After six months'))!;
    const r = document.createRange();
    r.selectNodeContents(p);
    getSelection()!.removeAllRanges();
    getSelection()!.addRange(r);
  });
  const panel = await openRealSidePanel(h, site);
  try {
    await captureViaToolbarFlow(panel, await tabIdOf(h, site), 'selection');
    await panel.waitFor(`[...document.querySelectorAll('span')].some((s) => s.textContent === 'Selected text')`);
    await panel.click('[data-testid=tab-source]');
    const text = await panel.evaluate<string>(`document.querySelector('[data-testid=source-text]').value`);
    expect(text).toContain('After six months, top-three retrieval accuracy rose from 61% to 87%');
    expect(text).not.toContain('Why we moved away from keyword search');
  } finally {
    panel.close();
  }
});

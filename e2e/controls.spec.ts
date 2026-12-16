import { test, expect, type Page } from '@playwright/test';
import { expectTabOpened, extractArticle, handoffJobId, launch, openPanel, pageTargetUrls, readClipboard, reply, SITE, writeClipboard, type Harness } from './harness';

/** "Every visible control must work": the controls not exercised by the other specs. */

let h: Harness;
test.beforeEach(async () => {
  h = await launch();
});
test.afterEach(async () => {
  await h?.context.close();
});

/** A Quick summary answer: the three summary sections of the recorded Full Pack reply. */
function quickReply(id: string): string {
  const parts = reply('chatgpt-full-pack.txt', id).split(/(?=<<<IF:SECTION )/);
  const keep = parts.filter((p) => /^<<<IF:SECTION summary\.(thirty_second|key_findings|takeaways)>>>/.test(p));
  return `<<<IF:BEGIN job=${id} task=quick>>>\n${keep.join('')}\n<<<IF:END job=${id}>>>`;
}

async function promptText(panel: Page): Promise<string> {
  await panel.getByTestId('show-prompt').click();
  return panel.getByTestId('prompt-text').inputValue();
}

test('tone & style controls and My Voice shape the prompt; Save as default persists; task options, Copy prompt, Copy & open again, Discard', async () => {
  const setup = await openPanel(h);
  await setup.getByTestId('open-settings').click();
  await setup.getByTestId('voice-description').fill('Direct, first person, short paragraphs.');
  await setup.getByLabel('Sample post 1').fill('Shipped our eval harness today. Boring work, big payoff.');
  await setup.getByTestId('settings-save').click();
  await expect(setup.getByText('Settings saved.')).toBeVisible();
  await setup.close();

  const { panel } = await extractArticle(h);
  await panel.getByText('Tone & style').click();
  await panel.getByLabel('Sentiment').selectOption('critical');
  await panel.getByLabel('Audience').selectOption('engineers');
  await panel.getByLabel('Writing style').selectOption('my-voice');
  await panel.getByLabel('Emoji').selectOption('minimal');
  await panel.getByRole('button', { name: 'Save as default' }).click();

  // The options button next to "LinkedIn post" picks another format; running it copies and opens in one go.
  await panel.getByTestId('task-options-linkedin').click();
  await panel.getByRole('radiogroup', { name: 'LinkedIn format' }).getByRole('radio', { name: 'Comment' }).click();
  await panel.getByLabel('What are you replying to? (optional)').fill('Great write-up, but is RAG overrated?');
  await panel.getByTestId('task-options-run').click();
  await expectTabOpened(h, panel, 'https://chatgpt.com/');
  await expect(panel.getByRole('dialog', { name: 'LinkedIn comment · ChatGPT' })).toBeVisible();
  const prompt = await promptText(panel);
  expect((await readClipboard(panel)).replace(/\r\n/g, '\n')).toBe(prompt);
  expect(prompt).toContain('<<<IF:SECTION linkedin.comment>>>');
  expect(prompt).toContain('- Sentiment: critical');
  expect(prompt).toContain('- Audience: software engineers');
  expect(prompt).toContain("- Writing style: the user's own voice");
  expect(prompt).toContain('- Emoji: at most one or two emoji');
  expect(prompt).toContain('Direct, first person, short paragraphs.');
  expect(prompt).toContain('Shipped our eval harness today.');
  expect(prompt).toContain('Great write-up, but is RAG overrated?');

  // "Copy prompt" copies it again (Windows' clipboard reports CRLF line ends).
  await writeClipboard(panel, 'something else');
  await panel.getByTestId('copy-prompt').click();
  expect((await readClipboard(panel)).replace(/\r\n/g, '\n')).toBe(prompt);
  // The guide re-renders after the copy; focus stays on the clicked button instead of jumping back.
  expect(await panel.evaluate(() => document.activeElement?.getAttribute('data-testid'))).toBe('copy-prompt');
  // "Copy & open again" copies and opens one more ChatGPT tab.
  const tabsBefore = (await pageTargetUrls(h, panel)).filter((u) => u.startsWith('https://chatgpt.com/')).length;
  await writeClipboard(panel, 'something else');
  await panel.getByTestId('copy-open').click();
  await expect.poll(async () => (await pageTargetUrls(h, panel)).filter((u) => u.startsWith('https://chatgpt.com/')).length).toBe(tabsBefore + 1);
  expect((await readClipboard(panel)).replace(/\r\n/g, '\n')).toBe(prompt);
  const jobId = await handoffJobId(panel);
  await panel.keyboard.press('Escape');

  // Discard the waiting job.
  await expect(panel.getByTestId(`job-${jobId}`)).toBeVisible();
  await panel.getByRole('button', { name: `Discard job ${jobId}` }).click();
  await expect(panel.getByTestId(`job-${jobId}`)).toHaveCount(0);

  // Saved defaults survive a reload of the panel.
  await panel.reload();
  await expect(panel.getByText('Critical · Engineers · My Voice · medium')).toBeVisible();
});

test('pasting text that is not an answer puts it in the box to check instead of importing it', async () => {
  const { panel } = await extractArticle(h);
  await panel.getByTestId('task-quick').click();
  const sheet = panel.getByTestId('handoff');
  await expect(sheet).toContainText('Prompt copied');
  const id = await handoffJobId(panel);
  await writeClipboard(panel, 'Some unrelated text without any InsightFlow markers.');
  await sheet.getByText('Click anywhere in this panel, then press').click();
  await panel.keyboard.press('Control+V');
  await expect(panel.getByTestId(`import-text-${id}`)).toHaveValue('Some unrelated text without any InsightFlow markers.');
  await expect(panel.getByTestId(`import-text-${id}`)).toBeFocused();
  await expect(sheet).toBeVisible();
  await expect(panel.getByTestId('tab-summary')).toHaveCount(0);
});

test('extracted text can be edited before sending, and reverted', async () => {
  const { panel } = await extractArticle(h);
  await panel.getByTestId('tab-source').click();
  await panel.getByTestId('edit-source').click();
  const box = panel.getByTestId('source-text');
  await box.fill(`EDITED-MARKER ${await box.inputValue()}`);
  await panel.getByTestId('save-source').click();
  await expect(panel.getByText(/· edited/)).toBeVisible();
  await panel.getByTestId('task-summarise').click();
  expect(await promptText(panel)).toContain('EDITED-MARKER');
  await panel.keyboard.press('Escape');
  await panel.getByRole('button', { name: 'Revert' }).click();
  await expect(panel.getByText(/· edited/)).toHaveCount(0);
  expect(await panel.getByTestId('source-text').inputValue()).not.toContain('EDITED-MARKER');
});

test('re-capturing: identical page reopens the copy with its outputs ("Use fresh copy" works); changed page offers the earlier copy', async () => {
  const { site, panel } = await extractArticle(h);
  await panel.getByTestId('task-full-pack').click();
  const id = await handoffJobId(panel);
  await panel.getByTestId(`import-text-${id}`).fill(reply('chatgpt-full-pack.txt', id));
  await panel.getByTestId(`import-btn-${id}`).click();
  await expect(panel.getByTestId('handoff')).toHaveCount(0);
  await panel.close();

  // Same content again → reopened with outputs; "Use fresh copy" starts a new, empty document.
  const panel2 = await openPanel(h, site);
  await panel2.getByTestId('change-source').click();
  await panel2.getByTestId('extract-page').click();
  await expect(panel2.getByText('You already captured this — reopened it with 11 saved outputs.')).toBeVisible();
  await expect(panel2.getByTestId('tab-summary')).toContainText('3');
  await panel2.getByRole('button', { name: 'Use fresh copy' }).click();
  // The fresh copy has no results yet, so only the source text tab is shown.
  await expect(panel2.getByTestId('tab-summary')).toHaveCount(0);
  await expect(panel2.getByTestId('tab-source')).toBeVisible();
  await panel2.close();
  await site.close();

  // Changed content → banner → "Open earlier copy" returns to the copy with outputs.
  await h.context.route(`${SITE}/article.html`, async (route) => {
    const res = await route.fetch();
    await route.fulfill({ response: res, body: (await res.text()).replace('Eighteen months ago', 'Nineteen months ago') });
  });
  const { panel: panel3 } = await extractArticle(h);
  const banner = panel3.getByTestId('duplicate-banner');
  await expect(banner).toContainText('This page changed since you captured it');
  await banner.getByRole('button', { name: 'Open earlier copy' }).click();
  await expect(panel3.getByTestId('duplicate-banner')).toHaveCount(0);
  await expect(panel3.getByTestId('tab-summary')).toContainText('3');
});

test('diagram full-size toggle, diagram code copy, single thread post copy', async () => {
  const { panel } = await extractArticle(h);
  await panel.getByTestId('task-full-pack').click();
  const id = await handoffJobId(panel);
  await panel.getByTestId(`import-text-${id}`).fill(reply('chatgpt-full-pack.txt', id));
  await panel.getByTestId(`import-btn-${id}`).click();
  await expect(panel.getByTestId('handoff')).toHaveCount(0);

  await panel.getByTestId('tab-visuals').click();
  const card = panel.getByTestId('output-visual.concept_map');
  const svg = card.getByTestId('mermaid-svg').locator('svg');
  await expect(svg).toBeVisible();
  const fitWidth = (await svg.boundingBox())!.width;
  await card.getByTestId('mermaid-zoom').click();
  await expect(card.getByTestId('mermaid-zoom')).toHaveAttribute('aria-pressed', 'true');
  expect((await svg.boundingBox())!.width).toBeGreaterThan(fitWidth);
  await card.getByRole('button', { name: 'Code', exact: true }).click();
  expect(await readClipboard(panel)).toMatch(/^flowchart LR/);

  await panel.getByTestId('tab-x').click();
  await panel.getByRole('button', { name: 'Copy post 2' }).click();
  expect(await readClipboard(panel)).toMatch(/^2\/6 Results after six months/);
  // Turning numbering off removes the prefixes from what is shown and copied.
  await panel.getByText('Number posts').click();
  await panel.getByRole('button', { name: 'Copy post 2' }).click();
  expect(await readClipboard(panel)).toMatch(/^Results after six months/);
});

test('two requests at once: an answer goes to its own request even if another guide is open; the guide survives outside clicks; “Paste answer” reopens it', async () => {
  const { panel } = await extractArticle(h);
  await panel.getByTestId('task-quick').click();
  const sheet = panel.getByTestId('handoff');
  await expect(sheet).toContainText('Prompt copied');
  const quickId = await handoffJobId(panel);
  // Coming back from the ChatGPT tab, people click somewhere in the panel: that must not close the guide.
  await panel.mouse.click(5, 5);
  await expect(panel.getByRole('dialog', { name: 'Quick summary · ChatGPT' })).toBeVisible();
  await panel.keyboard.press('Escape');

  await panel.getByTestId('task-linkedin').click();
  await expect(panel.getByRole('dialog', { name: 'LinkedIn post · ChatGPT' })).toBeVisible();
  const linkedinId = await handoffJobId(panel);
  // The Quick summary answer arrives first and is pasted while the LinkedIn guide is open.
  await writeClipboard(panel, quickReply(quickId));
  await sheet.getByText('Click anywhere in this panel, then press').click();
  await panel.keyboard.press('Control+V');
  await expect(panel.getByText('Imported 3 sections into “Quick summary” (the answer you pasted belongs to that request).')).toBeVisible();
  await expect(panel.getByRole('dialog', { name: 'LinkedIn post · ChatGPT' })).toBeVisible();
  await panel.keyboard.press('Escape');
  await expect(panel.getByTestId('tab-summary')).toContainText('3');
  await expect(panel.getByTestId('tab-linkedin')).toHaveCount(0);
  await expect(panel.getByText('Waiting for answers (1)')).toBeVisible();

  // The waiting card's “Paste answer” brings the guide back, with its paste box ready.
  await panel.getByTestId(`paste-reply-${linkedinId}`).click();
  await expect(panel.getByRole('dialog', { name: 'LinkedIn post · ChatGPT' })).toBeVisible();
  await expect(panel.getByTestId(`import-text-${linkedinId}`)).toBeFocused();
});

test('the “to check” pill shows the warnings; once there are results the choices shrink so the results show on the first screen', async () => {
  const { panel } = await extractArticle(h, 'article.html', 380);
  await panel.setViewportSize({ width: 380, height: 800 });
  await panel.getByTestId('doc-notes').click();
  await expect(panel.getByTestId('tab-source')).toHaveAttribute('aria-selected', 'true');
  await expect(panel.getByTestId('extraction-warnings')).toBeInViewport();
  await panel.evaluate(() => window.scrollTo(0, 0));
  await expect(panel.getByTestId('task-quick')).toContainText('The gist in 30 seconds');

  await panel.getByTestId('task-quick').click();
  const id = await handoffJobId(panel);
  await panel.getByTestId(`import-text-${id}`).fill(quickReply(id));
  await panel.getByTestId(`import-btn-${id}`).click();
  await expect(panel.getByTestId('handoff')).toHaveCount(0);

  // Reopen the panel later: the results are on the first screen, under a compact set of choices.
  await panel.reload();
  await expect(panel.getByTestId('doc-title')).toBeVisible();
  await expect(panel.getByText('Do more with it')).toBeVisible();
  await expect(panel.getByTestId('task-quick')).not.toContainText('The gist in 30 seconds');
  await expect(panel.getByTestId('tab-summary')).toHaveAttribute('aria-selected', 'true');
  await expect(panel.getByTestId('output-summary.thirty_second')).toBeInViewport();
  // Answered requests are listed below the results, not above them.
  const card = (await panel.getByTestId('output-summary.thirty_second').boundingBox())!;
  const past = (await panel.getByTestId('imported-jobs').boundingBox())!;
  expect(past.y).toBeGreaterThan(card.y);
});

test('choosing a new source closes the “New source” drawer', async () => {
  const { panel } = await extractArticle(h);
  await panel.getByTestId('change-source').click();
  await expect(panel.getByTestId('change-source')).toHaveAttribute('aria-expanded', 'true');
  await panel.getByTestId('paste-open').click();
  await panel.getByLabel('Title (optional)').fill('Meeting notes');
  await panel.getByTestId('paste-text').fill('# Decisions\nWe will ship the beta on Friday.');
  await panel.getByTestId('paste-submit').click();
  await expect(panel.getByTestId('doc-title')).toHaveText('Meeting notes');
  await expect(panel.getByTestId('change-source')).toHaveAttribute('aria-expanded', 'false');
  await expect(panel.getByTestId('extract-page')).toHaveCount(0);
});

test('dark mode: hovered buttons keep readable text (“Everything at once”, the “to check” pill)', async () => {
  const { panel } = await extractArticle(h);
  await panel.emulateMedia({ colorScheme: 'dark' });
  /** WCAG contrast ratio between an element's text colour and its own background. */
  const contrast = (testId: string, textSelector: string) =>
    panel.evaluate(
      ([id, sel]) => {
        const el = document.querySelector<HTMLElement>(`[data-testid="${id}"]`)!;
        const text = (sel ? el.querySelector<HTMLElement>(sel) : el) ?? el;
        // Computed colours may be oklch(); a 1×1 canvas converts any CSS colour to sRGB.
        const cv = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
        const rgb = (c: string) => {
          cv.clearRect(0, 0, 1, 1);
          cv.fillStyle = c;
          cv.fillRect(0, 0, 1, 1);
          return [...cv.getImageData(0, 0, 1, 1).data.slice(0, 3)];
        };
        const lum = ([r, g, b]: number[]) => {
          const f = (v: number) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
          return 0.2126 * f(r!) + 0.7152 * f(g!) + 0.0722 * f(b!);
        };
        const a = lum(rgb(getComputedStyle(text).color));
        const b = lum(rgb(getComputedStyle(el).backgroundColor));
        return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
      },
      [testId, textSelector] as const,
    );
  for (const [id, sel] of [['task-full-pack', 'span span'], ['doc-notes', '']] as const) {
    await panel.getByTestId(id).hover();
    await expect.poll(() => contrast(id, sel), { message: `${id} text contrast while hovered` }).toBeGreaterThan(4.5);
  }
});

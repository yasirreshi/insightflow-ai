import { test, expect, type Page } from '@playwright/test';
import { join } from 'node:path';
import { FIXTURES, launch, openPanel, reply, showSourcePicker, type Harness } from './harness';

/** PDF import in the real extension: PDF.js worker, layout analysis, Parts and Attach modes. */

let h: Harness;
test.beforeEach(async () => {
  h = await launch();
});
test.afterEach(async () => {
  await h?.context.close();
});

async function importPdf(panel: Page, name: string) {
  await showSourcePicker(panel);
  await panel.getByTestId('pdf-input').setInputFiles(join(FIXTURES, 'pdf', name));
  await expect(panel.getByTestId('doc-title')).toBeVisible({ timeout: 60_000 });
}

test('two-column paper: reading order, page markers, warnings', async () => {
  const panel = await openPanel(h);
  await importPdf(panel, 'paper-2col.pdf');
  await expect(panel.getByText('3 pages')).toBeVisible();
  await expect(panel.getByText('Research paper (PDF)', { exact: true }).first()).toBeVisible();
  await panel.getByTestId('tab-source').click();
  const text = await panel.getByTestId('source-text').inputValue();
  const order = ['INTRO-START', 'INTRO-END', 'METHOD-START', 'METHOD-END', 'EXP-START', 'EXP-END', 'LIMIT-START', 'LIMIT-END'].map((m) => text.indexOf(m));
  expect(order.every((i) => i >= 0)).toBe(true);
  expect([...order].sort((a, b) => a - b)).toEqual(order);
  expect(text).toContain('low-resource translation tasks'); // hyphenation across lines repaired
  expect(text).toContain('[[Page 2]]');
  await expect(panel.getByTestId('extraction-warnings')).toContainText(/two-column/i);
  // PDFs can also be sent as an attachment.
  await expect(panel.getByRole('radiogroup', { name: 'Processing mode' }).getByRole('radio', { name: 'Attach' })).toBeVisible();
});

test('long PDF in Parts mode: every part covered, part replies imported, synthesis prompt built', async () => {
  const panel = await openPanel(h);
  // Lower the advisory ChatGPT budget so the document does not fit one prompt.
  await panel.getByTestId('open-settings').click();
  // The limits live under the collapsed “Advanced” section.
  await panel.getByTestId('settings-advanced').getByRole('button', { name: /Advanced/ }).click();
  await panel.getByTestId('budget-chatgpt-prompt').fill('12000');
  await panel.getByTestId('settings-save').click();
  await expect(panel.getByText('Settings saved.')).toBeVisible();
  await panel.getByTestId('open-settings').click();
  await expect(panel.getByTestId('settings')).toHaveCount(0);

  await importPdf(panel, 'long.pdf');
  await expect(panel.getByText('40 pages')).toBeVisible();
  await expect(panel.getByTestId('mode-picker')).toContainText('Too long for one message');
  await panel.getByTestId('tab-source').click();
  const docText = await panel.getByTestId('source-text').inputValue();
  const allMarks = new Set(docText.match(/MARK-\d+-\d+/g));
  expect(allMarks.size).toBeGreaterThan(100);

  await panel.getByRole('radiogroup', { name: 'Processing mode' }).getByRole('radio', { name: 'In parts' }).click();
  await panel.getByTestId('task-full-pack').click();
  const partsPanel = panel.getByTestId('parts-panel');
  await expect(partsPanel).toBeVisible();
  const n = await partsPanel.locator('[data-testid^="part-open-"]').count();
  expect(n).toBeGreaterThan(2);
  await expect(partsPanel).toContainText(`Everything in ${n} parts`);

  const seen = new Set<string>();
  for (let i = 1; i <= n; i++) {
    await panel.getByTestId(`part-open-${i}`).click();
    const sheet = panel.getByTestId('handoff');
    await expect(sheet).toBeVisible();
    const jobId = (await sheet.getByTitle('Job ID — the reply must contain it').textContent())!.trim();
    await sheet.getByTestId('show-prompt').click();
    const prompt = await sheet.getByTestId('prompt-text').inputValue();
    expect(prompt.length).toBeLessThanOrEqual(12000 * 1.05);
    for (const m of prompt.match(/MARK-\d+-\d+/g) ?? []) seen.add(m);
    await sheet.getByTestId(`import-text-${jobId}`).fill(reply('part.txt', jobId, { PART: String(i) }));
    await sheet.getByTestId(`import-btn-${jobId}`).click();
    await expect(panel.getByTestId('handoff')).toHaveCount(0);
    await expect(panel.getByTestId(`part-${i}`)).toContainText('imported');
  }
  // No silent truncation: the parts together contain every marker in the document.
  expect([...allMarks].filter((m) => !seen.has(m))).toEqual([]);

  await panel.getByTestId('synthesise').click();
  const sheet = panel.getByTestId('handoff');
  await expect(sheet).toBeVisible();
  await sheet.getByTestId('show-prompt').click();
  const synth = await sheet.getByTestId('prompt-text').inputValue();
  for (let i = 1; i <= n; i++) expect(synth).toContain(`Summary of part ${i}.`);
  // The part summaries themselves were routed to the Summary tab as "· part n" cards.
  await panel.keyboard.press('Escape');
  await panel.getByTestId('tab-summary').click();
  await expect(panel.getByTestId('output-part.summary@1')).toBeVisible();
});

test('scanned PDF: detected, switched to Attach mode, attach instructions shown', async () => {
  const panel = await openPanel(h);
  await importPdf(panel, 'scanned.pdf');
  await panel.getByTestId('tab-source').click();
  await expect(panel.getByTestId('extraction-warnings')).toContainText(/scanned|image/i);
  await expect(panel.getByRole('radiogroup', { name: 'Processing mode' }).getByRole('radio', { name: 'Attach PDF' })).toHaveAttribute('aria-checked', 'true');
  await panel.getByTestId('task-full-pack').click();
  await expect(panel.getByTestId('handoff')).toContainText('Also attach the PDF “scanned.pdf”');
});

test('a file that is not a PDF is refused with a message', async () => {
  const panel = await openPanel(h);
  await panel.getByTestId('pdf-input').setInputFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('hello') });
  await expect(panel.getByTestId('extract-error')).toContainText('is not a PDF file');
});

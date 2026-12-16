import { test, expect, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { extractArticle, handoffJobId, launch, openPanel, openSite, pageTargetUrls, reply, showSourcePicker, SITE, type Harness } from './harness';

/** Output workflows: refine, Mermaid fix-up and export, truncation + continuation, re-parse, threads, matching. */

// Each test gets a fresh browser profile, so documents and outputs never leak between tests.
let h: Harness;
test.beforeEach(async () => {
  h = await launch();
});
test.afterEach(async () => {
  await h?.context.close();
});

async function fullPack(panel: Page, mutate: (raw: string) => string = (r) => r): Promise<string> {
  await panel.getByTestId('task-full-pack').click();
  const id = await handoffJobId(panel);
  await panel.getByTestId(`import-text-${id}`).fill(mutate(reply('chatgpt-full-pack.txt', id)));
  await panel.getByTestId(`import-btn-${id}`).click();
  return id;
}

async function promptText(panel: Page): Promise<string> {
  await panel.getByTestId('show-prompt').click();
  return panel.getByTestId('prompt-text').inputValue();
}

test('refine in the same chat: the prompt names the output by type and content; the reply becomes a new version', async () => {
  const { panel } = await extractArticle(h);
  const fullPackId = await fullPack(panel);
  await expect(panel.getByTestId('handoff')).toHaveCount(0);
  await panel.getByTestId('tab-linkedin').click();
  const card = panel.getByTestId('output-linkedin.post');

  await card.getByTestId('refine-output').click();
  await panel.getByRole('button', { name: 'Make it shorter' }).click();
  await expect(panel.getByTestId('refine-instruction')).toHaveValue('Make it shorter');
  await panel.getByTestId('refine-run').click();
  await expect(panel.getByRole('dialog', { name: 'Refine · LinkedIn post · ChatGPT' })).toBeVisible();
  // Same chat: the prompt is copied but no new tab is opened; the guide says to go back to the chat.
  const sheet = panel.getByTestId('handoff');
  await expect(sheet).toContainText('Prompt copied.');
  await expect(sheet).not.toContainText('opened in a new tab');
  await expect(sheet).toContainText('Go back to your ChatGPT chat');
  // "Open ChatGPT" is offered in case that chat was closed.
  const chatTabs = async () => (await pageTargetUrls(h, panel)).filter((u) => u.startsWith('https://chatgpt.com/')).length;
  const before = await chatTabs();
  await sheet.getByRole('button', { name: 'Open ChatGPT', exact: true }).click();
  await expect.poll(chatTabs).toBe(before + 1);
  const id = await handoffJobId(panel);
  const prompt = await promptText(panel);
  expect(prompt).toContain('Revise an earlier output');
  expect(prompt).toContain('"LinkedIn post"');
  expect(prompt).toContain('That line from a team');
  expect(prompt).toContain('Make it shorter');
  expect(prompt).not.toContain(fullPackId); // never relies on the earlier job id
  expect(prompt).not.toContain('SOURCE_DOCUMENT'); // same chat: the source is not resent

  await panel.getByTestId(`import-text-${id}`).fill(`<<<IF:BEGIN job=${id} task=refine>>>\n<<<IF:SECTION linkedin.post>>>\nShorter: "The model was the easiest part." Build the eval set first.\n<<<IF:END job=${id}>>>`);
  await panel.getByTestId(`import-btn-${id}`).click();
  await expect(card).toContainText('Shorter: "The model was the easiest part."');
  await expect(card.getByTestId('history-open')).toHaveText('v2/2');
  await expect(card).toContainText('Refined');

  // New-chat refinement includes the source document.
  await card.getByTestId('refine-output').click();
  await panel.getByTestId('refine-instruction').fill('More technical');
  await panel.getByText('Send in the same chat').click();
  await panel.getByTestId('refine-run').click();
  expect(await promptText(panel)).toContain('SOURCE_DOCUMENT');
  await panel.keyboard.press('Escape');
});

test('Mermaid: broken diagram → error → fix-up prompt → fixed reply renders; SVG and PNG export', async () => {
  const { panel } = await extractArticle(h);
  await fullPack(panel, (r) => r.replace(/```mermaid\n[\s\S]*?```/, '```mermaid\nflowchart LR\n  A[Start --> B((oops\n```'));
  await panel.getByTestId('tab-visuals').click();
  const card = panel.getByTestId('output-visual.concept_map');
  await expect(card.getByTestId('mermaid-error')).toBeVisible();
  await card.getByTestId('mermaid-fix').click();
  await expect(panel.getByRole('dialog', { name: /^Fix diagram/ })).toBeVisible();
  const id = await handoffJobId(panel);
  const prompt = await promptText(panel);
  expect(prompt).toContain('Fix a Mermaid diagram');
  expect(prompt).toContain('A[Start --> B((oops');
  await panel.getByTestId(`import-text-${id}`).fill(`<<<IF:BEGIN job=${id} task=visual-fix>>>\n<<<IF:SECTION visual.concept_map>>>\n\`\`\`mermaid\nflowchart LR\n  A["Start"] --> B["Done"]\n\`\`\`\n<<<IF:END job=${id}>>>`);
  await panel.getByTestId(`import-btn-${id}`).click();
  await expect(card.getByTestId('mermaid-svg').locator('svg')).toBeVisible();
  await expect(card.getByTestId('history-open')).toHaveText('v2/2');

  const [svg] = await Promise.all([panel.waitForEvent('download'), card.getByTestId('export-svg').click()]);
  expect(svg.suggestedFilename()).toMatch(/\.svg$/);
  const svgText = readFileSync((await svg.path())!, 'utf8');
  expect(svgText).toMatch(/^<svg/);
  expect(svgText).not.toMatch(/<script|onload=|onclick=|foreignObject/i);
  const [png] = await Promise.all([panel.waitForEvent('download'), card.getByTestId('export-png').click()]);
  expect(png.suggestedFilename()).toMatch(/\.png$/);
  expect([...readFileSync((await png.path())!).subarray(0, 4)]).toEqual([0x89, 0x50, 0x4e, 0x47]);

  // Code edited by the user that fails is what the fix-up prompt carries.
  await card.getByTestId('mermaid-edit').click();
  await card.getByTestId('mermaid-code').fill('flowchart LR\n  X[Edited --> Y((broken');
  await card.getByTestId('mermaid-rerender').click();
  await expect(card.getByTestId('mermaid-error')).toBeVisible();
  await card.getByTestId('mermaid-fix').click();
  expect(await promptText(panel)).toContain('X[Edited --> Y((broken');
  await panel.keyboard.press('Escape');
});

test('truncated reply → partial job with a warning → continuation completes the cut section', async () => {
  const { panel } = await extractArticle(h);
  await panel.getByTestId('task-summarise').click();
  const id = await handoffJobId(panel);
  await panel.getByTestId(`import-text-${id}`).fill(reply('truncated.txt', id).trimEnd());
  await panel.getByTestId(`import-btn-${id}`).click();
  const result = panel.getByTestId('import-result');
  await expect(result).toContainText('END marker missing');
  await result.getByPlaceholder(/continuation/).fill(reply('continuation.txt', id));
  await result.getByRole('button', { name: 'Add continuation' }).click();
  await panel.keyboard.press('Escape');
  await panel.getByTestId('tab-summary').click();
  await expect(panel.getByTestId('output-summary.executive')).toContainText('stops mid-sentence, continuing the executive summary');
  await expect(panel.getByTestId('output-summary.detailed')).toContainText('Detailed summary text.');
});

test('a malformed marker is fixed in the stored raw reply and re-parsed', async () => {
  const { panel } = await extractArticle(h);
  const id = await fullPack(panel, (r) => r.replace('<<<IF:SECTION linkedin.post>>>', '<<<IF:SECTON linkedin.post>>>'));
  await expect(panel.getByTestId('import-result')).toContainText('Missing 1 expected section(s): linkedin.post');
  await panel.keyboard.press('Escape');
  await panel.getByTestId(`raw-${id}`).click();
  const raw = panel.getByRole('textbox', { name: 'Raw reply' });
  await raw.fill((await raw.inputValue()).replace('IF:SECTON', 'IF:SECTION'));
  await panel.getByTestId('reparse').click();
  await panel.getByTestId('tab-linkedin').click();
  await expect(panel.getByTestId('output-linkedin.post')).toContainText('The model was the easiest part.');
  await panel.getByTestId('tab-analysis').click();
  await expect(panel.getByTestId('output-beyond.implications')).not.toContainText('The model was the easiest part.');
});

test('X thread with an over-long post is re-split so every post fits 280', async () => {
  const { panel } = await extractArticle(h);
  const long = `1/ ${'Retrieval quality mattered more than the model, and evaluation sets made that visible. '.repeat(5).trim()}`;
  await fullPack(panel, (r) => r.replace(/1\/ A support team[^\n]*/, long));
  await panel.getByTestId('tab-x').click();
  const card = panel.getByTestId('output-x.thread');
  await expect(card).toContainText('1 over 280');
  const before = await card.getByTestId('thread-post').count();
  await card.getByTestId('thread-resplit').click();
  await expect(card).not.toContainText('over 280');
  expect(await card.getByTestId('thread-post').count()).toBeGreaterThan(before);
  for (const c of await card.getByTestId('post-counter').allTextContents()) expect(Number(c.split('/')[0])).toBeLessThanOrEqual(280);
});

test('a reply pasted in the general box is matched to its job by the job id', async () => {
  const { panel } = await extractArticle(h);
  await panel.getByTestId('task-summarise').click();
  const first = await handoffJobId(panel);
  await panel.keyboard.press('Escape');
  await panel.getByTestId('task-analyse').click();
  const second = await handoffJobId(panel);
  await panel.keyboard.press('Escape');
  await expect(panel.getByText('Waiting for answers (2)')).toBeVisible();
  await panel.getByTestId('import-text').fill(`<<<IF:BEGIN job=${second} task=analyse>>>\n<<<IF:SECTION analysis.strengths>>>\n- [S] Matched by job id.\n<<<IF:END job=${second}>>>`);
  await panel.getByTestId('import-btn').click();
  await panel.getByTestId('tab-analysis').click();
  await expect(panel.getByTestId('output-analysis.strengths')).toContainText('Matched by job id.');
  await expect(panel.getByTestId(`job-${first}`)).toContainText('Detailed summary');
});

test('Research Pack on a paper: research sections in Analysis, methodology diagram in Visuals', async () => {
  const site = await openSite(h, `${SITE}/paper.html`);
  const panel = await openPanel(h, site);
  await showSourcePicker(panel);
  await panel.getByTestId('extract-page').click();
  await expect(panel.getByTestId('doc-title')).toContainText('Sparse Mixture Adapters');
  await panel.getByTestId('task-research-pack').click();
  const id = await handoffJobId(panel);
  await panel.getByTestId(`import-text-${id}`).fill(reply('research-pack.txt', id));
  await panel.getByTestId(`import-btn-${id}`).click();
  await expect(panel.getByTestId('handoff')).toHaveCount(0);
  await panel.getByTestId('tab-analysis').click();
  for (const s of ['research.problem', 'research.methodology', 'research.results', 'research.limitations', 'analysis.strengths']) await expect(panel.getByTestId(`output-${s}`)).toBeVisible();
  await panel.getByTestId('tab-visuals').click();
  await expect(panel.getByTestId('output-visual.methodology').getByTestId('mermaid-svg').locator('svg')).toBeVisible();
});

test('a reply without markers is matched by headings, with a warning, and kept in full', async () => {
  const { panel } = await extractArticle(h);
  await panel.getByTestId('task-full-pack').click();
  const id = await handoffJobId(panel);
  await panel.getByTestId(`import-text-${id}`).fill(reply('no-markers.txt', id));
  await panel.getByTestId(`import-btn-${id}`).click();
  await expect(panel.getByTestId('import-result')).toContainText('No section markers were found');
  await panel.keyboard.press('Escape');
  await panel.getByTestId('tab-summary').click();
  await expect(panel.getByTestId('output-summary.key_findings')).toContainText('Retrieval accuracy improved from 61% to 87%.');
  await panel.getByTestId(`raw-${id}`).click();
  expect(await panel.getByRole('textbox', { name: 'Raw reply' }).inputValue()).toBe(reply('no-markers.txt', id));
});

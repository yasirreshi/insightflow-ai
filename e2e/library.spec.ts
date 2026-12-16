import { test, expect, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { chooseProvider, extractArticle, handoffJobId, launch, newProfileDir, openPanel, reply } from './harness';

/** Local library: persistence across a full browser restart, search, tags, exports, backup/restore. */

async function importFullPack(panel: Page) {
  await panel.getByTestId('task-full-pack').click();
  const jobId = await handoffJobId(panel);
  await panel.getByTestId(`import-text-${jobId}`).fill(reply('chatgpt-full-pack.txt', jobId));
  await panel.getByTestId(`import-btn-${jobId}`).click();
  await expect(panel.getByTestId('handoff')).toHaveCount(0);
  return jobId;
}

test('library survives a browser restart; search, tags, Markdown export, backup → wipe → restore', async () => {
  const profile = newProfileDir();

  // ---- Session 1: capture, save, tag, generate, edit, change a setting.
  let h = await launch(profile);
  try {
    const { panel } = await extractArticle(h);
    await panel.getByTestId('save-doc').click();
    await expect(panel.getByTestId('save-doc')).toHaveAttribute('aria-pressed', 'true');
    await panel.getByTestId('tab-source').click();
    await panel.getByLabel('Add tag').fill('rag');
    await panel.getByLabel('Add tag').press('Enter');
    await expect(panel.getByTestId('tag-editor')).toContainText('#rag');
    await chooseProvider(panel, 'ChatGPT');
    await importFullPack(panel);
    await panel.getByTestId('tab-summary').click();
    const card = panel.getByTestId('output-summary.thirty_second');
    await card.getByTestId('edit-output').click();
    await card.getByTestId('output-editor').fill('Persisted edit about RAG time-to-answer.');
    await card.getByTestId('output-save').click();
    await expect(card.getByTestId('history-open')).toHaveText('v2/2');

    // A second, unsaved document so filters have something to filter.
    await panel.getByTestId('change-source').click();
    await panel.getByTestId('paste-open').click();
    await panel.getByLabel('Title (optional)').fill('Unrelated notes');
    await panel.getByTestId('paste-text').fill('Shopping list: apples, pears, coffee beans and oat milk for the office kitchen.');
    await panel.getByTestId('paste-submit').click();
    await expect(panel.getByTestId('doc-title')).toHaveText('Unrelated notes');

    await panel.getByTestId('open-settings').click();
    await panel.getByRole('radiogroup', { name: 'Default provider' }).getByRole('radio', { name: 'Claude' }).click();
    await panel.getByTestId('settings-save').click();
    await expect(panel.getByText('Settings saved.')).toBeVisible();
  } finally {
    await h.context.close();
  }

  // ---- Session 2: a new browser process on the same profile.
  h = await launch(profile);
  try {
    const panel = await openPanel(h);
    // The last open document is restored.
    await expect(panel.getByTestId('doc-title')).toHaveText('Unrelated notes');
    await expect(panel.getByRole('radiogroup', { name: 'AI provider' }).getByRole('radio', { name: 'Claude' })).toHaveAttribute('aria-checked', 'true');

    await panel.getByTestId('open-library').click();
    const lib = panel.getByTestId('library');
    await expect(lib.getByTestId('library-item')).toHaveCount(2);
    await lib.getByRole('radio', { name: 'Saved' }).click();
    await expect(lib.getByTestId('library-item')).toHaveCount(1);
    await expect(lib.getByTestId('library-item')).toContainText('#rag');
    await expect(lib.getByTestId('library-item')).toContainText('11 outputs');
    await lib.getByRole('radio', { name: 'All' }).click();
    await lib.getByRole('button', { name: '#rag', exact: true }).click();
    await expect(lib.getByTestId('library-item')).toHaveCount(1);
    await lib.getByRole('button', { name: '#rag', exact: true }).click();

    // Full-text search over source text and outputs.
    await lib.getByTestId('library-search').fill('freshness');
    await expect(lib.getByTestId('library-item')).toHaveCount(1);
    await expect(lib.getByTestId('library-item')).toContainText('Retrieval-Augmented Generation');
    await lib.getByTestId('library-search').fill('oat milk');
    await expect(lib.getByTestId('library-item')).toHaveCount(1);
    await expect(lib.getByTestId('library-item')).toContainText('Unrelated notes');
    await lib.getByTestId('library-search').fill('');

    // Markdown export of one document with its outputs.
    const rag = lib.getByTestId('library-item').filter({ hasText: 'Retrieval-Augmented' });
    const [md] = await Promise.all([panel.waitForEvent('download'), rag.getByTestId('export-md').click()]);
    expect(md.suggestedFilename()).toMatch(/\.md$/);
    const mdText = readFileSync((await md.path())!, 'utf8');
    expect(mdText).toContain('# Retrieval-Augmented Generation in Production');
    expect(mdText).toContain('Persisted edit about RAG time-to-answer.');
    expect(mdText).toContain('LinkedIn post');

    // Open it: outputs and their version history survived the restart.
    await rag.getByRole('button', { name: 'Open', exact: true }).click();
    await expect(panel.getByTestId('doc-title')).toContainText('Retrieval-Augmented Generation');
    await panel.getByTestId('tab-summary').click();
    const card = panel.getByTestId('output-summary.thirty_second');
    await expect(card).toContainText('Persisted edit about RAG time-to-answer.');
    await card.getByTestId('history-open').click();
    const history = panel.getByTestId('history-list');
    await expect(history.locator('li')).toHaveCount(2);
    await history.getByRole('button', { name: 'Restore' }).click();
    await expect(card).not.toContainText('Persisted edit');
    await expect(card.getByTestId('history-open')).toHaveText('v3/3');

    // Backup → wipe → restore.
    await panel.getByTestId('open-settings').click();
    const [dl] = await Promise.all([panel.waitForEvent('download'), panel.getByTestId('backup-export').click()]);
    const backupPath = join(profile, '..', `${Date.now()}-backup.json`);
    await dl.saveAs(backupPath);
    const backup = JSON.parse(readFileSync(backupPath, 'utf8'));
    expect(backup.documents).toHaveLength(2);
    expect(backup.outputs.length).toBe(11);

    await panel.getByTestId('wipe').click();
    await panel.getByTestId('wipe').click();
    await expect(panel.getByText('All local InsightFlow data was deleted.')).toBeVisible();
    await expect(panel.getByTestId('stats')).toContainText('0 documents (0 saved) · 0 outputs · 0 jobs');

    await panel.getByRole('radiogroup', { name: 'Restore mode' }).getByRole('radio', { name: 'Merge (keep newer)' }).click();
    await panel.getByTestId('backup-input').setInputFiles(backupPath);
    await expect(panel.getByText(/Restored 2 documents, 11 outputs/)).toBeVisible();
    await expect(panel.getByTestId('stats')).toContainText('2 documents (1 saved) · 11 outputs');
    await panel.getByTestId('open-library').click();
    await expect(panel.getByTestId('library').getByTestId('library-item')).toHaveCount(2);
    await panel.getByTestId('library').getByTestId('library-item').filter({ hasText: 'Retrieval-Augmented' }).getByRole('button', { name: 'Open', exact: true }).click();
    await panel.getByTestId('tab-linkedin').click();
    await expect(panel.getByTestId('output-linkedin.post')).toBeVisible();

    // Delete one document (two-step confirm).
    await panel.getByTestId('open-library').click();
    const del = panel.getByRole('button', { name: 'Delete Unrelated notes' });
    await del.click();
    await panel.getByRole('button', { name: 'Delete? (Delete Unrelated notes)' }).click();
    await expect(panel.getByTestId('library').getByTestId('library-item')).toHaveCount(1);
  } finally {
    await h.context.close();
  }
});

import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { chooseApiModel, extractArticle, launch, mockApis, setApiKeys, type Harness } from './harness';
import { fullSchemaFromWire, sampleFromSchema, type MockRequest } from '../tests/support/mockApi';

/**
 * Session 2, end to end in real Chromium with the built extension: the API models.
 *
 * Choose Gemini Flash or Claude Haiku → one click sends the page through the official SDK →
 * the reply streams into the live panel → it is validated against the task's JSON schema (and
 * retried once, with the errors, when it fails) → its sections are imported as output cards.
 *
 * api.anthropic.com and generativelanguage.googleapis.com are never contacted: Playwright answers
 * them with each vendor's real streaming format, and DNS rules block them as a backstop.
 */

const GEMINI_KEY = 'AIzaE2E-test-key-0000000000000000000';
const CLAUDE_KEY = 'sk-ant-e2e-test-key-000000000000000000';

/** A reply that parses but breaks two schema rules: too few findings and an X post over 280. */
function brokenReply(req: MockRequest): string {
  const value = sampleFromSchema(fullSchemaFromWire(req.wire)) as { sections: Record<string, unknown> };
  value.sections.summary_key_findings = (value.sections.summary_key_findings as unknown[]).slice(0, 2);
  (value.sections.x_thread as string[])[1] = 'Too long. '.repeat(40).trim();
  return JSON.stringify(value);
}

let h: Harness | undefined;
test.afterEach(async () => {
  await h?.context.close();
  h = undefined;
});

test('Gemini Flash: Settings key, streamed JSON, validated and imported as a full pack', async () => {
  h = await launch();
  const api = await mockApis(h);
  const { panel } = await extractArticle(h);

  // Without a key the picker says where to add one.
  await chooseApiModel(panel, 'Gemini Flash');
  await expect(panel.getByTestId('api-key-missing')).toContainText('No Gemini Flash API key yet');

  // Add it in Settings (stored in chrome.storage.local, masked in the field).
  await panel.getByTestId('open-settings').click();
  const keyField = panel.getByTestId('api-key-gemini-flash');
  await expect(keyField).toHaveAttribute('type', 'password');
  await keyField.fill(GEMINI_KEY);
  await panel.getByTestId('settings-save').click();
  await panel.getByTestId('open-settings').click();
  await expect(panel.getByTestId('api-key-missing')).toHaveCount(0);

  await panel.getByTestId('task-full-pack').click();
  await expect(panel.getByTestId('live-status')).toContainText('Valid JSON, matches the schema. Imported 11 sections.');
  await expect(panel.getByTestId('api-run')).toContainText('gemini-3.6-flash');
  await expect(panel.getByTestId('live-metrics')).toContainText(/\$0\.\d+/);
  await expect(panel.getByText('Gemini Flash: valid JSON — imported 11 sections.')).toBeVisible();

  // One request, through the Gemini SDK's streaming endpoint, with the key and a JSON schema.
  expect(api.requests).toHaveLength(1);
  const [req] = api.requests;
  expect(req!.vendor).toBe('google');
  expect(req!.path).toContain('/models/gemini-3.6-flash:streamGenerateContent');
  expect(req!.path).toContain('alt=sse');
  expect(req!.headers['x-goog-api-key']).toBe(GEMINI_KEY);
  const gen = req!.body.generationConfig as Record<string, unknown>;
  expect(gen.responseMimeType).toBe('application/json');
  expect(req!.wire.properties?.task?.enum).toEqual(['full-pack']);
  expect(Object.keys(req!.wire.properties?.sections?.properties ?? {})).toContain('x_thread');
  expect(JSON.stringify(req!.body.contents)).toContain('Retrieval-Augmented Generation');

  // Raw JSON view shows exactly what arrived.
  await panel.getByRole('radiogroup', { name: 'Reply view' }).getByRole('radio', { name: 'Raw JSON' }).click();
  await expect(panel.getByTestId('live-raw')).toContainText('"task":"full-pack"');

  // The sections became normal output cards, labelled with the model.
  await panel.getByTestId('tab-summary').click();
  const findings = panel.getByTestId('output-summary.key_findings');
  await expect(findings).toBeVisible();
  await expect(findings.getByText('Gemini 3.6 Flash', { exact: true })).toBeVisible();
  await expect(findings.locator('.if-badge-s').first()).toBeVisible();
  await panel.getByTestId('tab-x').click();
  await expect(panel.getByTestId('thread-post')).toHaveCount(3);
  await panel.getByTestId('tab-visuals').click();
  await expect(panel.getByTestId('mermaid-svg').locator('svg')).toBeVisible();
  await expect(panel.getByTestId('output-visual.infographic_spec')).toContainText(/palette/i);
});

test('Claude Haiku: an invalid reply is retried once with the error message, then imported', async () => {
  h = await launch();
  await setApiKeys(h, { 'claude-haiku': CLAUDE_KEY });
  const api = await mockApis(h, (req) => (req.n === 1 ? { text: brokenReply(req) } : {}));
  const { panel } = await extractArticle(h);
  await chooseApiModel(panel, 'Claude Haiku');

  await panel.getByTestId('task-full-pack').click();
  await expect(panel.getByTestId('live-status')).toContainText('Valid JSON, matches the schema after one retry. Imported 11 sections.');
  await expect(panel.getByText('Claude Haiku: valid JSON after one retry — imported 11 sections.')).toBeVisible();

  // Two requests through the Claude SDK (browser access header set, key sent, schema as output format).
  expect(api.requests).toHaveLength(2);
  const [first, second] = api.requests;
  expect(first!.vendor).toBe('anthropic');
  expect(first!.path).toBe('/v1/messages');
  expect(first!.headers['anthropic-dangerous-direct-browser-access']).toBe('true');
  expect(`${first!.headers['x-api-key'] ?? ''} ${first!.headers.authorization ?? ''}`).toContain(CLAUDE_KEY);
  expect(first!.body.model).toBe('claude-haiku-5-5');
  expect((first!.body.output_config as { effort?: string }).effort).toBe('low');
  expect((first!.body.output_config as { format?: { type?: string } }).format?.type).toBe('json_schema');
  expect(first!.body.stream).toBe(true);

  // The retry replays the bad reply and adds the validation errors.
  const messages = second!.body.messages as { role: string; content: string }[];
  expect(messages.map((m) => m.role)).toEqual(['user', 'assistant', 'user']);
  expect(messages[1]!.content).toContain('"summary_key_findings"');
  const retry = messages[2]!.content;
  expect(retry).toContain('Your previous reply failed validation');
  expect(retry).toContain('- $.sections.summary_key_findings: has 2 items; at least 5 required');
  expect(retry).toMatch(/- \$\.sections\.x_thread\[1\]: is \d+ characters as X counts them; the maximum is 280\. Shorten it\./);

  // The panel shows both attempts: the pipeline row of each, the first one's problems and the
  // exact message that went back with the retry, and the second one valid.
  await expect(panel.getByTestId('pipeline-1').locator('[data-state="fail"]')).toContainText('Schema');
  await expect(panel.getByTestId('pipeline-2').locator('[data-state="ok"]')).toHaveCount(4);
  await expect(panel.getByTestId('attempt-1')).toContainText('problems');
  await expect(panel.getByTestId('attempt-1-issues')).toContainText('at least 5 required');
  await expect(panel.getByTestId('attempt-1-retry')).toContainText(retry.split('\n')[1]!);
  await expect(panel.getByTestId('attempt-2')).toContainText('matches schema');

  await panel.getByTestId('tab-summary').click();
  await expect(panel.getByTestId('output-summary.key_findings').getByText('Claude Haiku 5.5', { exact: true })).toBeVisible();
});

test('Model menu and "Test the retry": the first reply loses a section, the retry goes out with the error', async () => {
  h = await launch();
  await setApiKeys(h, { 'gemini-flash': GEMINI_KEY });
  const api = await mockApis(h);
  const { panel } = await extractArticle(h);
  await chooseApiModel(panel, 'Gemini Flash');

  // Pick the second model in the panel; the choice is saved.
  const menu = panel.getByTestId('api-model-select');
  await expect(menu).toHaveValue('gemini-3.6-flash');
  await menu.selectOption('gemini-3.5-flash-lite');
  const retryTest = panel.getByTestId('retry-test');
  await retryTest.check();

  await panel.getByTestId('task-quick').click();
  await expect(panel.getByTestId('live-status')).toContainText('Valid JSON, matches the schema after one retry. Imported 3 sections.');
  await expect(panel.getByTestId('api-run')).toContainText('Gemini 3.5 Flash-Lite');
  await expect(panel.getByTestId('attempt-1-altered')).toContainText('the section "summary_thirty_second" was removed');
  await expect(panel.getByTestId('attempt-1-issues')).toContainText('$.sections: is missing the required key "summary_thirty_second"');
  await expect(panel.getByTestId('attempt-1-retry')).toContainText('Your previous reply failed validation');

  // Both requests went to the chosen model; the retry carries the validation error.
  expect(api.requests).toHaveLength(2);
  for (const r of api.requests) expect(r.path).toContain('/models/gemini-3.5-flash-lite:streamGenerateContent');
  const contents = JSON.stringify(api.requests[1]!.body.contents);
  expect(contents).toContain('Your previous reply failed validation');
  expect(contents).toContain('is missing the required key \\"summary_thirty_second\\"');

  // The switch applies to one request: it is off again, and the next run is a single valid reply.
  await expect(retryTest).not.toBeChecked();
  await panel.getByTestId('live-close').click();
  await panel.getByTestId('task-quick').click();
  await expect(panel.getByTestId('live-status')).toContainText('Valid JSON, matches the schema. Imported 3 sections.');
  expect(api.requests).toHaveLength(3);
  await panel.getByTestId('open-settings').click();
  await expect(panel.getByTestId('api-model-gemini-flash')).toHaveValue('gemini-3.5-flash-lite');
});

test('Two invalid replies: valid sections are kept, the broken ones are not imported', async () => {
  h = await launch();
  await setApiKeys(h, { 'gemini-flash': GEMINI_KEY });
  const api = await mockApis(h, (req) => ({ text: brokenReply(req) }));
  const { panel } = await extractArticle(h);
  await chooseApiModel(panel, 'Gemini Flash');

  await panel.getByTestId('task-full-pack').click();
  await expect(panel.getByText(/Gemini Flash: the reply failed validation after a retry; kept 9 valid sections/)).toBeVisible();
  expect(api.requests).toHaveLength(2);
  await expect(panel.getByTestId('live-status')).toHaveText('Still invalid after 2 attempts. Kept 9 valid sections.');
  await expect(panel.getByTestId('attempt-2-issues')).toContainText('at least 5 required');

  await panel.getByTestId('tab-summary').click();
  await expect(panel.getByTestId('output-summary.thirty_second')).toBeVisible();
  await expect(panel.getByTestId('output-summary.key_findings')).toHaveCount(0);
});

test('A rejected key is reported once, masked, without a retry', async () => {
  h = await launch();
  await setApiKeys(h, { 'claude-haiku': CLAUDE_KEY });
  const api = await mockApis(h, () => ({ status: 401, error: `invalid x-api-key ${CLAUDE_KEY}` }));
  const { panel } = await extractArticle(h);
  await chooseApiModel(panel, 'Claude Haiku');

  await panel.getByTestId('task-quick').click();
  await expect(panel.getByTestId('live-status')).toContainText(/API key/i);
  await expect(panel.getByTestId('api-run')).not.toContainText(CLAUDE_KEY);
  // A bad key is not a validation problem: no second request (the SDK does not retry 401s either).
  expect(api.requests).toHaveLength(1);
});

test('API keys stay out of backups and are removed by "Delete everything"', async () => {
  h = await launch();
  await mockApis(h);
  await setApiKeys(h, { 'gemini-flash': GEMINI_KEY, 'claude-haiku': CLAUDE_KEY });
  const { panel } = await extractArticle(h);
  await chooseApiModel(panel, 'Gemini Flash');
  await panel.getByTestId('task-quick').click();
  await expect(panel.getByTestId('live-status')).toContainText('Valid JSON');

  await panel.getByTestId('open-settings').click();
  const [dl] = await Promise.all([panel.waitForEvent('download'), panel.getByTestId('backup-export').click()]);
  const file = join(h.userDataDir, '..', `${Date.now()}-api-backup.json`);
  await dl.saveAs(file);
  const backup = readFileSync(file, 'utf8');
  expect(backup).toContain('gemini-flash'); // the job and its provider are in the backup…
  expect(backup).not.toContain(GEMINI_KEY); // …the keys are not
  expect(backup).not.toContain(CLAUDE_KEY);

  await panel.getByTestId('wipe').click();
  await panel.getByTestId('wipe').click();
  await expect(panel.getByText('All local InsightFlow data was deleted.')).toBeVisible();
  const stored = await h.sw.evaluate(() => chrome.storage.local.get('apiKeys'));
  expect(stored.apiKeys).toBeUndefined();
});

import { describe, expect, it } from 'vitest';
import { renderReport, summarise, transientError, TRANSIENT_WAITS_S, type BenchFile, type BenchRow } from '../../bench/report';
import { contenderFor, DEFAULT_MODELS } from '../../bench/run';
import { BASELINE, jobFor } from '../../bench/tasks';
import { costUsd, modelChoices, modelName, priceIsGuess, pricingFor } from '../../src/core/llm/models';

function row(over: Partial<BenchRow>): BenchRow {
  return {
    task: 'article-quick', label: 'Quick summary (article)', provider: 'gemini-flash', model: 'gemini-3.6-flash', repeat: 1, promptChars: 9000,
    sectionsExpected: 3, sectionsImported: 3, attempts: 1, firstJsonValid: true, firstSchemaValid: true, success: true,
    firstIssues: [], finalIssues: [], ttftMs: 1000, totalMs: 4000, wallMs: 4100,
    usage: { inputTokens: 2000, outputTokens: 1000, thinkingTokens: 200 }, costUsd: 0.00525, stopReasons: ['end'],
    ...over,
  };
}

function file(rows: BenchRow[], extra: Partial<BenchFile> = {}): BenchFile {
  return {
    mock: false, startedAt: '2026-12-15T10:00:00.000Z', finishedAt: '2026-12-15T10:05:00.000Z', node: 'v24.21.0', sdks: { '@anthropic-ai/sdk': '1.21.0', '@google/genai': '3.9.0' },
    effort: 'low', repeat: 1,
    contenders: DEFAULT_MODELS.map(contenderFor),
    tasks: [{ id: 'article-quick', label: 'Quick summary (article)', task: 'quick', source: 'article.html', sections: ['a', 'b', 'c'] }, { id: 'article-x-thread', label: 'X thread', task: 'x', source: 'article.html', sections: ['x.thread'] }],
    rows,
    ...extra,
  };
}

const LITE = { model: 'gemini-3.5-flash-lite' } as const;

describe('benchmark report', () => {
  const rows = [
    row({ totalMs: 2000, ttftMs: 500 }),
    row({ task: 'article-x-thread', attempts: 2, firstSchemaValid: false, firstIssues: ['x_thread[1]: too long'], totalMs: 6000, ttftMs: 900 }),
    row({ ...LITE, totalMs: 3000, costUsd: 0.001, rateLimitWaits: 1 }),
    row({ ...LITE, task: 'article-x-thread', attempts: 2, firstJsonValid: false, firstSchemaValid: false, success: false, sectionsImported: 0, finalIssues: ['x_thread: missing'], totalMs: 5000, costUsd: 0.002 }),
  ];

  it('summarises success, first-reply validity, retries, latency quantiles and cost per model', () => {
    const [flash, lite] = summarise(file(rows));
    expect(flash).toMatchObject({ model: 'gemini-3.6-flash', name: 'Gemini 3.6 Flash', runs: 2, success: 2, firstJson: 2, firstSchema: 1, retried: 1, fixedByRetry: 1, latencyMedian: 4000, ttftMedian: 700 });
    expect(flash!.latencyP90).toBeCloseTo(5600);
    expect(flash!.costTotal).toBeCloseTo(0.0105);
    expect(lite).toMatchObject({ model: 'gemini-3.5-flash-lite', name: 'Gemini 3.5 Flash-Lite', runs: 2, success: 1, firstJson: 1, firstSchema: 1, retried: 1, fixedByRetry: 0 });
  });

  it('renders the short results table, the per-task table and the problems', () => {
    const md = renderReport(file(rows), 'bench/results/x.json');
    expect(md).toContain('# Results: structured JSON output on Gemini 3.6 Flash (`gemini-3.6-flash`) and Gemini 3.5 Flash-Lite (`gemini-3.5-flash-lite`)');
    expect(md).toContain('| Gemini 3.6 Flash `gemini-3.6-flash` | 100% (2/2) | 100% (2/2) | 50% (1/2) | 1 → 1 | 4.0 s (5.6 s) | 0.7 s | $0.011 | $0.0053 |');
    expect(md).toContain('| Gemini 3.5 Flash-Lite `gemini-3.5-flash-lite` | 50% (1/2) | 50% (1/2) | 50% (1/2) | 1 → 0 |');
    expect(md).toContain('| Task | Sections | Gemini 3.6 Flash | Gemini 3.5 Flash-Lite |');
    expect(md).toContain('✓ after retry · 6.0 s');
    expect(md).toContain('✗ 0/3 sections');
    expect(md).toContain('**Gemini 3.6 Flash · article-x-thread**: x_thread[1]: too long → fixed by the retry.');
    expect(md).toContain('**Gemini 3.5 Flash-Lite · article-x-thread**: the first reply was not valid JSON → still invalid after the retry: x_thread: missing.');
    expect(md).toContain('Gemini 3.5 Flash-Lite: $0.30 / $2.50 per million');
    expect(md).toContain('1 run got no reply at first (rate limit, busy model or network error) and was started again after a pause; only the last attempt is counted.');
    expect(md).toContain('`npm run bench -- --models gemini-3.6-flash,gemini-3.5-flash-lite`');
    expect(md).not.toContain('free tier');
    expect(md).not.toContain('MOCK RUN');
  });

  it('says when a run used the free tier, so the cost columns are not read as a bill', () => {
    const md = renderReport(file(rows, { freeTier: true }), 'bench/results/x.json');
    expect(md).toContain('This run used the Gemini API free tier, so nothing was billed');
    expect(md).toContain('--models gemini-3.6-flash,gemini-3.5-flash-lite --free-tier');
  });

  it('separates runs the API refused (quota, busy) from failed replies', () => {
    const quota = 'Rate limit or quota reached (429). Wait a moment and try again. {"error":{"code":429}}';
    const refused = [...rows, row({ task: 'news-summarise', attempts: 1, firstJsonValid: false, firstSchemaValid: false, success: false, sectionsImported: 0, totalMs: 0, ttftMs: null, error: quota, rateLimitWaits: 3 })];
    const md = renderReport(file(refused, { freeTier: true }), 'bench/results/x.json');
    expect(md).toContain('| Gemini 3.6 Flash `gemini-3.6-flash` | 67% (2/3) |');
    expect(md).toContain('- **Gemini 3.6 Flash: 1 of 3 runs got no reply.** The request failed with a rate-limit or quota error (429), even after five pauses, so it says nothing about the model’s output; it is counted as a failure above.');
    expect(md).toContain('2 runs got no reply at first (rate limit, busy model or network error) and were started again after a pause; only the last attempt is counted (1 still got no reply, see above).');
    expect(md).toContain('Of the 2 runs that got a reply, 2 succeeded (100%).');
    expect(md).toContain('**Gemini 3.6 Flash · news-summarise**: request error: Rate limit or quota reached (429). Wait a moment and try again. (no reply after five pauses)');
    expect(md).not.toContain('{"error"');
    expect(md).not.toContain('Gemini 3.5 Flash-Lite: 1 of'); // its failure was a bad reply, not a refusal
    expect(md).toContain('a request can wait in Google’s queue');
  });

  it('waits and runs again on a rate limit, a busy model or a network error, and on nothing else', () => {
    expect(transientError('Rate limit or quota reached (429). Wait a moment and try again. x')).toBe('rate limit');
    expect(transientError('The model is busy or unavailable right now. Wait a moment and try again. (503) x')).toBe('model busy');
    expect(transientError('Network error: fetch failed')).toBe('network error');
    expect(transientError('The API key was rejected. Check it in Settings → API models. (400)')).toBeNull();
    expect(transientError(undefined)).toBeNull();
    expect(TRANSIENT_WAITS_S.length).toBe(5);
  });

  it('marks mock runs so they cannot pass for model results', () => {
    expect(renderReport(file(rows, { mock: true }), 'bench/results/mock-x.json')).toMatch(/^> \*\*MOCK RUN/);
  });
});

describe('models in the comparison', () => {
  it('picks the API from the model id and uses that model’s own name and price', () => {
    expect(DEFAULT_MODELS).toEqual(['gemini-3.6-flash', 'gemini-3.5-flash-lite']);
    expect(contenderFor('gemini-3.5-flash-lite')).toMatchObject({ provider: 'gemini-flash', name: 'Gemini 3.5 Flash-Lite', pricing: { inputPerM: 0.3, outputPerM: 2.5 } });
    expect(contenderFor('claude-haiku-5-5')).toMatchObject({ provider: 'claude-haiku', name: 'Claude Haiku 5.5', pricing: { inputPerM: 0.1, outputPerM: 0.5 } });
    expect(contenderFor('gemini-9-experimental')).toMatchObject({ provider: 'gemini-flash', name: 'gemini-9-experimental', pricing: { inputPerM: 0.75 } });
    expect(() => contenderFor('gpt-5')).toThrow(/starts with "gemini" or "claude"/);
  });

  it('costs each model at its own list price, and says when a price is borrowed', () => {
    const usage = { inputTokens: 1_000_000, outputTokens: 1_000_000, thinkingTokens: 0 };
    expect(costUsd('gemini-flash', usage, 'gemini-3.6-flash')).toBeCloseTo(4.5);
    expect(costUsd('gemini-flash', usage, 'gemini-3.5-flash-lite')).toBeCloseTo(2.8);
    expect(costUsd('gemini-flash', usage)).toBeCloseTo(4.5);
    expect(costUsd('claude-haiku', { ...usage, inputTokens: 200_000 }, 'claude-haiku-5-5')).toBeCloseTo(0.2 * 0.5 + 2.5);
    expect(pricingFor('gemini-flash', 'claude-haiku-5-5').inputPerM).toBe(0.75); // a Claude id under Gemini is not Claude's price
    expect(priceIsGuess('gemini-flash', 'gemini-3.5-flash-lite')).toBe(false);
    expect(priceIsGuess('gemini-flash', 'gemini-9-experimental')).toBe(true);
    expect(modelName('gemini-flash')).toBe('Gemini 3.6 Flash');
  });

  it('offers the known models of a provider in the panel’s model menu, plus a custom id from Settings', () => {
    expect(modelChoices('gemini-flash', 'gemini-3.6-flash').map((m) => m.id)).toEqual(['gemini-3.6-flash', 'gemini-3.5-flash-lite', 'gemini-3.8-flash']);
    expect(modelChoices('gemini-flash', 'gemini-9-experimental')[0]).toEqual({ id: 'gemini-9-experimental', name: 'gemini-9-experimental' });
    expect(modelChoices('claude-haiku', 'claude-haiku-5-5')).toEqual([{ id: 'claude-haiku-5-5', name: 'Claude Haiku 5.5' }]);
  });
});

describe('baseline task set', () => {
  it('builds every task with the extension’s own extraction and prompt code', () => {
    expect(BASELINE).toHaveLength(10);
    expect(new Set(BASELINE.map((t) => t.id)).size).toBe(10);
    const counts = Object.fromEntries(BASELINE.map((t) => [t.id, jobFor(t, 'gemini-flash').expectedSections.length]));
    expect(counts).toMatchObject({ 'article-quick': 3, 'article-analyse': 8, 'article-explain': 6, 'article-linkedin': 1, 'article-x-thread': 1, 'article-visual': 3, 'article-full-pack': 11, 'paper-research-pack': 18, 'reddit-discuss': 2, 'news-summarise': 7 });
    for (const t of BASELINE) {
      const job = jobFor(t, 'gemini-flash');
      // API jobs ask for JSON, not the Session 1 markers.
      expect(job.prompt).toContain('Reply with one JSON object');
      expect(job.prompt).not.toContain('<<<IF:');
    }
  });
});

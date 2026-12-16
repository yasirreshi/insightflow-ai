/**
 * Turns a benchmark results file into the Markdown results table (RESULTS.md).
 *
 *   npx tsx bench/report.ts bench/results/<file>.json      # re-render RESULTS.md from saved results
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import type { ApiProviderId, ApiUsage } from '../src/core/types';
import type { ModelPricing } from '../src/core/llm/models';
import { NETWORK_ERROR, RATE_LIMITED, SERVER_BUSY } from '../src/core/llm/clients';

/**
 * Pauses (seconds) before running a task again when the request got no reply: a rate limit or
 * quota (429), a busy model (503 "high demand") or a network error. Such a run says nothing about
 * the model's output.
 */
export const TRANSIENT_WAITS_S = [20, 45, 90, 180, 300];
const PAUSES = `${['no', 'one', 'two', 'three', 'four', 'five', 'six'][TRANSIENT_WAITS_S.length] ?? TRANSIENT_WAITS_S.length} pauses`;

/** Why a request got no reply, when it is worth waiting and trying again; null otherwise. */
export function transientError(error: string | undefined): 'rate limit' | 'model busy' | 'network error' | null {
  if (!error) return null;
  return error.startsWith(RATE_LIMITED) ? 'rate limit' : error.startsWith(SERVER_BUSY) ? 'model busy' : error.startsWith(NETWORK_ERROR) ? 'network error' : null;
}

/** One model in the comparison. */
export interface Contender {
  provider: ApiProviderId;
  /** The model id sent to the API, e.g. gemini-3.5-flash-lite. */
  model: string;
  /** Display name, e.g. Gemini 3.5 Flash-Lite. */
  name: string;
  /** Paid list price used for the cost columns. */
  pricing: ModelPricing;
}

export interface BenchRow {
  task: string;
  label: string;
  provider: ApiProviderId;
  model: string;
  repeat: number;
  promptChars: number;
  sectionsExpected: number;
  sectionsImported: number;
  /** Requests made: 1, or 2 when the first reply failed validation. 0 when nothing could be sent. */
  attempts: number;
  /** The first reply parsed as JSON. */
  firstJsonValid: boolean;
  /** The first reply parsed and matched the schema (including InsightFlow's own checks). */
  firstSchemaValid: boolean;
  /** Valid after at most one retry, and every section imported. */
  success: boolean;
  firstIssues: string[];
  finalIssues: string[];
  /** Time to the first streamed answer token of the first request. */
  ttftMs: number | null;
  /** Request start to last token, summed over attempts. */
  totalMs: number;
  wallMs: number;
  usage: ApiUsage;
  costUsd: number;
  stopReasons: string[];
  error?: string;
  /** Times this run hit a rate limit and was started again after a wait (not counted as attempts). */
  rateLimitWaits?: number;
}

export interface BenchFile {
  mock: boolean;
  /** Run with free-tier keys: nothing was billed; costs are what the tokens cost at paid list prices. */
  freeTier?: boolean;
  startedAt: string;
  finishedAt: string;
  node: string;
  sdks: Record<string, string>;
  effort: string;
  repeat: number;
  contenders: Contender[];
  tasks: { id: string; label: string; task: string; source: string; sections: string[] }[];
  rows: BenchRow[];
}

const pct = (n: number, d: number) => (d ? `${Math.round((100 * n) / d)}%` : '–');
const frac = (n: number, d: number) => `${pct(n, d)} (${n}/${d})`;
const secs = (ms: number | null | undefined) => (ms == null ? '–' : `${(ms / 1000).toFixed(1)} s`);
const usd = (v: number) => (v === 0 ? '$0' : v < 0.01 ? `$${v.toFixed(4)}` : `$${v.toFixed(3)}`);

function quantile(values: number[], q: number): number | null {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const pos = (s.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return s[lo]! + (s[hi]! - s[lo]!) * (pos - lo);
}

export interface ModelSummary {
  provider: ApiProviderId;
  model: string;
  name: string;
  runs: number;
  success: number;
  firstJson: number;
  firstSchema: number;
  retried: number;
  fixedByRetry: number;
  errors: number;
  latencyMedian: number | null;
  latencyP90: number | null;
  ttftMedian: number | null;
  costTotal: number;
  inputTokens: number;
  outputTokens: number;
  thinkingTokens: number;
}

export function summarise(file: BenchFile): ModelSummary[] {
  return file.contenders.map((c) => {
    const rows = file.rows.filter((r) => r.model === c.model);
    const sent = rows.filter((r) => r.attempts > 0);
    const ok = rows.filter((r) => r.success);
    return {
      provider: c.provider,
      model: c.model,
      name: c.name,
      runs: rows.length,
      success: ok.length,
      firstJson: rows.filter((r) => r.firstJsonValid).length,
      firstSchema: rows.filter((r) => r.firstSchemaValid).length,
      retried: rows.filter((r) => r.attempts > 1).length,
      fixedByRetry: rows.filter((r) => r.attempts > 1 && r.success).length,
      errors: rows.filter((r) => r.error).length,
      // Latency over runs that got an answer (an auth error returns in milliseconds and would flatter the median).
      latencyMedian: quantile(sent.filter((r) => !r.error).map((r) => r.totalMs), 0.5),
      latencyP90: quantile(sent.filter((r) => !r.error).map((r) => r.totalMs), 0.9),
      ttftMedian: quantile(sent.flatMap((r) => (r.ttftMs == null ? [] : [r.ttftMs])), 0.5),
      costTotal: rows.reduce((t, r) => t + r.costUsd, 0),
      inputTokens: rows.reduce((t, r) => t + r.usage.inputTokens, 0),
      outputTokens: rows.reduce((t, r) => t + r.usage.outputTokens, 0),
      thinkingTokens: rows.reduce((t, r) => t + r.usage.thinkingTokens, 0),
    };
  });
}

function cell(rows: BenchRow[]): string {
  if (!rows.length) return '–';
  return rows
    .map((r) => {
      if (r.error && !r.attempts) return '✗ request failed';
      const mark = r.success ? (r.attempts > 1 ? '✓ after retry' : '✓') : r.error ? '✗ error' : `✗ ${r.sectionsImported}/${r.sectionsExpected} sections`;
      return `${mark} · ${secs(r.totalMs)} · ${usd(r.costUsd)}`;
    })
    .join('<br>');
}

/** A run that never got a reply (rate limit, quota, busy model or network error), even after the pauses. */
export function noReply(r: BenchRow): boolean {
  return !r.success && transientError(r.error) !== null;
}

/** One line per model that lost runs without a reply, with the success rate over the runs that got one. */
function noReplyNotes(file: BenchFile, nameOf: (model: string) => string): string[] {
  return file.contenders.flatMap((c) => {
    const rows = file.rows.filter((r) => r.model === c.model);
    const lost = rows.filter(noReply);
    if (!lost.length) return [];
    const kinds = new Set(lost.map((r) => transientError(r.error)));
    const why = [kinds.has('rate limit') && 'a rate-limit or quota error (429)', kinds.has('model busy') && 'a busy error (503)', kinds.has('network error') && 'a network error'].filter(Boolean).join(' or ');
    const answered = rows.length - lost.length;
    const ok = rows.filter((r) => r.success).length;
    return [
      `- **${nameOf(c.model)}: ${lost.length} of ${rows.length} run${rows.length === 1 ? '' : 's'} got no reply.** ${lost.length === 1 ? 'The request' : 'The requests'} failed with ${why}, even after ${PAUSES}, so ${lost.length === 1 ? 'it says' : 'they say'} nothing about the model’s output; ${lost.length === 1 ? 'it is' : 'they are'} counted as ${lost.length === 1 ? 'a failure' : 'failures'} above. Of the ${answered} run${answered === 1 ? '' : 's'} that got a reply, ${ok} succeeded (${answered ? Math.round((100 * ok) / answered) : 0}%).`,
    ];
  });
}

export function renderReport(file: BenchFile, resultsPath: string): string {
  const sums = summarise(file);
  const cs = file.contenders;
  const nameOf = (model: string) => cs.find((c) => c.model === model)?.name ?? model;
  const date = file.startedAt.slice(0, 10);
  const out: string[] = [];

  if (file.mock) {
    out.push('> **MOCK RUN — a local fake API answered every request. These are not model results.** This file only checks that the benchmark pipeline works. Real results are written to RESULTS.md by `npm run bench` with API keys.', '');
  }
  out.push(
    `# Results: structured JSON output on ${cs.map((c) => `${c.name} (\`${c.model}\`)`).join(' and ')}`,
    '',
    `Baseline task set: ${file.tasks.length} tasks × ${file.repeat} run${file.repeat > 1 ? 's' : ''} per model, run on ${date} through the extension's own code path ` +
      `(prompt builder → official SDK with streaming → JSON Schema validation → one retry that includes the error messages). Effort/thinking level: \`${file.effort}\`.`,
    '',
    '| Model | Success | Valid JSON, 1st reply | Matches schema, 1st reply | Retried → fixed | Latency, median (p90) | First token, median | Cost, whole set | Cost per task |',
    '|---|---|---|---|---|---|---|---|---|',
  );
  for (const s of sums) {
    out.push(
      `| ${s.name} \`${s.model}\` | ${frac(s.success, s.runs)} | ${frac(s.firstJson, s.runs)} | ${frac(s.firstSchema, s.runs)} | ${s.retried} → ${s.fixedByRetry} | ${secs(s.latencyMedian)} (${secs(s.latencyP90)}) | ${secs(s.ttftMedian)} | ${usd(s.costTotal)} | ${usd(s.runs ? s.costTotal / s.runs : 0)} |`,
    );
  }
  out.push(
    '',
    '- **Success**: the final reply is valid JSON, matches the task schema (including InsightFlow’s own checks: X’s weighted 280-character limit, Mermaid diagram rules, item counts, text lengths), and every section was imported, after at most one retry.',
    '- **Valid JSON, 1st reply**: the first reply parses with `JSON.parse`. **Matches schema** also requires it to pass validation with no retry.',
    '- **Latency**: from sending the request to the last streamed token, retry included, measured in the client. **First token**: until the first answer text streams in (thinking happens before it).',
    `- **Cost**: tokens reported by each API × paid list price (thinking tokens are billed as output). ${cs
      .map((c) => {
        const pr = c.pricing;
        const note = pr.note.replace(/\.$/, '').replace(/^./, (x) => x.toLowerCase());
        return `${c.name}: $${pr.inputPerM.toFixed(2)} / $${pr.outputPerM.toFixed(2)} per million input / output tokens (${note}; [source](${pr.source}), checked ${pr.checked}).`;
      })
      .join(' ')}${file.freeTier ? ' **This run used the Gemini API free tier, so nothing was billed**; the cost columns show what the same tokens cost on the paid tier.' : ''}`,
    `- Tokens used: ${sums.map((s) => `${s.name} ${s.inputTokens.toLocaleString('en-US')} in / ${s.outputTokens.toLocaleString('en-US')} out (${s.thinkingTokens.toLocaleString('en-US')} thinking)`).join('; ')}.`,
    ...(file.freeTier ? ['- On the free tier, a request can wait in Google’s queue before the model starts answering. That time is part of the latency and first-token figures, so they reflect the free tier’s load at the time of the run, not only the model’s speed.'] : []),
    ...noReplyNotes(file, nameOf),
    '',
    '## Per task',
    '',
    `| Task | Sections | ${cs.map((c) => c.name).join(' | ')} |`,
    `|---|---|${cs.map(() => '---').join('|')}|`,
  );
  for (const t of file.tasks) {
    out.push(`| ${t.label} (\`${t.id}\`) | ${t.sections.length} | ${cs.map((c) => cell(file.rows.filter((r) => r.task === t.id && r.model === c.model))).join(' | ')} |`);
  }

  const waits = file.rows.filter((r) => (r.rateLimitWaits ?? 0) > 0).length;
  const lostAfterWaits = file.rows.filter((r) => (r.rateLimitWaits ?? 0) > 0 && noReply(r)).length;
  const problems = file.rows.filter((r) => r.firstIssues.length || r.error || !r.firstSchemaValid || !r.success);
  out.push('', '## First-reply problems and errors', '');
  if (!problems.length) out.push('None: every first reply was valid JSON that matched the schema.');
  for (const r of problems) {
    const first = r.error ? `request error: ${r.error.split(/ [{[]/)[0]!.trim()}${noReply(r) ? ` (no reply after ${PAUSES})` : ''}` : r.firstIssues.length ? r.firstIssues.join('; ') : r.firstJsonValid ? 'the first reply did not match the schema' : 'the first reply was not valid JSON';
    out.push(`- **${nameOf(r.model)} · ${r.task}${file.repeat > 1 ? ` (run ${r.repeat})` : ''}**: ${first}${r.attempts > 1 ? (r.success ? ' → fixed by the retry.' : ` → still invalid after the retry${r.finalIssues.length ? `: ${r.finalIssues.join('; ')}` : ''}.`) : ''}`);
  }

  out.push(
    '',
    '## How it was run',
    '',
    `- \`npm run bench -- ${[`--models ${cs.map((c) => c.model).join(',')}`, file.repeat > 1 ? `--repeat ${file.repeat}` : '', file.freeTier ? '--free-tier' : ''].filter(Boolean).join(' ')}\` (see \`bench/run.ts\`); task set in \`bench/tasks.ts\`, built from the saved pages in \`tests/fixtures/site\` with the extension's own extraction and prompts.`,
    `- Runs are sequential, the models interleaved task by task.${waits ? ` ${waits} run${waits === 1 ? '' : 's'} got no reply at first (rate limit, busy model or network error) and ${waits === 1 ? 'was' : 'were'} started again after a pause; only the last attempt is counted${lostAfterWaits ? ` (${lostAfterWaits === waits ? (waits === 1 ? 'it' : 'all of them') : lostAfterWaits} still got no reply, see above)` : ''}.` : ''} Node ${file.node}; ${Object.entries(file.sdks).map(([k, v]) => `\`${k}\` ${v}`).join(', ')}.`,
    `- Raw data for every run (tokens, timings, validation issues): [\`${resultsPath}\`](${resultsPath}).`,
    '',
  );
  return out.join('\n');
}

// CLI: re-render RESULTS.md from a saved results file.
if (process.argv[1] && /report\.ts$/.test(process.argv[1])) {
  const path = process.argv[2];
  if (!path) {
    console.error('Usage: npx tsx bench/report.ts bench/results/<file>.json');
    process.exit(1);
  }
  const file = JSON.parse(readFileSync(path, 'utf8')) as BenchFile;
  const root = join(import.meta.dirname, '..');
  const target = file.mock ? join(root, 'bench', 'results', 'mock-report.md') : join(root, 'RESULTS.md');
  writeFileSync(target, renderReport(file, relative(root, path).replaceAll('\\', '/')));
  console.log(`Wrote ${target}`);
}

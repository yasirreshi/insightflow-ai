/**
 * Baseline benchmark: run the task set on two (or more) API models through the extension's own
 * code path (prompt builder → official SDK, streaming → schema validation → one retry with the
 * errors) and record success, valid-JSON rate, latency and cost.
 *
 *   npm run bench                                   # Gemini 3.6 Flash and Gemini 3.5 Flash-Lite, every task once
 *   npm run bench -- --free-tier                    # same, noting in RESULTS.md that nothing was billed
 *   npm run bench -- --repeat 2                     # every task twice per model
 *   npm run bench -- --models gemini-3.6-flash,claude-haiku-5-5 --tasks article-quick,article-x-thread
 *   npm run bench -- --mock                         # pipeline check against a local fake API (not real results)
 *
 * --models takes model ids. Ids starting with "gemini" go through the Gemini client, ids starting
 * with "claude" through the Claude client.
 *
 * Credentials: GEMINI_API_KEY (and ANTHROPIC_API_KEY for Claude models), from the environment or a
 * git-ignored .env.local file. For Claude, an `ant auth login` profile also works when
 * ANTHROPIC_API_KEY is unset.
 *
 * Real runs write bench/results/<time>.json and regenerate RESULTS.md. Mock runs write
 * bench/results/mock-*.json and bench/results/mock-report.md only, so they can never be mistaken
 * for model results.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { BASELINE, jobFor, type BaselineTask } from './tasks';
import { renderReport, transientError, TRANSIENT_WAITS_S, type BenchFile, type BenchRow, type Contender } from './report';
import { buildTaskSchema, jsonTaskKey } from '../src/core/llm/schema';
import { runStructured } from '../src/core/llm/runner';
import { createStream, describeApiError, type StreamFn } from '../src/core/llm/clients';
import { API_MODELS, modelName, pricingFor } from '../src/core/llm/models';
import type { ApiEffort, ApiProviderId } from '../src/core/types';
import { fullSchemaFromWire, sampleFromSchema, startMockApi, type MockServer } from '../tests/support/mockApi';

const ROOT = join(import.meta.dirname, '..');
const RESULTS_DIR = join(ROOT, 'bench', 'results');
export const DEFAULT_MODELS = ['gemini-3.6-flash', 'gemini-3.5-flash-lite'];

interface Args {
  contenders: Contender[];
  tasks: BaselineTask[];
  repeat: number;
  effort: ApiEffort;
  mock: boolean;
  freeTier: boolean;
}

export function contenderFor(model: string): Contender {
  const provider: ApiProviderId | null = /^gemini/i.test(model) ? 'gemini-flash' : /^claude/i.test(model) ? 'claude-haiku' : null;
  if (!provider) throw new Error(`Cannot tell which API serves "${model}": use a model id that starts with "gemini" or "claude".`);
  return { provider, model, name: modelName(provider, model), pricing: pricingFor(provider, model) };
}

function parseArgs(argv: string[]): Args {
  const get = (name: string) => {
    const i = argv.indexOf(`--${name}`);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const models = get('models')?.split(',').map((m) => m.trim()).filter(Boolean) ?? DEFAULT_MODELS;
  if (new Set(models).size !== models.length) throw new Error('--models lists the same model twice');
  const contenders = models.map(contenderFor);
  const ids = get('tasks')?.split(',');
  const tasks = ids ? ids.map((id) => BASELINE.find((t) => t.id === id) ?? fail(`Unknown task "${id}". Tasks: ${BASELINE.map((t) => t.id).join(', ')}`)) : BASELINE;
  const repeat = Number(get('repeat') ?? 1);
  if (!Number.isInteger(repeat) || repeat < 1 || repeat > 10) throw new Error('--repeat must be 1–10');
  const effort = (get('effort') ?? 'low') as ApiEffort;
  if (effort !== 'low' && effort !== 'medium') throw new Error('--effort must be low or medium');
  return { contenders, tasks, repeat, effort, mock: argv.includes('--mock'), freeTier: argv.includes('--free-tier') };
}

function fail(msg: string): never {
  throw new Error(msg);
}

function loadKeys(): Record<ApiProviderId, string> {
  const env = join(ROOT, '.env.local');
  if (existsSync(env)) process.loadEnvFile(env);
  return { 'gemini-flash': (process.env.GEMINI_API_KEY ?? process.env.GOOGLE_API_KEY ?? '').trim(), 'claude-haiku': (process.env.ANTHROPIC_API_KEY ?? '').trim() };
}

/** Mock only: the first reply to every X-thread task breaks the 280-character rule, to exercise the retry path. */
function mockAnswerer() {
  const broken = new Set<string>();
  return (req: { wire: Parameters<typeof fullSchemaFromWire>[0]; vendor: string; body: Record<string, unknown>; path: string }) => {
    const task = String(req.wire.properties?.task?.enum?.[0]);
    const key = `${req.path}:${task}`;
    if (task === 'x' && !broken.has(key)) {
      broken.add(key);
      const v = sampleFromSchema(fullSchemaFromWire(req.wire)) as { sections: Record<string, string[]> };
      v.sections.x_thread![1] = 'Too long. '.repeat(40).trim();
      return { text: JSON.stringify(v) };
    }
    return {};
  };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const keys = loadKeys();
  let mock: MockServer | null = null;
  if (args.mock) {
    mock = await startMockApi(mockAnswerer());
  } else {
    if (args.contenders.some((c) => c.provider === 'gemini-flash') && !keys['gemini-flash']) {
      console.error(`Missing GEMINI_API_KEY (environment or .env.local). Get one at ${API_MODELS['gemini-flash'].keyUrl}.`);
      process.exit(2);
    }
    if (args.contenders.some((c) => c.provider === 'claude-haiku') && !keys['claude-haiku']) {
      console.log('ANTHROPIC_API_KEY is not set: using the Anthropic SDK default credentials (an `ant auth login` profile).');
    }
  }

  const streams = new Map<ApiProviderId, StreamFn>();
  for (const c of args.contenders) {
    if (!streams.has(c.provider)) streams.set(c.provider, createStream(c.provider, mock ? 'mock-key' : keys[c.provider], mock ? { baseUrl: mock.url } : {}));
  }

  const rows: BenchRow[] = [];
  const started = new Date();
  const total = args.tasks.length * args.contenders.length * args.repeat;
  console.log(
    `${args.mock ? 'MOCK run (local fake API, not model results)' : 'Benchmark'}: ${args.tasks.length} tasks × ${args.contenders.map((c) => c.model).join(' & ')} × ${args.repeat} = ${total} runs, effort ${args.effort}\n`,
  );

  for (let r = 1; r <= args.repeat; r++) {
    for (const t of args.tasks) {
      // Interleave the models task by task, so a slow minute on the network hits both alike.
      for (const c of args.contenders) {
        const job = jobFor(t, c.provider);
        const schema = buildTaskSchema(jsonTaskKey(job.task, job.synthesisOf), job.expectedSections);
        let row: BenchRow | null = null;
        let rateLimitWaits = 0;
        for (;;) {
          const t0 = performance.now();
          try {
            const res = await runStructured({ provider: c.provider, model: c.model, effort: args.effort, prompt: job.prompt, schema, stream: streams.get(c.provider)! });
            const rec = res.record;
            const first = rec.attempts[0];
            const last = rec.attempts[rec.attempts.length - 1];
            row = {
              task: t.id,
              label: t.label,
              provider: c.provider,
              model: c.model,
              repeat: r,
              promptChars: job.prompt.length,
              sectionsExpected: schema.keys.length,
              sectionsImported: res.sections.length,
              attempts: rec.attempts.length,
              firstJsonValid: !!first?.jsonValid,
              firstSchemaValid: !!first?.valid,
              success: rec.valid && res.sections.length === schema.keys.length,
              firstIssues: (first?.issues ?? []).slice(0, 6).map((i) => `${i.path.replace(/^\$\.sections\./, '')}: ${i.message}`),
              finalIssues: rec.valid ? [] : (last?.issues ?? []).slice(0, 6).map((i) => `${i.path.replace(/^\$\.sections\./, '')}: ${i.message}`),
              ttftMs: first?.ttftMs ?? null,
              totalMs: rec.totalMs,
              wallMs: performance.now() - t0,
              usage: rec.usage,
              costUsd: rec.costUsd,
              stopReasons: rec.attempts.map((a) => a.stopReason),
              error: last?.error,
              rateLimitWaits,
            };
          } catch (e) {
            row = {
              task: t.id, label: t.label, provider: c.provider, model: c.model, repeat: r, promptChars: job.prompt.length,
              sectionsExpected: schema.keys.length, sectionsImported: 0, attempts: 0, firstJsonValid: false, firstSchemaValid: false, success: false,
              firstIssues: [], finalIssues: [], ttftMs: null, totalMs: 0, wallMs: performance.now() - t0,
              usage: { inputTokens: 0, outputTokens: 0, thinkingTokens: 0 }, costUsd: 0, stopReasons: [], error: describeApiError(e), rateLimitWaits,
            };
          }
          // No reply (rate limit, busy model, network) says nothing about the model's output: wait and run the same task again.
          const transient = transientError(row.error);
          if (transient && rateLimitWaits < TRANSIENT_WAITS_S.length) {
            const s = TRANSIENT_WAITS_S[rateLimitWaits++]!;
            console.log(`      ${transient} on ${c.model}; waiting ${s} s and running ${t.id} again`);
            await sleep(s * 1000);
            continue;
          }
          break;
        }
        rows.push(row);
        const mark = row.success ? (row.attempts > 1 ? 'ok (after retry)' : 'ok') : 'FAILED';
        console.log(
          `[${rows.length}/${total}] ${c.model.padEnd(22)} ${t.id.padEnd(20)} ${mark.padEnd(16)} ` +
            `${(row.totalMs / 1000).toFixed(1)} s  $${row.costUsd.toFixed(5)}  ${row.usage.inputTokens} in / ${row.usage.outputTokens} out` +
            (row.error ? `\n      ${row.error}` : '') +
            (row.firstIssues.length ? `\n      1st reply: ${row.firstIssues.join(' | ')}` : ''),
        );
      }
    }
  }
  await mock?.close();

  const file: BenchFile = {
    mock: args.mock,
    freeTier: args.freeTier,
    startedAt: started.toISOString(),
    finishedAt: new Date().toISOString(),
    node: process.version,
    sdks: sdkVersions(),
    effort: args.effort,
    repeat: args.repeat,
    contenders: args.contenders,
    tasks: args.tasks.map((t) => ({ id: t.id, label: t.label, task: t.task, source: t.source.file, sections: jobFor(t, args.contenders[0]!.provider).expectedSections })),
    rows,
  };
  mkdirSync(RESULTS_DIR, { recursive: true });
  const stamp = started.toISOString().replace(/[:.]/g, '-');
  const jsonPath = join(RESULTS_DIR, `${args.mock ? 'mock-' : ''}${stamp}.json`);
  writeFileSync(jsonPath, JSON.stringify(file, null, 2));
  const reportPath = args.mock ? join(RESULTS_DIR, 'mock-report.md') : join(ROOT, 'RESULTS.md');
  writeFileSync(reportPath, renderReport(file, jsonPath.slice(ROOT.length + 1).replaceAll('\\', '/')));
  console.log(`\nResults: ${jsonPath}\nReport:  ${reportPath}`);
}

function sdkVersions(): Record<string, string> {
  const read = (p: string) => {
    try {
      return (JSON.parse(readFileSync(join(ROOT, 'node_modules', p, 'package.json'), 'utf8')) as { version: string }).version;
    } catch {
      return 'unknown';
    }
  };
  return { '@anthropic-ai/sdk': read('@anthropic-ai/sdk'), '@google/genai': read('@google/genai') };
}

if (process.argv[1] && /run\.ts$/.test(process.argv[1])) {
  main().catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  });
}

import 'fake-indexeddb/auto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SECTIONS } from '../../src/core/prompts/sections';
import { taskSections } from '../../src/core/prompts/tasks';
import { buildTaskSchema, jsonTaskKey, sectionContent, sectionKey, shapeOf, wireSchema, type JsonSchema } from '../../src/core/llm/schema';
import { formatIssues, parseAndValidate } from '../../src/core/llm/validate';
import { parsePartialJson } from '../../src/core/llm/partialJson';
import { breakReply, retryMessage, runStructured, usableSections } from '../../src/core/llm/runner';
import { claudeStream, geminiStream, type StreamFn, type StreamRequest } from '../../src/core/llm/clients';
import { costUsd } from '../../src/core/llm/models';
import { importStructured } from '../../src/core/llm/importer';
import { parseThread } from '../../src/core/social/thread';
import { extractMermaid } from '../../src/core/contract/parser';
import { prepareJob } from '../../src/core/jobs';
import { manualDocument } from '../../src/core/document';
import { DEFAULT_SETTINGS, mergeSettings } from '../../src/core/settings';
import { Library } from '../../src/core/library/repo';
import { InsightDB } from '../../src/core/library/db';
import type { TaskId } from '../../src/core/types';
import { sampleFromSchema, startMockApi, type MockServer } from '../support/mockApi';

const ALL_TASKS: TaskId[] = ['quick', 'full-pack', 'research-pack', 'summarise', 'analyse', 'explain', 'beyond', 'linkedin', 'x', 'discuss', 'visual'];

function quickSchema() {
  return buildTaskSchema('quick', taskSections('quick'));
}

function walk(s: JsonSchema, visit: (s: JsonSchema) => void) {
  visit(s);
  for (const v of Object.values(s.properties ?? {})) walk(v, visit);
  if (s.items) walk(s.items, visit);
}

describe('JSON schema for API replies', () => {
  it('gives every catalogue section a distinct JSON key', () => {
    const keys = SECTIONS.map((s) => sectionKey(s.id));
    expect(new Set(keys).size).toBe(keys.length);
    expect(sectionKey('summary.key_findings')).toBe('summary_key_findings');
    expect(sectionKey('part.summary@3')).toBe('part_summary_3');
  });

  it('builds a schema for every task, with all sections required and no extra keys allowed', () => {
    for (const task of ALL_TASKS) {
      const ids = taskSections(task);
      const ts = buildTaskSchema(jsonTaskKey(task), ids);
      const sections = ts.schema.properties!.sections!;
      expect(sections.required).toEqual(ids.map(sectionKey));
      expect(sections.additionalProperties).toBe(false);
      expect(ts.schema.properties!.task!.enum).toEqual([task]);
      // A generated sample satisfies its own schema.
      const sample = JSON.stringify(sampleFromSchema(ts.schema));
      expect(parseAndValidate(sample, ts.schema).issues, task).toEqual([]);
    }
  });

  it('types sections by shape', () => {
    expect(shapeOf('summary.key_findings')).toEqual({ type: 'bullets', min: 5, max: 8, evidence: true });
    expect(shapeOf('x.thread')).toMatchObject({ type: 'thread' });
    expect(shapeOf('x.post')).toEqual({ type: 'text', platform: 'x' });
    expect(shapeOf('visual.mindmap')).toEqual({ type: 'mermaid', keyword: 'mindmap' });
    expect(shapeOf('visual.concept_map')).toEqual({ type: 'mermaid', keyword: 'flowchart' });
    expect(shapeOf('summary.thirty_second')).toEqual({ type: 'markdown', maxChars: 800 });
    expect(shapeOf('part.findings@2')).toMatchObject({ type: 'bullets' });
  });

  it('sends Claude only the keywords its structured outputs accept', () => {
    const full = buildTaskSchema('full-pack', taskSections('full-pack')).schema;
    const wire = wireSchema(full, 'anthropic');
    walk(wire, (s) => {
      for (const k of Object.keys(s)) expect(['type', 'description', 'properties', 'required', 'additionalProperties', 'items', 'enum', 'minItems']).toContain(k);
      if (s.minItems !== undefined) expect(s.minItems).toBeLessThanOrEqual(1);
      if (s.type === 'object') expect(s.additionalProperties).toBe(false);
    });
  });

  it('keeps item counts for Gemini but never InsightFlow-only keywords', () => {
    const full = buildTaskSchema('full-pack', taskSections('full-pack')).schema;
    const wire = wireSchema(full, 'google');
    const text = JSON.stringify(wire);
    expect(text).not.toMatch(/"x-|"minLength"|"maxLength"|"pattern"/);
    expect(wire.properties!.sections!.properties!.summary_key_findings).toMatchObject({ minItems: 5, maxItems: 8 });
  });
});

describe('reply validation', () => {
  const schema = quickSchema().schema;
  const good = () => sampleFromSchema(schema) as { task: string; sections: Record<string, unknown> };

  it('accepts a valid reply', () => {
    const r = parseAndValidate(JSON.stringify(good()), schema);
    expect(r).toMatchObject({ jsonValid: true, issues: [] });
  });

  it('reports invalid JSON, with a hint for code fences', () => {
    const r = parseAndValidate('```json\n{"task":"quick"}\n```', schema);
    expect(r.jsonValid).toBe(false);
    expect(r.issues[0]!.message).toMatch(/invalid JSON[\s\S]*code fence/);
    expect(parseAndValidate('{"task":"quick","sec', schema).issues[0]!.message).toMatch(/cut off/);
    expect(parseAndValidate('', schema).issues[0]!.message).toMatch(/empty/);
  });

  it('names the path of each problem', () => {
    const v = good();
    v.task = 'analyse';
    delete v.sections.summary_takeaways;
    (v.sections as Record<string, unknown>).extra = 'x';
    (v.sections.summary_key_findings as unknown[]).length = 2;
    (v.sections.summary_thirty_second as unknown) = '   ';
    const msgs = formatIssues(parseAndValidate(JSON.stringify(v), schema).issues);
    expect(msgs).toContain('$.task: must be one of "quick"');
    expect(msgs).toContain('$.sections: is missing the required key "summary_takeaways"');
    expect(msgs).toContain('$.sections: has an unexpected key "extra"');
    expect(msgs).toContain('$.sections.summary_key_findings: has 2 items; at least 5 required');
    expect(msgs).toContain('$.sections.summary_thirty_second: is empty');
  });

  it('checks evidence tags, X weighted length, Mermaid and hex colours', () => {
    const s = buildTaskSchema('full-pack', taskSections('full-pack')).schema;
    const v = sampleFromSchema(s) as { sections: Record<string, unknown> };
    (v.sections.summary_key_findings as { evidence: string }[])[0]!.evidence = 'X';
    // 250 light characters + 2 spaces + a URL (23) + 20 emoji (2 each) = 315
    (v.sections.x_thread as string[])[1] = 'é'.repeat(250) + ' https://example.org/a/very/long/link ' + '🙂'.repeat(20);
    v.sections.visual_concept_map = 'graph\nA-->B';
    (v.sections.visual_infographic_spec as { palette: string[] }).palette[0] = 'navy';
    const issues = parseAndValidate(JSON.stringify(v), s).issues;
    const at = (p: string) => issues.find((i) => i.path === p)?.message ?? '';
    expect(at('$.sections.summary_key_findings[0].evidence')).toMatch(/one of "S", "I"/);
    expect(at('$.sections.x_thread[1]')).toBe('is 315 characters as X counts them; the maximum is 280. Shorten it.');
    expect(at('$.sections.visual_concept_map')).toMatch(/Mermaid code must start with a direction line/);
    expect(at('$.sections.visual_infographic_spec.palette[0]')).toMatch(/does not match/);
  });

  it('flags forbidden Mermaid directives but allows free text in mind maps', () => {
    const s = buildTaskSchema('visual', ['visual.mindmap', 'visual.infographic_spec', 'visual.image_prompt']).schema;
    const v = sampleFromSchema(s) as { sections: Record<string, unknown> };
    v.sections.visual_mindmap = 'mindmap\n  root((Styles))\n    style transfer\n    class imbalance';
    expect(parseAndValidate(JSON.stringify(v), s).issues).toEqual([]);
    v.sections.visual_mindmap = 'mindmap\n  root((A))\n    B<br>C\n    D';
    expect(formatIssues(parseAndValidate(JSON.stringify(v), s).issues)).toMatch(/HTML tags/);
  });
});

describe('partial JSON while streaming', () => {
  const full = JSON.stringify({ task: 'quick', sections: { summary_thirty_second: 'Line "one"\nline two é', summary_key_findings: [{ evidence: 'S', point: 'A' }, { evidence: 'I', point: 'B' }], n: 12.5, ok: true } });

  it('never throws on any prefix, and the complete text parses fully', () => {
    for (let i = 0; i <= full.length; i++) expect(() => parsePartialJson(full.slice(0, i))).not.toThrow();
    expect(parsePartialJson(full)).toEqual(JSON.parse(full));
  });

  it('shows strings as they grow', () => {
    const cut = full.indexOf('line two') + 4;
    const v = parsePartialJson(full.slice(0, cut)) as { sections: { summary_thirty_second: string } };
    expect(v.sections.summary_thirty_second).toBe('Line "one"\nline');
  });

  it('leaves out numbers that may still be growing', () => {
    expect(parsePartialJson('{"a": 12')).toEqual({});
    expect(parsePartialJson('{"a": 12,')).toEqual({ a: 12 });
  });
});

describe('JSON → stored section text', () => {
  it('writes bullets with evidence tags, threads, Mermaid and briefs as S1 stores them', () => {
    expect(sectionContent('summary.key_findings', [{ evidence: 'S', point: 'Grounded.' }, { evidence: 'I', point: 'Likely.' }])).toBe('- [S] Grounded.\n- [I] Likely.');
    const thread = sectionContent('x.thread', ['One.', 'Two.', 'Three.']);
    expect(parseThread(thread)).toEqual(['One.', 'Two.', 'Three.']);
    const mm = sectionContent('visual.concept_map', 'flowchart LR\n  A --> B');
    expect(extractMermaid(mm)?.code).toBe('flowchart LR\n  A --> B');
    const brief = sectionContent('visual.infographic_spec', { purpose: 'P', audience: 'A', layout: 'L', panels: ['x', 'y'], exact_text: ['42%'], visual_metaphor: 'M', style: 'S', palette: ['#000000', '#FFFFFF', '#1E3A8A'], aspect_ratio: '4:5' });
    expect(brief).toContain('**Panels:**\n1. x\n2. y');
    expect(brief).toContain('- "42%"');
    expect(sectionContent('visual.image_prompt', { prompt: 'A lab.', avoid: ['logos', 'text'] })).toBe('A lab.\n\nAvoid: logos, text');
  });

  it('keeps only the sections without validation problems', () => {
    const ts = quickSchema();
    const v = sampleFromSchema(ts.schema);
    const issues = [{ path: '$.sections.summary_key_findings[2].point', message: 'x' }];
    expect(usableSections(ts, v, issues).map((s) => s.id)).toEqual(['summary.thirty_second', 'summary.takeaways']);
  });
});

/** A scripted stream: each call returns the next reply. Records the requests it received. */
function scripted(replies: (string | Error)[], seen: StreamRequest[] = []): StreamFn {
  return async (req) => {
    seen.push(structuredClone({ ...req, signal: undefined, onText: undefined }));
    const next = replies[seen.length - 1] ?? replies[replies.length - 1]!;
    if (next instanceof Error) throw next;
    for (const piece of next.match(/[\s\S]{1,25}/g) ?? []) req.onText?.(piece);
    return { text: next, usage: { inputTokens: 1000, outputTokens: 400, thinkingTokens: 50 }, stopReason: 'end', ttftMs: 120, totalMs: 900 };
  };
}

describe('runner: validate every reply, retry once with the error', () => {
  const ts = quickSchema();
  const valid = JSON.stringify(sampleFromSchema(ts.schema));
  const tooFew = (() => {
    const v = sampleFromSchema(ts.schema) as { sections: { summary_key_findings: unknown[] } };
    v.sections.summary_key_findings.length = 2;
    return JSON.stringify(v);
  })();
  const base = { provider: 'gemini-flash' as const, model: 'gemini-3.8-flash', effort: 'low' as const, prompt: 'PROMPT', schema: ts };

  it('makes one request when the first reply is valid', async () => {
    const seen: StreamRequest[] = [];
    const events: string[] = [];
    const r = await runStructured({ ...base, stream: scripted([valid], seen), onEvent: (e) => events.push(e.type) });
    expect(r.record.valid).toBe(true);
    expect(r.record.attempts).toHaveLength(1);
    expect(r.sections.map((s) => s.id)).toEqual(['summary.thirty_second', 'summary.key_findings', 'summary.takeaways']);
    expect(events[0]).toBe('attempt');
    expect(events).toContain('text');
    expect(seen[0]!.turns).toEqual([{ role: 'user', content: 'PROMPT' }]);
    expect(r.record.costUsd).toBeCloseTo(costUsd('gemini-flash', { inputTokens: 1000, outputTokens: 400, thinkingTokens: 50 }));
  });

  it('retries once, sending back its reply and the validation errors', async () => {
    const seen: StreamRequest[] = [];
    const r = await runStructured({ ...base, stream: scripted([tooFew, valid], seen) });
    expect(r.record.attempts.map((a) => a.valid)).toEqual([false, true]);
    expect(r.record.valid).toBe(true);
    const turns = seen[1]!.turns;
    expect(turns.map((t) => t.role)).toEqual(['user', 'assistant', 'user']);
    expect(turns[1]!.content).toBe(tooFew);
    expect(turns[2]!.content).toContain('$.sections.summary_key_findings: has 2 items; at least 5 required');
    expect(turns[2]!.content).toContain('Send the complete corrected JSON object again');
    expect(r.record.usage.inputTokens).toBe(2000);
  });

  it('stops after the retry when it is still invalid, keeping the valid sections', async () => {
    const r = await runStructured({ ...base, stream: scripted([tooFew, tooFew]) });
    expect(r.record.attempts).toHaveLength(2);
    expect(r.record.valid).toBe(false);
    expect(r.sections.map((s) => s.id)).toEqual(['summary.thirty_second', 'summary.takeaways']);
  });

  it('retries invalid JSON without an assistant turn when the reply was empty', async () => {
    const seen: StreamRequest[] = [];
    await runStructured({ ...base, stream: scripted(['', valid], seen) });
    expect(seen[1]!.turns).toHaveLength(1);
    expect(seen[1]!.turns[0]!.content).toMatch(/^PROMPT\n\nYour previous reply failed validation/);
  });

  it('"Test the retry": removes a section from the first reply only, says so, and retries with the real error', async () => {
    const seen: StreamRequest[] = [];
    const r = await runStructured({ ...base, breakFirstReply: true, stream: scripted([valid, valid], seen) });
    const [first, second] = r.record.attempts;
    expect(first!.altered).toBe('Test the retry: the section "summary_thirty_second" was removed from the model\'s reply before validation.');
    expect(first!.raw).not.toContain('summary_thirty_second');
    expect(first!.issues).toEqual([{ path: '$.sections', message: 'is missing the required key "summary_thirty_second"' }]);
    expect(seen[1]!.turns[2]!.content).toContain('- $.sections: is missing the required key "summary_thirty_second"');
    expect(second!.altered).toBeUndefined();
    expect(second!.valid).toBe(true);
    expect(r.record.valid).toBe(true);
  });

  it('breakReply leaves replies that are not JSON objects with sections alone', () => {
    expect(breakReply('not json', ts)).toBeNull();
    expect(breakReply('{"task":"quick"}', ts)).toBeNull();
    expect(breakReply('{"task":"quick","sections":{"other":1}}', ts)).toBeNull();
    expect(JSON.parse(breakReply(valid, ts)!.text).sections).not.toHaveProperty('summary_thirty_second');
  });

  it('does not retry a failed request (bad key, quota, network)', async () => {
    const r = await runStructured({ ...base, stream: scripted([new Error('boom')]) });
    expect(r.record.attempts).toHaveLength(1);
    expect(r.record.attempts[0]!.error).toBe('boom');
    expect(r.record.valid).toBe(false);
  });

  it('stops quietly when cancelled', async () => {
    const ctl = new AbortController();
    ctl.abort();
    const abortErr = Object.assign(new Error('aborted'), { name: 'AbortError' });
    const r = await runStructured({ ...base, signal: ctl.signal, stream: scripted([abortErr]) });
    expect(r.aborted).toBe(true);
    expect(r.record.attempts).toHaveLength(0);
  });

  it('mentions the output limit when a reply was cut off', () => {
    expect(retryMessage([{ path: '$', message: 'invalid JSON' }], 'max_tokens')).toContain('cut off at the output limit');
  });
});

describe('official SDK clients against local mock APIs', () => {
  let mock: MockServer;
  let tooLongFirst = true;
  beforeAll(async () => {
    mock = await startMockApi((req) => {
      // The first Claude request gets an X post that is too long; everything else is valid.
      if (req.vendor === 'anthropic' && req.wire.properties?.task?.enum?.[0] === 'x' && tooLongFirst) {
        tooLongFirst = false;
        return { text: JSON.stringify({ task: 'x', sections: { x_post: 'word '.repeat(70) } }) };
      }
      return {};
    });
  });
  afterAll(() => mock.close());

  it('Claude: streams text, reports usage and sends the wire schema in output_config', async () => {
    const ts = quickSchema();
    const pieces: string[] = [];
    const res = await claudeStream('sk-ant-test', { baseUrl: mock.url })({ model: 'claude-haiku-5-5', system: 'SYS', turns: [{ role: 'user', content: 'hi' }], schema: ts.schema, maxTokens: 1000, effort: 'low', onText: (t) => pieces.push(t) });
    expect(pieces.length).toBeGreaterThan(1);
    expect(pieces.join('')).toBe(res.text);
    expect(parseAndValidate(res.text, ts.schema).issues).toEqual([]);
    expect(res.stopReason).toBe('end');
    expect(res.usage.inputTokens).toBe(1200);
    const req = mock.requests.at(-1)!;
    expect(req.vendor).toBe('anthropic');
    // SDK 1.x (API version 2026-10-21) sends the key as a bearer token.
    expect(req.headers.authorization ?? req.headers['x-api-key']).toContain('sk-ant-test');
    expect(req.headers['anthropic-dangerous-direct-browser-access']).toBe('true');
    expect(req.body).toMatchObject({ model: 'claude-haiku-5-5', system: 'SYS', stream: true, output_config: { effort: 'low', format: { type: 'json_schema' } } });
    expect(JSON.stringify(req.wire)).not.toMatch(/maxItems|maxLength|x-/);
  });

  it('Gemini: streams text, reports usage including thinking, and sends responseJsonSchema', async () => {
    const ts = quickSchema();
    const pieces: string[] = [];
    const res = await geminiStream('AIza-test', { baseUrl: mock.url })({ model: 'gemini-3.8-flash', system: 'SYS', turns: [{ role: 'user', content: 'hi' }], schema: ts.schema, maxTokens: 1000, effort: 'low', onText: (t) => pieces.push(t) });
    expect(pieces.length).toBeGreaterThan(1);
    expect(parseAndValidate(res.text, ts.schema).issues).toEqual([]);
    expect(res.stopReason).toBe('end');
    expect(res.usage).toMatchObject({ inputTokens: 1300, thinkingTokens: 120 });
    expect(res.usage.outputTokens).toBeGreaterThan(120);
    const req = mock.requests.at(-1)!;
    expect(req.vendor).toBe('google');
    expect(req.path).toContain('/models/gemini-3.8-flash:streamGenerateContent');
    expect(req.headers['x-goog-api-key']).toBe('AIza-test');
    expect(req.body).toMatchObject({ generationConfig: { responseMimeType: 'application/json', maxOutputTokens: 1000, thinkingConfig: { thinkingLevel: 'LOW' } } });
    expect(req.wire.properties?.sections?.properties?.summary_key_findings).toMatchObject({ minItems: 5, maxItems: 8 });
  });

  it('Gemini: a model that rejects thinkingLevel is asked again without it, once', async () => {
    const strict = await startMockApi((req) =>
      (req.body.generationConfig as { thinkingConfig?: unknown }).thinkingConfig ? { status: 400, error: 'Thinking level is not supported for this model.' } : {},
    );
    try {
      const ts = quickSchema();
      const stream = geminiStream('AIza-test', { baseUrl: strict.url });
      const req = { model: 'gemini-lite-without-levels', system: 'SYS', turns: [{ role: 'user' as const, content: 'hi' }], schema: ts.schema, maxTokens: 1000, effort: 'low' as const };
      const first = await stream(req);
      expect(parseAndValidate(first.text, ts.schema).issues).toEqual([]);
      expect(strict.requests.map((r) => 'thinkingConfig' in (r.body.generationConfig as object))).toEqual([true, false]);
      // Remembered for that model: the next request goes straight out without it.
      await stream(req);
      expect(strict.requests).toHaveLength(3);
      expect('thinkingConfig' in (strict.requests[2]!.body.generationConfig as object)).toBe(false);
    } finally {
      await strict.close();
    }
  });

  it('Gemini: other 400 errors are not retried', async () => {
    const bad = await startMockApi(() => ({ status: 400, error: 'Invalid JSON payload received.' }));
    try {
      await expect(geminiStream('AIza-test', { baseUrl: bad.url })({ model: 'gemini-3.8-flash', system: 'S', turns: [{ role: 'user', content: 'hi' }], schema: quickSchema().schema, maxTokens: 100, effort: 'low' })).rejects.toThrow();
      expect(bad.requests).toHaveLength(1);
    } finally {
      await bad.close();
    }
  });

  it('Gemini: a 503 "high demand" error says the model is busy', async () => {
    const busy = await startMockApi(() => ({ status: 503, error: 'This model is currently experiencing high demand.' }));
    try {
      const r = await runStructured({ provider: 'gemini-flash', model: 'gemini-3.5-flash-lite', effort: 'low', prompt: 'P', schema: quickSchema(), stream: geminiStream('AIza-test', { baseUrl: busy.url }) });
      expect(r.record.attempts).toHaveLength(1);
      expect(r.record.attempts[0]!.error).toMatch(/^The model is busy or unavailable right now\. Wait a moment and try again\. \(503\)/);
    } finally {
      await busy.close();
    }
  });

  it('runs the whole retry loop through the Claude SDK', async () => {
    const ts = buildTaskSchema('x', ['x.post']);
    const r = await runStructured({ provider: 'claude-haiku', model: 'claude-haiku-5-5', effort: 'low', prompt: 'P', schema: ts, stream: claudeStream('k', { baseUrl: mock.url }) });
    expect(r.record.attempts.map((a) => a.valid)).toEqual([false, true]);
    expect(r.record.attempts[0]!.issues[0]!.message).toMatch(/as X counts them; the maximum is 280/);
    const retry = mock.requests.at(-1)!.body.messages as { role: string; content: string }[];
    expect(retry.map((m) => m.role)).toEqual(['user', 'assistant', 'user']);
  });

  it('turns HTTP errors into a readable message without retrying', async () => {
    const bad = await startMockApi(() => ({ status: 401, error: 'invalid x-api-key' }));
    try {
      const r = await runStructured({ provider: 'claude-haiku', model: 'claude-haiku-5-5', effort: 'low', prompt: 'P', schema: quickSchema(), stream: claudeStream('sk-ant-api03-SECRETSECRETSECRET', { baseUrl: bad.url }) });
      expect(r.record.attempts).toHaveLength(1);
      expect(r.record.attempts[0]!.error).toMatch(/API key was rejected/);
      expect(r.record.attempts[0]!.error).not.toContain('SECRETSECRET');
    } finally {
      await bad.close();
    }
  });
});

describe('prompts and jobs for API models', () => {
  const doc = manualDocument('Test doc', 'Retrieval-augmented generation grounds answers in documents. It reduced errors by 23%.');

  it('asks API models for JSON, not text markers', () => {
    const job = prepareJob({ doc, task: 'quick', provider: 'claude-haiku', mode: 'paste', settings: DEFAULT_SETTINGS, controls: DEFAULT_SETTINGS.controls });
    expect(job.prompt).toContain('Reply with one JSON object and nothing else: {"task": "quick"');
    expect(job.prompt).toContain('"summary_key_findings": array of 5–8 objects {"evidence": "S" or "I", "point": string}');
    expect(job.prompt).not.toContain('<<<IF:');
    expect(job.prompt).toContain('SOURCE_DOCUMENT'); // the source is still fenced as untrusted data
  });

  it('keeps the marker contract for chat hand-off', () => {
    const job = prepareJob({ doc, task: 'quick', provider: 'chatgpt', mode: 'paste', settings: DEFAULT_SETTINGS, controls: DEFAULT_SETTINGS.controls });
    expect(job.prompt).toContain('<<<IF:BEGIN');
  });

  it('uses JSON wording for threads in API prompts', () => {
    const job = prepareJob({ doc, task: 'x', provider: 'gemini-flash', mode: 'paste', settings: DEFAULT_SETTINGS, controls: DEFAULT_SETTINGS.controls });
    expect(job.prompt).toContain('one array item per post, without "1/" numbering');
  });

  it('merges API settings safely', () => {
    const s = mergeSettings({ defaultProvider: 'gemini-flash', api: { models: { 'gemini-flash': ' gemini-9-flash ', 'claude-haiku': 'bad id with spaces' }, effort: 'max' } });
    expect(s.defaultProvider).toBe('gemini-flash');
    expect(s.api).toEqual({ models: { 'gemini-flash': 'gemini-9-flash', 'claude-haiku': 'claude-haiku-5-5' }, effort: 'low' });
    expect(s.budgets['claude-haiku'].promptChars).toBe(360000);
  });
});

describe('importing an API run into the library', () => {
  it('stores sections as outputs and the attempts on the job', async () => {
    const lib = new Library(new InsightDB(`t-${Math.random()}`));
    const doc = manualDocument('Doc', 'Some text about things.');
    await lib.putDocument(doc);
    const job = prepareJob({ doc, task: 'quick', provider: 'gemini-flash', mode: 'paste', settings: DEFAULT_SETTINGS, controls: DEFAULT_SETTINGS.controls });
    await lib.putJob(job);
    const ts = quickSchema();
    const run = await runStructured({ provider: 'gemini-flash', model: 'm', effort: 'low', prompt: job.prompt, schema: ts, stream: scripted([JSON.stringify(sampleFromSchema(ts.schema))]) });
    const { job: saved, outputs } = await importStructured(lib, job, run);
    expect(outputs.map((o) => o.sectionId)).toEqual(['summary.thirty_second', 'summary.key_findings', 'summary.takeaways']);
    expect(outputs[1]!.versions[0]).toMatchObject({ source: 'import', provider: 'gemini-flash', model: 'm', jobId: job.id });
    expect(saved.status).toBe('imported');
    expect(saved.api?.attempts).toHaveLength(1);
    expect(await lib.pendingJobs()).toEqual([]); // API jobs never wait for a pasted answer
  });
});

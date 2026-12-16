import { describe, expect, it } from 'vitest';
import { extractMermaid, joinRaw, parseResponse } from '../../src/core/contract/parser';
import { taskSections } from '../../src/core/prompts/tasks';
import { routeSection } from '../../src/core/prompts/sections';
import { reply } from './helpers';

const FULL = taskSections('full-pack');

describe('response parsing', () => {
  it('parses a ChatGPT-style Full Pack reply and routes sections to tabs', () => {
    const r = parseResponse(reply('chatgpt-full-pack.txt', 'IF-7K3Q9M'), FULL);
    expect(r.jobId).toBe('IF-7K3Q9M');
    expect(r.task).toBe('full-pack');
    expect(r.hasBegin && r.hasEnd).toBe(true);
    expect(r.truncated).toBe(false);
    expect(r.missing).toEqual([]);
    expect(r.sections.map((s) => s.id)).toEqual(FULL);
    const tabs = new Set(r.sections.map((s) => routeSection(s.id).tab));
    expect([...tabs].sort()).toEqual(['analysis', 'linkedin', 'summary', 'visuals', 'x']);
    const mermaid = r.sections.find((s) => s.id === 'visual.concept_map')!;
    expect(mermaid.content.startsWith('```mermaid')).toBe(true);
    expect(mermaid.content.endsWith('```')).toBe(true);
    expect(r.warnings).toEqual([]);
  });

  it('tolerates Claude-style bold-wrapped markers and a preamble', () => {
    const r = parseResponse(reply('claude-full-pack.txt', 'IF-ABC234'), FULL);
    expect(r.jobId).toBe('IF-ABC234');
    expect(r.sections).toHaveLength(FULL.length);
    expect(r.missing).toEqual([]);
    const s = r.sections[0]!;
    expect(s.content.startsWith('The authors replaced')).toBe(true);
    expect(s.content).not.toContain('**');
    const li = r.sections.find((x) => x.id === 'linkedin.post')!;
    expect(li.content.endsWith('#RAG #AI')).toBe(true);
    const m = r.sections.find((x) => x.id === 'visual.concept_map')!;
    expect(extractMermaid(m.content)?.code.startsWith('flowchart LR')).toBe(true);
  });

  it('detects truncated replies (no END marker) and keeps what arrived', () => {
    const r = parseResponse(reply('truncated.txt', 'IF-TRNC22'), taskSections('summarise'));
    expect(r.truncated).toBe(true);
    expect(r.hasEnd).toBe(false);
    expect(r.sections.map((s) => s.id)).toEqual(['summary.thirty_second', 'summary.executive']);
    expect(r.missing.length).toBe(5);
    expect(r.warnings.join(' ')).toMatch(/cut off/);
  });

  it('joins a continuation so the cut-off section is completed', () => {
    // Text copied from a chat UI has no trailing newline; the continuation resumes mid-word.
    const raw = joinRaw([reply('truncated.txt', 'IF-TRNC22').trimEnd(), reply('continuation.txt', 'IF-TRNC22')]);
    const r = parseResponse(raw, taskSections('summarise'));
    expect(r.truncated).toBe(false);
    expect(r.sections.find((s) => s.id === 'summary.executive')!.content).toContain('mid-sentence, continuing');
    expect(r.sections.map((s) => s.id)).toContain('summary.detailed');
  });

  it('keeps duplicate sections separately and preserves unknown sections', () => {
    const raw = ['<<<IF:BEGIN job=IF-DUP234 task=x>>>', '<<<IF:SECTION x.post>>>', 'one', '<<<IF:SECTION x.post>>>', 'two', '<<<IF:SECTION x.bonus_idea>>>', 'extra', '<<<IF:END job=IF-DUP234>>>'].join('\n');
    const r = parseResponse(raw, ['x.post']);
    expect(r.sections.map((s) => s.id)).toEqual(['x.post', 'x.post#2', 'x.bonus_idea']);
    expect(r.duplicates).toEqual(['x.post']);
    expect(r.unknown).toEqual(['x.bonus_idea']);
    expect(routeSection('x.bonus_idea').tab).toBe('x');
    expect(r.warnings.join(' ')).toMatch(/Duplicate/);
  });

  it('falls back to headings when markers are missing', () => {
    const r = parseResponse(reply('no-markers.txt', ''), FULL);
    expect(r.usedFallback).toBe(true);
    expect(r.sections.map((s) => s.id)).toEqual(['summary.key_findings', 'summary.takeaways', 'analysis.strengths']);
    expect(r.warnings.join(' ')).toMatch(/No section markers/);
  });

  it('joins continuations at word or line boundaries', () => {
    expect(joinRaw(['stops mid-sent', 'ence here'])).toBe('stops mid-sentence here');
    expect(joinRaw(['Line one.\n', '<<<IF:SECTION a.b>>>\nx'])).toBe('Line one.\n<<<IF:SECTION a.b>>>\nx');
    expect(joinRaw(['Ends here.', 'Next starts'])).toBe('Ends here.\nNext starts');
  });

  it('maps a marker-less reply onto a single expected section', () => {
    const r = parseResponse('Just a LinkedIn post without any markers.', ['linkedin.post']);
    expect(r.sections).toEqual([{ id: 'linkedin.post', content: 'Just a LinkedIn post without any markers.' }]);
  });

  it('keeps an unparseable reply as one unparsed section', () => {
    const r = parseResponse('Some reply with no structure at all.', FULL);
    expect(r.sections[0]!.id).toBe('unparsed');
  });

  it('recognises markers damaged by Markdown escaping, backticks and HTML entities', () => {
    const raw = ['\\<\\<\\<IF:BEGIN job=IF-ESC234 task=x\\>\\>\\>', '`<<<IF:SECTION x.post>>>`', 'Hello', '&lt;&lt;&lt;IF:END job=IF-ESC234&gt;&gt;&gt;'].join('\n');
    const r = parseResponse(raw, ['x.post']);
    expect(r.jobId).toBe('IF-ESC234');
    expect(r.sections).toEqual([{ id: 'x.post', content: 'Hello' }]);
    expect(r.truncated).toBe(false);
  });

  it('warns when the user pasted the prompt instead of the reply', () => {
    const r = parseResponse('## Response format (required — your reply is imported by software)\n<<<IF:BEGIN job=IF-ABCDEF task=x>>>\n<<<SOURCE_DOCUMENT nonce=a>>>', ['x.post']);
    expect(r.looksLikePrompt).toBe(true);
    expect(r.warnings[0]).toMatch(/looks like the InsightFlow prompt/);
  });

  it('flags an unclosed code block in the last section', () => {
    const raw = '<<<IF:BEGIN job=IF-FNC234 task=visual>>>\n<<<IF:SECTION visual.flowchart>>>\n```mermaid\nflowchart TD\n  A --> B';
    const r = parseResponse(raw, ['visual.flowchart']);
    expect(r.truncated).toBe(true);
  });

  it('extracts Mermaid code from fenced and unfenced content', () => {
    expect(extractMermaid('Intro\n```mermaid\nflowchart LR\n A-->B\n```\nNote')).toEqual({ code: 'flowchart LR\n A-->B', note: 'Intro\n\nNote' });
    expect(extractMermaid('mindmap\n  root((x))')?.code).toBe('mindmap\n  root((x))');
    expect(extractMermaid('no diagram here')).toBeNull();
  });
});

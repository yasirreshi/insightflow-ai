import { JOB_ID_PATTERN } from '../util/ids';
import { SECTIONS, getSection } from '../prompts/sections';

export interface ParsedSection {
  id: string;
  content: string;
}

export interface ParseResult {
  jobId?: string;
  task?: string;
  sections: ParsedSection[];
  hasBegin: boolean;
  hasEnd: boolean;
  /** True when the reply probably stopped early (no END marker, unclosed code fence, …). */
  truncated: boolean;
  missing: string[];
  unknown: string[];
  duplicates: string[];
  usedFallback: boolean;
  looksLikePrompt: boolean;
  warnings: string[];
}

// Accept "<<<"/">>>" and smart-quote damage ("«"/"»"). Deliberately NOT "‹‹‹", "›››" or "∶":
// those are what escapeDelimiters() produces, so echoed source text can never forge a marker.
const OPEN = String.raw`(?:<{2,3}|«)`;
const CLOSE = String.raw`(?:>{2,3}|»)`;
const MARKER_RE = new RegExp(`${OPEN}\\s*IF\\s*:\\s*(BEGIN|SECTION|END)\\b([^<>«»\\n]*?)${CLOSE}`, 'gi');

/** Undo common rendering/escaping damage before looking for markers. */
function normalise(raw: string): string {
  return raw
    .replace(/\r\n?/g, '\n')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\\([<>_*`#[\]=.-])/g, '$1')
    .replace(/[​-‍﻿]/g, '');
}

function parseAttrs(s: string): { id?: string; job?: string; task?: string } {
  const out: { id?: string; job?: string; task?: string } = {};
  const job = JOB_ID_PATTERN.exec(s.toUpperCase());
  if (job) out.job = job[0];
  const task = /task\s*=\s*["']?([\w:.-]+)/i.exec(s);
  if (task) out.task = task[1]!.toLowerCase();
  // Strip emphasis/quote characters around the id, but keep underscores inside it (summary.thirty_second).
  const cleaned = s.replace(/[*`"']/g, ' ').replace(/(^|\s)_+|_+(\s|$)/g, ' ').trim();
  const idAttr = /\bid\s*=\s*([a-z0-9_.@#-]+)/i.exec(cleaned);
  const bare = /^([a-z][a-z0-9_.@#-]*)/i.exec(cleaned);
  const id = idAttr?.[1] ?? bare?.[1];
  if (id && !/^(job|task)$/i.test(id)) out.id = id.toLowerCase().replace(/[.]+$/, '');
  return out;
}

const DEBRIS_LINE = /^[\s*_~>#`-]*$/;

/** Remove formatting debris left around marker lines without damaging fenced code. */
function cleanContent(s: string): string {
  const lines = s.split('\n');
  const isFence = (l: string) => /^\s*(```|~~~)/.test(l);
  const isBareFence = (l: string) => /^\s*(```|~~~)\s*$/.test(l);
  const fenceCount = () => lines.filter(isFence).length;
  while (lines.length && (lines[0]!.trim() === '' || (DEBRIS_LINE.test(lines[0]!) && !isFence(lines[0]!)))) lines.shift();
  while (lines.length) {
    const last = lines[lines.length - 1]!;
    const removable =
      last.trim() === '' ||
      (!isFence(last) && DEBRIS_LINE.test(last)) ||
      (isBareFence(last) && fenceCount() % 2 === 1);
    if (!removable) break;
    lines.pop();
  }
  // Unpaired emphasis/backtick glued to a marker on the same line, e.g. "text **<<<IF:SECTION x>>>**".
  const stripUnpaired = (line: string, re: RegExp): string => {
    if (isFence(line)) return line;
    const m = re.exec(line);
    if (!m) return line;
    const tok = m[1]!;
    return (line.split(tok).length - 1) % 2 === 1 ? line.replace(re, '') : line;
  };
  if (lines.length) {
    lines[0] = stripUnpaired(lines[0]!, /^\s*(\*\*|__|`)\s*/);
    lines[lines.length - 1] = stripUnpaired(lines[lines.length - 1]!, /\s*(\*\*|__|`)\s*$/);
  }
  return lines.join('\n').trim();
}

function unbalancedFence(s: string): boolean {
  return (s.match(/^\s*(```|~~~)/gm) ?? []).length % 2 === 1;
}

function normTitle(s: string): string {
  return s.toLowerCase().replace(/[`*_#:]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
}

/** Fallback for replies without markers: split on Markdown headings and match section titles or ids. */
function fallbackParse(text: string, expected: string[]): ParsedSection[] {
  const candidates = (expected.length ? expected : SECTIONS.map((s) => s.id))
    .map((id) => ({ id, title: getSection(id)?.title ?? id }))
    .map((c) => ({ ...c, keys: [normTitle(c.title), normTitle(c.id), normTitle(c.id.split('.').pop() ?? '')] }));
  const lines = text.split('\n');
  const out: ParsedSection[] = [];
  let current: ParsedSection | null = null;
  let inFence = false;
  for (const line of lines) {
    if (/^\s*(```|~~~)/.test(line)) inFence = !inFence;
    const h = !inFence ? /^\s*(?:#{1,4}\s+|\*\*)(.+?)(?:\*\*)?:?\s*$/.exec(line) : null;
    if (h) {
      const key = normTitle(h[1]!);
      const match = candidates.find((c) => c.keys.some((k) => k && (key === k || key.startsWith(k + ' ') || key.endsWith(' ' + k))));
      if (match && !out.some((o) => o.id === match.id)) {
        current = { id: match.id, content: '' };
        out.push(current);
        continue;
      }
    }
    if (current) current.content += line + '\n';
  }
  return out.map((s) => ({ ...s, content: cleanContent(s.content) })).filter((s) => s.content.length > 0);
}

/**
 * Join an initial reply and its continuation(s). When a reply was cut mid-word and the
 * continuation resumes mid-word, join without a separator; otherwise use a newline.
 */
export function joinRaw(parts: string[]): string {
  return parts.reduce((acc, part, i) => {
    if (i === 0) return part;
    const a = acc.replace(/[ \t]+$/, '');
    const midWord = /[\p{L}\p{N},;-]$/u.test(a) && /^[\p{Ll},.;:!?)]/u.test(part);
    return midWord ? a + part : `${a.replace(/\n+$/, '')}\n${part.replace(/^\n+/, '')}`;
  }, '');
}

export function looksLikePrompt(raw: string): boolean {
  return /<<<(END_)?SOURCE_DOCUMENT|## Response format \(required|<<<CURRENT_OUTPUT|<<<SOURCE_PART/.test(raw);
}

export function parseResponse(raw: string, expected: string[] = []): ParseResult {
  const text = normalise(raw);
  const warnings: string[] = [];
  const result: ParseResult = {
    sections: [],
    hasBegin: false,
    hasEnd: false,
    truncated: false,
    missing: [],
    unknown: [],
    duplicates: [],
    usedFallback: false,
    looksLikePrompt: looksLikePrompt(raw),
    warnings,
  };
  if (result.looksLikePrompt) {
    warnings.push('This looks like the InsightFlow prompt rather than the AI’s reply. Copy the reply from ChatGPT/Claude (use its Copy button) and paste that instead.');
  }

  const markers: { kind: string; attrs: ReturnType<typeof parseAttrs>; start: number; end: number }[] = [];
  MARKER_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = MARKER_RE.exec(text))) {
    markers.push({ kind: m[1]!.toUpperCase(), attrs: parseAttrs(m[2] ?? ''), start: m.index, end: m.index + m[0].length });
  }

  const begin = markers.find((k) => k.kind === 'BEGIN');
  const ends = markers.filter((k) => k.kind === 'END');
  const end = ends[ends.length - 1];
  result.hasBegin = !!begin;
  result.hasEnd = !!end;
  const anyJob = result.looksLikePrompt ? undefined : JOB_ID_PATTERN.exec(text)?.[0];
  result.jobId = begin?.attrs.job ?? end?.attrs.job ?? anyJob;
  result.task = begin?.attrs.task;
  if (begin?.attrs.job && end?.attrs.job && begin.attrs.job !== end.attrs.job) {
    warnings.push(`BEGIN marker names job ${begin.attrs.job} but END marker names ${end.attrs.job}.`);
  }

  const sectionMarkers = markers.filter((k) => k.kind === 'SECTION');
  const seen = new Map<string, number>();
  if (sectionMarkers.length) {
    sectionMarkers.forEach((sm, i) => {
      const next = markers[markers.indexOf(sm) + 1];
      const content = cleanContent(text.slice(sm.end, next?.start ?? text.length));
      let id = sm.attrs.id ?? `section-${i + 1}`;
      const count = (seen.get(id) ?? 0) + 1;
      seen.set(id, count);
      if (count > 1) {
        result.duplicates.push(id);
        id = `${id}#${count}`;
      }
      result.sections.push({ id, content });
    });
  } else if (!result.looksLikePrompt) {
    // No section markers: try headings, then treat the whole reply as one section.
    const body = cleanContent(begin ? text.slice(begin.end, end?.start ?? text.length) : end ? text.slice(0, end.start) : text);
    const fb = fallbackParse(body, expected);
    result.usedFallback = true;
    if (fb.length) {
      result.sections = fb;
      warnings.push('No section markers were found; sections were matched by their headings. Check the result.');
    } else if (body.trim()) {
      const only = expected.length === 1 ? expected[0]! : 'unparsed';
      result.sections = [{ id: only, content: body.trim() }];
      warnings.push(
        expected.length === 1
          ? 'No section markers were found; the whole reply was used for the single expected section.'
          : 'No section markers were found, so the reply was kept as one unparsed section. You can edit the raw reply and re-parse.',
      );
    }
  }

  if (result.duplicates.length) {
    warnings.push(`Duplicate sections kept separately: ${[...new Set(result.duplicates)].join(', ')}.`);
  }
  if (!result.hasBegin && sectionMarkers.length) warnings.push('BEGIN marker missing; sections were still imported.');

  const last = result.sections[result.sections.length - 1];
  if (!result.hasEnd && !result.looksLikePrompt && result.sections.length) {
    result.truncated = true;
    warnings.push('END marker missing — the reply may have been cut off. Ask the assistant to “continue”, then use “Add continuation”.');
  } else if (last && unbalancedFence(last.content)) {
    result.truncated = true;
    warnings.push(`The last section (${last.id}) has an unclosed code block — the reply may be incomplete.`);
  }

  const got = new Set(result.sections.map((s) => s.id.replace(/#\d+$/, '')));
  result.missing = expected.filter((id) => !got.has(id));
  result.unknown = [...got].filter((id) => expected.length > 0 && !expected.includes(id) && id !== 'unparsed');
  if (result.missing.length && result.sections.length) {
    warnings.push(`Missing ${result.missing.length} expected section(s): ${result.missing.join(', ')}.`);
  }
  if (result.unknown.length) warnings.push(`Kept ${result.unknown.length} unexpected section(s): ${result.unknown.join(', ')}.`);
  const empty = result.sections.filter((s) => !s.content.trim()).map((s) => s.id);
  if (empty.length) warnings.push(`Empty section(s): ${empty.join(', ')}.`);
  if (!result.sections.length && !result.looksLikePrompt) warnings.push('Nothing could be imported from this text.');
  return result;
}

/** Extract Mermaid code from a section's Markdown content. */
export function extractMermaid(content: string): { code: string; note: string } | null {
  const fence = /```\s*mermaid[^\n]*\n([\s\S]*?)(?:```|$)/i.exec(content);
  const KEYWORDS = /^(flowchart|graph|sequenceDiagram|classDiagram|stateDiagram(-v2)?|erDiagram|journey|gantt|pie|mindmap|timeline|quadrantChart|gitGraph|block-beta|architecture-beta|C4Context)\b/;
  if (fence) {
    const note = (content.slice(0, fence.index) + content.slice(fence.index + fence[0].length)).trim();
    return { code: fence[1]!.trim(), note };
  }
  const generic = /```[a-z]*\n([\s\S]*?)```/i.exec(content);
  if (generic && KEYWORDS.test(generic[1]!.trim())) {
    return { code: generic[1]!.trim(), note: content.replace(generic[0], '').trim() };
  }
  const trimmed = content.trim();
  if (KEYWORDS.test(trimmed)) return { code: trimmed, note: '' };
  return null;
}

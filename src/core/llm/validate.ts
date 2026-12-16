import type { ValidationIssue } from '../types';
import { xLength } from '../social/counter';
import type { JsonSchema } from './schema';

/**
 * Validates replies against the full schema from `schema.ts`.
 *
 * A small interpreter for exactly the keywords InsightFlow's schemas use. Libraries such as Ajv
 * compile schemas with `new Function`, which the extension's Content Security Policy forbids.
 * Messages name the JSON path and say what to change, because they are sent back to the model
 * when a reply is retried.
 */

export interface ParsedReply {
  /** JSON.parse succeeded. */
  jsonValid: boolean;
  value?: unknown;
  issues: ValidationIssue[];
}

const MAX_ISSUES = 12;

function typeOf(v: unknown): string {
  if (v === null) return 'null';
  if (Array.isArray(v)) return 'array';
  if (Number.isInteger(v)) return 'integer';
  return typeof v;
}

function matchesType(v: unknown, type: NonNullable<JsonSchema['type']>): boolean {
  const t = typeOf(v);
  return t === type || (type === 'number' && t === 'integer');
}

function preview(v: unknown): string {
  const s = typeof v === 'string' ? v : JSON.stringify(v);
  return s.length > 60 ? `${s.slice(0, 57)}…` : s;
}

/** [pattern, message, applies to flowcharts only]. Mind map and timeline lines are free text, so only the universal rules apply to them. */
const MERMAID_FORBIDDEN: [RegExp, string, boolean][] = [
  [/```/, 'contains a ``` fence; give only the Mermaid code', false],
  [/%%\{/, 'contains a %%{init}%% directive, which is not allowed', false],
  [/<\/?(br|b|i|u|em|strong|span|div|p|a|img|sub|sup|font|small|big)\b[^>]*>/i, 'contains HTML tags, which are not allowed', false],
  [/^\s*(click|call)\s/m, 'contains a click/call line, which is not allowed', true],
  [/^\s*(style|classDef|linkStyle)\s/m, 'contains style/classDef/linkStyle lines, which are not allowed', true],
];

function checkMermaid(code: string, keyword: string): string | null {
  const first = code.split('\n').map((l) => l.trim()).find(Boolean) ?? '';
  const flow = keyword === 'flowchart';
  const ok = flow ? /^(flowchart|graph)\s+(LR|RL|TB|TD|BT)\b/.test(first) : first.startsWith(keyword);
  if (!ok) return `must start with ${flow ? 'a direction line such as "flowchart LR"' : `"${keyword}"`}, but the first line is "${preview(first)}"`;
  for (const [re, msg, flowOnly] of MERMAID_FORBIDDEN) if ((!flowOnly || flow) && re.test(code)) return msg;
  if (code.split('\n').filter((l) => l.trim()).length < 3) return 'has fewer than 3 lines; draw the actual diagram';
  return null;
}

export function validateValue(value: unknown, schema: JsonSchema, path = '$', issues: ValidationIssue[] = []): ValidationIssue[] {
  const add = (message: string, at = path) => {
    if (issues.length < MAX_ISSUES) issues.push({ path: at, message });
  };
  if (schema.type && !matchesType(value, schema.type)) {
    add(`expected ${schema.type === 'array' || schema.type === 'object' ? `an ${schema.type}` : `a ${schema.type}`}, got ${typeOf(value)}`);
    return issues;
  }
  if (schema.enum && !schema.enum.includes(value as string | number)) {
    add(`must be one of ${schema.enum.map((e) => JSON.stringify(e)).join(', ')}, got ${JSON.stringify(preview(value))}`);
  }
  if (typeof value === 'string') {
    const chars = Array.from(value).length;
    if (schema['x-notBlank'] && !value.trim()) add('is empty; write the content (or "Not stated in the source.")');
    else if (schema.minLength !== undefined && chars < schema.minLength) add(`is shorter than ${schema.minLength} characters`);
    if (schema.maxLength !== undefined && chars > schema.maxLength) add(`is ${chars.toLocaleString('en-US')} characters; the maximum is ${schema.maxLength.toLocaleString('en-US')}. Shorten it.`);
    if (schema['x-maxWeighted'] !== undefined) {
      const w = xLength(value);
      if (w > schema['x-maxWeighted']) add(`is ${w} characters as X counts them; the maximum is ${schema['x-maxWeighted']}. Shorten it.`);
    }
    if (schema.pattern && !new RegExp(schema.pattern).test(value)) add(`${JSON.stringify(preview(value))} does not match the required format ${schema.pattern}`);
    if (schema['x-mermaid'] && value.trim()) {
      const problem = checkMermaid(value, schema['x-mermaid']);
      if (problem) add(`Mermaid code ${problem}`);
    }
  }
  if (Array.isArray(value)) {
    if (schema.minItems !== undefined && value.length < schema.minItems) add(`has ${value.length} item${value.length === 1 ? '' : 's'}; at least ${schema.minItems} required`);
    if (schema.maxItems !== undefined && value.length > schema.maxItems) add(`has ${value.length} items; at most ${schema.maxItems} allowed`);
    if (schema.items) value.forEach((item, i) => validateValue(item, schema.items!, `${path}[${i}]`, issues));
  }
  if (schema.properties && value && typeof value === 'object' && !Array.isArray(value)) {
    const obj = value as Record<string, unknown>;
    for (const key of schema.required ?? []) if (!(key in obj)) add(`is missing the required key "${key}"`);
    for (const [key, sub] of Object.entries(schema.properties)) if (key in obj) validateValue(obj[key], sub, `${path}.${key}`, issues);
    if (schema.additionalProperties === false) {
      for (const key of Object.keys(obj)) if (!(key in schema.properties)) add(`has an unexpected key "${key}"; remove it`);
    }
  }
  return issues;
}

/** Parse a reply strictly (no fence stripping or repair) and validate it. */
export function parseAndValidate(raw: string, schema: JsonSchema): ParsedReply {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    const trimmed = raw.trim();
    const hint = !trimmed
      ? 'The reply was empty.'
      : trimmed.startsWith('```')
        ? 'The reply was wrapped in a Markdown code fence; send the bare JSON object.'
        : !trimmed.startsWith('{')
          ? 'The reply must start with "{": send only the JSON object, with no text before it.'
          : 'The reply is not complete, valid JSON (it may have been cut off).';
    return { jsonValid: false, issues: [{ path: '$', message: `invalid JSON: ${msg}. ${hint}` }] };
  }
  return { jsonValid: true, value, issues: validateValue(value, schema) };
}

/** Issues as a bulleted list, as sent back to the model on a retry. */
export function formatIssues(issues: ValidationIssue[]): string {
  return issues.map((i) => `- ${i.path}: ${i.message}`).join('\n');
}

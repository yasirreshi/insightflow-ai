import type { TaskId } from '../types';
import { baseSectionId, getSection, type SectionDef } from '../prompts/sections';
import { LIMITS, type Platform } from '../social/counter';

/**
 * JSON output contract for API runs (Session 2).
 *
 * Every reply is one JSON object: `{ "task": "<task id>", "sections": { "<key>": <value>, … } }`.
 * Each section has a typed shape (prose, evidence-tagged bullets, plain social text, a thread,
 * Mermaid code, an infographic brief …). From the shapes we build:
 *
 * - the **full schema**: standard JSON Schema plus InsightFlow's own `x-` keywords for checks that
 *   JSON Schema cannot express (weighted X length, Mermaid diagram type, forbidden directives).
 *   `validate.ts` checks every reply against it.
 * - the **wire schema** for each vendor: the subset that vendor's structured-output feature accepts,
 *   so the model is constrained as far as the API allows. Limits the API does not enforce are still
 *   stated in each property's description and checked locally.
 */

export type JsonSchema = {
  type?: 'object' | 'array' | 'string' | 'number' | 'integer' | 'boolean' | 'null';
  description?: string;
  properties?: Record<string, JsonSchema>;
  required?: string[];
  additionalProperties?: boolean;
  items?: JsonSchema;
  enum?: (string | number)[];
  minItems?: number;
  maxItems?: number;
  minLength?: number;
  maxLength?: number;
  pattern?: string;
  /** InsightFlow: maximum X-weighted length (URLs 23, emoji and CJK 2). */
  'x-maxWeighted'?: number;
  /** InsightFlow: the Mermaid diagram keyword the code must start with. */
  'x-mermaid'?: string;
  /** InsightFlow: text that must not be blank (only whitespace). */
  'x-notBlank'?: boolean;
};

export type Shape =
  | { type: 'markdown'; maxChars?: number }
  | { type: 'bullets'; min: number; max: number; evidence: boolean }
  | { type: 'text'; platform: Platform }
  | { type: 'thread'; min: number; max: number }
  | { type: 'mermaid'; keyword: string }
  | { type: 'infographic' }
  | { type: 'image_prompt' };

/** Sections written as bullet lists, with the item counts their instructions ask for. */
const BULLETS: Record<string, [number, number]> = {
  'summary.key_findings': [5, 8],
  'summary.takeaways': [3, 6],
  'summary.applications': [3, 6],
  'analysis.strengths': [3, 6],
  'analysis.weaknesses': [3, 6],
  'analysis.assumptions': [1, 8],
  'analysis.unsupported_claims': [1, 8],
  'analysis.missing_evidence': [1, 8],
  'analysis.counterarguments': [1, 8],
  'analysis.implications': [1, 8],
  'analysis.questions': [1, 8],
  'beyond.implications': [1, 8],
  'beyond.questions': [1, 8],
  'beyond.related_concepts': [1, 8],
  'beyond.alternatives': [1, 8],
  'beyond.research_directions': [1, 8],
  'explain.examples': [2, 4],
  'part.findings': [1, 20],
};

const PROSE_LIMIT: Record<string, number> = {
  'summary.thirty_second': 800,
  'discuss.short': 600,
};

const MERMAID_KEYWORD: Record<string, string> = {
  'visual.timeline': 'timeline',
  'visual.mindmap': 'mindmap',
};

export function shapeOf(id: string): Shape {
  const base = baseSectionId(id);
  const def = getSection(base);
  if (base === 'visual.infographic_spec') return { type: 'infographic' };
  if (base === 'visual.image_prompt') return { type: 'image_prompt' };
  if (def?.kind === 'mermaid') return { type: 'mermaid', keyword: MERMAID_KEYWORD[base] ?? 'flowchart' };
  if (def?.kind === 'thread') return { type: 'thread', min: 3, max: 12 };
  const b = BULLETS[base];
  if (b) return { type: 'bullets', min: b[0], max: b[1], evidence: !!def?.evidence };
  if (def?.kind === 'social' && def.limit) return { type: 'text', platform: def.limit.platform as Platform };
  return { type: 'markdown', maxChars: PROSE_LIMIT[base] ?? (def?.limit ? def.limit.max : undefined) };
}

/** JSON key for a section id: `summary.key_findings` → `summary_key_findings`, `part.summary@3` → `part_summary_3`. */
export function sectionKey(id: string): string {
  return id.replace(/[^A-Za-z0-9]+/g, '_').replace(/_+$/, '');
}

const nonBlank = (description: string, extra: Partial<JsonSchema> = {}): JsonSchema => ({ type: 'string', description, minLength: 1, 'x-notBlank': true, ...extra });

function sectionSchema(id: string, def: SectionDef | undefined): JsonSchema {
  const shape = shapeOf(id);
  const title = def?.title ?? id;
  switch (shape.type) {
    case 'markdown':
      return nonBlank(`${title}. Markdown text.${shape.maxChars ? ` At most ${shape.maxChars.toLocaleString('en-US')} characters.` : ''}`, shape.maxChars ? { maxLength: shape.maxChars } : {});
    case 'text': {
      const max = LIMITS[shape.platform];
      return shape.platform === 'x'
        ? nonBlank(`${title}. Plain text, at most ${max} characters as X counts them (each URL counts 23, emoji 2).`, { 'x-maxWeighted': max })
        : nonBlank(`${title}. Plain text (no Markdown), at most ${max.toLocaleString('en-US')} characters.`, { maxLength: max });
    }
    case 'bullets': {
      const item: JsonSchema = shape.evidence
        ? {
            type: 'object',
            properties: {
              evidence: { type: 'string', enum: ['S', 'I'], description: '"S" if the source directly supports the point, "I" if it is interpretation, inference or outside knowledge.' },
              point: nonBlank('One bullet point, Markdown allowed, without a leading bullet symbol or tag.'),
            },
            required: ['evidence', 'point'],
            additionalProperties: false,
          }
        : nonBlank('One bullet point, Markdown allowed, without a leading bullet symbol.');
      return { type: 'array', description: `${title}. ${shape.min}–${shape.max} items.`, items: item, minItems: shape.min, maxItems: shape.max };
    }
    case 'thread':
      return {
        type: 'array',
        description: `${title}. ${shape.min}–${shape.max} posts in order, without "1/" numbering. Each post at most 280 characters as X counts them (each URL counts 23, emoji 2).`,
        items: nonBlank('One post of the thread, plain text.', { 'x-maxWeighted': LIMITS.x }),
        minItems: shape.min,
        maxItems: shape.max,
      };
    case 'mermaid':
      return nonBlank(`${title}. Mermaid code only, with no \`\`\` fence. The first line starts with "${shape.keyword}".`, { 'x-mermaid': shape.keyword });
    case 'infographic':
      return {
        type: 'object',
        description: `${title}: a structured brief for an infographic designer.`,
        properties: {
          purpose: nonBlank('What the infographic must achieve.'),
          audience: nonBlank('Who it is for.'),
          layout: nonBlank('Overall layout and reading order.'),
          panels: { type: 'array', description: '2–8 panels in order, each with its content.', items: nonBlank('One panel and its content.'), minItems: 2, maxItems: 8 },
          exact_text: { type: 'array', description: '1–20 exact strings to print on the image. Numbers exactly as in the source.', items: nonBlank('One on-image string.'), minItems: 1, maxItems: 20 },
          visual_metaphor: nonBlank('The central visual metaphor.'),
          style: nonBlank('Illustration style.'),
          palette: { type: 'array', description: '3–5 colours as hex codes like #1E3A8A.', items: { type: 'string', pattern: '^#[0-9A-Fa-f]{6}$', description: 'A hex colour such as #1E3A8A.' }, minItems: 3, maxItems: 5 },
          aspect_ratio: nonBlank('Aspect ratio such as 4:5 or 16:9.', { pattern: '^\\d{1,2}:\\d{1,2}$' }),
        },
        required: ['purpose', 'audience', 'layout', 'panels', 'exact_text', 'visual_metaphor', 'style', 'palette', 'aspect_ratio'],
        additionalProperties: false,
      };
    case 'image_prompt':
      return {
        type: 'object',
        description: `${title}.`,
        properties: {
          prompt: nonBlank('A single ready-to-paste prompt for an image model describing one illustrative image.'),
          avoid: { type: 'array', description: '1–10 things the image must not contain (e.g. garbled text, logos, real people).', items: nonBlank('One thing to avoid.'), minItems: 1, maxItems: 10 },
        },
        required: ['prompt', 'avoid'],
        additionalProperties: false,
      };
  }
}

export interface TaskSchema {
  /** Full schema with every check InsightFlow applies. */
  schema: JsonSchema;
  /** Section ids in order, and the JSON key each one uses. */
  keys: { id: string; key: string }[];
  taskKey: string;
}

/** Build the JSON schema for a reply containing the given sections. */
export function buildTaskSchema(taskKey: string, sectionIds: string[]): TaskSchema {
  const keys = sectionIds.map((id) => ({ id, key: sectionKey(id) }));
  const seen = new Set<string>();
  for (const k of keys) {
    if (seen.has(k.key)) throw new Error(`Two sections map to the JSON key "${k.key}".`);
    seen.add(k.key);
  }
  const properties: Record<string, JsonSchema> = {};
  for (const { id, key } of keys) properties[key] = sectionSchema(id, getSection(id));
  return {
    taskKey,
    keys,
    schema: {
      type: 'object',
      properties: {
        task: { type: 'string', enum: [taskKey], description: 'The task id, exactly as given.' },
        sections: { type: 'object', description: 'One entry per requested section, in the order given.', properties, required: keys.map((k) => k.key), additionalProperties: false },
      },
      required: ['task', 'sections'],
      additionalProperties: false,
    },
  };
}

/** Task key used in the JSON (`quick`, `synthesis-full-pack`, `refine` …). Always a fixed set, so vendors can cache the compiled schema. */
export function jsonTaskKey(task: TaskId, synthesisOf?: TaskId): string {
  return task === 'synthesis' && synthesisOf ? `synthesis-${synthesisOf}` : task;
}

/**
 * The schema sent to a vendor's structured-output feature. Each vendor accepts a different subset of
 * JSON Schema; anything it would reject or ignore is removed here (and still checked locally):
 *
 * - Claude (`output_config.format`): no length, count or pattern limits except `minItems` 0 or 1;
 *   every object needs `additionalProperties: false`.
 * - Gemini (`responseJsonSchema`): keeps `minItems` / `maxItems`; ignores string length limits.
 */
export function wireSchema(schema: JsonSchema, vendor: 'anthropic' | 'google'): JsonSchema {
  const out: JsonSchema = {};
  if (schema.type) out.type = schema.type;
  if (schema.description) out.description = schema.description;
  if (schema.enum) out.enum = [...schema.enum];
  if (schema.properties) {
    out.properties = {};
    for (const [k, v] of Object.entries(schema.properties)) out.properties[k] = wireSchema(v, vendor);
    out.required = [...(schema.required ?? [])];
    out.additionalProperties = false;
  }
  if (schema.items) out.items = wireSchema(schema.items, vendor);
  if (vendor === 'google') {
    if (schema.minItems !== undefined) out.minItems = schema.minItems;
    if (schema.maxItems !== undefined) out.maxItems = schema.maxItems;
  } else if (schema.minItems !== undefined) {
    out.minItems = Math.min(1, schema.minItems);
  }
  return out;
}

// ---------------------------------------------------------------- JSON → stored section content

type Json = string | number | boolean | null | Json[] | { [k: string]: Json };

function str(v: unknown): string {
  return typeof v === 'string' ? v.trim() : '';
}

/**
 * Turn one section's JSON value into the text InsightFlow stores and renders (the same Markdown or
 * plain text a chat reply would contain), so every output card, counter and exporter works as before.
 */
export function sectionContent(id: string, value: unknown): string {
  const shape = shapeOf(id);
  const v = value as Json;
  switch (shape.type) {
    case 'markdown':
    case 'text':
      return str(v);
    case 'bullets':
      return (Array.isArray(v) ? v : [])
        .map((item) => {
          if (typeof item === 'string') return `- ${item.trim()}`;
          const o = (item ?? {}) as Record<string, unknown>;
          const tag = o.evidence === 'S' || o.evidence === 'I' ? `[${o.evidence}] ` : '';
          return `- ${tag}${str(o.point)}`;
        })
        .join('\n');
    case 'thread':
      // Posts are separated by "---" lines; the thread view numbers them when shown (DECISIONS D-17).
      return (Array.isArray(v) ? v : []).map(str).filter(Boolean).join('\n\n---\n\n');
    case 'mermaid':
      return '```mermaid\n' + str(v).replace(/^```\s*mermaid\s*\n?|```\s*$/g, '').trim() + '\n```';
    case 'infographic': {
      const o = (v ?? {}) as Record<string, unknown>;
      const list = (x: unknown) => (Array.isArray(x) ? x.map(str).filter(Boolean) : []);
      return [
        `**Purpose:** ${str(o.purpose)}`,
        `**Audience:** ${str(o.audience)}`,
        `**Layout:** ${str(o.layout)}`,
        `**Panels:**\n${list(o.panels).map((p, i) => `${i + 1}. ${p}`).join('\n')}`,
        `**Exact on-image text:**\n${list(o.exact_text).map((t) => `- "${t.replace(/^"|"$/g, '')}"`).join('\n')}`,
        `**Visual metaphor:** ${str(o.visual_metaphor)}`,
        `**Style:** ${str(o.style)}`,
        `**Colour palette:** ${list(o.palette).join(', ')}`,
        `**Aspect ratio:** ${str(o.aspect_ratio)}`,
      ].join('\n');
    }
    case 'image_prompt': {
      const o = (v ?? {}) as Record<string, unknown>;
      const avoid = Array.isArray(o.avoid) ? o.avoid.map(str).filter(Boolean) : [];
      return `${str(o.prompt)}${avoid.length ? `\n\nAvoid: ${avoid.join(', ')}` : ''}`;
    }
  }
}

/** One line per section for the prompt: its JSON key, title, value type and instruction. */
export function describeShape(id: string): string {
  const s = shapeOf(id);
  switch (s.type) {
    case 'markdown':
      return `string (Markdown${s.maxChars ? `, at most ${s.maxChars.toLocaleString('en-US')} characters` : ''})`;
    case 'text':
      return s.platform === 'x' ? 'string (plain text, at most 280 characters as X counts them)' : `string (plain text, at most ${LIMITS[s.platform].toLocaleString('en-US')} characters)`;
    case 'bullets':
      return s.evidence ? `array of ${s.min}–${s.max} objects {"evidence": "S" or "I", "point": string}` : `array of ${s.min}–${s.max} strings`;
    case 'thread':
      return `array of ${s.min}–${s.max} strings, one per post, each at most 280 characters as X counts them, without "1/" numbering`;
    case 'mermaid':
      return `string (Mermaid code without a \`\`\` fence; first line starts with "${s.keyword}")`;
    case 'infographic':
      return 'object {purpose, audience, layout, panels[2–8], exact_text[1–20], visual_metaphor, style, palette[3–5 hex codes like "#1E3A8A"], aspect_ratio like "4:5"}';
    case 'image_prompt':
      return 'object {prompt: string, avoid: array of 1–10 strings}';
  }
}

/**
 * Local stand-ins for the Claude and Gemini streaming APIs, for tests only.
 *
 * They speak each vendor's real wire format (Server-Sent Events), so the official SDKs, the
 * runner and the side panel are exercised exactly as with the real services, without an API key
 * or network access. Replies are generated from the JSON schema in the request, so they are valid
 * unless a test asks for a broken one.
 */
import { createServer, type IncomingMessage, type Server } from 'node:http';
import { SECTIONS } from '../../src/core/prompts/sections';
import { buildTaskSchema, sectionKey, type JsonSchema } from '../../src/core/llm/schema';

const MERMAID_SAMPLE: Record<string, string> = {
  flowchart: 'flowchart LR\n  A["Retrieval"] -->|"grounds"| B["Generation"]\n  B --> C["Answer"]\n  A --> D["Index"]',
  mindmap: 'mindmap\n  root((Topic))\n    Branch one\n      Detail\n    Branch two',
  timeline: 'timeline\n  title Stages\n  2024 : First stage\n  2025 : Second stage',
};

/** A value that satisfies the full schema (every InsightFlow check included). */
export function sampleFromSchema(s: JsonSchema, path = '$'): unknown {
  if (s.enum) return s.enum[0];
  switch (s.type) {
    case 'object':
      return Object.fromEntries(Object.entries(s.properties ?? {}).map(([k, v]) => [k, sampleFromSchema(v, `${path}.${k}`)]));
    case 'array': {
      const n = Math.max(1, Math.min(s.maxItems ?? 3, Math.max(s.minItems ?? 1, 3)));
      return Array.from({ length: n }, (_, i) => sampleFromSchema(s.items ?? { type: 'string' }, `${path}[${i}]`));
    }
    case 'string': {
      if (s['x-mermaid']) return MERMAID_SAMPLE[s['x-mermaid']] ?? MERMAID_SAMPLE.flowchart;
      if (s.pattern?.includes('A-Fa-f')) return '#1E3A8A';
      if (s.pattern?.includes(':')) return '16:9';
      const text = `Sample text for ${path.replace(/^\$\.sections\./, '')}.`;
      return s.maxLength ? text.slice(0, s.maxLength) : text;
    }
    case 'number':
    case 'integer':
      return 1;
    case 'boolean':
      return true;
    default:
      return null;
  }
}

const KEY_TO_ID = new Map(SECTIONS.map((d) => [sectionKey(d.id), d.id]));

/** Rebuild InsightFlow's full schema from the wire schema a client sent (task enum + section keys). */
export function fullSchemaFromWire(wire: JsonSchema): JsonSchema {
  const task = String(wire.properties?.task?.enum?.[0] ?? 'quick');
  const keys = Object.keys(wire.properties?.sections?.properties ?? {});
  return buildTaskSchema(task, keys.map((k) => KEY_TO_ID.get(k) ?? k)).schema;
}

export function validReplyFor(wire: JsonSchema): string {
  return JSON.stringify(sampleFromSchema(fullSchemaFromWire(wire)));
}

function chunks(text: string, size: number): string[] {
  const out: string[] = [];
  for (let i = 0; i < text.length; i += size) out.push(text.slice(i, i + size));
  return out.length ? out : [''];
}

export interface MockUsage {
  input: number;
  output: number;
  thinking?: number;
}

/** A complete Claude Messages streaming response body. */
export function anthropicSse(text: string, opts: { model?: string; usage?: MockUsage; stopReason?: string; chunkSize?: number } = {}): string {
  const usage = opts.usage ?? { input: 1200, output: Math.ceil(text.length / 4) };
  const ev = (event: string, data: unknown) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  return [
    ev('message_start', { type: 'message_start', message: { id: 'msg_mock', type: 'message', role: 'assistant', model: opts.model ?? 'claude-haiku-5-5', content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: usage.input, output_tokens: 1 } } }),
    ev('content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }),
    ...chunks(text, opts.chunkSize ?? 40).map((t) => ev('content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: t } })),
    ev('content_block_stop', { type: 'content_block_stop', index: 0 }),
    ev('message_delta', { type: 'message_delta', delta: { stop_reason: opts.stopReason ?? 'end_turn', stop_sequence: null }, usage: { output_tokens: usage.output, output_tokens_details: { thinking_tokens: usage.thinking ?? 0 } } }),
    ev('message_stop', { type: 'message_stop' }),
  ].join('');
}

/** A complete Gemini streamGenerateContent (alt=sse) response body. */
export function geminiSse(text: string, opts: { model?: string; usage?: MockUsage; finishReason?: string; chunkSize?: number } = {}): string {
  const usage = opts.usage ?? { input: 1300, output: Math.ceil(text.length / 4), thinking: 120 };
  const parts = chunks(text, opts.chunkSize ?? 40);
  return parts
    .map((t, i) => {
      const last = i === parts.length - 1;
      const data = {
        candidates: [{ content: { role: 'model', parts: [{ text: t }] }, index: 0, ...(last ? { finishReason: opts.finishReason ?? 'STOP' } : {}) }],
        modelVersion: opts.model ?? 'gemini-3.8-flash',
        ...(last ? { usageMetadata: { promptTokenCount: usage.input, candidatesTokenCount: usage.output, thoughtsTokenCount: usage.thinking ?? 0, totalTokenCount: usage.input + usage.output + (usage.thinking ?? 0) } } : {}),
      };
      return `data: ${JSON.stringify(data)}\n\n`;
    })
    .join('');
}

export interface MockRequest {
  vendor: 'anthropic' | 'google';
  path: string;
  headers: IncomingMessage['headers'];
  body: Record<string, unknown>;
  /** The JSON schema the client sent as its response format. */
  wire: JsonSchema;
  /** 1 for the first request a test makes, 2 for the next … */
  n: number;
}

/** What a mock should answer: reply text (default: a valid reply) or an HTTP error. */
export type MockAnswer = { text?: string; status?: number; error?: string; usage?: MockUsage; stop?: 'max_tokens' };

export function wireOf(vendor: 'anthropic' | 'google', body: Record<string, unknown>): JsonSchema {
  if (vendor === 'anthropic') return ((body.output_config as { format?: { schema?: JsonSchema } })?.format?.schema ?? {}) as JsonSchema;
  return ((body.generationConfig as { responseJsonSchema?: JsonSchema })?.responseJsonSchema ?? {}) as JsonSchema;
}

/** The SSE body (or error) for one request. */
export function mockResponse(req: MockRequest, answer: MockAnswer = {}): { status: number; contentType: string; body: string } {
  if (answer.status && answer.status >= 400) {
    const body = req.vendor === 'anthropic'
      ? { type: 'error', error: { type: answer.status === 401 ? 'authentication_error' : 'api_error', message: answer.error ?? 'mock error' } }
      : { error: { code: answer.status, message: answer.error ?? 'mock error', status: answer.status === 400 ? 'INVALID_ARGUMENT' : 'UNAVAILABLE' } };
    return { status: answer.status, contentType: 'application/json', body: JSON.stringify(body) };
  }
  const text = answer.text ?? validReplyFor(req.wire);
  const body = req.vendor === 'anthropic'
    ? anthropicSse(text, { usage: answer.usage, stopReason: answer.stop === 'max_tokens' ? 'max_tokens' : 'end_turn' })
    : geminiSse(text, { usage: answer.usage, finishReason: answer.stop === 'max_tokens' ? 'MAX_TOKENS' : 'STOP' });
  return { status: 200, contentType: 'text/event-stream', body };
}

export function vendorOfPath(path: string): 'anthropic' | 'google' | null {
  if (/\/v1\/messages\b/.test(path)) return 'anthropic';
  if (/:streamGenerateContent\b/.test(path)) return 'google';
  return null;
}

export interface MockServer {
  url: string;
  requests: MockRequest[];
  close(): Promise<void>;
}

/** An HTTP server answering both vendors' streaming endpoints. `answer` decides each reply. */
export async function startMockApi(answer: (req: MockRequest) => MockAnswer = () => ({})): Promise<MockServer> {
  const requests: MockRequest[] = [];
  const server: Server = createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      const path = req.url ?? '/';
      const vendor = vendorOfPath(path);
      if (!vendor || req.method !== 'POST') return void res.writeHead(404).end('not found');
      const body = JSON.parse(raw || '{}') as Record<string, unknown>;
      const r: MockRequest = { vendor, path, headers: req.headers, body, wire: wireOf(vendor, body), n: requests.length + 1 };
      requests.push(r);
      const out = mockResponse(r, answer(r));
      res.writeHead(out.status, { 'content-type': out.contentType });
      res.end(out.body);
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  const port = (server.address() as { port: number }).port;
  return { url: `http://127.0.0.1:${port}`, requests, close: () => new Promise((r) => server.close(() => r())) };
}

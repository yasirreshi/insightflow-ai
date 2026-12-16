import Anthropic from '@anthropic-ai/sdk';
import { ApiError, GoogleGenAI, ThinkingLevel } from '@google/genai';
import type { ApiEffort, ApiProviderId, ApiUsage } from '../types';
import { API_MODELS } from './models';
import { wireSchema, type JsonSchema } from './schema';

/**
 * Streaming clients for the two API models, behind one interface. Both use the vendor's official
 * SDK and its structured-output feature, so the model is constrained to the JSON schema as far as
 * that vendor allows; `runner.ts` still validates every reply.
 *
 * They run in the side panel (an extension page) and in Node (the benchmark). Both APIs accept
 * cross-origin requests from extension pages, so no host permission is needed (DECISIONS D-27).
 */

export interface ChatTurn {
  role: 'user' | 'assistant';
  content: string;
}

export interface StreamRequest {
  model: string;
  system: string;
  turns: ChatTurn[];
  /** The full InsightFlow schema; each client sends the subset its vendor accepts. */
  schema: JsonSchema;
  maxTokens: number;
  effort: ApiEffort;
  signal?: AbortSignal;
  /** Called with each piece of reply text as it arrives. */
  onText?: (delta: string) => void;
}

export interface StreamResponse {
  text: string;
  usage: ApiUsage;
  /** Normalised: `end` (finished), `max_tokens` (cut off), `refusal`, or the vendor's own value. */
  stopReason: string;
  ttftMs: number | null;
  totalMs: number;
}

export type StreamFn = (req: StreamRequest) => Promise<StreamResponse>;

export interface ClientOptions {
  /** Test-only: send requests to a local mock server instead of the vendor. */
  baseUrl?: string;
  now?: () => number;
}

const clock = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

export function claudeStream(apiKey: string, opts: ClientOptions = {}): StreamFn {
  // dangerouslyAllowBrowser: the key is the user's own, typed into their own browser profile, and is
  // sent only to api.anthropic.com. See DECISIONS D-28. The extension always passes a key; the
  // benchmark (Node) may pass none, and the SDK then finds credentials itself (ANTHROPIC_API_KEY or
  // an `ant auth login` profile).
  const client = new Anthropic({ ...(apiKey ? { apiKey } : {}), dangerouslyAllowBrowser: true, maxRetries: 2, ...(opts.baseUrl ? { baseURL: opts.baseUrl } : {}) });
  const now = opts.now ?? clock;
  return async (req) => {
    const t0 = now();
    let ttftMs: number | null = null;
    const stream = client.messages.stream(
      {
        model: req.model,
        max_tokens: req.maxTokens,
        system: req.system,
        messages: req.turns.map((t) => ({ role: t.role, content: t.content })),
        output_config: { effort: req.effort, format: { type: 'json_schema', schema: wireSchema(req.schema, 'anthropic') as Record<string, unknown> } },
      },
      { signal: req.signal },
    );
    for await (const event of stream) {
      if (event.type === 'content_block_delta' && event.delta.type === 'text_delta') {
        if (ttftMs === null) ttftMs = now() - t0;
        req.onText?.(event.delta.text);
      }
    }
    const final = await stream.finalMessage();
    const text = final.content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('');
    const u = final.usage;
    return {
      text,
      usage: {
        inputTokens: u.input_tokens + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0),
        outputTokens: u.output_tokens,
        thinkingTokens: u.output_tokens_details?.thinking_tokens ?? 0,
      },
      stopReason: final.stop_reason === 'end_turn' ? 'end' : (final.stop_reason ?? 'unknown'),
      ttftMs,
      totalMs: now() - t0,
    };
  };
}

/** Gemini model ids that rejected `thinkingLevel` in this session. */
const NO_THINKING_LEVEL = new Set<string>();

export function geminiStream(apiKey: string, opts: ClientOptions = {}): StreamFn {
  const ai = new GoogleGenAI({ apiKey, ...(opts.baseUrl ? { httpOptions: { baseUrl: opts.baseUrl } } : {}) });
  const now = opts.now ?? clock;
  return async (req) => {
    const t0 = now();
    let ttftMs: number | null = null;
    let text = '';
    let finish = '';
    let usage: ApiUsage = { inputTokens: 0, outputTokens: 0, thinkingTokens: 0 };
    const open = (withThinking: boolean) =>
      ai.models.generateContentStream({
        model: req.model,
        contents: req.turns.map((t) => ({ role: t.role === 'assistant' ? 'model' : 'user', parts: [{ text: t.content }] })),
        config: {
          systemInstruction: req.system,
          responseMimeType: 'application/json',
          responseJsonSchema: wireSchema(req.schema, 'google'),
          maxOutputTokens: req.maxTokens,
          ...(withThinking ? { thinkingConfig: { thinkingLevel: req.effort === 'low' ? ThinkingLevel.LOW : ThinkingLevel.MEDIUM } } : {}),
          abortSignal: req.signal,
        },
      });
    let stream: Awaited<ReturnType<typeof open>>;
    try {
      stream = await open(!NO_THINKING_LEVEL.has(req.model));
    } catch (e) {
      // A model id typed in Settings may not take a thinking level. Send the request again without
      // one (the model then uses its own default) rather than failing it.
      if (!(e instanceof ApiError && e.status === 400 && /thinking/i.test(e.message)) || NO_THINKING_LEVEL.has(req.model)) throw e;
      NO_THINKING_LEVEL.add(req.model);
      stream = await open(false);
    }
    for await (const chunk of stream) {
      const cand = chunk.candidates?.[0];
      for (const part of cand?.content?.parts ?? []) {
        if (part.thought || typeof part.text !== 'string' || !part.text) continue;
        if (ttftMs === null) ttftMs = now() - t0;
        text += part.text;
        req.onText?.(part.text);
      }
      if (cand?.finishReason) finish = String(cand.finishReason);
      const m = chunk.usageMetadata;
      if (m) {
        const thinking = m.thoughtsTokenCount ?? 0;
        usage = { inputTokens: m.promptTokenCount ?? 0, outputTokens: (m.candidatesTokenCount ?? 0) + thinking, thinkingTokens: thinking };
      }
    }
    req.signal?.throwIfAborted();
    return { text, usage, stopReason: finish === 'STOP' ? 'end' : finish === 'MAX_TOKENS' ? 'max_tokens' : finish || 'unknown', ttftMs, totalMs: now() - t0 };
  };
}

export function createStream(id: ApiProviderId, apiKey: string, opts: ClientOptions = {}): StreamFn {
  return API_MODELS[id].vendor === 'anthropic' ? claudeStream(apiKey, opts) : geminiStream(apiKey, opts);
}

const KEY_REJECTED = 'The API key was rejected. Check it in Settings → API models.';
export const RATE_LIMITED = 'Rate limit or quota reached (429). Wait a moment and try again.';
export const SERVER_BUSY = 'The model is busy or unavailable right now. Wait a moment and try again.';
const NO_MODEL = 'Model not found (404). Check the model id in Settings → API models.';
export const NETWORK_ERROR = 'Network error:';

/** A readable message for an SDK or network error, most specific class first, never echoing the API key. */
export function describeApiError(e: unknown): string {
  const raw = e instanceof Error ? e.message : String(e);
  const msg = raw.replace(/(sk-ant-[\w-]{6})[\w-]+|(AIza[\w-]{4})[\w-]+/g, '$1$2…').slice(0, 300);
  // Anthropic SDK
  if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) return `${KEY_REJECTED} (${e.status}) ${msg}`;
  if (e instanceof Anthropic.RateLimitError) return `${RATE_LIMITED} ${msg}`;
  if (e instanceof Anthropic.NotFoundError) return `${NO_MODEL} ${msg}`;
  if (e instanceof Anthropic.APIConnectionError) return `${NETWORK_ERROR} ${msg}`;
  if (e instanceof Anthropic.APIError && (e.status ?? 0) >= 500) return `${SERVER_BUSY} (${e.status}) ${msg}`;
  if (e instanceof Anthropic.APIError) return `The Claude API returned ${e.status ?? 'an error'}: ${msg}`;
  // Google Gen AI SDK (reports an invalid key as 400 INVALID_ARGUMENT)
  if (e instanceof ApiError) {
    if (e.status === 401 || e.status === 403 || (e.status === 400 && /API key not valid|API_KEY_INVALID/i.test(raw))) return `${KEY_REJECTED} (${e.status}) ${msg}`;
    if (e.status === 429) return `${RATE_LIMITED} ${msg}`;
    if (e.status === 404) return `${NO_MODEL} ${msg}`;
    if (e.status >= 500) return `${SERVER_BUSY} (${e.status}) ${msg}`;
    return `The Gemini API returned ${e.status}: ${msg}`;
  }
  if (e instanceof TypeError) return `${NETWORK_ERROR} ${msg}`;
  return msg;
}

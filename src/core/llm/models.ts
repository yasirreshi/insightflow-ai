import type { ApiProviderId, ApiUsage } from '../types';

/**
 * The two API models InsightFlow can call directly (Session 2).
 *
 * Prices are USD per million tokens for the paid tier, as published on the date below. Output
 * prices include thinking tokens. Check the linked pages before relying on them: providers change
 * prices, and both of these have a price change scheduled or a long-prompt tier.
 */
export interface ApiModelDef {
  id: ApiProviderId;
  vendor: 'google' | 'anthropic';
  /** Short name for buttons. */
  name: string;
  /** Default model id sent to the API (users can change it in Settings). */
  defaultModel: string;
  /** Where to create an API key. */
  keyUrl: string;
  keyHint: string;
  pricing: { inputPerM: number; outputPerM: number; note: string; source: string; checked: string };
}

export const API_MODELS: Record<ApiProviderId, ApiModelDef> = {
  'gemini-flash': {
    id: 'gemini-flash',
    vendor: 'google',
    name: 'Gemini Flash',
    // Not the newest Flash: on the free tier, gemini-3.8-flash allowed 20 requests a day and queued
    // them for minutes (December 2026). See DECISIONS.md D-37.
    defaultModel: 'gemini-3.6-flash',
    keyUrl: 'https://aistudio.google.com/apikey',
    keyHint: 'Google AI Studio API key',
    pricing: {
      inputPerM: 0.75,
      outputPerM: 3.75,
      note: 'Introductory price through 31 Dec 2026; $1.50 / $7.50 from 1 Jan 2027.',
      source: 'https://ai.google.dev/gemini-api/docs/pricing',
      checked: '2026-12-15',
    },
  },
  'claude-haiku': {
    id: 'claude-haiku',
    vendor: 'anthropic',
    name: 'Claude Haiku',
    defaultModel: 'claude-haiku-5-5',
    keyUrl: 'https://platform.claude.com/settings/keys',
    keyHint: 'Claude Console API key',
    pricing: {
      inputPerM: 0.1,
      outputPerM: 0.5,
      note: 'For prompts up to 100K tokens; $0.50 / $2.50 above that.',
      source: 'https://platform.claude.com/docs/en/about-claude/pricing',
      checked: '2026-12-15',
    },
  },
};

export type ModelPricing = ApiModelDef['pricing'];

/**
 * Model ids with a known name and price. The model id is editable in Settings, so other ids work
 * too; their cost is estimated with the provider's default price. Gemini 3.8 Flash, 3.6 Flash and
 * 3.5 Flash-Lite also have a free tier (rate-limited, and free-tier content is used by Google to
 * improve its products); the prices here are the paid Standard tier.
 */
export const KNOWN_MODELS: Record<string, { provider: ApiProviderId; name: string; pricing: ModelPricing }> = {
  'gemini-3.6-flash': { provider: 'gemini-flash', name: 'Gemini 3.6 Flash', pricing: API_MODELS['gemini-flash'].pricing },
  'gemini-3.5-flash-lite': {
    provider: 'gemini-flash',
    name: 'Gemini 3.5 Flash-Lite',
    pricing: { inputPerM: 0.3, outputPerM: 2.5, note: 'Paid Standard tier, text input.', source: 'https://ai.google.dev/gemini-api/docs/pricing', checked: '2026-12-15' },
  },
  'gemini-3.8-flash': {
    provider: 'gemini-flash',
    name: 'Gemini 3.8 Flash',
    pricing: { inputPerM: 0.75, outputPerM: 3.75, note: 'Introductory price through 31 Dec 2026; $1.50 / $7.50 from 1 Jan 2027.', source: 'https://ai.google.dev/gemini-api/docs/pricing', checked: '2026-12-15' },
  },
  'claude-haiku-5-5': { provider: 'claude-haiku', name: 'Claude Haiku 5.5', pricing: API_MODELS['claude-haiku'].pricing },
};

/** The model menu in the panel: the known models of this provider, plus the current id when it is another one (set in Settings). */
export function modelChoices(id: ApiProviderId, current: string): { id: string; name: string }[] {
  const known = Object.entries(KNOWN_MODELS)
    .filter(([, m]) => m.provider === id)
    .map(([k, m]) => ({ id: k, name: m.name }));
  return !current || known.some((m) => m.id === current) ? known : [{ id: current, name: current }, ...known];
}

/** The price used for a model id: its own when known, else the provider's default model's. */
export function pricingFor(id: ApiProviderId, model?: string): ModelPricing {
  const known = model ? KNOWN_MODELS[model] : undefined;
  return known && known.provider === id ? known.pricing : API_MODELS[id].pricing;
}

/** True when the cost of this model id is estimated with another model's price. */
export function priceIsGuess(id: ApiProviderId, model?: string): boolean {
  const known = model ? KNOWN_MODELS[model] : undefined;
  return !!model && !(known && known.provider === id);
}

/** A model's display name, e.g. "Gemini 3.5 Flash-Lite"; an unknown id is shown as is. */
export function modelName(id: ApiProviderId, model?: string): string {
  const m = model || API_MODELS[id].defaultModel;
  return KNOWN_MODELS[m]?.name ?? m;
}

/** Display name including the model id, e.g. "Gemini Flash (gemini-3.6-flash)". */
export function apiModelLabel(id: ApiProviderId, model?: string): string {
  return `${API_MODELS[id].name} (${model || API_MODELS[id].defaultModel})`;
}

/** Cost of one call in USD, from the token counts the provider reported and the model's list price. */
export function costUsd(id: ApiProviderId, usage: ApiUsage, model?: string): number {
  const p = pricingFor(id, model);
  let inPerM = p.inputPerM;
  let outPerM = p.outputPerM;
  // Claude Haiku 5.5's published price is five times higher for prompts above 100K tokens.
  if (id === 'claude-haiku' && (!model || model === 'claude-haiku-5-5') && usage.inputTokens > 100_000) {
    inPerM = 0.5;
    outPerM = 2.5;
  }
  return (usage.inputTokens * inPerM + usage.outputTokens * outPerM) / 1_000_000;
}

export function addUsage(a: ApiUsage, b: ApiUsage): ApiUsage {
  return { inputTokens: a.inputTokens + b.inputTokens, outputTokens: a.outputTokens + b.outputTokens, thinkingTokens: a.thinkingTokens + b.thinkingTokens };
}

export const ZERO_USAGE: ApiUsage = { inputTokens: 0, outputTokens: 0, thinkingTokens: 0 };

export function formatUsd(v: number): string {
  if (v === 0) return '$0';
  if (v < 0.0001) return '<$0.0001';
  return `$${v < 0.01 ? v.toFixed(4) : v.toFixed(3)}`;
}

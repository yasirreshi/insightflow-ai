import { ALL_PROVIDER_IDS, API_PROVIDER_IDS, type ApiSettings, type CommControls, type ProviderId, type Settings } from './types';
import { API_MODELS } from './llm/models';

export const DEFAULT_CONTROLS: CommControls = {
  sentiment: 'neutral',
  audience: 'general',
  customAudience: '',
  style: 'analytical',
  depth: 3,
  length: 'medium',
  formality: 'balanced',
  objective: 'inform',
  hashtags: true,
  hashtagCount: 3,
  emoji: 'none',
  engagementQuestion: true,
};

/**
 * Advisory prompt budgets. These are conservative estimates, NOT published or verified
 * free-plan limits; users can change them in Settings (see LIMITATIONS.md).
 */
export const DEFAULT_BUDGETS: Settings['budgets'] = {
  chatgpt: { promptChars: 30000, conversationTokens: 60000 },
  claude: { promptChars: 60000, conversationTokens: 120000 },
  // API models have 1M-token context windows. These keep one request well inside them, and keep
  // Claude Haiku prompts under 100K tokens, above which its price rises (see llm/models.ts).
  'gemini-flash': { promptChars: 600000, conversationTokens: 1000000 },
  'claude-haiku': { promptChars: 360000, conversationTokens: 1000000 },
};

export const DEFAULT_API: ApiSettings = {
  models: { 'gemini-flash': API_MODELS['gemini-flash'].defaultModel, 'claude-haiku': API_MODELS['claude-haiku'].defaultModel },
  effort: 'low',
};

export const DEFAULT_SETTINGS: Settings = {
  defaultProvider: 'chatgpt',
  budgets: DEFAULT_BUDGETS,
  controls: DEFAULT_CONTROLS,
  voice: { description: '', samples: ['', '', ''] },
  attribution: true,
  autoSaveDocuments: false,
  api: DEFAULT_API,
};

function clampInt(v: unknown, min: number, max: number, fallback: number): number {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : fallback;
}

/** Merge stored (possibly partial/old) settings over defaults, clamping numbers. */
export function mergeSettings(stored: unknown): Settings {
  const s = (stored && typeof stored === 'object' ? stored : {}) as Partial<Settings>;
  const budgets = { ...DEFAULT_BUDGETS } as Settings['budgets'];
  for (const p of ALL_PROVIDER_IDS) {
    const b = s.budgets?.[p];
    budgets[p] = {
      promptChars: clampInt(b?.promptChars, 2000, 2_000_000, DEFAULT_BUDGETS[p].promptChars),
      conversationTokens: clampInt(b?.conversationTokens, 2000, 2_000_000, DEFAULT_BUDGETS[p].conversationTokens),
    };
  }
  const controls = { ...DEFAULT_CONTROLS, ...(s.controls ?? {}) };
  controls.depth = clampInt(controls.depth, 1, 5, 3);
  controls.hashtagCount = clampInt(controls.hashtagCount, 1, 10, 3);
  const samples = Array.isArray(s.voice?.samples) ? s.voice!.samples.map(String).slice(0, 3) : [];
  while (samples.length < 3) samples.push('');
  return {
    defaultProvider: ALL_PROVIDER_IDS.includes(s.defaultProvider as ProviderId) ? (s.defaultProvider as ProviderId) : 'chatgpt',
    budgets,
    controls,
    voice: { description: String(s.voice?.description ?? ''), samples },
    attribution: s.attribution ?? DEFAULT_SETTINGS.attribution,
    autoSaveDocuments: s.autoSaveDocuments ?? DEFAULT_SETTINGS.autoSaveDocuments,
    api: mergeApi(s.api),
  };
}

function mergeApi(stored: unknown): ApiSettings {
  const a = (stored && typeof stored === 'object' ? stored : {}) as Partial<ApiSettings>;
  const models = { ...DEFAULT_API.models };
  for (const id of API_PROVIDER_IDS) {
    const m = typeof a.models?.[id] === 'string' ? a.models[id].trim() : '';
    // Model ids are short tokens like "gemini-3.8-flash"; anything else falls back to the default.
    if (/^[\w.:-]{1,80}$/.test(m)) models[id] = m;
  }
  return { models, effort: a.effort === 'medium' ? 'medium' : 'low' };
}

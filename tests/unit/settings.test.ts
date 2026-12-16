import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, mergeSettings } from '../../src/core/settings';
import { canonicalUrl, contentHash } from '../../src/core/util/hash';
import { newJobId, JOB_ID_PATTERN } from '../../src/core/util/ids';
import { PROVIDERS } from '../../src/core/providers/providers';

describe('settings', () => {
  it('fills defaults and clamps invalid values', () => {
    const s = mergeSettings({ defaultProvider: 'claude', budgets: { chatgpt: { promptChars: 5, conversationTokens: 'abc' } }, controls: { depth: 99, sentiment: 'critical' }, voice: { samples: ['one'] } });
    expect(s.defaultProvider).toBe('claude');
    expect(s.budgets.chatgpt.promptChars).toBe(2000);
    expect(s.budgets.chatgpt.conversationTokens).toBe(DEFAULT_SETTINGS.budgets.chatgpt.conversationTokens);
    expect(s.controls.depth).toBe(5);
    expect(s.controls.sentiment).toBe('critical');
    expect(s.voice.samples).toEqual(['one', '', '']);
    expect(mergeSettings(undefined)).toEqual(DEFAULT_SETTINGS);
  });
});

describe('utilities', () => {
  it('generates unambiguous job ids', () => {
    const ids = new Set(Array.from({ length: 500 }, newJobId));
    expect(ids.size).toBe(500);
    for (const id of ids) expect(id).toMatch(new RegExp(`^${JOB_ID_PATTERN.source}$`));
  });
  it('hashes content ignoring whitespace and case, and canonicalises URLs', () => {
    expect(contentHash('Hello   World')).toBe(contentHash('hello world'));
    expect(contentHash('a')).not.toBe(contentHash('b'));
    expect(canonicalUrl('https://Example.org/a/?utm_source=x&id=3#frag')).toBe('https://example.org/a/?id=3');
  });
  it('uses the official provider start pages without prefill parameters', () => {
    expect(PROVIDERS.chatgpt.url).toBe('https://chatgpt.com/');
    expect(PROVIDERS.claude.url).toBe('https://claude.ai/');
    for (const p of Object.values(PROVIDERS)) expect(new URL(p.url).search).toBe('');
  });
});

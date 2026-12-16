import { describe, expect, it } from 'vitest';
import { planConversations, segmentText } from '../../src/core/segmentation/segment';
import { estimateTokens, wordCount } from '../../src/core/util/tokens';

describe('segmentation', () => {
  const doc = Array.from({ length: 30 }, (_, i) => `[[Page ${i + 1}]]\n\n## Heading ${i + 1}\n\n${`Paragraph text for page ${i + 1}. `.repeat(40)}\n\nSecond paragraph ${i + 1}.`).join('\n\n');

  it('never drops or truncates text', () => {
    for (const max of [500, 1500, 4000, 20000]) {
      const segs = segmentText(doc, max);
      expect(segs.map((s) => s.text).join('')).toBe(doc);
      expect(segs.every((s) => s.text.length <= max)).toBe(true);
      expect(segs[segs.length - 1]!.end).toBe(doc.length);
    }
  });

  it('prefers heading/page boundaries and reports page ranges', () => {
    const segs = segmentText(doc, 6000);
    expect(segs.length).toBeGreaterThan(1);
    for (const s of segs.slice(1)) expect(s.text.trimStart()).toMatch(/^(\[\[Page \d+\]\]|## Heading)/);
    expect(segs[0]!.pageRange).toMatch(/^pages 1–\d+$/);
    expect(segs[1]!.firstHeading).toMatch(/^Heading \d+$/);
  });

  it('splits a single huge paragraph losslessly', () => {
    const blob = 'word '.repeat(5000);
    const segs = segmentText(blob, 1000);
    expect(segs.map((s) => s.text).join('')).toBe(blob);
    expect(segs.every((s) => s.chars <= 1000)).toBe(true);
  });

  it('plans conversations within a cumulative token budget', () => {
    const plans = planConversations([4000, 4000, 4000, 4000, 4000], { promptChars: 30000, conversationTokens: 10000 }, 900);
    expect(plans.map((p) => p.parts)).toEqual([[1, 2], [3, 4], [5]]);
    expect(plans.every((p) => p.tokens <= 10000)).toBe(true);
  });

  it('estimates tokens and words', () => {
    expect(estimateTokens('abcd'.repeat(100))).toBe(100);
    expect(estimateTokens('日本語')).toBe(3);
    expect(wordCount("It's a well-known fact, isn't it?")).toBe(6);
  });
});

import { describe, expect, it } from 'vitest';
import { counterState, xLength, charLength } from '../../src/core/social/counter';
import { numberPosts, parseThread, splitPost, splitThread } from '../../src/core/social/thread';
import { threadWithAttribution, withAttribution } from '../../src/core/social/attribution';
import { markdownToPlain } from '../../src/core/util/text';

describe('X weighted character counting', () => {
  it('counts ASCII as 1, URLs as 23, emoji as 2 and CJK as 2', () => {
    expect(xLength('hello')).toBe(5);
    expect(xLength('see https://example.org/a/very/long/path/that/is/long?x=1')).toBe(4 + 23);
    expect(xLength('👍')).toBe(2);
    expect(xLength('👨‍👩‍👧')).toBe(2); // ZWJ family is one emoji
    expect(xLength('日本語')).toBe(6);
    expect(xLength('café')).toBe(4);
  });

  it('reports limits per platform', () => {
    expect(counterState('x', 'a'.repeat(281)).over).toBe(true);
    expect(counterState('x', 'a'.repeat(260)).near).toBe(true);
    expect(counterState('linkedin-post', 'a'.repeat(3000)).over).toBe(false);
    expect(counterState('linkedin-comment', 'a'.repeat(1251)).over).toBe(true);
    expect(charLength('👍a')).toBe(2);
  });
});

describe('thread splitting', () => {
  it('parses numbered threads in several styles', () => {
    expect(parseThread('1/ First\n2/ Second\n3/ Third')).toEqual(['First', 'Second', 'Third']);
    expect(parseThread('1/3 First\n2/3 Second\n3/3 Third')).toEqual(['First', 'Second', 'Third']);
    expect(parseThread('1. First\n\n2. Second')).toEqual(['First', 'Second']);
    expect(parseThread('First post\n\nSecond post')).toEqual(['First post', 'Second post']);
    expect(parseThread('Alpha\n---\nBeta')).toEqual(['Alpha', 'Beta']);
  });

  it('does not mistake numbers in prose for numbering', () => {
    expect(parseThread('10 reasons this works.\n\n1.5 million users agree.')).toEqual(['10 reasons this works.', '1.5 million users agree.']);
    expect(parseThread('Launched on 3/12\n\nNext post')).toEqual(['Launched on 3/12', 'Next post']);
  });

  it('splits long posts at sentence boundaries without losing text', () => {
    const long = Array.from({ length: 12 }, (_, i) => `Sentence number ${i + 1} explains one idea clearly.`).join(' ');
    const parts = splitPost(long, 120);
    expect(parts.every((p) => xLength(p) <= 120)).toBe(true);
    expect(parts.join(' ').replace(/\s+/g, ' ')).toBe(long);
  });

  it('re-splits and renumbers a thread so every post fits in 280', () => {
    const text = `1/ ${'word '.repeat(80)}\n2/ Short second post.`;
    const posts = splitThread(text);
    expect(posts.length).toBeGreaterThan(2);
    posts.forEach((p, i) => {
      expect(xLength(p)).toBeLessThanOrEqual(280);
      expect(p.startsWith(`${i + 1}/${posts.length} `)).toBe(true);
    });
  });
});

describe('attribution and plain text', () => {
  const src = { title: 'RAG in Production', url: 'https://example.org/rag', authors: ['Priya Raman'] };
  it('appends a source line once', () => {
    const once = withAttribution('My post', src);
    expect(once).toBe('My post\n\nSource: RAG in Production by Priya Raman — https://example.org/rag');
    expect(withAttribution(once, src)).toBe(once);
  });
  it('numbers posts for display and copying without double-numbering', () => {
    expect(numberPosts(['a', 'b', 'c'])).toEqual(['1/3 a', '2/3 b', '3/3 c']);
    expect(numberPosts(parseThread('1/ a\n2/ b'))).toEqual(['1/2 a', '2/2 b']);
    expect(numberPosts(['1/5 a', 'b'])).toEqual(['1/2 a', '2/2 b']);
  });

  it('keeps room for numbering when adding the source link', () => {
    const nearlyFull = 'y'.repeat(250);
    expect(threadWithAttribution(['a', nearlyFull], src, 6)).toEqual(['a', nearlyFull, 'Source: https://example.org/rag']);
  });

  it('adds the link to the last thread post or as an extra post', () => {
    expect(threadWithAttribution(['a', 'b'], src)).toEqual(['a', 'b\n\nSource: https://example.org/rag']);
    const full = 'x'.repeat(275);
    expect(threadWithAttribution(['a', full], src)).toEqual(['a', full, 'Source: https://example.org/rag']);
  });
  it('strips Markdown for plain-text composers', () => {
    expect(markdownToPlain('## Title\n**Bold** and *italic* and [link](https://a.org)\n- item')).toBe('Title\nBold and italic and link (https://a.org)\n• item');
  });
});

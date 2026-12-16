import { describe, expect, it } from 'vitest';
import { extractPage } from '../../src/core/extraction/extract';
import { blocksToText } from '../../src/core/util/text';
import { html, page } from './helpers';

describe('LinkedIn adapter', () => {
  const { doc, win } = page('site/linkedin.html', 'https://www.linkedin.com/posts/jordan-okafor_cloud-costs-activity-7300000000000000001');
  const c = extractPage(doc, win, doc.URL);
  it('extracts the post, author and visible comments', () => {
    expect(c.kind).toBe('linkedin');
    expect(c.method).toBe('adapter:linkedin');
    expect(c.authors).toEqual(['Jordan Okafor']);
    const main = c.blocks[0];
    expect(main).toMatchObject({ type: 'post', role: 'main', author: 'Jordan Okafor' });
    const text = blocksToText(c.blocks);
    expect(text).toContain('We cut our cloud bill by 38% in one quarter.');
    expect(text).toContain('3. Autoscaling limits are reviewed in design review');
    expect(text).toContain('💡');
    expect(text).toContain('Mei Chen');
    expect(c.blocks.filter((b) => b.type === 'post' && b.role === 'reply')).toHaveLength(2);
    expect(c.title).toContain('Jordan Okafor on LinkedIn');
  });
});

describe('X adapter', () => {
  const { doc, win } = page('site/x.html', 'https://x.com/danaruiz_dev/status/1890000000000000001');
  const c = extractPage(doc, win, doc.URL);
  it('reconstructs the author thread and separates replies', () => {
    expect(c.kind).toBe('x');
    expect(c.method).toBe('adapter:x-thread');
    const posts = c.blocks.filter((b) => b.type === 'post');
    expect(posts.filter((p) => p.type === 'post' && p.role !== 'reply')).toHaveLength(3);
    expect(posts.filter((p) => p.type === 'post' && p.role === 'reply')).toHaveLength(1);
    expect(c.authors[0]).toContain('@danaruiz_dev');
    expect(c.publishedAt).toBe('2026-02-10');
    const text = blocksToText(c.blocks);
    expect(text).toContain('🧵'); // emoji images keep their alt text
    expect(text.indexOf('1/ Most teams')).toBeLessThan(text.indexOf('3/ Run the set'));
    expect(c.warnings.join(' ')).toMatch(/Only posts currently loaded/);
  });

  it('falls back to general extraction with a warning when the layout is unknown', () => {
    const p = page('site/x-unknown.html', 'https://x.com/someone/status/1');
    const fb = extractPage(p.doc, p.win, p.doc.URL);
    expect(fb.kind).toBe('x');
    expect(fb.method).not.toMatch(/^adapter/);
    expect(blocksToText(fb.blocks)).toContain('general extraction should still find this paragraph');
    expect(fb.warnings.join(' ')).toMatch(/could not recognise this X page layout/);
  });
});

describe('Reddit adapter', () => {
  it('extracts the post and nested comments from new Reddit', () => {
    const { doc, win } = page('site/reddit.html', 'https://www.reddit.com/r/programming/comments/abc/is_rust_worth_it/');
    const c = extractPage(doc, win, doc.URL);
    expect(c.kind).toBe('reddit');
    expect(c.title).toBe('Is Rust worth it for small backend services?');
    expect(c.authors).toEqual(['u/quietcompiler']);
    const text = blocksToText(c.blocks);
    expect(text).toContain('the real pain is memory usage');
    expect(text).toContain('u/ferris_fan');
    expect(text).toContain('↳u/pragmatic_ops');
  });

  it('extracts old Reddit markup', () => {
    const markup = `<html><body><div class="thing link"><a class="title">Old title</a><a class="author">olduser</a><time datetime="2025-04-01T00:00:00Z"></time><div class="usertext-body"><div class="md"><p>Old body text.</p></div></div></div>
      <div class="commentarea"><div class="comment"><div class="entry"><a class="author">c1</a><div class="usertext-body"><div class="md"><p>First comment.</p></div></div></div></div></div></body></html>`;
    const { doc, win } = html(markup, 'https://old.reddit.com/r/x/comments/1/t/');
    const c = extractPage(doc, win, doc.URL);
    expect(c.method).toBe('adapter:old-reddit');
    expect(blocksToText(c.blocks)).toContain('First comment.');
  });
});

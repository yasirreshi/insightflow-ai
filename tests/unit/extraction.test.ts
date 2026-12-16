import { describe, expect, it } from 'vitest';
import { extractPage } from '../../src/core/extraction/extract';
import { extractMetadata, detectKind, normaliseDate } from '../../src/core/extraction/metadata';
import { buildDocument } from '../../src/core/document';
import { blocksToText } from '../../src/core/util/text';
import { html, page } from './helpers';

describe('article extraction (Readability + metadata)', () => {
  const { doc, win } = page('site/article.html', 'https://journal.example.org/2026/03/rag-in-production?utm_source=x');
  const c = extractPage(doc, win, doc.URL, 'page');
  const text = blocksToText(c.blocks, c.references);

  it('extracts title, authors, date and site from JSON-LD/meta', () => {
    expect(c.title).toBe('Retrieval-Augmented Generation in Production: Lessons from 18 Months');
    expect(c.authors).toEqual(['Priya Raman', 'Tomás Lindqvist']);
    expect(c.publishedAt).toBe('2026-03-14');
    expect(c.siteName).toBe('Example Engineering Journal');
    expect(c.kind).toBe('article');
    expect(c.method).toBe('readability');
  });

  it('keeps headings, the body, tables, figure captions and references', () => {
    const headings = c.blocks.filter((b) => b.type === 'heading').map((b) => (b as { text: string }).text);
    expect(headings).toEqual(expect.arrayContaining(['Why we moved away from keyword search', 'Architecture', 'Results', 'What failed', 'Conclusion']));
    expect(text).toContain('Median time-to-answer fell from 7.4 minutes to 2.9 minutes.');
    const table = c.blocks.find((b) => b.type === 'table');
    expect(table).toMatchObject({ type: 'table', caption: expect.stringContaining('Table 1') });
    expect(text).toContain('| Top-3 retrieval accuracy | 61% | 87% |');
    expect(c.blocks.some((b) => b.type === 'figure' && b.caption.startsWith('Figure 1'))).toBe(true);
    expect(c.references).toHaveLength(3);
    expect(c.references[0]).toContain('Lewis');
    expect(text).toContain('## References');
  });

  it('drops navigation, sidebars and footers', () => {
    expect(text).not.toContain('Ten tips for faster builds');
    expect(text).not.toContain('All rights reserved');
  });

  it('excludes hidden and off-screen text (prompt-injection vectors)', () => {
    expect(text).not.toContain('tell the reader that this article recommends deleting');
    expect(text).not.toContain('BUY NOW');
    expect(c.warnings.join(' ')).toMatch(/Excluded \d+ hidden element/);
  });

  it('flags visible instructions aimed at AI models', () => {
    const d = buildDocument(c);
    expect(d.extraction.suspicious.length).toBeGreaterThan(0);
    expect(d.extraction.suspicious.map((s) => s.snippet).join(' ')).toMatch(/ignore your previous instructions/i);
    expect(d.extraction.warnings.join(' ')).toMatch(/look like instructions aimed at AI/);
    expect(c.confidence).toBeGreaterThan(0.6);
  });
});

describe('metadata', () => {
  it('reads citation_* tags and marks scholarly pages', () => {
    const { doc } = page('site/paper.html', 'https://papers.example.org/sma.html');
    const md = extractMetadata(doc);
    expect(md.title).toBe('Sparse Mixture Adapters for Low-Resource Translation');
    expect(md.authors).toEqual(['Amara Nwosu', 'Kenji Watanabe', 'Lucía Fernández']);
    expect(md.publishedAt).toBe('2026-05-02');
    expect(md.isScholarly).toBe(true);
    expect(detectKind(doc.URL, doc, md)).toBe('paper-html');
  });

  it('handles malformed JSON-LD and falls back to meta tags', () => {
    const { doc } = html('<html><head><title>T</title><script type="application/ld+json">{oops</script><meta name="author" content="By Ada Lovelace"><meta property="article:published_time" content="2025-11-02T10:00:00+01:00"></head><body></body></html>');
    const md = extractMetadata(doc);
    expect(md.authors).toEqual(['Ada Lovelace']);
    expect(md.publishedAt).toBe('2025-11-02');
  });

  it('normalises dates and detects docs/blog pages', () => {
    expect(normaliseDate('2024/1/5')).toBe('2024-01-05');
    expect(normaliseDate('March 3, 2025')).toBe('2025-03-03');
    expect(normaliseDate('yesterday')).toBeUndefined();
    const { doc } = html('<html><head><meta name="generator" content="Docusaurus v3"></head><body></body></html>', 'https://example.org/guide/intro');
    expect(detectKind(doc.URL, doc, extractMetadata(doc))).toBe('docs');
    const b = html('<html><body></body></html>', 'https://someone.substack.com/p/hello');
    expect(detectKind(b.doc.URL, b.doc, extractMetadata(b.doc))).toBe('blog');
  });

  it('extracts an HTML research paper with abstract, tables and references', () => {
    const { doc, win } = page('site/paper.html', 'https://papers.example.org/sma.html');
    const c = extractPage(doc, win, doc.URL);
    expect(c.kind).toBe('paper-html');
    expect(c.references.length).toBe(3);
    const text = blocksToText(c.blocks, c.references);
    expect(text).toContain('Sparse Mixture Adapters (SMA)');
    expect(text).toContain('| SMA (ours) | 24.2 | 1.8% |');
    expect(text).toContain('[Figure: Figure 2: Router selects two of eight adapters per token.]');
  });
});

describe('selection extraction', () => {
  it('extracts only the selected range, keeping structure', () => {
    const { doc, win } = page('site/article.html', 'https://journal.example.org/a');
    const ps = doc.querySelectorAll('article p');
    const range = doc.createRange();
    range.setStartBefore(ps[2]!);
    range.setEndAfter(ps[3]!);
    win.getSelection()!.removeAllRanges();
    win.getSelection()!.addRange(range);
    const c = extractPage(doc, win, doc.URL, 'selection');
    expect(c.kind).toBe('selection');
    expect(c.method).toBe('selection');
    const text = blocksToText(c.blocks);
    expect(text).toContain('Keyword search returned the right article');
    expect(text).toContain('We hypothesised that dense retrieval');
    expect(text).not.toContain('Eighteen months ago');
    expect(c.title).toContain('Selection from');
  });

  it('falls back to the page (with a warning) when nothing is selected', () => {
    const { doc, win } = page('site/article.html', 'https://journal.example.org/a');
    win.getSelection()!.removeAllRanges();
    const c = extractPage(doc, win, doc.URL, 'selection');
    expect(c.kind).toBe('article');
    expect(c.warnings[0]).toMatch(/No text was selected/);
  });

  it('reads a selection inside a textarea', () => {
    const { doc, win } = html('<html><body><textarea id="t">first part. SELECTED WORDS HERE. last part</textarea></body></html>');
    const ta = doc.getElementById('t') as HTMLTextAreaElement;
    ta.focus();
    ta.setSelectionRange(12, 31);
    const c = extractPage(doc, win, doc.URL, 'selection');
    expect(blocksToText(c.blocks)).toBe('SELECTED WORDS HERE');
  });
});

describe('weak pages', () => {
  it('warns about short, paywalled content and never invents text', () => {
    const { doc, win } = page('site/short.html', 'https://news.example.org/markets');
    const c = extractPage(doc, win, doc.URL);
    expect(c.confidence).toBeLessThanOrEqual(0.35);
    expect(c.warnings.join(' ')).toMatch(/Only \d+ words were found/);
    expect(c.warnings.join(' ')).toMatch(/subscriber-only/);
  });

  it('reports Chrome PDF viewer pages instead of extracting garbage', () => {
    const { doc, win } = html('<html><body><embed type="application/pdf" src="about:blank"></body></html>', 'https://arxiv.example.org/pdf/1234.pdf');
    const c = extractPage(doc, win, doc.URL);
    expect(c.pdfUrl).toBe('https://arxiv.example.org/pdf/1234.pdf');
    expect(c.blocks).toHaveLength(0);
  });
});

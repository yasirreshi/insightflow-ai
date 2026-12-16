import { describe, expect, it } from 'vitest';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { extractPdf, ExtractionCancelled, type PdfJsLike } from '../../src/core/pdf/pdfExtract';
import { buildDocument } from '../../src/core/document';
import { segmentText } from '../../src/core/segmentation/segment';
import { fixtureBytes } from './helpers';

const require = createRequire(import.meta.url);
pdfjs.GlobalWorkerOptions.workerSrc = pathToFileURL(require.resolve('pdfjs-dist/legacy/build/pdf.worker.mjs')).href;
const fonts = pathToFileURL(resolve(dirname(require.resolve('pdfjs-dist/legacy/build/pdf.mjs')), '../../standard_fonts') + '/').href;
// Same options the side panel passes (bundled standard fonts), pointed at node_modules here.
const lib: PdfJsLike = { getDocument: (src) => (pdfjs.getDocument as unknown as PdfJsLike['getDocument'])({ ...src, standardFontDataUrl: fonts }) };

describe('PDF extraction with PDF.js', () => {
  it('extracts a two-column paper in reading order with page numbers', async () => {
    const progress: number[] = [];
    const { content, pdf } = await extractPdf(lib, fixtureBytes('pdf/paper-2col.pdf'), { fileName: 'paper-2col.pdf', onProgress: (d) => progress.push(d) });
    expect(pdf.pageCount).toBe(3);
    expect(progress).toEqual([1, 2, 3]);
    expect(content.kind).toBe('paper-pdf');
    expect(content.title).toBe('Sparse Mixture Adapters for Low-Resource Translation');
    expect(content.authors).toEqual(['Amara Nwosu', 'Kenji Watanabe']);

    const doc = buildDocument(content, pdf);
    const t = doc.text;
    // Reading order: abstract (full width) → left column → right column → next page.
    const order = ['Abstract', 'INTRO-START', 'INTRO-END', 'METHOD-START', 'METHOD-END', '[[Page 2]]', 'EXP-START', 'EXP-END', 'LIMIT-START', '[[Page 3]]', 'References'];
    const idx = order.map((m) => t.indexOf(m));
    expect(idx.every((i) => i >= 0), JSON.stringify(idx)).toBe(true);
    expect([...idx].sort((a, b) => a - b)).toEqual(idx);
    // Columns are not interleaved line by line.
    const intro = t.slice(t.indexOf('INTRO-START'), t.indexOf('INTRO-END'));
    expect(intro).not.toContain('METHOD');
    // Hyphenated line break is rejoined.
    expect(t).toContain('low-resource translation tasks. INTRO-END');
    // Headings, captions and references are detected.
    expect(doc.headings).toEqual(expect.arrayContaining(['1 Introduction', '2 Method', '3 Experiments', '4 Limitations', 'References']));
    expect(doc.figureCaptions).toEqual(expect.arrayContaining(['Figure 1: Router selects two of eight adapters per token.', 'Table 1: Average BLEU on six pairs.']));
    expect(doc.references).toHaveLength(3);
    expect(doc.references[1]).toMatch(/^\[2\] Shazeer/);
    // Running headers and page numbers are removed.
    expect(t).not.toContain('Example Proceedings on Language Technology 2026');
    expect(content.warnings.join(' ')).toMatch(/Two-column layout reconstructed/);
    expect(doc.blocks.find((b) => b.type === 'heading' && b.text === '3 Experiments')).toMatchObject({ page: 2 });
  });

  it('handles long documents page by page and splits them losslessly', async () => {
    const { content, pdf } = await extractPdf(lib, fixtureBytes('pdf/long.pdf'), { fileName: 'long.pdf' });
    expect(pdf.pageCount).toBe(40);
    const doc = buildDocument(content, pdf);
    for (const n of [1, 17, 40]) expect(doc.text).toContain(`MARK-${n}-4`);
    expect(doc.text).toContain('[[Page 40]]');
    const parts = segmentText(doc.text, 15000);
    expect(parts.length).toBeGreaterThan(3);
    expect(parts.map((p) => p.text).join('')).toBe(doc.text);
    expect(parts[1]!.pageRange).toMatch(/^pages? \d+/);
  });

  it('detects scanned / image-only PDFs', async () => {
    const { content, pdf } = await extractPdf(lib, fixtureBytes('pdf/scanned.pdf'), { fileName: 'scan.pdf' });
    expect(pdf.likelyScanned).toBe(true);
    expect(pdf.emptyPages).toEqual([1, 2]);
    expect(content.confidence).toBeLessThan(0.2);
    expect(content.warnings[0]).toMatch(/probably scanned/);
  });

  it('can be cancelled', async () => {
    const ctl = new AbortController();
    const p = extractPdf(lib, fixtureBytes('pdf/long.pdf'), { onProgress: (d) => d === 2 && ctl.abort(), signal: ctl.signal });
    await expect(p).rejects.toBeInstanceOf(ExtractionCancelled);
  });

  it('rejects files that are not PDFs', async () => {
    await expect(extractPdf(lib, new TextEncoder().encode('not a pdf'))).rejects.toThrow();
  });
});

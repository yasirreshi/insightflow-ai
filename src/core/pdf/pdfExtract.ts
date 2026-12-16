import type { ExtractedContent, PdfInfo } from '../types';
import { detectScanned, layoutDocument, type PdfPageInput, type PdfTextItem } from './layout';

/** The subset of the PDF.js API we use (lets the browser and Node pass their own build). */
export interface PdfJsLike {
  getDocument(src: Record<string, unknown>): {
    promise: Promise<PdfDocLike>;
    destroy(): Promise<void>;
  };
}
interface PdfDocLike {
  numPages: number;
  getPage(n: number): Promise<PdfPageLike>;
  getMetadata(): Promise<{ info?: Record<string, unknown> }>;
}
interface PdfPageLike {
  getViewport(o: { scale: number }): { width: number; height: number };
  getTextContent(): Promise<{ items: unknown[] }>;
  cleanup(): void;
}

export interface PdfExtractOptions {
  fileName?: string;
  fileSize?: number;
  url?: string;
  signal?: AbortSignal;
  onProgress?: (done: number, total: number) => void;
}

export interface PdfExtraction {
  content: ExtractedContent;
  pdf: PdfInfo;
}

export class ExtractionCancelled extends Error {
  constructor() {
    super('PDF extraction was cancelled.');
    this.name = 'ExtractionCancelled';
  }
}

function toItems(raw: unknown[]): PdfTextItem[] {
  const out: PdfTextItem[] = [];
  for (const r of raw) {
    const it = r as { str?: string; transform?: number[]; width?: number; height?: number };
    if (typeof it.str !== 'string' || !it.transform) continue;
    const [a, b, , d, e, f] = it.transform as [number, number, number, number, number, number];
    const size = Math.hypot(b, d) || Math.abs(a) || it.height || 10;
    out.push({ str: it.str, x: e, y: f, w: it.width ?? 0, size });
  }
  return out;
}

function plausible(s: unknown): s is string {
  return typeof s === 'string' && s.trim().length > 2 && !/^(untitled|microsoft word|document\d*|\s*-\s*)$/i.test(s.trim()) && !/\.(docx?|tex|dvi|pdf)$/i.test(s.trim());
}

/** Parse PDF metadata dates like "D:20240115093000Z" → "2024-01-15". */
function pdfDate(s: unknown): string | undefined {
  if (typeof s !== 'string') return undefined;
  const m = /D:(\d{4})(\d{2})?(\d{2})?/.exec(s);
  if (!m) return undefined;
  return [m[1], m[2] ?? '01', m[3] ?? '01'].join('-');
}

export async function extractPdf(pdfjs: PdfJsLike, data: ArrayBuffer | Uint8Array, opts: PdfExtractOptions = {}): Promise<PdfExtraction> {
  const task = pdfjs.getDocument({
    data: data instanceof Uint8Array ? data : new Uint8Array(data),
    isEvalSupported: false,
    disableFontFace: true,
    useSystemFonts: false,
    stopAtErrors: false,
  });
  const abort = () => void task.destroy();
  opts.signal?.addEventListener('abort', abort, { once: true });
  try {
    const doc = await task.promise;
    const total = doc.numPages;
    const pages: PdfPageInput[] = [];
    for (let n = 1; n <= total; n++) {
      if (opts.signal?.aborted) throw new ExtractionCancelled();
      const page = await doc.getPage(n);
      const vp = page.getViewport({ scale: 1 });
      const tc = await page.getTextContent();
      pages.push({ page: n, width: vp.width, height: vp.height, items: toItems(tc.items) });
      page.cleanup();
      opts.onProgress?.(n, total);
      // Yield so the UI stays responsive on long documents.
      await new Promise((r) => setTimeout(r, 0));
    }
    if (opts.signal?.aborted) throw new ExtractionCancelled();
    const meta = await doc.getMetadata().catch(() => ({ info: {} as Record<string, unknown> }));
    const info = meta.info ?? {};
    const layout = layoutDocument(pages);
    const scan = detectScanned(layout.pageChars);
    const firstHeading = layout.blocks.find((b) => b.type === 'heading');
    const title = plausible(info.Title) ? String(info.Title).trim() : firstHeading?.type === 'heading' ? firstHeading.text : (opts.fileName ?? 'Untitled PDF').replace(/\.pdf$/i, '');
    const authors = plausible(info.Author) ? String(info.Author).split(/\s*(?:;|,| and )\s*/).filter(Boolean) : [];
    const headingText = layout.headings.join(' ').toLowerCase();
    const isPaper = /abstract/.test(headingText) && /(references|bibliography|conclusion)/.test(headingText);

    const warnings: string[] = [];
    if (scan.likelyScanned) warnings.push('This PDF has little or no extractable text — it is probably scanned. OCR is not included; use Attach mode so ChatGPT/Claude reads the file directly.');
    else if (scan.emptyPages.length) warnings.push(`No text found on page(s) ${scan.emptyPages.slice(0, 12).join(', ')}${scan.emptyPages.length > 12 ? '…' : ''} (images or scans).`);
    if (layout.twoColumnPages.length) warnings.push(`Two-column layout reconstructed on ${layout.twoColumnPages.length} page(s); check reading order in the Source tab.`);
    if (layout.removedRepeated) warnings.push(`Removed ${layout.removedRepeated} running header/footer line(s) (repeated page headers and page numbers).`);
    if (layout.tables) warnings.push(`${layout.tables} table(s) reconstructed from text positions; complex tables may be imperfect.`);
    const chars = layout.pageChars.reduce((a, b) => a + b, 0);
    const confidence = scan.likelyScanned ? 0.1 : Math.min(0.95, 0.55 + Math.min(0.3, chars / 40000) + (isPaper ? 0.1 : 0));
    await task.destroy();
    return {
      content: {
        kind: isPaper ? 'paper-pdf' : 'pdf',
        title,
        authors,
        publishedAt: pdfDate(info.CreationDate),
        url: opts.url,
        blocks: layout.blocks,
        references: layout.references,
        method: 'pdf.js',
        confidence,
        warnings,
      },
      pdf: {
        fileName: opts.fileName,
        fileSize: opts.fileSize,
        pageCount: total,
        emptyPages: scan.emptyPages,
        likelyScanned: scan.likelyScanned,
      },
    };
  } catch (e) {
    if (opts.signal?.aborted) throw new ExtractionCancelled();
    throw e;
  } finally {
    opts.signal?.removeEventListener('abort', abort);
  }
}

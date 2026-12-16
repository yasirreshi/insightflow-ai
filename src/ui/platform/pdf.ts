import { extractPdf, type PdfExtraction, type PdfExtractOptions, type PdfJsLike } from '../../core/pdf/pdfExtract';

/** Lazily load the bundled PDF.js (legacy build for wider Chrome support) with its local worker. */
let lib: Promise<PdfJsLike> | null = null;

function loadPdfJs(): Promise<PdfJsLike> {
  lib ??= (async () => {
    const [pdfjs, worker] = await Promise.all([
      import('pdfjs-dist/legacy/build/pdf.mjs'),
      import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'),
    ]);
    pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
    const getDocument = pdfjs.getDocument as unknown as PdfJsLike['getDocument'];
    return {
      getDocument: (src: Record<string, unknown>) =>
        getDocument({ ...src, cMapUrl: '/pdfjs/cmaps/', cMapPacked: true, standardFontDataUrl: '/pdfjs/standard_fonts/' }),
    };
  })();
  return lib;
}

export async function extractPdfInBrowser(data: ArrayBuffer, opts: PdfExtractOptions): Promise<PdfExtraction> {
  return extractPdf(await loadPdfJs(), data, opts);
}

/** Fetch an online PDF (requires a granted origin for cross-origin URLs). */
export async function fetchPdf(url: string, signal?: AbortSignal): Promise<ArrayBuffer> {
  const res = await fetch(url, { credentials: 'omit', signal });
  if (!res.ok) throw new Error(`The PDF could not be downloaded (HTTP ${res.status}).`);
  const type = res.headers.get('content-type') ?? '';
  const buf = await res.arrayBuffer();
  const head = new TextDecoder().decode(new Uint8Array(buf.slice(0, 5)));
  if (!head.startsWith('%PDF') && !/pdf/i.test(type)) throw new Error('That address did not return a PDF file.');
  return buf;
}

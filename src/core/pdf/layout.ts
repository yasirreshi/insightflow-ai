import type { Block } from '../types';

/**
 * PDF layout reconstruction from positioned text runs (as produced by PDF.js getTextContent).
 * Pure functions: no PDF.js dependency, so the algorithm is unit-testable with synthetic input.
 *
 * Coordinates follow PDF space: origin bottom-left, y grows upwards.
 */
export interface PdfTextItem {
  str: string;
  x: number;
  y: number;
  w: number;
  size: number;
}

export interface PdfPageInput {
  page: number;
  width: number;
  height: number;
  items: PdfTextItem[];
}

type Col = 'full' | 'left' | 'right' | 'single';

interface Line {
  page: number;
  y: number;
  x0: number;
  x1: number;
  size: number;
  text: string;
  cells: string[];
  col: Col;
}

export interface LayoutResult {
  blocks: Block[];
  references: string[];
  headings: string[];
  figureCaptions: string[];
  tables: number;
  pageChars: number[];
  twoColumnPages: number[];
  removedRepeated: number;
}

function median(nums: number[]): number {
  if (!nums.length) return 0;
  const s = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

/** Find a vertical gutter separating two columns, if the page has one. */
export function findGutter(page: PdfPageInput): { x: number; width: number } | null {
  const W = page.width;
  // Full-width runs (titles, abstracts, wide captions) say nothing about where a gutter is.
  const items = page.items.filter((i) => i.str.trim() && i.w > 0 && i.w < W * 0.55);
  if (items.length < 12) return null;
  const step = Math.max(1, W / 400);
  const cover: { x: number; c: number }[] = [];
  for (let x = W * 0.3; x <= W * 0.7; x += step) {
    let c = 0;
    for (const it of items) if (it.x < x && it.x + it.w > x) c++;
    cover.push({ x, c });
  }
  const threshold = Math.max(1, Math.floor(items.length * 0.1));
  // Longest run of low-coverage x positions.
  let best: { start: number; end: number } | null = null;
  let runStart = -1;
  cover.forEach((p, i) => {
    if (p.c <= threshold) {
      if (runStart < 0) runStart = i;
      const run = { start: cover[runStart]!.x, end: p.x };
      if (!best || run.end - run.start > best.end - best.start) best = run;
    } else runStart = -1;
  });
  if (!best) return null;
  const b = best as { start: number; end: number };
  const gx = (b.start + b.end) / 2;
  const width = b.end - b.start + step;
  const left = items.filter((i) => i.x + i.w <= gx).length;
  const right = items.filter((i) => i.x >= gx).length;
  if (left < items.length * 0.2 || right < items.length * 0.2) return null;
  // Both sides must have several distinct text rows.
  const rows = (arr: PdfTextItem[]) => new Set(arr.map((i) => Math.round(i.y / Math.max(2, i.size * 0.6)))).size;
  if (rows(items.filter((i) => i.x + i.w <= gx)) < 5 || rows(items.filter((i) => i.x >= gx)) < 5) return null;
  if (width < Math.max(4, W * 0.01)) return null;
  return { x: gx, width };
}

function buildLine(items: PdfTextItem[], page: number, col: Col): Line {
  const sorted = [...items].sort((a, b) => a.x - b.x);
  const size = median(sorted.map((i) => i.size)) || 10;
  let text = '';
  const cells: string[] = [];
  let cell = '';
  let prevEnd: number | null = null;
  for (const it of sorted) {
    const s = it.str;
    if (prevEnd !== null) {
      const gap = it.x - prevEnd;
      if (gap > size * 2) {
        cells.push(cell.trim());
        cell = '';
      }
      if (gap > size * 0.15 && !text.endsWith(' ') && !s.startsWith(' ')) {
        text += ' ';
        cell += ' ';
      }
    }
    text += s;
    cell += s;
    prevEnd = it.x + it.w;
  }
  cells.push(cell.trim());
  return {
    page,
    y: median(sorted.map((i) => i.y)),
    x0: sorted[0]!.x,
    x1: prevEnd ?? sorted[0]!.x,
    size,
    text: text.replace(/\s+/g, ' ').trim(),
    cells: cells.filter(Boolean),
    col,
  };
}

/** Group items into rows by baseline. */
function rowsOf(items: PdfTextItem[]): PdfTextItem[][] {
  const sorted = [...items].sort((a, b) => b.y - a.y || a.x - b.x);
  const rows: PdfTextItem[][] = [];
  for (const it of sorted) {
    const row = rows[rows.length - 1];
    if (row && Math.abs(row[0]!.y - it.y) <= Math.max(1.5, Math.min(row[0]!.size, it.size) * 0.45)) row.push(it);
    else rows.push([it]);
  }
  return rows;
}

/** Order a page's text lines in reading order, handling two-column layouts. */
export function pageLines(page: PdfPageInput): { lines: Line[]; twoColumn: boolean } {
  const items = page.items.filter((i) => i.str.trim().length > 0);
  const gutter = findGutter(page);
  if (!gutter) {
    return { lines: rowsOf(items).map((r) => buildLine(r, page.page, 'single')), twoColumn: false };
  }
  const out: Line[] = [];
  let left: Line[] = [];
  let right: Line[] = [];
  const flush = () => {
    out.push(...left, ...right);
    left = [];
    right = [];
  };
  for (const row of rowsOf(items)) {
    const crosses = row.some((i) => i.x < gutter.x && i.x + i.w > gutter.x);
    const L = row.filter((i) => i.x + i.w <= gutter.x);
    const R = row.filter((i) => i.x >= gutter.x);
    let full = crosses;
    if (!full && L.length && R.length) {
      const lEnd = Math.max(...L.map((i) => i.x + i.w));
      const rStart = Math.min(...R.map((i) => i.x));
      const size = median(row.map((i) => i.size));
      full = rStart - lEnd < size * 1.2; // a normal word gap: one line spanning both columns
    }
    if (full) {
      flush();
      out.push(buildLine(row, page.page, 'full'));
    } else {
      if (L.length) left.push(buildLine(L, page.page, 'left'));
      if (R.length) right.push(buildLine(R, page.page, 'right'));
    }
  }
  flush();
  return { lines: out, twoColumn: true };
}

function normaliseRepeat(t: string): string {
  return t.toLowerCase().replace(/\d+/g, '#').replace(/\s+/g, ' ').trim();
}

const HEADING_WORDS = /^((\d+(\.\d+)*\.?|[IVX]+\.|[A-Z]\.)\s+)?(abstract|introduction|background|related work|preliminaries|method|methods|methodology|approach|model|architecture|experiments?|experimental setup|evaluation|results|discussion|limitations|conclusions?|future work|acknowledge?ments?|references|bibliography|appendix( [a-z])?)$/i;
const NUMBERED_HEADING = /^(\d+(\.\d+){0,3}\.?|[IVX]+\.)\s+[A-Z][^.]{1,80}$/;
const CAPTION = /^(fig(ure)?\.?|table|tab\.)\s*([0-9]+|[IVX]+)\s*[:.|]/i;
const REF_START = /^(\[\d+\]|\d+\.\s|\(\d+\)\s)/;

function headingLevel(text: string, size: number, body: number, isTitle: boolean): number {
  if (isTitle) return 1;
  const m = /^(\d+(?:\.\d+)*)\.?\s/.exec(text);
  if (m) return Math.min(2 + (m[1]!.split('.').length - 1), 4);
  return size >= body * 1.5 ? 1 : 2;
}

/** Reconstruct blocks for a whole document. Pages must be in order. */
export function layoutDocument(pages: PdfPageInput[]): LayoutResult {
  const perPage = pages.map((p) => pageLines(p));
  const pageChars = pages.map((p) => p.items.reduce((n, i) => n + i.str.trim().length, 0));
  const twoColumnPages = pages.filter((_, i) => perPage[i]!.twoColumn).map((p) => p.page);

  // Remove running headers/footers: lines near the top/bottom repeated on many pages.
  let removedRepeated = 0;
  if (pages.length >= 3) {
    const counts = new Map<string, number>();
    // Only short lines inside the top/bottom 7% margins are candidates, so body text that merely
    // looks similar from page to page is never removed.
    const edgeKeys = perPage.map(({ lines }, i) => {
      const h = pages[i]!.height;
      const inMargin = (l: Line) => (l.y > h * 0.93 || l.y < h * 0.07) && l.text.split(/\s+/).length <= 15;
      const byY = [...lines].sort((a, b) => b.y - a.y);
      const edge = [...byY.slice(0, 2), ...byY.slice(-2)].filter(inMargin);
      const keys = new Set(edge.map((l) => normaliseRepeat(l.text)));
      keys.forEach((k) => counts.set(k, (counts.get(k) ?? 0) + 1));
      return { edge: new Set(edge), keys };
    });
    perPage.forEach((pl, i) => {
      const { edge } = edgeKeys[i]!;
      pl.lines = pl.lines.filter((l) => {
        if (!edge.has(l)) return true;
        const k = normaliseRepeat(l.text);
        const repeated = (counts.get(k) ?? 0) >= Math.max(3, Math.ceil(pages.length * 0.5));
        const pageNum = /^(page\s*)?#(\s*(of|\/)\s*#)?$/.test(k);
        if (repeated || pageNum) {
          removedRepeated++;
          return false;
        }
        return true;
      });
    });
  }

  const all = perPage.flatMap((p) => p.lines);
  // Body size: the size covering the most characters.
  const sizeChars = new Map<number, number>();
  for (const l of all) sizeChars.set(Math.round(l.size * 2) / 2, (sizeChars.get(Math.round(l.size * 2) / 2) ?? 0) + l.text.length);
  const body = [...sizeChars.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 10;
  const lineGap = median(
    all.slice(1).flatMap((l, i) => {
      const p = all[i]!;
      const g = p.y - l.y;
      return p.page === l.page && p.col === l.col && g > 0 && g < body * 3 ? [g] : [];
    }),
  ) || body * 1.2;

  const blocks: Block[] = [];
  const headings: string[] = [];
  const figureCaptions: string[] = [];
  const references: string[] = [];
  let tables = 0;
  let para: string | null = null;
  let paraKind: 'paragraph' | 'caption' = 'paragraph';
  let paraPage = 1;
  let inRefs = false;
  let currentRef: string | null = null;
  let tableRows: string[][] = [];
  let tablePage = 1;

  const flushPara = () => {
    if (para && para.trim()) {
      const text = para.trim();
      if (paraKind === 'caption') {
        blocks.push({ type: 'figure', caption: text, page: paraPage });
        figureCaptions.push(text);
      } else blocks.push({ type: 'paragraph', text, page: paraPage });
    }
    para = null;
    paraKind = 'paragraph';
  };
  const flushRef = () => {
    if (currentRef?.trim()) references.push(currentRef.trim());
    currentRef = null;
  };
  const flushTable = () => {
    if (tableRows.length >= 3) {
      blocks.push({ type: 'table', rows: tableRows, page: tablePage });
      tables++;
    } else {
      for (const r of tableRows) {
        para = para ? `${para} ${r.join(' ')}` : r.join(' ');
        paraPage = tablePage;
      }
    }
    tableRows = [];
  };
  const appendLine = (text: string) => {
    if (para === null) {
      para = text;
      return;
    }
    if (/[A-Za-z]-$/.test(para) && /^[a-z]/.test(text)) para = para.slice(0, -1) + text;
    else para = `${para} ${text}`;
  };

  let prev: Line | null = null;
  let lastPage = 0;
  const firstPageTop = perPage[0]?.lines.slice(0, 6) ?? [];
  const titleSize = Math.max(0, ...firstPageTop.map((l) => l.size));

  for (const line of all) {
    if (line.page !== lastPage) {
      flushTable();
      flushPara();
      blocks.push({ type: 'page', page: line.page });
      lastPage = line.page;
      prev = null;
    }
    const text = line.text;
    const words = text.split(/\s+/).length;
    const isTitle = line.page === pages[0]?.page && firstPageTop.includes(line) && line.size === titleSize && line.size >= body * 1.3 && words <= 25;
    const bigger = line.size >= body * 1.15;
    const isHeading =
      isTitle ||
      (bigger && words <= 15 && text.length < 140 && !/[.,;]$/.test(text)) ||
      (HEADING_WORDS.test(text) && words <= 6) ||
      (NUMBERED_HEADING.test(text) && words <= 12 && line.size >= body * 1.05);

    const tableLike = line.cells.length >= 3 && !isHeading;
    if (tableLike) {
      if (!tableRows.length) {
        flushPara();
        tablePage = line.page;
      }
      tableRows.push(line.cells);
      prev = line;
      continue;
    } else if (tableRows.length) flushTable();

    if (isHeading) {
      flushPara();
      flushRef();
      const prevBlock = blocks[blocks.length - 1];
      // Merge a heading that wraps onto a second line.
      if (prevBlock?.type === 'heading' && prev && prev.page === line.page && Math.abs(prev.size - line.size) < 0.5 && prev.y - line.y < line.size * 1.6 && !HEADING_WORDS.test(text)) {
        prevBlock.text = `${prevBlock.text} ${text}`;
        headings[headings.length - 1] = prevBlock.text;
      } else {
        blocks.push({ type: 'heading', level: headingLevel(text, line.size, body, isTitle), text, page: line.page });
        headings.push(text);
      }
      inRefs = /^((\d+|[IVX]+)\.?\s+)?(references|bibliography)$/i.test(text);
      prev = line;
      continue;
    }

    if (inRefs) {
      if (REF_START.test(text)) {
        flushRef();
        currentRef = text;
      } else if (currentRef !== null && !(prev && prev.y - line.y > lineGap * 1.8 && prev.col === line.col)) {
        currentRef = /[A-Za-z]-$/.test(currentRef) && /^[a-z]/.test(text) ? currentRef.slice(0, -1) + text : `${currentRef} ${text}`;
      } else {
        flushRef();
        currentRef = text;
      }
    }

    const newPara =
      CAPTION.test(text) ||
      (prev !== null && prev.col === line.col && prev.page === line.page && prev.y - line.y > lineGap * 1.6) ||
      (prev !== null && (prev.col === 'full') !== (line.col === 'full')) ||
      (inRefs && REF_START.test(text));
    if (newPara) flushPara();
    if (para === null) {
      paraKind = CAPTION.test(text) ? 'caption' : 'paragraph';
      paraPage = line.page;
    }
    appendLine(text);
    prev = line;
  }
  flushTable();
  flushPara();
  flushRef();
  return { blocks, references, headings, figureCaptions, tables, pageChars, twoColumnPages, removedRepeated };
}

export function detectScanned(pageChars: number[]): { emptyPages: number[]; likelyScanned: boolean } {
  const emptyPages = pageChars.flatMap((c, i) => (c < 10 ? [i + 1] : []));
  const total = pageChars.reduce((a, b) => a + b, 0);
  const likelyScanned = pageChars.length > 0 && (emptyPages.length / pageChars.length >= 0.5 || total / pageChars.length < 60);
  return { emptyPages, likelyScanned };
}

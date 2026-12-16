import { describe, expect, it } from 'vitest';
import { findGutter, layoutDocument, pageLines, type PdfPageInput, type PdfTextItem } from '../../src/core/pdf/layout';

function line(str: string, x: number, y: number, size = 10, w = str.length * size * 0.45): PdfTextItem {
  return { str, x, y, w, size };
}

function twoColumnPage(): PdfPageInput {
  const items: PdfTextItem[] = [line('A Title Spanning Both Columns', 150, 740, 18), line('L-heading', 50, 700, 12)];
  for (let i = 0; i < 12; i++) {
    items.push(line(`left line ${i} words words`, 50, 680 - i * 13));
    items.push(line(`right line ${i} words words`, 320, 680 - i * 13));
  }
  return { page: 1, width: 612, height: 792, items };
}

describe('PDF layout reconstruction', () => {
  it('finds the gutter of a two-column page', () => {
    const g = findGutter(twoColumnPage());
    expect(g).not.toBeNull();
    expect(g!.x).toBeGreaterThan(170);
    expect(g!.x).toBeLessThan(320);
  });

  it('reads the full-width title, then the left column, then the right column', () => {
    const { lines, twoColumn } = pageLines(twoColumnPage());
    expect(twoColumn).toBe(true);
    const texts = lines.map((l) => l.text);
    expect(texts[0]).toBe('A Title Spanning Both Columns');
    expect(texts.indexOf('left line 11 words words')).toBeLessThan(texts.indexOf('right line 0 words words'));
  });

  it('treats single-column pages as single column', () => {
    const items = Array.from({ length: 30 }, (_, i) => line(`a long single column line of text number ${i} that spans the page width`, 60, 700 - i * 14, 10, 480));
    expect(findGutter({ page: 1, width: 612, height: 792, items })).toBeNull();
  });

  it('builds tables from aligned cells and removes repeated headers', () => {
    const pages: PdfPageInput[] = [1, 2, 3].map((p) => ({
      page: p,
      width: 612,
      height: 792,
      items: [
        line('Journal of Examples', 60, 760, 8),
        line(`Body text on page ${p} that is a normal sentence.`, 60, 700, 10, 300),
        ...(p === 2
          ? [0, 1, 2].flatMap((r) => [line(`Row${r}`, 60, 600 - r * 14), line(`${r}.1`, 200, 600 - r * 14), line(`${r}.2`, 340, 600 - r * 14)])
          : []),
        line(String(p), 300, 30, 9, 5),
      ],
    }));
    const res = layoutDocument(pages);
    expect(res.tables).toBe(1);
    const table = res.blocks.find((b) => b.type === 'table');
    expect(table).toMatchObject({ rows: [['Row0', '0.1', '0.2'], ['Row1', '1.1', '1.2'], ['Row2', '2.1', '2.2']], page: 2 });
    expect(res.blocks.some((b) => (b.type === 'paragraph' || b.type === 'heading') && b.text.includes('Journal of Examples'))).toBe(false);
    expect(res.removedRepeated).toBeGreaterThanOrEqual(6);
  });
});

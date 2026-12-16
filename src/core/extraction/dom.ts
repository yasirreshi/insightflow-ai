import type { Block } from '../types';

/**
 * DOM helpers shared by the page extractor (content-script context) and tests (jsdom).
 */

const SKIP = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'SVG', 'BUTTON', 'FORM', 'NAV', 'IFRAME', 'CANVAS', 'SELECT', 'INPUT', 'TEXTAREA', 'OBJECT', 'EMBED', 'VIDEO', 'AUDIO', 'MATH']);
const INLINE = new Set(['A', 'SPAN', 'EM', 'STRONG', 'B', 'I', 'U', 'S', 'CODE', 'SUP', 'SUB', 'MARK', 'SMALL', 'ABBR', 'TIME', 'CITE', 'Q', 'LABEL', 'KBD', 'VAR', 'DFN', 'BDI', 'BDO', 'DATA', 'FONT', 'INS', 'DEL']);

/** Is an element hidden from sighted readers (and therefore excluded from extraction)? */
export function isHiddenElement(el: Element, win: Window): boolean {
  // Note: aria-hidden is NOT treated as hidden — sites (e.g. LinkedIn) put visible text in aria-hidden
  // spans. Screen-reader-only classes are excluded because they duplicate visible text.
  if (el.hasAttribute('hidden')) return true;
  if (/\b(sr-only|visually-hidden|screen-reader-text|screenreader-only|a11y-hidden)\b/.test(el.getAttribute('class') ?? '')) return true;
  if (el.tagName === 'INPUT' && (el as HTMLInputElement).type === 'hidden') return true;
  let cs: CSSStyleDeclaration;
  try {
    cs = win.getComputedStyle(el);
  } catch {
    return false;
  }
  if (cs.display === 'none' || cs.visibility === 'hidden' || cs.visibility === 'collapse') return true;
  if (cs.opacity !== '' && Number(cs.opacity) === 0) return true;
  const fs = parseFloat(cs.fontSize);
  if (!Number.isNaN(fs) && fs > 0 && fs < 2 && (el.textContent ?? '').trim()) return true;
  if ((cs.color === 'transparent' || /rgba\([^)]*,\s*0\)$/.test(cs.color)) && (el.textContent ?? '').trim()) return true;
  const clipped = /rect\(\s*0(px)?\s*,?\s*0(px)?\s*,?\s*0(px)?\s*,?\s*0(px)?\s*\)/.test(cs.clip ?? '') || /inset\(\s*50%/.test(cs.clipPath ?? '');
  if (clipped) return true;
  if ((cs.width === '0px' || cs.height === '0px' || cs.maxHeight === '0px') && cs.overflow === 'hidden') return true;
  if ((cs.position === 'absolute' || cs.position === 'fixed') && (parseFloat(cs.left) < -999 || parseFloat(cs.top) < -999 || parseFloat(cs.textIndent) < -999)) return true;
  if (parseFloat(cs.textIndent) < -999) return true;
  return false;
}

/**
 * Clone the document and drop every element that is hidden in the live page.
 * Hidden text is a common prompt-injection vector, so it never reaches a prompt.
 */
export function cloneWithoutHidden(doc: Document, win: Window, maxElements = 40000): { clone: Document; removed: number } {
  const clone = doc.cloneNode(true) as Document;
  const live = doc.body ? Array.from(doc.body.querySelectorAll('*')) : [];
  const copy = clone.body ? Array.from(clone.body.querySelectorAll('*')) : [];
  let removed = 0;
  if (live.length === copy.length && live.length <= maxElements) {
    const doomed: Element[] = [];
    for (let i = 0; i < live.length; i++) {
      if (isHiddenElement(live[i]!, win)) doomed.push(copy[i]!);
    }
    for (const el of doomed) {
      if (el.isConnected) {
        el.remove();
        removed++;
      }
    }
  }
  return { clone, removed };
}

export function collapse(s: string): string {
  return s.replace(/[\s ]+/g, ' ').trim();
}

/** Text of an element including emoji image alt text and line breaks. */
export function richText(el: Node): string {
  let out = '';
  const walk = (n: Node) => {
    if (n.nodeType === 3) {
      out += n.textContent ?? '';
      return;
    }
    if (n.nodeType !== 1) return;
    const e = n as Element;
    if (SKIP.has(e.tagName.toUpperCase())) return;
    if (e.tagName === 'IMG') {
      const alt = e.getAttribute('alt') ?? '';
      if (alt && [...alt].length <= 4) out += alt;
      return;
    }
    if (e.tagName === 'BR') {
      out += '\n';
      return;
    }
    const block = /^(P|DIV|LI|H[1-6]|BLOCKQUOTE|PRE|SECTION|ARTICLE)$/.test(e.tagName);
    if (block && out && !out.endsWith('\n')) out += '\n';
    e.childNodes.forEach(walk);
    if (block && !out.endsWith('\n')) out += '\n';
  };
  walk(el);
  return out
    .replace(/[ \t ]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function listItems(list: Element, depth = 0): string[] {
  const items: string[] = [];
  for (const li of Array.from(list.children)) {
    if (li.tagName !== 'LI') continue;
    const clone = li.cloneNode(true) as Element;
    clone.querySelectorAll('ul, ol').forEach((n) => n.remove());
    const text = collapse(clone.textContent ?? '');
    if (text) items.push(`${depth ? '  '.repeat(depth) + '◦ ' : ''}${text}`);
    li.querySelectorAll(':scope > ul, :scope > ol').forEach((sub) => items.push(...listItems(sub, depth + 1)));
  }
  return items;
}

function tableRows(table: Element): string[][] {
  const rows: string[][] = [];
  table.querySelectorAll('tr').forEach((tr) => {
    if (tr.closest('table') !== table) return;
    const cells = Array.from(tr.children)
      .filter((c) => c.tagName === 'TD' || c.tagName === 'TH')
      .map((c) => collapse(c.textContent ?? ''));
    if (cells.some(Boolean)) rows.push(cells);
  });
  return rows;
}

/** Convert an HTML subtree (Readability output, a selection, a post body…) into blocks. */
export function htmlToBlocks(root: Node): Block[] {
  const blocks: Block[] = [];
  let inline = '';
  const flush = () => {
    const t = collapse(inline);
    if (t) blocks.push({ type: 'paragraph', text: t });
    inline = '';
  };
  const walk = (node: Node) => {
    node.childNodes.forEach((child) => {
      if (child.nodeType === 3) {
        inline += child.textContent ?? '';
        return;
      }
      if (child.nodeType !== 1) return;
      const el = child as Element;
      const tag = el.tagName.toUpperCase();
      if (SKIP.has(tag)) return;
      if (/^H[1-6]$/.test(tag)) {
        flush();
        const text = collapse(el.textContent ?? '');
        if (text) blocks.push({ type: 'heading', level: Number(tag[1]), text });
      } else if (tag === 'P') {
        flush();
        const text = collapse(richText(el));
        if (text) blocks.push({ type: 'paragraph', text });
      } else if (tag === 'UL' || tag === 'OL') {
        flush();
        const items = listItems(el);
        if (items.length) blocks.push({ type: 'list', ordered: tag === 'OL', items });
      } else if (tag === 'TABLE') {
        flush();
        const rows = tableRows(el);
        const caption = collapse(el.querySelector('caption')?.textContent ?? '') || undefined;
        if (rows.length) blocks.push({ type: 'table', rows, caption });
      } else if (tag === 'FIGURE') {
        flush();
        el.querySelectorAll('table').forEach((t) => {
          const rows = tableRows(t);
          if (rows.length) blocks.push({ type: 'table', rows });
        });
        const cap = collapse(el.querySelector('figcaption')?.textContent ?? '');
        if (cap) blocks.push({ type: 'figure', caption: cap });
      } else if (tag === 'FIGCAPTION') {
        flush();
        const cap = collapse(el.textContent ?? '');
        if (cap) blocks.push({ type: 'figure', caption: cap });
      } else if (tag === 'BLOCKQUOTE') {
        flush();
        const text = richText(el);
        if (text) blocks.push({ type: 'quote', text });
      } else if (tag === 'PRE') {
        flush();
        const text = (el.textContent ?? '').replace(/\s+$/, '');
        if (text.trim()) blocks.push({ type: 'code', text });
      } else if (tag === 'BR') {
        inline += '\n';
      } else if (tag === 'IMG' || tag === 'PICTURE' || tag === 'HR') {
        if (tag === 'HR') flush();
      } else if (INLINE.has(tag)) {
        if (el.querySelector('p, div, ul, ol, table, h1, h2, h3, h4, h5, h6, blockquote, pre, figure')) walk(el);
        else inline += el.textContent ?? '';
      } else {
        flush();
        walk(el);
        flush();
      }
    });
  };
  walk(root);
  flush();
  return blocks;
}

/** Find a references/bibliography list anywhere in the page (Readability often drops it). */
export function findReferences(doc: Document | Element): string[] {
  const selectors = [
    '.ltx_bibliography .ltx_bibitem',
    '[role="doc-bibliography"] li',
    '[role="doc-biblioentry"]',
    'ol.references li',
    '#references li',
    'section#references li',
    '.references li',
    '#bibliography li',
    '.bibliography li',
    '.citation-list li',
    'li[id^="ref-"]',
    'li[id^="bib"]',
  ];
  let refs: string[] = [];
  for (const sel of selectors) {
    const found = Array.from(doc.querySelectorAll(sel)).map((li) => collapse(li.textContent ?? ''));
    if (found.length >= 2) {
      refs = found;
      break;
    }
  }
  if (!refs.length) {
    const heading = Array.from(doc.querySelectorAll('h1, h2, h3, h4')).find((h) =>
      /^(\d+\.?\s*)?(references|bibliography|works cited|literature cited|citations)$/i.test(collapse(h.textContent ?? '')),
    );
    if (heading) {
      const level = Number(heading.tagName[1]);
      let n = heading.nextElementSibling;
      while (n && !(/^H[1-6]$/.test(n.tagName) && Number(n.tagName[1]) <= level)) {
        if (n.tagName === 'OL' || n.tagName === 'UL') n.querySelectorAll('li').forEach((li) => refs.push(collapse(li.textContent ?? '')));
        else if (n.tagName === 'P' || n.tagName === 'DIV') {
          const t = collapse(n.textContent ?? '');
          if (t) refs.push(t);
        }
        n = n.nextElementSibling;
      }
    }
  }
  return [...new Set(refs.filter((r) => r.length > 8).map((r) => r.slice(0, 1000)))].slice(0, 500);
}

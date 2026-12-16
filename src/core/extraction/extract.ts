import { Readability } from '@mozilla/readability';
import type { Block, ExtractedContent } from '../types';
import { blocksToText } from '../util/text';
import { wordCount } from '../util/tokens';
import { extractLinkedIn, extractReddit, extractX, type AdapterResult } from './adapters';
import { cloneWithoutHidden, collapse, findReferences, htmlToBlocks } from './dom';
import { detectKind, extractMetadata } from './metadata';

export type ExtractMode = 'page' | 'selection';

function selectionInfo(doc: Document, win: Window): { blocks: Block[]; text: string } | null {
  // Selection inside a text field.
  const active = doc.activeElement as HTMLTextAreaElement | HTMLInputElement | null;
  if (active && (active.tagName === 'TEXTAREA' || (active.tagName === 'INPUT' && /^(text|search)$/i.test((active as HTMLInputElement).type)))) {
    const { selectionStart: s, selectionEnd: e, value } = active;
    if (s !== null && e !== null && e > s) {
      const text = value.slice(s, e).trim();
      if (text) return { text, blocks: text.split(/\n\s*\n/).map((p) => ({ type: 'paragraph', text: p.trim() })) };
    }
  }
  const sel = win.getSelection();
  const plain = sel?.toString().trim() ?? '';
  if (!sel || sel.isCollapsed || !plain) return null;
  const container = doc.createElement('div');
  for (let i = 0; i < sel.rangeCount; i++) container.appendChild(sel.getRangeAt(i).cloneContents());
  let blocks = htmlToBlocks(container);
  const structured = blocksToText(blocks);
  // If structure lost a lot of the visible selection (e.g. selection inside inline content), use the plain text.
  if (wordCount(structured) < wordCount(plain) * 0.8) {
    blocks = plain.split(/\n\s*\n/).map((p) => ({ type: 'paragraph' as const, text: collapse(p) })).filter((b) => b.text);
  }
  return { blocks, text: plain };
}

function isPdfViewer(doc: Document): boolean {
  if (doc.contentType === 'application/pdf') return true;
  const embed = doc.querySelector('embed[type="application/pdf"], embed[type="application/x-google-chrome-pdf"]');
  return !!embed && doc.body?.children.length === 1;
}

function paywallHint(doc: Document, free: boolean | undefined): boolean {
  if (free === false) return true;
  return !!doc.querySelector('[class*="paywall" i], [id*="paywall" i], [class*="regwall" i], [class*="subscriber-only" i], .piano-offer, #piano-offer');
}

function readabilityBlocks(clone: Document): { blocks: Block[]; title?: string; byline?: string; siteName?: string; published?: string; excerpt?: string } | null {
  try {
    const article = new Readability(clone, { charThreshold: 300, keepClasses: false }).parse();
    if (!article?.content) return null;
    // An inert document: no scripts run and no resources load.
    const parsed = clone.implementation.createHTMLDocument('');
    parsed.body.innerHTML = article.content;
    return {
      blocks: htmlToBlocks(parsed.body),
      title: article.title ?? undefined,
      byline: article.byline ?? undefined,
      siteName: article.siteName ?? undefined,
      published: (article as { publishedTime?: string | null }).publishedTime ?? undefined,
      excerpt: article.excerpt ?? undefined,
    };
  } catch {
    return null;
  }
}

function domFallback(clone: Document): Block[] {
  const root = clone.querySelector('article, main, [role="main"], #content, .content, .post, .entry-content') ?? clone.body;
  if (!root) return [];
  root.querySelectorAll('header nav, footer, aside, [role="navigation"], [role="banner"], [role="contentinfo"], .sidebar, .comments, .advert, .ad').forEach((n) => n.remove());
  return htmlToBlocks(root);
}

/** Extract the current page (or the user's selection) into the common document model. */
export function extractPage(doc: Document, win: Window, url: string, mode: ExtractMode = 'page'): ExtractedContent {
  const md = extractMetadata(doc);
  const base = {
    url,
    siteName: md.siteName,
    description: md.description,
    language: md.language,
  };

  if (isPdfViewer(doc)) {
    return {
      ...base,
      kind: 'pdf',
      title: md.title ?? decodeURIComponent(url.split('/').pop() ?? 'PDF'),
      authors: [],
      blocks: [],
      references: [],
      method: 'pdf-viewer',
      confidence: 0,
      warnings: ['This tab shows a PDF in Chrome’s viewer, which extensions cannot read directly. Load it with “Read this PDF” or import the file.'],
      pdfUrl: url,
    };
  }

  const selection = selectionInfo(doc, win);
  if (mode === 'selection') {
    if (selection && selection.blocks.length) {
      const wc = wordCount(selection.text);
      return {
        ...base,
        kind: 'selection',
        title: md.title ? `Selection from “${md.title}”` : 'Selected text',
        authors: md.authors,
        publishedAt: md.publishedAt,
        blocks: selection.blocks,
        references: [],
        method: 'selection',
        confidence: 0.95,
        warnings: wc < 40 ? [`The selection is short (${wc} words); results may be thin.`] : [],
      };
    }
  }

  const warnings: string[] = [];
  if (mode === 'selection') warnings.push('No text was selected, so the whole page was extracted instead.');
  const kind = detectKind(url, doc, md);
  const { clone, removed } = cloneWithoutHidden(doc, win);
  if (removed > 0) warnings.push(`Excluded ${removed} hidden element(s) from extraction.`);

  let adapter: AdapterResult | null = null;
  if (kind === 'x') adapter = extractX(clone, url);
  else if (kind === 'linkedin') adapter = extractLinkedIn(clone, url);
  else if (kind === 'reddit') adapter = extractReddit(clone);
  if ((kind === 'x' || kind === 'reddit' || (kind === 'linkedin' && !/\/pulse\//.test(url))) && !adapter) {
    warnings.push(`InsightFlow could not recognise this ${kind === 'x' ? 'X' : kind === 'reddit' ? 'Reddit' : 'LinkedIn'} page layout (the site may have changed). General extraction was used — for best results, select the post text and choose “Analyse selection”.`);
  }

  if (adapter) {
    const wc = wordCount(blocksToText(adapter.blocks));
    if (selection) warnings.push('You have text selected — choose “Analyse selection” to process only that.');
    return {
      ...base,
      kind: adapter.kind,
      title: adapter.title,
      authors: adapter.authors,
      publishedAt: adapter.publishedAt ?? md.publishedAt,
      blocks: adapter.blocks,
      references: [],
      method: adapter.method,
      confidence: wc < 5 ? 0.3 : adapter.confidence,
      warnings: [...warnings, ...adapter.warnings],
    };
  }

  // References first: Readability may strip them from its clone.
  const references = findReferences(clone);
  const r = readabilityBlocks(clone.cloneNode(true) as Document);
  let blocks = r?.blocks ?? [];
  let method = 'readability';
  let confidence = 0.6;
  if (wordCount(blocksToText(blocks)) < 80) {
    const fb = domFallback(clone);
    if (wordCount(blocksToText(fb)) > wordCount(blocksToText(blocks))) {
      blocks = fb;
      method = 'dom-fallback';
      confidence = 0.4;
      warnings.push('Article detection found little content, so the main page area was used. Check the Source tab for menus or unrelated text.');
    }
  }
  if (!blocks.length && selection) {
    blocks = selection.blocks;
    method = 'selection-fallback';
    confidence = 0.7;
    warnings.push('No article content was found; your selected text was used instead.');
  }

  // Drop references from the body if they will be listed separately.
  if (references.length) {
    const refSet = new Set(references.map((x) => x.slice(0, 60)));
    blocks = blocks.filter((b) => !(b.type === 'list' && b.items.filter((it) => refSet.has(it.slice(0, 60))).length >= Math.min(2, b.items.length)));
    const idx = blocks.findIndex((b) => b.type === 'heading' && /^(\d+\.?\s*)?(references|bibliography)$/i.test(b.text));
    if (idx >= 0 && (idx === blocks.length - 1 || blocks[idx + 1]?.type === 'heading')) blocks.splice(idx, 1);
  }

  const text = blocksToText(blocks);
  const wc = wordCount(text);
  confidence += Math.min(0.2, wc / 5000);
  if (md.title && md.authors.length) confidence += 0.05;
  if (md.publishedAt) confidence += 0.05;
  if (wc < 150) {
    confidence = Math.min(confidence, 0.35);
    warnings.push(`Only ${wc} words were found. The page may be a preview, behind a login or paywall, or still loading. InsightFlow only reads what is visible to you — select the text or paste it if needed.`);
  }
  if (paywallHint(doc, md.isAccessibleForFree)) warnings.push('This page signals subscriber-only content; only the text visible to you was extracted.');
  if (selection && method !== 'selection-fallback') warnings.push('You have text selected — choose “Analyse selection” to process only that.');

  const authors = md.authors.length ? md.authors : r?.byline ? [r.byline.replace(/^by\s+/i, '').trim()] : [];
  return {
    ...base,
    siteName: md.siteName ?? r?.siteName,
    description: md.description ?? r?.excerpt,
    kind,
    title: md.title || r?.title || doc.title || url,
    authors,
    publishedAt: md.publishedAt ?? (r?.published ? r.published.slice(0, 10) : undefined),
    blocks,
    references,
    method,
    confidence: Math.max(0.05, Math.min(0.97, confidence)),
    warnings,
  };
}

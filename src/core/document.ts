import type { ExtractedContent, PdfInfo, SourceDocument } from './types';
import { detectInjection, stripInvisible } from './prompts/security';
import { blocksToText } from './util/text';
import { contentHash } from './util/hash';
import { newId } from './util/ids';
import { wordCount } from './util/tokens';

/** Assemble a SourceDocument from extracted content. */
export function buildDocument(c: ExtractedContent, pdf?: PdfInfo, now = new Date()): SourceDocument {
  const raw = blocksToText(c.blocks, c.references);
  const { text, removedInvisible } = stripInvisible(raw);
  const warnings = [...c.warnings];
  if (removedInvisible) warnings.push(`Removed ${removedInvisible} invisible Unicode character(s) that could hide instructions.`);
  const suspicious = detectInjection(text);
  if (suspicious.length) warnings.push(`Found ${suspicious.length} passage(s) that look like instructions aimed at AI assistants. They will be sent as untrusted data — see “Possible prompt-injection text” under Source text.`);
  const iso = now.toISOString();
  return {
    id: newId('doc'),
    kind: c.kind,
    title: c.title.trim() || 'Untitled',
    authors: c.authors,
    publishedAt: c.publishedAt,
    url: c.url,
    siteName: c.siteName,
    description: c.description,
    language: c.language,
    blocks: c.blocks,
    headings: c.blocks.flatMap((b) => (b.type === 'heading' ? [b.text] : [])),
    tables: c.blocks.filter((b) => b.type === 'table').length,
    figureCaptions: c.blocks.flatMap((b) => (b.type === 'figure' ? [b.caption] : [])),
    references: c.references,
    text,
    originalText: text,
    wordCount: wordCount(text),
    extraction: {
      method: c.method,
      confidence: c.confidence,
      warnings,
      extractedAt: iso,
      suspicious,
    },
    pdf,
    contentHash: contentHash(text),
    createdAt: iso,
    updatedAt: iso,
    lastOpenedAt: iso,
    saved: false,
    tags: [],
    textVersions: [],
  };
}

/** Apply a user edit to the document text (kept as a version so it can be reverted). */
export function applyTextEdit(doc: SourceDocument, text: string, note = 'Edited', now = new Date()): SourceDocument {
  if (text === doc.text) return doc;
  const iso = now.toISOString();
  return {
    ...doc,
    text,
    wordCount: wordCount(text),
    contentHash: contentHash(text),
    textVersions: [...doc.textVersions, { text: doc.text, at: doc.updatedAt, note }].slice(-20),
    extraction: { ...doc.extraction, suspicious: detectInjection(text) },
    updatedAt: iso,
  };
}

export function manualDocument(title: string, text: string, url?: string): SourceDocument {
  const paragraphs = text.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
  return buildDocument({
    kind: 'manual',
    title: title.trim() || 'Pasted text',
    authors: [],
    url: url?.trim() || undefined,
    blocks: paragraphs.map((p) => (/^#{1,6}\s/.test(p) ? { type: 'heading', level: p.match(/^#+/)![0].length, text: p.replace(/^#+\s*/, '') } : { type: 'paragraph', text: p })),
    references: [],
    method: 'manual',
    confidence: 1,
    warnings: [],
  });
}

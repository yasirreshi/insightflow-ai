import type { Block } from '../types';

export function cleanWhitespace(s: string): string {
  return s
    .replace(/ /g, ' ')
    .replace(/[ \t\f\v]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function pageMarker(page: number): string {
  return `[[Page ${page}]]`;
}

function tableToMarkdown(rows: string[][]): string {
  if (!rows.length) return '';
  const width = Math.max(...rows.map((r) => r.length));
  const pad = (r: string[]) => Array.from({ length: width }, (_, i) => (r[i] ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' '));
  const lines = [`| ${pad(rows[0]!).join(' | ')} |`, `| ${Array(width).fill('---').join(' | ')} |`];
  for (const r of rows.slice(1)) lines.push(`| ${pad(r).join(' | ')} |`);
  return lines.join('\n');
}

/** Serialise blocks into the canonical Markdown-like text used for prompts and editing. */
export function blocksToText(blocks: Block[], references: string[] = []): string {
  const parts: string[] = [];
  for (const b of blocks) {
    switch (b.type) {
      case 'heading':
        parts.push(`${'#'.repeat(Math.min(Math.max(b.level, 1), 6))} ${b.text}`);
        break;
      case 'paragraph':
        parts.push(b.text);
        break;
      case 'list':
        parts.push(b.items.map((it, i) => (b.ordered ? `${i + 1}. ${it}` : `- ${it}`)).join('\n'));
        break;
      case 'table':
        parts.push([b.caption ? `Table: ${b.caption}` : '', tableToMarkdown(b.rows)].filter(Boolean).join('\n'));
        break;
      case 'figure':
        parts.push(`[Figure: ${b.caption}]`);
        break;
      case 'quote':
        parts.push(b.text.split('\n').map((l) => `> ${l}`).join('\n'));
        break;
      case 'code':
        parts.push('```\n' + b.text + '\n```');
        break;
      case 'post': {
        const who = [b.author, b.time].filter(Boolean).join(' · ');
        const label = b.role === 'reply' ? 'Reply' : b.role === 'thread' ? 'Thread post' : 'Post';
        parts.push(`**${label}${who ? ` — ${who}` : ''}**\n${b.text}`);
        break;
      }
      case 'page':
        parts.push(pageMarker(b.page));
        break;
    }
  }
  if (references.length) {
    const hasRefHeading = blocks.some((b) => b.type === 'heading' && /^(references|bibliography)$/i.test(b.text.trim()));
    if (!hasRefHeading) {
      parts.push('## References');
      parts.push(references.map((r, i) => `${i + 1}. ${r}`).join('\n'));
    }
  }
  return parts.filter((p) => p.trim().length > 0).join('\n\n');
}

export function truncateForDisplay(s: string, n: number): string {
  return s.length <= n ? s : s.slice(0, n - 1).trimEnd() + '…';
}

/** Strip common Markdown so text can be pasted into plain-text composers (LinkedIn, X). */
export function markdownToPlain(md: string): string {
  return md
    .replace(/```[a-z]*\n([\s\S]*?)```/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/__(.+?)__/g, '$1')
    .replace(/(^|[^*\w])\*(?!\s)([^*\n]+?)\*(?!\w)/g, '$1$2')
    .replace(/(^|[^_\w])_(?!\s)([^_\n]+?)_(?!\w)/g, '$1$2')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, '$1 ($2)')
    .replace(/^\s*>\s?/gm, '')
    .replace(/^\s*[-*+]\s+/gm, '• ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Evidence tags used in analysis sections: [S] source-supported, [I] interpretation. */
export function stripEvidenceTags(md: string): string {
  return md
    .replace(/[ \t]+\[(?:S|I)\](?=[.,;:!?)]|[ \t]*$)/gm, '') // "claim [S]." → "claim."
    .replace(/\[(?:S|I)\][ \t]?/g, ''); // "- [S] claim" → "- claim"
}

export function evidenceTagsToWords(md: string): string {
  return md.replace(/\[S\]/g, '[Source]').replace(/\[I\]/g, '[Interpretation]');
}

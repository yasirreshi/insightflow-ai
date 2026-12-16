import type { Output, SourceDocument } from '../types';
import { SOURCE_KIND_LABEL } from '../types';
import { evidenceTagsToWords } from '../util/text';

const TAB_ORDER = ['summary', 'analysis', 'linkedin', 'x', 'visuals'];
const TAB_LABEL: Record<string, string> = { summary: 'Summary', analysis: 'Analysis', linkedin: 'LinkedIn', x: 'X', visuals: 'Visuals' };

function yamlString(s: string): string {
  return JSON.stringify(s);
}

/** Export one document and its current outputs as a Markdown note. */
export function documentToMarkdown(doc: SourceDocument, outputs: Output[], opts: { includeSource?: boolean } = {}): string {
  const lines: string[] = [
    '---',
    `title: ${yamlString(doc.title)}`,
    `type: ${yamlString(SOURCE_KIND_LABEL[doc.kind])}`,
  ];
  if (doc.authors.length) lines.push(`authors: [${doc.authors.map(yamlString).join(', ')}]`);
  if (doc.publishedAt) lines.push(`published: ${doc.publishedAt}`);
  if (doc.url) lines.push(`url: ${yamlString(doc.url)}`);
  if (doc.tags.length) lines.push(`tags: [${doc.tags.map(yamlString).join(', ')}]`);
  lines.push(`captured: ${doc.createdAt}`, 'generator: InsightFlow AI', '---', '', `# ${doc.title}`, '');
  const meta = [doc.authors.join(', '), doc.publishedAt, doc.siteName].filter(Boolean).join(' · ');
  if (meta) lines.push(`*${meta}*`, '');
  if (doc.url) lines.push(`Source: <${doc.url}>`, '');
  for (const tab of TAB_ORDER) {
    const items = outputs.filter((o) => o.tab === tab && o.versions[o.current]);
    if (!items.length) continue;
    lines.push(`## ${TAB_LABEL[tab]}`, '');
    for (const o of items) {
      const v = o.versions[o.current]!;
      lines.push(`### ${o.title}`, '', evidenceTagsToWords(v.content).trim(), '', `<sub>${v.provider ? `Generated with ${v.provider === 'chatgpt' ? 'ChatGPT' : 'Claude'}` : 'Edited'} · ${v.at.slice(0, 10)} · version ${o.current + 1} of ${o.versions.length}</sub>`, '');
    }
  }
  if (opts.includeSource) lines.push('## Source text', '', doc.text, '');
  return lines.join('\n').replace(/\n{3,}/g, '\n\n');
}

export function safeFileName(s: string, ext: string): string {
  const base = s.replace(/[^\p{L}\p{N} _-]+/gu, '').trim().replace(/\s+/g, '-').slice(0, 60) || 'insightflow';
  return `${base}.${ext}`;
}

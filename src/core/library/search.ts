import MiniSearch from 'minisearch';
import type { Output, SourceDocument } from '../types';

interface IndexedDoc {
  id: string;
  title: string;
  authors: string;
  tags: string;
  site: string;
  body: string;
  outputs: string;
}

export interface LibraryIndex {
  search(query: string): { id: string; score: number }[];
}

/** Build an in-memory full-text index of documents and their generated outputs. */
export function buildIndex(docs: SourceDocument[], outputs: Output[]): LibraryIndex {
  const byDoc = new Map<string, string[]>();
  for (const o of outputs) {
    const v = o.versions[o.current];
    if (!v) continue;
    const arr = byDoc.get(o.docId) ?? [];
    arr.push(v.content.slice(0, 4000));
    byDoc.set(o.docId, arr);
  }
  const ms = new MiniSearch<IndexedDoc>({
    fields: ['title', 'authors', 'tags', 'site', 'body', 'outputs'],
    storeFields: ['id'],
    searchOptions: { prefix: true, fuzzy: 0.15, boost: { title: 4, tags: 3, authors: 2, site: 1.5 }, combineWith: 'AND' },
  });
  ms.addAll(
    docs.map((d) => ({
      id: d.id,
      title: d.title,
      authors: d.authors.join(' '),
      tags: d.tags.join(' '),
      site: [d.siteName ?? '', d.url ?? ''].join(' '),
      body: d.text.slice(0, 30000),
      outputs: (byDoc.get(d.id) ?? []).join('\n'),
    })),
  );
  return {
    search(query: string) {
      const q = query.trim();
      if (!q) return [];
      return ms.search(q).map((r) => ({ id: String(r.id), score: r.score }));
    },
  };
}

import React, { useEffect, useMemo, useState } from 'react';
import { lib, useApp } from '../store';
import type { Output, SourceDocument } from '../../core/types';
import { SOURCE_KIND_LABEL } from '../../core/types';
import { buildIndex } from '../../core/library/search';
import type { DocFilter } from '../../core/library/repo';
import { Badge, Button, ConfirmButton, Icon, IconButton, Segmented, cx, inputClass, timeAgo } from './ui';

export function LibraryView() {
  const { libraryVersion, openDoc, deleteDocument, exportDocMarkdown, setView, doc: current } = useApp();
  const [docs, setDocs] = useState<SourceDocument[]>([]);
  const [outputs, setOutputs] = useState<Output[]>([]);
  const [filter, setFilter] = useState<DocFilter>('all');
  const [tag, setTag] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [tags, setTags] = useState<string[]>([]);
  // Until IndexedDB answers, show a loading state rather than claiming the library is empty.
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    let live = true;
    void (async () => {
      const [d, o, t] = await Promise.all([lib.listDocuments('all'), lib.db.outputs.toArray(), lib.allTags()]);
      if (!live) return;
      setDocs(d);
      setOutputs(o);
      setTags(t);
      setLoaded(true);
    })();
    return () => {
      live = false;
    };
  }, [libraryVersion]);

  const index = useMemo(() => buildIndex(docs, outputs), [docs, outputs]);
  const counts = useMemo(() => {
    const m = new Map<string, number>();
    for (const o of outputs) m.set(o.docId, (m.get(o.docId) ?? 0) + 1);
    return m;
  }, [outputs]);

  const visible = useMemo(() => {
    let list = docs;
    if (query.trim()) {
      const hits = index.search(query);
      const byId = new Map(docs.map((d) => [d.id, d]));
      list = hits.map((h) => byId.get(h.id)).filter((d): d is SourceDocument => !!d);
    }
    if (filter === 'saved') list = list.filter((d) => d.saved);
    if (filter === 'recent' && !query.trim()) list = list.slice(0, 30);
    if (tag) list = list.filter((d) => d.tags.includes(tag));
    return list;
  }, [docs, query, filter, tag, index]);

  return (
    <div className="flex flex-col gap-3 p-3" data-testid="library">
      <div className="flex items-center gap-2">
        <IconButton label="Back" onClick={() => setView('main')}>
          <Icon name="back" />
        </IconButton>
        <h1 className="text-sm font-semibold">Library</h1>
        <span className="ml-auto text-[11px] text-slate-500">
          {loaded ? `${docs.length} document${docs.length === 1 ? '' : 's'} · ` : ''}stored only in this browser
        </span>
      </div>
      <div className="relative">
        <Icon name="search" className="absolute top-2 left-2.5 h-4 w-4 text-slate-400" />
        <input type="search" aria-label="Search library" data-testid="library-search" className={`${inputClass} pl-8`} placeholder="Search titles, text, outputs, tags…" value={query} onChange={(e) => setQuery(e.target.value)} />
      </div>
      <Segmented ariaLabel="Filter" size="sm" value={filter} onChange={setFilter} options={[{ value: 'all', label: 'All' }, { value: 'saved', label: 'Saved' }, { value: 'recent', label: 'Recent' }]} />
      {tags.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {tags.map((t) => (
            <button key={t} type="button" onClick={() => setTag(tag === t ? null : t)} aria-pressed={tag === t} className={cx('rounded-full px-2 py-0.5 text-[11px]', tag === t ? 'bg-indigo-600 text-white' : 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300')}>
              #{t}
            </button>
          ))}
        </div>
      )}
      {!loaded ? (
        <p role="status" className="p-6 text-center text-[13px] text-slate-500">
          Loading your library…
        </p>
      ) : visible.length === 0 ? (
        <p className="rounded-xl border border-dashed border-slate-300 p-6 text-center text-[13px] text-slate-500 dark:border-slate-700">
          {docs.length ? 'No documents match.' : 'Your library is empty. Analyse a page or import a PDF to start.'}
        </p>
      ) : (
        <ul className="flex flex-col gap-2">
          {visible.map((d) => (
            <li key={d.id} className={cx('rounded-xl border p-2.5', current?.id === d.id ? 'border-indigo-300 dark:border-indigo-700' : 'border-slate-200 dark:border-slate-700')} data-testid="library-item">
              <button type="button" className="block w-full text-left" onClick={() => void openDoc(d.id)}>
                <p className="line-clamp-2 text-[13px] font-medium">{d.title}</p>
                <div className="mt-1 flex flex-wrap items-center gap-1">
                  {d.saved && <Badge tone="indigo">Saved</Badge>}
                  <Badge>{SOURCE_KIND_LABEL[d.kind]}</Badge>
                  <Badge tone="sky">{counts.get(d.id) ?? 0} outputs</Badge>
                  {d.tags.map((t) => (
                    <Badge key={t} tone="violet">#{t}</Badge>
                  ))}
                  <span className="text-[11px] text-slate-500">{timeAgo(d.lastOpenedAt)}</span>
                </div>
              </button>
              <div className="mt-2 flex gap-1">
                <Button size="sm" variant="ghost" onClick={() => void openDoc(d.id)}>Open</Button>
                <Button size="sm" variant="ghost" onClick={() => void exportDocMarkdown(d.id)} data-testid="export-md">
                  <Icon name="download" className="h-3.5 w-3.5" /> Markdown
                </Button>
                <ConfirmButton size="sm" variant="ghost" confirmLabel="Delete?" onConfirm={() => void deleteDocument(d.id)} aria-label={`Delete ${d.title}`}>
                  <Icon name="trash" className="h-3.5 w-3.5" />
                </ConfirmButton>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

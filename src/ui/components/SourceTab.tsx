import React, { useEffect, useState } from 'react';
import { useApp } from '../store';
import { SOURCE_KIND_LABEL } from '../../core/types';
import { Badge, Button, Collapsible, Icon, inputClass } from './ui';

function TagEditor() {
  const { doc, setTags } = useApp();
  const [value, setValue] = useState('');
  if (!doc) return null;
  const add = () => {
    const parts = value.split(/[,\s]+/).filter(Boolean);
    if (parts.length) void setTags([...doc.tags, ...parts]);
    setValue('');
  };
  return (
    <div className="flex flex-wrap items-center gap-1.5" data-testid="tag-editor">
      <Icon name="tag" className="h-3.5 w-3.5 text-slate-400" />
      {doc.tags.map((t) => (
        <span key={t} className="inline-flex items-center gap-1 rounded-full bg-indigo-50 px-2 py-0.5 text-[11px] text-indigo-800 dark:bg-indigo-950 dark:text-indigo-200">
          #{t}
          <button type="button" aria-label={`Remove tag ${t}`} onClick={() => void setTags(doc.tags.filter((x) => x !== t))}>
            <Icon name="x" className="h-3 w-3" />
          </button>
        </span>
      ))}
      <input
        aria-label="Add tag"
        className="min-w-20 flex-1 bg-transparent text-[12px] outline-none placeholder:text-slate-400"
        placeholder="add tag…"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ',') {
            e.preventDefault();
            add();
          }
        }}
        onBlur={add}
      />
    </div>
  );
}

export function SourceTab() {
  const { doc, updateDocText, revertDocText, extractFromTab, toast } = useApp();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(doc?.text ?? '');
  useEffect(() => {
    setDraft(doc?.text ?? '');
    setEditing(false);
  }, [doc?.id]);
  if (!doc) return null;
  const edited = doc.text !== doc.originalText;
  const rows: [string, React.ReactNode][] = [
    ['Type', SOURCE_KIND_LABEL[doc.kind]],
    ['Author', doc.authors.join(', ') || '—'],
    ['Published', doc.publishedAt ?? '—'],
    ['Site', doc.siteName ?? '—'],
    ['Captured', new Date(doc.createdAt).toLocaleString()],
    ['Method', `${doc.extraction.method} (${Math.round(doc.extraction.confidence * 100)}% confidence)`],
  ];
  if (doc.pdf) rows.push(['Pages', `${doc.pdf.pageCount}${doc.pdf.emptyPages.length ? ` (${doc.pdf.emptyPages.length} without text)` : ''}`]);

  return (
    <div className="flex flex-col gap-3" data-testid="source-tab">
      {doc.extraction.warnings.length > 0 && (
        <ul className="flex flex-col gap-1 rounded-xl bg-amber-50 p-2.5 text-[12px] text-amber-900 dark:bg-amber-950 dark:text-amber-100" data-testid="extraction-warnings">
          {doc.extraction.warnings.map((w) => (
            <li key={w} className="flex gap-1.5">
              <Icon name="alert" className="mt-0.5 h-3.5 w-3.5 flex-none" />
              {w}
            </li>
          ))}
        </ul>
      )}

      {doc.extraction.suspicious.length > 0 && (
        <Collapsible title={<span className="text-rose-700 dark:text-rose-300">Possible prompt-injection text ({doc.extraction.suspicious.length})</span>} testId="suspicious">
          <p className="mb-2 text-[11px] text-slate-500">These passages look like instructions aimed at AI assistants. InsightFlow sends the source as clearly-delimited untrusted data and tells the model not to follow it, but detection is heuristic. You can delete such text with “Edit text”.</p>
          <ul className="flex flex-col gap-1.5">
            {doc.extraction.suspicious.map((f, i) => (
              <li key={i} className="rounded-lg bg-rose-50 p-2 text-[11px] dark:bg-rose-950">
                <span className="font-semibold">{f.rule}:</span> <span className="font-mono">{f.snippet}</span>
              </li>
            ))}
          </ul>
        </Collapsible>
      )}

      <div className="flex flex-col gap-1.5">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
            The text that gets sent · {doc.wordCount.toLocaleString()} words{edited ? ' · edited' : ''}
          </span>
          <div className="ml-auto flex gap-1">
            {!editing ? (
              <Button size="sm" onClick={() => setEditing(true)} data-testid="edit-source">
                <Icon name="edit" className="h-3.5 w-3.5" /> Edit text
              </Button>
            ) : (
              <>
                <Button size="sm" onClick={() => { setDraft(doc.text); setEditing(false); }}>Cancel</Button>
                <Button
                  size="sm"
                  variant="primary"
                  data-testid="save-source"
                  onClick={async () => {
                    await updateDocText(draft);
                    setEditing(false);
                    toast('success', 'Source text updated. New prompts will use your edited text.');
                  }}
                >
                  Save text
                </Button>
              </>
            )}
            {edited && !editing && (
              <Button size="sm" variant="ghost" onClick={() => void revertDocText()}>
                Revert
              </Button>
            )}
            {doc.url && !doc.pdf && doc.kind !== 'manual' && (
              <Button size="sm" variant="ghost" onClick={() => void extractFromTab(doc.kind === 'selection' ? 'selection' : 'page')} title="Read the page again" aria-label="Read the page again">
                <Icon name="refresh" className="h-3.5 w-3.5" />
              </Button>
            )}
          </div>
        </div>
        <textarea
          aria-label="Extracted text"
          data-testid="source-text"
          readOnly={!editing}
          className={`${inputClass} h-64 font-mono text-[11.5px] leading-relaxed ${editing ? '' : 'bg-slate-50 dark:bg-slate-900'}`}
          value={editing ? draft : doc.text}
          onChange={(e) => setDraft(e.target.value)}
        />
        <p className="text-[11px] text-slate-500">Hidden page elements were left out. Markers like [[Page 3]] keep PDF page numbers.</p>
      </div>

      <TagEditor />

      <Collapsible title="Details" testId="source-details">
        <div className="flex flex-col gap-3">
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[12px]">
            {rows.map(([k, v]) => (
              <React.Fragment key={k}>
                <dt className="text-slate-500">{k}</dt>
                <dd className="min-w-0 break-words">{v}</dd>
              </React.Fragment>
            ))}
            {doc.url && (
              <>
                <dt className="text-slate-500">URL</dt>
                <dd className="min-w-0 truncate">
                  <a className="text-indigo-700 underline dark:text-indigo-300" href={doc.url} target="_blank" rel="noopener noreferrer" title={doc.url}>
                    {doc.url}
                  </a>
                </dd>
              </>
            )}
          </dl>
          {(doc.headings.length > 0 || doc.figureCaptions.length > 0 || doc.references.length > 0 || doc.tables > 0) && (
            <div className="flex flex-wrap gap-1.5">
              {doc.headings.length > 0 && <Badge>{doc.headings.length} headings</Badge>}
              {doc.tables > 0 && <Badge>{doc.tables} tables</Badge>}
              {doc.figureCaptions.length > 0 && <Badge>{doc.figureCaptions.length} figure captions</Badge>}
              {doc.references.length > 0 && <Badge>{doc.references.length} references</Badge>}
            </div>
          )}
          {doc.headings.length > 0 && (
            <Collapsible title="Outline">
              <ol className="flex flex-col gap-0.5 text-[12px]">
                {doc.blocks.flatMap((b, i) => (b.type === 'heading' ? [<li key={i} style={{ paddingLeft: `${(b.level - 1) * 10}px` }}>{b.text}{b.page ? <span className="text-slate-400"> · p.{b.page}</span> : null}</li>] : []))}
              </ol>
            </Collapsible>
          )}
          {doc.figureCaptions.length > 0 && (
            <Collapsible title="Figure & table captions">
              <ul className="flex list-disc flex-col gap-1 pl-4 text-[12px]">
                {doc.figureCaptions.map((c, i) => (
                  <li key={i}>{c}</li>
                ))}
              </ul>
            </Collapsible>
          )}
          {doc.references.length > 0 && (
            <Collapsible title={`References (${doc.references.length})`}>
              <ol className="flex list-decimal flex-col gap-1 pl-5 text-[11px]">
                {doc.references.map((r, i) => (
                  <li key={i}>{r}</li>
                ))}
              </ol>
            </Collapsible>
          )}
        </div>
      </Collapsible>
    </div>
  );
}

import React, { useMemo, useState } from 'react';
import { useApp } from '../store';
import type { Output, OutputVersion, TabId, TaskId } from '../../core/types';
import { modelName } from '../../core/llm/models';
import { compareSectionIds, getSection, routeSection } from '../../core/prompts/sections';
import { TASKS } from '../../core/prompts/tasks';
import { renderMarkdown } from '../../core/render/markdown';
import { counterState, type Platform } from '../../core/social/counter';
import { withAttribution } from '../../core/social/attribution';
import { evidenceTagsToWords, markdownToPlain, stripEvidenceTags } from '../../core/util/text';
import { providerName } from '../../core/providers/providers';
import { isApiProvider } from '../../core/types';
import { copyText } from '../platform/clipboard';
import { ThreadView } from './ThreadView';
import { MermaidView } from './MermaidView';
import { Badge, Button, ConfirmButton, Icon, Modal, Toggle, cx, inputClass, timeAgo, useCopyFeedback } from './ui';

const GROUP_ORDER: Record<string, number> = {
  Summary: 0,
  'Document parts': 9,
  Research: 1,
  'Critical analysis': 2,
  Explanation: 3,
  'Beyond the article': 4,
  Discussion: 5,
  LinkedIn: 0,
  X: 0,
  Diagrams: 0,
  'Image & infographic': 1,
  'Other sections': 20,
};

const EMPTY: Record<Exclude<TabId, 'source'>, { text: string; tasks: TaskId[] }> = {
  summary: { text: 'No summaries yet.', tasks: ['quick', 'full-pack'] },
  analysis: { text: 'No analysis yet.', tasks: ['analyse', 'explain', 'beyond'] },
  linkedin: { text: 'No LinkedIn content yet.', tasks: ['linkedin', 'full-pack'] },
  x: { text: 'No X content yet.', tasks: ['x', 'full-pack'] },
  visuals: { text: 'No diagrams or image briefs yet.', tasks: ['visual', 'full-pack'] },
};


export function OutputsTab({ tab }: { tab: Exclude<TabId, 'source'> }) {
  const { outputs, startTask } = useApp();
  const items = useMemo(() => outputs.filter((o) => o.tab === tab).sort((a, b) => compareSectionIds(a.sectionId, b.sectionId)), [outputs, tab]);
  const groups = useMemo(() => {
    const m = new Map<string, Output[]>();
    for (const o of items) m.set(o.group, [...(m.get(o.group) ?? []), o]);
    return [...m.entries()].sort((a, b) => (GROUP_ORDER[a[0]] ?? 10) - (GROUP_ORDER[b[0]] ?? 10));
  }, [items]);

  if (!items.length) {
    const e = EMPTY[tab];
    return (
      <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed border-slate-300 p-6 text-center text-[13px] text-slate-500 dark:border-slate-700" data-testid={`empty-${tab}`}>
        <p>{e.text}</p>
        <div className="flex flex-wrap justify-center gap-2">
          {e.tasks.map((t) => (
            <Button key={t} size="sm" onClick={() => void startTask(t)}>
              {TASKS[t].label}
            </Button>
          ))}
        </div>
      </div>
    );
  }
  const showHeadings = groups.length > 1 || tab === 'analysis';
  return (
    <div className="flex flex-col gap-4">
      {groups.map(([group, outs]) => (
        <section key={group} className="flex flex-col gap-2.5" aria-label={group}>
          {showHeadings && <h2 className="text-[11px] font-semibold tracking-wide text-slate-500 uppercase">{group}</h2>}
          {outs.map((o) => (
            <OutputCard key={o.id} output={o} />
          ))}
        </section>
      ))}
    </div>
  );
}

function RefineDialog({ output, onClose }: { output: Output; onClose: () => void }) {
  const startRefine = useApp((s) => s.startRefine);
  const provider = useApp((s) => s.provider);
  const api = isApiProvider(provider);
  const [instruction, setInstruction] = useState('');
  const [sameChat, setSameChat] = useState(true);
  const chips = ['Make it shorter', 'Make it more critical', 'More technical', 'Simpler language', 'Add a concrete example', 'Stronger opening line', 'More personal perspective'];
  return (
    <Modal
      title={`Refine · ${output.title}`}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button
            variant="primary"
            data-testid="refine-run"
            disabled={!instruction.trim()}
            onClick={async () => {
              await startRefine(output, instruction, sameChat);
              onClose();
            }}
          >
            {api ? `Refine with ${providerName(provider)}` : 'Create refine prompt'}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap gap-1.5">
          {chips.map((c) => (
            <button key={c} type="button" className="rounded-full border border-slate-300 px-2 py-0.5 text-[11px] hover:bg-slate-100 dark:border-slate-600 dark:hover:bg-slate-800" onClick={() => setInstruction((v) => (v ? `${v}. ${c}` : c))}>
              {c}
            </button>
          ))}
        </div>
        <textarea aria-label="Refinement instructions" data-testid="refine-instruction" className={`${inputClass} h-24`} value={instruction} onChange={(e) => setInstruction(e.target.value)} placeholder="What should change?" />
        {api ? (
          <p className="text-[11px] text-slate-500">{providerName(provider)} gets the current version of this output and the source document, and the new version streams in as validated JSON.</p>
        ) : (
          <>
            <Toggle checked={sameChat} onChange={setSameChat} label="Send in the same chat (shorter prompt, no source text)" />
            <p className="text-[11px] text-slate-500">The prompt always includes the current version of this output, so it works even if the assistant has lost track of earlier messages. Turn off “same chat” to include the source document too.</p>
          </>
        )}
      </div>
    </Modal>
  );
}

/** Who wrote a version: the model name for API runs (e.g. "Gemini 3.5 Flash-Lite"), else the provider. */
function versionAuthor(v: OutputVersion): string {
  return v.provider && isApiProvider(v.provider) && v.model ? modelName(v.provider, v.model) : providerName(v.provider);
}

function HistoryDialog({ output, onClose }: { output: Output; onClose: () => void }) {
  const restore = useApp((s) => s.restoreOutputVersion);
  return (
    <Modal title={`Version history · ${output.title}`} onClose={onClose} wide>
      <ol className="flex flex-col-reverse gap-2" data-testid="history-list">
        {output.versions.map((v, i) => (
          <li key={i} className={cx('rounded-lg border p-2 text-[12px]', i === output.current ? 'border-indigo-400 dark:border-indigo-600' : 'border-slate-200 dark:border-slate-700')}>
            <div className="mb-1 flex items-center gap-1.5">
              <span className="font-semibold">v{i + 1}</span>
              <Badge>{v.source}</Badge>
              {v.provider && <Badge tone="sky" title={v.model}>{versionAuthor(v)}</Badge>}
              {v.jobId && <Badge tone="violet">{v.jobId}</Badge>}
              <span className="text-[11px] text-slate-500">{new Date(v.at).toLocaleString()}</span>
              {i === output.current ? (
                <Badge tone="green" className="ml-auto">current</Badge>
              ) : (
                <Button size="sm" className="ml-auto" onClick={async () => { await restore(output.id, i); onClose(); }}>
                  Restore
                </Button>
              )}
            </div>
            <pre className="max-h-32 overflow-y-auto whitespace-pre-wrap font-sans text-[11.5px] text-slate-700 dark:text-slate-300">{v.content}</pre>
          </li>
        ))}
      </ol>
    </Modal>
  );
}

export function OutputCard({ output }: { output: Output }) {
  const { doc, editOutput, deleteOutput, settings, toast } = useApp();
  const v = output.versions[output.current]!;
  const route = routeSection(output.sectionId);
  const def = getSection(output.sectionId);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(v.content);
  const [refining, setRefining] = useState(false);
  const [history, setHistory] = useState(false);
  const [more, setMore] = useState(false);
  const social = route.kind === 'social' || route.kind === 'thread';
  // The "credit the source" setting applies to social content; other cards can opt in per copy.
  const [attrib, setAttrib] = useState(settings.attribution && social);
  const [copied, flash] = useCopyFeedback();
  const [copiedMd, flashMd] = useCopyFeedback();
  const src = { title: doc?.title ?? '', url: doc?.url, authors: doc?.authors };

  const plainText = (): string => {
    const base = social ? markdownToPlain(v.content) : markdownToPlain(stripEvidenceTags(v.content));
    return attrib && route.kind !== 'thread' && route.kind !== 'mermaid' ? withAttribution(base, src) : base;
  };
  const markdown = (): string => {
    const base = evidenceTagsToWords(v.content);
    return attrib && route.kind !== 'mermaid' && route.kind !== 'thread' && doc ? `${base}\n\n*Source: ${doc.url ? `[${doc.title}](${doc.url})` : doc.title}*` : base;
  };

  const attributionToggle = (
    <label className="ml-auto flex items-center gap-1 text-[11px] text-slate-500" title="Add “Source: title — link” when copying">
      <input type="checkbox" checked={attrib} onChange={(e) => setAttrib(e.target.checked)} className="accent-indigo-600" />
      Source link
    </label>
  );

  const limit = def?.limit;
  const counter = limit && route.kind === 'social' ? counterState(limit.platform as Platform, plainText()) : null;

  return (
    <article className="rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-700 dark:bg-slate-900" data-testid={`output-${output.sectionId}`}>
      <header className="flex items-center gap-2 border-b border-slate-100 px-3 py-2 dark:border-slate-800">
        <h3 className="min-w-0 flex-1 truncate text-[13px] font-semibold">{output.title}</h3>
        {v.provider && <Badge tone="sky" title={`Generated with ${versionAuthor(v)}${v.model ? ` (${v.model})` : ''} · job ${v.jobId ?? '—'}`}>{versionAuthor(v)}</Badge>}
        {output.versions.length > 1 && (
          <button type="button" onClick={() => setHistory(true)} className="text-[11px] text-slate-500 underline" data-testid="history-open">
            v{output.current + 1}/{output.versions.length}
          </button>
        )}
      </header>

      <div className="px-3 py-2.5">
        {editing ? (
          <div className="flex flex-col gap-2">
            <textarea aria-label={`Edit ${output.title}`} data-testid="output-editor" className={`${inputClass} h-56 font-mono text-[12px]`} value={draft} onChange={(e) => setDraft(e.target.value)} />
            <div className="flex justify-end gap-2">
              <Button size="sm" onClick={() => { setDraft(v.content); setEditing(false); }}>Cancel</Button>
              <Button
                size="sm"
                variant="primary"
                data-testid="output-save"
                onClick={async () => {
                  await editOutput(output.id, draft);
                  setEditing(false);
                }}
              >
                Save version
              </Button>
            </div>
          </div>
        ) : route.kind === 'thread' ? (
          <ThreadView output={output} attribution={attrib} />
        ) : route.kind === 'mermaid' ? (
          <MermaidView output={output} />
        ) : social ? (
          <p className="text-[13px] leading-relaxed whitespace-pre-wrap" data-testid="social-text">{markdownToPlain(v.content)}</p>
        ) : (
          <div className="if-prose" dangerouslySetInnerHTML={{ __html: renderMarkdown(v.content) }} />
        )}
      </div>

      <footer className="border-t border-slate-100 px-2 py-1.5 dark:border-slate-800">
        <div className="flex flex-wrap items-center gap-1">
          {counter && (
            <span className={cx('mr-1 text-[11px] tabular-nums', counter.over ? 'font-semibold text-rose-600' : counter.near ? 'text-amber-600' : 'text-slate-500')} data-testid="char-counter" title={`${limit!.platform} limit`}>
              {counter.length.toLocaleString()}/{counter.max.toLocaleString()}
            </span>
          )}
          {route.kind !== 'thread' && (
            <Button size="sm" variant="subtle" data-testid="copy-output" onClick={async () => flash(await copyText(plainText()))} title={social ? 'Copy as plain text, ready to paste' : 'Copy as plain text'}>
              <Icon name={copied ? 'check' : 'copy'} className="h-3.5 w-3.5" /> {copied ? 'Copied' : 'Copy'}
            </Button>
          )}
          {!editing && (
            <Button size="sm" variant="ghost" onClick={() => { setDraft(v.content); setEditing(true); }} data-testid="edit-output">
              <Icon name="edit" className="h-3.5 w-3.5" /> Edit
            </Button>
          )}
          <Button size="sm" variant="ghost" onClick={() => setRefining(true)} data-testid="refine-output" title="Ask the AI to improve this">
            <Icon name="sparkle" className="h-3.5 w-3.5" /> Refine
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setMore(!more)} aria-expanded={more} data-testid="output-more">
            More
          </Button>
          {social && attributionToggle}
        </div>
        {more && (
          <div className="mt-1 flex flex-wrap items-center gap-1 border-t border-slate-100 pt-1 dark:border-slate-800" data-testid="output-more-actions">
            <Button size="sm" variant="ghost" data-testid="copy-markdown" onClick={async () => flashMd(await copyText(markdown()))}>
              <Icon name={copiedMd ? 'check' : 'copy'} className="h-3.5 w-3.5" /> {copiedMd ? 'Copied' : 'Copy Markdown'}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setHistory(true)} data-testid="history-button">
              <Icon name="history" className="h-3.5 w-3.5" /> History
            </Button>
            <ConfirmButton
              size="sm"
              variant="ghost"
              aria-label="Delete output"
              confirmLabel="Delete?"
              onConfirm={async () => {
                await deleteOutput(output.id);
                toast('info', 'Output deleted.');
              }}
            >
              <Icon name="trash" className="h-3.5 w-3.5" /> Delete
            </ConfirmButton>
            {!social && route.kind !== 'mermaid' && attributionToggle}
          </div>
        )}
      </footer>
      {v.source !== 'import' && (
        <p className="px-3 pb-2 text-[10.5px] text-slate-400">
          {v.source === 'edit' ? 'Edited by you' : v.source === 'refine' ? 'Refined' : 'Restored'} {timeAgo(v.at)}
        </p>
      )}
      {refining && <RefineDialog output={output} onClose={() => setRefining(false)} />}
      {history && <HistoryDialog output={output} onClose={() => setHistory(false)} />}
    </article>
  );
}

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useApp } from '../store';
import { SOURCE_KIND_LABEL, isApiProvider, type DiagramType, type LinkedInFormat, type ProcessingMode, type ProviderId, type TabId, type TaskId, type TaskOptions, type XFormat } from '../../core/types';
import { isPaperKind, defaultDiagram, TASKS } from '../../core/prompts/tasks';
import { DIAGRAM_LABEL } from '../../core/prompts/sections';
import { prepareJob } from '../../core/jobs';
import { checkBudget } from '../../core/segmentation/segment';
import { providerName } from '../../core/providers/providers';
import { API_MODELS, modelChoices } from '../../core/llm/models';
import { ApiRunPanel } from './ApiRunPanel';
import { Badge, Button, Field, Icon, Meter, Modal, Segmented, Select, inputClass, cx } from './ui';
import { ControlsPanel } from './ControlsPanel';
import { SourcePicker, ExtractStatus } from './SourcePicker';
import { HandoffSheet } from './HandoffSheet';
import { JobsPanel } from './JobsPanel';
import { PartsPanel } from './PartsPanel';
import { SourceTab } from './SourceTab';
import { OutputsTab } from './OutputsTab';

function DocBar() {
  const { doc, closeDoc, setTab } = useApp();
  const [changing, setChanging] = useState(false);
  // A new document replaces this one: close the “New source” drawer that picked it.
  const docId = doc?.id;
  useEffect(() => setChanging(false), [docId]);
  if (!doc) return null;
  const lowConfidence = doc.extraction.confidence < 0.7;
  const notes = doc.extraction.warnings.length;
  return (
    <div className="flex flex-col gap-2 border-b border-slate-200 px-3 py-2.5 dark:border-slate-800">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <h1 className="line-clamp-2 text-[13px] leading-snug font-semibold" title={doc.title} data-testid="doc-title">
            {doc.title}
          </h1>
          <div className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[11.5px] text-slate-500">
            <Badge tone="indigo" title="Source type">{SOURCE_KIND_LABEL[doc.kind]}</Badge>
            <span>{doc.wordCount.toLocaleString()} words</span>
            {doc.pdf && <span>· {doc.pdf.pageCount} pages</span>}
            {(notes > 0 || lowConfidence) && (
              <button
                type="button"
                className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-800 hover:bg-amber-100 dark:bg-amber-950 dark:text-amber-200 dark:hover:bg-amber-900"
                title={[lowConfidence ? `Extraction confidence ${Math.round(doc.extraction.confidence * 100)}% — check the text` : '', ...doc.extraction.warnings].filter(Boolean).join('\n')}
                onClick={() => {
                  // Show the source text with its warnings, and scroll there: the tabs are further down.
                  setTab('source');
                  requestAnimationFrame(() => document.getElementById('results')?.scrollIntoView({ block: 'start' }));
                }}
                data-testid="doc-notes"
              >
                <Icon name="alert" className="h-3 w-3" />
                {notes + (lowConfidence ? 1 : 0)} to check
              </button>
            )}
          </div>
        </div>
        <Button size="sm" variant="ghost" onClick={() => setChanging(!changing)} aria-expanded={changing} data-testid="change-source">
          New source
        </Button>
      </div>
      {changing && (
        <div className="flex flex-col gap-2 rounded-xl bg-slate-50 p-2 dark:bg-slate-900">
          <SourcePicker variant="compact" />
          <button type="button" className="self-start text-[11px] text-slate-500 underline" onClick={() => { closeDoc(); setChanging(false); }}>
            Close this document
          </button>
        </div>
      )}
      <ExtractStatus />
    </div>
  );
}

function DuplicateBanner() {
  const { duplicate, openDoc, dismissDuplicate } = useApp();
  if (!duplicate) return null;
  return (
    <div className="mx-3 mt-2 flex items-start gap-2 rounded-xl border border-sky-200 bg-sky-50 p-2.5 text-[12px] text-sky-900 dark:border-sky-900 dark:bg-sky-950 dark:text-sky-100" data-testid="duplicate-banner">
      <Icon name="info" className="mt-0.5 h-4 w-4 flex-none" />
      <div className="flex-1">
        This page changed since you captured it {new Date(duplicate.existing.createdAt).toLocaleDateString()}
        {duplicate.outputs ? ` (that copy has ${duplicate.outputs} output${duplicate.outputs === 1 ? '' : 's'})` : ''}.
        <div className="mt-1.5 flex gap-2">
          <Button size="sm" onClick={() => void openDoc(duplicate.existing.id)}>Open earlier copy</Button>
          <Button size="sm" variant="ghost" onClick={dismissDuplicate}>Keep new</Button>
        </div>
      </div>
    </div>
  );
}

const dot = (c: string) => <span className={`h-2 w-2 rounded-full ${c}`} aria-hidden="true" />;

/**
 * Where the request goes: a chat you paste into (S1 hand-off), or an API model that streams its
 * answer into the panel as validated JSON (S2). One choice, shown as two rows.
 */
function ProviderPicker() {
  const { provider, setProvider, apiKeys, settings, setApiModel, retryTest, setRetryTest } = useApp();
  const api = isApiProvider(provider);
  const model = api ? settings.api.models[provider] : '';
  return (
    <div className="flex flex-col gap-1.5" data-testid="provider-picker">
      <div className="flex items-center gap-2">
        <span className="w-14 flex-none text-[11px] text-slate-500">Chat</span>
        <div className="min-w-0 flex-1">
          <Segmented<ProviderId>
            ariaLabel="AI provider"
            size="sm"
            value={provider}
            onChange={setProvider}
            options={[
              { value: 'chatgpt', label: <>{dot('bg-emerald-500')}ChatGPT</>, title: 'Copy the prompt and paste it into your ChatGPT account at chatgpt.com' },
              { value: 'claude', label: <>{dot('bg-orange-500')}Claude</>, title: 'Copy the prompt and paste it into your Claude account at claude.ai' },
            ]}
          />
        </div>
      </div>
      <div className="flex items-center gap-2">
        <span className="w-14 flex-none text-[11px] text-slate-500">API</span>
        <div className="min-w-0 flex-1">
          <Segmented<ProviderId>
            ariaLabel="API model"
            size="sm"
            value={provider}
            onChange={setProvider}
            options={[
              { value: 'gemini-flash', label: <>{dot('bg-sky-500')}Gemini Flash</>, title: `${settings.api.models['gemini-flash']}: streams the answer here as validated JSON` },
              { value: 'claude-haiku', label: <>{dot('bg-orange-400')}Claude Haiku</>, title: `${settings.api.models['claude-haiku']}: streams the answer here as validated JSON` },
            ]}
          />
        </div>
      </div>
      {api && (
        <>
          <div className="flex items-center gap-2">
            <label htmlFor="api-model-select" className="w-14 flex-none text-[11px] text-slate-500">
              Model
            </label>
            <select
              id="api-model-select"
              data-testid="api-model-select"
              value={model}
              onChange={(e) => void setApiModel(provider, e.target.value)}
              className={cx(inputClass, 'min-w-0 flex-1 py-1 text-[12px]')}
            >
              {modelChoices(provider, model).map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name === m.id ? m.id : `${m.name} (${m.id})`}
                </option>
              ))}
            </select>
          </div>
          <label className="ml-16 flex items-start gap-1.5 text-[11px] leading-snug text-slate-600 dark:text-slate-400">
            <input type="checkbox" className="mt-0.5 accent-indigo-600" checked={retryTest} onChange={(e) => setRetryTest(e.target.checked)} data-testid="retry-test" />
            <span>
              <strong className="font-semibold">Test the retry</strong> on the next request: one section is removed from the model’s first reply, so validation fails and the retry runs.
            </span>
          </label>
        </>
      )}
      {api && !apiKeys[provider] && (
        <p className="text-[11px] text-amber-800 dark:text-amber-300" data-testid="api-key-missing">
          No {API_MODELS[provider].name} API key yet.{' '}
          <button type="button" className="underline" onClick={() => useApp.getState().setView('settings')}>
            Add it in Settings
          </button>
          .
        </p>
      )}
    </div>
  );
}

/**
 * How the document is sent. Hidden when it simply fits in one message — the common case — and
 * shown for long documents (Parts) and PDFs (Attach), where the choice matters.
 */
function ModePicker() {
  const { doc, provider, mode, setMode, settings, controls } = useApp();
  const est = useMemo(() => {
    // API models take the whole document in one request; nothing to choose.
    if (!doc || isApiProvider(provider)) return null;
    const job = prepareJob({ doc, task: isPaperKind(doc.kind) ? 'research-pack' : 'full-pack', provider, mode: 'paste', settings, controls });
    return checkBudget(job.prompt, settings.budgets[provider]);
  }, [doc, provider, settings, controls]);
  if (!doc || !est) return null;
  const isPdf = !!doc.pdf;
  if (est.fits && !isPdf && mode === 'paste') return null;
  const options: { value: ProcessingMode; label: string; title: string }[] = [
    { value: 'paste', label: 'One message', title: 'Include the whole text in one prompt' },
    { value: 'parts', label: 'In parts', title: 'Split into parts, summarise each, then combine' },
  ];
  if (isPdf) options.push({ value: 'attach', label: 'Attach PDF', title: 'You attach the PDF file in ChatGPT/Claude' });
  const name = providerName(provider);
  return (
    <div className="flex flex-col gap-1.5 rounded-xl bg-slate-50 p-2.5 dark:bg-slate-900" data-testid="mode-picker">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-slate-600 dark:text-slate-400">How to send it</span>
        <Badge tone={est.fits ? 'green' : 'amber'}>{est.fits ? 'Fits in one message' : 'Too long for one message'}</Badge>
      </div>
      <Segmented ariaLabel="Processing mode" size="sm" value={mode} onChange={setMode} options={options} />
      {mode === 'paste' && (
        <Meter
          ratio={est.ratio}
          label={`${est.promptChars.toLocaleString()} of ~${est.budgetChars.toLocaleString()} characters (your ${name} estimate)${est.fits ? '' : ' — choose “In parts”, or raise the limit in Settings → Advanced. InsightFlow never cuts your text.'}`}
        />
      )}
      {mode === 'parts' && <p className="text-[11px] text-slate-500">The document is split at headings and pages into parts that each fit one {name} message. Every part is sent, then one more prompt combines them. Nothing is dropped.</p>}
      {mode === 'attach' && <p className="text-[11px] text-slate-500">You attach the PDF in {name} yourself. Best for scanned PDFs, figures and very long files. Attachment limits depend on your plan.</p>}
    </div>
  );
}

function TaskOptionsDialog({ task, onClose, onRun }: { task: TaskId; onClose: () => void; onRun: (o: TaskOptions) => void }) {
  const doc = useApp((s) => s.doc);
  const provider = useApp((s) => s.provider);
  const [linkedinFormat, setLi] = useState<LinkedInFormat>('post');
  const [xFormat, setX] = useState<XFormat>('thread');
  const [diagram, setDiagram] = useState<DiagramType>(doc ? defaultDiagram(doc.kind) : 'concept_map');
  const [replyTo, setReplyTo] = useState('');
  const [extra, setExtra] = useState('');
  const needsReply = (task === 'linkedin' && linkedinFormat === 'comment') || (task === 'x' && xFormat === 'reply') || task === 'discuss';
  return (
    <Modal
      title={`${TASKS[task].label} options`}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" data-testid="task-options-run" onClick={() => onRun({ linkedinFormat, xFormat, diagram, replyTo: needsReply ? replyTo : undefined, extra })}>
            {isApiProvider(provider) ? `Run with ${API_MODELS[provider].name}` : 'Copy prompt & open'}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        {task === 'linkedin' && (
          <Segmented ariaLabel="LinkedIn format" value={linkedinFormat} onChange={setLi} options={[{ value: 'post', label: 'Post' }, { value: 'article', label: 'Article' }, { value: 'comment', label: 'Comment' }]} />
        )}
        {task === 'x' && <Segmented ariaLabel="X format" value={xFormat} onChange={setX} options={[{ value: 'post', label: 'Post' }, { value: 'thread', label: 'Thread' }, { value: 'reply', label: 'Reply' }]} />}
        {task === 'visual' && (
          <Field label="Diagram type">
            {(id) => <Select id={id} value={diagram} onChange={setDiagram} options={Object.entries(DIAGRAM_LABEL).map(([value, label]) => ({ value: value as DiagramType, label }))} />}
          </Field>
        )}
        {needsReply && (
          <Field label="What are you replying to? (optional)" hint="Paste the post or comment you are responding to. Leave empty to respond to the source itself.">
            {(id) => <textarea id={id} className={`${inputClass} h-24`} value={replyTo} onChange={(e) => setReplyTo(e.target.value)} />}
          </Field>
        )}
        <Field label="Extra instructions (optional)">{(id) => <input id={id} className={inputClass} value={extra} onChange={(e) => setExtra(e.target.value)} placeholder="e.g. focus on the security implications" />}</Field>
        <p className="text-[11px] text-slate-500">Tone, audience and style come from “Tone & style”.</p>
      </div>
    </Modal>
  );
}

interface Goal {
  task: TaskId;
  label: string;
  hint: string;
  icon: string;
  /** Has a format / diagram-type choice behind a small options button. */
  options?: boolean;
}

function goalsFor(paper: boolean): Goal[] {
  return [
    { task: 'quick', label: 'Quick summary', hint: 'The gist in 30 seconds', icon: 'page' },
    paper
      ? { task: 'research-pack', label: 'Paper review', hint: 'Method, results, limits', icon: 'search' }
      : { task: 'analyse', label: 'Critical analysis', hint: 'Strengths, gaps, counterpoints', icon: 'search' },
    { task: 'explain', label: 'Explain simply', hint: 'Plain words and examples', icon: 'info' },
    { task: 'visual', label: 'Diagram', hint: 'The ideas, mapped', icon: 'image', options: true },
    { task: 'linkedin', label: 'LinkedIn post', hint: 'Ready to post', icon: 'link', options: true },
    { task: 'x', label: 'X thread', hint: 'Every post fits 280', icon: 'x', options: true },
  ];
}

/** Less common tasks, offered as small links under the main choices. */
function moreFor(paper: boolean): TaskId[] {
  return paper ? ['summarise', 'analyse', 'beyond', 'discuss'] : ['summarise', 'beyond', 'discuss'];
}

function ActionPanel() {
  const { doc, startTask, provider, outputs } = useApp();
  const [optionsFor, setOptionsFor] = useState<TaskId | null>(null);
  const [busy, setBusy] = useState(false);
  if (!doc) return null;
  const paper = isPaperKind(doc.kind);
  const name = providerName(provider);
  const api = isApiProvider(provider);
  // Once there are results, the choices shrink so the results stay on the first screen.
  const compact = outputs.length > 0;
  const run = async (task: TaskId, o?: TaskOptions) => {
    if (busy) return;
    setBusy(true);
    try {
      await startTask(task, o);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex flex-col gap-2.5" data-testid="actions">
      <div>
        <h2 className="text-[13px] font-semibold">{compact ? 'Do more with it' : 'What do you want?'}</h2>
        {!compact && (
          <p className="mt-0.5 text-[11.5px] text-slate-500">
            {api
              ? `One click sends the page to ${name}. The answer streams in below as JSON, is checked against a schema, and is retried once if it fails.`
              : `One click copies a ready-made prompt and opens ${name}. You paste it, send it, and bring the answer back here.`}
          </p>
        )}
      </div>
      <ul className="grid grid-cols-2 gap-2">
        {goalsFor(paper).map((g) => (
          <li key={g.task} className="relative">
            <button
              type="button"
              data-testid={`task-${g.task}`}
              title={TASKS[g.task].description}
              disabled={busy}
              onClick={() => void run(g.task)}
              className={cx(
                'flex h-full w-full items-start gap-2 rounded-xl border border-slate-200 bg-white text-left transition-colors hover:border-indigo-300 hover:bg-indigo-50 focus-visible:outline-2 focus-visible:outline-indigo-500 disabled:cursor-wait disabled:opacity-60 dark:border-slate-700 dark:bg-slate-900 dark:hover:border-indigo-700 dark:hover:bg-indigo-950',
                compact ? 'p-2' : 'p-2.5',
                g.options && 'pr-7',
              )}
            >
              <Icon name={g.icon} className="mt-0.5 h-4 w-4 flex-none text-indigo-600 dark:text-indigo-400" />
              <span className="flex min-w-0 flex-col">
                <span className="text-[12.5px] leading-tight font-semibold text-slate-800 dark:text-slate-100">{g.label}</span>
                {!compact && <span className="mt-0.5 text-[11px] leading-snug text-slate-500">{g.hint}</span>}
              </span>
            </button>
            {g.options && (
              <button
                type="button"
                aria-label={`${g.label} options`}
                title="Format and options"
                data-testid={`task-options-${g.task}`}
                onClick={() => setOptionsFor(g.task)}
                className="absolute top-1.5 right-1.5 rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
              >
                <Icon name="settings" className="h-3.5 w-3.5" />
              </button>
            )}
          </li>
        ))}
      </ul>
      <button
        type="button"
        data-testid="task-full-pack"
        title={TASKS['full-pack'].description}
        disabled={busy}
        onClick={() => void run('full-pack')}
        className={cx(
          'flex w-full items-center gap-2 rounded-xl border border-indigo-200 bg-indigo-50 text-left transition-colors hover:border-indigo-400 hover:bg-indigo-100 focus-visible:outline-2 focus-visible:outline-indigo-500 disabled:cursor-wait disabled:opacity-60 dark:border-indigo-900 dark:bg-indigo-950 dark:hover:border-indigo-700 dark:hover:bg-indigo-900',
          compact ? 'p-2' : 'p-2.5',
        )}
      >
        <Icon name="sparkle" className="h-4 w-4 flex-none text-indigo-600 dark:text-indigo-300" />
        <span className="flex min-w-0 flex-col">
          <span className="text-[12.5px] font-semibold text-indigo-900 dark:text-indigo-100">Everything at once</span>
          {!compact && <span className="text-[11px] text-indigo-800/80 dark:text-indigo-200/80">Summary, analysis, LinkedIn, X and a diagram in one longer answer</span>}
        </span>
      </button>
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11.5px] text-slate-500">
        <span>More:</span>
        {moreFor(paper).map((t) => (
          <button
            key={t}
            type="button"
            data-testid={`task-${t}`}
            title={TASKS[t].description}
            disabled={busy}
            onClick={() => (t === 'discuss' ? setOptionsFor(t) : void run(t))}
            className="text-indigo-700 underline-offset-2 hover:underline disabled:opacity-60 dark:text-indigo-300"
          >
            {TASKS[t].label}
          </button>
        ))}
      </p>
      <div className="flex flex-col gap-1 text-[11.5px] text-slate-500">
        <span>Send to</span>
        <ProviderPicker />
      </div>
      {optionsFor && (
        <TaskOptionsDialog
          task={optionsFor}
          onClose={() => setOptionsFor(null)}
          onRun={(o) => {
            setOptionsFor(null);
            void run(optionsFor, o);
          }}
        />
      )}
    </div>
  );
}

/** Output tabs first; empty ones are hidden. The source text is always the last tab. */
const TABS: { id: TabId; label: string }[] = [
  { id: 'summary', label: 'Summary' },
  { id: 'analysis', label: 'Analysis' },
  { id: 'linkedin', label: 'LinkedIn' },
  { id: 'x', label: 'X' },
  { id: 'visuals', label: 'Visuals' },
  { id: 'source', label: 'Source text' },
];

function Tabs() {
  const { tab, setTab, outputs } = useApp();
  const counts = useMemo(() => {
    const m: Partial<Record<TabId, number>> = {};
    for (const o of outputs) m[o.tab] = (m[o.tab] ?? 0) + 1;
    return m;
  }, [outputs]);
  const visible = TABS.filter((t) => t.id === 'source' || counts[t.id]);
  // If the selected tab lost its last output (deleted), fall back to the first visible one.
  useEffect(() => {
    if (!visible.some((t) => t.id === tab)) setTab(visible[0]!.id);
  }, [visible, tab, setTab]);
  // In narrow panels the tab strip scrolls sideways; keep the selected tab in view (e.g. after an import).
  useEffect(() => {
    document.getElementById(`tab-${tab}`)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [tab]);
  return (
    <div role="tablist" aria-label="Results" className="sticky top-[49px] z-20 flex overflow-x-auto border-b border-slate-200 bg-white px-1 dark:border-slate-800 dark:bg-slate-950">
      {visible.map((t) => (
        <button
          key={t.id}
          role="tab"
          id={`tab-${t.id}`}
          aria-selected={tab === t.id}
          aria-controls={`panel-${t.id}`}
          data-testid={`tab-${t.id}`}
          onClick={() => setTab(t.id)}
          className={cx(
            'flex flex-none items-center gap-1 border-b-2 px-2.5 py-2 text-[12.5px] font-medium transition-colors',
            tab === t.id ? 'border-indigo-600 text-indigo-700 dark:border-indigo-400 dark:text-indigo-300' : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200',
            t.id === 'source' && visible.length > 1 && 'ml-auto',
          )}
        >
          {t.label}
          {counts[t.id] ? <span className="rounded-full bg-slate-100 px-1.5 text-[10px] text-slate-600 dark:bg-slate-800 dark:text-slate-300">{counts[t.id]}</span> : null}
        </button>
      ))}
    </div>
  );
}

export function Workbench() {
  const { tab, handoffJobId, parts, lastImport } = useApp();
  const resultsRef = useRef<HTMLDivElement>(null);
  // After an import, bring the results into view: that is what the user came for.
  useEffect(() => {
    if (lastImport?.count) resultsRef.current?.scrollIntoView({ block: 'start' });
  }, [lastImport]);
  return (
    <div className="flex flex-col">
      <DocBar />
      <DuplicateBanner />
      <section className="flex flex-col gap-3 px-3 py-3" aria-label="Generate">
        {parts ? <PartsPanel /> : <ActionPanel />}
        <ApiRunPanel />
        <ModePicker />
        <ControlsPanel />
        <JobsPanel show="waiting" />
      </section>
      <div ref={resultsRef} id="results" className="scroll-mt-[49px]" />
      <Tabs />
      <div role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`} className="px-3 py-3">
        {tab === 'source' ? <SourceTab /> : <OutputsTab tab={tab} />}
      </div>
      <div className="px-3 pb-3">
        <JobsPanel show="past" />
      </div>
      {handoffJobId && <HandoffSheet jobId={handoffJobId} />}
    </div>
  );
}

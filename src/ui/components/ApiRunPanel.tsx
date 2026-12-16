import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useApp, type LiveRun } from '../store';
import type { ApiAttempt } from '../../core/types';
import { API_MODELS, formatUsd, modelName } from '../../core/llm/models';
import { parsePartialJson } from '../../core/llm/partialJson';
import { sectionContent, shapeOf } from '../../core/llm/schema';
import { getSection } from '../../core/prompts/sections';
import { renderMarkdown } from '../../core/render/markdown';
import { MAX_ATTEMPTS, retryMessage } from '../../core/llm/runner';
import { Badge, Button, Icon, Segmented, cx } from './ui';

const secs = (ms: number | null | undefined) => (ms === null || ms === undefined ? '—' : `${(ms / 1000).toFixed(1)} s`);

/** Seconds since the run started, updated while it runs. */
function useElapsed(live: LiveRun): number {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (live.status !== 'running') return;
    const t = setInterval(() => setNow(Date.now()), 100);
    return () => clearInterval(t);
  }, [live.status]);
  return ((live.status === 'running' ? now : live.startedAt + (live.record?.totalMs ?? 0)) - live.startedAt) / 1000;
}

/* ---------------------------------------------------------------------------------------------
 * The pipeline every reply goes through, one row per attempt:
 *   Stream → Valid JSON (JSON.parse) → Schema (and InsightFlow's own checks) → Import
 * A failed check ends the row; the retry gets its own row.
 * ------------------------------------------------------------------------------------------- */

type StepState = 'todo' | 'active' | 'ok' | 'fail' | 'skip';

function attemptSteps(live: LiveRun, n: number): { state: StepState; detail?: string }[] {
  const a = live.attempts.find((x) => x.n === n);
  const running = live.status === 'running';
  if (!a) {
    const active = running && live.attempt === n;
    return [{ state: active ? 'active' : 'skip' }, { state: active ? 'todo' : 'skip' }, { state: active ? 'todo' : 'skip' }, { state: active ? 'todo' : 'skip' }];
  }
  if (a.error) return [{ state: 'fail', detail: 'no reply' }, { state: 'skip' }, { state: 'skip' }, { state: 'skip' }];
  const retried = live.attempts.some((x) => x.n > n) || (running && live.attempt > n);
  const problems = `${a.issues.length} problem${a.issues.length === 1 ? '' : 's'}`;
  return [
    { state: 'ok' },
    { state: a.jsonValid ? 'ok' : 'fail' },
    { state: !a.jsonValid ? 'skip' : a.valid ? 'ok' : 'fail', detail: a.jsonValid && !a.valid ? problems : undefined },
    { state: retried ? 'skip' : running ? 'active' : a.valid || live.imported ? 'ok' : 'fail' },
  ];
}

const STEP_LABELS = ['Stream', 'Valid JSON', 'Schema', 'Import'];

function StepChip({ label, state, detail }: { label: string; state: StepState; detail?: string }) {
  return (
    <span
      data-state={state}
      className={cx(
        'inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10.5px] leading-tight font-semibold whitespace-nowrap',
        state === 'ok' && 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950 dark:text-emerald-300',
        state === 'fail' && 'border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-900 dark:bg-rose-950 dark:text-rose-300',
        state === 'active' && 'border-indigo-300 bg-indigo-50 text-indigo-800 dark:border-indigo-700 dark:bg-indigo-950 dark:text-indigo-200',
        state === 'todo' && 'border-slate-200 bg-white text-slate-400 dark:border-slate-700 dark:bg-slate-900',
        state === 'skip' && 'border-dashed border-slate-200 text-slate-300 dark:border-slate-700 dark:text-slate-600',
      )}
    >
      {state === 'ok' && <span aria-hidden="true">✓</span>}
      {state === 'fail' && <span aria-hidden="true">✗</span>}
      {state === 'active' && <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-current" aria-hidden="true" />}
      {label}
      {detail && <span className="font-normal">· {detail}</span>}
    </span>
  );
}

function Pipeline({ live }: { live: LiveRun }) {
  const rows = Math.max(live.attempt, live.attempts.length, 1);
  return (
    <div className="flex flex-col gap-1" data-testid="pipeline" aria-label="Validation pipeline">
      {Array.from({ length: rows }, (_, i) => i + 1).map((n) => (
        <div key={n} className="flex flex-wrap items-center gap-1" data-testid={`pipeline-${n}`}>
          <span className={cx('w-10 flex-none text-[10.5px] font-semibold', n === 1 ? 'text-slate-500' : 'text-amber-700 dark:text-amber-300')}>{n === 1 ? 'Reply' : '↻ Retry'}</span>
          {attemptSteps(live, n).map((s, k) => (
            <React.Fragment key={k}>
              {k > 0 && <span className="text-[10px] text-slate-300" aria-hidden="true">→</span>}
              <StepChip label={STEP_LABELS[k]!} state={s.state} detail={s.detail} />
            </React.Fragment>
          ))}
        </div>
      ))}
    </div>
  );
}

/** The sections parsed so far from the streamed JSON, rendered as they will appear in the result tabs. */
function LiveSections({ live }: { live: LiveRun }) {
  const partial = useMemo(() => parsePartialJson(live.text) as { sections?: Record<string, unknown> } | undefined, [live.text]);
  const sections = partial && typeof partial === 'object' ? partial.sections : undefined;
  const shown = live.keys.filter((k) => sections && k.key in sections);
  if (!shown.length) {
    return <p className="text-[12px] text-slate-500">{live.status === 'running' ? (live.text ? 'Receiving…' : 'Waiting for the first words…') : 'No sections in this reply.'}</p>;
  }
  return (
    <div className="flex flex-col gap-2.5">
      {shown.map(({ id, key }, i) => {
        const shape = shapeOf(id);
        const content = sectionContent(id, sections![key]);
        const writing = live.status === 'running' && i === shown.length - 1;
        const issue = live.attempts.find((a) => a.n === live.attempt)?.issues.find((x) => x.path.startsWith(`$.sections.${key}`));
        return (
          <section key={id} data-testid={`live-section-${id}`} aria-busy={writing}>
            <h4 className="flex items-center gap-1.5 text-[11.5px] font-semibold tracking-wide text-slate-500 uppercase">
              {getSection(id)?.title ?? id}
              {writing && <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-indigo-500" aria-hidden="true" />}
              {issue && <Badge tone="rose" title={issue.message}>needs fixing</Badge>}
            </h4>
            {shape.type === 'mermaid' ? (
              <pre className="mt-1 overflow-x-auto rounded-lg bg-slate-50 p-2 font-mono text-[11px] dark:bg-slate-900">{content.replace(/^```mermaid\n|\n```$/g, '')}</pre>
            ) : shape.type === 'text' || shape.type === 'thread' ? (
              <p className="mt-1 text-[12.5px] whitespace-pre-wrap">{content}</p>
            ) : (
              <div className="if-prose mt-1 text-[12.5px]" dangerouslySetInnerHTML={{ __html: renderMarkdown(content) }} />
            )}
          </section>
        );
      })}
    </div>
  );
}

function RawJson({ text, running }: { text: string; running: boolean }) {
  const ref = useRef<HTMLPreElement>(null);
  useEffect(() => {
    if (running && ref.current) ref.current.scrollTop = ref.current.scrollHeight;
  }, [text, running]);
  return (
    <pre ref={ref} className="max-h-60 overflow-auto rounded-lg bg-slate-900 p-2 font-mono text-[11px] leading-snug whitespace-pre-wrap text-slate-100" data-testid="live-raw">
      {text || (running ? '' : ' ')}
      {running && <span className="animate-pulse text-indigo-300">▌</span>}
    </pre>
  );
}

/**
 * One attempt's validation result. When a retry followed, `retry` is the exact message that was
 * sent back to the model with it.
 */
function AttemptRow({ a, retry }: { a: ApiAttempt; retry?: string }) {
  return (
    <li className="rounded-lg border border-slate-200 p-2 dark:border-slate-700" data-testid={`attempt-${a.n}`}>
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-[12px] font-semibold">{a.n === 1 ? 'Reply' : 'Retry'}</span>
        {a.error ? (
          <Badge tone="rose">request failed</Badge>
        ) : (
          <>
            <Badge tone={a.jsonValid ? 'green' : 'rose'}>{a.jsonValid ? 'valid JSON' : 'invalid JSON'}</Badge>
            {a.jsonValid && <Badge tone={a.valid ? 'green' : 'rose'}>{a.valid ? 'matches schema' : `${a.issues.length} problem${a.issues.length === 1 ? '' : 's'}`}</Badge>}
          </>
        )}
        {a.altered && <Badge tone="amber">test: reply changed</Badge>}
        <span className="text-[11px] text-slate-500">
          first token {secs(a.ttftMs)} · total {secs(a.totalMs)} · {a.usage.inputTokens.toLocaleString()} in / {a.usage.outputTokens.toLocaleString()} out{a.usage.thinkingTokens ? ` (${a.usage.thinkingTokens.toLocaleString()} thinking)` : ''} · {formatUsd(a.costUsd)}
        </span>
      </div>
      {a.altered && (
        <p className="mt-1 text-[11px] text-amber-800 dark:text-amber-300" data-testid={`attempt-${a.n}-altered`}>
          {a.altered}
        </p>
      )}
      {a.issues.length > 0 && (
        <ul className="mt-1 list-disc pl-4 font-mono text-[10.5px] text-rose-800 dark:text-rose-300" data-testid={`attempt-${a.n}-issues`}>
          {a.issues.map((i, k) => (
            <li key={k}>
              {i.path}: {i.message}
            </li>
          ))}
        </ul>
      )}
      {retry && (
        <div className="mt-1.5" data-testid={`attempt-${a.n}-retry`}>
          <p className="text-[11px] font-semibold text-amber-800 dark:text-amber-300">↻ Sent back to the model with the retry:</p>
          <pre className="mt-0.5 rounded-md bg-amber-50 p-1.5 font-mono text-[10.5px] leading-snug whitespace-pre-wrap text-amber-950 dark:bg-amber-950 dark:text-amber-100">{retry}</pre>
        </div>
      )}
    </li>
  );
}

/** The retry message sent after attempt `n`, when a later attempt exists (or is running). */
function retryAfter(attempts: ApiAttempt[], n: number, runningAttempt?: number): string | undefined {
  const a = attempts.find((x) => x.n === n);
  if (!a || a.valid || a.error) return undefined;
  const retried = attempts.some((x) => x.n > n) || (runningAttempt !== undefined && runningAttempt > n);
  return retried ? retryMessage(a.issues, a.stopReason) : undefined;
}

/** Status line under the title: what is happening now, or how the run ended. */
function StatusLine({ live, elapsed }: { live: LiveRun; elapsed: number }) {
  const last = live.attempts[live.attempts.length - 1];
  if (live.status === 'running') {
    const retrying = live.attempt > 1;
    const chars = Array.from(live.text).length;
    const what = live.text ? `streaming… ${chars.toLocaleString('en-US')} characters` : 'waiting for the first token…';
    return (
      <p className={cx('flex items-center gap-1.5 text-[12px]', retrying ? 'text-amber-800 dark:text-amber-300' : 'text-slate-600 dark:text-slate-400')} role="status" data-testid="live-status">
        <span className="h-2 w-2 animate-pulse rounded-full bg-current" aria-hidden="true" />
        {retrying ? `Retrying with the validation errors (attempt ${live.attempt} of ${MAX_ATTEMPTS}): ${what}` : what.charAt(0).toUpperCase() + what.slice(1)} · {elapsed.toFixed(1)} s
      </p>
    );
  }
  const r = live.record;
  if (live.status === 'cancelled') return <p className="text-[12px] text-slate-500" role="status" data-testid="live-status">Cancelled.</p>;
  if (live.status === 'done' && r) {
    return (
      <p className="flex flex-wrap items-center gap-1.5 text-[12px] font-semibold text-emerald-800 dark:text-emerald-300" role="status" data-testid="live-status">
        <Icon name="check" className="h-3.5 w-3.5" />
        Valid JSON, matches the schema{r.attempts.length > 1 ? ' after one retry' : ''}. Imported {live.imported} section{live.imported === 1 ? '' : 's'}.
      </p>
    );
  }
  return (
    <p className="text-[12px] text-rose-800 dark:text-rose-300" role="status" data-testid="live-status">
      {last?.error ?? `Still invalid after ${r?.attempts.length ?? 1} attempt${(r?.attempts.length ?? 1) === 1 ? '' : 's'}.${live.imported ? ` Kept ${live.imported} valid section${live.imported === 1 ? '' : 's'}.` : ' Nothing was imported.'}`}
    </p>
  );
}

/**
 * The API run panel: the reply streams in (as raw JSON, or as the sections parsed so far), every
 * attempt goes through the visible pipeline (stream → valid JSON → schema → import), and the
 * validation result, including the exact retry message, stays on screen.
 */
export function ApiRunPanel() {
  const live = useApp((s) => s.live);
  const docId = useApp((s) => s.doc?.id);
  if (!live || live.docId !== docId) return null;
  return <LivePanel key={live.jobId} live={live} />;
}

function LivePanel({ live }: { live: LiveRun }) {
  const { cancelApiRun, dismissLive } = useApp();
  const [view, setView] = useState<'json' | 'sections'>('json');
  const elapsed = useElapsed(live);
  const m = API_MODELS[live.provider];
  const running = live.status === 'running';
  const r = live.record;
  // While the reply streams, keep the newest section in view, unless the reader scrolled up to read.
  const box = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  useEffect(() => {
    if (running && view === 'sections' && stick.current && box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [live.text, running, view]);
  return (
    <div className="flex flex-col gap-2 rounded-xl border border-indigo-200 bg-white p-2.5 dark:border-indigo-900 dark:bg-slate-950" data-testid="api-run" aria-live="polite">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <p className="flex flex-wrap items-center gap-1.5 text-[13px] font-semibold">
            <span className={cx('h-2 w-2 rounded-full', m.vendor === 'google' ? 'bg-sky-500' : 'bg-orange-500')} aria-hidden="true" />
            {live.taskLabel}
            <span className="font-normal text-slate-500">· {modelName(live.provider, live.model)}</span>
          </p>
          <p className="truncate font-mono text-[10.5px] text-slate-500">
            {live.model} · {m.vendor === 'google' ? 'Gemini API' : 'Claude API'} · JSON schema · streaming
          </p>
        </div>
        {running ? (
          <Button size="sm" onClick={cancelApiRun} data-testid="live-cancel">
            Cancel
          </Button>
        ) : (
          <button type="button" aria-label="Close" className="rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800" onClick={dismissLive} data-testid="live-close">
            <Icon name="x" className="h-3.5 w-3.5" />
          </button>
        )}
      </div>
      <Pipeline live={live} />
      <StatusLine live={live} elapsed={elapsed} />
      {r && (
        <p className="text-[11px] text-slate-500" data-testid="live-metrics">
          First token {secs(r.attempts[0]?.ttftMs)} · total {secs(r.totalMs)} · {r.usage.inputTokens.toLocaleString()} in / {r.usage.outputTokens.toLocaleString()} out tokens · {formatUsd(r.costUsd)}
        </p>
      )}
      <Segmented
        ariaLabel="Reply view"
        size="sm"
        value={view}
        onChange={setView}
        options={[
          { value: 'json', label: 'Raw JSON' },
          { value: 'sections', label: 'Sections' },
        ]}
      />
      <div
        ref={box}
        onScroll={(e) => {
          const el = e.currentTarget;
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
        }}
        className={cx('rounded-lg', running && view === 'sections' && 'max-h-[26rem] overflow-y-auto')}
        data-testid="live-body"
      >
        {view === 'sections' ? <LiveSections live={live} /> : <RawJson text={live.text} running={running} />}
      </div>
      {live.attempts.length > 0 && (
        <div data-testid="validation">
          <h4 className="text-[11px] font-semibold tracking-wide text-slate-500 uppercase">Validation</h4>
          <ol className="mt-1 flex flex-col gap-1.5">
            {live.attempts.map((a) => (
              <AttemptRow key={a.n} a={a} retry={retryAfter(live.attempts, a.n, running ? live.attempt : undefined)} />
            ))}
          </ol>
        </div>
      )}
    </div>
  );
}

export { AttemptRow, retryAfter };

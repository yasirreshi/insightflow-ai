import React, { useState } from 'react';
import { useApp } from '../store';
import { isApiProvider, type HandoffProviderId, type Job } from '../../core/types';
import { PROVIDERS, providerName } from '../../core/providers/providers';
import { formatUsd, modelName } from '../../core/llm/models';
import { ImportBox } from './ImportBox';
import { AttemptRow, retryAfter } from './ApiRunPanel';
import { Badge, Button, Collapsible, Icon, Modal, inputClass, timeAgo } from './ui';

function RawDialog({ job, onClose }: { job: Job; onClose: () => void }) {
  const importReply = useApp((s) => s.importReply);
  const [raw, setRaw] = useState(job.raw.join('\n'));
  return (
    <Modal
      title={`Raw reply · ${job.id}`}
      onClose={onClose}
      wide
      footer={
        <>
          <Button onClick={onClose}>Close</Button>
          <Button
            variant="primary"
            data-testid="reparse"
            onClick={async () => {
              await importReply(raw, job.id, 'reparse');
              onClose();
            }}
          >
            Re-parse
          </Button>
        </>
      }
    >
      <p className="mb-2 text-[12px] text-slate-500">The reply is stored exactly as pasted. Fix a broken marker here and re-parse; imported cards get a new version.</p>
      <textarea className={`${inputClass} h-72 font-mono text-[11px]`} value={raw} onChange={(e) => setRaw(e.target.value)} aria-label="Raw reply" />
    </Modal>
  );
}

/** Every attempt of an API job: the raw JSON and what validation found. Read-only. */
function AttemptsDialog({ job, onClose }: { job: Job; onClose: () => void }) {
  return (
    <Modal title={`Attempts · ${job.taskLabel}`} onClose={onClose} wide footer={<Button onClick={onClose}>Close</Button>}>
      <ol className="flex flex-col gap-3" data-testid="attempts-dialog">
        {(job.api?.attempts ?? []).map((a) => (
          <li key={a.n} className="flex flex-col gap-1.5">
            <ol>
              <AttemptRow a={a} retry={retryAfter(job.api?.attempts ?? [], a.n)} />
            </ol>
            <pre className="max-h-56 overflow-auto rounded-lg bg-slate-900 p-2 font-mono text-[10.5px] whitespace-pre-wrap text-slate-100">{a.raw || '(empty reply)'}</pre>
          </li>
        ))}
      </ol>
    </Modal>
  );
}

/** A request run through an API model: result, attempts, time and cost. */
function ApiJobCard({ job }: { job: Job }) {
  const { discardJob, rerunApiJob, live } = useApp();
  const [open, setOpen] = useState(false);
  const r = job.api;
  const label = job.status === 'imported' ? 'valid JSON' : job.status === 'partial' ? 'partly valid' : 'failed';
  const tone = job.status === 'imported' ? 'green' : job.status === 'partial' ? 'amber' : 'rose';
  const rerunnable = !['refine', 'visual-fix', 'part', 'synthesis'].includes(job.task);
  return (
    <li className="rounded-xl border border-slate-200 p-2.5 dark:border-slate-700" data-testid={`job-${job.id}`}>
      <p className="truncate text-[13px] font-medium" title={`Request ${job.id}`}>{job.taskLabel}</p>
      <div className="mt-0.5 flex flex-wrap items-center gap-1">
        <Badge tone="sky" title={r?.model}>{isApiProvider(job.provider) ? modelName(job.provider, r?.model) : providerName(job.provider)}</Badge>
        <Badge tone={tone}>{label}</Badge>
        {r && r.attempts.length > 1 && <Badge tone="amber">retried once</Badge>}
        {r && (
          <span className="text-[11px] text-slate-500">
            {(r.totalMs / 1000).toFixed(1)} s · {formatUsd(r.costUsd)} · {timeAgo(job.createdAt)}
          </span>
        )}
      </div>
      {job.warnings.length > 0 && (
        <ul className="mt-1.5 list-disc pl-4 text-[11px] text-amber-800 dark:text-amber-300">
          {job.warnings.slice(0, 4).map((w) => (
            <li key={w}>{w}</li>
          ))}
        </ul>
      )}
      <div className="mt-2 flex flex-wrap gap-1.5">
        {rerunnable && (
          <Button size="sm" disabled={live?.status === 'running'} onClick={() => void rerunApiJob(job)} data-testid={`rerun-${job.id}`}>
            <Icon name="refresh" className="h-3.5 w-3.5" /> Run again
          </Button>
        )}
        {!!r?.attempts.length && (
          <Button size="sm" variant="ghost" onClick={() => setOpen(true)} data-testid={`attempts-${job.id}`}>
            Attempts &amp; JSON
          </Button>
        )}
        <Button size="sm" variant="ghost" onClick={() => void discardJob(job.id)} aria-label={`Discard job ${job.id}`}>
          <Icon name="trash" className="h-3.5 w-3.5" />
        </Button>
      </div>
      {open && <AttemptsDialog job={job} onClose={() => setOpen(false)} />}
    </li>
  );
}

function JobCard({ job, otherDoc }: { job: Job; otherDoc?: boolean }) {
  if (isApiProvider(job.provider)) return <ApiJobCard job={job} />;
  return <HandoffJobCard job={job} otherDoc={otherDoc} />;
}

function HandoffJobCard({ job, otherDoc }: { job: Job; otherDoc?: boolean }) {
  const providerLabel = PROVIDERS[job.provider as HandoffProviderId].name;
  const { openHandoff, discardJob, openDoc, copyAndOpen } = useApp();
  const label = job.status === 'imported' ? 'imported' : job.status === 'partial' ? 'cut off' : job.status === 'pending' ? 'waiting' : job.status;
  const [pasting, setPasting] = useState(false);
  const [raw, setRaw] = useState(false);
  const statusTone = job.status === 'imported' ? 'green' : job.status === 'partial' ? 'amber' : 'slate';
  return (
    <li className="rounded-xl border border-slate-200 p-2.5 dark:border-slate-700" data-testid={`job-${job.id}`}>
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <p className="truncate text-[13px] font-medium" title={`Request ${job.id}`}>{job.taskLabel}</p>
          <div className="mt-0.5 flex flex-wrap items-center gap-1">
            <Badge>{providerLabel}</Badge>
            <Badge tone={statusTone}>{label}</Badge>
            <span className="text-[11px] text-slate-500">{timeAgo(job.createdAt)}</span>
          </div>
        </div>
      </div>
      {job.warnings.length > 0 && job.status !== 'pending' && (
        <ul className="mt-1.5 list-disc pl-4 text-[11px] text-amber-800 dark:text-amber-300">
          {job.warnings.slice(0, 4).map((w) => (
            <li key={w}>{w}</li>
          ))}
        </ul>
      )}
      <div className="mt-2 flex flex-wrap gap-1.5">
        {otherDoc ? (
          <Button size="sm" onClick={() => void openDoc(job.docId)}>Open its document</Button>
        ) : (
          <>
            {job.status === 'pending' && (
              <Button size="sm" variant="primary" onClick={() => openHandoff(job.id)} data-testid={`paste-reply-${job.id}`}>
                Paste answer
              </Button>
            )}
            {job.status === 'partial' && (
              <Button size="sm" variant="primary" onClick={() => setPasting(!pasting)} aria-expanded={pasting} data-testid={`paste-reply-${job.id}`}>
                Add the rest
              </Button>
            )}
            <Button
              size="sm"
              onClick={() => {
                // Show the guide too, so there is always a place to paste the answer that comes back.
                openHandoff(job.id);
                void copyAndOpen(job);
              }}
            >
              <Icon name="external" className="h-3.5 w-3.5" /> {job.status === 'imported' ? 'Ask again' : 'Copy & open'}
            </Button>
            {job.raw.length > 0 && (
              <Button size="sm" variant="ghost" onClick={() => setRaw(true)} data-testid={`raw-${job.id}`}>
                Raw answer
              </Button>
            )}
          </>
        )}
        <Button size="sm" variant="ghost" onClick={() => void discardJob(job.id)} aria-label={`Discard job ${job.id}`}>
          <Icon name="trash" className="h-3.5 w-3.5" />
        </Button>
      </div>
      {pasting && job.status === 'partial' && (
        <div className="mt-2">
          <ImportBox jobId={job.id} mode="append" compact autoFocus label={`Type “continue” in ${providerLabel}, then paste the rest of the answer here`} />
        </div>
      )}
      {raw && <RawDialog job={job} onClose={() => setRaw(false)} />}
    </li>
  );
}

/**
 * Requests for the current document. `waiting` (above the results) lists those still waiting for
 * an answer; `past` (below the results) lists answered ones, kept for re-asking and raw replies.
 */
export function JobsPanel({ show }: { show: 'waiting' | 'past' }) {
  const { jobs, pending, doc, parts, handoffJobId } = useApp();
  // Part jobs of the visible long-document run are listed in the parts panel instead.
  // API jobs never wait for a pasted answer: once finished they are listed with the past requests.
  const mine = jobs.filter((j) => !isApiProvider(j.provider) && (j.status === 'pending' || j.status === 'partial') && !(j.task === 'part' && parts && j.runId === parts.runId));
  const done = jobs.filter((j) => (isApiProvider(j.provider) ? j.status !== 'pending' : j.status === 'imported' || (j.status === 'failed' && j.raw.length)));
  const elsewhere = pending.filter((j) => j.docId !== doc?.id);
  if (show === 'past') {
    if (!done.length) return null;
    return (
      <Collapsible title={`Past requests (${done.length})`} testId="imported-jobs">
        <ul className="flex flex-col gap-2">
          {done.map((j) => (
            <JobCard key={j.id} job={j} />
          ))}
        </ul>
      </Collapsible>
    );
  }
  if (!mine.length && !elsewhere.length) return null;
  return (
    <div className="flex flex-col gap-2" data-testid="jobs-panel">
      {mine.length > 0 && (
        <div className="rounded-xl bg-amber-50/60 p-2 dark:bg-amber-950/30">
          <p className="mb-1.5 px-1 text-xs font-semibold text-amber-900 dark:text-amber-200">Waiting for answers ({mine.length})</p>
          <ul className="flex flex-col gap-2">
            {mine.map((j) => (
              <JobCard key={j.id} job={j} />
            ))}
          </ul>
          <div className="mt-2 px-1">
            <ImportBox compact label="Got an answer? Press Ctrl+V anywhere in this panel — it goes to the right request." capturePagePaste={!handoffJobId} />
          </div>
        </div>
      )}
      {elsewhere.length > 0 && (
        <Collapsible title={`Waiting in other documents (${elsewhere.length})`}>
          <ul className="flex flex-col gap-2">
            {elsewhere.map((j) => (
              <JobCard key={j.id} job={j} otherDoc />
            ))}
          </ul>
        </Collapsible>
      )}
    </div>
  );
}

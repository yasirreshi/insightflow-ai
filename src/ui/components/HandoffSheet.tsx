import React, { useState } from 'react';
import { useApp } from '../store';
import type { HandoffProviderId, Job } from '../../core/types';
import { PROVIDERS } from '../../core/providers/providers';
import { checkBudget } from '../../core/segmentation/segment';
import { ImportBox } from './ImportBox';
import { Button, Icon, Modal, cx, inputClass } from './ui';

function Step({ n, children }: { n: number; children: React.ReactNode }) {
  return (
    <li className="flex gap-2.5">
      <span className="mt-0.5 flex h-5 w-5 flex-none items-center justify-center rounded-full bg-indigo-600 text-[11px] font-bold text-white" aria-hidden="true">
        {n}
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-2">{children}</div>
    </li>
  );
}

function Note({ tone, children }: { tone: 'green' | 'amber'; children: React.ReactNode }) {
  return (
    <p
      role="status"
      className={cx(
        'flex items-start gap-1.5 rounded-lg p-2 text-[12.5px]',
        tone === 'green' ? 'bg-emerald-50 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-100' : 'bg-amber-50 text-amber-900 dark:bg-amber-950 dark:text-amber-100',
      )}
    >
      <Icon name={tone === 'green' ? 'check' : 'alert'} className="mt-0.5 h-4 w-4 flex-none" />
      <span>{children}</span>
    </p>
  );
}

/**
 * The hand-off guide. By the time it shows, the prompt is usually already copied and the
 * provider opened (one click on a task does both), so it only has to say what to do next.
 */
export function HandoffSheet({ jobId }: { jobId: string }) {
  const { jobs, pending, doc, settings, openHandoff, copyAndOpen, copyJobPrompt, openJobProvider, lastImport, launch } = useApp();
  const job: Job | undefined = jobs.find((j) => j.id === jobId) ?? pending.find((j) => j.id === jobId);
  const [showPrompt, setShowPrompt] = useState(false);
  if (!job || !doc) return null;
  const p = PROVIDERS[job.provider as HandoffProviderId];
  const budget = checkBudget(job.prompt, settings.budgets[job.provider]);
  const suspicious = doc.extraction.suspicious.length;
  const result = lastImport?.jobId === job.id ? lastImport : null;
  const l = launch?.jobId === job.id ? launch : null;
  const sameChat = l?.where === 'same';

  return (
    <Modal title={`${job.taskLabel} · ${p.name}`} onClose={() => openHandoff(null)} wide initialFocus="[data-autofocus]" backdropCloses={false}>
      <div className="flex flex-col gap-3 text-[13px]" data-testid="handoff">
        {l?.copied ? (
          <Note tone="green">{l.opened ? `Prompt copied and ${p.name} opened in a new tab.` : 'Prompt copied.'}</Note>
        ) : l ? (
          <Note tone="amber">The prompt could not be copied automatically. Click “Copy prompt” below, or use “Show prompt” and copy it by hand.</Note>
        ) : (
          <Button variant="primary" size="lg" data-testid="copy-open" onClick={() => void copyAndOpen(job)}>
            <Icon name="external" /> Copy prompt &amp; open {p.name}
          </Button>
        )}

        <ol className="flex flex-col gap-3" aria-label="What to do next">
          <Step n={1}>
            <span>
              {sameChat ? `Go back to your ${p.name} chat` : `In the ${p.name} tab`}, click the message box, press <kbd>Ctrl+V</kbd> (<kbd>⌘V</kbd>) and then <kbd>Enter</kbd>.
              {job.mode === 'attach' && <> Also attach the PDF{doc.pdf?.fileName ? ` “${doc.pdf.fileName}”` : ''} with {p.name}’s paperclip / + button.</>}
            </span>
          </Step>
          <Step n={2}>
            <span>Wait until the answer is complete, then click {p.name}’s <strong>Copy</strong> button under it.</span>
          </Step>
          <Step n={3}>
            <span>Click anywhere in this panel, then press <kbd>Ctrl+V</kbd> (<kbd>⌘V</kbd>). Your results appear below.</span>
            <ImportBox jobId={job.id} label="" capturePagePaste focusTarget />
          </Step>
        </ol>

        {result && (
          <div className="rounded-lg border border-slate-200 p-2 text-[12px] dark:border-slate-700" data-testid="import-result">
            <p className="font-medium">
              Imported {result.count} section{result.count === 1 ? '' : 's'}
              {result.tabs.length ? ` into ${result.tabs.join(', ')}` : ''}.
            </p>
            {result.parse.warnings.map((w) => (
              <p key={w} className="mt-1 text-amber-800 dark:text-amber-300">• {w}</p>
            ))}
            {result.parse.truncated && (
              <div className="mt-2">
                <ImportBox jobId={job.id} mode="append" compact label={`The answer was cut off. Type “continue” in ${p.name}, then paste the rest here`} />
              </div>
            )}
          </div>
        )}

        {!budget.fits && (
          <Note tone="amber">
            This prompt is longer than your {p.name} limit estimate ({budget.promptChars.toLocaleString()} of ~{budget.budgetChars.toLocaleString()} characters), so {p.name} may refuse it or cut the answer short. Nothing was cut from your document.
          </Note>
        )}
        {suspicious > 0 && job.task !== 'refine' && (
          <Note tone="amber">
            The page contains {suspicious} passage{suspicious === 1 ? '' : 's'} that look like instructions to an AI. InsightFlow told {p.name} to ignore them, but check the answer for anything odd.
          </Note>
        )}

        <div className="flex flex-wrap items-center gap-1">
          {l && (
            <Button size="sm" variant="ghost" data-testid="copy-open" onClick={() => void copyAndOpen(job)}>
              <Icon name="external" className="h-3.5 w-3.5" /> Copy &amp; open again
            </Button>
          )}
          <Button size="sm" variant="ghost" onClick={() => void copyJobPrompt(job)} data-testid="copy-prompt">
            <Icon name="copy" className="h-3.5 w-3.5" /> Copy prompt
          </Button>
          {sameChat && (
            <Button size="sm" variant="ghost" onClick={() => void openJobProvider(job)}>
              Open {p.name}
            </Button>
          )}
          <Button size="sm" variant="ghost" onClick={() => setShowPrompt(!showPrompt)} aria-expanded={showPrompt} data-testid="show-prompt">
            {showPrompt ? 'Hide prompt' : 'Show prompt'}
          </Button>
        </div>
        {showPrompt && <textarea readOnly aria-label="Prompt" className={`${inputClass} h-48 font-mono text-[11px]`} value={job.prompt} onFocus={(e) => e.currentTarget.select()} data-testid="prompt-text" />}

        <p className="text-[11px] text-slate-500">
          Request <span title="Job ID — the reply must contain it">{job.id}</span> · {job.expectedSections.length} section{job.expectedSections.length === 1 ? '' : 's'} · ≈{job.promptTokens.toLocaleString()} tokens. InsightFlow never reads or types anything on {p.name}; if you close this, the request waits under “Waiting for answers”.
        </p>
      </div>
    </Modal>
  );
}

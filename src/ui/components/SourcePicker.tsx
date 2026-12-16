import React, { useRef, useState } from 'react';
import { useApp } from '../store';
import { requestOrigin } from '../platform/chrome';
import { Button, Field, Icon, Modal, inputClass } from './ui';

function PasteDialog({ onClose }: { onClose: () => void }) {
  const pasteText = useApp((s) => s.pasteText);
  const [title, setTitle] = useState('');
  const [url, setUrl] = useState('');
  const [text, setText] = useState('');
  return (
    <Modal
      title="Paste text to analyse"
      onClose={onClose}
      wide
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button
            variant="primary"
            disabled={!text.trim()}
            data-testid="paste-submit"
            onClick={async () => {
              await pasteText(title, text, url);
              onClose();
            }}
          >
            Use this text
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <Field label="Title (optional)">{(id) => <input id={id} className={inputClass} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Notes from a talk" />}</Field>
        <Field label="Source link (optional)">{(id) => <input id={id} className={inputClass} value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://…" />}</Field>
        <Field label="Text" hint="Markdown headings (#, ##) are kept as section boundaries.">
          {(id) => <textarea id={id} data-testid="paste-text" className={`${inputClass} h-56 font-mono text-xs`} value={text} onChange={(e) => setText(e.target.value)} placeholder="Paste an article, transcript, notes…" />}
        </Field>
      </div>
    </Modal>
  );
}

export function ExtractStatus() {
  const { extract, cancelExtraction, loadPdfUrl } = useApp();
  if (extract.status === 'idle') return null;
  if (extract.status === 'running') {
    const p = extract.progress;
    return (
      <div className="rounded-xl border border-indigo-200 bg-indigo-50 p-3 text-[13px] text-indigo-900 dark:border-indigo-900 dark:bg-indigo-950 dark:text-indigo-100" role="status" data-testid="extract-running">
        <div className="flex items-center gap-2">
          <span className="h-3 w-3 animate-spin rounded-full border-2 border-indigo-500 border-t-transparent" aria-hidden="true" />
          <span className="flex-1">{extract.label}{p ? ` page ${p.done} of ${p.total}` : ''}</span>
          {extract.cancellable && (
            <Button size="sm" onClick={cancelExtraction}>
              Cancel
            </Button>
          )}
        </div>
        {p && (
          <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-indigo-200 dark:bg-indigo-900">
            <div className="h-full bg-indigo-600" style={{ width: `${Math.round((p.done / p.total) * 100)}%` }} />
          </div>
        )}
      </div>
    );
  }
  return (
    <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-[13px] text-amber-900 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-100" role="alert" data-testid="extract-error">
      <div className="flex gap-2">
        <Icon name="alert" className="mt-0.5 h-4 w-4 flex-none" />
        <p>{extract.message}</p>
      </div>
      {extract.pdfUrl && (
        <div className="mt-2 flex flex-wrap gap-2">
          <Button
            size="sm"
            variant="primary"
            onClick={async () => {
              const url = extract.pdfUrl!;
              let ok = url.startsWith('file:') ? false : true;
              if (!url.startsWith('file:')) ok = await requestOrigin(url).catch(() => false);
              if (ok) await loadPdfUrl(url);
              else useApp.getState().toast('warn', url.startsWith('file:') ? 'Local files must be imported with “Import PDF”.' : 'Access to that site was not granted. Download the PDF and use “Import PDF” instead.');
            }}
          >
            Read this PDF
          </Button>
          <span className="self-center text-[11px] opacity-80">Asks Chrome for access to this site only.</span>
        </div>
      )}
    </div>
  );
}

export function SourcePicker({ variant }: { variant: 'empty' | 'compact' }) {
  const { extractFromTab, importPdfFile, extract } = useApp();
  const fileRef = useRef<HTMLInputElement>(null);
  const [pasting, setPasting] = useState(false);
  const busy = extract.status === 'running';

  const buttons = (
    <div className={variant === 'empty' ? 'grid grid-cols-2 gap-2' : 'flex flex-wrap gap-1.5'}>
      <Button variant={variant === 'empty' ? 'primary' : 'secondary'} size={variant === 'empty' ? 'lg' : 'sm'} disabled={busy} onClick={() => void extractFromTab('page')} data-testid="extract-page">
        <Icon name="page" /> Analyse page
      </Button>
      <Button size={variant === 'empty' ? 'lg' : 'sm'} disabled={busy} onClick={() => void extractFromTab('selection')} data-testid="extract-selection">
        <Icon name="cursor" /> Selection
      </Button>
      <Button size={variant === 'empty' ? 'lg' : 'sm'} disabled={busy} onClick={() => fileRef.current?.click()} data-testid="import-pdf">
        <Icon name="file" /> Import PDF
      </Button>
      <Button size={variant === 'empty' ? 'lg' : 'sm'} disabled={busy} onClick={() => setPasting(true)} data-testid="paste-open">
        <Icon name="paste" /> Paste text
      </Button>
      <input
        ref={fileRef}
        type="file"
        accept="application/pdf,.pdf"
        className="hidden"
        data-testid="pdf-input"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) void importPdfFile(f);
        }}
      />
      {pasting && <PasteDialog onClose={() => setPasting(false)} />}
    </div>
  );

  if (variant === 'compact') return buttons;

  return (
    <div className="flex flex-col gap-4 p-4">
      <div className="rounded-2xl bg-gradient-to-br from-indigo-50 to-violet-50 p-4 dark:from-indigo-950/60 dark:to-violet-950/60">
        <h1 className="text-base font-semibold">Read anything. Understand everything.</h1>
        <p className="mt-1 text-[13px] text-slate-600 dark:text-slate-300">
          Turn an article, post, paper or PDF into summaries, critical analysis, LinkedIn and X posts, and diagrams — using your own ChatGPT or Claude account. No API keys.
        </p>
      </div>
      {buttons}
      <ExtractStatus />
      {/* The access error already says how to start; the tip would repeat it. */}
      {extract.status !== 'error' && (
        <div className="rounded-xl border border-slate-200 p-3 text-[12px] text-slate-600 dark:border-slate-800 dark:text-slate-400">
          <p className="font-medium text-slate-700 dark:text-slate-300">Tip</p>
          <p className="mt-1">
            Click the InsightFlow toolbar button (or press <kbd className="rounded bg-slate-100 px-1 dark:bg-slate-800">Alt+Shift+I</kbd>) on any page to analyse it. Right-click selected text for “Analyse selected text”. InsightFlow only reads a tab when you ask it to.
          </p>
        </div>
      )}
    </div>
  );
}

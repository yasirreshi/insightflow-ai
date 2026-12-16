import React, { useEffect, useId, useRef, useState } from 'react';
import { useApp } from '../store';
import type { ImportMode } from '../../core/contract/importer';
import { Button, Icon, cx, inputClass } from './ui';

const MARKER = /IF\s*:\s*(BEGIN|SECTION)/i;

function isEditable(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  return !!el && (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT' || el.tagName === 'SELECT' || el.isContentEditable);
}

/**
 * Paste target for AI replies. Pasting text that carries an InsightFlow marker imports it
 * immediately; anything else waits for the Import button. No clipboard-read permission is used:
 * the user pastes with Ctrl+V, which the page receives as an ordinary paste event.
 *
 * With `capturePagePaste`, a paste anywhere in the panel outside a text field goes to this box,
 * so "come back and press Ctrl+V" works without clicking into the box first. Only one mounted
 * box should capture at a time.
 */
export function ImportBox({
  jobId,
  mode = 'replace',
  autoFocus,
  label,
  compact,
  capturePagePaste,
  focusTarget,
}: {
  jobId?: string;
  mode?: ImportMode;
  autoFocus?: boolean;
  label?: string;
  compact?: boolean;
  capturePagePaste?: boolean;
  /** Mark the text area as the element a surrounding dialog focuses first. */
  focusTarget?: boolean;
}) {
  const importReply = useApp((s) => s.importReply);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const area = useRef<HTMLTextAreaElement>(null);
  const id = useId();
  const run = async (raw: string) => {
    if (!raw.trim()) return;
    setBusy(true);
    const res = await importReply(raw, jobId, mode);
    setBusy(false);
    if (res && res.count > 0) setText('');
  };
  /** Returns true when the pasted text was taken over (imported or placed in the box). */
  const take = (pasted: string, fromPage: boolean): boolean => {
    if (MARKER.test(pasted) && mode !== 'append') {
      setText(pasted);
      void run(pasted);
      return true;
    }
    if (fromPage) {
      // Not recognisably a reply: show it in the box so the user can check it and press Import.
      setText(pasted);
      area.current?.focus();
      return true;
    }
    return false;
  };
  const takeRef = useRef(take);
  takeRef.current = take;

  useEffect(() => {
    if (!capturePagePaste) return;
    const onPaste = (e: ClipboardEvent) => {
      if (isEditable(e.target)) return;
      const pasted = e.clipboardData?.getData('text/plain') ?? '';
      if (!pasted.trim()) return;
      if (takeRef.current(pasted, true)) e.preventDefault();
    };
    document.addEventListener('paste', onPaste);
    return () => document.removeEventListener('paste', onPaste);
  }, [capturePagePaste]);

  return (
    <div className="flex flex-col gap-1.5">
      {label !== '' && <label htmlFor={id} className="text-xs font-medium text-slate-600 dark:text-slate-400">{label ?? 'Paste the AI reply here'}</label>}
      <textarea
        ref={area}
        id={id}
        aria-label={label === '' ? 'AI answer' : undefined}
        data-testid={jobId ? `import-text-${jobId}` : 'import-text'}
        data-autofocus={focusTarget ? '' : undefined}
        autoFocus={autoFocus}
        className={cx(inputClass, compact ? 'h-16' : 'h-24', 'font-mono text-[11px]', focusTarget && 'border-2 border-dashed border-indigo-300 focus:border-indigo-500 dark:border-indigo-700')}
        placeholder={mode === 'append' ? 'Paste the continuation of the reply (Ctrl+V)…' : 'Press Ctrl+V (⌘V on Mac) to paste the answer…'}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onPaste={(e) => {
          if (take(e.clipboardData.getData('text/plain'), false)) e.preventDefault();
        }}
      />
      <div className="flex items-center gap-2">
        <Button size="sm" variant="primary" disabled={!text.trim() || busy} onClick={() => void run(text)} data-testid={jobId ? `import-btn-${jobId}` : 'import-btn'}>
          <Icon name="download" className="h-3.5 w-3.5" /> {mode === 'append' ? 'Add continuation' : 'Import answer'}
        </Button>
        {busy && <span className="text-[11px] text-slate-500">Importing…</span>}
      </div>
    </div>
  );
}

import React from 'react';
import { useApp } from '../store';
import { Icon, IconButton, Logo, cx } from './ui';

export function Header() {
  const { view, setView, doc, toggleSaved, pending } = useApp();
  return (
    <header className="sticky top-0 z-30 flex items-center gap-2 border-b border-slate-200 bg-white/95 px-3 py-2 backdrop-blur dark:border-slate-800 dark:bg-slate-950/95">
      <button type="button" className="flex min-w-0 items-center gap-2" onClick={() => setView('main')} aria-label="InsightFlow AI home">
        <Logo />
        <span className="truncate text-sm font-semibold tracking-tight">
          InsightFlow <span className="text-indigo-600 dark:text-indigo-400">AI</span>
        </span>
      </button>
      <div className="ml-auto flex items-center gap-0.5">
        {doc && view === 'main' && (
          <IconButton label={doc.saved ? 'Saved — click to unsave' : 'Save to library'} onClick={() => void toggleSaved()} aria-pressed={doc.saved} data-testid="save-doc">
            <svg className={cx('h-4 w-4', doc.saved && 'text-indigo-600 dark:text-indigo-400')} viewBox="0 0 24 24" fill={doc.saved ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth={1.8} aria-hidden="true">
              <path d="M6 4h12v16l-6-4-6 4V4z" strokeLinejoin="round" />
            </svg>
          </IconButton>
        )}
        <IconButton label="Library" onClick={() => setView(view === 'library' ? 'main' : 'library')} aria-pressed={view === 'library'} className={cx(view === 'library' && 'bg-slate-100 dark:bg-slate-800')} data-testid="open-library">
          <span className="relative">
            <Icon name="library" />
            {pending.length > 0 && <span className="absolute -top-1.5 -right-2 rounded-full bg-amber-500 px-1 text-[9px] font-bold text-white" title={`${pending.length} ${pending.length === 1 ? 'request is' : 'requests are'} waiting for an answer`}>{pending.length}</span>}
          </span>
        </IconButton>
        <IconButton label="Settings" onClick={() => setView(view === 'settings' ? 'main' : 'settings')} aria-pressed={view === 'settings'} className={cx(view === 'settings' && 'bg-slate-100 dark:bg-slate-800')} data-testid="open-settings">
          <Icon name="settings" />
        </IconButton>
      </div>
    </header>
  );
}

import React, { useEffect } from 'react';
import { useApp } from './store';
import { currentWindowId, onPendingCapture, takePendingCapture } from './platform/chrome';
import { Header } from './components/Header';
import { Toasts } from './components/Toasts';
import { SourcePicker } from './components/SourcePicker';
import { Workbench } from './components/Workbench';
import { LibraryView } from './components/LibraryView';
import { SettingsView } from './components/SettingsView';

export function App() {
  const ready = useApp((s) => s.ready);
  const view = useApp((s) => s.view);
  const doc = useApp((s) => s.doc);

  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const override = Number(params.get('tab')) || undefined;
    let winId: number | undefined;
    const handle = async () => {
      const p = await takePendingCapture(winId);
      if (p) {
        useApp.getState().setView('main');
        await useApp.getState().extractFromTab(p.mode, p.tabId);
      }
    };
    void (async () => {
      await useApp.getState().init(override);
      winId = await currentWindowId();
      await handle();
    })();
    return onPendingCapture(() => void handle());
  }, []);

  if (!ready) {
    return <div className="flex h-screen items-center justify-center text-sm text-slate-500">Loading InsightFlow…</div>;
  }

  return (
    <div className="flex min-h-screen flex-col bg-white text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      <Header />
      <main className="flex-1">
        {view === 'library' && <LibraryView />}
        {view === 'settings' && <SettingsView />}
        {view === 'main' && (doc ? <Workbench /> : <SourcePicker variant="empty" />)}
      </main>
      <Toasts />
    </div>
  );
}

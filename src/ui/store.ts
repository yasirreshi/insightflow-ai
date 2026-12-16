import { create } from 'zustand';
import { isApiProvider, type ApiAttempt, type ApiProviderId, type ApiRunRecord, type CommControls, type Job, type Output, type ProcessingMode, type ProviderId, type Settings, type SourceDocument, type TabId, type TaskId, type TaskOptions } from '../core/types';
import { Library, type DocFilter, type DuplicateInfo } from '../core/library/repo';
import { applyTextEdit, buildDocument, manualDocument } from '../core/document';
import { chatForPart, planParts, prepareJob } from '../core/jobs';
import { importResponse, matchJob, type ImportMode } from '../core/contract/importer';
import type { ParseResult } from '../core/contract/parser';
import { DEFAULT_SETTINGS } from '../core/settings';
import { checkBudget } from '../core/segmentation/segment';
import { isPaperKind } from '../core/prompts/tasks';
import { routeSection } from '../core/prompts/sections';
import { createBackup, restoreBackup, validateBackup, type RestoreSummary } from '../core/library/backup';
import { documentToMarkdown, safeFileName } from '../core/library/exportMarkdown';
import { ExtractionCancelled } from '../core/pdf/pdfExtract';
import { AccessError, clearApiKeys, extractTab, getTargetTab, loadApiKeys, loadSettings, openProvider, saveApiKeys, saveSettings, type ApiKeys } from './platform/chrome';
import { API_MODELS } from '../core/llm/models';
import { createStream } from '../core/llm/clients';
import { runStructured } from '../core/llm/runner';
import { buildTaskSchema, jsonTaskKey } from '../core/llm/schema';
import { importStructured } from '../core/llm/importer';
import { copyText } from './platform/clipboard';
import { downloadText } from './platform/download';
import { extractPdfInBrowser, fetchPdf } from './platform/pdf';

export const lib = new Library();

export type View = 'main' | 'library' | 'settings';

export type ExtractState =
  | { status: 'idle' }
  | { status: 'running'; label: string; progress?: { done: number; total: number }; cancellable: boolean }
  | { status: 'error'; message: string; restricted?: boolean; pdfUrl?: string };

export interface Toast {
  id: number;
  kind: 'info' | 'success' | 'warn' | 'error';
  message: string;
  action?: { label: string; run: () => void };
}

/** What happened when a prompt was handed off: shown at the top of the hand-off guide. */
export interface Launch {
  jobId: string;
  copied: boolean;
  opened: boolean;
  /** 'same': paste into the chat the user already has (refine, diagram fix); 'new': a new chat was opened. */
  where: 'new' | 'same';
}

/** The API run shown in the live panel: what is streaming now, or the result of the last run. */
export interface LiveRun {
  jobId: string;
  docId: string;
  provider: ApiProviderId;
  model: string;
  taskLabel: string;
  /** 1 for the first request, 2 while retrying with the validation errors. */
  attempt: number;
  status: 'running' | 'done' | 'failed' | 'cancelled';
  /** Reply text of the current attempt, as streamed so far. */
  text: string;
  /** Finished attempts, with their validation results. */
  attempts: ApiAttempt[];
  /** JSON keys of the expected sections, in order. */
  keys: { id: string; key: string }[];
  startedAt: number;
  record?: ApiRunRecord;
  imported?: number;
}

export interface LastImport {
  jobId: string;
  parse: ParseResult;
  count: number;
  tabs: TabId[];
}

interface AppState {
  ready: boolean;
  view: View;
  settings: Settings;
  provider: ProviderId;
  controls: CommControls;
  doc: SourceDocument | null;
  outputs: Output[];
  jobs: Job[];
  pending: Job[];
  tab: TabId;
  mode: ProcessingMode;
  extract: ExtractState;
  handoffJobId: string | null;
  launch: Launch | null;
  duplicate: DuplicateInfo | null;
  toasts: Toast[];
  parts: { runId: string; task: TaskId; options: TaskOptions } | null;
  lastImport: LastImport | null;
  targetOverride?: number;
  libraryVersion: number;
  /** API keys, loaded from storage.local. Never part of `settings` or backups. */
  apiKeys: ApiKeys;
  live: LiveRun | null;
  /** "Test the retry" switch: the next API request's first reply is changed so it fails validation. Not saved. */
  retryTest: boolean;

  init(targetOverride?: number): Promise<void>;
  setView(v: View): void;
  setTab(t: TabId): void;
  setProvider(p: ProviderId): void;
  setControls(c: Partial<CommControls>): void;
  setMode(m: ProcessingMode): void;
  updateSettings(s: Settings): Promise<void>;
  toast(kind: Toast['kind'], message: string, action?: Toast['action']): void;
  dismissToast(id: number): void;

  extractFromTab(mode: 'page' | 'selection', tabId?: number): Promise<void>;
  importPdfFile(file: File): Promise<void>;
  loadPdfUrl(url: string): Promise<void>;
  cancelExtraction(): void;
  pasteText(title: string, text: string, url?: string): Promise<void>;
  openDoc(id: string): Promise<void>;
  closeDoc(): void;
  useFreshCopy(doc: SourceDocument): Promise<void>;
  dismissDuplicate(): void;
  updateDocText(text: string): Promise<void>;
  revertDocText(): Promise<void>;
  toggleSaved(): Promise<void>;
  setTags(tags: string[]): Promise<void>;

  startTask(task: TaskId, options?: TaskOptions): Promise<Job | null>;
  startRefine(output: Output, instruction: string, sameChat: boolean): Promise<void>;
  /** `content` overrides the stored version (e.g. code the user edited that failed to render). */
  startFix(output: Output, error: string, content?: string): Promise<void>;
  startSynthesis(): Promise<void>;
  cancelParts(): void;
  openHandoff(jobId: string | null): void;
  copyJobPrompt(job: Job): Promise<boolean>;
  copyAndOpen(job: Job): Promise<boolean>;
  openJobProvider(job: Job): Promise<void>;
  importReply(raw: string, jobId?: string, mode?: ImportMode): Promise<LastImport | null>;
  setApiKeys(keys: ApiKeys): Promise<void>;
  /** Choose the model id used for an API provider (saved in settings). */
  setApiModel(provider: ApiProviderId, model: string): Promise<void>;
  setRetryTest(on: boolean): void;
  /** Run a finished API job's task again, with the same model and options. */
  rerunApiJob(job: Job): Promise<void>;
  cancelApiRun(): void;
  dismissLive(): void;
  discardJob(jobId: string): Promise<void>;

  editOutput(id: string, content: string): Promise<void>;
  restoreOutputVersion(id: string, index: number): Promise<void>;
  deleteOutput(id: string): Promise<void>;

  deleteDocument(id: string): Promise<void>;
  exportDocMarkdown(id: string): Promise<void>;
  exportBackup(): Promise<void>;
  restoreBackupFile(file: File, mode: 'merge' | 'replace'): Promise<RestoreSummary | null>;
  wipeAll(): Promise<void>;
  refresh(): Promise<void>;
}

let toastSeq = 1;
let abortCtl: AbortController | null = null;
let apiAbort: AbortController | null = null;

function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/** The tab to show for a document: its first tab with results, else the source text. */
const RESULT_TABS: TabId[] = ['summary', 'analysis', 'linkedin', 'x', 'visuals'];
function firstTab(outputs: Output[]): TabId {
  return RESULT_TABS.find((t) => outputs.some((o) => o.tab === t)) ?? 'source';
}

function recommendMode(doc: SourceDocument, provider: ProviderId, settings: Settings, controls: CommControls): ProcessingMode {
  // API models get the whole document in one request (1M-token context); see startTask for the limit.
  if (isApiProvider(provider)) return 'paste';
  const probe = prepareJob({ doc, task: isPaperKind(doc.kind) ? 'research-pack' : 'full-pack', provider, mode: 'paste', settings, controls });
  return checkBudget(probe.prompt, settings.budgets[provider]).fits ? 'paste' : 'parts';
}

export const useApp = create<AppState>((set, get) => {
  async function loadDocState(doc: SourceDocument) {
    const [outputs, jobs, pending] = await Promise.all([lib.listOutputs(doc.id), lib.listJobs(doc.id), lib.pendingJobs()]);
    set({ doc, outputs, jobs, pending, parts: activeRun(jobs), tab: firstTab(outputs) });
  }

  /** Resume the most recent long-document run whose synthesis has not been imported. */
  function activeRun(jobs: Job[]): AppState['parts'] {
    const part = jobs.filter((j) => j.task === 'part' && j.runId).sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
    if (!part?.runId || !part.synthesisOf) return null;
    const synth = jobs.find((j) => j.task === 'synthesis' && j.runId === part.runId);
    if (synth?.status === 'imported') return null;
    return { runId: part.runId, task: part.synthesisOf, options: part.options ?? {} };
  }

  async function refreshJobs() {
    const doc = get().doc;
    const [outputs, jobs, pending] = await Promise.all([doc ? lib.listOutputs(doc.id) : [], doc ? lib.listJobs(doc.id) : [], lib.pendingJobs()]);
    set({ outputs, jobs, pending, libraryVersion: get().libraryVersion + 1 });
  }

  async function adoptNewDoc(doc: SourceDocument) {
    const { settings, provider, controls } = get();
    const dup = await lib.findDuplicate(doc);
    if (dup?.reason === 'same-content') {
      await get().openDoc(dup.existing.id);
      get().toast('info', `You already captured this ${dup.outputs ? `— reopened it with ${dup.outputs} saved output${dup.outputs === 1 ? '' : 's'}` : '— reopened your library copy'}.`, {
        label: 'Use fresh copy',
        run: () => void get().useFreshCopy(doc),
      });
      return;
    }
    await lib.putDocument(doc);
    await lib.db.kv.put({ key: 'lastDocId', value: doc.id });
    set({
      doc,
      outputs: [],
      jobs: [],
      duplicate: dup,
      tab: 'source',
      view: 'main',
      parts: null,
      handoffJobId: null,
      lastImport: null,
      mode: recommendMode(doc, provider, settings, controls),
      extract: { status: 'idle' },
      libraryVersion: get().libraryVersion + 1,
    });
    set({ pending: await lib.pendingJobs() });
  }

  /**
   * One click does the whole hand-off: copy the prompt, show the guide, open the provider.
   * The copy happens first, while the click still counts as a user gesture and the panel has focus.
   * 'copy' is for prompts that belong in the chat the user already has open (refine, diagram fix).
   */
  async function createAndLaunch(job: Job, how: 'open' | 'copy') {
    const copied = await copyText(job.prompt);
    await lib.putJob(job);
    set({ handoffJobId: job.id, launch: { jobId: job.id, copied, opened: false, where: how === 'open' ? 'new' : 'same' } });
    await refreshJobs();
    if (how === 'open') {
      const opened = await openProvider(job.provider as 'chatgpt' | 'claude').then(() => true, () => false);
      set({ launch: { jobId: job.id, copied, opened, where: 'new' } });
    }
  }

  /** Name of an API model for messages, e.g. "Gemini Flash". */
  const apiName = (p: ApiProviderId) => API_MODELS[p].name;

  /** True when the key for this API model is set; otherwise explains where to add it. */
  function requireKey(p: ApiProviderId): boolean {
    if (get().apiKeys[p]) return true;
    get().toast('warn', `Add your ${apiName(p)} API key in Settings → API models first.`, { label: 'Open Settings', run: () => get().setView('settings') });
    return false;
  }

  /**
   * Stream an API job into the live panel, validate the reply (retrying once with the errors),
   * then import its sections as output cards.
   */
  async function runApiJob(job: Job): Promise<void> {
    const provider = job.provider as ApiProviderId;
    const key = get().apiKeys[provider];
    if (!key) return;
    apiAbort?.abort();
    const ctl = new AbortController();
    apiAbort = ctl;
    const { api } = get().settings;
    const model = api.models[provider];
    const schema = buildTaskSchema(jsonTaskKey(job.task, job.synthesisOf), job.expectedSections);
    // The retry test applies to one request only.
    const breakFirstReply = get().retryTest;
    if (breakFirstReply) set({ retryTest: false });
    const mine = () => get().live?.jobId === job.id;
    set({ live: { jobId: job.id, docId: job.docId, provider, model, taskLabel: job.taskLabel, attempt: 1, status: 'running', text: '', attempts: [], keys: schema.keys, startedAt: Date.now() } });

    // Text arrives many times a second; re-render the panel at most every 50 ms.
    let pendingText: string | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const flush = () => {
      timer = null;
      if (pendingText !== null && mine()) set({ live: { ...get().live!, text: pendingText } });
      pendingText = null;
    };
    const stopTimer = () => {
      if (timer) clearTimeout(timer);
      timer = null;
      pendingText = null;
    };

    const result = await runStructured({
      provider,
      model,
      effort: api.effort,
      prompt: job.prompt,
      schema,
      stream: createStream(provider, key),
      signal: ctl.signal,
      breakFirstReply,
      onEvent: (e) => {
        if (!mine()) return;
        if (e.type === 'attempt') {
          stopTimer();
          set({ live: { ...get().live!, attempt: e.n, text: '' } });
        } else if (e.type === 'text') {
          pendingText = e.text;
          timer ??= setTimeout(flush, 50);
        } else {
          stopTimer();
          set({ live: { ...get().live!, text: e.attempt.raw, attempts: [...get().live!.attempts, e.attempt] } });
        }
      },
    });
    stopTimer();
    if (apiAbort === ctl) apiAbort = null;

    if (result.aborted) {
      await lib.putJob({ ...job, status: 'failed', api: result.record, raw: result.record.attempts.map((a) => a.raw), warnings: ['Cancelled before the reply finished.'] });
      if (mine()) set({ live: { ...get().live!, status: 'cancelled', record: result.record } });
      await refreshJobs();
      return;
    }
    const { outputs } = await importStructured(lib, job, result);
    await refreshJobs();
    const r = result.record;
    if (mine()) set({ live: { ...get().live!, status: r.valid ? 'done' : 'failed', record: r, imported: outputs.length } });
    if (outputs.length && get().doc?.id === job.docId) {
      const tabs = [...new Set(outputs.map((o) => routeSection(o.sectionId).tab))];
      if (tabs.length) set({ tab: tabs.includes(get().tab) ? get().tab : tabs[0]! });
    }
    const last = r.attempts[r.attempts.length - 1];
    if (r.valid) {
      get().toast('success', `${apiName(provider)}: valid JSON${r.attempts.length > 1 ? ' after one retry' : ''} — imported ${outputs.length} section${outputs.length === 1 ? '' : 's'}.`);
    } else if (last?.error) {
      get().toast('error', last.error);
    } else {
      get().toast(outputs.length ? 'warn' : 'error', `${apiName(provider)}: the reply failed validation after a retry${outputs.length ? `; kept ${outputs.length} valid section${outputs.length === 1 ? '' : 's'}` : ''}. See the live panel for details.`);
    }
  }

  /** Create and run an API job. Returns null (with a message) when it cannot run. */
  async function startApiJob(job: Job): Promise<Job | null> {
    const provider = job.provider as ApiProviderId;
    if (!requireKey(provider)) return null;
    const { settings, doc } = get();
    const fit = checkBudget(job.prompt, settings.budgets[provider]);
    if (!fit.fits) {
      get().toast('error', `This document is too long for one ${apiName(provider)} request (${fit.promptChars.toLocaleString()} of ${fit.budgetChars.toLocaleString()} characters; see Settings → Advanced). Use ChatGPT or Claude with “In parts”.`);
      return null;
    }
    if (doc?.pdf?.likelyScanned && doc.wordCount < 50) {
      get().toast('error', `This PDF looks scanned and has no text to send. Use ChatGPT or Claude and attach the PDF instead.`);
      return null;
    }
    await lib.putJob(job);
    await refreshJobs();
    await runApiJob(job);
    return job;
  }

  return {
    ready: false,
    view: 'main',
    settings: DEFAULT_SETTINGS,
    provider: DEFAULT_SETTINGS.defaultProvider,
    controls: DEFAULT_SETTINGS.controls,
    doc: null,
    outputs: [],
    jobs: [],
    pending: [],
    tab: 'source',
    mode: 'paste',
    extract: { status: 'idle' },
    handoffJobId: null,
    launch: null,
    duplicate: null,
    toasts: [],
    parts: null,
    lastImport: null,
    libraryVersion: 0,
    apiKeys: {},
    live: null,
    retryTest: false,

    async init(targetOverride) {
      const settings = await loadSettings().catch(() => DEFAULT_SETTINGS);
      const apiKeys = await loadApiKeys().catch(() => ({}));
      set({ settings, provider: settings.defaultProvider, controls: settings.controls, targetOverride, apiKeys });
      // An API job still marked pending was interrupted (the panel closed while it streamed).
      const stale = (await lib.db.jobs.where('status').equals('pending').toArray()).filter((j) => isApiProvider(j.provider));
      for (const j of stale) await lib.putJob({ ...j, status: 'failed', warnings: ['Interrupted: the panel was closed before the reply finished.'] });
      const last = (await lib.db.kv.get('lastDocId'))?.value as string | undefined;
      if (last) {
        const doc = await lib.getDocument(last);
        if (doc) {
          await loadDocState(doc);
          set({ mode: recommendMode(doc, settings.defaultProvider, settings, settings.controls) });
        }
      }
      set({ pending: await lib.pendingJobs(), ready: true });
    },

    setView: (view) => set({ view }),
    setTab: (tab) => set({ tab }),
    setProvider: (provider) => {
      const { doc, settings, controls, mode } = get();
      set({ provider, mode: doc && mode !== 'attach' ? recommendMode(doc, provider, settings, controls) : mode });
    },
    setControls: (c) => set({ controls: { ...get().controls, ...c } }),
    setMode: (mode) => set({ mode, parts: null }),
    async updateSettings(s) {
      await saveSettings(s);
      set({ settings: s });
    },
    toast(kind, message, action) {
      const id = toastSeq++;
      set({ toasts: [...get().toasts.slice(-3), { id, kind, message, action }] });
      setTimeout(() => get().dismissToast(id), action ? 12000 : kind === 'error' ? 9000 : 5000);
    },
    dismissToast: (id) => set({ toasts: get().toasts.filter((t) => t.id !== id) }),

    async extractFromTab(mode, tabId) {
      set({ extract: { status: 'running', label: mode === 'selection' ? 'Reading your selection…' : 'Reading the page…', cancellable: false } });
      try {
        const id = tabId ?? (await getTargetTab(get().targetOverride))?.id;
        if (!id) throw new AccessError('No active tab found.', false);
        const content = await extractTab(id, mode);
        if (content.pdfUrl) {
          set({ extract: { status: 'error', message: content.warnings[0] ?? 'This tab shows a PDF.', pdfUrl: content.pdfUrl } });
          return;
        }
        if (!content.blocks.length) {
          set({ extract: { status: 'error', message: 'No readable text was found on this page. Select the text you want and choose “Analyse selection”, or paste it.' } });
          return;
        }
        await adoptNewDoc(buildDocument(content));
      } catch (e) {
        set({ extract: { status: 'error', message: errorMessage(e), restricted: e instanceof AccessError ? e.restricted : false } });
      }
    },

    async importPdfFile(file) {
      if (!/\.pdf$/i.test(file.name) && file.type !== 'application/pdf') {
        set({ extract: { status: 'error', message: `“${file.name}” is not a PDF file.` } });
        return;
      }
      abortCtl = new AbortController();
      set({ extract: { status: 'running', label: `Reading ${file.name}…`, cancellable: true } });
      try {
        const data = await file.arrayBuffer();
        const res = await extractPdfInBrowser(data, {
          fileName: file.name,
          fileSize: file.size,
          signal: abortCtl.signal,
          onProgress: (done, total) => set({ extract: { status: 'running', label: `Reading ${file.name}…`, progress: { done, total }, cancellable: true } }),
        });
        const doc = buildDocument(res.content, res.pdf);
        await adoptNewDoc(doc);
        if (res.pdf.likelyScanned) set({ mode: 'attach' });
      } catch (e) {
        if (e instanceof ExtractionCancelled) {
          set({ extract: { status: 'idle' } });
          get().toast('info', 'PDF import cancelled.');
        } else set({ extract: { status: 'error', message: `Could not read the PDF: ${errorMessage(e)}` } });
      } finally {
        abortCtl = null;
      }
    },

    async loadPdfUrl(url) {
      abortCtl = new AbortController();
      set({ extract: { status: 'running', label: 'Downloading the PDF…', cancellable: true } });
      try {
        const data = await fetchPdf(url, abortCtl.signal);
        const name = decodeURIComponent(new URL(url).pathname.split('/').pop() || 'document.pdf');
        const res = await extractPdfInBrowser(data, {
          fileName: name,
          fileSize: data.byteLength,
          url,
          signal: abortCtl.signal,
          onProgress: (done, total) => set({ extract: { status: 'running', label: 'Reading the PDF…', progress: { done, total }, cancellable: true } }),
        });
        await adoptNewDoc(buildDocument(res.content, res.pdf));
      } catch (e) {
        if (e instanceof ExtractionCancelled || (e instanceof DOMException && e.name === 'AbortError')) set({ extract: { status: 'idle' } });
        else set({ extract: { status: 'error', message: `${errorMessage(e)} You can download the PDF and use “Import PDF” instead.` } });
      } finally {
        abortCtl = null;
      }
    },

    cancelExtraction() {
      abortCtl?.abort();
    },

    async pasteText(title, text, url) {
      if (!text.trim()) return;
      await adoptNewDoc(manualDocument(title, text, url));
    },

    async openDoc(id) {
      const doc = await lib.getDocument(id);
      if (!doc) return;
      await lib.touch(id);
      await lib.db.kv.put({ key: 'lastDocId', value: id });
      const { settings, provider, controls } = get();
      await loadDocState({ ...doc, lastOpenedAt: new Date().toISOString() });
      set({ view: 'main', duplicate: null, handoffJobId: null, lastImport: null, extract: { status: 'idle' }, mode: recommendMode(doc, provider, settings, controls) });
    },

    closeDoc() {
      void lib.db.kv.delete('lastDocId');
      set({ doc: null, outputs: [], jobs: [], duplicate: null, parts: null, handoffJobId: null, lastImport: null, tab: 'source', extract: { status: 'idle' } });
    },

    async useFreshCopy(doc) {
      await lib.putDocument(doc);
      await lib.db.kv.put({ key: 'lastDocId', value: doc.id });
      await loadDocState(doc);
      set({ tab: 'source', duplicate: null, libraryVersion: get().libraryVersion + 1 });
      get().toast('success', 'Kept the fresh extraction as a separate library item.');
    },

    dismissDuplicate: () => set({ duplicate: null }),

    async updateDocText(text) {
      const doc = get().doc;
      if (!doc) return;
      const next = applyTextEdit(doc, text);
      await lib.putDocument(next);
      set({ doc: next });
    },

    async revertDocText() {
      const doc = get().doc;
      if (!doc) return;
      const next = applyTextEdit(doc, doc.originalText, 'Before revert');
      await lib.putDocument(next);
      set({ doc: next });
    },

    async toggleSaved() {
      const doc = get().doc;
      if (!doc) return;
      await lib.setSaved(doc.id, !doc.saved);
      set({ doc: { ...doc, saved: !doc.saved }, libraryVersion: get().libraryVersion + 1 });
      get().toast('success', doc.saved ? 'Removed from Saved.' : 'Saved to your library.');
    },

    async setTags(tags) {
      const doc = get().doc;
      if (!doc) return;
      await lib.setTags(doc.id, tags);
      const fresh = await lib.getDocument(doc.id);
      if (fresh) set({ doc: fresh, libraryVersion: get().libraryVersion + 1 });
    },

    async startTask(task, options = {}) {
      const { doc, provider, mode, settings, controls } = get();
      if (!doc) return null;
      if (isApiProvider(provider)) {
        return startApiJob(prepareJob({ doc, task, provider, mode: 'paste', settings, controls, options }));
      }
      if (mode === 'parts') {
        try {
          const plan = planParts({ doc, task, provider, mode, settings, controls, options });
          const jobs = plan.segments.map((seg) =>
            prepareJob({
              doc,
              task: 'part',
              provider,
              mode: 'parts',
              settings,
              controls,
              options,
              part: { index: seg.index, count: plan.segments.length, text: seg.text, firstHeading: seg.firstHeading, pageRange: seg.pageRange, runId: plan.runId, synthesisOf: task, chatNumber: chatForPart(plan, seg.index) },
            }),
          );
          for (const j of jobs) await lib.putJob(j);
          set({ parts: { runId: plan.runId, task, options }, handoffJobId: null });
          await refreshJobs();
          return jobs[0] ?? null;
        } catch (e) {
          get().toast('error', errorMessage(e));
          return null;
        }
      }
      const job = prepareJob({ doc, task, provider, mode, settings, controls, options });
      await createAndLaunch(job, 'open');
      return job;
    },

    async startRefine(output, instruction, sameChat) {
      const { doc, provider, settings, controls } = get();
      if (!doc) return;
      const v = output.versions[output.current]!;
      // An API request has no earlier conversation, so it always includes the source document.
      const api = isApiProvider(provider);
      const job = prepareJob({ doc, task: 'refine', provider, mode: 'paste', settings, controls, refine: { target: { outputId: output.id, sectionId: output.sectionId, title: output.title, content: v.content }, instruction, sameChat: api ? false : sameChat } });
      if (api) await startApiJob(job);
      else await createAndLaunch(job, sameChat ? 'copy' : 'open');
    },

    async startFix(output, error, content) {
      const { doc, provider, settings, controls } = get();
      if (!doc) return;
      const v = output.versions[output.current]!;
      const job = prepareJob({ doc, task: 'visual-fix', provider, mode: 'paste', settings, controls, fix: { target: { outputId: output.id, sectionId: output.sectionId, title: output.title, content: content ?? v.content }, error } });
      if (isApiProvider(provider)) await startApiJob(job);
      else await createAndLaunch(job, 'copy');
    },

    async startSynthesis() {
      const { doc, provider, settings, controls, parts, outputs, jobs } = get();
      if (!doc || !parts) return;
      const n = jobs.filter((j) => j.runId === parts.runId && j.task === 'part').length;
      const partOutputs: { index: number; content: string }[] = [];
      for (let i = 1; i <= n; i++) {
        const pieces = ['part.summary', 'part.findings']
          .map((sid) => outputs.find((o) => o.sectionId === `${sid}@${i}`))
          .filter((o): o is Output => !!o)
          .map((o) => o.versions[o.current]!.content);
        if (!pieces.length) {
          get().toast('warn', `Part ${i} has not been imported yet.`);
          return;
        }
        partOutputs.push({ index: i, content: pieces.join('\n\n') });
      }
      const job = prepareJob({ doc, task: 'synthesis', provider, mode: 'paste', settings, controls, options: parts.options, synthesis: { of: parts.task, parts: partOutputs, runId: parts.runId } });
      await createAndLaunch(job, 'open');
    },

    cancelParts: () => set({ parts: null }),
    openHandoff: (jobId) => set({ handoffJobId: jobId }),

    async copyJobPrompt(job) {
      const ok = await copyText(job.prompt);
      const prev = get().launch;
      const same = prev?.jobId === job.id;
      // Copy without opening a tab means "paste into the chat you already have".
      set({ launch: { jobId: job.id, copied: ok, opened: same ? prev.opened : false, where: same ? prev.where : 'same' } });
      // The hand-off guide shows the result itself; elsewhere (job cards) a toast confirms it.
      if (get().handoffJobId !== job.id) get().toast(ok ? 'success' : 'warn', ok ? `Prompt copied (${job.promptChars.toLocaleString()} characters).` : 'Copy was blocked — use “Show prompt” and copy it manually.');
      return ok;
    },

    async copyAndOpen(job) {
      const ok = await copyText(job.prompt);
      const opened = isApiProvider(job.provider) ? false : await openProvider(job.provider).then(() => true, () => false);
      set({ launch: { jobId: job.id, copied: ok, opened, where: 'new' } });
      if (get().handoffJobId !== job.id) get().toast(ok ? 'success' : 'warn', ok ? 'Prompt copied — paste it into the new tab and press Enter.' : 'The provider opened, but copying was blocked. Use “Show prompt” to copy manually.');
      return ok;
    },

    async openJobProvider(job) {
      if (!isApiProvider(job.provider)) await openProvider(job.provider);
    },

    async importReply(raw, jobId, mode = 'replace') {
      if (!raw.trim()) return null;
      let job: Job | undefined;
      let redirected = false;
      if (jobId) job = await lib.getJob(jobId);
      // An answer pasted while another request's guide is open belongs to the request named in its
      // own markers: import it there rather than into the open one.
      if (job && mode === 'replace') {
        const named = matchJob(raw, []).jobId;
        const owner = named && named !== job.id ? await lib.getJob(named) : undefined;
        if (owner) {
          job = owner;
          redirected = true;
        }
      }
      if (!job) {
        const all = [...get().pending, ...get().jobs];
        const m = matchJob(raw, all);
        job = m.job;
        if (!job && m.jobId) job = await lib.getJob(m.jobId);
        if (!job) {
          get().toast('warn', m.jobId ? `No job ${m.jobId} found in this library.` : 'This reply has no InsightFlow job marker and several jobs are waiting. Paste it into a specific job card.');
          return null;
        }
      }
      const outcome = await importResponse(lib, job, raw, mode);
      const tabs = [...new Set(outcome.outputs.map((o) => routeSection(o.sectionId).tab))];
      const last: LastImport = { jobId: job.id, parse: outcome.parse, count: outcome.outputs.length, tabs };
      const isCurrent = get().doc?.id === job.docId;
      if (!isCurrent) await get().openDoc(job.docId);
      await refreshJobs();
      set({ lastImport: last });
      if (outcome.outputs.length) {
        if (tabs.length) set({ tab: tabs.includes(get().tab) ? get().tab : tabs[0]! });
        const warn = outcome.parse.warnings.length;
        const into = redirected ? ` into “${job.taskLabel}” (the answer you pasted belongs to that request)` : '';
        get().toast(warn ? 'warn' : 'success', `Imported ${outcome.outputs.length} section${outcome.outputs.length === 1 ? '' : 's'}${into}${warn ? ` with ${warn} note${warn === 1 ? '' : 's'} — see “Past requests”` : ''}.`);
        if (get().handoffJobId === job.id && !outcome.parse.truncated && !outcome.parse.missing.length) set({ handoffJobId: null });
      } else {
        get().toast('error', outcome.parse.warnings[0] ?? 'Nothing could be imported.');
      }
      return last;
    },

    async setApiKeys(keys) {
      await saveApiKeys(keys);
      set({ apiKeys: await loadApiKeys() });
    },

    async setApiModel(provider, model) {
      const { settings } = get();
      await get().updateSettings({ ...settings, api: { ...settings.api, models: { ...settings.api.models, [provider]: model } } });
    },

    setRetryTest: (on) => set({ retryTest: on }),

    async rerunApiJob(job) {
      const { doc, settings, controls } = get();
      if (!doc || !isApiProvider(job.provider) || doc.id !== job.docId) return;
      await startApiJob(prepareJob({ doc, task: job.task, provider: job.provider, mode: 'paste', settings, controls, options: job.options }));
    },

    cancelApiRun() {
      apiAbort?.abort();
    },

    dismissLive() {
      if (get().live?.status !== 'running') set({ live: null });
    },

    async discardJob(jobId) {
      await lib.deleteJob(jobId);
      if (get().handoffJobId === jobId) set({ handoffJobId: null });
      await refreshJobs();
    },

    async editOutput(id, content) {
      await lib.editOutput(id, content);
      await refreshJobs();
    },
    async restoreOutputVersion(id, index) {
      await lib.restoreVersion(id, index);
      await refreshJobs();
      get().toast('success', `Restored version ${index + 1}.`);
    },
    async deleteOutput(id) {
      await lib.deleteOutput(id);
      await refreshJobs();
    },

    async deleteDocument(id) {
      await lib.deleteDocument(id);
      if (get().doc?.id === id) get().closeDoc();
      set({ libraryVersion: get().libraryVersion + 1, pending: await lib.pendingJobs() });
      get().toast('success', 'Document and its outputs deleted.');
    },

    async exportDocMarkdown(id) {
      const doc = await lib.getDocument(id);
      if (!doc) return;
      const outs = await lib.listOutputs(id);
      downloadText(documentToMarkdown(doc, outs, { includeSource: true }), safeFileName(doc.title, 'md'), 'text/markdown');
    },

    async exportBackup() {
      const backup = await createBackup(lib, get().settings);
      const stamp = new Date().toISOString().slice(0, 10);
      downloadText(JSON.stringify(backup, null, 2), `insightflow-backup-${stamp}.json`, 'application/json');
      get().toast('success', `Backup exported: ${backup.documents.length} documents, ${backup.outputs.length} outputs.`);
    },

    async restoreBackupFile(file, mode) {
      try {
        const data = validateBackup(JSON.parse(await file.text()));
        const summary = await restoreBackup(lib, data, mode);
        if (data.settings) {
          const { mergeSettings } = await import('../core/settings');
          await get().updateSettings(mergeSettings({ ...get().settings, ...data.settings }));
        }
        set({ libraryVersion: get().libraryVersion + 1 });
        await refreshJobs();
        get().toast('success', `Restored ${summary.documents} documents, ${summary.outputs} outputs and ${summary.jobs} jobs${summary.skipped ? ` (kept ${summary.skipped} newer local item${summary.skipped === 1 ? '' : 's'})` : ''}.`);
        return summary;
      } catch (e) {
        get().toast('error', e instanceof SyntaxError ? 'That file is not valid JSON.' : errorMessage(e));
        return null;
      }
    },

    async wipeAll() {
      get().cancelApiRun();
      await lib.wipe();
      await clearApiKeys();
      set({ apiKeys: {}, live: null });
      get().closeDoc();
      set({ pending: [], libraryVersion: get().libraryVersion + 1 });
      get().toast('success', 'All local InsightFlow data was deleted.');
    },

    refresh: refreshJobs,
  };
});

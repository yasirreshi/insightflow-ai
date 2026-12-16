import { browser } from 'wxt/browser';
import type { ApiProviderId, ExtractedContent, HandoffProviderId, Settings } from '../../core/types';
import type { ExtractMode } from '../../core/extraction/extract';
import { mergeSettings } from '../../core/settings';
import { PROVIDERS } from '../../core/providers/providers';

/** Platform wrappers: every Chrome API the side panel uses lives here. */

export interface TargetTab {
  id: number;
  windowId: number;
  url?: string;
  title?: string;
}

/** Tests open the panel as a tab and pass ?tab=<id>; normally it is the active tab of this window. */
export async function getTargetTab(override?: number): Promise<TargetTab | null> {
  if (override) {
    const t = await browser.tabs.get(override).catch(() => null);
    return t?.id ? { id: t.id, windowId: t.windowId, url: t.url, title: t.title } : null;
  }
  const [t] = await browser.tabs.query({ active: true, currentWindow: true });
  return t?.id ? { id: t.id, windowId: t.windowId, url: t.url, title: t.title } : null;
}

export async function currentWindowId(): Promise<number | undefined> {
  return (await browser.windows.getCurrent().catch(() => undefined))?.id;
}

export class AccessError extends Error {
  constructor(
    message: string,
    readonly restricted: boolean,
  ) {
    super(message);
  }
}

function friendlyError(e: unknown): AccessError {
  const msg = e instanceof Error ? e.message : String(e);
  if (/cannot be scripted|chrome:\/\/|edge:\/\/|webstore|extensions gallery|chrome-extension:|devtools/i.test(msg)) {
    return new AccessError('Chrome does not allow extensions to read this kind of page (browser settings, the Web Store, or other extensions). Open an article, post or PDF instead.', true);
  }
  if (/permission|cannot access|host/i.test(msg)) {
    return new AccessError('InsightFlow needs your go-ahead to read this tab: with the page showing, click the InsightFlow icon in Chrome’s toolbar (that allows this tab only). Can’t see the icon? Open the puzzle-piece menu and pin InsightFlow. Alt+Shift+I or right-click → “Analyse this page with InsightFlow” work too, or use “Paste text”.', false);
  }
  if (/no tab|frame with id 0 was removed|tab was closed/i.test(msg)) return new AccessError('That tab is no longer available.', false);
  return new AccessError(`Could not read the page: ${msg}`, false);
}

/** Inject the extractor into the tab and run it. Requires activeTab (user gesture) or a granted origin. */
export async function extractTab(tabId: number, mode: ExtractMode): Promise<ExtractedContent> {
  try {
    await browser.scripting.executeScript({ target: { tabId }, files: ['/extractor.js'] });
    const [res] = await browser.scripting.executeScript({
      target: { tabId },
      func: (m: ExtractMode) => {
        const fn = (globalThis as Record<string, unknown>).__insightflowExtract as ((m: ExtractMode) => unknown) | undefined;
        return fn ? fn(m) : { ok: false, error: 'Extractor not loaded' };
      },
      args: [mode],
    });
    const out = res?.result as { ok: boolean; content?: ExtractedContent; error?: string } | undefined;
    if (!out) throw new Error('The page returned no result.');
    if (!out.ok || !out.content) throw new Error(out.error ?? 'Extraction failed.');
    return out.content;
  } catch (e) {
    if (e instanceof AccessError) throw e;
    throw friendlyError(e);
  }
}

/** Open the provider's normal website in a new tab. Nothing is injected into it. */
export async function openProvider(provider: HandoffProviderId): Promise<void> {
  await browser.tabs.create({ url: PROVIDERS[provider].url, active: true });
}

export async function loadSettings(): Promise<Settings> {
  const { settings } = await browser.storage.local.get('settings');
  return mergeSettings(settings);
}

export async function saveSettings(s: Settings): Promise<void> {
  await browser.storage.local.set({ settings: s });
}

// ---- API keys (S2). Kept apart from settings so they never end up in a backup file, and in
// storage.local (this device only), never storage.sync. See DECISIONS D-28.
export type ApiKeys = Partial<Record<ApiProviderId, string>>;

export async function loadApiKeys(): Promise<ApiKeys> {
  const { apiKeys } = (await browser.storage.local.get('apiKeys')) as { apiKeys?: ApiKeys };
  const out: ApiKeys = {};
  for (const id of ['gemini-flash', 'claude-haiku'] as ApiProviderId[]) {
    const k = apiKeys?.[id];
    if (typeof k === 'string' && k.trim()) out[id] = k.trim();
  }
  return out;
}

export async function saveApiKeys(keys: ApiKeys): Promise<void> {
  const clean: ApiKeys = {};
  for (const [id, k] of Object.entries(keys) as [ApiProviderId, string | undefined][]) if (k?.trim()) clean[id] = k.trim();
  await browser.storage.local.set({ apiKeys: clean });
}

export async function clearApiKeys(): Promise<void> {
  await browser.storage.local.remove('apiKeys');
}

// ---- pending captures from the toolbar button / shortcut / context menu
export interface PendingCapture {
  tabId: number;
  windowId: number;
  mode: ExtractMode;
  url?: string;
  at: number;
}

export async function takePendingCapture(windowId: number | undefined): Promise<PendingCapture | null> {
  const { pendingCapture } = (await browser.storage.session.get('pendingCapture')) as { pendingCapture?: PendingCapture };
  if (!pendingCapture) return null;
  if (windowId !== undefined && pendingCapture.windowId !== windowId) return null;
  await browser.storage.session.remove('pendingCapture');
  return Date.now() - pendingCapture.at < 120_000 ? pendingCapture : null;
}

export function onPendingCapture(cb: () => void): () => void {
  const listener = (changes: Record<string, unknown>, area: string) => {
    if (area === 'session' && 'pendingCapture' in changes) cb();
  };
  browser.storage.onChanged.addListener(listener);
  return () => browser.storage.onChanged.removeListener(listener);
}

// ---- optional per-origin host access (online PDFs)
export function originPattern(url: string): string | null {
  try {
    const u = new URL(url);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    return `${u.protocol}//${u.host}/*`;
  } catch {
    return null;
  }
}

export async function hasOrigin(url: string): Promise<boolean> {
  const p = originPattern(url);
  return p ? browser.permissions.contains({ origins: [p] }) : false;
}

/** Must be called from a click handler (user gesture). */
export async function requestOrigin(url: string): Promise<boolean> {
  const p = originPattern(url);
  if (!p) return false;
  return browser.permissions.request({ origins: [p] });
}

export async function grantedOrigins(): Promise<string[]> {
  const all = await browser.permissions.getAll();
  // Hosts declared in the manifest (only the e2e test build has any) are not user grants.
  const required = new Set(browser.runtime.getManifest().host_permissions ?? []);
  return (all.origins ?? []).filter((o) => !required.has(o));
}

export async function revokeOrigin(pattern: string): Promise<boolean> {
  return browser.permissions.remove({ origins: [pattern] });
}

export function extensionVersion(): string {
  return browser.runtime.getManifest().version;
}

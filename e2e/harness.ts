import { chromium, expect, type BrowserContext, type Page, type Worker } from '@playwright/test';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mockResponse, vendorOfPath, wireOf, type MockAnswer, type MockRequest } from '../tests/support/mockApi';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const EXT_DIR = join(ROOT, '.output', 'chrome-mv3-e2e');
/** The production build, as users install it (no host permissions). */
export const PROD_EXT_DIR = join(ROOT, '.output', 'chrome-mv3');
export const SITE = 'http://localhost:4517';
export const FIXTURES = join(ROOT, 'tests', 'fixtures');

/** Hosts that must never be reached for real. Routes below answer them locally; DNS rules are a backstop. */
const BLOCKED_HOSTS = ['chatgpt.com', '*.chatgpt.com', 'chat.openai.com', 'claude.ai', '*.claude.ai', 'www.linkedin.com', 'x.com', 'www.reddit.com'];
/** The model APIs (Session 2). Tests answer them with `mockApis`; only the recorded demo may reach them for real. */
export const API_HOSTS = ['api.anthropic.com', 'generativelanguage.googleapis.com'];

/** Pages served under real-looking social URLs (served from local fixtures; the real sites are never contacted). */
export const SOCIAL_FIXTURES: Record<string, string> = {
  'https://www.linkedin.com/posts/jordan-okafor_cloud-costs-activity-7300000000000000001': 'site/linkedin.html',
  'https://x.com/danaruiz_dev/status/1890000000000000001': 'site/x.html',
  'https://x.com/someone/status/1': 'site/x-unknown.html',
  'https://www.reddit.com/r/programming/comments/abc/is_rust_worth_it/': 'site/reddit.html',
};

export interface Harness {
  context: BrowserContext;
  sw: Worker;
  extensionId: string;
  userDataDir: string;
  /** Every URL requested on a provider host that Playwright intercepted (answered by the local stub). */
  providerRequests: string[];
  /** Remote-debugging port, when launched with `debugPort` (needed to reach the real side panel). */
  debugPort?: number;
}

export async function freePort(): Promise<number> {
  const net = await import('node:net');
  return new Promise((res, rej) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const port = (srv.address() as { port: number }).port;
      srv.close(() => res(port));
    });
    srv.on('error', rej);
  });
}

export function newProfileDir(): string {
  return mkdtempSync(join(tmpdir(), 'insightflow-e2e-'));
}

export async function launch(
  userDataDir = newProfileDir(),
  opts: { colorScheme?: 'light' | 'dark'; debugPort?: number; window?: { width: number; height: number }; extDir?: string; deviceScaleFactor?: number; realApi?: boolean } = {},
): Promise<Harness> {
  const ext = opts.extDir ?? EXT_DIR;
  const blocked = opts.realApi ? BLOCKED_HOSTS : [...BLOCKED_HOSTS, ...API_HOSTS];
  const context = await chromium.launchPersistentContext(userDataDir, {
    channel: 'chromium',
    headless: !process.env.HEADED,
    colorScheme: opts.colorScheme ?? 'light',
    acceptDownloads: true,
    ...(opts.window ? { viewport: null } : {}),
    ...(opts.deviceScaleFactor ? { deviceScaleFactor: opts.deviceScaleFactor } : {}),
    args: [
      `--disable-extensions-except=${ext}`,
      `--load-extension=${ext}`,
      `--host-resolver-rules=${blocked.map((h) => `MAP ${h} ~NOTFOUND`).join(', ')}`,
      ...(opts.debugPort ? [`--remote-debugging-port=${opts.debugPort}`] : []),
      ...(opts.window ? [`--window-size=${opts.window.width},${opts.window.height}`] : []),
    ],
  });
  const providerRequests: string[] = [];
  const stub = (name: string) => `<!doctype html><html><head><title>${name} (local test stub)</title></head><body><h1 data-testid="stub">${name} stub</h1><p>InsightFlow e2e: the real site is never contacted.</p></body></html>`;
  await context.route(/^https:\/\/(chatgpt\.com|[^/]*\.chatgpt\.com|chat\.openai\.com)\//, (route) => {
    providerRequests.push(route.request().url());
    return route.fulfill({ status: 200, contentType: 'text/html', body: stub('ChatGPT') });
  });
  await context.route(/^https:\/\/([^/]*\.)?claude\.ai\//, (route) => {
    providerRequests.push(route.request().url());
    return route.fulfill({ status: 200, contentType: 'text/html', body: stub('Claude') });
  });
  await context.route(/^https:\/\/(www\.linkedin\.com|x\.com|www\.reddit\.com)\//, (route) => {
    const file = SOCIAL_FIXTURES[route.request().url()];
    if (!file || route.request().resourceType() !== 'document') return route.fulfill({ status: 404, body: '' });
    return route.fulfill({ status: 200, contentType: 'text/html', body: readFileSync(join(FIXTURES, file), 'utf8') });
  });
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  let [sw] = context.serviceWorkers();
  sw ??= await context.waitForEvent('serviceworker');
  const extensionId = new URL(sw.url()).host;
  return { context, sw, extensionId, userDataDir, providerRequests, debugPort: opts.debugPort };
}

/** Look up the Chrome tab id of a page (the e2e build has host access to the fixture hosts). */
export async function tabIdOf(h: Harness, page: Page): Promise<number> {
  const url = page.url();
  const id = await h.sw.evaluate(async (u) => {
    // Several tabs may show the same URL; the newest one (highest id) is the page just opened.
    const ids = (await chrome.tabs.query({})).filter((t) => t.url === u && t.id !== undefined).map((t) => t.id!);
    return ids.length ? Math.max(...ids) : null;
  }, url);
  if (!id) throw new Error(`No tab found for ${url}`);
  return id;
}

/**
 * Open the side panel UI as a normal tab, pointed at a target tab. Chrome's side panel cannot be
 * driven by Playwright directly; this loads the exact same page (sidepanel.html) at side-panel widths.
 */
export async function openPanel(h: Harness, target?: Page, width = 400): Promise<Page> {
  const tabId = target ? await tabIdOf(h, target) : undefined;
  const panel = await h.context.newPage();
  await panel.setViewportSize({ width, height: 900 });
  await panel.goto(`chrome-extension://${h.extensionId}/sidepanel.html${tabId ? `?tab=${tabId}` : ''}`);
  await expect(panel.getByText('Loading InsightFlow…')).toHaveCount(0);
  return panel;
}

/** The panel reopens the last document; reveal the source buttons ("New source") when one is open. */
export async function showSourcePicker(panel: Page): Promise<void> {
  await expect.poll(async () => (await panel.getByTestId('extract-page').isVisible()) || (await panel.getByTestId('doc-title').isVisible())).toBe(true);
  if (await panel.getByTestId('doc-title').isVisible()) await panel.getByTestId('change-source').click();
  await expect(panel.getByTestId('extract-page')).toBeVisible();
}

export async function openSite(h: Harness, path: string): Promise<Page> {
  const page = await h.context.newPage();
  await page.goto(path.startsWith('http') ? path : `${SITE}/${path}`);
  return page;
}

export async function readClipboard(panel: Page): Promise<string> {
  await panel.bringToFront();
  return panel.evaluate(() => navigator.clipboard.readText());
}

export async function writeClipboard(panel: Page, text: string): Promise<void> {
  await panel.bringToFront();
  await panel.evaluate((t) => navigator.clipboard.writeText(t), text);
}

export function reply(name: string, jobId: string, extra: Record<string, string> = {}): string {
  let t = readFileSync(join(FIXTURES, 'responses', name), 'utf8').replaceAll('{{JOB}}', jobId);
  for (const [k, v] of Object.entries(extra)) t = t.replaceAll(`{{${k}}}`, v);
  return t;
}

/** The job id shown in the hand-off sheet. */
export async function handoffJobId(panel: Page): Promise<string> {
  const badge = panel.getByTestId('handoff').getByTitle('Job ID — the reply must contain it');
  const id = (await badge.textContent())?.trim() ?? '';
  expect(id).toMatch(/^IF-[A-Z0-9]{6}$/);
  return id;
}

export async function chooseProvider(panel: Page, name: 'ChatGPT' | 'Claude'): Promise<void> {
  await panel.getByRole('radiogroup', { name: 'AI provider' }).getByRole('radio', { name }).click();
  await expect(panel.getByRole('radiogroup', { name: 'AI provider' }).getByRole('radio', { name })).toHaveAttribute('aria-checked', 'true');
}

export async function extractArticle(h: Harness, path = 'article.html', width = 400): Promise<{ site: Page; panel: Page }> {
  const site = await openSite(h, path);
  const panel = await openPanel(h, site, width);
  await showSourcePicker(panel);
  await panel.getByTestId('extract-page').click();
  await expect(panel.getByTestId('doc-title')).toContainText('Retrieval-Augmented');
  return { site, panel };
}

/**
 * URLs of every page target in the browser, read through CDP. Tabs opened by the extension
 * (chrome.tabs.create) are listed here with the URL Chrome navigated them to.
 */
export async function pageTargetUrls(h: Harness, via: Page): Promise<string[]> {
  const cdp = await h.context.newCDPSession(via);
  try {
    const { targetInfos } = (await cdp.send('Target.getTargets')) as { targetInfos: { type: string; url: string }[] };
    return targetInfos.filter((t) => t.type === 'page').map((t) => t.url);
  } finally {
    await cdp.detach().catch(() => undefined);
  }
}

/** Wait until a tab whose URL starts with `prefix` exists. */
export async function expectTabOpened(h: Harness, via: Page, prefix: string): Promise<void> {
  await expect.poll(async () => (await pageTargetUrls(h, via)).some((u) => u.startsWith(prefix)), { timeout: 10_000 }).toBe(true);
}

// ---------------------------------------------------------------------------------------------
// Real Chrome side panel. Playwright does not attach to side-panel targets, so the tests talk to
// it over the DevTools protocol: trusted mouse/keyboard input, evaluation and screenshots.
// ---------------------------------------------------------------------------------------------

interface TargetInfo {
  id: string;
  type: string;
  url: string;
  webSocketDebuggerUrl: string;
}

export class CdpTarget {
  private seq = 0;
  private constructor(
    private ws: WebSocket,
    readonly info: TargetInfo,
  ) {}

  static async connect(port: number, pick: (t: TargetInfo) => boolean, timeout = 10_000): Promise<CdpTarget> {
    const end = Date.now() + timeout;
    for (;;) {
      const list = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()) as TargetInfo[];
      const t = list.find(pick);
      if (t) {
        const ws = new WebSocket(t.webSocketDebuggerUrl);
        await new Promise((r, j) => {
          ws.addEventListener('open', r, { once: true });
          ws.addEventListener('error', j, { once: true });
        });
        return new CdpTarget(ws, t);
      }
      if (Date.now() > end) throw new Error('Target not found: ' + JSON.stringify(list.map((x) => x.url)));
      await new Promise((r) => setTimeout(r, 200));
    }
  }

  send<T = any>(method: string, params: Record<string, unknown> = {}): Promise<T> {
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      const on = (ev: MessageEvent) => {
        const m = JSON.parse(String(ev.data));
        if (m.id !== id) return;
        this.ws.removeEventListener('message', on);
        if (m.error) reject(new Error(`${method}: ${m.error.message}`));
        else resolve(m.result as T);
      };
      this.ws.addEventListener('message', on);
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async evaluate<T = unknown>(expression: string): Promise<T> {
    const r = await this.send<{ result: { value: T }; exceptionDetails?: { text: string; exception?: { description?: string } } }>('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value;
  }

  async waitFor(expression: string, timeout = 15_000): Promise<void> {
    const end = Date.now() + timeout;
    while (!(await this.evaluate<boolean>(`!!(${expression})`))) {
      if (Date.now() > end) throw new Error(`Timed out waiting for: ${expression}`);
      await new Promise((r) => setTimeout(r, 150));
    }
  }

  async text(selector: string): Promise<string> {
    return this.evaluate<string>(`document.querySelector(${JSON.stringify(selector)})?.textContent ?? ''`);
  }

  /** A real (trusted) mouse click at the element's centre, as a user would make. */
  async click(selector: string): Promise<void> {
    await this.waitFor(`document.querySelector(${JSON.stringify(selector)})`);
    const box = await this.evaluate<{ x: number; y: number }>(`(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      el.scrollIntoView({ block: 'center' });
      const r = el.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    })()`);
    for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased'] as const) {
      await this.send('Input.dispatchMouseEvent', { type, x: box.x, y: box.y, button: 'left', clickCount: type === 'mouseMoved' ? 0 : 1 });
    }
  }

  /** Focus a field with a click, then insert text as if typed/pasted (fires React's input events). */
  async insertText(selector: string, text: string): Promise<void> {
    await this.click(selector);
    await this.send('Input.insertText', { text });
  }

  /** Wait for pending style changes and for every CSS transition or animation to finish. */
  async settle(): Promise<void> {
    await this.evaluate(
      `new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
        .then(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))))
        .then(() => true)`,
    );
  }

  async screenshot(file: string): Promise<void> {
    // Tabs and buttons animate colour changes (transition-colors): capture the settled state, not a frame mid-transition.
    await this.settle();
    const { data } = await this.send<{ data: string }>('Page.captureScreenshot', { format: 'png' });
    const { writeFileSync, mkdirSync } = await import('node:fs');
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, Buffer.from(data, 'base64'));
  }

  async colorScheme(scheme: 'light' | 'dark'): Promise<void> {
    await this.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] });
    // Let the new scheme apply fully before anyone reads computed styles or takes a screenshot.
    await this.settle();
  }

  close(): void {
    this.ws.close();
  }
}

/**
 * Open Chrome's real side panel for the window that shows `site`. sidePanel.open() needs a user
 * gesture, so a trusted Playwright click on a button inside an extension page triggers it, exactly
 * as the toolbar button does in normal use.
 */
export async function openRealSidePanel(h: Harness, site: Page): Promise<CdpTarget> {
  if (!h.debugPort) throw new Error('launch({ debugPort }) is required for the real side panel');
  const tabId = await tabIdOf(h, site);
  const opener = await h.context.newPage();
  await opener.goto(`chrome-extension://${h.extensionId}/sidepanel.html?opener=1`);
  await opener.evaluate((id) => {
    const b = document.createElement('button');
    b.id = 'e2e-open-side-panel';
    b.textContent = 'open side panel';
    b.style.cssText = 'position:fixed;top:0;left:0;z-index:2147483647';
    b.onclick = async () => {
      const t = await chrome.tabs.get(id);
      await chrome.sidePanel.open({ windowId: t.windowId });
      b.dataset.done = '1';
    };
    document.body.prepend(b);
  }, tabId);
  await opener.click('#e2e-open-side-panel');
  await expect(opener.locator('#e2e-open-side-panel')).toHaveAttribute('data-done', '1');
  await opener.close();
  await site.bringToFront();
  const panel = await CdpTarget.connect(h.debugPort, (t) => t.type === 'page' && /\/sidepanel\.html$/.test(t.url));
  // The panel is attached before Chrome lays it out; wait until it has a real size and the app rendered.
  await panel.waitFor(`innerWidth > 0 && innerHeight > 0 && document.querySelector('header')`);
  return panel;
}

// ---------------------------------------------------------------------------------------------
// Session 2: the Claude and Gemini APIs, answered in the browser by Playwright routes. Replies use
// each vendor's real streaming wire format (tests/support/mockApi.ts), so the official SDKs inside
// the extension parse them exactly as they would a real response.
// ---------------------------------------------------------------------------------------------

export interface ApiMock {
  requests: MockRequest[];
}

const API_ROUTE = /^https:\/\/(api\.anthropic\.com|generativelanguage\.googleapis\.com)\//;

/** Answer every Claude / Gemini API call with `answer(request)` (default: a valid reply). */
export async function mockApis(h: Harness, answer: (req: MockRequest) => MockAnswer = () => ({}), opts: { delayMs?: number } = {}): Promise<ApiMock> {
  const requests: MockRequest[] = [];
  await h.context.route(API_ROUTE, async (route) => {
    const req = route.request();
    const cors = {
      'access-control-allow-origin': '*',
      'access-control-allow-methods': 'POST, OPTIONS',
      'access-control-allow-headers': (await req.headerValue('access-control-request-headers')) ?? '*',
      'access-control-expose-headers': '*',
    };
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors, body: '' });
    const url = new URL(req.url());
    const vendor = vendorOfPath(url.pathname);
    if (!vendor) return route.fulfill({ status: 404, headers: cors, body: '' });
    const body = JSON.parse(req.postData() ?? '{}') as Record<string, unknown>;
    const r: MockRequest = { vendor, path: url.pathname + url.search, headers: await req.allHeaders(), body, wire: wireOf(vendor, body), n: requests.length + 1 };
    requests.push(r);
    const out = mockResponse(r, answer(r));
    if (opts.delayMs) await new Promise((res) => setTimeout(res, opts.delayMs));
    return route.fulfill({ status: out.status, headers: { ...cors, 'content-type': out.contentType }, body: out.body });
  });
  return { requests };
}

/** Store API keys the way Settings does (chrome.storage.local, outside the library and backups). */
export async function setApiKeys(h: Harness, keys: Partial<Record<'gemini-flash' | 'claude-haiku', string>>): Promise<void> {
  await h.sw.evaluate((k) => chrome.storage.local.set({ apiKeys: k }), keys);
}

export async function chooseApiModel(panel: Page, name: 'Gemini Flash' | 'Claude Haiku'): Promise<void> {
  const group = panel.getByRole('radiogroup', { name: 'API model' });
  await group.getByRole('radio', { name }).click();
  await expect(group.getByRole('radio', { name })).toHaveAttribute('aria-checked', 'true');
}

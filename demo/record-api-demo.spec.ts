import { test, expect, type Locator, type Page } from '@playwright/test';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT, chooseApiModel, launch, mockApis, openPanel, openSite, setApiKeys, showSourcePicker } from '../e2e/harness';
import { API_MODELS, modelName } from '../src/core/llm/models';
import { buildTaskSchema, type JsonSchema } from '../src/core/llm/schema';
import { taskSections } from '../src/core/prompts/tasks';

/**
 * Records the Session 2 demo video (docs/demo/s2-api-demo.mp4), one chapter per requirement of the
 * assignment, with the requirement list on screen the whole time:
 *
 *   1. Gemini Flash through the Gemini API (key, SDK, model)
 *   2. The reply streams in (real time; very short streams slowed down, long ones sped up, said in the caption)
 *   3. JSON that follows a schema
 *   4. Every reply is validated
 *   5. A failed reply is retried once, with the error message
 *   6. A second model, and the benchmark table (RESULTS.md)
 *
 * It drives the real extension, takes screenshots of the side panel several times a second while a
 * reply streams, composites them with explainer cards in demo/compositor-s2.html, and encodes with
 * ffmpeg. The model calls are real. Chapter 5's failure is triggered with the panel's own "Test the
 * retry" switch (one section is removed from the first reply before validation); the retry, with
 * the error message, goes to the real API. The video says so.
 *
 *   npm run demo:api                     needs GEMINI_API_KEY (environment or .env.local)
 *   DEMO_FIRST_MODEL=gemini-3.8-flash    another first model from the panel's Model menu (default gemini-3.6-flash)
 *   DEMO_SECOND_MODEL=…                  the second model (default gemini-3.5-flash-lite)
 *   DEMO_DRY_RUN=1 npm run demo:api      simulated answers, written to test-results/s2-demo-dry-run (layout check only)
 */

const DRY = !!process.env.DEMO_DRY_RUN;
const ENV_FILE = join(ROOT, '.env.local');
if (existsSync(ENV_FILE)) process.loadEnvFile(ENV_FILE);
const GEMINI_KEY = (process.env.GEMINI_API_KEY ?? process.env.GOOGLE_API_KEY ?? '').trim();
const FIRST_MODEL = process.env.DEMO_FIRST_MODEL ?? API_MODELS['gemini-flash'].defaultModel;
const SECOND_MODEL = process.env.DEMO_SECOND_MODEL ?? 'gemini-3.5-flash-lite';
const FIRST = modelName('gemini-flash', FIRST_MODEL);
const SECOND = modelName('gemini-flash', SECOND_MODEL);

const OUT_DIR = DRY ? join(ROOT, 'test-results', 's2-demo-dry-run') : join(ROOT, 'docs', 'demo');
const VIDEO = join(OUT_DIR, 's2-api-demo.mp4');
const FPS = 30;
const FFMPEG = process.env.FFMPEG ?? 'ffmpeg';

// Must match the layout in compositor-s2.html.
const LEFT = { w: 1080, h: 780 };
const PANEL = { x: 1160, y: 100, w: 720, h: 960 };
const PANEL_CSS = { width: 450, height: 600 }; // drawn at 1.6×
const PS = PANEL.w / PANEL_CSS.width;
const HEADER = 49; // the panel's sticky header

/** Longest time a stream is shown; longer streams are sped up, and the caption says by how much. */
const MAX_STREAM_S = { first: 12, retry: 5, second: 8 };
/** Shortest time a stream is shown; shorter streams are slowed down, and the caption says by how much. */
const MIN_STREAM_S = 3.5;
/** Longest time the wait for the first token is shown; longer waits are shortened, and the caption says so. */
const WAIT_SHOWN_S = 2.2;
/** How long a wait of `s` seconds is shown: as it was, or shortened to WAIT_SHOWN_S (at least 0.8 s, to be readable). */
const waitShown = (s: number) => Math.max(0.8, Math.min(WAIT_SHOWN_S, s));
/** ", shortened" when the wait is shown shorter than it was. */
const shortened = (s: number) => (s > waitShown(s) + 0.3 ? ', shortened' : '');
/** How a stream was shown, for its caption. */
const speedNote = (speed: number) => (speed > 1.05 ? `shown ${speed.toFixed(1)}× faster` : speed < 0.95 ? `shown ${(1 / speed).toFixed(1)}× slower so it can be seen arriving` : 'shown in real time');

interface Pt { x: number; y: number }
interface Box { x: number; y: number; w: number; h: number }
interface Seg {
  kind: 'full' | 'app';
  dur: number;
  chapter?: string;
  full?: string;
  left?: string;
  panel?: string;
  caption?: string;
  step?: number;
  click?: Pt;
  hover?: Pt;
  highlight?: Box;
  /** No cross-fade into this segment (streaming frames). */
  cut?: boolean;
}
interface Frame { key: string; t: number; status: string; raw: string; attempt: number; phase: 'wait' | 'stream' }
interface RunInfo { scene: string; model: string; status: string; metrics: string; restarts: number; streamSeconds: number; waitSeconds: number; chars: number }

test.setTimeout(40 * 60_000);

test('record the Session 2 API demo video', async () => {
  if (!DRY && !GEMINI_KEY) {
    throw new Error('Set GEMINI_API_KEY (environment or .env.local) to record with the real API, or DEMO_DRY_RUN=1 for a layout check.');
  }
  mkdirSync(OUT_DIR, { recursive: true });
  const images: Record<string, string> = {};
  const segs: Seg[] = [];
  const runs: RunInfo[] = [];
  const h = await launch(undefined, { deviceScaleFactor: 2, realApi: !DRY });
  try {
    if (DRY) await mockApis(h, () => ({}), { delayMs: 1500 });
    await setApiKeys(h, { 'gemini-flash': DRY ? 'dry-run-key' : GEMINI_KEY });

    const site = await openSite(h, 'article.html');
    await site.setViewportSize({ width: LEFT.w, height: LEFT.h });
    images.article = await shot(site);
    const panel = await openPanel(h, site, PANEL_CSS.width);
    await panel.setViewportSize(PANEL_CSS);

    /* ---- Explainer cards: rendered from HTML in a separate page ---- */
    const cards = await h.context.newPage();
    const card = async (key: string, body: string, size: { width: number; height: number } = { width: LEFT.w, height: LEFT.h }) => {
      await cards.setViewportSize(size);
      await cards.setContent(cardPage(body, size));
      images[key] = await shot(cards);
      return key;
    };

    /** Wait for layout and finite transitions (the pulsing "live" dots never finish). */
    const settle = async () => {
      await panel.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
      await panel.evaluate(() =>
        Promise.all(document.getAnimations().filter((a) => a.effect?.getTiming().iterations !== Infinity).map((a) => a.finished.catch(() => undefined))).then(() => undefined),
      );
    };
    const snap = async (key: string) => {
      await panel.mouse.move(PANEL_CSS.width - 1, HEADER + 6); // no hover styles in the screenshots
      await settle();
      images[key] = await shot(panel);
      return key;
    };
    const dismissToasts = async () => {
      const buttons = panel.getByRole('button', { name: 'Dismiss' });
      await expect(async () => {
        for (const b of await buttons.all()) await b.click({ timeout: 1000 }).catch(() => undefined);
        await expect(buttons).toHaveCount(0, { timeout: 500 });
      }).toPass({ timeout: 15_000 });
    };
    const pt = async (loc: Locator): Promise<Pt | undefined> => {
      const b = await loc.boundingBox();
      if (!b) return undefined;
      const cx = b.x + b.width / 2, cy = b.y + b.height / 2;
      if (cx < 0 || cy < 0 || cx > PANEL_CSS.width || cy > PANEL_CSS.height) return undefined;
      return { x: PANEL.x + cx * PS, y: PANEL.y + cy * PS };
    };
    const box = async (...locs: Locator[]): Promise<Box | undefined> => {
      const bs = (await Promise.all(locs.map((l) => l.boundingBox()))).filter((b): b is NonNullable<typeof b> => b !== null);
      if (!bs.length) return undefined;
      const x0 = Math.max(4, Math.min(...bs.map((b) => b.x)));
      const y0 = Math.max(HEADER + 2, Math.min(...bs.map((b) => b.y)));
      const x1 = Math.min(PANEL_CSS.width - 4, Math.max(...bs.map((b) => b.x + b.width)));
      const y1 = Math.min(PANEL_CSS.height - 4, Math.max(...bs.map((b) => b.y + b.height)));
      if (x1 <= x0 || y1 <= y0) return undefined;
      return { x: PANEL.x + x0 * PS, y: PANEL.y + y0 * PS, w: (x1 - x0) * PS, h: (y1 - y0) * PS };
    };
    const scrollTo = (loc: Locator, offset = 8) => loc.evaluate((el, o) => {
      el.scrollIntoView({ block: 'start' });
      window.scrollBy(0, -(o as number));
    }, HEADER + offset);
    const toTop = () => panel.evaluate(() => window.scrollTo(0, 0));
    const toResults = () => panel.evaluate(() => document.getElementById('results')?.scrollIntoView({ block: 'start' }));
    const app = (s: Omit<Seg, 'kind'>) => segs.push({ kind: 'app', ...s });
    const live = panel.getByTestId('api-run');
    const status = panel.getByTestId('live-status');
    const quick = panel.getByTestId('task-quick');
    const menu = panel.getByTestId('api-model-select');
    const retrySwitch = panel.getByTestId('retry-test');

    /** Screenshots (and the streamed text) while a reply arrives, a few per second. */
    const capture = async (prefix: string) => {
      await expect(live).toBeVisible();
      const frames: Frame[] = [];
      const t0 = Date.now();
      for (let i = 0; ; i++) {
        const s = (await status.textContent()) ?? '';
        if (!/waiting for the first token|streaming…/i.test(s)) break;
        const phase = /streaming…/i.test(s) ? 'stream' : 'wait';
        const attempt = /Retrying/.test(s) ? 2 : 1;
        if (Date.now() - t0 > 10 * 60_000) throw new Error(`${prefix}: no answer after 10 minutes`);
        // The video uses at most the first two frames of each wait for the first token (the retry
        // scene holds one and shows the other), so later wait frames are not taken.
        const [p2, p1] = frames.slice(-2);
        if (phase === 'wait' && [p1, p2].every((f) => f?.phase === 'wait' && f.attempt === attempt)) {
          await panel.waitForTimeout(250);
          continue;
        }
        await scrollTo(live);
        // Read the text just before the screenshot, so the magnifier and the panel are as close as
        // possible (a chunk can still arrive while the screenshot is taken).
        const raw = ((await panel.getByTestId('live-raw').textContent().catch(() => '')) ?? '').replace(/▌$/, '');
        const t = (Date.now() - t0) / 1000;
        frames.push({ key: await snap(`${prefix}-${i}`), t, status: s, raw, attempt, phase });
        if (phase === 'wait') await panel.waitForTimeout(100); // while streaming, capture as fast as screenshots allow
      }
      return { frames, seconds: (Date.now() - t0) / 1000 };
    };
    /**
     * Start a run and capture it. If the API was busy (503), rate-limited (429) or unreachable (network error), close the panel,
     * wait, and start the same run again. Only the completed run is shown; the refused requests stay
     * under Past requests, and the restarts are recorded in s2-recording.json and the description.
     */
    const runLive = async (prefix: string, start: () => Promise<void>) => {
      for (let restarts = 0; ; restarts++) {
        await start();
        const cap = await capture(restarts ? `${prefix}-restart${restarts}` : prefix);
        const s = (await status.textContent()) ?? '';
        const waits = [30, 60, 90, 180, 300];
        if (restarts >= waits.length || !/busy or unavailable|Rate limit or quota|Network error/.test(s)) return { ...cap, restarts };
        const wait = waits[restarts]!;
        console.log(`${prefix}: ${s.slice(0, 80)}… waiting ${wait} s and starting again`);
        await panel.getByTestId('live-close').click();
        await dismissToasts();
        await panel.waitForTimeout(wait * 1000);
      }
    };
    const metricsText = async () => ((await panel.getByTestId('live-metrics').textContent()) ?? '').trim();
    const finalRaw = async () => ((await panel.getByTestId('live-raw').textContent()) ?? '').replace(/▌$/, '').trim();

    /**
     * Timeline segments for one attempt's frames: the wait for the first token (shortened to
     * WAIT_SHOWN_S when longer), then the stream in real time, or slowed to MIN_STREAM_S / sped up to
     * `maxStream` seconds, which the caption says. `finalText` is the complete reply: the caption
     * counts its characters, because the last frame is usually taken just before the last chunk.
     */
    const streamSegs = async (
      frames: Frame[],
      endT: number,
      o: { step: number; maxStream: number; kicker: string; title: string; model: string; waitCaption: (s: number) => string; streamCaption: (chars: number, s: number, speed: number) => string; waitLeft?: string; finalText?: string },
    ) => {
      const waits = frames.filter((f) => f.phase === 'wait');
      const streams = frames.filter((f) => f.phase === 'stream');
      const firstStreamT = streams[0]?.t ?? endT;
      const waitSeconds = waits.length ? firstStreamT - waits[0]!.t : 0;
      if (waits.length) {
        const left = o.waitLeft ?? (await card(`${waits[0]!.key}-left`, magnifier({ kicker: o.kicker, title: o.title, model: o.model, text: '', prev: '', seconds: waitSeconds, waiting: true })));
        app({ step: o.step, left, panel: waits[0]!.key, dur: waitShown(waitSeconds), caption: o.waitCaption(waitSeconds), cut: false });
      }
      const real = streams.map((f, i) => (i + 1 < streams.length ? streams[i + 1]!.t : endT) - f.t);
      const total = real.reduce((a, b) => a + b, 0);
      const speed = total > o.maxStream ? total / o.maxStream : total > 0 && total < MIN_STREAM_S ? total / MIN_STREAM_S : 1;
      const chars = Array.from(o.finalText ?? streams[streams.length - 1]?.raw ?? '').length;
      let prev = '';
      for (const [i, f] of streams.entries()) {
        const left = await card(`${f.key}-left`, magnifier({ kicker: o.kicker, title: o.title, model: o.model, text: f.raw, prev, seconds: f.t - firstStreamT }));
        prev = f.raw;
        app({ step: o.step, left, panel: f.key, dur: Math.max(1 / FPS, real[i]! / speed), caption: o.streamCaption(chars, total, speed), cut: i > 0 });
      }
      return { waitSeconds, streamSeconds: total, chars };
    };

    /* ================= Intro ================= */
    segs.push({ kind: 'full', full: await card('title', TITLE_CARD, { width: 1920, height: 1080 }), dur: 6, chapter: 'Intro: the assignment' });
    await showSourcePicker(panel);
    await panel.getByTestId('extract-page').click();
    await expect(panel.getByTestId('doc-title')).toContainText('Retrieval-Augmented');
    await dismissToasts();
    app({ step: 0, left: 'article', panel: await snap('doc'), dur: 5, caption: 'A web article is open in Chrome. The InsightFlow side panel (right) has read it.' });

    /* ================= 1. Connect ================= */
    const connect = await card('card-connect', connectCard(FIRST_MODEL));
    await panel.getByTestId('open-settings').click();
    await scrollTo(panel.getByTestId('api-keys-note'), 40);
    app({
      step: 1,
      left: connect,
      panel: await snap('settings-key'),
      dur: 7,
      chapter: '1. Connect to Gemini Flash (key, SDK, model)',
      caption: 'Settings → API models: the Gemini API key (free in Google AI Studio), shown masked. It stays in this browser.',
      highlight: await box(panel.getByTestId('api-key-gemini-flash')),
    });
    await panel.getByTestId('open-settings').click();
    await expect(panel.getByTestId('doc-title')).toBeVisible();
    const apiRow = panel.getByRole('radiogroup', { name: 'API model' });
    await scrollTo(apiRow, 150);
    app({ step: 1, left: connect, panel: await snap('pick-api'), dur: 4, caption: 'In the panel: Send to → API → Gemini Flash.', highlight: await box(apiRow), click: await pt(apiRow.getByRole('radio', { name: 'Gemini Flash' })) });
    await chooseApiModel(panel, 'Gemini Flash');
    if ((await menu.inputValue()) !== FIRST_MODEL) await menu.selectOption(FIRST_MODEL);
    await scrollTo(apiRow, 150);
    app({ step: 1, left: connect, panel: await snap('model-menu'), dur: 5, caption: `The Model menu picks the Gemini model. First: ${FIRST} (${FIRST_MODEL}).`, highlight: await box(menu) });

    /* ================= 2. Streaming ================= */
    await scrollTo(quick, 60);
    app({
      step: 2,
      left: await card('card-stream-intro', magnifier({ kicker: '2 · Streaming', title: 'The reply, as it arrives', model: FIRST_MODEL, text: '', prev: '', seconds: 0, waiting: true, intro: true })),
      panel: await snap('click-quick'),
      dur: 4.5,
      chapter: '2. The reply streams in',
      caption: `One click on “Quick summary” sends the article and the task’s JSON schema to ${FIRST}.`,
      highlight: await box(quick),
      click: await pt(quick),
    });
    const first = await runLive('first', () => quick.click());
    await expect(status).toContainText('Valid JSON', { timeout: 60_000 });
    await dismissToasts();
    const firstRaw = await finalRaw();
    const firstStream = await streamSegs(first.frames, first.seconds, {
      finalText: firstRaw,
      step: 2,
      maxStream: MAX_STREAM_S.first,
      kicker: '2 · Streaming',
      title: 'The reply, as it arrives',
      model: FIRST_MODEL,
      waitCaption: (s) => `Waiting for the first token: ${s.toFixed(1)} s${shortened(s) ? ', shortened here (free-tier requests can wait in Google’s queue)' : ''}.`,
      streamCaption: (chars, s, speed) => `The reply appears while it arrives: ${chars.toLocaleString('en-US')} characters in ${s.toFixed(1)} s, ${speedNote(speed)}.`,
    });
    await scrollTo(live);
    const firstDone = await snap('first-done');
    runs.push({ scene: 'first-quick', model: FIRST_MODEL, status: (await status.textContent()) ?? '', metrics: await metricsText(), restarts: first.restarts, ...firstStream });
    app({
      step: 2,
      left: await card('first-complete', magnifier({ kicker: '2 · Streaming', title: 'The reply, as it arrives', model: FIRST_MODEL, text: firstRaw, prev: firstRaw, seconds: firstStream.streamSeconds, done: true })),
      panel: firstDone,
      dur: 4,
      caption: 'Stream complete. The same text is in the panel’s dark “Raw JSON” box.',
      highlight: await box(panel.getByTestId('live-raw')),
    });

    /* ================= 3. JSON with a schema ================= */
    const schema = buildTaskSchema('quick', taskSections('quick'));
    app({
      step: 3,
      left: await card('card-schema', schemaCard(schema.schema, firstRaw)),
      panel: firstDone,
      dur: 12,
      chapter: '3. JSON that follows a schema',
      caption: 'The request carries this JSON schema (responseJsonSchema). The model must reply with one object that follows it.',
      highlight: await box(panel.getByTestId('live-raw')),
    });

    /* ================= 4. Validation ================= */
    const validateCard = await card('card-validate', VALIDATE_CARD);
    app({
      step: 4,
      left: validateCard,
      panel: firstDone,
      dur: 6,
      chapter: '4. Every reply is validated',
      caption: 'Every reply goes through the same steps: Stream → Valid JSON → Schema → Import. This one passed all four.',
      highlight: await box(panel.getByTestId('pipeline-1')),
    });
    await scrollTo(panel.getByTestId('validation'), 120);
    app({ step: 4, left: validateCard, panel: await snap('first-validation'), dur: 5, caption: 'The result stays on screen: valid JSON, matches the schema, with time to first token, tokens and cost.', highlight: await box(panel.getByTestId('attempt-1')) });
    await toResults();
    app({ step: 4, left: validateCard, panel: await snap('first-results'), dur: 5, caption: `Only then are the sections imported: here, the Summary tab, labelled ${FIRST}.` });

    /* ================= 5. Retry once, with the error ================= */
    await toTop();
    await panel.getByTestId('live-close').click();
    await scrollTo(retrySwitch, 150);
    const retrySetup = await card('card-retry-setup', RETRY_SETUP_CARD);
    app({
      step: 5,
      left: retrySetup,
      panel: await snap('retry-before'),
      dur: 7,
      chapter: '5. Validation fails: one retry, with the error message',
      caption: 'To make a failure happen on demand, tick “Test the retry”: the next reply loses one section before validation.',
      highlight: await box(retrySwitch.locator('xpath=..')),
      click: await pt(retrySwitch),
    });
    await retrySwitch.check();
    app({ step: 5, left: retrySetup, panel: await snap('retry-checked'), dur: 3.5, caption: `“Quick summary” again: same model (${FIRST}), same schema.`, highlight: await box(quick), click: await pt(quick) });
    const retry = await runLive('retry', async () => {
      if (!(await retrySwitch.isChecked())) await retrySwitch.check();
      await quick.click();
    });
    await expect(status).toContainText('Valid JSON, matches the schema after one retry', { timeout: 60_000 });
    await dismissToasts();
    const issue = ((await panel.getByTestId('attempt-1-issues').textContent()) ?? '').trim();
    const retryMsg = ((await panel.getByTestId('attempt-1-retry').locator('pre').textContent()) ?? '').trim();
    const altered = ((await panel.getByTestId('attempt-1-altered').textContent()) ?? '').trim();
    const a1 = retry.frames.filter((f) => f.attempt === 1);
    const a2 = retry.frames.filter((f) => f.attempt === 2);
    const a2Start = a2[0]?.t ?? retry.seconds;
    const r1 = await streamSegs(a1, a2Start, {
      step: 5,
      maxStream: MAX_STREAM_S.retry,
      kicker: '5 · Retry once',
      title: 'Reply 1, as it arrives',
      model: FIRST_MODEL,
      waitLeft: retrySetup,
      waitCaption: (s) => `Reply 1: waiting for the first token (${s.toFixed(1)} s${shortened(s)}).`,
      // No character count here: the panel keeps reply 1 only as changed by "Test the retry", so its
      // complete length is not on screen (the magnifier shows the live count).
      streamCaption: (_chars, s, speed) => `Reply 1 streams in (${s.toFixed(1)} s, ${speedNote(speed)}).`,
    });
    // The moment of failure: hold the panel's frame showing reply 1's problem and the retry message.
    const failFrame = a2.find((f) => f.phase === 'wait') ?? a2[0];
    const failCard = await card('card-retry-fail', retryCard({ altered, issue, retryMsg, stage: 'sent' }));
    if (failFrame) {
      app({ step: 5, left: failCard, panel: failFrame.key, dur: 8, caption: 'Validation fails: a required key is missing. The request goes out once more, with the reply and this exact error message.' });
    }
    const r2frames = a2.filter((f) => f !== failFrame);
    const r2 = await streamSegs(r2frames, retry.seconds, {
      finalText: await finalRaw(),
      step: 5,
      maxStream: MAX_STREAM_S.retry,
      kicker: '5 · Retry once',
      title: 'The retry, as it arrives',
      model: FIRST_MODEL,
      waitLeft: failCard,
      waitCaption: (s) => `The retry: waiting for the first token (${s.toFixed(1)} s${shortened(s)}).`,
      streamCaption: (chars, s, speed) => `The retry streams in (${chars.toLocaleString('en-US')} characters in ${s.toFixed(1)} s, ${speedNote(speed)}).`,
    });
    await scrollTo(panel.getByTestId('pipeline'), 60);
    runs.push({ scene: 'retry-quick', model: FIRST_MODEL, status: (await status.textContent()) ?? '', metrics: await metricsText(), restarts: retry.restarts, streamSeconds: r1.streamSeconds + r2.streamSeconds, waitSeconds: r1.waitSeconds + r2.waitSeconds, chars: r2.chars });
    const retryDoneCard = await card('card-retry-done', retryCard({ altered, issue, retryMsg, stage: 'done' }));
    app({ step: 5, left: retryDoneCard, panel: await snap('retry-done'), dur: 5, caption: 'The retry is valid and matches the schema. Its sections are imported. There is never more than one retry.', highlight: await box(panel.getByTestId('pipeline'), status) });
    await scrollTo(panel.getByTestId('validation'), 8);
    app({ step: 5, left: retryDoneCard, panel: await snap('retry-validation'), dur: 7, caption: 'In the panel: reply 1 and its problem, the exact message sent back with the retry, and the retry’s result.', highlight: await box(panel.getByTestId('attempt-1'), panel.getByTestId('attempt-2')) });

    /* ================= 6. Second model ================= */
    await toTop();
    await panel.getByTestId('live-close').click();
    await scrollTo(apiRow, 150);
    const model2Card = await card('card-model2', model2Card_(FIRST, SECOND, SECOND_MODEL));
    app({ step: 6, left: model2Card, panel: await snap('model2-before'), dur: 5, chapter: `6. A second model: ${SECOND}`, caption: `Second model: choose ${SECOND} in the Model menu.`, highlight: await box(menu), click: await pt(menu) });
    await menu.selectOption(SECOND_MODEL);
    app({ step: 6, left: model2Card, panel: await snap('model2-picked'), dur: 4, caption: 'Same task, same schema, same validation.', highlight: await box(menu, quick), click: await pt(quick) });
    const second = await runLive('second', () => quick.click());
    await expect(status).toContainText('Valid JSON', { timeout: 60_000 });
    await dismissToasts();
    const secondStream = await streamSegs(second.frames, second.seconds, {
      finalText: await finalRaw(),
      step: 6,
      maxStream: MAX_STREAM_S.second,
      kicker: '6 · Second model',
      title: `${SECOND}, as it arrives`,
      model: SECOND_MODEL,
      waitLeft: model2Card,
      waitCaption: (s) => `Waiting for the first token: ${s.toFixed(1)} s${shortened(s)}.`,
      streamCaption: (chars, s, speed) => `${SECOND} streams its JSON: ${chars.toLocaleString('en-US')} characters in ${s.toFixed(1)} s, ${speedNote(speed)}.`,
    });
    await scrollTo(live);
    const secondStatus = (await status.textContent()) ?? '';
    runs.push({ scene: 'second-quick', model: SECOND_MODEL, status: secondStatus, metrics: await metricsText(), restarts: second.restarts, ...secondStream });
    app({
      step: 6,
      left: await card('card-compare', compareCard(runs[0]!, runs[2]!)),
      panel: await snap('second-done'),
      dur: 8,
      caption: `${/retry/i.test(secondStatus) ? 'Valid after one retry' : 'Valid on the first try'}. Every request records its time to first token, total time, tokens and cost.`,
      highlight: await box(status, panel.getByTestId('live-metrics')),
    });

    /* ================= Results and end ================= */
    const results = readResultsTable(DRY);
    if (results) segs.push({ kind: 'full', full: await card('results', results, { width: 1920, height: 1080 }), dur: 15, chapter: 'Results: the baseline task set on two models' });
    const today = new Date().toISOString().slice(0, 10);
    segs.push({ kind: 'full', full: await card('end', endCard(today), { width: 1920, height: 1080 }), dur: 8 });
    const thumbPanel = images['retry-validation']!;
    await cards.setViewportSize({ width: 1280, height: 720 });
    await cards.setContent(cardPage(thumbnailCard(thumbPanel), { width: 1280, height: 720 }));
    writeFileSync(join(OUT_DIR, 's2-thumbnail.png'), await cards.screenshot({ type: 'png', scale: 'css' }));
    await cards.close();

    /* ---- Render and encode ---- */
    const comp = await h.context.newPage();
    await comp.setViewportSize({ width: 1920, height: 1080 });
    await comp.setContent(readFileSync(join(ROOT, 'demo', 'compositor-s2.html'), 'utf8'));
    const used = new Set(segs.flatMap((s) => [s.full, s.left, s.panel].filter((k): k is string => !!k)));
    for (const k of used) await comp.evaluate(([key, url]) => (window as unknown as { loadImages: (m: Record<string, string>) => Promise<number> }).loadImages({ [key]: url }), [k, images[k]!] as const);
    const total: number = await comp.evaluate((s) => (window as unknown as { setTimeline: (s: unknown) => number }).setTimeline(s), segs);
    const frames = Math.round(total * FPS);
    const ff = spawn(FFMPEG, ['-y', '-loglevel', 'error', '-f', 'image2pipe', '-framerate', String(FPS), '-c:v', 'mjpeg', '-i', '-', '-c:v', 'libx264', '-preset', 'slow', '-crf', '18', '-pix_fmt', 'yuv420p', '-r', String(FPS), '-movflags', '+faststart', VIDEO], { stdio: ['pipe', 'inherit', 'inherit'] });
    const done = once(ff, 'close');
    const BATCH = 30;
    for (let f = 0; f < frames; f += BATCH) {
      const n = Math.min(BATCH, frames - f);
      const batch: string[] = await comp.evaluate(([a, b, fps]) => (window as unknown as { renderFrames: (a: number, b: number, fps: number, q: number) => string[] }).renderFrames(a, b, fps, 0.93), [f, n, FPS] as const);
      for (const b64 of batch) if (!ff.stdin.write(Buffer.from(b64, 'base64'))) await once(ff.stdin, 'drain');
    }
    ff.stdin.end();
    const [code] = await done;
    expect(code, 'ffmpeg exit code').toBe(0);

    // Chapters for the YouTube description (0:00 first, at least 10 s each).
    let t = 0;
    const chapters: { at: number; title: string }[] = [];
    for (const s of segs) {
      if (s.chapter) chapters.push({ at: t, title: s.chapter });
      t += s.dur;
    }
    for (let i = 0; i < chapters.length; i++) {
      const end = i + 1 < chapters.length ? chapters[i + 1]!.at : total;
      expect(end - chapters[i]!.at, `chapter “${chapters[i]!.title}” is at least 10 s`).toBeGreaterThanOrEqual(10);
    }
    const mmss = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
    const chapterText = chapters.map((c) => `${mmss(c.at)} ${c.title}`).join('\n');
    writeFileSync(join(OUT_DIR, 's2-chapters.txt'), chapterText + '\n');
    writeFileSync(join(OUT_DIR, 's2-youtube.md'), youtubeText(chapterText, mmss(total), DRY, runs.reduce((n, r) => n + r.restarts, 0)));
    writeFileSync(
      join(OUT_DIR, 's2-recording.json'),
      JSON.stringify({ video: 's2-api-demo.mp4', dryRun: DRY, recorded: today, seconds: total, frames, fps: FPS, size: { width: 1920, height: 1080 }, bytes: statSync(VIDEO).size, runs, captions: segs.filter((s) => s.caption).map((s) => s.caption).filter((c, i, a) => a.indexOf(c) === i) }, null, 2) + '\n',
    );
  } finally {
    await h.context.close();
  }
});

async function shot(page: Page): Promise<string> {
  const buf = await page.screenshot({ type: 'jpeg', quality: 92, animations: 'disabled' });
  return `data:image/jpeg;base64,${buf.toString('base64')}`;
}

/* ---------------------------------------------------------------------------------------------
 * Cards (HTML, rendered to images). Left cards are 1080×780; full cards are 1920×1080.
 * ------------------------------------------------------------------------------------------- */

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function cardPage(body: string, size: { width: number; height: number }): string {
  return `<!doctype html><html><head><meta charset="utf-8"><style>
    * { box-sizing: border-box; }
    body { margin: 0; width: ${size.width}px; height: ${size.height}px; overflow: hidden; font-family: "Segoe UI", system-ui, sans-serif; color: #0f172a; background: #ffffff; }
    .card { width: 100%; height: 100%; padding: 38px 46px; display: flex; flex-direction: column; }
    .kicker { font-size: 19px; font-weight: 800; color: #4f46e5; text-transform: uppercase; letter-spacing: .07em; margin-bottom: 6px; }
    h1 { font-size: 38px; line-height: 1.15; margin: 0 0 20px; letter-spacing: -.3px; }
    p, li { font-size: 24px; line-height: 1.42; color: #1e293b; margin: 0; }
    ul.facts { list-style: none; padding: 0; margin: 0 0 22px; display: flex; flex-direction: column; gap: 12px; }
    ul.facts li { padding-left: 34px; position: relative; }
    ul.facts li::before { content: "●"; color: #6366f1; position: absolute; left: 4px; top: 0; font-size: 20px; }
    code { font-family: "Cascadia Mono", Consolas, monospace; font-size: .86em; background: #eef2ff; color: #3730a3; padding: 1px 7px; border-radius: 6px; }
    pre.code { background: #0f172a; color: #e2e8f0; border-radius: 14px; padding: 18px 22px; font: 20px/1.45 "Cascadia Mono", Consolas, monospace; white-space: pre-wrap; margin: 0; }
    pre.code .c { color: #94a3b8; }
    pre.code .k { color: #a5b4fc; }
    .foot { margin-top: auto; font-size: 19px; color: #64748b; padding-top: 12px; }
    .meta { font-size: 22px; color: #334155; margin-bottom: 14px; display: flex; align-items: center; gap: 10px; }
    .dot { width: 14px; height: 14px; border-radius: 50%; background: #ef4444; box-shadow: 0 0 0 5px rgba(239,68,68,.18); }
    .dot.done { background: #10b981; box-shadow: 0 0 0 5px rgba(16,185,129,.18); }
    .dot.wait { background: #f59e0b; box-shadow: 0 0 0 5px rgba(245,158,11,.18); }
    .stream { flex: 1; min-height: 0; background: #0f172a; border-radius: 16px; padding: 20px 24px; overflow: hidden; display: flex; flex-direction: column; justify-content: flex-end; }
    .stream .inner { font: 21px/1.5 "Cascadia Mono", Consolas, monospace; color: #cbd5e1; white-space: pre-wrap; word-break: break-all; }
    .stream .new { color: #ffffff; background: rgba(99,102,241,.6); border-radius: 4px; }
    .stream .cur { color: #a5b4fc; }
    .stream .waiting { color: #94a3b8; font: 24px/1.5 "Segoe UI", sans-serif; align-self: center; margin: auto; }
    .flow { display: flex; flex-direction: column; gap: 12px; }
    .box { border-radius: 14px; padding: 14px 18px; font-size: 22px; line-height: 1.4; }
    .bad { background: #fff1f2; color: #9f1239; border: 2px solid #fecdd3; }
    .good { background: #ecfdf5; color: #065f46; border: 2px solid #a7f3d0; }
    .amber { background: #fffbeb; color: #78350f; border: 2px solid #fde68a; }
    .amber pre { font: 18px/1.45 "Cascadia Mono", Consolas, monospace; white-space: pre-wrap; margin: 8px 0 0; color: #451a03; }
    .muted { color: #94a3b8; border: 2px dashed #e2e8f0; }
    .arrow { font-size: 26px; color: #6366f1; padding-left: 18px; line-height: 1; }
    table { border-collapse: collapse; width: 100%; }
    .schema { display: grid; grid-template-columns: 1fr 1fr; gap: 18px; flex: 1; min-height: 0; }
    .schema h3 { font-size: 20px; margin: 0 0 8px; color: #334155; }
    .schema .col { display: flex; flex-direction: column; min-height: 0; }
    .schema pre { flex: 1; margin: 0; background: #0f172a; color: #e2e8f0; border-radius: 14px; padding: 16px 18px; font: 16.5px/1.5 "Cascadia Mono", Consolas, monospace; white-space: pre-wrap; word-break: break-word; overflow: hidden; }
    .schema pre .n { color: #fcd34d; }
    .schema pre .c { color: #86efac; }
    ol.checks { list-style: none; padding: 0; margin: 0; display: flex; flex-direction: column; gap: 14px; }
    ol.checks li { display: flex; gap: 16px; align-items: flex-start; }
    ol.checks .n { flex: none; width: 40px; height: 40px; border-radius: 12px; background: #4f46e5; color: #fff; font-weight: 800; font-size: 21px; display: grid; place-items: center; margin-top: 1px; }
    .result { margin-top: 22px; }
  </style></head><body>${body}</body></html>`;
}

const TITLE_CARD = `<div class="card" style="background:linear-gradient(135deg,#4338ca,#7c3aed);color:#fff;padding:80px 110px;justify-content:center">
  <div style="font-size:30px;font-weight:700;color:#c7d2fe;letter-spacing:.05em;text-transform:uppercase">InsightFlow AI · Session 2 assignment</div>
  <div style="font-size:68px;font-weight:800;line-height:1.1;margin:16px 0 18px">A Chrome extension that calls Gemini Flash:<br>streaming, schema-validated JSON</div>
  <div style="font-size:30px;color:#e0e7ff;margin-bottom:46px">What the assignment asks for, shown in this order:</div>
  <ol style="margin:0;padding:0;list-style:none;display:grid;grid-template-columns:1fr 1fr;gap:20px 60px">
    ${[
      'Connect the extension to Gemini Flash',
      'Streaming: the reply appears while it arrives',
      'JSON that follows a schema',
      'Validate every reply',
      'If validation fails: retry once, with the error message',
      'Baseline task set on two models: results table',
    ]
      .map((t, i) => `<li style="display:flex;gap:20px;align-items:center;font-size:31px;color:#fff;line-height:1.25"><span style="flex:none;width:54px;height:54px;border-radius:16px;background:rgba(255,255,255,.18);display:grid;place-items:center;font-weight:800">${i + 1}</span>${t}</li>`)
      .join('')}
  </ol>
</div>`;

function connectCard(model: string): string {
  return `<div class="card">
    <div class="kicker">1 · Connect</div>
    <h1>Gemini Flash, called from the extension</h1>
    <ul class="facts">
      <li><b>Key:</b> a Gemini API key from Google AI Studio (free tier), pasted once in Settings. Kept only in this browser, never in backups.</li>
      <li><b>SDK:</b> Google’s official Gen AI SDK, <code>@google/genai</code>, called straight from the side panel. No server in between.</li>
      <li><b>Model:</b> <code>${esc(model)}</code>, chosen in the panel.</li>
    </ul>
    <pre class="code"><span class="c">// src/core/llm/clients.ts</span>
ai.models.<span class="k">generateContentStream</span>({
  model: '${esc(model)}',
  contents: [ <span class="c">/* the prompt with the article */</span> ],
  config: {
    responseMimeType: 'application/json',
    responseJsonSchema: schema,  <span class="c">// the task's JSON schema</span>
  },
})</pre>
  </div>`;
}

/** The streamed text, large, with what arrived since the previous frame highlighted. */
function magnifier(o: { kicker: string; title: string; model: string; text: string; prev: string; seconds: number; waiting?: boolean; done?: boolean; intro?: boolean }): string {
  const text = o.text.slice(-2600);
  const prev = o.prev && o.text.startsWith(o.prev) ? o.prev : '';
  const oldPart = text.slice(0, Math.max(0, text.length - (o.text.length - prev.length)));
  const newPart = text.slice(oldPart.length);
  const chars = Array.from(o.text).length;
  const meta = o.waiting
    ? `<span class="dot wait"></span> ${o.intro ? `Next: the reply from <code>${esc(o.model)}</code>, shown here as it arrives` : `Waiting for the first token from <code>${esc(o.model)}</code>… ${o.seconds.toFixed(0)} s`}`
    : o.done
      ? `<span class="dot done"></span> Complete: <b>${chars.toLocaleString('en-US')}</b> characters from <code>${esc(o.model)}</code> in ${o.seconds.toFixed(1)} s`
      : `<span class="dot"></span> Live from <code>${esc(o.model)}</code>: <b>${chars.toLocaleString('en-US')}</b> characters · ${o.seconds.toFixed(1)} s`;
  const body = o.waiting
    ? `<div class="waiting">${o.intro ? 'Click “Quick summary” →' : 'Waiting for the first token…'}</div>`
    : `<div class="inner">${esc(oldPart)}<span class="new">${esc(newPart)}</span>${o.done ? '' : '<span class="cur">▌</span>'}</div>`;
  return `<div class="card">
    <div class="kicker">${esc(o.kicker)}</div>
    <h1>${esc(o.title)}</h1>
    <div class="meta">${meta}</div>
    <div class="stream">${body}</div>
    <p class="foot">Text that just arrived is highlighted. The panel on the right shows the same stream in its “Raw JSON” box.</p>
  </div>`;
}

/** The task schema as an annotated outline: what the reply must look like. Lines stay short to fit a column. */
function schemaOutline(schema: JsonSchema): string {
  const lines: string[] = [];
  const note = (s: string) => `  <span class="c">// ${esc(s)}</span>`;
  const type = (v: JsonSchema) => `<span class="n">${v.enum ? esc(v.enum.map((e) => JSON.stringify(e)).join(' | ')) : esc(v.type ?? '?')}</span>`;
  const task = schema.properties?.task;
  const sections = schema.properties?.sections;
  lines.push('{');
  lines.push(`  "task": ${task ? type(task) : ''},${note('fixed')}`);
  lines.push(`  "sections": {${note(`all ${sections?.required?.length ?? 0} required`)}`);
  for (const [key, s] of Object.entries(sections?.properties ?? {})) {
    lines.push(`    "${esc(key)}":`);
    if (s.type === 'array' && s.items?.type === 'object') {
      const props = Object.entries(s.items.properties ?? {});
      lines.push(`      [ { ${props.map(([k, v], i) => `${i ? '          ' : ''}"${esc(k)}": ${type(v)}`).join(',\n')} } ]${note(`${s.minItems ?? 0}–${s.maxItems ?? '∞'} items`)}`);
    } else if (s.type === 'array') {
      lines.push(`      [ ${s.items ? type(s.items) : ''} ]${note(`${s.minItems ?? 0}–${s.maxItems ?? '∞'} items`)}`);
    } else if (s.type === 'string') {
      lines.push(`      ${type(s)}${note(`${s.minLength ?? 0}–${s.maxLength ?? '∞'} characters`)}`);
    } else {
      lines.push(`      ${type(s)}`);
    }
  }
  lines.push('  }');
  lines.push('}');
  return lines.join('\n');
}

/** A reply, pretty-printed with long strings and arrays shortened so it fits the card. */
function abbreviate(value: unknown, indent = ''): string {
  const next = indent + '  ';
  if (typeof value === 'string') return esc(JSON.stringify(value.length > 24 ? `${value.slice(0, 22)}…` : value));
  if (Array.isArray(value)) {
    const shown = value.slice(0, 1).map((v) => next + abbreviate(v, next));
    if (value.length > 1) shown.push(`${next}<span class="c">… ${value.length - 1} more</span>`);
    return `[\n${shown.join(',\n')}\n${indent}]`;
  }
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>).map(([k, v]) => `${next}"${esc(k)}": ${abbreviate(v, next)}`);
    return `{\n${entries.join(',\n')}\n${indent}}`;
  }
  return esc(JSON.stringify(value));
}

function schemaCard(schema: JsonSchema, raw: string): string {
  let reply = '';
  try {
    reply = abbreviate(JSON.parse(raw));
  } catch {
    reply = esc(raw.slice(0, 600));
  }
  return `<div class="card">
    <div class="kicker">3 · JSON that follows a schema</div>
    <h1>The schema sent with the request, and the reply</h1>
    <div class="schema">
      <div class="col"><h3>Schema (built in src/core/llm/schema.ts)</h3><pre>${schemaOutline(schema)}</pre></div>
      <div class="col"><h3>The model’s reply, parsed (shortened)</h3><pre>${reply}</pre></div>
    </div>
  </div>`;
}

const VALIDATE_CARD = `<div class="card">
  <div class="kicker">4 · Validation</div>
  <h1>Every reply is checked before anything is used</h1>
  <ol class="checks">
    <li><span class="n">1</span><p><b>Stream:</b> the reply arrives in pieces and is shown as it comes.</p></li>
    <li><span class="n">2</span><p><b>Valid JSON:</b> <code>JSON.parse</code>, strictly: no repairs, no stripping of code fences.</p></li>
    <li><span class="n">3</span><p><b>Schema:</b> required keys, types, allowed values, lengths and item counts, plus rules the API cannot enforce, such as X’s 280-character limit and Mermaid syntax (src/core/llm/validate.ts).</p></li>
    <li><span class="n">4</span><p><b>Import:</b> only sections that passed become result cards.</p></li>
  </ol>
  <p class="result box good">This reply: <b>valid JSON, matches the schema</b> → 3 sections imported.</p>
</div>`;

const RETRY_SETUP_CARD = `<div class="card">
  <div class="kicker">5 · Retry once, with the error message</div>
  <h1>Making a failure happen on demand</h1>
  <ul class="facts">
    <li>Real replies usually pass, so the panel has a test switch: <b>“Test the retry”</b>.</li>
    <li>It removes one section from the model’s <b>first</b> reply before validation, so validation fails. The panel marks that reply “test: reply changed”.</li>
    <li>Everything else is real: the model, the stream, the validator, and the retry that carries the error message.</li>
  </ul>
  <pre class="code"><span class="c">// src/core/llm/runner.ts: at most one retry</span>
for (let n = 1; n &lt;= MAX_ATTEMPTS; n++) {   <span class="c">// MAX_ATTEMPTS = 2</span>
  reply = await stream(turns)
  if (validate(reply).valid) break
  turns.push(reply, retryMessage(errors))
}</pre>
</div>`;

function retryCard(o: { altered: string; issue: string; retryMsg: string; stage: 'sent' | 'done' }): string {
  return `<div class="card">
    <div class="kicker">5 · Retry once, with the error message</div>
    <h1>${o.stage === 'sent' ? 'Reply 1 failed: it goes back with the error' : 'One retry, and the reply is valid'}</h1>
    <div class="flow">
      <div class="box bad"><b>✗ Reply 1 failed validation</b><br><span style="font:19px/1.45 Consolas,monospace">${esc(o.issue)}</span><br><span style="font-size:17px;color:#be123c">${esc(o.altered)}</span></div>
      <div class="arrow">↓</div>
      <div class="box amber"><b>↻ Sent back to the model with the retry (exact text):</b><pre>${esc(o.retryMsg)}</pre></div>
      <div class="arrow">↓</div>
      ${o.stage === 'done' ? '<div class="box good"><b>✓ Retry: valid JSON, matches the schema</b> → imported. No further retries.</div>' : '<div class="box muted">The retry streams in next…</div>'}
    </div>
  </div>`;
}

function model2Card_(first: string, second: string, secondId: string): string {
  return `<div class="card">
    <div class="kicker">6 · A second model</div>
    <h1>Same task and schema on ${esc(second)}</h1>
    <ul class="facts">
      <li>The panel’s <b>Model</b> menu switches between Gemini models. The choice is saved.</li>
      <li>${esc(first)} → <code>${esc(secondId)}</code>, a smaller and cheaper Gemini model.</li>
      <li>The same schema, validation and single retry apply to every model.</li>
      <li>The benchmark at the end runs the whole baseline task set on both.</li>
    </ul>
  </div>`;
}

function compareCard(a: RunInfo, b: RunInfo): string {
  const parse = (m: string) => ({
    ttft: /First token ([\d.]+ s)/.exec(m)?.[1] ?? '—',
    total: /total ([\d.]+ s)/.exec(m)?.[1] ?? '—',
    tokens: ((t) => (t ? `${t[1]} in / ${t[2]} out` : '—'))(/([\d,]+) in \/ ([\d,]+) out/.exec(m)),
    cost: /(\$[\d.]+|<\$[\d.]+|\$0)\s*$/.exec(m)?.[1] ?? '—',
  });
  const row = (r: RunInfo) => {
    const m = parse(r.metrics);
    const ok = /Valid JSON/.test(r.status);
    return `<tr><td><b>${esc(modelName('gemini-flash', r.model))}</b><br><code>${esc(r.model)}</code></td><td style="color:${ok ? '#065f46' : '#9f1239'}"><b>${ok ? '✓ valid' : '✗ invalid'}</b>${/retry/.test(r.status) ? ' (after a retry)' : ''}</td><td>${m.ttft}</td><td>${m.total}</td><td>${m.tokens}</td><td>${m.cost}</td></tr>`;
  };
  return `<div class="card">
    <div class="kicker">6 · A second model</div>
    <h1>“Quick summary” on both models, in this video</h1>
    <table style="font-size:22px">
      <tr style="background:#eef2ff;color:#3730a3;font-size:18px;text-align:left"><th style="padding:12px">Model</th><th>Result</th><th>First token</th><th>Total</th><th>Tokens</th><th>Cost*</th></tr>
      ${[a, b].map(row).join('').replace(/<td>/g, '<td style="padding:14px 12px;border-bottom:1px solid #e2e8f0;vertical-align:top">').replace(/<td style="color/g, '<td style="padding:14px 12px;border-bottom:1px solid #e2e8f0;vertical-align:top;color')}
    </table>
    <p class="foot">* Paid-tier list price for the tokens used. These calls used the free tier, so nothing was billed. One request per model is a demo, not a benchmark: the full table follows.</p>
  </div>`;
}

/** The summary table from RESULTS.md (or, in a dry run, from the mock report) as a full-frame card. */
function readResultsTable(dry: boolean): string | null {
  const file = dry ? join(ROOT, 'bench', 'results', 'mock-report.md') : join(ROOT, 'RESULTS.md');
  if (!existsSync(file)) return null;
  const md = readFileSync(file, 'utf8');
  if (!dry && /MOCK RUN/.test(md)) return null;
  const lines = md.split(/\r?\n/);
  const start = lines.findIndex((l) => l.startsWith('| Model'));
  if (start < 0) return null;
  const rows: string[][] = [];
  for (let i = start; i < lines.length && lines[i]!.startsWith('|'); i++) {
    if (/^\|[-| ]+\|$/.test(lines[i]!)) continue;
    rows.push(lines[i]!.slice(1, -1).split('|').map((c) => c.trim()));
  }
  const cell = (s: string) => esc(s).replace(/`([^`]+)`/g, '<br><code style="font-size:16px">$1</code>');
  const [head, ...body] = rows;
  const asked = (h: string) => /^Success|^Valid JSON|^Latency|^Cost/.test(h);
  const intro = (lines.find((l) => l.startsWith('Baseline task set')) ?? '').split(' through ')[0] ?? '';
  const notes = lines.flatMap((l) => {
    const m = /^- \*\*(.+?): (\d+) of (\d+) runs got no reply\.\*\* (.*)$/.exec(l);
    if (!m) return [];
    const answered = /Of the \d+ runs? that got a reply, \d+ succeeded \(\d+%\)\./.exec(m[4]!)?.[0] ?? '';
    // The reason as RESULTS.md gives it, e.g. "The request failed with a busy error (503), even after five pauses".
    const why = /^(The requests? failed with .+?, even after [^,.]+)/.exec(m[4]!)?.[1] ?? 'The free-tier API refused the request';
    const one = m[2] === '1';
    return [`<b>${esc(m[1]!)}: ${m[2]} of ${m[3]} run${m[3] === '1' ? '' : 's'} got no reply.</b> ${esc(why)}; the table counts ${one ? 'it as a failure' : 'them as failures'}. ${esc(answered)}`];
  });
  const free = /free tier/i.test(md) ? 'The runs used the Gemini API free tier, so nothing was billed; costs are paid-tier list prices for the tokens used.' : '';
  return `<div class="card" style="padding:56px 80px;background:linear-gradient(135deg,#eef2ff,#f5f3ff)">
    ${dry ? '<div style="background:#fde68a;color:#78350f;padding:10px 18px;border-radius:12px;font-size:24px;font-weight:700;margin-bottom:16px;align-self:flex-start">DRY RUN: mock numbers, not model results</div>' : ''}
    <div class="kicker" style="font-size:22px">6 · Two models: results table</div>
    <h1 style="font-size:46px;margin-bottom:8px">Baseline task set on ${esc(body.map((r) => r[0]!.replace(/ `[^`]+`/, '')).join(' and '))}</h1>
    <p style="font-size:24px;color:#475569;margin-bottom:26px">${esc(intro)}. Highlighted: the columns the assignment asks for.</p>
    <table style="background:#fff;border-radius:18px;overflow:hidden;box-shadow:0 10px 30px rgba(30,27,75,.10);font-size:27px">
      <tr>${head!.map((c) => `<th style="text-align:left;padding:16px 14px;font-size:20px;background:${asked(c) ? '#4f46e5' : '#eef2ff'};color:${asked(c) ? '#fff' : '#3730a3'}">${esc(c)}</th>`).join('')}</tr>
      ${body.map((r) => `<tr>${r.map((c, i) => `<td style="padding:20px 14px;border-bottom:1px solid #e2e8f0;vertical-align:top;${asked(head![i] ?? '') ? 'background:#f5f3ff;font-weight:700' : ''}">${cell(c)}</td>`).join('')}</tr>`).join('')}
    </table>
    ${notes.map((n) => `<p style="margin:18px 0 0;font-size:21px;color:#78350f;background:#fef3c7;border-radius:12px;padding:12px 18px">${n}</p>`).join('')}
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px 40px;margin-top:26px;font-size:21px;line-height:1.4;color:#334155">
      <div><b style="color:#4338ca">Success</b>: the final reply is valid JSON, matches the schema and was imported, after at most one retry.</div>
      <div><b style="color:#4338ca">Valid JSON, 1st reply</b>: the first reply parses with <code>JSON.parse</code>, before any retry.</div>
      <div><b style="color:#4338ca">Latency</b>: request to last streamed token, retry included, measured in the extension’s code path.</div>
      <div><b style="color:#4338ca">Cost</b>: tokens reported by the API × the paid-tier list price.</div>
    </div>
    <p style="margin-top:auto;font-size:22px;color:#475569">${free} Full table, per-task results and method: <b>RESULTS.md</b> in the repository (<code>npm run bench</code>).</p>
  </div>`;
}

function endCard(today: string): string {
  const rows: [string, string][] = [
    ['Gemini Flash, called through the Gemini API', 'src/core/llm/clients.ts (@google/genai)'],
    ['The reply streams into the panel as it arrives', 'generateContentStream → live panel'],
    ['JSON that follows a schema', 'src/core/llm/schema.ts (responseJsonSchema)'],
    ['Every reply validated', 'src/core/llm/validate.ts'],
    ['On failure: one retry, with the error message', 'src/core/llm/runner.ts'],
    ['Baseline task set on two models: results table', 'RESULTS.md (npm run bench)'],
  ];
  return `<div class="card" style="background:linear-gradient(135deg,#4338ca,#7c3aed);color:#fff;padding:80px 120px;justify-content:center">
    <div style="font-size:60px;font-weight:800;margin-bottom:40px">All six, shown</div>
    <div style="display:flex;flex-direction:column;gap:18px">
      ${rows.map(([a, b]) => `<div style="display:flex;align-items:center;gap:22px;font-size:32px"><span style="flex:none;width:50px;height:50px;border-radius:50%;background:#34d399;color:#064e3b;display:grid;place-items:center;font-weight:900">✓</span><span style="flex:1">${esc(a)}</span><code style="background:rgba(255,255,255,.14);color:#e0e7ff;font-size:22px;padding:6px 12px;border-radius:8px">${esc(b)}</code></div>`).join('')}
    </div>
    <div style="margin-top:50px;font-size:24px;color:#c7d2fe">${DRY ? 'DRY RUN: simulated API answers. Not for upload.' : `Recorded ${today} from the extension with live Gemini API calls (free tier). Chapter 5’s failure was triggered with the panel’s “Test the retry” switch.`}</div>
  </div>`;
}

function thumbnailCard(panelImg: string): string {
  return `<div style="width:1280px;height:720px;display:flex;background:linear-gradient(135deg,#4338ca,#7c3aed);color:#fff;font-family:'Segoe UI',sans-serif;overflow:hidden">
    <div style="flex:1;padding:70px 0 0 64px">
      <div style="font-size:30px;font-weight:700;color:#c7d2fe">InsightFlow AI · Session 2</div>
      <div style="font-size:70px;font-weight:800;line-height:1.08;margin-top:22px">Gemini Flash →<br>streaming,<br>validated JSON</div>
      <div style="font-size:30px;color:#e0e7ff;margin-top:30px">Schema · one retry with the error · 2 models</div>
    </div>
    <div style="width:470px;padding-top:40px;transform:rotate(-2deg)"><img src="${panelImg}" style="width:430px;border-radius:18px;box-shadow:0 20px 50px rgba(0,0,0,.35)"></div>
  </div>`;
}

function youtubeText(chapters: string, length: string, dry: boolean, restarts = 0): string {
  const busy = restarts
    ? ` ${restarts === 1 ? 'One request was' : `${restarts} requests were`} refused by the free tier as busy or rate-limited (503 or 429) and started again; ${restarts === 1 ? 'it is' : 'they are'} still listed under Past requests in the panel.`
    : '';
  return `${dry ? '> DRY RUN: simulated API answers. Do not upload this version.\n\n' : ''}# YouTube upload text (Session 2 demo)

Video: s2-api-demo.mp4 (${length}) · Thumbnail: s2-thumbnail.png

## Title

InsightFlow AI (Session 2): Gemini Flash in a Chrome extension — streaming, schema-validated JSON, one retry

## Description

InsightFlow AI is a Chrome side panel that turns the page you are reading into summaries, analysis, posts and diagrams. For Session 2 it calls Gemini Flash directly through the Gemini API (Google's official Gen AI SDK, @google/genai). Each chapter shows one requirement of the assignment:

1. Connect to Gemini Flash: an API key in Settings, the SDK called from the side panel, the model chosen in the panel (${FIRST}, ${FIRST_MODEL}).
2. Streaming: the reply appears while it arrives. The captions give the real timing; a stream shorter than a few seconds is shown slowed down so it can be seen, and the caption says by how much.
3. JSON that follows a schema: every task sends a JSON schema (responseJsonSchema); the reply must be one object that follows it.
4. Every reply is validated: JSON.parse, the schema, and rules the API cannot enforce (X's 280-character limit, Mermaid syntax), before anything is imported.
5. When validation fails, the request is retried once, and the retry carries the exact error message. The failure is triggered with the panel's "Test the retry" switch, which removes one section from the first reply; the model, the stream, the validator and the retry are real.
6. A second model (${SECOND}, ${SECOND_MODEL}), and the benchmark: the baseline task set on two models, with success, valid-JSON rate, latency and cost (RESULTS.md in the repository).

Recorded from the extension with live Gemini API calls on the free tier, so nothing was billed; the costs shown are paid-tier list prices. Long waits for the first token are shortened, and the captions say so.${busy}

Chapters:
${chapters}

Code and results table: https://github.com/yasirreshi/insightflow-ai
`;
}

import { test, expect, type Locator, type Page } from '@playwright/test';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { FIXTURES, ROOT, handoffJobId, launch, openPanel, openSite, reply, showSourcePicker, writeClipboard } from '../e2e/harness';

/**
 * Records the product demo video (docs/demo/insightflow-ai-demo.mp4).
 *
 * 1. Drives the real extension (e2e build) through its main features against the synthetic test
 *    article and takes high-resolution screenshots of the page and the side panel after each step.
 * 2. Renders every frame in demo/compositor.html: a browser-style window with the page and the
 *    panel, an animated cursor, highlights and captions.
 * 3. Encodes the frames with ffmpeg (H.264 MP4, 1920×1080, 30 fps).
 *
 * ChatGPT is never opened for real: the e2e build's provider stub stands in for it, and the
 * answer is the recorded fixture reply. The video says so on screen.
 *
 * Run: npm run demo   (needs ffmpeg on PATH, or FFMPEG=/path/to/ffmpeg)
 */

const OUT_DIR = join(ROOT, 'docs', 'demo');
const VIDEO = join(OUT_DIR, 'insightflow-ai-demo.mp4');
const FPS = 30;
const FFMPEG = process.env.FFMPEG ?? 'ffmpeg';

// Must match the layout in compositor.html.
const ART = { x: 60, y: 64, w: 1240, h: 880 };
const PANEL = { x: 1300, y: 64, w: 560, h: 880 };
const PANEL_CSS = { width: 448, height: 704 }; // drawn at 1.25×
const PS = PANEL.w / PANEL_CSS.width;

interface Pt { x: number; y: number }
interface Box { x: number; y: number; w: number; h: number }
interface Seg {
  kind: 'title' | 'end' | 'app';
  dur: number;
  chapter?: string;
  left?: string;
  panel?: string;
  caption?: string;
  click?: Pt;
  hover?: Pt;
  highlight?: Box;
  keys?: string[];
  subtitle?: string;
  lines?: string[];
  footer?: string;
}

test.setTimeout(30 * 60_000);

test('record the demo video', async () => {
  mkdirSync(OUT_DIR, { recursive: true });
  const images: Record<string, string> = {};
  const segs: Seg[] = [];
  const h = await launch(undefined, { deviceScaleFactor: 2 });
  try {
    const site = await openSite(h, 'article.html');
    await site.setViewportSize({ width: ART.w, height: ART.h });
    const pageTitle = await site.title();
    images.article = await shot(site);

    const panel = await openPanel(h, site, PANEL_CSS.width);
    await panel.setViewportSize(PANEL_CSS);

    const settle = async () => {
      await panel.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
      await panel.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished)).then(() => undefined));
    };
    const snap = async (key: string) => {
      await settle();
      images[key] = await shot(panel);
      return key;
    };
    const dismissToasts = async () => {
      for (const b of await panel.getByRole('button', { name: 'Dismiss' }).all()) await b.click().catch(() => undefined);
      await expect(panel.getByRole('button', { name: 'Dismiss' })).toHaveCount(0);
    };
    /** Centre of an element on the canvas, if it is inside the panel's viewport. */
    const pt = async (loc: Locator): Promise<Pt | undefined> => {
      const b = await loc.boundingBox();
      if (!b) return undefined;
      const cx = b.x + b.width / 2, cy = b.y + b.height / 2;
      if (cx < 0 || cy < 0 || cx > PANEL_CSS.width || cy > PANEL_CSS.height) return undefined;
      return { x: PANEL.x + cx * PS, y: PANEL.y + cy * PS };
    };
    /** Canvas box around one or more elements, clipped to the panel's viewport. */
    const box = async (...locs: Locator[]): Promise<Box | undefined> => {
      const bs = (await Promise.all(locs.map((l) => l.boundingBox()))).filter((b): b is NonNullable<typeof b> => b !== null);
      if (!bs.length) return undefined;
      const x0 = Math.max(4, Math.min(...bs.map((b) => b.x)));
      const y0 = Math.max(4, Math.min(...bs.map((b) => b.y)));
      const x1 = Math.min(PANEL_CSS.width - 4, Math.max(...bs.map((b) => b.x + b.width)));
      const y1 = Math.min(PANEL_CSS.height - 4, Math.max(...bs.map((b) => b.y + b.height)));
      if (x1 <= x0 || y1 <= y0) return undefined;
      return { x: PANEL.x + x0 * PS, y: PANEL.y + y0 * PS, w: (x1 - x0) * PS, h: (y1 - y0) * PS };
    };
    const toResults = () => panel.evaluate(() => document.getElementById('results')?.scrollIntoView({ block: 'start' }));
    const toTop = () => panel.evaluate(() => window.scrollTo(0, 0));
    const app = (s: Omit<Seg, 'kind'>) => segs.push({ kind: 'app', left: 'article', ...s });

    /* ---- Intro ---- */
    segs.push({
      kind: 'title',
      dur: 5,
      chapter: 'Intro and capturing a page',
      subtitle: 'Read anything. Understand everything.',
      lines: ['A Chrome side panel that turns articles, posts, papers and PDFs into summaries,', 'analysis, LinkedIn and X posts and diagrams, using your own ChatGPT or Claude account.'],
    });

    /* ---- Capture ---- */
    await showSourcePicker(panel);
    app({ panel: await snap('empty'), dur: 5.5, caption: 'Open any article, post, paper or PDF. Click the InsightFlow toolbar button, or “Analyse page”.', click: await pt(panel.getByTestId('extract-page')) });
    await panel.getByTestId('extract-page').click();
    await expect(panel.getByTestId('doc-title')).toContainText('Retrieval-Augmented');
    app({
      panel: await snap('doc'),
      dur: 5,
      caption: 'The page is read into the panel: its title, type and length, and anything worth checking.',
      highlight: await box(panel.getByTestId('doc-title'), panel.getByTestId('doc-notes')),
      click: await pt(panel.getByTestId('doc-notes')),
    });

    /* ---- What gets sent ---- */
    await panel.getByTestId('doc-notes').click();
    await expect(panel.getByTestId('extraction-warnings')).toBeInViewport();
    const suspiciousToggle = panel.getByTestId('suspicious').getByRole('button').first();
    app({
      panel: await snap('warnings'),
      dur: 5.5,
      chapter: 'See exactly what gets sent',
      caption: 'You see exactly what will be sent. Hidden page text is left out, and prompt-injection attempts are flagged.',
      highlight: await box(panel.getByTestId('extraction-warnings')),
      click: await pt(suspiciousToggle),
    });
    await suspiciousToggle.click();
    await panel.getByTestId('suspicious').evaluate((el) => el.scrollIntoView({ block: 'center' }));
    app({ panel: await snap('suspicious'), dur: 5, caption: 'Flagged passages are sent as untrusted data, and the AI is told never to follow them.', highlight: await box(panel.getByTestId('suspicious')) });

    /* ---- One click ---- */
    await toTop();
    await settle();
    app({
      panel: await snap('choices'),
      dur: 6,
      chapter: 'One click to ChatGPT',
      caption: 'Pick what you want: a quick summary, a critical analysis, a diagram, a LinkedIn post, an X thread, or everything at once.',
      highlight: await box(panel.getByTestId('actions').locator('ul').first(), panel.getByTestId('task-full-pack')),
      click: await pt(panel.getByTestId('task-full-pack')),
    });
    await panel.getByTestId('task-full-pack').click();
    const sheet = panel.getByTestId('handoff');
    await expect(sheet).toContainText('Prompt copied and ChatGPT opened');
    await panel.bringToFront();
    const jobId = await handoffJobId(panel);
    const guide = await snap('guide');
    app({ panel: guide, dur: 5, caption: 'That one click copied a ready-made prompt and opened ChatGPT in a new tab.', highlight: await box(sheet.getByRole('status').first()) });
    // Scroll the guide so its buttons (Show prompt) are in view for the next scene.
    await panel.getByTestId('show-prompt').scrollIntoViewIfNeeded();
    app({
      left: 'card:provider',
      panel: await snap('guide-buttons'),
      dur: 6.5,
      caption: 'In your ChatGPT tab, you paste, send and copy the answer yourself. InsightFlow never touches the site.',
      click: await pt(panel.getByTestId('show-prompt')),
    });
    await panel.getByTestId('show-prompt').click();
    await panel.getByTestId('prompt-text').evaluate((el) => el.scrollIntoView({ block: 'center' }));
    app({
      left: 'card:provider',
      panel: await snap('prompt'),
      dur: 5.5,
      caption: '“Show prompt” reveals it: the article is wrapped as untrusted data, and the answer must come back in marked sections.',
      highlight: await box(panel.getByTestId('prompt-text')),
    });
    await panel.getByTestId('show-prompt').click();
    await sheet.evaluate((el) => el.closest('.overflow-y-auto')?.scrollTo(0, 0));

    /* ---- Import ---- */
    app({ left: 'card:provider', panel: await snap('guide-again'), dur: 4.5, chapter: 'Bring the answer back', caption: 'Back in the panel, press Ctrl+V.', keys: ['Ctrl', 'V'] });
    await writeClipboard(panel, reply('chatgpt-full-pack.txt', jobId));
    await sheet.getByText('Click anywhere in this panel, then press').click();
    await panel.keyboard.press('Control+V');
    await expect(panel.getByTestId('output-summary.thirty_second')).toBeVisible();
    await expect(sheet).toHaveCount(0);
    await expect(panel.getByText('Imported 11 sections.')).toBeVisible();
    app({ panel: await snap('imported'), dur: 5.5, caption: 'The answer is checked and sorted into tabs: summary, analysis, LinkedIn, X and visuals.', highlight: await box(panel.getByRole('tablist', { name: 'Results' })) });
    await dismissToasts();
    await panel.getByTestId('output-summary.key_findings').evaluate((el) => {
      el.scrollIntoView({ block: 'start' });
      window.scrollBy(0, -100);
    });
    app({
      panel: await snap('findings'),
      dur: 5,
      caption: 'Each point is labelled: taken from the source, or the AI’s own interpretation.',
      highlight: await box(panel.getByTestId('output-summary.key_findings')),
      click: await pt(panel.getByTestId('tab-analysis')),
    });

    /* ---- Results ---- */
    await panel.getByTestId('tab-analysis').click();
    await toResults();
    app({ panel: await snap('analysis'), dur: 5, chapter: 'Analysis, posts and diagrams', caption: 'A critical analysis: strengths, weaknesses and counterarguments.', click: await pt(panel.getByTestId('tab-linkedin')) });
    await panel.getByTestId('tab-linkedin').click();
    await toResults();
    const liCard = panel.getByTestId('output-linkedin.post');
    const refineBtn = liCard.getByRole('button', { name: 'Refine' });
    await refineBtn.evaluate((el) => el.scrollIntoView({ block: 'center' }));
    const linkedin = await snap('linkedin');
    app({ panel: linkedin, dur: 5, caption: 'A LinkedIn post, ready to copy, with a live character count.', highlight: await box(liCard), click: await pt(refineBtn) });
    await refineBtn.click();
    const refineDialog = panel.getByRole('dialog', { name: /^Refine/ });
    await expect(refineDialog).toBeVisible();
    await refineDialog.getByRole('button', { name: 'Stronger opening line' }).click();
    app({ panel: await snap('refine'), dur: 5.5, caption: 'Not quite right? Refine any card: pick a suggestion or say what to change, and continue in the same chat.', highlight: await box(refineDialog) });
    await panel.keyboard.press('Escape');
    await expect(refineDialog).toHaveCount(0);
    await settle();
    app({ panel: linkedin, dur: 2.5, caption: 'An X thread where every post fits in 280 characters.', click: await pt(panel.getByTestId('tab-x')) });
    await panel.getByTestId('tab-x').click();
    await toResults();
    app({ panel: await snap('x'), dur: 4.5, caption: 'An X thread where every post fits in 280 characters.', click: await pt(panel.getByTestId('tab-visuals')) });
    await panel.getByTestId('tab-visuals').click();
    await toResults();
    await expect(panel.getByTestId('output-visual.concept_map').getByTestId('mermaid-svg').locator('svg')).toBeVisible();
    app({ panel: await snap('visuals'), dur: 5.5, caption: 'A diagram of the key ideas, drawn right in the panel, and ready to export as SVG or PNG.', highlight: await box(panel.getByTestId('output-visual.concept_map')) });

    /* ---- Tone & style, Claude ---- */
    await toTop();
    await settle();
    const toneToggle = panel.getByTestId('controls').getByRole('button', { name: /Tone & style/ });
    app({ panel: await snap('top-with-results'), dur: 4.5, chapter: 'Tone, style and Claude', caption: 'Once there are results, the choices shrink so the results stay in view.', highlight: await box(panel.getByTestId('actions')), click: await pt(toneToggle) });
    await toneToggle.click();
    await panel.getByTestId('controls').evaluate((el) => {
      el.scrollIntoView({ block: 'start' });
      window.scrollBy(0, -60);
    });
    app({ panel: await snap('tone'), dur: 5.5, caption: 'Tone & style: sentiment, audience, length and formality, or write in your own voice.', highlight: await box(panel.getByTestId('controls')), click: await pt(toneToggle) });
    await toneToggle.click();
    await toTop();
    await settle();
    const claude = panel.getByRole('radiogroup', { name: 'AI provider' }).getByRole('radio', { name: /Claude/ });
    app({ panel: await snap('compact'), dur: 4, caption: 'Prefer Claude? Switch with one click.', highlight: await box(panel.getByRole('radiogroup', { name: 'AI provider' })), click: await pt(claude) });
    await claude.click();
    app({
      panel: await snap('claude'),
      dur: 4.5,
      caption: 'The same flow works with your own Claude account. No API keys anywhere.',
      highlight: await box(panel.getByRole('radiogroup', { name: 'AI provider' })),
      click: await pt(panel.getByTestId('change-source')),
    });

    /* ---- PDFs, library, dark mode ---- */
    await panel.getByTestId('change-source').click();
    await expect(panel.getByTestId('import-pdf')).toBeVisible();
    app({ panel: await snap('new-source'), dur: 3.5, chapter: 'PDFs, your library and dark mode', caption: 'PDFs and research papers work too.', click: await pt(panel.getByTestId('import-pdf')) });
    await panel.getByTestId('pdf-input').setInputFiles(join(FIXTURES, 'pdf', 'paper-2col.pdf'));
    await expect(panel.getByTestId('doc-title')).not.toContainText('Retrieval-Augmented', { timeout: 60_000 });
    await expect(panel.getByTestId('mode-picker')).toBeVisible();
    await expect(panel.getByTestId('change-source')).toHaveAttribute('aria-expanded', 'false');
    await dismissToasts();
    await toTop();
    const paperGoal = panel.getByTestId('task-research-pack');
    const isPaper = await paperGoal.isVisible();
    app({
      left: 'card:pdf',
      panel: await snap('pdf'),
      dur: 6,
      caption: isPaper
        ? 'Two-column papers are read in the right order, get a Paper review option, and can be sent as text, in parts or as an attachment.'
        : 'Two-column papers are read in the right order, and can be sent as text, in parts or as an attachment.',
      highlight: await box(isPaper ? paperGoal : panel.getByTestId('doc-title'), panel.getByTestId('mode-picker')),
      click: await pt(panel.getByTestId('open-library')),
    });
    await panel.getByTestId('open-library').click();
    await expect(panel.getByTestId('library-item')).toHaveCount(2);
    const articleItem = panel.getByTestId('library-item').filter({ hasText: 'Retrieval-Augmented' });
    app({
      left: 'card:pdf',
      panel: await snap('library'),
      dur: 5.5,
      caption: 'Everything stays in your browser, in a searchable local library. No account, no server, no telemetry.',
      highlight: await box(panel.getByTestId('library-search')),
      click: await pt(articleItem.getByRole('button').first()),
    });
    await articleItem.getByRole('button').first().click();
    await expect(panel.getByTestId('doc-title')).toContainText('Retrieval-Augmented');
    await panel.emulateMedia({ colorScheme: 'dark' });
    await toTop();
    await dismissToasts();
    app({ panel: await snap('dark'), dur: 5, caption: 'Light or dark: the panel follows your system theme.' });

    segs.push({
      kind: 'end',
      dur: 7,
      subtitle: 'Your AI account. Your data. One side panel.',
      lines: ['Works with ChatGPT and Claude: no API keys', 'Articles, LinkedIn, X and Reddit posts, papers and PDFs', 'Local-first: no server, no telemetry'],
      footer: 'Demo recorded from the extension with a sample article and a recorded sample answer.',
    });

    /* ---- Render and encode ---- */
    images.icon = `data:image/png;base64,${readFileSync(join(ROOT, 'public', 'icons', '128.png')).toString('base64')}`;
    const comp = await h.context.newPage();
    await comp.setViewportSize({ width: 1920, height: 1080 });
    await comp.setContent(readFileSync(join(ROOT, 'demo', 'compositor.html'), 'utf8'));
    await comp.evaluate((m) => (window as unknown as { loadImages: (m: Record<string, string>) => Promise<number> }).loadImages(m), images);
    const total: number = await comp.evaluate(([s, t]) => (window as unknown as { setTimeline: (s: unknown, t: string) => number }).setTimeline(s, t), [segs, pageTitle] as const);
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

    const thumb: string = await comp.evaluate((k) => (window as unknown as { renderThumbnail: (k: string) => string }).renderThumbnail(k), 'imported');
    writeFileSync(join(OUT_DIR, 'thumbnail.png'), Buffer.from(thumb, 'base64'));

    // Chapters for the YouTube description (YouTube needs 0:00 first and at least 10 s per chapter).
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
    writeFileSync(join(OUT_DIR, 'chapters.txt'), chapters.map((c) => `${mmss(c.at)} ${c.title}`).join('\n') + '\n');
    writeFileSync(
      join(OUT_DIR, 'recording.json'),
      JSON.stringify({ video: 'insightflow-ai-demo.mp4', seconds: total, frames, fps: FPS, size: { width: 1920, height: 1080 }, bytes: statSync(VIDEO).size, captions: segs.filter((s) => s.caption).map((s) => s.caption) }, null, 2) + '\n',
    );
  } finally {
    await h.context.close();
  }
});

async function shot(page: Page): Promise<string> {
  const buf = await page.screenshot({ type: 'jpeg', quality: 92, animations: 'disabled' });
  return `data:image/jpeg;base64,${buf.toString('base64')}`;
}

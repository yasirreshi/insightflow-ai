/**
 * The baseline task set: the same requests the side panel sends, built from the saved test pages
 * in tests/fixtures/site with the extension's own extraction and prompt code.
 *
 * Ten tasks cover every output shape the JSON schema has: prose, evidence-tagged bullets, a
 * LinkedIn post (3,000 chars), an X thread (280 weighted chars per post), Mermaid code, an
 * infographic brief, an image prompt, and the two long packs (11 and 18 sections).
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';
import { extractPage } from '../src/core/extraction/extract';
import { buildDocument } from '../src/core/document';
import { prepareJob } from '../src/core/jobs';
import { DEFAULT_SETTINGS } from '../src/core/settings';
import type { ApiProviderId, Job, SourceDocument, TaskId, TaskOptions } from '../src/core/types';

export interface BaselineTask {
  id: string;
  /** What the task exercises, for the results table. */
  label: string;
  source: { file: string; url: string };
  task: TaskId;
  options?: TaskOptions;
}

export const BASELINE: BaselineTask[] = [
  { id: 'article-quick', label: 'Quick summary (article)', source: { file: 'article.html', url: 'https://journal.example.org/2026/03/rag-in-production' }, task: 'quick' },
  { id: 'article-analyse', label: 'Critical analysis, 8 sections', source: { file: 'article.html', url: 'https://journal.example.org/2026/03/rag-in-production' }, task: 'analyse' },
  { id: 'article-explain', label: 'Explain simply, 6 sections', source: { file: 'article.html', url: 'https://journal.example.org/2026/03/rag-in-production' }, task: 'explain' },
  { id: 'article-linkedin', label: 'LinkedIn post (≤ 3,000 chars)', source: { file: 'article.html', url: 'https://journal.example.org/2026/03/rag-in-production' }, task: 'linkedin', options: { linkedinFormat: 'post' } },
  { id: 'article-x-thread', label: 'X thread (≤ 280 per post)', source: { file: 'article.html', url: 'https://journal.example.org/2026/03/rag-in-production' }, task: 'x', options: { xFormat: 'thread' } },
  { id: 'article-visual', label: 'Mermaid diagram + infographic + image prompt', source: { file: 'article.html', url: 'https://journal.example.org/2026/03/rag-in-production' }, task: 'visual' },
  { id: 'article-full-pack', label: 'Everything at once, 11 sections', source: { file: 'article.html', url: 'https://journal.example.org/2026/03/rag-in-production' }, task: 'full-pack' },
  { id: 'paper-research-pack', label: 'Paper review, 18 sections', source: { file: 'paper.html', url: 'https://papers.example.org/sma.html' }, task: 'research-pack' },
  { id: 'reddit-discuss', label: 'Reply to a Reddit thread', source: { file: 'reddit.html', url: 'https://www.reddit.com/r/programming/comments/abc/is_rust_worth_it/' }, task: 'discuss' },
  { id: 'news-summarise', label: 'Full summary of a short news page, 7 sections', source: { file: 'short.html', url: 'https://news.example.org/markets' }, task: 'summarise' },
];

const FIXTURES = join(import.meta.dirname, '..', 'tests', 'fixtures', 'site');
const docs = new Map<string, SourceDocument>();

/** Extract a saved page exactly as the content script does in the browser. */
export function loadDocument(file: string, url: string): SourceDocument {
  const key = `${file}|${url}`;
  let doc = docs.get(key);
  if (!doc) {
    const dom = new JSDOM(readFileSync(join(FIXTURES, file), 'utf8'), { url, pretendToBeVisual: true });
    doc = buildDocument(extractPage(dom.window.document, dom.window as unknown as Window, url, 'page'));
    docs.set(key, doc);
  }
  return doc;
}

/** The job (prompt + expected sections) the side panel would create for this task and model. */
export function jobFor(t: BaselineTask, provider: ApiProviderId): Job {
  const doc = loadDocument(t.source.file, t.source.url);
  return prepareJob({ doc, task: t.task, provider, mode: 'paste', settings: DEFAULT_SETTINGS, controls: DEFAULT_SETTINGS.controls, options: t.options });
}

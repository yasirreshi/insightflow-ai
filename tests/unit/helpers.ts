import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { JSDOM } from 'jsdom';

export const FIXTURES = resolve(__dirname, '../fixtures');

export function fixture(rel: string): string {
  return readFileSync(resolve(FIXTURES, rel), 'utf8');
}

export function fixtureBytes(rel: string): Uint8Array {
  return new Uint8Array(readFileSync(resolve(FIXTURES, rel)));
}

export function page(rel: string, url: string): { doc: Document; win: Window } {
  const dom = new JSDOM(fixture(rel), { url, pretendToBeVisual: true });
  return { doc: dom.window.document, win: dom.window as unknown as Window };
}

export function html(markup: string, url = 'https://example.org/post'): { doc: Document; win: Window } {
  const dom = new JSDOM(markup, { url, pretendToBeVisual: true });
  return { doc: dom.window.document, win: dom.window as unknown as Window };
}

export function reply(name: string, jobId: string, extra: Record<string, string> = {}): string {
  let t = fixture(`responses/${name}`).replaceAll('{{JOB}}', jobId);
  for (const [k, v] of Object.entries(extra)) t = t.replaceAll(`{{${k}}}`, v);
  return t;
}

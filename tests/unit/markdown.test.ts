// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { renderMarkdown } from '../../src/core/render/markdown';

function dom(html: string): HTMLElement {
  const el = document.createElement('div');
  el.innerHTML = html;
  return el;
}

function hasHandlers(root: HTMLElement): boolean {
  return [...root.querySelectorAll('*')].some((e) => [...e.attributes].some((a) => a.name.startsWith('on')));
}

describe('sanitised Markdown rendering of imported replies', () => {
  it('keeps single line breaks from AI replies (label lines in briefs stay on separate lines)', () => {
    const root = dom(renderMarkdown('**Purpose:** Explain the rollout.\n**Audience:** Engineering managers.'));
    expect(root.querySelectorAll('br')).toHaveLength(1);
    expect(root.querySelectorAll('p')).toHaveLength(1);
  });

  it('renders Markdown with raw HTML disabled', () => {
    const html = renderMarkdown('# Title\n\n**bold** <b>raw</b> <script>alert(1)</script>');
    expect(html).toContain('<h1>Title</h1>');
    expect(html).toContain('<strong>bold</strong>');
    expect(html).not.toContain('<script');
    expect(html).not.toContain('<b>raw</b>');
    expect(html).toContain('&lt;b&gt;raw&lt;/b&gt;');
  });

  it('removes javascript: and data: links and hardens normal links', () => {
    const html = renderMarkdown('[a](javascript:alert(1)) [b](data:text/html,hi) [c](https://example.org) <javascript:alert(2)>');
    const links = [...dom(html).querySelectorAll('a')].map((a) => a.getAttribute('href'));
    expect(links).toEqual(['https://example.org']); // unsafe links stay inert text
    expect(html).toContain('href="https://example.org"');
    expect(html).toContain('rel="noopener noreferrer nofollow"');
    expect(html).toContain('target="_blank"');
  });

  it('never renders images (no remote requests from imported content)', () => {
    const html = renderMarkdown('![tracker](https://evil.example/pixel.gif)');
    expect(html).not.toContain('<img');
  });

  it('renders evidence tags as Source / Interpretation badges', () => {
    const html = renderMarkdown('- [S] From the source\n- [I] My inference');
    expect(html).toContain('if-badge-s');
    expect(html).toContain('>Source<');
    expect(html).toContain('if-badge-i');
  });

  it('strips event handlers even if HTML slipped through', () => {
    const root = dom(renderMarkdown('<img src=x onerror=alert(1)>\n\n<a href="#" onclick="x()">y</a>\n\n<svg onload=alert(1)>'));
    expect(hasHandlers(root)).toBe(false);
    expect(root.querySelector('img, svg, script')).toBeNull();
    // The raw HTML is shown as text, not executed.
    expect(root.textContent).toContain('<img src=x onerror=alert(1)>');
  });
});

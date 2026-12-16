import MarkdownIt from 'markdown-it';
import DOMPurify from 'dompurify';

/**
 * Markdown rendering for imported (untrusted) AI output.
 * - markdown-it with raw HTML disabled,
 * - images disabled (no remote requests from imported content),
 * - DOMPurify with a strict allow-list as a second layer,
 * - links open in a new tab without referrer/opener.
 */
// breaks: AI replies use single newlines as line breaks (e.g. "**Purpose:** …" lines in briefs), as chat UIs render them.
const md = new MarkdownIt({ html: false, linkify: true, breaks: true, typographer: false });
md.disable(['image']);

const ALLOWED_TAGS = ['p', 'br', 'strong', 'em', 'b', 'i', 'code', 'pre', 'blockquote', 'ul', 'ol', 'li', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'hr', 'table', 'thead', 'tbody', 'tr', 'th', 'td', 'a', 'span', 's', 'del'];
const ALLOWED_ATTR = ['href', 'title', 'class', 'colspan', 'rowspan', 'start'];

let hooked = false;
function ensureHooks(purify: typeof DOMPurify) {
  if (hooked) return;
  hooked = true;
  purify.addHook('afterSanitizeAttributes', (node) => {
    if (node.tagName === 'A') {
      const href = node.getAttribute('href') ?? '';
      if (!/^(https?:|mailto:)/i.test(href)) node.removeAttribute('href');
      node.setAttribute('target', '_blank');
      node.setAttribute('rel', 'noopener noreferrer nofollow');
    }
  });
}

/** Wrap [S] / [I] evidence tags in badge spans (after Markdown rendering, before sanitising). */
function evidenceBadges(html: string): string {
  return html
    .replace(/\[S\]/g, '<span class="if-badge if-badge-s" title="Supported by the source">Source</span>')
    .replace(/\[I\]/g, '<span class="if-badge if-badge-i" title="AI interpretation or outside knowledge">Interpretation</span>');
}

export function renderMarkdown(markdown: string, purify: typeof DOMPurify = DOMPurify): string {
  ensureHooks(purify);
  const html = evidenceBadges(md.render(markdown));
  return purify.sanitize(html, {
    ALLOWED_TAGS,
    ALLOWED_ATTR,
    ALLOW_DATA_ATTR: false,
    ALLOWED_URI_REGEXP: /^(?:https?:|mailto:)/i,
  }) as string;
}

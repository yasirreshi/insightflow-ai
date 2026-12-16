import type { Block, SourceKind } from '../types';
import { collapse, richText } from './dom';

/**
 * Platform adapters read only what is already rendered in the page the user is viewing.
 * Social sites change their markup often; every adapter returns null when it cannot find
 * content, and the caller falls back to general extraction or the user's selection.
 */
export interface AdapterResult {
  kind: SourceKind;
  title: string;
  authors: string[];
  publishedAt?: string;
  blocks: Block[];
  method: string;
  confidence: number;
  warnings: string[];
}

type PostBlock = Extract<Block, { type: 'post' }>;

function firstText(root: ParentNode, selectors: string[]): string {
  for (const s of selectors) {
    const el = root.querySelector(s);
    const t = el ? collapse(el.textContent ?? '') : '';
    if (t) return t;
  }
  return '';
}

function titleFrom(author: string | undefined, text: string, platform: string): string {
  const snippet = collapse(text).slice(0, 80);
  return `${author ? `${author} on ${platform}` : platform}: “${snippet}${text.length > 80 ? '…' : ''}”`;
}

// ---------------------------------------------------------------- X / Twitter
interface XPost {
  name?: string;
  handle?: string;
  time?: string;
  text: string;
  statusId?: string;
}

export function extractX(doc: Document, url: string): AdapterResult | null {
  const articles = Array.from(doc.querySelectorAll('article[data-testid="tweet"]'));
  if (!articles.length) return null;
  const posts: XPost[] = articles
    .map((a) => {
      const userEl = a.querySelector('[data-testid="User-Name"]');
      const userText = userEl ? richText(userEl) : '';
      const handle = /@[\w_]{1,15}/.exec(userText)?.[0];
      const name = userText.split('\n').map((s) => s.trim()).find((s) => s && !s.startsWith('@') && s !== '·');
      const timeEl = a.querySelector('time');
      const link = timeEl?.closest('a')?.getAttribute('href') ?? '';
      const textEl = a.querySelector('[data-testid="tweetText"]');
      return {
        name,
        handle,
        time: timeEl?.getAttribute('datetime') ?? undefined,
        text: textEl ? richText(textEl) : '',
        statusId: /status\/(\d+)/.exec(link)?.[1],
      };
    })
    .filter((p) => p.text);
  if (!posts.length) return null;

  const statusId = /status\/(\d+)/.exec(url)?.[1];
  let mainIdx = statusId ? posts.findIndex((p) => p.statusId === statusId) : 0;
  if (mainIdx < 0) mainIdx = 0;
  const main = posts[mainIdx]!;
  // A thread is the run of consecutive posts by the main author around the main post.
  let start = mainIdx;
  while (start > 0 && posts[start - 1]!.handle && posts[start - 1]!.handle === main.handle) start--;
  let end = mainIdx;
  while (end + 1 < posts.length && posts[end + 1]!.handle === main.handle) end++;
  const thread = posts.slice(start, end + 1);
  const replies = posts.slice(end + 1).slice(0, 25);
  const author = [main.name, main.handle].filter(Boolean).join(' ');

  const blocks: Block[] = [
    ...thread.map((p, i): PostBlock => ({ type: 'post', author: [p.name, p.handle].filter(Boolean).join(' '), time: p.time?.slice(0, 10), text: p.text, role: i === 0 ? 'main' : 'thread' })),
  ];
  if (replies.length) {
    blocks.push({ type: 'heading', level: 2, text: 'Visible replies' });
    blocks.push(...replies.map((p): PostBlock => ({ type: 'post', author: [p.name, p.handle].filter(Boolean).join(' '), time: p.time?.slice(0, 10), text: p.text, role: 'reply' })));
  }
  const warnings = ['Only posts currently loaded on the page are included. Scroll to load the full thread or replies before extracting if you need them.'];
  if (replies.length) warnings.push(`Included ${replies.length} visible repl${replies.length === 1 ? 'y' : 'ies'} as discussion context.`);
  return {
    kind: 'x',
    title: titleFrom(author || undefined, thread.map((t) => t.text).join(' '), 'X'),
    authors: author ? [author] : [],
    publishedAt: main.time?.slice(0, 10),
    blocks,
    method: thread.length > 1 ? 'adapter:x-thread' : 'adapter:x',
    confidence: 0.85,
    warnings,
  };
}

// ---------------------------------------------------------------- LinkedIn
const LI_POST = ['div.feed-shared-update-v2', 'div[data-urn*="urn:li:activity"]', 'article[data-urn]', 'div.occludable-update'];
const LI_TEXT = ['.update-components-text', '.feed-shared-update-v2__description', '.feed-shared-inline-show-more-text', '.feed-shared-text', '.attributed-text-segment-list__content'];
const LI_AUTHOR = ['.update-components-actor__title span[aria-hidden="true"]', '.update-components-actor__name', '.feed-shared-actor__name', '.update-components-actor__title'];
const LI_TIME = ['.update-components-actor__sub-description span[aria-hidden="true"]', '.update-components-actor__sub-description', '.feed-shared-actor__sub-description'];
const LI_COMMENT = ['article.comments-comment-entity', '.comments-comment-item', 'article.comments-comment-item'];
const LI_COMMENT_TEXT = ['.comments-comment-item__main-content', '.comments-comment-item-content-body', '.update-components-text'];
const LI_COMMENT_AUTHOR = ['.comments-post-meta__name-text span[aria-hidden="true"]', '.comments-post-meta__name-text', '.comments-comment-meta__description-title'];

export function extractLinkedIn(doc: Document, url: string): AdapterResult | null {
  // Long-form LinkedIn articles (/pulse/) read best with general article extraction.
  if (/\/pulse\//.test(url)) return null;
  let containers: Element[] = [];
  for (const sel of LI_POST) {
    containers = Array.from(doc.querySelectorAll(sel)).filter((c) => !c.parentElement?.closest(sel));
    if (containers.length) break;
  }
  const withText = containers.filter((c) => firstText(c, LI_TEXT));
  if (!withText.length) return null;
  const single = /\/(posts|feed\/update)\//.test(url);
  const post = withText[0]!;
  const textEl = LI_TEXT.map((s) => post.querySelector(s)).find(Boolean)!;
  const text = richText(textEl).replace(/…\s*(see more|more)$/i, '').trim();
  const author = firstText(post, LI_AUTHOR);
  const time = firstText(post, LI_TIME).split('•')[0]?.trim();
  const blocks: Block[] = [{ type: 'post', author: author || undefined, time: time || undefined, text, role: 'main' }];
  const comments = LI_COMMENT.flatMap((s) => Array.from(post.querySelectorAll(s)));
  const uniqComments = [...new Set(comments)].slice(0, 25);
  const replyBlocks: PostBlock[] = [];
  for (const c of uniqComments) {
    const t = firstText(c, LI_COMMENT_TEXT);
    if (t) replyBlocks.push({ type: 'post', author: firstText(c, LI_COMMENT_AUTHOR) || undefined, text: t, role: 'reply' });
  }
  if (replyBlocks.length) blocks.push({ type: 'heading', level: 2, text: 'Visible comments' }, ...replyBlocks);
  const warnings: string[] = [];
  if (!single && withText.length > 1) warnings.push(`This page shows ${withText.length} posts; InsightFlow used the first one. To analyse a different post, select its text and choose “Analyse selection”.`);
  if (/see more$/i.test(collapse(textEl.textContent ?? ''))) warnings.push('The post may be collapsed (“…see more”). Expand it on LinkedIn and extract again for the full text.');
  if (replyBlocks.length) warnings.push(`Included ${replyBlocks.length} visible comment(s) as discussion context.`);
  return {
    kind: 'linkedin',
    title: titleFrom(author || undefined, text, 'LinkedIn'),
    authors: author ? [author] : [],
    blocks,
    method: 'adapter:linkedin',
    confidence: single ? 0.85 : 0.65,
    warnings,
  };
}

// ---------------------------------------------------------------- Reddit
export function extractReddit(doc: Document): AdapterResult | null {
  // New Reddit (shreddit web components)
  const sp = doc.querySelector('shreddit-post');
  if (sp) {
    const title = sp.getAttribute('post-title') ?? firstText(sp, ['[slot="title"]', 'h1']);
    const author = sp.getAttribute('author') ?? '';
    const created = sp.getAttribute('created-timestamp') ?? undefined;
    const bodyEl = sp.querySelector('[slot="text-body"]') ?? doc.querySelector('[id$="-post-rtjson-content"]');
    const body = bodyEl ? richText(bodyEl) : '';
    const blocks: Block[] = [{ type: 'post', author: author ? `u/${author}` : undefined, time: created?.slice(0, 10), text: [title, body].filter(Boolean).join('\n\n'), role: 'main' }];
    const comments = Array.from(doc.querySelectorAll('shreddit-comment'))
      .filter((c) => Number(c.getAttribute('depth') ?? '0') <= 2)
      .slice(0, 30)
      .map((c): PostBlock | null => {
        const el = c.querySelector(':scope > [slot="comment"]') ?? c.querySelector('[id$="-comment-rtjson-content"]');
        const t = el ? richText(el) : '';
        const depth = Number(c.getAttribute('depth') ?? '0');
        return t ? { type: 'post', author: `${'↳'.repeat(depth)}u/${c.getAttribute('author') ?? 'unknown'}`, text: t, role: 'reply' } : null;
      })
      .filter((b): b is PostBlock => !!b);
    if (comments.length) blocks.push({ type: 'heading', level: 2, text: 'Visible comments' }, ...comments);
    return {
      kind: 'reddit',
      title: title || titleFrom(author, body, 'Reddit'),
      authors: author ? [`u/${author}`] : [],
      publishedAt: created?.slice(0, 10),
      blocks,
      method: 'adapter:reddit',
      confidence: body || title ? 0.85 : 0.5,
      warnings: comments.length ? [`Included ${comments.length} visible comment(s); collapsed or unloaded comments are not included.`] : [],
    };
  }
  // Old Reddit
  const thing = doc.querySelector('.thing.link');
  if (thing) {
    const title = firstText(thing, ['a.title']);
    const author = firstText(thing, ['.author']);
    const time = thing.querySelector('time')?.getAttribute('datetime')?.slice(0, 10);
    const bodyEl = thing.querySelector('.usertext-body .md');
    const blocks: Block[] = [{ type: 'post', author: author ? `u/${author}` : undefined, time, text: [title, bodyEl ? richText(bodyEl) : ''].filter(Boolean).join('\n\n'), role: 'main' }];
    const comments = Array.from(doc.querySelectorAll('.commentarea .comment'))
      .slice(0, 30)
      .map((c): PostBlock | null => {
        const md = c.querySelector(':scope > .entry .usertext-body .md');
        const t = md ? richText(md) : '';
        return t ? { type: 'post', author: `u/${firstText(c, ['.entry .author']) || 'unknown'}`, text: t, role: 'reply' } : null;
      })
      .filter((b): b is PostBlock => !!b);
    if (comments.length) blocks.push({ type: 'heading', level: 2, text: 'Visible comments' }, ...comments);
    return { kind: 'reddit', title, authors: author ? [`u/${author}`] : [], publishedAt: time, blocks, method: 'adapter:old-reddit', confidence: 0.8, warnings: [] };
  }
  return null;
}

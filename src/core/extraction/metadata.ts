import type { SourceKind } from '../types';

export interface PageMetadata {
  title?: string;
  authors: string[];
  publishedAt?: string;
  siteName?: string;
  description?: string;
  language?: string;
  jsonLdTypes: string[];
  isAccessibleForFree?: boolean;
  isScholarly: boolean;
}

type Json = Record<string, unknown>;

const ARTICLE_TYPES = /^(Article|NewsArticle|BlogPosting|ScholarlyArticle|TechArticle|Report|SocialMediaPosting|DiscussionForumPosting|AnalysisNewsArticle|OpinionNewsArticle|ReportageNewsArticle|MedicalScholarlyArticle|WebPage|QAPage|Posting)$/;

function asArray<T>(v: T | T[] | undefined | null): T[] {
  return v == null ? [] : Array.isArray(v) ? v : [v];
}

function flattenLd(node: unknown, out: Json[]): void {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    node.forEach((n) => flattenLd(n, out));
    return;
  }
  const obj = node as Json;
  out.push(obj);
  if (obj['@graph']) flattenLd(obj['@graph'], out);
  if (obj.mainEntity) flattenLd(obj.mainEntity, out);
}

function types(o: Json): string[] {
  return asArray(o['@type'] as string | string[]).map(String);
}

function personNames(v: unknown): string[] {
  return asArray(v as unknown[])
    .map((a) => (typeof a === 'string' ? a : a && typeof a === 'object' ? String((a as Json).name ?? '') : ''))
    .map((s) => s.trim())
    .filter((s) => s && !/^https?:/.test(s));
}

/** Normalise a date string to YYYY-MM-DD when possible. */
export function normaliseDate(s: string | undefined | null): string | undefined {
  if (!s) return undefined;
  const t = s.trim();
  const iso = /^(\d{4})[-/](\d{1,2})(?:[-/](\d{1,2}))?/.exec(t);
  if (iso) return `${iso[1]}-${iso[2]!.padStart(2, '0')}${iso[3] ? `-${iso[3].padStart(2, '0')}` : ''}`;
  const d = new Date(t);
  // Use local calendar fields: toISOString() would shift the date across the UTC boundary.
  if (!Number.isNaN(d.getTime()) && /\d{4}/.test(t)) return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  return undefined;
}

function meta(doc: Document, ...names: string[]): string | undefined {
  for (const n of names) {
    const el = doc.querySelector(`meta[property="${n}"], meta[name="${n}"], meta[itemprop="${n}"]`);
    const c = el?.getAttribute('content')?.trim();
    if (c) return c;
  }
  return undefined;
}

function metaAll(doc: Document, name: string): string[] {
  return Array.from(doc.querySelectorAll(`meta[name="${name}"], meta[property="${name}"]`))
    .map((m) => m.getAttribute('content')?.trim() ?? '')
    .filter(Boolean);
}

export function readJsonLd(doc: Document): Json[] {
  const out: Json[] = [];
  doc.querySelectorAll('script[type="application/ld+json"]').forEach((s) => {
    try {
      flattenLd(JSON.parse(s.textContent ?? ''), out);
    } catch {
      /* malformed JSON-LD is common; ignore */
    }
  });
  return out;
}

export function extractMetadata(doc: Document): PageMetadata {
  const ld = readJsonLd(doc);
  const article = ld.find((o) => types(o).some((t) => ARTICLE_TYPES.test(t) && t !== 'WebPage')) ?? ld.find((o) => types(o).includes('WebPage'));
  const ldTypes = [...new Set(ld.flatMap(types))];

  const citationAuthors = metaAll(doc, 'citation_author');
  const dcCreators = metaAll(doc, 'dc.creator').concat(metaAll(doc, 'DC.creator'));
  const ldAuthors = article ? personNames(article.author ?? article.creator) : [];
  const metaAuthor = meta(doc, 'author', 'article:author', 'parsely-author', 'sailthru.author', 'byl');
  const authors = citationAuthors.length
    ? citationAuthors
    : ldAuthors.length
      ? ldAuthors
      : dcCreators.length
        ? dcCreators
        : metaAuthor && !/^https?:/.test(metaAuthor)
          ? metaAuthor.replace(/^by\s+/i, '').split(/\s*(?:,|;| and )\s*/).filter(Boolean)
          : [];

  const title =
    meta(doc, 'citation_title') ??
    (article ? String(article.headline ?? article.name ?? '') || undefined : undefined) ??
    meta(doc, 'og:title', 'twitter:title', 'dc.title') ??
    (doc.title?.trim() || undefined);

  const published = normaliseDate(
    meta(doc, 'citation_publication_date', 'citation_date', 'citation_online_date') ??
      (article ? (article.datePublished as string) ?? (article.dateCreated as string) : undefined) ??
      meta(doc, 'article:published_time', 'og:published_time', 'date', 'dc.date', 'DC.date', 'parsely-pub-date', 'pubdate', 'publish-date') ??
      doc.querySelector('time[datetime]')?.getAttribute('datetime'),
  );

  const publisher = article?.publisher as Json | undefined;
  const siteName = meta(doc, 'og:site_name', 'citation_journal_title', 'application-name') ?? (publisher && typeof publisher === 'object' ? String(publisher.name ?? '') || undefined : undefined);
  const free = article?.isAccessibleForFree;

  return {
    title: title?.replace(/\s+/g, ' ').trim(),
    authors: [...new Set(authors.map((a) => a.replace(/\s+/g, ' ').trim()))].slice(0, 30),
    publishedAt: published,
    siteName,
    description: meta(doc, 'description', 'og:description', 'twitter:description', 'citation_abstract'),
    language: doc.documentElement.getAttribute('lang') ?? undefined,
    jsonLdTypes: ldTypes,
    isAccessibleForFree: free === false || free === 'False' || free === 'false' ? false : free === true || free === 'True' ? true : undefined,
    isScholarly: !!meta(doc, 'citation_title') || ldTypes.includes('ScholarlyArticle') || !!doc.querySelector('.ltx_document, .ltx_page_main'),
  };
}

export function detectKind(url: string, doc: Document, md: PageMetadata): SourceKind {
  let host = '';
  let path = '';
  try {
    const u = new URL(url);
    host = u.hostname.replace(/^www\./, '');
    path = u.pathname;
  } catch {
    /* about:blank etc. */
  }
  if (/(^|\.)(x|twitter)\.com$/.test(host)) return 'x';
  if (/(^|\.)linkedin\.com$/.test(host)) return 'linkedin';
  if (/(^|\.)reddit\.com$/.test(host)) return 'reddit';
  if (md.isScholarly || /(^|\.)arxiv\.org$/.test(host) && /^\/(abs|html)\//.test(path)) return 'paper-html';
  const generator = doc.querySelector('meta[name="generator"]')?.getAttribute('content') ?? '';
  if (
    /^(docs|developer|developers|learn|devdocs)\./.test(host) ||
    /\/(docs?|documentation|reference|api|guide|guides|manual)(\/|$)/i.test(path) ||
    md.jsonLdTypes.includes('TechArticle') ||
    /docusaurus|mkdocs|sphinx|gitbook|vitepress|readthedocs/i.test(generator)
  )
    return 'docs';
  if (md.jsonLdTypes.includes('BlogPosting') || /\/blog\//i.test(path) || /(^|\.)(medium\.com|substack\.com|dev\.to|hashnode\.dev|ghost\.io|wordpress\.com|blogspot\.com)$/.test(host)) return 'blog';
  return 'article';
}

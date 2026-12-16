import { xLength, X_LIMIT } from './counter';

export interface AttributionSource {
  title: string;
  url?: string;
  authors?: string[];
}

export function attributionLine(src: AttributionSource): string {
  const by = src.authors?.length ? ` by ${src.authors.slice(0, 2).join(' & ')}${src.authors.length > 2 ? ' et al.' : ''}` : '';
  return `Source: ${src.title}${by}${src.url ? ` — ${src.url}` : ''}`;
}

/** Append a source credit unless the text already contains the link. */
export function withAttribution(text: string, src: AttributionSource): string {
  if (src.url && text.includes(src.url)) return text;
  return `${text.trimEnd()}\n\n${attributionLine(src)}`;
}

/**
 * For threads: add the link to the last post if it fits, otherwise as an extra post.
 * `reserve` keeps room for a numbering prefix added afterwards.
 */
export function threadWithAttribution(posts: string[], src: AttributionSource, reserve = 0): string[] {
  if (!posts.length || (src.url && posts.some((p) => p.includes(src.url!)))) return posts;
  const short = src.url ? `Source: ${src.url}` : `Source: ${src.title}`;
  const last = posts[posts.length - 1]!;
  if (xLength(`${last}\n\n${short}`) <= X_LIMIT - reserve) return [...posts.slice(0, -1), `${last}\n\n${short}`];
  return [...posts, short];
}

/**
 * Character counting for social platforms.
 *
 * X uses weighted counting (twitter-text v3 rules): code points in the ranges below count 1,
 * everything else counts 2, every emoji counts 2, and every http(s) URL counts 23.
 * LinkedIn counts characters (we count Unicode code points).
 */
const LIGHT_RANGES: [number, number][] = [
  [0x0000, 0x10ff],
  [0x2000, 0x200d],
  [0x2010, 0x201f],
  [0x2032, 0x2037],
];

export const X_LIMIT = 280;
export const X_URL_LENGTH = 23;
export const LIMITS = {
  x: 280,
  'linkedin-post': 3000,
  'linkedin-comment': 1250,
  'linkedin-article': 110000,
  discussion: 10000,
} as const;
export type Platform = keyof typeof LIMITS;

const URL_RE = /https?:\/\/[^\s<>"')\]]+/g;
const EMOJI_RE = /\p{Extended_Pictographic}|\p{Regional_Indicator}/u;

function graphemes(s: string): string[] {
  if (typeof Intl !== 'undefined' && 'Segmenter' in Intl) {
    const seg = new Intl.Segmenter('en', { granularity: 'grapheme' });
    return Array.from(seg.segment(s), (x) => x.segment);
  }
  return Array.from(s);
}

function weight(cp: number): number {
  return LIGHT_RANGES.some(([a, b]) => cp >= a && cp <= b) ? 1 : 2;
}

export function xLength(text: string): number {
  const normalised = text.normalize('NFC');
  let total = 0;
  const withoutUrls = normalised.replace(URL_RE, () => {
    total += X_URL_LENGTH;
    return '';
  });
  for (const g of graphemes(withoutUrls)) {
    if (EMOJI_RE.test(g)) {
      total += 2;
      continue;
    }
    for (const ch of g) total += weight(ch.codePointAt(0)!);
  }
  return total;
}

export function charLength(text: string): number {
  return Array.from(text).length;
}

export function platformLength(platform: Platform, text: string): number {
  return platform === 'x' ? xLength(text) : charLength(text);
}

export function counterState(platform: Platform, text: string): { length: number; max: number; over: boolean; near: boolean } {
  const length = platformLength(platform, text);
  const max = LIMITS[platform];
  return { length, max, over: length > max, near: length > max * 0.9 && length <= max };
}

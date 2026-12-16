import { X_LIMIT, xLength } from './counter';

/** "1/ text", "1/8 text", "(1/5) text", "1. text", "2) text", "Tweet 3: text". */
const NUMBERED = /^\s*(?:\(?(\d{1,2})\s*(?:\/\s*\d{1,2}\s*\)?|[\/.:)]\)?)|(?:tweet|post)\s+\d{1,2}\s*[:.-])\s+/i;
const NUMBER_PREFIX = /^\s*\(?\d{1,2}\s*\/\s*\d{0,2}\s*\)?\s+/;
/** Only the unambiguous parenthesised form is stripped from the end, e.g. "(2/5)". */
const NUMBER_SUFFIX = /\s*\(\d{1,2}\s*\/\s*\d{1,2}\)\s*$/;

/** Parse an AI-written thread into individual posts. */
export function parseThread(text: string): string[] {
  const t = text.replace(/\r\n?/g, '\n').trim();
  if (!t) return [];
  const lines = t.split('\n');
  const numberedStarts = lines.filter((l) => NUMBERED.test(l)).length;
  let posts: string[];
  if (numberedStarts >= 2) {
    posts = [];
    let cur: string[] | null = null;
    for (const line of lines) {
      if (NUMBERED.test(line)) {
        if (cur) posts.push(cur.join('\n'));
        cur = [line.replace(NUMBERED, '')];
      } else if (cur) {
        cur.push(line);
      } else if (line.trim()) {
        cur = [line];
      }
    }
    if (cur) posts.push(cur.join('\n'));
  } else if (/^\s*(-{3,}|\*{3,})\s*$/m.test(t)) {
    posts = t.split(/^\s*(?:-{3,}|\*{3,})\s*$/m);
  } else {
    posts = t.split(/\n\s*\n/);
  }
  return posts.map((p) => p.replace(NUMBER_SUFFIX, '').trim()).filter(Boolean);
}

function splitSentences(s: string): string[] {
  const m = s.match(/[^.!?…]+(?:[.!?…]+["'”’)]*\s*|$)/g);
  return (m ?? [s]).map((x) => x).filter((x) => x.trim());
}

/** Split one over-long post into pieces that each fit `max` (weighted), at sentence then word boundaries. */
export function splitPost(text: string, max: number): string[] {
  if (xLength(text) <= max) return [text.trim()];
  const out: string[] = [];
  let cur = '';
  const push = () => {
    if (cur.trim()) out.push(cur.trim());
    cur = '';
  };
  for (const sentence of splitSentences(text)) {
    if (xLength(cur + sentence) <= max) {
      cur += sentence;
      continue;
    }
    push();
    if (xLength(sentence) <= max) {
      cur = sentence;
      continue;
    }
    for (const word of sentence.split(/(\s+)/)) {
      if (xLength(cur + word) <= max) cur += word;
      else {
        push();
        if (xLength(word) <= max) cur = word.trimStart();
        else {
          // A single token longer than the limit (rare): hard-split by characters, losing nothing.
          let chunk = '';
          for (const ch of word) {
            if (xLength(chunk + ch) > max) {
              out.push(chunk);
              chunk = '';
            }
            chunk += ch;
          }
          cur = chunk;
        }
      }
    }
  }
  push();
  return out;
}

export interface ThreadOptions {
  max?: number;
  numbering?: boolean;
}

/** Re-split a thread so every post fits, then renumber as "1/N". */
export function splitThread(text: string, opts: ThreadOptions = {}): string[] {
  const max = opts.max ?? X_LIMIT;
  const numbering = opts.numbering ?? true;
  const raw = parseThread(text).map((p) => p.replace(NUMBER_PREFIX, ''));
  const room = numbering ? max - NUMBERING_RESERVE : max;
  const posts = raw.flatMap((p) => splitPost(p, room));
  if (!numbering) return posts;
  return posts.map((p, i) => `${i + 1}/${posts.length} ${p}`);
}

/** Room a "12/12 " numbering prefix needs. */
export const NUMBERING_RESERVE = 6;

/** Prefix posts with "i/N" (posts are stored without numbers; numbering is applied for display and copying). */
export function numberPosts(posts: string[]): string[] {
  return posts.map((p, i) => `${i + 1}/${posts.length} ${p.replace(NUMBER_PREFIX, '')}`);
}

export function joinThread(posts: string[]): string {
  return posts.join('\n\n');
}

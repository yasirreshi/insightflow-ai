import type { ProviderBudget } from '../types';
import { estimateTokens } from '../util/tokens';

export interface Segment {
  index: number; // 1-based
  text: string;
  start: number;
  end: number;
  firstHeading?: string;
  pageRange?: string;
  chars: number;
  tokens: number;
}

const HEADING = /^#{1,6}\s+\S|^\[\[Page \d+\]\]/;
const PAGE = /\[\[Page (\d+)\]\]/g;

/** Split into units at blank lines; each unit keeps its trailing separator so units concatenate back exactly. */
function units(text: string): string[] {
  const out: string[] = [];
  const re = /\n[ \t]*\n+/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    out.push(text.slice(last, m.index + m[0].length));
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

/** Losslessly split an over-long unit at sentence, then word, then character boundaries. */
function splitUnit(unit: string, max: number): string[] {
  const out: string[] = [];
  const sentences = unit.match(/[^.!?\n]*(?:[.!?]+["'”’)\]]*|\n|$)\s*/g)?.filter((s) => s.length) ?? [unit];
  let cur = '';
  const flush = () => {
    if (cur) out.push(cur);
    cur = '';
  };
  for (const s of sentences) {
    if (cur.length + s.length <= max) {
      cur += s;
      continue;
    }
    flush();
    if (s.length <= max) {
      cur = s;
      continue;
    }
    for (const w of s.match(/\S+\s*|\s+/g) ?? [s]) {
      if (cur.length + w.length <= max) cur += w;
      else {
        flush();
        if (w.length <= max) cur = w;
        else for (let i = 0; i < w.length; i += max) out.push(w.slice(i, i + max));
      }
    }
  }
  flush();
  return out;
}

function describe(text: string, startPage: number | undefined): { firstHeading?: string; pageRange?: string; endPage?: number } {
  const heading = /^#{1,6}\s+(.+)$/m.exec(text)?.[1]?.trim();
  const pages = [...text.matchAll(PAGE)].map((m) => Number(m[1]));
  const first = startPage ?? pages[0];
  const last = pages.length ? pages[pages.length - 1] : startPage;
  let pageRange: string | undefined;
  if (first !== undefined && last !== undefined) pageRange = first === last ? `page ${first}` : `pages ${first}–${last}`;
  return { firstHeading: heading, pageRange, endPage: last };
}

/**
 * Split text into parts of at most `maxChars`, preferring heading and page boundaries.
 * Guarantee: parts.map(p => p.text).join('') === text (nothing is dropped or truncated).
 */
export function segmentText(text: string, maxChars: number): Segment[] {
  if (maxChars < 200) throw new Error('Part budget is too small (minimum 200 characters).');
  const pieces = units(text).flatMap((u) => (u.length > maxChars ? splitUnit(u, maxChars) : [u]));
  const parts: string[] = [];
  let cur: string[] = [];
  let curLen = 0;
  for (const piece of pieces) {
    if (curLen + piece.length > maxChars && cur.length) {
      // Prefer to cut at the last heading/page boundary in the second half of the current part.
      let cut = cur.length;
      let acc = 0;
      for (let i = 0; i < cur.length; i++) {
        if (i > 0 && HEADING.test(cur[i]!.trimStart()) && acc >= maxChars * 0.5) cut = i;
        acc += cur[i]!.length;
      }
      const carry = cur.slice(cut);
      parts.push(cur.slice(0, cut).join(''));
      cur = carry;
      curLen = carry.reduce((n, s) => n + s.length, 0);
      if (curLen + piece.length > maxChars && cur.length) {
        parts.push(cur.join(''));
        cur = [];
        curLen = 0;
      }
    }
    cur.push(piece);
    curLen += piece.length;
  }
  if (cur.length) parts.push(cur.join(''));

  const segments: Segment[] = [];
  let offset = 0;
  let carriedPage: number | undefined;
  parts.forEach((p, i) => {
    const startsWithMarker = /^\s*\[\[Page \d+\]\]/.test(p);
    const d = describe(p, startsWithMarker ? undefined : carriedPage);
    carriedPage = d.endPage ?? carriedPage;
    segments.push({
      index: i + 1,
      text: p,
      start: offset,
      end: offset + p.length,
      firstHeading: d.firstHeading,
      pageRange: d.pageRange,
      chars: p.length,
      tokens: estimateTokens(p),
    });
    offset += p.length;
  });
  return segments;
}

export interface BudgetCheck {
  promptChars: number;
  promptTokens: number;
  budgetChars: number;
  fits: boolean;
  ratio: number;
}

export function checkBudget(prompt: string, budget: ProviderBudget): BudgetCheck {
  return {
    promptChars: prompt.length,
    promptTokens: estimateTokens(prompt),
    budgetChars: budget.promptChars,
    fits: prompt.length <= budget.promptChars,
    ratio: prompt.length / budget.promptChars,
  };
}

export interface ChatPlan {
  chat: number;
  parts: number[];
  tokens: number;
}

/** Typical reply size assumed when planning cumulative conversation usage. */
export const REPLY_TOKENS_PER_PART = 900;

/**
 * Group part prompts into conversations so that each conversation's cumulative usage
 * (prompts + expected replies) stays within the advisory conversation budget.
 */
export function planConversations(partPromptTokens: number[], budget: ProviderBudget, replyTokens = REPLY_TOKENS_PER_PART): ChatPlan[] {
  const plans: ChatPlan[] = [];
  let cur: ChatPlan = { chat: 1, parts: [], tokens: 0 };
  partPromptTokens.forEach((t, i) => {
    const cost = t + replyTokens;
    if (cur.parts.length && cur.tokens + cost > budget.conversationTokens) {
      plans.push(cur);
      cur = { chat: cur.chat + 1, parts: [], tokens: 0 };
    }
    cur.parts.push(i + 1);
    cur.tokens += cost;
  });
  if (cur.parts.length) plans.push(cur);
  return plans;
}

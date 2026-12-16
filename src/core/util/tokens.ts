/**
 * Rough token estimate. Providers do not expose tokenizers to the browser, so all
 * budgets in InsightFlow are advisory estimates (see LIMITATIONS.md).
 * ~4 characters per token for Latin text; CJK characters count about one token each.
 */
export function estimateTokens(text: string): number {
  if (!text) return 0;
  let cjk = 0;
  for (const ch of text) {
    const cp = ch.codePointAt(0)!;
    if ((cp >= 0x3040 && cp <= 0x30ff) || (cp >= 0x3400 && cp <= 0x9fff) || (cp >= 0xac00 && cp <= 0xd7af)) cjk++;
  }
  const rest = text.length - cjk;
  return Math.ceil(rest / 4 + cjk);
}

export function wordCount(text: string): number {
  const m = text.match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu);
  return m ? m.length : 0;
}

export function formatNumber(n: number): string {
  return n.toLocaleString('en-US');
}

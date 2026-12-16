/**
 * InsightFlow response marker contract (v1).
 *
 *   <<<IF:BEGIN job=IF-7K3Q9M task=full-pack>>>
 *   <<<IF:SECTION summary.thirty_second>>>
 *   ...Markdown content...
 *   <<<IF:SECTION x.thread>>>
 *   ...
 *   <<<IF:END job=IF-7K3Q9M>>>
 *
 * Markers sit on their own lines. The parser tolerates common formatting damage
 * (bold/italics/backticks/heading hashes/blockquote, backslash escapes, extra spaces).
 */
export const CONTRACT_VERSION = 1;

export function beginMarker(jobId: string, task: string): string {
  return `<<<IF:BEGIN job=${jobId} task=${task}>>>`;
}

export function sectionMarker(sectionId: string): string {
  return `<<<IF:SECTION ${sectionId}>>>`;
}

export function endMarker(jobId: string): string {
  return `<<<IF:END job=${jobId}>>>`;
}

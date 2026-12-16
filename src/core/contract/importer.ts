import type { Job, Output } from '../types';
import type { Library } from '../library/repo';
import { joinRaw, parseResponse, type ParseResult } from './parser';

export interface ImportOutcome {
  job: Job;
  parse: ParseResult;
  outputs: Output[];
}

export type ImportMode = 'replace' | 'append' | 'reparse';

/** Map a parsed section id onto the id stored for this job (part suffixes, refine targets). */
function storedSectionId(job: Job, id: string, parse: ParseResult, targetSection?: string): string {
  if ((job.task === 'refine' || job.task === 'visual-fix') && targetSection) {
    // Refinements always land on the output being refined.
    if (parse.sections.length === 1 || id === targetSection || id === 'unparsed') return targetSection;
  }
  // Part outputs are namespaced per part ("part.summary@3"); a duplicate becomes another version.
  if (job.task === 'part' && job.partIndex) return `${id.replace(/#\d+$/, '')}@${job.partIndex}`;
  return id;
}

/**
 * Import (or re-import) an AI reply into a job. The raw text is always preserved on the job,
 * so the reply can be re-parsed later.
 */
export async function importResponse(lib: Library, job: Job, raw: string, mode: ImportMode = 'replace'): Promise<ImportOutcome> {
  const raws = mode === 'append' ? [...job.raw, raw] : mode === 'reparse' ? (raw ? [raw] : job.raw) : [raw];
  const text = joinRaw(raws);
  const parse = parseResponse(text, job.expectedSections);
  if (parse.jobId && parse.jobId !== job.id) {
    parse.warnings.unshift(`This reply carries job id ${parse.jobId}, but it was imported into ${job.id}.`);
  }
  let target: Output | undefined;
  if (job.targetOutputId) target = await lib.getOutput(job.targetOutputId);
  const outputs: Output[] = [];
  if (!parse.looksLikePrompt) {
    for (const s of parse.sections) {
      if (!s.content.trim()) continue;
      const sid = storedSectionId(job, s.id, parse, target?.sectionId);
      const source = job.task === 'refine' || job.task === 'visual-fix' ? 'refine' : 'import';
      const docId = target?.docId ?? job.docId;
      outputs.push(await lib.addOutputVersion(docId, sid, s.content, { source, provider: job.provider, jobId: job.id }));
    }
  }
  const status: Job['status'] = !outputs.length ? 'pending' : parse.truncated || parse.missing.length ? 'partial' : 'imported';
  const updated: Job = { ...job, raw: raws, status, importedAt: outputs.length ? new Date().toISOString() : job.importedAt, warnings: parse.warnings };
  await lib.putJob(updated);
  return { job: updated, parse, outputs };
}

/** Choose the pending job a pasted reply belongs to. */
export function matchJob(raw: string, jobs: Job[]): { job?: Job; byId: boolean; jobId?: string } {
  const parse = parseResponse(raw);
  if (parse.jobId) {
    const job = jobs.find((j) => j.id === parse.jobId);
    return { job, byId: !!job, jobId: parse.jobId };
  }
  const pending = jobs.filter((j) => j.status === 'pending' || j.status === 'partial');
  return { job: pending.length === 1 ? pending[0] : undefined, byId: false };
}

import type { Job, Output } from '../types';
import type { Library } from '../library/repo';
import type { RunResult } from './runner';

/**
 * Store the result of an API run: each section becomes (a new version of) an output card, exactly
 * like an imported chat reply, and the job keeps every attempt for inspection.
 */
export async function importStructured(lib: Library, job: Job, result: RunResult, now = new Date()): Promise<{ job: Job; outputs: Output[] }> {
  const { record } = result;
  const target = job.targetOutputId ? await lib.getOutput(job.targetOutputId) : undefined;
  const refining = job.task === 'refine' || job.task === 'visual-fix';
  const outputs: Output[] = [];
  for (const s of result.sections) {
    let sectionId = s.id;
    if (refining && target) sectionId = target.sectionId;
    else if (job.task === 'part' && job.partIndex) sectionId = `${s.id.replace(/[#@]\d+$/, '')}@${job.partIndex}`;
    outputs.push(await lib.addOutputVersion(target?.docId ?? job.docId, sectionId, s.content, { source: refining ? 'refine' : 'import', provider: job.provider, model: record.model, jobId: job.id }));
  }
  const final = record.attempts[record.attempts.length - 1];
  const warnings = record.valid ? [] : (final?.issues ?? []).map((i) => `${i.path}: ${i.message}`);
  if (!record.valid && outputs.length) warnings.unshift(`The reply still failed validation after ${record.attempts.length === 1 ? 'one attempt' : 'a retry'}; ${outputs.length} valid section${outputs.length === 1 ? ' was' : 's were'} kept.`);
  const updated: Job = {
    ...job,
    raw: record.attempts.map((a) => a.raw),
    api: record,
    status: record.valid ? 'imported' : outputs.length ? 'partial' : 'failed',
    importedAt: outputs.length ? now.toISOString() : job.importedAt,
    warnings,
  };
  await lib.putJob(updated);
  return { job: updated, outputs };
}

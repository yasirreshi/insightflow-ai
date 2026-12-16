import type { Job, Output, Settings, SourceDocument } from '../types';
import type { Library } from './repo';

export const BACKUP_FORMAT = 'insightflow-backup';
export const BACKUP_VERSION = 1;

export interface Backup {
  format: typeof BACKUP_FORMAT;
  version: number;
  exportedAt: string;
  app: string;
  documents: SourceDocument[];
  outputs: Output[];
  jobs: Job[];
  settings?: Partial<Settings>;
}

export async function createBackup(lib: Library, settings?: Partial<Settings>, now = new Date()): Promise<Backup> {
  const [documents, outputs, jobs] = await Promise.all([lib.db.documents.toArray(), lib.db.outputs.toArray(), lib.db.jobs.toArray()]);
  return { format: BACKUP_FORMAT, version: BACKUP_VERSION, exportedAt: now.toISOString(), app: 'InsightFlow AI', documents, outputs, jobs, settings };
}

function isObj(x: unknown): x is Record<string, unknown> {
  return !!x && typeof x === 'object' && !Array.isArray(x);
}

/** Validate an untrusted backup file. Throws a readable error if it is not a usable backup. */
export function validateBackup(data: unknown): Backup {
  if (!isObj(data)) throw new Error('This file is not an InsightFlow backup (expected a JSON object).');
  if (data.format !== BACKUP_FORMAT) throw new Error('This file is not an InsightFlow backup (missing format marker).');
  if (typeof data.version !== 'number' || data.version > BACKUP_VERSION) throw new Error(`Unsupported backup version ${String(data.version)}. Update InsightFlow and try again.`);
  for (const key of ['documents', 'outputs', 'jobs'] as const) {
    if (!Array.isArray(data[key])) throw new Error(`Backup is missing the “${key}” list.`);
  }
  const docs = data.documents as unknown[];
  docs.forEach((d, i) => {
    if (!isObj(d) || typeof d.id !== 'string' || typeof d.text !== 'string' || typeof d.title !== 'string') throw new Error(`Document #${i + 1} in the backup is invalid.`);
  });
  (data.outputs as unknown[]).forEach((o, i) => {
    if (!isObj(o) || typeof o.id !== 'string' || typeof o.docId !== 'string' || !Array.isArray(o.versions)) throw new Error(`Output #${i + 1} in the backup is invalid.`);
  });
  (data.jobs as unknown[]).forEach((j, i) => {
    if (!isObj(j) || typeof j.id !== 'string' || typeof j.docId !== 'string') throw new Error(`Job #${i + 1} in the backup is invalid.`);
  });
  return data as unknown as Backup;
}

export interface RestoreSummary {
  documents: number;
  outputs: number;
  jobs: number;
  skipped: number;
}

/**
 * Restore a backup. "merge" keeps the newer copy of any record that exists in both places;
 * "replace" wipes the library first.
 */
export async function restoreBackup(lib: Library, backup: Backup, mode: 'merge' | 'replace' = 'merge'): Promise<RestoreSummary> {
  const db = lib.db;
  const summary: RestoreSummary = { documents: 0, outputs: 0, jobs: 0, skipped: 0 };
  await db.transaction('rw', db.documents, db.outputs, db.jobs, db.kv, async () => {
    if (mode === 'replace') await Promise.all([db.documents.clear(), db.outputs.clear(), db.jobs.clear()]);
    for (const d of backup.documents) {
      const cur = mode === 'merge' ? await db.documents.get(d.id) : undefined;
      if (cur && cur.updatedAt > d.updatedAt) {
        summary.skipped++;
        continue;
      }
      await db.documents.put({ ...d, tags: d.tags ?? [], textVersions: d.textVersions ?? [], saved: !!d.saved });
      summary.documents++;
    }
    for (const o of backup.outputs) {
      const cur = mode === 'merge' ? await db.outputs.get(o.id) : undefined;
      if (cur && cur.updatedAt > o.updatedAt) {
        summary.skipped++;
        continue;
      }
      await db.outputs.put(o);
      summary.outputs++;
    }
    for (const j of backup.jobs) {
      const cur = mode === 'merge' ? await db.jobs.get(j.id) : undefined;
      if (cur && (cur.importedAt ?? cur.createdAt) > (j.importedAt ?? j.createdAt)) {
        summary.skipped++;
        continue;
      }
      await db.jobs.put(j);
      summary.jobs++;
    }
  });
  return summary;
}

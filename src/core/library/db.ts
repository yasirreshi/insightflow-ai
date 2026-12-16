import Dexie, { type Table } from 'dexie';
import type { Job, Output, SourceDocument } from '../types';

export interface KvRow {
  key: string;
  value: unknown;
}

/** IndexedDB schema. Booleans are not indexable in IndexedDB, so `saved` is filtered in memory. */
export class InsightDB extends Dexie {
  documents!: Table<SourceDocument, string>;
  outputs!: Table<Output, string>;
  jobs!: Table<Job, string>;
  kv!: Table<KvRow, string>;

  constructor(name = 'insightflow') {
    super(name);
    this.version(1).stores({
      documents: 'id, contentHash, url, kind, updatedAt, lastOpenedAt, *tags',
      outputs: 'id, docId, sectionId, [docId+sectionId], updatedAt',
      jobs: 'id, docId, status, createdAt',
      kv: 'key',
    });
  }
}

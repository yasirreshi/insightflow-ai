import { isApiProvider, type Job, type Output, type OutputVersionSource, type ProviderId, type SourceDocument } from '../types';
import { routeSection } from '../prompts/sections';
import { canonicalUrl } from '../util/hash';
import { newId } from '../util/ids';
import { InsightDB } from './db';

export type DocFilter = 'all' | 'saved' | 'recent';

export interface DuplicateInfo {
  existing: SourceDocument;
  reason: 'same-content' | 'same-url-changed';
  outputs: number;
}

/** Repository over the local IndexedDB library. No network access, no Chrome APIs. */
export class Library {
  constructor(readonly db: InsightDB = new InsightDB()) {}

  // ---------------- documents
  async putDocument(doc: SourceDocument): Promise<SourceDocument> {
    await this.db.documents.put(doc);
    return doc;
  }

  getDocument(id: string): Promise<SourceDocument | undefined> {
    return this.db.documents.get(id);
  }

  async listDocuments(filter: DocFilter = 'all', tag?: string): Promise<SourceDocument[]> {
    let docs = await this.db.documents.orderBy('lastOpenedAt').reverse().toArray();
    if (filter === 'saved') docs = docs.filter((d) => d.saved);
    if (filter === 'recent') docs = docs.slice(0, 30);
    if (tag) docs = docs.filter((d) => d.tags.includes(tag));
    return docs;
  }

  async allTags(): Promise<string[]> {
    const keys = (await this.db.documents.orderBy('tags').uniqueKeys()) as string[];
    return keys.sort((a, b) => a.localeCompare(b));
  }

  async touch(id: string): Promise<void> {
    await this.db.documents.update(id, { lastOpenedAt: new Date().toISOString() });
  }

  async setSaved(id: string, saved: boolean): Promise<void> {
    await this.db.documents.update(id, { saved, updatedAt: new Date().toISOString() });
  }

  async setTags(id: string, tags: string[]): Promise<void> {
    const clean = [...new Set(tags.map((t) => t.trim().toLowerCase().replace(/^#/, '')).filter(Boolean))].slice(0, 20);
    await this.db.documents.update(id, { tags: clean, updatedAt: new Date().toISOString() });
  }

  async deleteDocument(id: string): Promise<void> {
    await this.db.transaction('rw', this.db.documents, this.db.outputs, this.db.jobs, async () => {
      await this.db.outputs.where('docId').equals(id).delete();
      await this.db.jobs.where('docId').equals(id).delete();
      await this.db.documents.delete(id);
    });
  }

  /** Find an existing library document with the same content, or the same URL with changed content. */
  async findDuplicate(doc: SourceDocument): Promise<DuplicateInfo | null> {
    const sameHash = (await this.db.documents.where('contentHash').equals(doc.contentHash).toArray()).find((d) => d.id !== doc.id);
    if (sameHash) return { existing: sameHash, reason: 'same-content', outputs: await this.db.outputs.where('docId').equals(sameHash.id).count() };
    const url = canonicalUrl(doc.url);
    if (url && doc.kind !== 'selection') {
      const all = await this.db.documents.toArray();
      const candidates = all.filter((d) => d.id !== doc.id && d.kind !== 'selection' && canonicalUrl(d.url) === url);
      // Offer the copy that holds the user's work: the most recent one with outputs, else the most recent.
      const ranked = await Promise.all(candidates.map(async (d) => ({ d, outputs: await this.db.outputs.where('docId').equals(d.id).count() })));
      ranked.sort((a, b) => Number(b.outputs > 0) - Number(a.outputs > 0) || b.d.updatedAt.localeCompare(a.d.updatedAt));
      const best = ranked[0];
      if (best) return { existing: best.d, reason: 'same-url-changed', outputs: best.outputs };
    }
    return null;
  }

  // ---------------- outputs
  listOutputs(docId: string): Promise<Output[]> {
    return this.db.outputs.where('docId').equals(docId).sortBy('createdAt');
  }

  getOutput(id: string): Promise<Output | undefined> {
    return this.db.outputs.get(id);
  }

  async countOutputs(docId: string): Promise<number> {
    return this.db.outputs.where('docId').equals(docId).count();
  }

  /** Add content for a section: creates the output card or appends a version to it. */
  async addOutputVersion(
    docId: string,
    sectionId: string,
    content: string,
    meta: { source: OutputVersionSource; provider?: ProviderId; model?: string; jobId?: string },
  ): Promise<Output> {
    const now = new Date().toISOString();
    const existing = await this.db.outputs.where('[docId+sectionId]').equals([docId, sectionId]).first();
    if (existing) {
      const cur = existing.versions[existing.current];
      if (cur && cur.content === content && cur.jobId === meta.jobId) return existing;
      const versions = [...existing.versions, { content, at: now, ...meta }];
      const updated: Output = { ...existing, versions, current: versions.length - 1, updatedAt: now };
      await this.db.outputs.put(updated);
      return updated;
    }
    const route = routeSection(sectionId);
    const out: Output = {
      id: newId('out'),
      docId,
      sectionId,
      title: route.title,
      tab: route.tab,
      group: route.group,
      versions: [{ content, at: now, ...meta }],
      current: 0,
      createdAt: now,
      updatedAt: now,
    };
    await this.db.outputs.put(out);
    return out;
  }

  async editOutput(id: string, content: string): Promise<Output> {
    const o = await this.db.outputs.get(id);
    if (!o) throw new Error('Output not found');
    const now = new Date().toISOString();
    const versions = [...o.versions, { content, at: now, source: 'edit' as const }];
    const updated = { ...o, versions, current: versions.length - 1, updatedAt: now };
    await this.db.outputs.put(updated);
    return updated;
  }

  async restoreVersion(id: string, index: number): Promise<Output> {
    const o = await this.db.outputs.get(id);
    if (!o || !o.versions[index]) throw new Error('Version not found');
    const v = o.versions[index]!;
    const now = new Date().toISOString();
    const versions = [...o.versions, { ...v, at: now, source: 'restore' as const }];
    const updated = { ...o, versions, current: versions.length - 1, updatedAt: now };
    await this.db.outputs.put(updated);
    return updated;
  }

  async deleteOutput(id: string): Promise<void> {
    await this.db.outputs.delete(id);
  }

  // ---------------- jobs
  async putJob(job: Job): Promise<Job> {
    await this.db.jobs.put(job);
    return job;
  }

  getJob(id: string): Promise<Job | undefined> {
    return this.db.jobs.get(id);
  }

  listJobs(docId: string): Promise<Job[]> {
    return this.db.jobs.where('docId').equals(docId).reverse().sortBy('createdAt');
  }

  /** Hand-off jobs waiting for a pasted answer. API jobs never wait for a paste, so they are not listed. */
  async pendingJobs(): Promise<Job[]> {
    const jobs = await this.db.jobs.where('status').anyOf('pending', 'partial').toArray();
    return jobs.filter((j) => !isApiProvider(j.provider)).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async deleteJob(id: string): Promise<void> {
    await this.db.jobs.delete(id);
  }

  async jobIdExists(id: string): Promise<boolean> {
    return (await this.db.jobs.get(id)) !== undefined;
  }

  // ---------------- everything
  async wipe(): Promise<void> {
    await this.db.transaction('rw', this.db.documents, this.db.outputs, this.db.jobs, this.db.kv, async () => {
      await Promise.all([this.db.documents.clear(), this.db.outputs.clear(), this.db.jobs.clear(), this.db.kv.clear()]);
    });
  }

  async stats(): Promise<{ documents: number; saved: number; outputs: number; jobs: number }> {
    const docs = await this.db.documents.toArray();
    return { documents: docs.length, saved: docs.filter((d) => d.saved).length, outputs: await this.db.outputs.count(), jobs: await this.db.jobs.count() };
  }
}

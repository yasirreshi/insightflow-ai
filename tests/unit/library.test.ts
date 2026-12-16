import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { InsightDB } from '../../src/core/library/db';
import { Library } from '../../src/core/library/repo';
import { manualDocument, applyTextEdit } from '../../src/core/document';
import { prepareJob } from '../../src/core/jobs';
import { importResponse, matchJob } from '../../src/core/contract/importer';
import { buildIndex } from '../../src/core/library/search';
import { createBackup, restoreBackup, validateBackup } from '../../src/core/library/backup';
import { documentToMarkdown } from '../../src/core/library/exportMarkdown';
import { DEFAULT_SETTINGS } from '../../src/core/settings';
import { reply } from './helpers';

let n = 0;
let lib: Library;
beforeEach(async () => {
  lib = new Library(new InsightDB(`test-${n++}`));
});

function doc(title = 'RAG in Production', text = 'Retrieval improved from 61% to 87%. Median time fell to 2.9 minutes.', url = 'https://journal.example.org/rag') {
  return manualDocument(title, text, url);
}

function job(d: ReturnType<typeof doc>, task: 'full-pack' | 'summarise' | 'linkedin' = 'full-pack', provider: 'chatgpt' | 'claude' = 'chatgpt') {
  return prepareJob({ doc: d, task, provider, mode: 'paste', settings: DEFAULT_SETTINGS, controls: DEFAULT_SETTINGS.controls });
}

describe('local library (IndexedDB)', () => {
  it('stores documents, marks saved, tags and lists recent first', async () => {
    const a = await lib.putDocument(doc('A', 'alpha text'));
    const b = await lib.putDocument({ ...doc('B', 'beta text'), lastOpenedAt: new Date(Date.now() + 1000).toISOString() });
    await lib.setSaved(a.id, true);
    await lib.setTags(a.id, ['#AI', 'rag', 'ai', '  ']);
    expect((await lib.listDocuments('all')).map((d) => d.id)).toEqual([b.id, a.id]);
    expect((await lib.listDocuments('saved')).map((d) => d.id)).toEqual([a.id]);
    expect((await lib.getDocument(a.id))!.tags).toEqual(['ai', 'rag']);
    expect(await lib.allTags()).toEqual(['ai', 'rag']);
    expect((await lib.listDocuments('all', 'rag')).map((d) => d.id)).toEqual([a.id]);
  });

  it('detects duplicates by content and by URL with changed content', async () => {
    const original = await lib.putDocument(doc());
    const same = doc();
    expect((await lib.findDuplicate(same))?.reason).toBe('same-content');
    expect((await lib.findDuplicate(same))?.existing.id).toBe(original.id);
    const changed = doc('RAG in Production', 'Updated article text.', 'https://journal.example.org/rag/?utm_source=news#top');
    expect((await lib.findDuplicate(changed))?.reason).toBe('same-url-changed');
    expect(await lib.findDuplicate(doc('Other', 'Different', 'https://other.example.org'))).toBeNull();
  });

  it('for a changed page, offers the earlier copy that holds outputs over a newer empty copy', async () => {
    const withWork = await lib.putDocument({ ...doc(), updatedAt: '2026-01-01T00:00:00.000Z' });
    await lib.addOutputVersion(withWork.id, 'summary.thirty_second', 'Summary.', { source: 'import' });
    await lib.putDocument({ ...doc('RAG in Production', 'Fresh copy text.'), updatedAt: '2026-02-01T00:00:00.000Z' });
    const changed = doc('RAG in Production', 'Changed again.');
    const dup = await lib.findDuplicate(changed);
    expect(dup?.reason).toBe('same-url-changed');
    expect(dup?.existing.id).toBe(withWork.id);
    expect(dup?.outputs).toBe(1);
  });

  it('imports a reply into a job, creates outputs per section and keeps the raw text', async () => {
    const d = await lib.putDocument(doc());
    const j = await lib.putJob(job(d));
    const raw = reply('chatgpt-full-pack.txt', j.id);
    const out = await importResponse(lib, j, raw);
    expect(out.job.status).toBe('imported');
    expect(out.job.raw).toEqual([raw]);
    expect(out.outputs).toHaveLength(11);
    const outputs = await lib.listOutputs(d.id);
    expect(new Set(outputs.map((o) => o.tab))).toEqual(new Set(['summary', 'analysis', 'linkedin', 'x', 'visuals']));
    const li = outputs.find((o) => o.sectionId === 'linkedin.post')!;
    expect(li.versions[0]).toMatchObject({ source: 'import', provider: 'chatgpt', jobId: j.id });
    // Re-parsing the same raw reply does not create duplicate versions.
    await importResponse(lib, out.job, '', 'reparse');
    expect((await lib.getOutput(li.id))!.versions).toHaveLength(1);
  });

  it('a second provider run adds versions to the same cards (version history)', async () => {
    const d = await lib.putDocument(doc());
    const j1 = await lib.putJob(job(d, 'full-pack', 'chatgpt'));
    await importResponse(lib, j1, reply('chatgpt-full-pack.txt', j1.id));
    const j2 = await lib.putJob(job(d, 'full-pack', 'claude'));
    await importResponse(lib, j2, reply('claude-full-pack.txt', j2.id));
    const li = (await lib.listOutputs(d.id)).find((o) => o.sectionId === 'linkedin.post')!;
    expect(li.versions.map((v) => v.provider)).toEqual(['chatgpt', 'claude']);
    expect(li.current).toBe(1);
    const edited = await lib.editOutput(li.id, 'My edit');
    expect(edited.versions).toHaveLength(3);
    expect(edited.versions[2]).toMatchObject({ source: 'edit', content: 'My edit' });
    const restored = await lib.restoreVersion(li.id, 0);
    expect(restored.versions[restored.current]!.provider).toBe('chatgpt');
    expect(restored.versions[restored.current]!.source).toBe('restore');
  });

  it('handles truncated replies as partial jobs and completes them with a continuation', async () => {
    const d = await lib.putDocument(doc());
    const j = await lib.putJob(job(d, 'summarise'));
    const first = await importResponse(lib, j, reply('truncated.txt', j.id).trimEnd());
    expect(first.job.status).toBe('partial');
    expect(first.parse.truncated).toBe(true);
    const second = await importResponse(lib, first.job, reply('continuation.txt', j.id), 'append');
    expect(second.job.raw).toHaveLength(2);
    expect(second.parse.truncated).toBe(false);
    const exec = (await lib.listOutputs(d.id)).find((o) => o.sectionId === 'summary.executive')!;
    expect(exec.versions[exec.current]!.content).toContain('mid-sentence, continuing');
  });

  it('routes refine replies to the target output as a new version', async () => {
    const d = await lib.putDocument(doc());
    const j = await lib.putJob(job(d));
    await importResponse(lib, j, reply('chatgpt-full-pack.txt', j.id));
    const li = (await lib.listOutputs(d.id)).find((o) => o.sectionId === 'linkedin.post')!;
    const r = await lib.putJob(
      prepareJob({ doc: d, task: 'refine', provider: 'claude', mode: 'paste', settings: DEFAULT_SETTINGS, controls: DEFAULT_SETTINGS.controls, refine: { target: { outputId: li.id, sectionId: li.sectionId, title: li.title, content: 'x' }, instruction: 'shorter', sameChat: true } }),
    );
    // The model used no markers at all — the whole reply still lands on the refined card.
    await importResponse(lib, r, 'A much shorter post.');
    const after = (await lib.getOutput(li.id))!;
    expect(after.versions[after.current]).toMatchObject({ content: 'A much shorter post.', source: 'refine', provider: 'claude' });
  });

  it('matches pasted replies to pending jobs by job id', async () => {
    const d = await lib.putDocument(doc());
    const a = await lib.putJob(job(d));
    const b = await lib.putJob(job(d, 'summarise'));
    expect(matchJob(reply('chatgpt-full-pack.txt', a.id), [a, b])).toMatchObject({ byId: true, job: { id: a.id } });
    expect(matchJob('no marker', [a, b]).job).toBeUndefined();
    expect(matchJob('no marker', [a]).job?.id).toBe(a.id);
    expect((await lib.pendingJobs()).map((x) => x.id).sort()).toEqual([a.id, b.id].sort());
  });

  it('keeps edited source text versions and can revert', async () => {
    const d = doc();
    const e = applyTextEdit(d, 'Edited text');
    expect(e.text).toBe('Edited text');
    expect(e.textVersions[0]!.text).toBe(d.text);
    expect(e.contentHash).not.toBe(d.contentHash);
    expect(e.originalText).toBe(d.originalText);
  });

  it('searches titles, body text, outputs and tags', async () => {
    const d1 = await lib.putDocument(doc('Retrieval systems', 'Hybrid BM25 retrieval with reranking.'));
    const d2 = await lib.putDocument(doc('Cloud costs', 'Delete staging environments on Fridays.', 'https://x.example.org'));
    await lib.setTags(d2.id, ['finops']);
    await lib.addOutputVersion(d2.id, 'linkedin.post', 'Visibility drives savings', { source: 'import', provider: 'claude' });
    const idx = buildIndex(await lib.listDocuments(), await lib.db.outputs.toArray());
    expect(idx.search('rerank')[0]!.id).toBe(d1.id);
    expect(idx.search('finops')[0]!.id).toBe(d2.id);
    expect(idx.search('savings')[0]!.id).toBe(d2.id);
    expect(idx.search('')).toEqual([]);
  });

  it('deletes a document together with its outputs and jobs', async () => {
    const d = await lib.putDocument(doc());
    const j = await lib.putJob(job(d));
    await importResponse(lib, j, reply('chatgpt-full-pack.txt', j.id));
    await lib.deleteDocument(d.id);
    expect(await lib.listOutputs(d.id)).toEqual([]);
    expect(await lib.getJob(j.id)).toBeUndefined();
  });

  it('persists across database connections (simulated restart)', async () => {
    const name = `persist-${Date.now()}`;
    const first = new Library(new InsightDB(name));
    const d = await first.putDocument({ ...doc(), saved: true });
    first.db.close();
    const second = new Library(new InsightDB(name));
    expect((await second.getDocument(d.id))?.saved).toBe(true);
  });
});

describe('backup and restore', () => {
  it('round-trips the whole library into an empty profile', async () => {
    const d = await lib.putDocument({ ...doc(), saved: true, tags: ['rag'] });
    const j = await lib.putJob(job(d));
    await importResponse(lib, j, reply('chatgpt-full-pack.txt', j.id));
    const backup = JSON.parse(JSON.stringify(await createBackup(lib, { attribution: false })));
    const fresh = new Library(new InsightDB(`restore-${n++}`));
    const summary = await restoreBackup(fresh, validateBackup(backup), 'merge');
    expect(summary).toMatchObject({ documents: 1, outputs: 11, jobs: 1, skipped: 0 });
    expect(await fresh.getDocument(d.id)).toEqual(await lib.getDocument(d.id));
    expect((await fresh.listOutputs(d.id)).length).toBe(11);
    expect((await fresh.getJob(j.id))!.raw[0]).toContain(j.id);
  });

  it('merge keeps newer local copies; replace wipes first', async () => {
    const d = await lib.putDocument(doc());
    const backup = await createBackup(lib);
    await lib.putDocument({ ...d, title: 'Newer local title', updatedAt: new Date(Date.now() + 60000).toISOString() });
    const s = await restoreBackup(lib, backup, 'merge');
    expect(s.skipped).toBe(1);
    expect((await lib.getDocument(d.id))!.title).toBe('Newer local title');
    await lib.putDocument(doc('Extra', 'extra text', 'https://e.example.org'));
    await restoreBackup(lib, backup, 'replace');
    expect((await lib.listDocuments()).map((x) => x.title)).toEqual(['RAG in Production']);
  });

  it('rejects files that are not valid backups', () => {
    expect(() => validateBackup([])).toThrow(/not an InsightFlow backup/);
    expect(() => validateBackup({ format: 'other' })).toThrow(/missing format marker/);
    expect(() => validateBackup({ format: 'insightflow-backup', version: 99, documents: [], outputs: [], jobs: [] })).toThrow(/Unsupported backup version/);
    expect(() => validateBackup({ format: 'insightflow-backup', version: 1, documents: [{ id: 1 }], outputs: [], jobs: [] })).toThrow(/Document #1/);
  });

  it('exports a document and its outputs as Markdown', async () => {
    const d = await lib.putDocument({ ...doc(), tags: ['rag'] });
    const j = await lib.putJob(job(d));
    await importResponse(lib, j, reply('chatgpt-full-pack.txt', j.id));
    const md = documentToMarkdown(d, await lib.listOutputs(d.id), { includeSource: true });
    expect(md).toMatch(/^---\ntitle: "RAG in Production"/);
    expect(md).toContain('## Summary');
    expect(md).toContain('### LinkedIn post');
    expect(md).toContain('[Source] Top-3 retrieval accuracy');
    expect(md).toContain('```mermaid');
    expect(md).toContain('## Source text');
  });
});

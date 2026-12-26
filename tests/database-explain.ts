import mongoose from 'mongoose';
import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';

const password = process.env.CRM_MONGO_PASSWORD;
if (!password) throw Error('Missing local environment');
const database = `crm_explain_${randomUUID().replaceAll('-', '')}`;
const evidence: Record<string, unknown> = { database, started: new Date().toISOString(), fixture: { documents: 4000, updates: 12000, snapshots: 2000, reviews: 2000 } };
function stats(raw: unknown) {
  const explain = raw as { executionStats: { nReturned: number; totalDocsExamined: number; totalKeysExamined: number; executionTimeMillis: number }; queryPlanner: { winningPlan: unknown } };
  return { returned: explain.executionStats.nReturned, examined: explain.executionStats.totalDocsExamined, keysExamined: explain.executionStats.totalKeysExamined, executionMs: explain.executionStats.executionTimeMillis, plan: explain.queryPlanner.winningPlan };
}
try {
  await mongoose.connect(`mongodb://crm_admin:${encodeURIComponent(password)}@127.0.0.1:27181/${database}?authSource=admin&replicaSet=crmrs&directConnection=true`);
  const db = mongoose.connection.db!;
  const docs = db.collection('documents'), updates = db.collection('crdt_updates'), snapshots = db.collection('snapshots'), decisions = db.collection('review_decisions');
  await docs.insertMany(Array.from({ length: 4000 }, (_, i) => ({ tenant: `tenant-${i % 20}`, project: `project-${Math.floor(i / 20) % 5}`, key: String(i).padStart(8, '0'), title: `Synthetic specification ${i}` })));
  await updates.insertMany(Array.from({ length: 12000 }, (_, i) => ({ tenant: `tenant-${i % 20}`, document: `document-${Math.floor(i / 20) % 4}`, sequence: Math.floor(i / 80), bytes: Buffer.alloc(64) })));
  await snapshots.insertMany(Array.from({ length: 2000 }, (_, i) => ({ tenant: `tenant-${i % 20}`, document: `document-${Math.floor(i / 20) % 4}`, kind: i % 3 ? 'compaction' : 'review', sequence: Math.floor(i / 80), hash: 'synthetic-fixture' })));
  await decisions.insertMany(Array.from({ length: 2000 }, (_, i) => ({ tenant: `tenant-${i % 20}`, document: `document-${Math.floor(i / 20) % 4}`, review: `review-${Math.floor(i / 80)}`, reviewer: `reviewer-${i % 3}` })));
  const queries = {
    projectListing: () => docs.find({ tenant: 'tenant-1', project: 'project-2', key: { $gt: '00001000' } }).sort({ key: 1 }).limit(25),
    updateReconstruction: () => updates.find({ tenant: 'tenant-1', document: 'document-1', sequence: { $gt: 30, $lte: 90 } }).sort({ sequence: 1 }),
    latestSnapshot: () => snapshots.find({ tenant: 'tenant-1', document: 'document-1', kind: 'compaction', sequence: { $lte: 20 } }).sort({ sequence: -1 }).limit(1),
    reviewDecisions: () => decisions.find({ tenant: 'tenant-1', document: 'document-1', review: 'review-3' }),
    titleSearch: () => docs.find({ tenant: 'tenant-1', project: 'project-2', title: { $regex: 'Specification', $options: 'i' } }).sort({ key: 1 }).limit(25),
  };
  const measure = async () => Object.fromEntries(await Promise.all(Object.entries(queries).map(async ([name, query]) => [name, stats(await query().explain('executionStats'))])));
  evidence.before = await measure();
  const storage = async () => Object.fromEntries(await Promise.all(['documents', 'crdt_updates', 'snapshots', 'review_decisions'].map(async name => { const result = await db.command({ collStats: name }); return [name, { size: result.size, storageSize: result.storageSize, totalIndexSize: result.totalIndexSize }]; })));
  evidence.storageBefore = await storage();
  await Promise.all([docs.createIndex({ tenant: 1, project: 1, key: 1 }), updates.createIndex({ tenant: 1, document: 1, sequence: 1 }), snapshots.createIndex({ tenant: 1, document: 1, kind: 1, sequence: -1 }), decisions.createIndex({ tenant: 1, document: 1, review: 1, reviewer: 1 })]);
  evidence.after = await measure(); evidence.storageAfter = await storage(); evidence.success = true;
} catch (error) { evidence.error = (error as Error).message; process.exitCode = 1; }
finally { await mongoose.disconnect(); evidence.finished = new Date().toISOString(); await writeFile('evidence/database-explain.json', JSON.stringify(evidence, null, 2)); console.log(JSON.stringify({ success: evidence.success, error: evidence.error })); }

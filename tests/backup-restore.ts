import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import * as Y from 'yjs';
import { insertBlock } from '../shared/document';
import { acceptUpdate, addComment, compact, createReview, decide, publish, readState } from '../server/domain';
import { Audit, Baseline, Comment, Decision, Document, initializeModels, Membership, Organization, Project, Receipt, Review, Snapshot, Update, User } from '../server/models';
import { passwordHash } from '../server/auth';

const suffix = randomUUID().replaceAll('-', '');
const source = `crm_backup_source_${suffix}`;
const target = `crm_backup_restore_${suffix}`;
const archive = `/tmp/crm-${suffix}.archive.gz`;
const password = process.env.CRM_MONGO_PASSWORD;
if (!password) throw Error('Missing local feasibility password');
const uri = (db: string) => `mongodb://crm_admin:${encodeURIComponent(password)}@127.0.0.1:27181/${db}?authSource=admin&replicaSet=crmrs&directConnection=true`;
const results: Record<string, unknown> = { source, target, started: new Date().toISOString() };
const scope = { tenant: randomUUID(), document: randomUUID() };
const project = randomUUID(), author = randomUUID(), reviewer = randomUUID(), block = randomUUID();
function docker(script: string) {
  const proc = spawnSync('docker', ['exec', 'crm-feasibility-mongo-1', 'bash', '-ec', script], { encoding: 'utf8' });
  if (proc.status !== 0) throw Error(proc.stderr || 'Backup tool failed');
  return proc.stderr;
}
const counts = async () => Object.fromEntries(await Promise.all([Organization, User, Project, Membership, Document, Update, Receipt, Snapshot, Review, Decision, Baseline, Comment, Audit].map(async model => [model.collection.name, await model.countDocuments()])));
function update(id: string, title: string) {
  const doc = new Y.Doc(); insertBlock(doc, { id, title, content: 'Verify preserved state.', kind: 'functional', rank: 0, priority: 'high' });
  const bytes = Y.encodeStateAsUpdate(doc); doc.destroy(); return bytes;
}
try {
  await mongoose.connect(uri(source)); await initializeModels();
  await Organization.create({ key: scope.tenant, name: 'Backup fixture' });
  await Project.create({ tenant: scope.tenant, key: project, name: 'Recovery' });
  const pwd = await passwordHash(randomUUID());
  await User.create([{ key: author, email: `${author}@example.test`, name: 'Author', passwordHash: pwd }, { key: reviewer, email: `${reviewer}@example.test`, name: 'Reviewer', passwordHash: pwd }]);
  await Membership.create([{ tenant: scope.tenant, project, user: author, role: 'owner', revision: 0, authorizationFence: 0 }, { tenant: scope.tenant, project, user: reviewer, role: 'reviewer', revision: 0, authorizationFence: 0 }]);
  await Document.create({ tenant: scope.tenant, project, key: scope.document, title: 'Recovery fixture', sequence: 0, snapshotWatermark: 0, reviewVersion: 0 });
  await acceptUpdate(scope, author, randomUUID(), update(block, 'Before compaction'));
  await addComment(scope, reviewer, block, 'Backup feedback');
  const review = await createReview(scope, author);
  await decide(scope, reviewer, review.key, review.snapshot, review.hash, 'approve', 'Verified');
  const baseline = await publish(scope, author, review.key, review.snapshot, review.hash);
  await compact(scope, author);
  await acceptUpdate(scope, author, randomUUID(), update(randomUUID(), 'After compaction'));
  const expected = await readState(scope, author);
  const beforeCounts = await counts();
  await mongoose.disconnect();
  const backupStart = performance.now();
  results.dumpLog = docker(`mongodump --host localhost --username "$MONGO_INITDB_ROOT_USERNAME" --password "$MONGO_INITDB_ROOT_PASSWORD" --authenticationDatabase admin --db ${source} --archive=${archive} --gzip`);
  results.backupMs = performance.now() - backupStart;
  const restoreStart = performance.now();
  results.restoreLog = docker(`mongorestore --host localhost --username "$MONGO_INITDB_ROOT_USERNAME" --password "$MONGO_INITDB_ROOT_PASSWORD" --authenticationDatabase admin --archive=${archive} --gzip --nsFrom='${source}.*' --nsTo='${target}.*'`);
  results.restoreMs = performance.now() - restoreStart;
  await mongoose.connect(uri(target));
  const actual = await readState(scope, author);
  assert.deepEqual(actual.content, expected.content);
  assert.deepEqual(Y.decodeStateVector(actual.vector), Y.decodeStateVector(expected.vector));
  const afterCounts = await counts(); assert.deepEqual(afterCounts, beforeCounts);
  assert.equal((await Snapshot.findOne({ ...scope, key: baseline.snapshot }))?.hash, review.hash);
  assert.equal((await Decision.findOne({ ...scope, review: review.key }))?.hash, review.hash);
  assert.equal((await Baseline.findOne({ ...scope, key: baseline.key }))?.hash, review.hash);
  assert.equal((await Membership.findOne({ tenant: scope.tenant, project, user: reviewer }))?.role, 'reviewer');
  results.counts = afterCounts; results.logicalContent = actual.content; results.reviewHash = review.hash; results.success = true;
} catch (error) { results.error = (error as Error).message; process.exitCode = 1; }
finally { await mongoose.disconnect(); results.finished = new Date().toISOString(); await writeFile('evidence/backup-restore.json', JSON.stringify(results, null, 2)); console.log(JSON.stringify({ success: results.success, backupMs: results.backupMs, restoreMs: results.restoreMs, error: results.error })); }

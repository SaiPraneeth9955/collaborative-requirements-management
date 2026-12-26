import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import mongoose from 'mongoose';
import * as Y from 'yjs';
import { insertBlock } from '../shared/document';
import { acceptUpdate, addComment, changeRole, commentsWithAnchors, compact, createReview, decide, publish, readState, resolveComment } from '../server/domain';
import { Baseline, Document, initializeModels, Membership, Receipt, Snapshot, Update } from '../server/models';

const tenant = randomUUID();
const document = randomUUID();
const project = randomUUID();
const scope = { tenant, document };
const blockId = randomUUID();
const owner = randomUUID();
const editor = randomUUID();
const reviewer = randomUUID();

function makeBlock(text: string) {
  const doc = new Y.Doc();
  insertBlock(doc, { id: randomUUID(), title: 'Acceptance criteria', content: text, kind: 'acceptance', priority: 'high', rank: 10 });
  const bytes = Y.encodeStateAsUpdate(doc);
  doc.destroy();
  return bytes;
}

describe('real MongoDB collaboration domain', () => {
  beforeAll(async () => {
    const password = process.env.CRM_MONGO_PASSWORD;
    if (!password) throw Error('Supply CRM_MONGO_PASSWORD from isolated feasibility environment');
    await mongoose.connect(`mongodb://crm_admin:${encodeURIComponent(password)}@127.0.0.1:27181/crm_domain_${randomUUID().replaceAll('-', '')}?authSource=admin&replicaSet=crmrs&directConnection=true`);
    await initializeModels();
    await Document.create({ tenant, key: document, project, title: 'Transactional acceptance', sequence: 0, snapshotWatermark: 0, reviewVersion: 0 });
    await Membership.create([{ tenant, project, user: owner, role: 'owner', revision: 0, authorizationFence: 0 }, { tenant, project, user: editor, role: 'editor', revision: 0, authorizationFence: 0 }, { tenant, project, user: reviewer, role: 'reviewer', revision: 0, authorizationFence: 0 }]);
  }, 30000);
  afterAll(async () => { await mongoose.disconnect(); });

  it('persists concurrent updates and deduplicates identities', async () => {
    const doc = new Y.Doc();
    insertBlock(doc, { id: blockId, kind: 'objective', title: 'Offline synchronization', content: 'Local draft', rank: 0, priority: 'critical' });
    const bytes = Y.encodeStateAsUpdate(doc);
    doc.destroy();
    const identity = randomUUID();
    const first = await acceptUpdate(scope, owner, identity, bytes);
    expect(first.sequence).toBe(1);
    expect(await acceptUpdate(scope, owner, identity, bytes)).toEqual({ sequence: 1, duplicate: true });
    await expect(acceptUpdate(scope, owner, identity, makeBlock('different'))).rejects.toMatchObject({ status: 409 });
    await Promise.all([acceptUpdate(scope, owner, randomUUID(), makeBlock('one')), acceptUpdate(scope, editor, randomUUID(), makeBlock('two'))]);
    expect((await readState(scope, owner)).content.blocks).toHaveLength(3);
    expect(await Update.countDocuments(scope)).toBe(3);
  }, 30000);

  it('freezes a review, rejects substituted approval and preserves publication through compaction', async () => {
    const frozen = await createReview(scope, owner);
    await acceptUpdate(scope, editor, randomUUID(), makeBlock('draft only'));
    await expect(decide(scope, reviewer, frozen.key, frozen.snapshot, 'invalid', 'approve', '')).rejects.toMatchObject({ status: 409 });
    await expect(decide(scope, owner, frozen.key, frozen.snapshot, frozen.hash, 'approve', '')).rejects.toMatchObject({ status: 403 });
    await decide(scope, reviewer, frozen.key, frozen.snapshot, frozen.hash, 'approve', 'Accepted');
    const baseline = await publish(scope, owner, frozen.key, frozen.snapshot, frozen.hash);
    expect((await publish(scope, owner, frozen.key, frozen.snapshot, frozen.hash)).key).toBe(baseline.key);
    const before = await readState(scope, owner);
    expect(before.content.blocks).toHaveLength(4);
    await compact(scope, owner);
    expect(await Update.countDocuments(scope)).toBe(0);
    expect(await Receipt.countDocuments(scope)).toBe(4);
    expect((await readState(scope, owner)).content).toEqual(before.content);
    expect((await Snapshot.findOne({ ...scope, key: baseline.snapshot }))?.hash).toBe(frozen.hash);
    expect(await Baseline.countDocuments(scope)).toBe(1);
  }, 30000);

  it('isolates tenant reads, validates malformed updates and enforces revocation', async () => {
    await expect(readState({ tenant: randomUUID(), document }, owner)).rejects.toMatchObject({ status: 404 });
    await expect(acceptUpdate(scope, owner, randomUUID(), Uint8Array.of(255))).rejects.toMatchObject({ status: 422 });
    const unsafe = new Y.Doc(); const unsafeId = randomUUID();
    insertBlock(unsafe, { id: unsafeId, kind: 'functional', rank: 1, priority: 'low', title: 'Unsafe candidate', content: 'Plain text only' });
    (unsafe.getMap<Y.Map<unknown>>('blocks').get(unsafeId)?.get('content') as Y.Text).insertEmbed(0, { html: '<script>alert(1)</script>' });
    await expect(acceptUpdate(scope, owner, randomUUID(), Y.encodeStateAsUpdate(unsafe))).rejects.toMatchObject({ status: 422 }); unsafe.destroy();
    await changeRole(scope, owner, editor, 'revoked');
    await expect(acceptUpdate(scope, editor, randomUUID(), makeBlock('forbidden'))).rejects.toMatchObject({ status: 403 });
    await expect(readState(scope, editor)).rejects.toMatchObject({ status: 403 });
  }, 30000);

  it('anchors feedback to an immutable requirement identity and supports resolution', async () => {
    const comment = await addComment(scope, reviewer, blockId, 'Define timeout explicitly.');
    expect(comment.block).toBe(blockId);
    expect((await resolveComment(scope, owner, comment.key, true)).resolved).toBe(true);
    expect((await resolveComment(scope, reviewer, comment.key, false)).resolved).toBe(false);
    await expect(addComment(scope, editor, blockId, 'Revoked')).rejects.toMatchObject({ status: 403 });
    await expect(addComment(scope, owner, randomUUID(), 'Missing anchor')).rejects.toMatchObject({ status: 422 });
    const local = new Y.Doc(); local.getMap('blocks');
    Y.applyUpdate(local, (await readState(scope, owner)).bytes);
    const vector = Y.encodeStateVector(local);
    (local.getMap<Y.Map<unknown>>('blocks').get(blockId)?.get('title') as Y.Text).insert(0, 'Updated ');
    await acceptUpdate(scope, owner, randomUUID(), Y.encodeStateAsUpdate(local, vector));
    expect((await commentsWithAnchors(scope, owner)).find(item => item.key === comment.key)?.orphaned).toBe(false);
    const beforeDelete = Y.encodeStateVector(local);
    local.getMap('blocks').delete(blockId);
    await acceptUpdate(scope, owner, randomUUID(), Y.encodeStateAsUpdate(local, beforeDelete));
    expect((await commentsWithAnchors(scope, owner)).find(item => item.key === comment.key)?.orphaned).toBe(true);
    const beforeReuse = Y.encodeStateVector(local);
    insertBlock(local, { id: blockId, title: 'Reused identifier', kind: 'functional', priority: 'normal', rank: 0, content: 'Unrelated text' });
    await acceptUpdate(scope, owner, randomUUID(), Y.encodeStateAsUpdate(local, beforeReuse));
    expect((await commentsWithAnchors(scope, owner)).find(item => item.key === comment.key)?.orphaned).toBe(true);
    local.destroy();
  }, 30000);

  it('orders simultaneous revocation and acceptance through the membership write fence', async () => {
    for (let trial = 0; trial < 5; trial++) {
      const member = randomUUID(), identity = randomUUID();
      await Membership.create({ tenant, project, user: member, role: 'editor', revision: 0, authorizationFence: 0 });
      const [accepted, revoked] = await Promise.allSettled([acceptUpdate(scope, member, identity, makeBlock(`race ${trial}`)), changeRole(scope, owner, member, 'revoked')]);
      expect(revoked.status).toBe('fulfilled');
      expect(Boolean(await Receipt.exists({ ...scope, identity }))).toBe(accepted.status === 'fulfilled');
      if (accepted.status === 'rejected') expect(accepted.reason).toMatchObject({ status: 403 });
      await expect(acceptUpdate(scope, member, randomUUID(), makeBlock('post-revocation'))).rejects.toMatchObject({ status: 403 });
    }
  }, 30000);

  it('rejects approval of a superseded review and binds a new publication to its exact hash', async () => {
    const earlier = await createReview(scope, owner);
    await acceptUpdate(scope, owner, randomUUID(), makeBlock('Content after the earlier review'));
    const later = await createReview(scope, owner);
    expect(earlier.hash).not.toBe(later.hash);
    await expect(decide(scope, reviewer, earlier.key, earlier.snapshot, earlier.hash, 'approve', '')).rejects.toMatchObject({ status: 409 });
    await expect(publish(scope, owner, later.key, later.snapshot, earlier.hash)).rejects.toMatchObject({ status: 409 });
    await decide(scope, reviewer, later.key, later.snapshot, later.hash, 'approve', 'Independent later revision');
    const published = await publish(scope, owner, later.key, later.snapshot, later.hash);
    expect(published.snapshot).toBe(later.snapshot);
    expect(published.hash).toBe(later.hash);
    expect(await Baseline.exists({ ...scope, review: earlier.key })).toBeNull();
    const changes = await createReview(scope, owner);
    const rejected = await decide(scope, reviewer, changes.key, changes.snapshot, changes.hash, 'changes-requested', 'Revise acceptance criterion');
    expect(rejected.status).toBe('changes-requested');
    await expect(publish(scope, owner, changes.key, changes.snapshot, changes.hash)).rejects.toMatchObject({ status: 422 });
  }, 30000);
});

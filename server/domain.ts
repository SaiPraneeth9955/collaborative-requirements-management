import { createHash, randomUUID } from 'node:crypto';
import mongoose, { type ClientSession } from 'mongoose';
import * as Y from 'yjs';
import { canonicalContent } from '../shared/document';
import { Audit, Baseline, Comment, Decision, Document, Membership, Receipt, Review, Snapshot, Update } from './models';
import { fault } from './faults';
import { metrics } from './metrics';

export type Scope = { tenant: string; document: string };
type Capability = 'read' | 'edit' | 'comment' | 'review' | 'approve' | 'publish' | 'manage';
const roles: Record<string, Capability[]> = {
  reader: ['read'], editor: ['read', 'edit', 'comment', 'review'], reviewer: ['read', 'comment', 'approve'], owner: ['read', 'edit', 'comment', 'review', 'approve', 'publish', 'manage'], revoked: [],
};
export class DomainError extends Error {
  constructor(public status: number, message: string) { super(message); }
}
export const hash = (value: string | Uint8Array) => createHash('sha256').update(value).digest('hex');
const query = (scope: Scope) => ({ tenant: scope.tenant, key: scope.document });

export async function transaction<T>(fn: (session: ClientSession) => Promise<T>): Promise<T> {
  const session = await mongoose.startSession();
  try { return await session.withTransaction(() => fn(session), { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority', j: true } }); }
  finally { await session.endSession(); }
}

export async function authorize(scope: Scope, actor: string, capability: Capability, session: ClientSession) {
  const document = await Document.findOne(query(scope)).session(session);
  if (!document) throw new DomainError(404, 'Document unavailable');
  // Mutations use a membership write fence. Reads use the same transaction
  // snapshot without creating contention on every poll.
  const membershipQuery = { tenant: scope.tenant, project: document.project, user: actor };
  const membership = capability === 'read'
    ? await Membership.findOne(membershipQuery).session(session)
    : await Membership.findOneAndUpdate(membershipQuery, { $inc: { authorizationFence: 1 } }, { session, returnDocument: 'after' });
  if (!membership || !roles[membership.role]?.includes(capability)) throw new DomainError(403, 'Permission denied');
  return document;
}

export async function reconstruct(scope: Scope, through: number, session: ClientSession) {
  const doc = new Y.Doc();
  try {
    const snapshot = await Snapshot.findOne({ ...scope, kind: 'compaction', sequence: { $lte: through } }).sort({ sequence: -1 }).session(session);
    let watermark = 0;
    if (snapshot) { Y.applyUpdate(doc, snapshot.bytes); watermark = snapshot.sequence; }
    const cursor = Update.find({ ...scope, sequence: { $gt: watermark, $lte: through } }).sort({ sequence: 1 }).session(session).cursor();
    for await (const update of cursor) {
      if (update.sequence !== watermark + 1) throw Error('Update log gap');
      Y.applyUpdate(doc, update.bytes);
      watermark = update.sequence;
    }
    if (watermark !== through) throw Error('Incomplete reconstruction');
    canonicalContent(doc);
    return doc;
  } catch (error) { doc.destroy(); throw error; }
}

export async function acceptUpdate(scope: Scope, actor: string, identity: string, bytes: Uint8Array) {
  if (!/^[0-9a-f-]{36}$/i.test(identity)) throw new DomainError(400, 'Invalid update identity');
  if (bytes.byteLength > 64 * 1024) throw new DomainError(413, 'Update too large');
  const digest = hash(bytes);
  return transaction(async session => {
    const document = await authorize(scope, actor, 'edit', session);
    const existing = await Receipt.findOne({ ...scope, identity }).session(session);
    if (existing) {
      if (existing.hash !== digest || existing.actor !== actor) throw new DomainError(409, 'Update identity conflict');
      return { sequence: existing.sequence, duplicate: true };
    }
    const doc = await reconstruct(scope, document.sequence, session);
    try {
      try {
        Y.applyUpdate(doc, bytes);
        if (doc.store.pendingStructs || doc.store.pendingDs) throw Error('Missing causal dependency');
        canonicalContent(doc);
        if (Y.encodeStateAsUpdate(doc).byteLength > 2 * 1024 * 1024) throw Error('Document too large');
      } catch { throw new DomainError(422, 'Invalid or oversized CRDT state'); }
      const sequence = document.sequence + 1;
      const changed = await Document.updateOne({ ...query(scope), sequence: document.sequence }, { $set: { sequence } }, { session });
      if (changed.modifiedCount !== 1) throw Error('Sequence conflict');
      await Update.create([{ ...scope, sequence, bytes: Buffer.from(bytes) }], { session });
      await Receipt.create([{ ...scope, sequence, identity, hash: digest, actor }], { session });
      await fault('before-update-commit', identity);
      return { sequence, duplicate: false };
    } finally { doc.destroy(); }
  });
}

export async function readState(scope: Scope, actor: string, vector?: Uint8Array) {
  return transaction(async session => {
    const document = await authorize(scope, actor, 'read', session);
    const doc = await reconstruct(scope, document.sequence, session);
    try { return { sequence: document.sequence, bytes: Y.encodeStateAsUpdate(doc, vector), vector: Y.encodeStateVector(doc), content: canonicalContent(doc) }; }
    finally { doc.destroy(); }
  });
}

export async function readAccess(scope: Scope, actor: string) {
  return transaction(async session => {
    const document = await authorize(scope, actor, 'read', session);
    const membership = await Membership.findOne({ tenant: scope.tenant, project: document.project, user: actor }).session(session);
    if (!membership) throw new DomainError(403, 'Permission denied');
    return { role: membership.role, version: membership.revision, capabilities: roles[membership.role] ?? [] };
  });
}

export async function readStateIfChanged(scope: Scope, actor: string, sequence: number, vector?: Uint8Array) {
  return transaction(async session => {
    const document = await authorize(scope, actor, 'read', session);
    if (document.sequence <= sequence) return null;
    const doc = await reconstruct(scope, document.sequence, session);
    try { return { sequence: document.sequence, bytes: Y.encodeStateAsUpdate(doc, vector), vector: Y.encodeStateVector(doc) }; }
    finally { doc.destroy(); }
  });
}

async function freeze(scope: Scope, actor: string, kind: 'compaction' | 'review', watermark: number, session: ClientSession) {
  const doc = await reconstruct(scope, watermark, session);
  try {
    const content = canonicalContent(doc);
    return (await Snapshot.create([{ ...scope, key: randomUUID(), sequence: watermark, bytes: Buffer.from(Y.encodeStateAsUpdate(doc)), vector: Buffer.from(Y.encodeStateVector(doc)), hash: hash(JSON.stringify(content)), content, kind, actor }], { session }))[0];
  } finally { doc.destroy(); }
}

export async function compact(scope: Scope, actor: string) {
  const result = await transaction(async session => {
    const document = await authorize(scope, actor, 'manage', session);
    if (document.snapshotWatermark === document.sequence) return { watermark: document.sequence };
    const snapshot = await freeze(scope, actor, 'compaction', document.sequence, session);
    await fault('during-snapshot', scope.document);
    const rebuilt = new Y.Doc();
    try {
      Y.applyUpdate(rebuilt, snapshot.bytes);
      if (hash(JSON.stringify(canonicalContent(rebuilt))) !== snapshot.hash) throw Error('Snapshot verification failed');
    } finally { rebuilt.destroy(); }
    await Document.updateOne(query(scope), { $set: { snapshotWatermark: document.sequence } }, { session });
    await Update.deleteMany({ ...scope, sequence: { $lte: document.sequence } }, { session });
    await fault('during-compaction', scope.document);
    return { watermark: document.sequence, hash: snapshot.hash };
  });
  if ('hash' in result) { metrics.snapshots++; metrics.compactions++; }
  return result;
}

export async function createReview(scope: Scope, actor: string) {
  const result = await transaction(async session => {
    const document = await authorize(scope, actor, 'review', session);
    const snapshot = await freeze(scope, actor, 'review', document.sequence, session);
    const version = document.reviewVersion + 1;
    await Document.updateOne(query(scope), { $set: { reviewVersion: version } }, { session });
    const review = (await Review.create([{ ...scope, key: randomUUID(), version, status: 'in-review', snapshot: snapshot.key, hash: snapshot.hash, author: actor }], { session }))[0];
    await Audit.create([{ ...scope, actor, action: 'review.created', correlation: randomUUID(), details: { review: review.key, snapshot: snapshot.key, hash: snapshot.hash } }], { session });
    return review.toObject();
  });
  metrics.snapshots++;
  return result;
}

export async function decide(scope: Scope, actor: string, key: string, snapshot: string, digest: string, decision: 'approve' | 'changes-requested', reason: string) {
  return transaction(async session => {
    const document = await authorize(scope, actor, 'approve', session);
    const review = await Review.findOne({ ...scope, key }).session(session);
    if (!review) throw new DomainError(404, 'Review unavailable');
    if (review.snapshot !== snapshot || review.hash !== digest || review.version !== document.reviewVersion) throw new DomainError(409, 'Stale review revision');
    if (review.status !== 'in-review') throw new DomainError(422, 'Review is closed');
    if (review.author === actor) throw new DomainError(403, 'Independent reviewer required');
    await Decision.create([{ ...scope, review: key, snapshot, hash: digest, reviewer: actor, decision, reason }], { session });
    review.status = decision === 'approve' ? 'approved' : 'changes-requested';
    await review.save({ session });
    await Audit.create([{ ...scope, actor, action: `review.${decision}`, correlation: randomUUID(), details: { review: key, snapshot, hash: digest } }], { session });
    return review.toObject();
  });
}

export async function publish(scope: Scope, actor: string, key: string, snapshot: string, digest: string) {
  return transaction(async session => {
    await authorize(scope, actor, 'publish', session);
    const review = await Review.findOne({ ...scope, key }).session(session);
    if (!review || review.snapshot !== snapshot || review.hash !== digest) throw new DomainError(409, 'Review identity mismatch');
    const existing = await Baseline.findOne({ ...scope, review: key }).session(session);
    if (existing) return existing.toObject();
    if (review.status !== 'approved') throw new DomainError(422, 'Review must be approved');
    const approved = await Decision.findOne({ ...scope, review: key, snapshot, hash: digest, decision: 'approve' }).session(session);
    if (!approved) throw new DomainError(422, 'Approval missing');
    const baseline = (await Baseline.create([{ ...scope, key: randomUUID(), review: key, snapshot, hash: digest, publisher: actor }], { session }))[0];
    review.status = 'published'; await review.save({ session });
    await Audit.create([{ ...scope, actor, action: 'baseline.published', correlation: randomUUID(), details: { baseline: baseline.key, snapshot, hash: digest } }], { session });
    return baseline.toObject();
  });
}

export async function changeRole(scope: Scope, actor: string, member: string, role: keyof typeof roles) {
  if (!Object.hasOwn(roles, role)) throw new DomainError(400, 'Invalid role');
  if (member === actor) throw new DomainError(422, 'Cannot change your own role');
  return transaction(async session => {
    const document = await authorize(scope, actor, 'manage', session);
    const changed = await Membership.findOneAndUpdate({ tenant: scope.tenant, project: document.project, user: member }, { $set: { role }, $inc: { revision: 1 } }, { session, returnDocument: 'after' });
    if (!changed) throw new DomainError(404, 'Membership unavailable');
    await Audit.create([{ ...scope, actor, action: 'membership.changed', correlation: randomUUID(), details: { member, role, revision: changed.revision } }], { session });
    return changed.toObject();
  });
}

export async function addComment(scope: Scope, actor: string, block: string, body: string, parent?: string) {
  return transaction(async session => {
    const document = await authorize(scope, actor, 'comment', session);
    const doc = await reconstruct(scope, document.sequence, session);
    try {
      if (!canonicalContent(doc).blocks.some(item => item.id === block)) throw new DomainError(422, 'Requirement anchor unavailable');
      if (parent && !await Comment.exists({ ...scope, key: parent, block }).session(session)) throw new DomainError(404, 'Parent comment unavailable');
      const title = doc.getMap<Y.Map<unknown>>('blocks').get(block)?.get('title') as Y.Text;
      const position = Y.createRelativePositionFromTypeIndex(title, 0, -1);
      const anchor = Buffer.from(Y.encodeRelativePosition(position)).toString('base64');
      return (await Comment.create([{ ...scope, key: randomUUID(), block, anchor, author: actor, body, parent, sequence: document.sequence }], { session }))[0].toObject();
    } finally { doc.destroy(); }
  });
}

export async function commentsWithAnchors(scope: Scope, actor: string) {
  return transaction(async session => {
    const document = await authorize(scope, actor, 'read', session);
    const doc = await reconstruct(scope, document.sequence, session);
    try {
      const comments = await Comment.find(scope).sort({ createdAt: 1 }).limit(200).session(session).lean();
      return comments.map(comment => {
        let orphaned = true;
        try {
          const title = doc.getMap<Y.Map<unknown>>('blocks').get(comment.block)?.get('title');
          const absolute = Y.createAbsolutePositionFromRelativePosition(Y.decodeRelativePosition(Buffer.from(comment.anchor, 'base64')), doc);
          orphaned = !absolute || absolute.type !== title;
        } catch { /* Legacy or invalid anchors are explicitly unresolved. */ }
        return { ...comment, orphaned };
      });
    } finally { doc.destroy(); }
  });
}

export async function resolveComment(scope: Scope, actor: string, key: string, resolved: boolean) {
  return transaction(async session => {
    await authorize(scope, actor, 'comment', session);
    const comment = await Comment.findOneAndUpdate({ ...scope, key }, { $set: { resolved } }, { session, returnDocument: 'after' });
    if (!comment) throw new DomainError(404, 'Comment unavailable');
    return comment.toObject();
  });
}


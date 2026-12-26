import mongoose, { Schema, type SchemaDefinition } from 'mongoose';

const requiredString = { type: String, required: true };
const scoped = { tenant: requiredString, document: requiredString };
const immutableString = { ...requiredString, immutable: true };
const binary = { type: Buffer, required: true };
const sequence = { type: Number, required: true, min: 0, validate: Number.isSafeInteger };

function model<T>(name: string, collection: string, definition: SchemaDefinition<T>, indexes: [Record<string, 1 | -1>, boolean?][] = []) {
  const schema = new Schema<T>(definition, { collection, timestamps: true, strict: 'throw' });
  for (const [keys, unique] of indexes) schema.index(keys, { unique: unique ?? false });
  return mongoose.model<T>(name, schema);
}

export const User = model<{ key: string; email: string; name: string; passwordHash: string }>('User', 'users', { key: immutableString, email: immutableString, name: requiredString, passwordHash: requiredString }, [[{ key: 1 }, true], [{ email: 1 }, true]]);
export const Organization = model<{ key: string; name: string }>('Organization', 'organizations', { key: immutableString, name: requiredString }, [[{ key: 1 }, true]]);
export const Project = model<{ tenant: string; key: string; name: string }>('Project', 'projects', { tenant: immutableString, key: immutableString, name: requiredString }, [[{ tenant: 1, key: 1 }, true]]);
export const Membership = model<{ tenant: string; project: string; user: string; role: string; revision: number; authorizationFence: number }>('Membership', 'memberships', { tenant: immutableString, project: immutableString, user: immutableString, role: { type: String, enum: ['reader', 'editor', 'reviewer', 'owner', 'revoked'], required: true }, revision: sequence, authorizationFence: sequence }, [[{ tenant: 1, project: 1, user: 1 }, true]]);
export const Document = model<{ tenant: string; project: string; key: string; title: string; sequence: number; snapshotWatermark: number; reviewVersion: number }>('Document', 'documents', { tenant: immutableString, project: immutableString, key: immutableString, title: requiredString, sequence, snapshotWatermark: sequence, reviewVersion: sequence }, [[{ tenant: 1, key: 1 }, true], [{ tenant: 1, project: 1, key: 1 }]]);
export const Update = model<{ tenant: string; document: string; sequence: number; bytes: Buffer }>('Update', 'crdt_updates', { ...scoped, sequence, bytes: binary }, [[{ tenant: 1, document: 1, sequence: 1 }, true]]);
export const Receipt = model<{ tenant: string; document: string; identity: string; actor: string; hash: string; sequence: number }>('Receipt', 'update_receipts', { ...scoped, identity: immutableString, actor: immutableString, hash: immutableString, sequence }, [[{ tenant: 1, document: 1, identity: 1 }, true]]);
export const Snapshot = model<{ tenant: string; document: string; key: string; sequence: number; bytes: Buffer; vector: Buffer; hash: string; content: unknown; kind: string; actor: string }>('Snapshot', 'snapshots', { ...scoped, key: immutableString, sequence, bytes: binary, vector: binary, hash: immutableString, content: { type: Schema.Types.Mixed, required: true, immutable: true }, kind: { type: String, enum: ['compaction', 'review'], required: true }, actor: immutableString }, [[{ tenant: 1, document: 1, key: 1 }, true], [{ tenant: 1, document: 1, kind: 1, sequence: -1 }]]);
export const Review = model<{ tenant: string; document: string; key: string; snapshot: string; hash: string; version: number; status: string; author: string }>('Review', 'reviews', { ...scoped, key: immutableString, snapshot: immutableString, hash: immutableString, version: sequence, status: { type: String, enum: ['in-review', 'changes-requested', 'approved', 'published'], required: true }, author: immutableString }, [[{ tenant: 1, document: 1, key: 1 }, true], [{ tenant: 1, document: 1, version: 1 }, true]]);
export const Decision = model<{ tenant: string; document: string; review: string; snapshot: string; hash: string; reviewer: string; decision: string; reason: string }>('Decision', 'review_decisions', { ...scoped, review: immutableString, snapshot: immutableString, hash: immutableString, reviewer: immutableString, decision: { type: String, enum: ['approve', 'changes-requested'], required: true }, reason: String }, [[{ tenant: 1, document: 1, review: 1, reviewer: 1 }, true]]);
export const Baseline = model<{ tenant: string; document: string; key: string; review: string; snapshot: string; hash: string; publisher: string }>('Baseline', 'release_baselines', { ...scoped, key: immutableString, review: immutableString, snapshot: immutableString, hash: immutableString, publisher: immutableString }, [[{ tenant: 1, document: 1, key: 1 }, true], [{ tenant: 1, document: 1, review: 1 }, true]]);
export const Audit = model<{ tenant: string; document: string; actor: string; action: string; correlation: string; details: unknown }>('Audit', 'audit_records', { ...scoped, actor: immutableString, action: immutableString, correlation: immutableString, details: Schema.Types.Mixed }, [[{ tenant: 1, document: 1, createdAt: -1 }]]);
export const Comment = model<{ tenant: string; document: string; key: string; block: string; anchor: string; author: string; body: string; sequence: number; resolved: boolean; parent?: string }>('Comment', 'anchored_comments', { ...scoped, key: immutableString, block: immutableString, anchor: immutableString, author: immutableString, body: requiredString, sequence, resolved: { type: Boolean, default: false }, parent: String }, [[{ tenant: 1, document: 1, key: 1 }, true], [{ tenant: 1, document: 1, block: 1 }]]);
export const Session = model<{ tokenHash: string; user: string; csrf: string; expires: Date }>('Session', 'sessions', { tokenHash: immutableString, user: immutableString, csrf: immutableString, expires: { type: Date, required: true } }, [[{ tokenHash: 1 }, true]]);
Session.schema.index({ expires: 1 }, { expireAfterSeconds: 0 });

export async function initializeModels() {
  await Promise.all(Object.values(mongoose.models).map(item => item.init()));
}


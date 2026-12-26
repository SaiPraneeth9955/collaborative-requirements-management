import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import express from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import { authenticate, allowedOrigin, cookieOptions, login, logout, passwordHash, sessionCookie } from './auth';
import { attachGateway } from './gateway';
import { addComment, authorize, changeRole, commentsWithAnchors, compact, createReview, decide, DomainError, publish, readAccess, readState, resolveComment, transaction, type Scope } from './domain';
import { Audit, Baseline, Document, initializeModels, Membership, Organization, Project, Review, Snapshot, User } from './models';
import { metrics } from './metrics';

const name = z.string().trim().min(1).max(160);
const uuid = z.uuid();
const credentials = z.object({ email: z.email().max(254), password: z.string().min(12).max(128) }).strict();
const app = express();
app.disable('x-powered-by');
app.use((req, res, next) => {
  res.locals.correlation = randomUUID();
  res.set({ 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Vary': 'Origin', 'X-Request-Id': res.locals.correlation });
  if (req.headers.origin === allowedOrigin) res.set({ 'Access-Control-Allow-Origin': allowedOrigin, 'Access-Control-Allow-Credentials': 'true', 'Access-Control-Allow-Headers': 'Content-Type, X-CSRF-Token', 'Access-Control-Allow-Methods': 'GET, POST, PATCH, OPTIONS' });
  if (req.method === 'OPTIONS') { res.sendStatus(req.headers.origin === allowedOrigin ? 204 : 403); return; }
  if (req.method !== 'GET' && req.headers.origin !== allowedOrigin) { res.status(403).json({ error: 'Invalid origin' }); return; }
  next();
});
app.use(express.json({ limit: '32kb' }));
const attempts = new Map<string, { count: number; expires: number }>();
function limitLogin(req: express.Request) {
  const key = req.ip ?? 'local'; const now = Date.now();
  for (const [ip, entry] of attempts) if (entry.expires < now) attempts.delete(ip);
  const entry = attempts.get(key) ?? { count: 0, expires: now + 60000 };
  if (++entry.count > 10 || attempts.size > 1000) throw new DomainError(429, 'Too many attempts');
  attempts.set(key, entry);
}
app.get('/health', (_req, res) => res.status(mongoose.connection.readyState === 1 ? 200 : 503).json({ mongo: mongoose.connection.readyState === 1, metrics }));
app.post('/v1/register', async (req, res) => {
  limitLogin(req);
  const input = credentials.extend({ name }).strict().parse(req.body);
  const key = randomUUID();
  await User.create({ key, name: input.name, email: input.email.toLowerCase(), passwordHash: await passwordHash(input.password) });
  res.status(201).json({ key });
});
app.post('/v1/login', async (req, res) => {
  limitLogin(req);
  const input = credentials.parse(req.body);
  const result = await login(input.email, input.password);
  res.cookie(sessionCookie, result.token, cookieOptions).json({ user: result.user, csrf: result.csrf });
});
app.use('/v1', async (req, res, next) => {
  const session = await authenticate(req.headers.cookie);
  if (req.method !== 'GET' && req.get('X-CSRF-Token') !== session.csrf) throw new DomainError(403, 'CSRF token required');
  res.locals.session = session; next();
});
const actor = (res: express.Response): string => res.locals.session.user;
const scopeOf = (req: express.Request): Scope => ({ tenant: uuid.parse(req.params.tenant), document: uuid.parse(req.params.document) });
const root = '/v1/workspaces/:tenant/documents/:document';
app.get('/v1/session', async (_req, res) => {
  const user = await User.findOne({ key: actor(res) }).select('key email name');
  res.json({ user, csrf: res.locals.session.csrf });
});
app.post('/v1/logout', async (req, res) => { await logout(req.headers.cookie); res.clearCookie(sessionCookie, { path: '/' }).sendStatus(204); });
app.get('/v1/workspaces', async (_req, res) => {
  const memberships = await Membership.find({ user: actor(res), role: { $ne: 'revoked' } }).select('tenant project role').limit(200);
  const organizations = await Organization.find({ key: { $in: memberships.map(item => item.tenant) } }).select('key name').limit(200);
  res.json({ organizations, memberships });
});
app.post('/v1/workspaces', async (req, res) => {
  const input = z.object({ name, project: name }).strict().parse(req.body);
  const tenant = randomUUID(), project = randomUUID();
  await transaction(async session => {
    await Organization.create([{ key: tenant, name: input.name }], { session });
    await Project.create([{ tenant, key: project, name: input.project }], { session });
    await Membership.create([{ tenant, project, user: actor(res), role: 'owner', revision: 0, authorizationFence: 0 }], { session });
  });
  res.status(201).json({ tenant, project });
});
app.get('/v1/workspaces/:tenant/projects', async (req, res) => {
  const tenant = uuid.parse(req.params.tenant);
  const access = await Membership.find({ tenant, user: actor(res), role: { $ne: 'revoked' } }).select('project');
  res.json(await Project.find({ tenant, key: { $in: access.map(item => item.project) } }).select('key name').limit(100));
});
app.post('/v1/workspaces/:tenant/projects', async (req, res) => {
  const tenant = uuid.parse(req.params.tenant); const input = z.object({ name }).strict().parse(req.body); const project = randomUUID();
  await transaction(async session => {
    const access = await Membership.findOneAndUpdate({ tenant, user: actor(res), role: 'owner' }, { $inc: { authorizationFence: 1 } }, { session, returnDocument: 'after' });
    if (!access) throw new DomainError(403, 'Workspace access required');
    await Project.create([{ tenant, key: project, name: input.name }], { session });
    await Membership.create([{ tenant, project, user: actor(res), role: 'owner', revision: 0, authorizationFence: 0 }], { session });
  });
  res.status(201).json({ key: project });
});
app.get('/v1/workspaces/:tenant/projects/:project/documents', async (req, res) => {
  const tenant = uuid.parse(req.params.tenant), project = uuid.parse(req.params.project);
  const cursor = z.object({ after: uuid.optional(), search: z.string().max(80).optional() }).strict().parse(req.query);
  if (!await Membership.exists({ tenant, project, user: actor(res), role: { $ne: 'revoked' } })) throw new DomainError(403, 'Project access required');
  const filter = { tenant, project, ...(cursor.after ? { key: { $gt: cursor.after } } : {}), ...(cursor.search ? { title: { $regex: cursor.search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' } } : {}) };
  const items = await Document.find(filter).select('key title sequence reviewVersion').sort({ key: 1 }).limit(50);
  res.json({ items, next: items.length === 50 ? items.at(-1)?.key : null });
});
app.post('/v1/workspaces/:tenant/projects/:project/documents', async (req, res) => {
  const tenant = uuid.parse(req.params.tenant), project = uuid.parse(req.params.project);
  const input = z.object({ title: name }).strict().parse(req.body); const key = randomUUID();
  await transaction(async session => {
    const access = await Membership.findOneAndUpdate({ tenant, project, user: actor(res), role: { $in: ['owner', 'editor'] } }, { $inc: { authorizationFence: 1 } }, { session, returnDocument: 'after' });
    if (!access) throw new DomainError(403, 'Edit permission required');
    await Document.create([{ tenant, project, key, title: input.title, sequence: 0, snapshotWatermark: 0, reviewVersion: 0 }], { session });
  });
  res.status(201).json({ key });
});
app.get(root, async (req, res) => { const scope = scopeOf(req); const state = await readState(scope, actor(res)); res.json({ sequence: state.sequence, content: state.content }); });
app.get(`${root}/access`, async (req, res) => res.json(await readAccess(scopeOf(req), actor(res))));
app.post(`${root}/compact`, async (req, res) => res.json(await compact(scopeOf(req), actor(res))));
app.post(`${root}/reviews`, async (req, res) => res.status(201).json(await createReview(scopeOf(req), actor(res))));
app.get(`${root}/reviews`, async (req, res) => {
  const scope = scopeOf(req); await readState(scope, actor(res));
  res.json(await Review.find(scope).sort({ version: -1 }).limit(100));
});
const reviewIdentity = z.object({ snapshot: uuid, hash: z.string().regex(/^[a-f0-9]{64}$/) }).strict();
app.post(`${root}/reviews/:review/decision`, async (req, res) => {
  const input = reviewIdentity.extend({ decision: z.enum(['approve', 'changes-requested']), reason: z.string().max(2000) }).strict().parse(req.body);
  res.json(await decide(scopeOf(req), actor(res), uuid.parse(req.params.review), input.snapshot, input.hash, input.decision, input.reason));
});
app.post(`${root}/reviews/:review/publish`, async (req, res) => {
  const input = reviewIdentity.parse(req.body);
  res.json(await publish(scopeOf(req), actor(res), uuid.parse(req.params.review), input.snapshot, input.hash));
});
app.get(`${root}/snapshots/:snapshot`, async (req, res) => {
  const scope = scopeOf(req); await readState(scope, actor(res));
  const snapshot = await Snapshot.findOne({ ...scope, key: uuid.parse(req.params.snapshot) }).select('key sequence hash content kind createdAt');
  if (!snapshot) throw new DomainError(404, 'Snapshot unavailable'); res.json(snapshot);
});
app.get(`${root}/baselines`, async (req, res) => { const scope = scopeOf(req); await readState(scope, actor(res)); res.json(await Baseline.find(scope).sort({ createdAt: -1 }).limit(100)); });
app.get(`${root}/audit`, async (req, res) => { const scope = scopeOf(req); await readState(scope, actor(res)); res.json(await Audit.find(scope).sort({ createdAt: -1 }).limit(100)); });
app.get(`${root}/comments`, async (req, res) => res.json(await commentsWithAnchors(scopeOf(req), actor(res))));
app.post(`${root}/comments`, async (req, res) => {
  const input = z.object({ block: uuid, body: z.string().trim().min(1).max(4000), parent: uuid.optional() }).strict().parse(req.body);
  res.status(201).json(await addComment(scopeOf(req), actor(res), input.block, input.body, input.parent));
});
app.patch(`${root}/comments/:comment`, async (req, res) => {
  const input = z.object({ resolved: z.boolean() }).strict().parse(req.body);
  res.json(await resolveComment(scopeOf(req), actor(res), uuid.parse(req.params.comment), input.resolved));
});
app.patch(`${root}/members/:member`, async (req, res) => {
  const input = z.object({ role: z.enum(['reader', 'editor', 'reviewer', 'owner', 'revoked']) }).strict().parse(req.body);
  res.json(await changeRole(scopeOf(req), actor(res), uuid.parse(req.params.member), input.role));
});
app.get(`${root}/members`, async (req, res) => {
  const scope = scopeOf(req);
  const members = await transaction(async session => {
    const doc = await authorize(scope, actor(res), 'manage', session);
    const records = await Membership.find({ tenant: scope.tenant, project: doc.project }).select('user role revision').limit(200).session(session).lean();
    const people = await User.find({ key: { $in: records.map(item => item.user) } }).select('key name email').session(session).lean();
    const identities = new Map(people.map(person => [person.key, person]));
    return records.map(record => ({ user: record.user, role: record.role, revision: record.revision, name: identities.get(record.user)?.name, email: identities.get(record.user)?.email }));
  });
  res.json(members);
});
app.post(`${root}/members`, async (req, res) => {
  const scope = scopeOf(req); const input = z.object({ email: z.email(), role: z.enum(['reader', 'editor', 'reviewer', 'owner']) }).strict().parse(req.body);
  await transaction(async session => {
    const doc = await authorize(scope, actor(res), 'manage', session);
    const user = await User.findOne({ email: input.email.toLowerCase() }).session(session);
    if (!user) throw new DomainError(404, 'User unavailable');
    await Membership.create([{ tenant: scope.tenant, project: doc.project, user: user.key, role: input.role, revision: 0, authorizationFence: 0 }], { session });
  });
  res.sendStatus(201);
});
app.use((_req, res) => res.status(404).json({ error: 'Route unavailable' }));
app.use((error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  if (error instanceof DomainError) { res.status(error.status).json({ error: error.message }); return; }
  if (error instanceof z.ZodError) { res.status(400).json({ error: 'Invalid request' }); return; }
  const code = (error as { code?: number }).code;
  if (code === 11000) { res.status(409).json({ error: 'Already exists' }); return; }
  const status = (error as { status?: number }).status;
  if (status === 400 || status === 413) { res.status(status).json({ error: 'Invalid request body' }); return; }
  console.error(JSON.stringify({ event: 'request.failed', correlation: res.locals.correlation, type: (error as Error).name }));
  res.status(503).json({ error: 'Operation temporarily unavailable' });
});

const uri = process.env.CRM_MONGO_URI ?? `mongodb://crm_app:${encodeURIComponent(process.env.CRM_APP_PASSWORD ?? '')}@127.0.0.1:27181/crm_app?authSource=crm_app&replicaSet=crmrs&directConnection=true`;
await mongoose.connect(uri); await initializeModels();
const server = createServer(app);
const detach = await attachGateway(server);
server.listen(Number(process.env.CRM_PORT ?? 27481), process.env.CRM_BIND_HOST ?? '127.0.0.1', () => console.log('Collaboration gateway listening'));
process.on('SIGTERM', () => { detach(); server.close(() => void mongoose.disconnect()); });


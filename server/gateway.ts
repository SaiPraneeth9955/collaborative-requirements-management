import type { Server, IncomingMessage } from 'node:http';
import { randomUUID } from 'node:crypto';
import { WebSocket, WebSocketServer } from 'ws';
import { createClient } from 'redis';
import { authenticate, allowedOrigin } from './auth';
import { acceptUpdate, DomainError, readState, readStateIfChanged, type Scope } from './domain';
import { controlSchema, encodeFrame, frame, parseClientFrame } from '../shared/protocol';
import { User } from './models';
import { fault, faultEnabled } from './faults';
import { metrics, observe } from './metrics';

type Peer = { socket: WebSocket; cookie?: string; actor: string; name: string; scope?: Scope; lastSequence: number; vector?: Uint8Array; block: string | null; lastPresence: number; lastPong: number; queued: number; syncScheduled: boolean; syncDirty: boolean; running: Promise<void> };
const channel = 'crm:committed:v1';
const peers = new Set<Peer>();
const sameScope = (left: Scope | undefined, right: Scope) => left?.tenant === right.tenant && left.document === right.document;

function send(peer: Peer, payload: string | Uint8Array) {
  if (peer.socket.readyState !== WebSocket.OPEN) return;
  if (peer.socket.bufferedAmount + (typeof payload === 'string' ? Buffer.byteLength(payload) : payload.byteLength) > 3 * 1024 * 1024) { peer.socket.close(1013, 'Slow client'); return; }
  peer.socket.send(payload);
}
const control = (peer: Peer, value: Record<string, unknown>) => send(peer, JSON.stringify({ version: 1, ...value }));

async function catchUp(peer: Peer, force = false, vector?: Uint8Array) {
  if (!peer.scope) return;
  const auth = await authenticate(peer.cookie);
  const state = force ? await readState(peer.scope, auth.user, vector) : await readStateIfChanged(peer.scope, auth.user, peer.lastSequence, peer.vector);
  if (state) {
    send(peer, encodeFrame(frame.state, state.bytes));
    send(peer, encodeFrame(frame.vector, state.vector));
    peer.lastSequence = state.sequence;
    peer.vector = state.vector;
    metrics.gateway.catchUps++;
  }
}

function fail(peer: Peer, error: unknown) {
  const status = error instanceof DomainError ? error.status : 400;
  control(peer, { type: 'error', status, message: error instanceof DomainError ? error.message : 'Invalid or unavailable operation' });
  if (status === 401 || status === 403) peer.socket.close(1008, 'Access denied');
  if (status === 403) metrics.gateway.permissionRevocations++;
}

function enqueue(peer: Peer, work: () => Promise<void>) {
  if (peer.queued >= 32) { peer.socket.close(1013, 'Queue limit'); return; }
  peer.queued += 1;
  metrics.gateway.queueDepth++;
  metrics.gateway.maxQueueDepth = Math.max(metrics.gateway.maxQueueDepth, metrics.gateway.queueDepth);
  peer.running = peer.running.then(work).catch(error => fail(peer, error)).finally(() => { peer.queued -= 1; metrics.gateway.queueDepth--; });
}

function scheduleCatchUp(peer: Peer) {
  if (peer.socket.readyState !== WebSocket.OPEN || !peer.scope) return;
  if (peer.syncScheduled) { peer.syncDirty = true; return; }
  if (peer.queued >= 31) { peer.syncDirty = true; return; }
  peer.syncScheduled = true;
  enqueue(peer, async () => {
    try { await catchUp(peer); }
    finally {
      peer.syncScheduled = false;
      if (peer.syncDirty) { peer.syncDirty = false; scheduleCatchUp(peer); }
    }
  });
}

export async function attachGateway(server: Server) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 66000, perMessageDeflate: false });
  const url = process.env.CRM_REDIS_URL;
  const publisher = url ? createClient({ url, disableOfflineQueue: true, commandsQueueMaxLength: 128 }) : undefined;
  const subscriber = publisher?.duplicate();
  const gateway = randomUUID();
  type Participant = { user: string; name: string; block: string | null };
  const presencePrefix = (scope: Scope) => `crm:presence:${scope.tenant}:${scope.document}:`;
  const localParticipants = (scope: Scope): Participant[] => [...peers].filter(peer => sameScope(peer.scope, scope)).map(peer => ({ user: peer.actor, name: peer.name, block: peer.block }));
  async function presence(scope: Scope, notify = true) {
    let participants = localParticipants(scope);
    if (publisher?.isReady) {
      try {
        const prefix = presencePrefix(scope);
        if (notify) {
          const key = prefix + gateway;
          if (participants.length) await publisher.set(key, JSON.stringify(participants), { expiration: { type: 'EX', value: 12 } });
          else await publisher.del(key);
          await publisher.publish(channel, JSON.stringify({ ...scope, presence: true }));
        }
        const remote: Participant[] = [];
        let cursor = '0';
        do {
          const batch = await publisher.scan(cursor, { MATCH: `${prefix}*`, COUNT: 20 });
          cursor = batch.cursor;
          const keys = batch.keys.filter(key => key !== prefix + gateway);
          if (keys.length) for (const value of await publisher.mGet(keys)) if (value) remote.push(...JSON.parse(value));
        } while (cursor !== '0' && remote.length < 100);
        participants = [...participants, ...remote].slice(0, 100);
      } catch { /* Presence is best effort; durable content remains independent. */ }
    }
    for (const peer of peers) if (sameScope(peer.scope, scope)) control(peer, { type: 'presence', participants });
  }
  if (publisher && subscriber) {
    publisher.on('ready', () => { metrics.gateway.redisReady = true; });
    publisher.on('error', () => { metrics.gateway.redisReady = publisher.isReady; }); subscriber.on('error', () => {});
    publisher.on('end', () => { metrics.gateway.redisReady = false; });
    void publisher.connect().catch(() => {});
    void subscriber.connect().then(() => subscriber.subscribe(channel, message => {
      try {
        const scope = JSON.parse(message) as Scope & { presence?: boolean };
        if (scope.presence) { if ([...peers].some(peer => sameScope(peer.scope, scope))) void presence(scope, false); return; }
        for (const peer of peers) if (sameScope(peer.scope, scope)) scheduleCatchUp(peer);
      } catch { /* Periodic durable catch-up covers malformed or missing notifications. */ }
    })).catch(() => {});
  }
  const timer = setInterval(() => {
    metrics.gateway.connections = peers.size;
    metrics.gateway.activeDocuments = new Set([...peers].flatMap(peer => peer.scope ? [presencePrefix(peer.scope)] : [])).size;
    metrics.gateway.redisReady = publisher?.isReady ?? false;
    for (const peer of peers) if (peer.queued === 0) scheduleCatchUp(peer);
  }, 2000);
  timer.unref();
  const heartbeat = setInterval(() => {
    for (const peer of peers) {
      if (Date.now() - peer.lastPong > 35000) peer.socket.terminate();
      else if (peer.socket.readyState === WebSocket.OPEN) peer.socket.ping();
    }
  }, 15000);
  heartbeat.unref();
  const awareness = setInterval(() => {
    const scopes = new Map<string, Scope>();
    for (const peer of peers) if (peer.scope) scopes.set(presencePrefix(peer.scope), peer.scope);
    for (const scope of scopes.values()) void presence(scope);
  }, 5000);
  awareness.unref();

  server.on('upgrade', async (request, socket, head) => {
    try {
      if (request.headers.origin !== allowedOrigin || request.url !== '/v1/collaboration') throw new DomainError(403, 'Invalid origin');
      const session = await authenticate(request.headers.cookie);
      if (peers.size >= 100 || [...peers].filter(peer => peer.actor === session.user).length >= 8) throw new DomainError(429, 'Connection limit');
      const identity = await User.findOne({ key: session.user }).select('name');
      if (!identity) throw new DomainError(401, 'User unavailable');
      wss.handleUpgrade(request, socket, head, ws => wss.emit('connection', ws, request, session.user, identity.name));
    } catch (error) {
      const status = error instanceof DomainError ? error.status : 503;
      const phrase = ({ 401: 'Unauthorized', 403: 'Forbidden', 429: 'Too Many Requests', 503: 'Service Unavailable' } as Record<number, string>)[status] ?? 'Forbidden';
      socket.end(`HTTP/1.1 ${status} ${phrase}\r\nConnection: close\r\n\r\n`);
    }
  });

  wss.on('connection', (socket: WebSocket, request: IncomingMessage, actor: string, name: string) => {
    const peer: Peer = { socket, cookie: request.headers.cookie, actor, name, lastSequence: -1, block: null, lastPresence: 0, lastPong: Date.now(), queued: 0, syncScheduled: false, syncDirty: false, running: Promise.resolve() };
    peers.add(peer); control(peer, { type: 'hello', user: actor });
    metrics.gateway.connections = peers.size; metrics.gateway.connectionsOpened++;
    socket.on('pong', () => { peer.lastPong = Date.now(); });
    socket.on('close', () => { peers.delete(peer); metrics.gateway.connections = peers.size; if (peer.scope) void presence(peer.scope); });
    socket.on('error', () => socket.terminate());
    socket.on('message', (raw, binary) => {
      enqueue(peer, async () => {
        const auth = await authenticate(peer.cookie);
        const data = Buffer.isBuffer(raw) ? raw : Array.isArray(raw) ? Buffer.concat(raw) : Buffer.from(raw);
        if (!binary) {
          if (data.length > 4096) throw new DomainError(413, 'Control frame too large');
          const message = controlSchema.parse(JSON.parse(data.toString()));
          if (message.type === 'subscribe') {
            if (peer.scope) throw new DomainError(409, 'One subscription per connection');
            const scope = { tenant: message.tenant, document: message.document };
            await readState(scope, auth.user);
            peer.scope = scope;
            control(peer, { type: 'subscribed' }); void presence(scope);
          } else if (peer.scope && Date.now() - peer.lastPresence > 250) { peer.block = message.block; peer.lastPresence = Date.now(); void presence(peer.scope); }
          return;
        }
        if (!peer.scope) throw new DomainError(403, 'Subscription required');
        const message = parseClientFrame(data);
        if (message.type === frame.vector) { await catchUp(peer, true, message.bytes); return; }
        const scope = peer.scope;
        const started = performance.now();
        let accepted;
        try { accepted = await acceptUpdate(scope, auth.user, message.identity, message.bytes); }
        catch (error) { metrics.gateway.rejectedUpdates++; throw error; }
        observe(metrics.persistence, performance.now() - started);
        if (accepted.duplicate) metrics.gateway.duplicateUpdates++; else metrics.gateway.acceptedUpdates++;
        await fault('after-update-commit', message.identity);
        if (faultEnabled('after-ack-before-broadcast', message.identity)) {
          await new Promise<void>(resolve => peer.socket.send(JSON.stringify({ version: 1, type: 'ack', id: message.identity, ...accepted }), () => resolve()));
          await fault('after-ack-before-broadcast', message.identity);
        }
        control(peer, { type: 'ack', id: message.identity, ...accepted });
        observe(metrics.acknowledgement, performance.now() - started);
        for (const other of peers) if (sameScope(other.scope, scope)) scheduleCatchUp(other);
        if (publisher?.isReady) void publisher.publish(channel, JSON.stringify(scope)).catch(() => {});
      });
    });
  });
  return () => { clearInterval(timer); clearInterval(heartbeat); clearInterval(awareness); for (const peer of peers) peer.socket.terminate(); wss.close(); publisher?.destroy(); subscriber?.destroy(); };
}



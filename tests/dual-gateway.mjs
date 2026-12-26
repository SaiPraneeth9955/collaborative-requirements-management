import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import WebSocket from 'ws';
import * as Y from 'yjs';

const origin = 'http://localhost:3000';
const ports = [27481, 27482];
const results = { started: new Date().toISOString(), checks: {}, samples: [] };
const sockets = [];
let paused = false;
const frame = (type, bytes, id = '') => Buffer.concat([Buffer.of(type), Buffer.from(id), Buffer.from(bytes)]);
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(predicate, timeout = 8000) {
  const end = performance.now() + timeout;
  while (!predicate()) { if (performance.now() > end) throw Error('Timed out waiting for synchronization'); await sleep(10); }
}
async function api(path, data, session, port = ports[0]) {
  const response = await fetch(`http://localhost:${port}/v1${path}`, { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json', ...(session ? { Cookie: session.cookie, 'X-CSRF-Token': session.csrf } : {}) }, body: JSON.stringify(data) });
  if (!response.ok) throw Error(`${path}: ${response.status} ${await response.text()}`);
  const result = response.headers.get('content-type')?.includes('json') ? await response.json() : {};
  return { ...result, cookie: response.headers.get('set-cookie')?.split(';')[0] };
}
async function account(name) {
  const email = `${randomUUID()}@example.test`, password = randomUUID();
  await api('/register', { name, email, password });
  return { email, ...await api('/login', { email, password }) };
}
async function connect(port, session, tenant, document) {
  const doc = new Y.Doc(); doc.getMap('blocks');
  const socket = new WebSocket(`ws://localhost:${port}/v1/collaboration`, { origin, headers: { Cookie: session.cookie } });
  sockets.push(socket);
  const acks = new Map(); let ready = false; let participants = [];
  socket.on('open', () => socket.send(JSON.stringify({ type: 'subscribe', version: 1, tenant, document })));
  socket.on('message', (raw, binary) => {
    if (binary) {
      if (raw[0] === 3) Y.applyUpdate(doc, raw.subarray(1));
      if (raw[0] === 1) ready = true;
    } else {
      const event = JSON.parse(raw.toString());
      if (event.type === 'subscribed') socket.send(frame(1, Y.encodeStateVector(doc)));
      if (event.type === 'ack') acks.set(event.id, event);
      if (event.type === 'presence') participants = event.participants;
    }
  });
  await until(() => ready);
  return { doc, socket, acks, get participants() { return participants; } };
}
function edit(client, title) {
  let bytes;
  const capture = (update, origin) => { if (origin === 'local') bytes = update; };
  client.doc.on('update', capture);
  client.doc.transact(() => {
    const block = new Y.Map(); block.set('kind', 'functional'); block.set('rank', 10); block.set('priority', 'high'); block.set('title', new Y.Text(title)); block.set('content', new Y.Text('Verify durable propagation.'));
    client.doc.getMap('blocks').set(randomUUID(), block);
  }, 'local');
  client.doc.off('update', capture);
  const id = randomUUID(), started = performance.now(); client.socket.send(frame(2, bytes, id));
  return { id, bytes, started };
}
function docker(...args) {
  const result = spawnSync('docker', args, { encoding: 'utf8' });
  if (result.status !== 0) throw Error(result.stderr || 'Docker operation failed');
}
try {
  const a = await account('Gateway A'), b = await account('Gateway B');
  const workspace = await api('/workspaces', { name: 'Dual gateway verification', project: 'Collaboration' }, a);
  const doc = await api(`/workspaces/${workspace.tenant}/projects/${workspace.project}/documents`, { title: 'Propagation' }, a);
  await api(`/workspaces/${workspace.tenant}/documents/${doc.key}/members`, { email: b.email, role: 'editor' }, a);
  const [first, second] = await Promise.all([connect(ports[0], a, workspace.tenant, doc.key), connect(ports[1], b, workspace.tenant, doc.key)]);
  await until(() => first.participants.length === 2 && second.participants.length === 2);
  results.checks.distributedPresence = true;
  const left = edit(first, 'Gateway A change'), right = edit(second, 'Gateway B change');
  await until(() => first.acks.has(left.id) && second.acks.has(right.id));
  await until(() => first.doc.getMap('blocks').size === 2 && second.doc.getMap('blocks').size === 2);
  assert.deepEqual(first.doc.getMap('blocks').toJSON(), second.doc.getMap('blocks').toJSON());
  results.checks.concurrentDualGatewayConvergence = true;
  results.samples.push({ scenario: 'two simultaneous updates', durationMs: performance.now() - Math.min(left.started, right.started) });
  docker('pause', 'crm-feasibility-redis-1'); paused = true;
  const offline = edit(first, 'Redis unavailable');
  await until(() => first.acks.has(offline.id));
  await until(() => second.doc.getMap('blocks').size === 3);
  results.checks.missedNotificationDurableCatchUp = true;
  results.samples.push({ scenario: 'redis paused, durable polling', durationMs: performance.now() - offline.started });
  docker('unpause', 'crm-feasibility-redis-1'); paused = false;
  const recovered = edit(second, 'Redis resumed');
  await until(() => second.acks.has(recovered.id) && first.doc.getMap('blocks').size === 4);
  results.checks.afterRedisResume = true;
  first.socket.send(frame(2, left.bytes, left.id));
  await until(() => first.acks.get(left.id)?.duplicate === true);
  assert.equal(first.doc.getMap('blocks').size, 4);
  results.checks.retransmissionDeduplication = true;
  first.socket.close();
  const fresh = await connect(ports[1], a, workspace.tenant, doc.key);
  assert.deepEqual(fresh.doc.getMap('blocks').toJSON(), second.doc.getMap('blocks').toJSON());
  results.checks.freshConnectionReconstruction = true;
} catch (error) { results.error = error.message; process.exitCode = 1; }
finally {
  if (paused) docker('unpause', 'crm-feasibility-redis-1');
  for (const socket of sockets) socket.terminate();
  results.finished = new Date().toISOString();
  await writeFile('evidence/dual-gateway.json', JSON.stringify(results, null, 2));
  console.log(JSON.stringify(results, null, 2));
}

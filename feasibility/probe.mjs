import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { writeFile } from 'node:fs/promises';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import express from 'express';
import mongoose from 'mongoose';
import { createClient } from 'redis';
import { WebSocketServer, WebSocket } from 'ws';
import * as Y from 'yjs';
import { chromium } from '@playwright/test';
import { build } from 'esbuild';

const dbName = `crm_probe_${randomUUID().replaceAll('-', '')}`;
const results = { started: new Date().toISOString(), database: dbName, checks: {} };
const port = 27381;
const origin = `http://127.0.0.1:${port}`;
const mongo = `mongodb://crm_admin:${encodeURIComponent(process.env.CRM_MONGO_PASSWORD)}@127.0.0.1:27181/${dbName}?authSource=admin&replicaSet=crmrs&directConnection=true`;
let browser, server, redis, subscriber;
const doc = new Y.Doc();
const sockets = new Set();
const encode = (kind, bytes) => Buffer.concat([Buffer.from([kind]), Buffer.from(bytes)]);
const html = `<!doctype html><html><head><meta charset="utf-8"><title>Collaboration feasibility</title></head><body><h1>Feasibility probe</h1><output id="status">loading</output><p id="content"></p><label>Append objective <input id="edit"></label><button id="append">Append</button><script type="module" src="/bundle.js"></script></body></html>`;
const sw = `const CACHE='crm-probe-v1';self.addEventListener('install',e=>e.waitUntil(caches.open(CACHE).then(c=>c.addAll(['/','/bundle.js'])).then(()=>self.skipWaiting())));self.addEventListener('activate',e=>e.waitUntil(self.clients.claim()));self.addEventListener('fetch',e=>{const u=new URL(e.request.url);if(u.origin===self.location.origin&&e.request.mode==='navigate')e.respondWith(fetch(e.request).catch(()=>caches.match('/')));else if(u.origin===self.location.origin&&u.pathname==='/bundle.js')e.respondWith(caches.match('/bundle.js'));});`;

try {
  await mongoose.connect(mongo);
  const updates = mongoose.connection.collection('updates');
  const metadata = mongoose.connection.collection('metadata');
  await updates.createIndex({ sequence: 1 }, { unique: true });
  await metadata.insertOne({ _id: 'doc', sequence: 0 });
  const session = await mongoose.startSession();
  await assert.rejects(session.withTransaction(async () => {
    await metadata.updateOne({ _id: 'doc' }, { $inc: { sequence: 1 } }, { session });
    throw new Error('intentional rollback');
  }), /intentional rollback/);
  assert.equal((await metadata.findOne({ _id: 'doc' })).sequence, 0);
  await session.endSession();
  results.checks.authenticatedTransactionRollback = true;

  redis = createClient({ url: 'redis://127.0.0.1:27281' });
  subscriber = redis.duplicate();
  await Promise.all([redis.connect(), subscriber.connect()]);
  const channel = `crm-probe:${dbName}`;
  const message = new Promise(resolve => subscriber.subscribe(channel, resolve));
  await new Promise(resolve => setTimeout(resolve, 100));
  const publisherCode = `import {createClient} from 'redis';const c=createClient({url:'redis://127.0.0.1:27281'});await c.connect();await c.publish(${JSON.stringify(channel)},'cross-process');await c.quit();`;
  const { spawn } = await import('node:child_process');
  const child = spawn(process.execPath, ['--input-type=module', '-e', publisherCode], { stdio: 'inherit' });
  assert.equal(await Promise.race([message, new Promise((_, reject) => setTimeout(() => reject(Error('Redis timeout')), 5000))]), 'cross-process');
  await once(child, 'exit');
  results.checks.crossProcessRedis = true;

  const bundle = await build({ entryPoints: ['feasibility/browser.mjs'], bundle: true, write: false, format: 'esm' });
  const app = express();
  app.get('/', (_, res) => res.type('html').send(html));
  app.get('/bundle.js', (_, res) => res.type('js').send(bundle.outputFiles[0].text));
  app.get('/sw.js', (_, res) => res.type('js').send(sw));
  // Local feasibility only: distinct HttpOnly sessions are established by this test endpoint.
  const sessions = new Map();
  app.get('/session/:user', (req, res) => {
    if (!['alice', 'bob'].includes(req.params.user)) return res.sendStatus(403);
    const token = randomUUID(); sessions.set(token, req.params.user);
    res.cookie('crm_probe', token, { httpOnly: true, sameSite: 'strict' }).redirect(`/?user=${req.params.user}`);
  });
  server = createServer(app);
  const wss = new WebSocketServer({ noServer: true, maxPayload: 65536 });
  server.on('upgrade', (req, socket, head) => {
    const u = new URL(req.url, origin);
    const token = /(?:^|;\s*)crm_probe=([^;]+)/.exec(req.headers.cookie ?? '')?.[1];
    if (req.headers.origin !== origin || u.pathname !== '/collaborate' || !token || sessions.get(token) !== u.searchParams.get('user')) {
      socket.end('HTTP/1.1 401 Unauthorized\r\n\r\n'); return;
    }
    wss.handleUpgrade(req, socket, head, ws => wss.emit('connection', ws));
  });
  let queue = Promise.resolve();
  wss.on('connection', ws => {
    sockets.add(ws);
    ws.on('close', () => sockets.delete(ws));
    let initial = true;
    ws.on('message', (raw, binary) => {
      if (!binary) return ws.close(1003);
      queue = queue.then(async () => {
        const bytes = new Uint8Array(raw);
        if (initial) {
          initial = false;
          ws.send(encode(1, Y.encodeStateAsUpdate(doc, bytes)));
          ws.send(encode(0, Y.encodeStateVector(doc)));
          return;
        }
        const candidate = new Y.Doc();
        Y.applyUpdate(candidate, Y.encodeStateAsUpdate(doc));
        Y.applyUpdate(candidate, bytes);
        const tx = await mongoose.startSession();
        try {
          await tx.withTransaction(async () => {
            const record = await metadata.findOneAndUpdate({ _id: 'doc' }, { $inc: { sequence: 1 } }, { session: tx, returnDocument: 'after' });
            await updates.insertOne({ sequence: record.sequence, bytes: Buffer.from(bytes) }, { session: tx });
          }, { writeConcern: { w: 'majority', j: true } });
          Y.applyUpdate(doc, bytes);
          if (ws.readyState === WebSocket.OPEN) ws.send('ack');
          for (const peer of sockets) if (peer !== ws && peer.readyState === WebSocket.OPEN) peer.send(encode(1, bytes));
        } finally { candidate.destroy(); await tx.endSession(); }
      }).catch(error => { console.error(error.message); ws.close(1011); });
    });
  });
  await new Promise(resolve => server.listen(port, '127.0.0.1', resolve));
  const unauthorized = new WebSocket(`ws://127.0.0.1:${port}/collaborate?user=alice`, { origin });
  await once(unauthorized, 'error');
  results.checks.unauthenticatedWebSocketRejected = true;
  browser = await chromium.launch({ headless: true });
  const alice = await browser.newContext();
  const bob = await browser.newContext();
  const a = await alice.newPage(); const b = await bob.newPage();
  await Promise.all([a.goto(`${origin}/session/alice`), b.goto(`${origin}/session/bob`)]);
  async function waitStatus(page, state) { await page.waitForFunction(s => document.querySelector('#status').textContent === s, state); }
  async function append(page, content) { await page.locator('#edit').fill(content); await page.locator('#append').click(); }
  await Promise.all([waitStatus(a, 'acknowledged'), waitStatus(b, 'acknowledged')]);
  await Promise.all([append(a, 'A1 '), append(b, 'B1 ')]);
  await Promise.all([waitStatus(a, 'acknowledged'), waitStatus(b, 'acknowledged')]);
  await a.waitForFunction(() => document.querySelector('#content').textContent.includes('B1'));
  await b.waitForFunction(() => document.querySelector('#content').textContent.includes('A1'));
  results.checks.concurrentBrowserEdits = true;
  await alice.setOffline(true);
  await waitStatus(a, 'offline');
  await append(a, 'A2 offline ');
  await a.waitForTimeout(300);
  await a.reload();
  await a.waitForFunction(() => document.querySelector('#content').textContent.includes('A2 offline'));
  await append(a, 'A3 reload ');
  await append(b, 'B2 online ');
  await waitStatus(b, 'acknowledged');
  await alice.setOffline(false);
  await waitStatus(a, 'acknowledged');
  await a.waitForFunction(() => document.querySelector('#content').textContent.includes('B2 online'));
  await b.waitForFunction(() => document.querySelector('#content').textContent.includes('A3 reload'));
  const final = await a.locator('#content').textContent();
  assert.equal(await b.locator('#content').textContent(), final);
  assert.equal(doc.getText('objective').toString(), final);
  results.checks.offlineIndexedDbReloadAndReconnect = true;
  const reconstructed = new Y.Doc();
  const rows = await updates.find().sort({ sequence: 1 }).toArray();
  for (const row of rows) Y.applyUpdate(reconstructed, new Uint8Array(row.bytes.buffer));
  assert.equal(reconstructed.getText('objective').toString(), final);
  assert.deepEqual(Y.decodeStateVector(Y.encodeStateVector(reconstructed)), Y.decodeStateVector(Y.encodeStateVector(doc)));
  results.checks.durableReconstruction = true;
  results.durableUpdates = rows.length;
  results.logicalContent = final;
} catch (error) {
  results.error = error.message;
  process.exitCode = 1;
} finally {
  results.finished = new Date().toISOString();
  await browser?.close();
  for (const ws of sockets) ws.terminate();
  server?.close();
  if (subscriber?.isOpen) await subscriber.quit();
  if (redis?.isOpen) await redis.quit();
  await mongoose.disconnect();
  doc.destroy();
  await writeFile('evidence/feasibility-result.json', JSON.stringify(results, null, 2) + '\n');
  console.log(JSON.stringify(results, null, 2));
}

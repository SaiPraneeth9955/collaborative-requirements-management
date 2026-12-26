import { createHash, randomUUID } from 'node:crypto';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import WebSocket from 'ws';
import * as Y from 'yjs';

const origin = 'http://localhost:3000';
const warmupSec = Number(process.env.CRM_BENCH_WARMUP ?? 10);
const measureSec = Number(process.env.CRM_BENCH_DURATION ?? 30);
const repetitions = Number(process.env.CRM_BENCH_REPETITIONS ?? 3);
const profileNames = (process.env.CRM_BENCH_PROFILES ?? 'single,dual').split(',');
const clientsList = (process.env.CRM_BENCH_CLIENTS ?? '2,5,10').split(',').map(Number);
const extraBlocks = Number(process.env.CRM_BENCH_EXTRA_BLOCKS ?? 0);
const out = { started: new Date().toISOString(), methodology: { warmupSec, measureSec, repetitions, profiles: profileNames, clients: clientsList, operation: 'one deterministic five-character append to client-owned Y.Text per client per second; no update backlog admission cap in generator', peerVisibility: 'all other replicas have observed the exact operation marker', fixture: 'one structured block per client plus fixed-size extra requirements', extraBlocks, mode: 'real WebSocket clients, not browser rendering' }, hardware: { cpu: os.cpus()[0].model, threads: os.cpus().length, memory: os.totalmem(), node: process.version }, runs: [] };
const sourceFiles = ['package-lock.json'];
for (const dir of ['server','shared']) for (const name of (await readdir(dir)).sort()) if (name.endsWith('.ts')) sourceFiles.push(`${dir}/${name}`);
const sourceHash = createHash('sha256'); for(const path of sourceFiles) sourceHash.update(path).update(await readFile(path)); out.sourceFingerprint=sourceHash.digest('hex');
const outputPath = process.env.CRM_BENCH_OUTPUT ?? 'evidence/sustained-workload.json';
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const wire = (kind, bytes, id = '') => Buffer.concat([Buffer.of(kind), Buffer.from(id), Buffer.from(bytes)]);
async function waitFor(fn, timeout = 15000) { const end = performance.now() + timeout; while (!fn()) { if (performance.now() > end) throw Error('Timed out waiting for fixture'); await pause(20); } }
async function api(path, data, session) {
  const response = await fetch(`http://localhost:27481/v1${path}`, { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json', ...(session ? { Cookie: session.cookie, 'X-CSRF-Token': session.csrf } : {}) }, body: JSON.stringify(data) });
  if (!response.ok) throw Error(`${path}: ${response.status} ${await response.text()}`);
  return { ...(response.headers.get('content-type')?.includes('json') ? await response.json() : {}), cookie: response.headers.get('set-cookie')?.split(';')[0] };
}
async function account(name) {
  const email = `${randomUUID()}@example.test`, password = randomUUID();
  await api('/register', { name, email, password }); return { email, ...await api('/login', { email, password }) };
}
function stats() {
  const result = spawnSync('docker', ['stats', '--no-stream', '--format', '{{json .}}', 'crm-feasibility-mongo-1', 'crm-feasibility-redis-1'], { encoding: 'utf8' });
  return { hostFreeBytes: os.freemem(), containers: result.status === 0 ? result.stdout.trim().split(/\r?\n/).filter(Boolean).map(JSON.parse) : [], harnessRss: process.memoryUsage().rss };
}
const percentile = (values, p) => values.length ? [...values].sort((a,b)=>a-b)[Math.min(values.length - 1, Math.ceil(values.length * p) - 1)] : null;
function summarize(samples, key) { const values = samples.flatMap(s => s[key] == null ? [] : [s[key]]); return { count: values.length, p50: percentile(values, .5), p95: percentile(values, .95), p99: values.length >= 100 ? percentile(values, .99) : null }; }

async function workload(profile, count, rep, users, workspace) {
  const entry = { profile, clients: count, repetition: rep, started: new Date().toISOString(), samples: [], errors: [], resources: [] };
  out.runs.push(entry);
  const clients = [], samplesById = new Map();
  const document = await api(`/workspaces/${workspace.tenant}/projects/${workspace.project}/documents`, { title: `${profile}-${count}-${rep}` }, users[0]);
  if (!workspace.memberAdded) { await api(`/workspaces/${workspace.tenant}/documents/${document.key}/members`, { email: users[1].email, role: 'editor' }, users[0]); workspace.memberAdded = true; }
  const blocks = Array.from({length:count},()=>randomUUID());
  function observe(client) {
    for (const sample of samplesById.values()) {
      if (sample.owner === client.index || sample.seen.has(client.index)) continue;
      const content = client.doc.getMap('blocks').get(sample.block)?.get('content')?.toString() ?? '';
      if (content.includes(sample.marker)) { sample.seen.add(client.index); if (sample.seen.size === count - 1) sample.peerMs = performance.now() - sample.t; }
    }
  }
  try {
    for (let i=0;i<count;i++) {
      const port = profile === 'dual' && i % 2 ? 27482 : 27481;
      const client = { index:i, doc:new Y.Doc(), socket:new WebSocket(`ws://localhost:${port}/v1/collaboration`,{origin,headers:{Cookie:users[i%2].cookie}}), ready:false, acks:new Map() };
      clients.push(client); client.doc.getMap('blocks');
      client.socket.on('open', ()=>client.socket.send(JSON.stringify({version:1,type:'subscribe',tenant:workspace.tenant,document:document.key})));
      client.socket.on('error', err=>entry.errors.push(err.message));
      client.socket.on('close', (code)=>{if(!client.closing)entry.errors.push(`client ${i} closed ${code}`);});
      client.socket.on('message',(raw,binary)=>{
        if(binary){if(raw[0]===3){Y.applyUpdate(client.doc,raw.subarray(1));observe(client);} if(raw[0]===1) client.ready=true;}
        else{const event=JSON.parse(raw.toString());if(event.type==='subscribed')client.socket.send(wire(1,Y.encodeStateVector(client.doc)));if(event.type==='ack'){client.acks.set(event.id,event.sequence);const sample=samplesById.get(event.id);if(sample)sample.ackMs=performance.now()-sample.t;}if(event.type==='error')entry.errors.push(event.message);}
      });
    }
    await waitFor(()=>clients.every(c=>c.ready));
    let seedBytes; const seedClient=clients[0];
    seedClient.doc.once('update', bytes=>seedBytes=bytes);
    seedClient.doc.transact(()=>{
      blocks.forEach((id,i)=>{const block=new Y.Map();block.set('kind','functional');block.set('rank',i*100);block.set('priority','normal');block.set('title',new Y.Text(`Requirement ${i}`));block.set('content',new Y.Text(''));seedClient.doc.getMap('blocks').set(id,block);});
      for(let i=0;i<extraBlocks;i++){const block=new Y.Map();block.set('kind','constraint');block.set('rank',1000+i);block.set('priority','high');block.set('title',new Y.Text(`Additional technical constraint ${i}`));block.set('content',new Y.Text('The service must preserve the authoritative sequence, verify membership and return a stable acknowledgement. '.repeat(4)));seedClient.doc.getMap('blocks').set(randomUUID(),block);}
    });
    const seedId=randomUUID();seedClient.socket.send(wire(2,seedBytes,seedId));
    await waitFor(()=>seedClient.acks.has(seedId)&&clients.every(c=>c.doc.getMap('blocks').size===count+extraBlocks));
    entry.seedBytes=seedBytes.length;
    entry.resources.push({ phase:'before', ...stats() });
    const rounds = warmupSec + measureSec;
    const start = performance.now();
    for(let round=0;round<rounds;round++){
      for(const client of clients){
        const marker=`[${String(round).padStart(3,'0')}]`;
        const block=blocks[client.index], id=randomUUID();let bytes;
        const capture=(update,origin)=>{if(origin==='local')bytes=update;};
        client.doc.on('update',capture); client.doc.transact(()=>{const text=client.doc.getMap('blocks').get(block).get('content');text.insert(text.length,marker);},'local');client.doc.off('update',capture);
        const sample={id,owner:client.index,block,marker,round,phase:round<warmupSec?'warmup':'measure',t:performance.now(),seen:new Set()};
        samplesById.set(id,sample);
        if(client.socket.readyState===WebSocket.OPEN){client.socket.send(wire(2,bytes,id));}else entry.errors.push(`client ${client.index} disconnected at ${round}`);
      }
      await pause(Math.max(0,start+(round+1)*1000-performance.now()));
    }
    const boundary=performance.now();
    entry.atMeasurementEnd={submitted:[...samplesById.values()].filter(s=>s.phase==='measure').length,accepted:[...samplesById.values()].filter(s=>s.phase==='measure'&&s.ackMs!=null).length,peerVisible:[...samplesById.values()].filter(s=>s.phase==='measure'&&s.peerMs!=null).length};
    // Keep measurement-boundary results separate from drain recovery.
    await waitFor(()=>[...samplesById.values()].every(s=>s.ackMs!=null&&s.peerMs!=null),15000).catch(e=>entry.errors.push(e.message));
    entry.drainMs=performance.now()-boundary;
    const canonical = doc => JSON.stringify(Object.entries(doc.getMap('blocks').toJSON()).sort(([a],[b])=>a.localeCompare(b)));
    const final=canonical(clients[0].doc);
    entry.logicalConvergence=clients.every(c=>canonical(c.doc)===final);
    entry.resources.push({phase:'after',...stats()});
  } catch(e){entry.errors.push(e.message);}
  finally {
    for(const c of clients){c.closing=true;c.socket.terminate();c.doc.destroy();}
    entry.samples=[...samplesById.values()].map(({seen,t,...sample})=>({...sample,seenPeers:seen.size}));
    const measured=entry.samples.filter(s=>s.phase==='measure');entry.ack=summarize(measured,'ackMs');entry.peer=summarize(measured,'peerMs');entry.finished=new Date().toISOString();
    await writeFile(outputPath,JSON.stringify(out,null,2));
    console.log(JSON.stringify({profile,count,rep,atMeasurementEnd:entry.atMeasurementEnd,ack:entry.ack,peer:entry.peer,errors:entry.errors}));
  }
}
try {
  const users=[await account('Load author'),await account('Load collaborator')];
  const workspace=await api('/workspaces',{name:'Sustained workload fixture',project:'Test'},users[0]);
  for(const profile of profileNames)for(const count of clientsList)for(let rep=1;rep<=repetitions;rep++)await workload(profile,count,rep,users,workspace);
}catch(e){out.error=e.message;process.exitCode=1;}
finally{out.finished=new Date().toISOString();await writeFile(outputPath,JSON.stringify(out,null,2));}

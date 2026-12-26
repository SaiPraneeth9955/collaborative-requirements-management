import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import WebSocket from 'ws';
import * as Y from 'yjs';
import { insertBlock } from '../shared/document';
import { readState } from '../server/domain';
import { Document, Receipt, Snapshot, Update } from '../server/models';

const port = 27484, base = 27481, origin = 'http://localhost:3000';
const openSockets = new Set<WebSocket>();
const report: { started: string; trials: Record<string, unknown>[]; error?: string; finished?: string } = { started: new Date().toISOString(), trials: [] };
type Auth = { cookie: string; csrf: string; user: { key: string } };
const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
async function waitFor(check: () => boolean | Promise<boolean>, timeout = 15000) { const now = performance.now(); while (!await check()) { if (performance.now() - now > timeout) throw Error('Boundary timeout'); await pause(25); } }
async function api(path: string, data: unknown, auth?: Auth, target = base) {
  const response = await fetch(`http://localhost:${target}/v1${path}`, { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json', ...(auth ? { Cookie: auth.cookie, 'X-CSRF-Token': auth.csrf } : {}) }, body: JSON.stringify(data) });
  if (!response.ok) throw Error(`${path}: ${response.status}`);
  return { ...await response.json(), cookie: response.headers.get('set-cookie')?.split(';')[0] };
}
async function child(boundary: string, identity: string) {
  const proc = spawn(process.execPath, ['--env-file=.env.feasibility', '--import', 'tsx', 'server/index.ts'], { env: { ...process.env, NODE_ENV: 'test', CRM_PORT: String(port), CRM_FAULT_BOUNDARY: boundary, CRM_FAULT_TARGET: identity, CRM_REDIS_URL: '' }, stdio: 'pipe' });
  let stdout = '', stderr = '';
  proc.stdout.on('data', chunk=>stdout+=chunk); proc.stderr.on('data', chunk=>stderr+=chunk);
  let exited = false; proc.on('exit', () => { exited = true; });
  await waitFor(async()=>{if(exited)throw Error(`Child startup failure: ${stderr}`);return fetch(`http://localhost:${port}/health`).then(res=>res.ok).catch(()=>false);});
  return { proc, get exited(){return exited;}, get stdout(){return stdout;}, get stderr(){return stderr;} };
}
async function connect(target: number, auth: Auth, tenant: string, document: string) {
  const ws = new WebSocket(`ws://localhost:${target}/v1/collaboration`, { origin, headers: { Cookie: auth.cookie } });
  openSockets.add(ws); ws.on('close', () => openSockets.delete(ws));
  let subscribed = false; const acks = new Map<string, { duplicate: boolean; sequence: number }>();
  ws.on('error', ()=>{});
  ws.on('open',()=>ws.send(JSON.stringify({type:'subscribe',version:1,tenant,document})));
  ws.on('message',(raw,binary)=>{if(binary)return; const event = JSON.parse(raw.toString());if(event.type==='subscribed')subscribed=true;if(event.type==='ack')acks.set(event.id,event);});
  await waitFor(()=>subscribed);
  return { ws, acks, send: (id: string, bytes: Uint8Array)=>ws.send(Buffer.concat([Buffer.of(2),Buffer.from(id),Buffer.from(bytes)])) };
}

const password = randomUUID(), email = `${randomUUID()}@example.test`;
const appPassword = process.env.CRM_APP_PASSWORD;
let running: ChildProcessWithoutNullStreams | undefined;
try {
  await mongoose.connect(`mongodb://crm_app:${encodeURIComponent(appPassword ?? '')}@127.0.0.1:27181/crm_app?authSource=crm_app&replicaSet=crmrs&directConnection=true`);
  await api('/register',{email,password,name:'Crash fixture owner'});
  const auth = await api('/login',{email,password}) as Auth;
  const workspace = await api('/workspaces',{name:'Crash boundary fixture',project:'Faults'},auth);
  for(const boundary of ['before-update-commit','after-update-commit','after-ack-before-broadcast','during-snapshot','during-compaction']) {
    for(let trial=1;trial<=2;trial++) {
      const result: Record<string, unknown> = {boundary,trial};report.trials.push(result);
      const document = await api(`/workspaces/${workspace.tenant}/projects/${workspace.project}/documents`,{title:`${boundary} ${trial}`},auth);
      const scope = {tenant:workspace.tenant,document:document.key};
      const identity=randomUUID(); const local=new Y.Doc();
      insertBlock(local,{id:randomUUID(),kind:'functional',priority:'high',rank:0,title:'Durable requirement',content:`${boundary} ${trial}`});
      const bytes=Y.encodeStateAsUpdate(local);local.destroy();
      const snapshotFault=boundary.startsWith('during-');
      if(snapshotFault){const peer=await connect(base,auth,scope.tenant,scope.document);peer.send(identity,bytes);await waitFor(()=>peer.acks.has(identity));peer.ws.close();}
      const service=await child(boundary,snapshotFault?scope.document:identity);running=service.proc;
      let acknowledged=false;
      if(snapshotFault){void api(`/workspaces/${scope.tenant}/documents/${scope.document}/compact`,{},auth,port).catch(()=>{});await waitFor(()=>service.exited);}
      else{const peer=await connect(port,auth,scope.tenant,scope.document);peer.send(identity,bytes);await waitFor(()=>service.exited);await pause(100);acknowledged=peer.acks.has(identity);peer.ws.terminate();}
      assert(service.stdout.includes(`"boundary":"${boundary}"`));
      result.faultLog=service.stdout.split(/\r?\n/).find(line=>line.includes('fault.boundary')); result.exitCode=service.proc.exitCode;result.signal=service.proc.signalCode;result.ackObserved=acknowledged;
      const before = await Document.findOne({tenant:scope.tenant,key:scope.document});
      const committed = await Receipt.countDocuments({...scope,identity});
      const snapshots = await Snapshot.countDocuments({...scope,kind:'compaction'});
      const updates=await Update.countDocuments(scope);
      result.beforeRetry={committed,updates,snapshots,sequence:before?.sequence,watermark:before?.snapshotWatermark};
      if(boundary==='before-update-commit'){assert.equal(committed,0);assert.equal(acknowledged,false);}
      else assert.equal(committed,1);
      if(boundary==='after-update-commit')assert.equal(acknowledged,false);
      if(boundary==='after-ack-before-broadcast')assert.equal(acknowledged,true);
      if(snapshotFault){assert.equal(snapshots,0);assert.equal(updates,1);await api(`/workspaces/${scope.tenant}/documents/${scope.document}/compact`,{},auth);}
      else{const retryStarted=performance.now();const peer=await connect(base,auth,scope.tenant,scope.document);peer.send(identity,bytes);await waitFor(()=>peer.acks.has(identity),95000);result.recoveryMs=performance.now()-retryStarted;result.retryAck=peer.acks.get(identity);assert.equal(peer.acks.get(identity)?.duplicate,boundary!=='before-update-commit');peer.ws.close();}
      const recovered=await readState(scope,auth.user.key);assert.equal(recovered.content.blocks.length,1);assert.equal(recovered.content.blocks[0].content,`${boundary} ${trial}`);assert.equal(await Receipt.countDocuments({...scope,identity}),1);
      result.reconstructed=recovered.content;result.finalSequence=recovered.sequence;result.success=true;running=undefined;
      await writeFile('evidence/crash-boundaries.json',JSON.stringify(report,null,2));
    }
  }
}catch(error){report.error=(error as Error).message;process.exitCode=1;}
finally{running?.kill();for(const socket of openSockets)socket.terminate();await mongoose.disconnect();report.finished=new Date().toISOString();await writeFile('evidence/crash-boundaries.json',JSON.stringify(report,null,2));console.log(JSON.stringify({trials:report.trials.length,passed:report.trials.filter(t=>t.success).length,error:report.error}));}

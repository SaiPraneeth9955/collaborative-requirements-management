import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import WebSocket from 'ws';
import * as Y from 'yjs';

const origin='http://localhost:3000',base=27481,temporaryPort=27485;
const evidence={started:new Date().toISOString(),checks:{},samples:{}};let child;const sockets=[];
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function until(check,timeout=20000){const start=performance.now();while(!await check()){if(performance.now()-start>timeout)throw Error('Restart verification timeout');await pause(25);}}
async function api(path,data,auth){const response=await fetch(`http://localhost:${base}/v1${path}`,{method:'POST',headers:{Origin:origin,'Content-Type':'application/json',...(auth?{Cookie:auth.cookie,'X-CSRF-Token':auth.csrf}:{})},body:JSON.stringify(data)});if(!response.ok)throw Error(`${path}: ${response.status()}`);return {...(response.headers.get('content-type')?.includes('json')?await response.json():{}),cookie:response.headers.get('set-cookie')?.split(';')[0]};}
async function account(name){const email=`${randomUUID()}@example.test`,password=randomUUID();await api('/register',{name,email,password});return{email,...await api('/login',{email,password})};}
async function start(){const proc=spawn(process.execPath,['--env-file=.env.feasibility','--import','tsx','server/index.ts'],{env:{...process.env,CRM_PORT:String(temporaryPort),CRM_REDIS_URL:'redis://127.0.0.1:27281'},stdio:'pipe'});let exited=false;proc.on('exit',()=>exited=true);await until(async()=>!exited&&await fetch(`http://localhost:${temporaryPort}/health`).then(r=>r.ok).catch(()=>false));return proc;}
async function connect(port,auth,tenant,document){const doc=new Y.Doc();doc.getMap('blocks');const ws=new WebSocket(`ws://localhost:${port}/v1/collaboration`,{origin,headers:{Cookie:auth.cookie}});sockets.push(ws);let ready=false,participants=[];const acks=new Map();ws.on('error',()=>{});ws.on('open',()=>ws.send(JSON.stringify({version:1,type:'subscribe',tenant,document})));ws.on('message',(raw,binary)=>{if(binary){if(raw[0]===3)Y.applyUpdate(doc,raw.subarray(1));if(raw[0]===1)ready=true;}else{const event=JSON.parse(raw.toString());if(event.type==='subscribed')ws.send(Buffer.concat([Buffer.of(1),Buffer.from(Y.encodeStateVector(doc))]));if(event.type==='ack')acks.set(event.id,event);if(event.type==='presence')participants=event.participants;}});await until(()=>ready);return{ws,doc,acks,get participants(){return participants;}};}
function edit(peer,title){let bytes;peer.doc.once('update',value=>bytes=value);peer.doc.transact(()=>{const block=new Y.Map();block.set('kind','functional');block.set('rank',1);block.set('priority','high');block.set('title',new Y.Text(title));block.set('content',new Y.Text('Recovery marker'));peer.doc.getMap('blocks').set(randomUUID(),block);});const id=randomUUID();peer.ws.send(Buffer.concat([Buffer.of(2),Buffer.from(id),Buffer.from(bytes)]));return id;}
try{
  const [owner,editor]=[await account('Restart owner'),await account('Restart editor')];const w=await api('/workspaces',{name:'Gateway restart fixture',project:'Recovery'},owner);
  const d=await api(`/workspaces/${w.tenant}/projects/${w.project}/documents`,{title:'Restart continuity'},owner);await api(`/workspaces/${w.tenant}/documents/${d.key}/members`,{email:editor.email,role:'editor'},owner);
  child=await start();const first=await connect(base,owner,w.tenant,d.key);const second=await connect(temporaryPort,editor,w.tenant,d.key);
  await until(()=>first.participants.length===2);const id=edit(second,'Before termination');await until(()=>second.acks.has(id)&&first.doc.getMap('blocks').size===1);
  const terminated=performance.now();const exit=new Promise(resolve=>child.once('exit',(code,signal)=>resolve({code,signal})));child.kill('SIGKILL');evidence.terminated=await exit;child=undefined;
  const next=edit(first,'During gateway outage');await until(()=>first.acks.has(next));evidence.checks.ongoingGatewayDurability=true;
  await until(()=>first.participants.length===1,25000);evidence.samples.presenceExpiryMs=performance.now()-terminated;evidence.checks.abruptPresenceExpiry=true;
  const restart=performance.now();child=await start();const recovered=await connect(temporaryPort,editor,w.tenant,d.key);await until(()=>recovered.doc.getMap('blocks').size===2);evidence.samples.restartAndCatchupMs=performance.now()-restart;
  assert.deepEqual(recovered.doc.getMap('blocks').toJSON(),first.doc.getMap('blocks').toJSON());evidence.checks.restartedGatewayReconstruction=true;
  const final=edit(recovered,'After restart');await until(()=>recovered.acks.has(final)&&first.doc.getMap('blocks').size===3);assert.deepEqual(recovered.doc.getMap('blocks').toJSON(),first.doc.getMap('blocks').toJSON());evidence.checks.postRestartCollaboration=true;evidence.success=true;
}catch(error){evidence.error=error.message;process.exitCode=1;}
finally{for(const socket of sockets)socket.terminate();child?.kill();evidence.finished=new Date().toISOString();await writeFile('evidence/gateway-restart.json',JSON.stringify(evidence,null,2));console.log(JSON.stringify(evidence,null,2));}

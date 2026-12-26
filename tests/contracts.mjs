import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { z } from 'zod';
import WebSocket from 'ws';
import * as Y from 'yjs';

const base='http://localhost:27481/v1',origin='http://localhost:3000';
const report={started:new Date().toISOString(),checks:[]};const sockets=[];
async function request(path,{method='GET',data,session,csrf=true,requestOrigin=origin,expected=200}={}){
  const response=await fetch(`${base}${path}`,{method,headers:{Origin:requestOrigin,...(data===undefined?{}:{'Content-Type':'application/json'}),...(session?{Cookie:session.cookie,...(csrf?{'X-CSRF-Token':session.csrf}:{})}:{})},...(data===undefined?{}:{body:JSON.stringify(data)})});
  const text=await response.text();const body=text&&response.headers.get('content-type')?.includes('json')?JSON.parse(text):null;
  assert.equal(response.status,expected,`${method} ${path}: ${text}`);if(expected>=400)z.object({error:z.string()}).parse(body);
  report.checks.push({method,path:path.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/gi,':uuid'),expected,actual:response.status});
  return {...body,cookie:response.headers.get('set-cookie')?.split(';')[0]};
}
async function session(name){const email=`${randomUUID()}@example.test`,password=randomUUID();await request('/register',{method:'POST',data:{name,email,password},expected:201});const value=await request('/login',{method:'POST',data:{email,password}});z.object({user:z.object({key:z.uuid(),name:z.string(),email:z.email()}),csrf:z.string().length(64)}).parse(value);return {...value,email};}
const wait=ms=>new Promise(r=>setTimeout(r,ms));
async function until(predicate){const start=performance.now();while(!predicate()){if(performance.now()-start>10000)throw Error('Contract frame timeout');await wait(10);}}
async function socket(session,tenant,document){const ws=new WebSocket('ws://localhost:27481/v1/collaboration',{origin,headers:{Cookie:session.cookie}});sockets.push(ws);const messages=[];ws.on('error',()=>{});ws.on('message',(raw,binary)=>{if(!binary)messages.push(JSON.parse(raw.toString()));});ws.on('open',()=>ws.send(JSON.stringify({version:1,type:'subscribe',tenant,document})));await until(()=>messages.some(m=>['subscribed','error'].includes(m.type)));return{ws,messages};}
async function rejectedUpgrade(options, expected) { const ws=new WebSocket('ws://localhost:27481/v1/collaboration',options);sockets.push(ws);let status;ws.on('unexpected-response',(_,res)=>{status=res.statusCode;res.resume();ws.terminate();});ws.on('error',()=>{});await until(()=>status!==undefined);assert.equal(status,expected);report.checks.push({websocket:'upgrade rejected',status}); }
try{
  await request('/workspaces',{expected:401});
  await request('/register',{method:'POST',data:{email:'invalid',password:'short',name:'Invalid'},expected:400});
  await request('/register',{method:'POST',data:{email:'wrong@example.test',password:randomUUID(),name:'Wrong origin'},requestOrigin:'http://evil.example.test',expected:403});
  const owner=await session('Contract owner'),reader=await session('Contract reader');
  await request('/workspaces',{method:'POST',data:{name:'Invalid',project:'Invalid'},session:owner,csrf:false,expected:403});
  await request('/workspaces',{method:'POST',data:{name:'Invalid',project:'Invalid',extra:true},session:owner,expected:400});
  await request('/workspaces',{method:'POST',data:{name:'x'.repeat(40000),project:'Invalid'},session:owner,expected:413});
  const w=await request('/workspaces',{method:'POST',data:{name:'Contract workspace',project:'Contract project'},session:owner,expected:201});
  z.object({tenant:z.uuid(),project:z.uuid()}).parse(w);
  const library=await request('/workspaces',{session:owner});z.object({organizations:z.array(z.object({key:z.uuid(),name:z.string()})),memberships:z.array(z.object({tenant:z.uuid(),project:z.uuid(),role:z.string()}))}).parse(library);
  const project=await request(`/workspaces/${w.tenant}/projects`,{method:'POST',data:{name:'Second project'},session:owner,expected:201});z.uuid().parse(project.key);
  const d=await request(`/workspaces/${w.tenant}/projects/${w.project}/documents`,{method:'POST',data:{title:'Validation contract'},session:owner,expected:201});
  const root=`/workspaces/${w.tenant}/documents/${d.key}`;z.uuid().parse(d.key);
  await request(`/workspaces/${randomUUID()}/documents/${d.key}`,{session:owner,expected:404});
  await request(`/workspaces/not-a-uuid/documents/${d.key}`,{session:owner,expected:400});
  await request(`/workspaces/${w.tenant}/projects/${w.project}/documents?after[$gt]=x`,{session:owner,expected:400});
  const listing=await request(`/workspaces/${w.tenant}/projects/${w.project}/documents?search=Validation`,{session:owner});z.object({items:z.array(z.object({key:z.uuid(),title:z.string(),sequence:z.number().int()})),next:z.nullable(z.uuid())}).parse(listing);
  await request(root,{session:reader,expected:403});
  await request(`${root}/members`,{method:'POST',data:{email:reader.email,role:'reader'},session:owner,expected:201});
  const access=await request(`${root}/access`,{session:reader});assert.equal(access.role,'reader');assert.deepEqual(access.capabilities,['read']);
  await request(`${root}/reviews`,{method:'POST',data:{},session:reader,expected:403});
  await request(`${root}/comments`,{method:'POST',data:{block:randomUUID(),body:'Missing anchor'},session:owner,expected:422});
  const unauthorized=new WebSocket('ws://localhost:27481/v1/collaboration',{origin:'http://evil.example.test',headers:{Cookie:owner.cookie}});sockets.push(unauthorized);let rejected=false;unauthorized.on('error',()=>rejected=true);await until(()=>rejected);report.checks.push({websocket:'invalid Origin rejected'});
  await rejectedUpgrade({origin},401);
  const author=await socket(owner,w.tenant,d.key);assert(author.messages.some(m=>m.type==='subscribed'));
  const id=randomUUID();const bad=Buffer.concat([Buffer.of(2),Buffer.from(id),Buffer.of(255)]);author.ws.send(bad);await until(()=>author.messages.some(m=>m.type==='error'&&m.status===422));report.checks.push({websocket:'malformed binary rejected',status:422});
  const local=new Y.Doc();const blockId=randomUUID();const fields=new Y.Map();fields.set('kind','functional');fields.set('rank',0);fields.set('priority','high');fields.set('title',new Y.Text('Contract'));fields.set('content',new Y.Text('Validation boundary'));local.getMap('blocks').set(blockId,fields);const update=Y.encodeStateAsUpdate(local);const valid=Buffer.concat([Buffer.of(2),Buffer.from(id),Buffer.from(update)]);author.ws.send(valid);await until(()=>author.messages.some(m=>m.type==='ack'&&m.id===id));z.object({version:z.literal(1),type:z.literal('ack'),id:z.uuid(),sequence:z.number().int(),duplicate:z.boolean()}).parse(author.messages.find(m=>m.type==='ack'&&m.id===id));report.checks.push({websocket:'valid binary acknowledged'});
  const peer=await socket(reader,w.tenant,d.key);peer.ws.send(Buffer.concat([Buffer.of(2),Buffer.from(randomUUID()),Buffer.from(update)]));await until(()=>peer.messages.some(m=>m.type==='error'&&m.status===403));report.checks.push({websocket:'reader mutation rejected',status:403});
  const review=await request(`${root}/reviews`,{method:'POST',data:{},session:owner,expected:201});
  const snap=await request(`${root}/snapshots/${review.snapshot}`,{session:owner});assert.equal(snap.hash,review.hash);
  await request(`${root}/snapshots/${randomUUID()}`,{session:owner,expected:404});
  const comment=await request(`${root}/comments`,{method:'POST',data:{block:blockId,body:'Verify the contract'},session:owner,expected:201});z.uuid().parse(comment.key);assert.equal(comment.block,blockId);
  const changed=await request(`${root}/comments/${comment.key}`,{method:'PATCH',data:{resolved:true},session:owner});assert.equal(changed.resolved,true);
  await request(`${root}/comments/${randomUUID()}`,{method:'PATCH',data:{resolved:false},session:owner,expected:404});
  await request(`${root}/reviews/${review.key}/publish`,{method:'POST',data:{snapshot:review.snapshot,hash:review.hash},session:owner,expected:422});
  await request(`${root}/reviews/${review.key}/decision`,{method:'POST',data:{snapshot:review.snapshot,hash:'0'.repeat(64),decision:'approve',reason:''},session:owner,expected:409});
  await request(`${root}/reviews/${review.key}/publish`,{method:'POST',data:{snapshot:review.snapshot,hash:review.hash},session:reader,expected:403});
  await request(`${root}/members/${reader.user.key}`,{method:'PATCH',data:{role:'revoked'},session:owner});
  await request(root,{session:reader,expected:403});
  const draft=await request(root,{session:owner});z.object({sequence:z.literal(1),content:z.object({version:z.literal(1),blocks:z.array(z.object({id:z.uuid(),title:z.string(),content:z.string()})).length(1)})}).parse(draft);
  const compacted=await request(`${root}/compact`,{method:'POST',data:{},session:owner});assert.equal(compacted.watermark,1);
  const extra=[];for(let i=0;i<7;i++)extra.push(await socket(owner,w.tenant,d.key));
  await rejectedUpgrade({origin,headers:{Cookie:owner.cookie}},429);
  for(const peer of extra)peer.ws.close();
  let closed;author.ws.on('close',code=>closed=code);
  for(let i=0;i<40;i++)author.ws.send(Buffer.of(99));
  await until(()=>closed!==undefined);assert.equal(closed,1013);report.checks.push({websocket:'bounded connection work queue closed flooding peer',code:closed});
  await request('/logout',{method:'POST',data:{},session:reader,expected:204});
  await request('/session',{session:reader,expected:401});
  local.destroy();report.success=true;
}catch(error){report.error=error.message;process.exitCode=1;}
finally{for(const ws of sockets)ws.terminate();report.finished=new Date().toISOString();await writeFile('evidence/contracts.json',JSON.stringify(report,null,2));console.log(JSON.stringify({success:report.success,checks:report.checks.length,error:report.error}));}

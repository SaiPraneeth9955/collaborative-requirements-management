import { chromium } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { copyFile, mkdir, writeFile } from 'node:fs/promises';

const origin = 'http://localhost:3000', base = 'http://localhost:27481/v1';
const browser = await chromium.launch();
const scenes = [];
const actors = [{name:'Morgan Ellis',email:`${randomUUID()}@example.test`},{name:'Samira Chen',email:`${randomUUID()}@example.test`}];
const password = randomUUID();
const contexts = [];
let zero = 0;
const hold = seconds => new Promise(resolve=>setTimeout(resolve,seconds*1000));
const mark = (title, caption, actor='both')=>scenes.push({startMs:Math.round(performance.now()-zero),title,caption,actor});
async function request(ctx,path,data,csrf) {
  const res=await ctx.request.post(`${base}${path}`,{data,headers:{Origin:origin,...(csrf?{'X-CSRF-Token':csrf}:{})}});
  if(!res.ok())throw Error(`${path}: ${res.status()} ${await res.text()}`);
  return res.headers()['content-type']?.includes('json')?res.json():{};
}
const result={started:new Date().toISOString(),scenes};
try{
  await mkdir('.internal/demo-footage',{recursive:true});await mkdir('public/demo-source',{recursive:true});
  for(const [index,actor] of actors.entries()){
    const context=await browser.newContext({viewport:{width:1120,height:700},recordVideo:{dir:`.internal/demo-footage/${index}`,size:{width:1120,height:700}}});
    contexts.push(context);
    await request(context,'/register',{...actor,password});
    actor.csrf=(await request(context,'/login',{email:actor.email,password})).csrf;
  }
  const workspace=await request(contexts[0],'/workspaces',{name:'Platform engineering',project:'Checkout reliability'},actors[0].csrf);
  const spec=await request(contexts[0],`/workspaces/${workspace.tenant}/projects/${workspace.project}/documents`,{title:'Checkout recovery specification'},actors[0].csrf);
  await request(contexts[0],`/workspaces/${workspace.tenant}/documents/${spec.key}/members`,{email:actors[1].email,role:'owner'},actors[0].csrf);
  zero=performance.now();
  const [a,b]=await Promise.all(contexts.map(ctx=>ctx.newPage()));
  const [videoA,videoB]=[a.video(),b.video()];
  const endpoints=[new Set(),new Set()];a.on('websocket',socket=>endpoints[0].add(socket.url()));b.on('websocket',socket=>endpoints[1].add(socket.url()));
  await Promise.all([a.goto(origin),b.goto(`${origin}/?gateway=b`)]);
  mark('A shared specification','Two independently authenticated engineers open the same requirements document.');
  await hold(3);
  await Promise.all([a.getByRole('button',{name:/Checkout recovery specification/}).click(),b.getByRole('button',{name:/Checkout recovery specification/}).click()]);
  await Promise.all([a.getByText(/Durably synchronized/).waitFor(),b.getByText(/Durably synchronized/).waitFor()]);
  if(![...endpoints[0]].some(url=>url.includes(':27481/'))||![...endpoints[1]].some(url=>url.includes(':27482/')))throw Error('Demonstration requires independently bound browser gateways');
  result.gatewayEndpoints=endpoints.map(set=>[...set]);
  await hold(3);
  mark('Concurrent structured editing','Morgan authors a functional requirement while Samira adds a separate acceptance criterion.','both');
  await Promise.all([a.getByRole('button',{name:'+ Requirement',exact:true}).click(),b.getByRole('button',{name:'+ Requirement',exact:true}).click()]);
  // Distinct stable IDs identify blocks created in each context even when ranks coincide.
  const ownerId = await a.locator('article.requirement.selected').getAttribute('id');
  await a.locator('article.requirement.selected').getByLabel('Requirement title').fill('Payment authorization must survive a reload');
  await a.locator('article.requirement.selected').getByLabel('Requirement content').fill('Recover the original payment reference and prevent duplicate charges.');
  await b.locator('article.requirement.selected').getByLabel('Requirement title').fill('Capture retry returns the original result');
  await b.locator('article.requirement.selected').getByLabel('Requirement type').selectOption('acceptance');
  await b.locator('article.requirement.selected').getByLabel('Requirement content').fill('A retransmitted capture request returns the prior result.');
  await a.waitForFunction(()=>[...document.querySelectorAll('[aria-label="Requirement title"]')].some(x=>x.value==='Capture retry returns the original result'));
  await hold(7);
  mark('Offline continuity','Morgan disconnects and edits the requirement locally. The durable status is withdrawn.','a');
  await contexts[0].setOffline(true);await a.getByText(/Offline · local draft retained/).waitFor();
  const ownerContent=a.locator(`[id="${ownerId}"]`).getByLabel('Requirement content');
  await ownerContent.fill('Offline recovery preserves the original payment reference.');await hold(4);
  mark('Offline reload','Reloading the offline shell restores the local Yjs document from IndexedDB.','a');
  await a.reload();await ownerContent.waitFor();
  await ownerContent.fill('Offline recovery preserves the reference and remains idempotent.');await hold(5);
  mark('Reconnect and converge','The gateway revalidates access and acknowledges the pending update after MongoDB commit.','both');
  await contexts[0].setOffline(false);await a.getByText(/Durably saved/).waitFor();
  await b.waitForFunction(()=>[...document.querySelectorAll('[aria-label="Requirement content"]')].some(x=>x.value.includes('remains idempotent')));await hold(7);
  mark('Anchored feedback','A comment references the requirement identity and relative position, while the draft remains editable.','a');
  await a.getByRole('button',{name:/Feedback/}).first().click();await a.getByLabel('Anchored feedback').fill('Confirm the retry window with the payment provider.');await a.getByRole('button',{name:'Post comment'}).click();await a.getByText('Confirm the retry window with the payment provider.').waitFor();await hold(6);
  mark('Freeze an immutable review','A review snapshot captures the current update sequence and canonical content hash.','a');
  await a.getByRole('button',{name:'Freeze review revision'}).click();await a.getByRole('heading',{name:'Revision 1'}).waitFor();await hold(6);
  mark('Independent approval','Samira selects the frozen revision and approves the exact snapshot identity and hash.','b');
  await b.getByRole('button',{name:/Review revisions/}).click();await b.getByRole('button',{name:/Revision 1/}).click();await hold(2);await b.getByRole('button',{name:'Approve',exact:true}).click();await b.getByText(/approved · Update/).waitFor();await hold(6);
  mark('Publish a release baseline','Publication references the recorded approval and the same immutable snapshot.','b');
  await b.getByRole('button',{name:'Publish baseline'}).click();await b.getByText(/published · Update/).waitFor();await hold(7);
  mark('Continue editing separately','The working draft changes again, while the published review remains the original revision.','both');
  await a.getByRole('button',{name:'Working draft'}).click();await ownerContent.fill('Next draft: specify the maximum retry window.');await a.getByText(/Durably saved/).waitFor();await hold(8);
  mark('Compare before and after','The review comparison shows the field-level draft change without modifying frozen requirements.','a');
  await a.getByRole('button',{name:/Review revisions/}).click();await a.getByRole('button',{name:/Revision 1/}).click();await a.locator('details.change-detail').first().locator('summary').click();await hold(6);
  result.durationMs=Math.round(performance.now()-zero);result.success=true;
  await Promise.all(contexts.map(context=>context.close()));
  await copyFile(await videoA.path(),'public/demo-source/morgan.webm');await copyFile(await videoB.path(),'public/demo-source/samira.webm');
}catch(error){result.error=error.message;process.exitCode=1;}
finally{for(const context of contexts)await context.close().catch(()=>{});await browser.close();result.finished=new Date().toISOString();await writeFile('public/demo-source/scenes.json',JSON.stringify(result,null,2));console.log(JSON.stringify(result,null,2));}

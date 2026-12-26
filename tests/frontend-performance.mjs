import { chromium } from '@playwright/test';
import puppeteer from 'puppeteer-core';
import lighthouse, { desktopConfig } from 'lighthouse';
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';

const origin='http://localhost:3000', base='http://localhost:27481/v1', port=27681;
const results={started:new Date().toISOString(),mode:'production Next.js, authenticated editor and frozen review, Lighthouse desktop laboratory navigation',audits:[],interactionSamples:[]};
let context, connection;
async function api(path,data,csrf){const response=await context.request.post(`${base}${path}`,{data,headers:{Origin:origin,...(csrf?{'X-CSRF-Token':csrf}:{})}});if(!response.ok())throw Error(`${path}: ${response.status()}`);return response.json();}
const scores=lhr=>Object.fromEntries(Object.entries(lhr.categories).map(([name,category])=>[name,category.score]));
const metrics=lhr=>Object.fromEntries(['first-contentful-paint','largest-contentful-paint','cumulative-layout-shift','total-blocking-time','speed-index','interactive'].filter(id=>lhr.audits[id]).map(id=>[id,{value:lhr.audits[id].numericValue,display:lhr.audits[id].displayValue}]));
try{
  await mkdir('.internal/lighthouse-profile',{recursive:true});
  context=await chromium.launchPersistentContext('.internal/lighthouse-profile',{headless:true,viewport:{width:1440,height:900},args:[`--remote-debugging-port=${port}`]});
  const page=context.pages()[0]??await context.newPage();
  const email=`${randomUUID()}@example.test`, password=randomUUID();
  await api('/register',{name:'Performance fixture',email,password});const auth=await api('/login',{email,password});
  const workspace=await api('/workspaces',{name:'Performance fixture',project:'Authenticated editor'},auth.csrf);
  const doc=await api(`/workspaces/${workspace.tenant}/projects/${workspace.project}/documents`,{title:'Authenticated performance specification'},auth.csrf);
  await page.goto(origin);await page.getByRole('button',{name:/Authenticated performance specification/}).click();await page.getByText(/Durably synchronized/).waitFor();
  for(let i=0;i<8;i++){
    await page.getByRole('button',{name:'+ Requirement',exact:true}).click();
    const block=page.locator('article.requirement.selected');await block.getByLabel('Requirement title').fill(`Requirement ${i+1}: checkout consistency`);await block.getByLabel('Requirement content').fill('Persist an authorized requirement across browser interruption. The review snapshot must retain its canonical hash.');
  }
  await page.getByText(/Durably saved/).waitFor();
  await page.getByRole('button',{name:'Freeze review revision'}).click();await page.getByRole('heading',{name:'Revision 1'}).waitFor();
  const reviewUrl=page.url(); await page.getByRole('button',{name:'Working draft'}).click();
  connection=await puppeteer.connect({browserURL:`http://127.0.0.1:${port}`});
  const puppeteerPage=(await connection.pages()).find(candidate=>candidate.url().startsWith(origin));
  if(!puppeteerPage)throw Error('Authenticated CDP page unavailable');
  for(const [view,url] of [['editor',origin],['review',reviewUrl]]){
    const audit=await lighthouse(url,{port,output:'json',logLevel:'error',disableStorageReset:true,maxWaitForLoad:45000,onlyCategories:['performance','accessibility','best-practices']},desktopConfig,puppeteerPage);
    if(!audit)throw Error(`No Lighthouse result for ${view}`);
    await writeFile(`evidence/lighthouse-${view}.json`,JSON.stringify(audit.lhr,null,2));
    const authenticated = view==='editor' ? await page.getByRole('heading',{name:'Authenticated performance specification'}).isVisible() : await page.getByRole('heading',{name:'Revision 1'}).isVisible();
    if(!authenticated)throw Error(`Lighthouse did not reach authenticated ${view}`);
    results.audits.push({view,url,scores:scores(audit.lhr),metrics:metrics(audit.lhr),authenticated});
  }
  await page.getByRole('button',{name:'Working draft'}).click();
  const cdp=await context.newCDPSession(page);
  const traceComplete=new Promise(resolve=>cdp.once('Tracing.tracingComplete',resolve));
  await cdp.send('Tracing.start',{categories:'devtools.timeline,blink.user_timing,loading,latencyInfo',transferMode:'ReturnAsStream'});
  const field=page.getByLabel('Requirement content').first();
  for(let i=0;i<20;i++){
    const start=performance.now();const expected=`Measured local change ${i}. Update remains tied to the stable requirement identity.`;
    await field.fill(expected);const actual=await field.inputValue();if(actual!==expected)throw Error('Unexpected rendered input');results.interactionSamples.push({operation:i,automationToDomMs:performance.now()-start});
  }
  await page.getByText(/Durably saved/).waitFor();await cdp.send('Tracing.end');
  const {stream}=await traceComplete;let data='';for(;;){const read=await cdp.send('IO.read',{handle:stream});data+=read.data;if(read.eof)break;}
  await cdp.send('IO.close',{handle:stream});await writeFile('evidence/authenticated-editor-trace.json',data);
  results.checks={editorTrace:true,interactionValuesVerified:true,reviewNavigationAuthenticated:true};
}catch(error){results.error=error.message;process.exitCode=1;}
finally{connection?.disconnect();await context?.close();results.finished=new Date().toISOString();await writeFile('evidence/frontend-performance.json',JSON.stringify(results,null,2));console.log(JSON.stringify(results,null,2));}

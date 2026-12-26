import { chromium } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';

const origin='http://localhost:3000',base='http://localhost:27481/v1';
const browser=await chromium.launch();
const context=await browser.newContext({viewport:{width:1440,height:900}});
const report={started:new Date().toISOString(),mode:'Next.js production profiling build (--profile), separate from ordinary Lighthouse build',samples:[]};
async function api(path,data,csrf){const response=await context.request.post(`${base}${path}`,{data,headers:{Origin:origin,...(csrf?{'X-CSRF-Token':csrf}:{})}});if(!response.ok())throw Error(`${path}: ${response.status()}`);return response.json();}
try{
  await context.addInitScript(()=>sessionStorage.setItem('crm:profile','1'));
  const email=`${randomUUID()}@example.test`,password=randomUUID();await api('/register',{name:'Profiler fixture',email,password});const auth=await api('/login',{email,password});
  const workspace=await api('/workspaces',{name:'Profiler fixture',project:'Editor rerenders'},auth.csrf);
  await api(`/workspaces/${workspace.tenant}/projects/${workspace.project}/documents`,{title:'Profile 20 requirement blocks'},auth.csrf);
  const page=await context.newPage();await page.goto(origin);await page.getByRole('button',{name:/Profile 20 requirement blocks/}).click();await page.getByText(/Durably synchronized/).waitFor();
  for(let i=0;i<20;i++){
    await page.getByRole('button',{name:'+ Requirement',exact:true}).click();const block=page.locator('article.requirement.selected');await block.getByLabel('Requirement title').fill(`Technical requirement ${i+1}`);await block.getByLabel('Requirement content').fill('Verify a stable product behavior and acceptance criterion.');
    await page.getByText(/Durably saved/).waitFor();
  }
  await page.evaluate(()=>{window.crmRenderSamples=[];});
  const field=page.getByLabel('Requirement content').first();
  for(let i=0;i<20;i++){await field.fill(`Profile edit ${i+1}: preserve independent updates.`);await page.getByText(/Durably saved/).waitFor();}
  report.samples=await page.evaluate(()=>window.crmRenderSamples??[]);if(!report.samples.length)throw Error('No React Profiler samples collected; use production profiling build.');
  const values=report.samples.map(item=>item.actualDuration).sort((a,b)=>a-b);report.commitCount=values.length;report.p50Ms=values[Math.ceil(values.length*.5)-1];report.p95Ms=values[Math.ceil(values.length*.95)-1];report.blockCount=20;report.localEdits=20;report.success=true;
}catch(error){report.error=error.message;process.exitCode=1;}
finally{await browser.close();report.finished=new Date().toISOString();await writeFile('evidence/react-profiler.json',JSON.stringify(report,null,2));console.log(JSON.stringify({success:report.success,commitCount:report.commitCount,p50Ms:report.p50Ms,p95Ms:report.p95Ms,error:report.error}));}

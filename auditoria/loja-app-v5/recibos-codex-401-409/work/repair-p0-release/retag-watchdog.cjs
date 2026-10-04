'use strict';
const {execFile} = require('node:child_process');
const {promisify} = require('node:util');
const {readFileSync,writeFileSync} = require('node:fs');
const path = require('node:path');
const run = promisify(execFile);
const repo = 'C:/Users/Luiz/Documents/GitHub/MaWall';
const worker = path.join(repo,'restaurant-os/services/external-watchdog');
const cli = 'C:/Users/Luiz/AppData/Roaming/npm/node_modules/@railway/cli/bin/railway.exe';
const target = '0afce5fb0b301ddf0a731dc534109e071f308241';
const report = {target,startedAt:new Date().toISOString(),status:'PREFLIGHT',mutations:0,secretsEmitted:false};
async function native(file,args,cwd=repo){
  try { return (await run(file,args,{cwd,windowsHide:true,encoding:'utf8',timeout:120000,maxBuffer:2e6,env:{...process.env,WRANGLER_SEND_METRICS:'false',WRANGLER_WRITE_LOGS:'false'}})).stdout; }
  catch (error) {
    if(file===process.execPath) report.wranglerFailure={exit:error.code,stderr:String(error.stderr||'').replace(/\u001b\[[0-9;]*m/g,'').slice(0,2000)};
    throw Error('COMMAND_FAILED_INSPECT_BEFORE_RETRY');
  }
}
function ensure(value,code){if(!value)throw Error(code);}
async function get(url,token){const response=await fetch(url,{headers:{'cache-control':'no-cache',...(token?{authorization:'Bearer '+token}:{})},redirect:'error',signal:AbortSignal.timeout(12000)});ensure(response.status===200,'HTTP_NOT_OK');return response.json();}
(async()=>{
  ensure((await native('git',['rev-parse','origin/main'])).trim()===target,'MAIN_CHANGED');
  ensure((await native('git',['diff','--name-only','origin/main','--','restaurant-os/services/external-watchdog'])).trim()==='','WATCHDOG_SOURCE_CHANGED');
  const deployments=JSON.parse(readFileSync(path.join(__dirname,'wave5-deployments-readonly.json'),'utf8'));
  ensure(deployments.targetCommit===target&&Date.now()-Date.parse(deployments.finishedAt)<10*60e3,'DEPLOYMENTS_STALE');
  ensure(deployments.services.length===7&&deployments.services.every(x=>x.target?.commit===target&&x.target.status==='SUCCESS'),'FLEET_NOT_CONVERGED');
  const api='https://intelligent-charm-production-277c.up.railway.app/api/health';
  ensure((await get(api+'/ready')).status==='ok','API_NOT_READY');
  let vars=JSON.parse(await native(cli,['variable','list','-p','e479532f-934b-48c4-a03b-e4fb52b685e2','-e','462e1f50-6a07-4673-8e63-d3251d91eb78','-s','28b1fb2a-f2a0-4a43-bb5a-5d628908decb','--json'],path.join(repo,'restaurant-os')));
  let token=vars.METRICS_TOKEN;
  report.customerLoginEnabled=vars.PUBLIC_CUSTOMER_LOGIN==='true';
  report.customerOtpChannel= ['noop','sms','fake','whatsapp'].includes(vars.CUSTOMER_OTP_CHANNEL)?vars.CUSTOMER_OTP_CHANNEL:'unset';
  vars=null;
  ensure(typeof token==='string'&&token.length>0,'METRICS_TOKEN_MISSING');
  let version=await get(api+'/version',token);token=null;
  ensure(version.commit===target&&version.service==='restaurant-os-api','API_VERSION_MISMATCH');
  report.api={commit:version.commit,service:version.service};version=null;
  report.frontends=[];
  for(const [service,base] of [['restaurant-os-menu','https://storefront-production-aa20.up.railway.app'],['restaurant-os-web','https://restaurant-os.up.railway.app']]){
    const value=await get(base+'/version.json');
    ensure(value.commit===target&&value.service===service,'FRONTEND_VERSION_MISMATCH');
    report.frontends.push({service,commit:value.commit});
  }
  // Both frontends were explicitly rebuilt after path-based SKIPPED results.
  // This roster records the observed manual deployments, not inferred watch patterns.
  const roster=`release=${target},restaurant-os-api=${target},restaurant-os-web=${target},restaurant-os-menu=${target}`;
  report.roster=roster;report.rosterBasis='All seven exact target deployments SUCCESS and three runtime versions verified';
  report.retagStartedAt=new Date().toISOString();report.mutations=1;
  const result=await native(process.execPath,[path.join(worker,'node_modules/wrangler/bin/wrangler.js'),'deploy','--config',path.join(worker,'wrangler.jsonc'),'--tag',target,'--var','WATCHDOG_RELEASE_ROSTER:'+roster],worker);
  const id=/Current Version ID:\s*([a-f0-9-]{36})/i.exec(result)?.[1];
  ensure(id,'VERSION_ACK_MISSING_INSPECT_BEFORE_RETRY');
  report.versionId=id;report.status='RETAG_DEPLOYED_PROBES_PENDING';
})().catch(error=>{report.status='STOPPED';report.error=/^[A-Z_]+$/.test(error.message)?error.message:'UNKNOWN';process.exitCode=1;}).finally(()=>{report.finishedAt=new Date().toISOString();writeFileSync(path.join(__dirname,'retag-watchdog.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report));});

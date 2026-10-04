'use strict';
// Prepared orchestration only. Default is a dry plan with zero network calls.
const {execFile} = require('node:child_process');
const {promisify} = require('node:util');
const fs = require('node:fs');
const path = require('node:path');
const run = promisify(execFile);
const {PROJECT,ENVIRONMENT,API_ID} = require('./wave5-frontend-rollout.cjs');
const CLI='C:/Users/Luiz/AppData/Roaming/npm/node_modules/@railway/cli/bin/railway.exe';
const CWD='C:/Users/Luiz/Documents/GitHub/MaWall/restaurant-os';
const HELPER=path.join(__dirname,'wave5-frontend-rollout.cjs');
const SHA=/^[a-f0-9]{40}$/;
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const selectors={projectId:PROJECT,environmentId:ENVIRONMENT,serviceId:API_ID};
const stamp=()=>new Date().toISOString();
const safeDate=value=>typeof value==='string'&&Number.isFinite(Date.parse(value))?value:null;
class SafeFailure extends Error{constructor(code){super(code);this.code=code;}}
function guard(ok,label){if(!ok)throw new SafeFailure(label);}
async function capture(executable,args,options={}){
  try{return (await run(executable,args,{cwd:CWD,windowsHide:true,encoding:'utf8',maxBuffer:2000000,timeout:20000,...options})).stdout;}
  catch(error){
    // Never surface execFile error objects: stderr/stdout can contain secrets.
    if(typeof error.stdout==='string'&&error.stdout.trim())return error.stdout;
    throw new SafeFailure(error.killed?'PROCESS_TIMEOUT_UNKNOWN':'PROCESS_UNAVAILABLE');
  }
}
const depsDefault={
  originMain:async()=> (await capture('git',['rev-parse','--verify','origin/main'],{timeout:5000})).trim(),
  readStatus:async()=>JSON.parse(await capture(process.execPath,[HELPER,'read-status'],{timeout:120000})),
  variables:async()=>JSON.parse(await capture(CLI,['variable','list','-p',PROJECT,'-e',ENVIRONMENT,'-s',API_ID,'--json'])),
  deploy:async(commit,token)=>{
    const childEnvironment={...process.env,METRICS_TOKEN:token};
    try{return await capture(process.execPath,[HELPER,'deploy-frontends',commit],{env:childEnvironment,timeout:240000});}
    finally{delete childEnvironment.METRICS_TOKEN;}
  },
  save:report=>fs.writeFileSync(path.join(__dirname,'wave5-frontend-metrics-wrapper-'+report.startedAt.replace(/[:.]/g,'-')+'.json'),JSON.stringify(report,null,2)),
};
function summarize(child){
  const allowedStatus=new Set(['DEPLOYMENTS_REQUESTED_NOT_YET_SUCCESS','STOPPED']);
  guard(allowedStatus.has(child.status),'CHILD_REPORT_INVALID');
  return {status:child.status,errorClass:typeof child.errorClass==='string'&&/^[A-Z0-9_]+$/.test(child.errorClass)?child.errorClass:null,
    targetCommit:SHA.test(child.targetCommit)?child.targetCommit:null,
    mutations:Number.isSafeInteger(child.mutations)&&child.mutations>=0?child.mutations:null,
    apiProof:child.apiProof?{readyStatus:child.apiProof.readyStatus===200?200:null,versionStatus:child.apiProof.versionStatus===200?200:null,commit:SHA.test(child.apiProof.commit)?child.apiProof.commit:null,checkedAt:safeDate(child.apiProof.checkedAt)}:null,
    actions:(Array.isArray(child.actions)?child.actions:[]).map(row=>({kind:row.kind==='DEPLOY_EXACT_COMMIT'?row.kind:'UNKNOWN',service:['storefront','MaWall'].includes(row.service)?row.service:null,serviceId:UUID.test(row.serviceId)?row.serviceId:null,
      commit:SHA.test(row.commit)?row.commit:null,deploymentId:UUID.test(row.deploymentId)?row.deploymentId:null,attemptedAt:safeDate(row.attemptedAt),acknowledgedAt:safeDate(row.acknowledgedAt)}))};
}
async function execute(mode='dry-plan',commit=null,deps=depsDefault){
  const report={mode,startedAt:stamp(),selectors,mutations:0,secretsEmitted:false,status:'IN_PROGRESS'};
  let token=null;
  try{
    guard(mode==='dry-plan'||mode==='deploy-frontends','UNKNOWN_OPERATION');
    guard(commit===null&&mode==='dry-plan'||SHA.test(commit),'INVALID_SHA');
    if(mode==='dry-plan'){
      report.status='DRY_PLAN_NO_NETWORK';report.targetCommit=commit;
      report.plan=['Verify exact origin/main SHA and paused frontends','Verify API deployment SUCCESS at target','Capture only METRICS_TOKEN from API variables in RAM','Delegate explicit deployment to guarded rollout child','Inspect IDs/status without assuming success; restore separately'];
      return report;
    }
    guard(await deps.originMain()===commit,'TARGET_NOT_EXACT_ORIGIN_MAIN');
    const proof=await deps.readStatus();
    guard(proof.status==='READ_ONLY'&&proof.before?.projectId===PROJECT&&proof.before?.environmentId===ENVIRONMENT,'READONLY_IDENTITY_NOT_CONFIRMED');
    guard(proof.before.services?.length===2&&proof.before.services.every(row=>row.enabled===false),'FRONTENDS_NOT_PAUSED');
    guard(proof.before.api?.id===API_ID&&proof.before.api.status==='SUCCESS'&&proof.before.api.commit===commit,'API_DEPLOYMENT_NOT_TARGET_SUCCESS');
    let values=await deps.variables();
    token=typeof values?.METRICS_TOKEN==='string'?values.METRICS_TOKEN:null;
    values=null;
    guard(token!==null&&token.trim().length>0,'API_METRICS_TOKEN_ABSENT');
    report.metricsTokenCapturedInRam=true;
    // Never print/persist the variable map. The guarded child repeats runtime
    // health/version and baseline/identity validation before its first write.
    report.deploymentChildStartedAt=stamp();
    const raw=await deps.deploy(commit,token);
    guard(typeof raw==='string'&&!raw.includes(token),'SECRET_OUTPUT_BLOCKED_UNKNOWN_OUTCOME');
    const child=summarize(JSON.parse(raw));
    report.child=child;report.mutations=child.mutations;report.status=child.status;
    return report;
  }catch(error){
    report.status='STOPPED';report.errorClass=error instanceof SafeFailure?error.code:'CHILD_OUTPUT_UNAVAILABLE_UNKNOWN_OUTCOME';
    if(report.deploymentChildStartedAt){report.mutations=null;report.outcome='UNKNOWN_INSPECT_DEPLOYMENTS_BEFORE_RETRY';}
    return report;
  }finally{
    token=null;report.finishedAt=stamp();deps.save(report);
  }
}
module.exports={execute};
if(require.main===module){execute(process.argv[2]??'dry-plan',process.argv[3]??null).then(report=>{console.log(JSON.stringify(report));if(report.status==='STOPPED')process.exitCode=1;}).catch(()=>{console.log(JSON.stringify({status:'STOPPED',errorClass:'LOCAL_REPORT_UNAVAILABLE',secretsEmitted:false}));process.exitCode=1;});}

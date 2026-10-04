'use strict';
const {execFile} = require('node:child_process');
const {promisify} = require('node:util');
const fs = require('node:fs');
const path = require('node:path');
const run = promisify(execFile);
const CLI = 'C:/Users/Luiz/AppData/Roaming/npm/node_modules/@railway/cli/bin/railway.exe';
const CWD = 'C:/Users/Luiz/Documents/GitHub/MaWall/restaurant-os';
const PROJECT = 'e479532f-934b-48c4-a03b-e4fb52b685e2';
const ENVIRONMENT = '462e1f50-6a07-4673-8e63-d3251d91eb78';
const REPOSITORY = 'LuizDanielOliveira/MaWall';
const API_ID = '28b1fb2a-f2a0-4a43-bb5a-5d628908decb';
const API_URL = 'https://intelligent-charm-production-277c.up.railway.app/api/health';
const TARGETS = [
  {name:'storefront',id:'4e203a13-c1c7-4b64-b9b1-a6a7c51ae156'},
  {name:'MaWall',id:'8d45bc0e-6c3e-4b72-94f0-333180698999'},
];
const BASELINE = path.join(__dirname,'round5-frontend-autodeploy-baseline.json');
const SHA = /^[a-f0-9]{40}$/;
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const STATUS_QUERY = 'query($environmentId:String!,$projectId:String!,$serviceId:String!){serviceInstanceAutoDeployStatus(environmentId:$environmentId,projectId:$projectId,serviceId:$serviceId){enabled canEnable} deploymentTriggers(environmentId:$environmentId,projectId:$projectId,serviceId:$serviceId,first:10){edges{node{id branch repository provider serviceId environmentId projectId checkSuites}} pageInfo{hasNextPage}}}';
const TOGGLE = 'mutation($input:ServiceInstanceAutoDeployUpdateInput!){serviceInstanceAutoDeployUpdate(input:$input){enabled}}';
const DEPLOY = 'mutation($serviceId:String!,$environmentId:String!,$commitSha:String!){serviceInstanceDeployV2(serviceId:$serviceId,environmentId:$environmentId,commitSha:$commitSha)}';
const stamp = () => new Date().toISOString();
const safeDate = value => typeof value==='string' && Number.isFinite(Date.parse(value)) ? value:null;
function guard(ok, label){if(!ok) throw Error(label);}
function unwrap(raw){const body=JSON.parse(raw);guard(!body.errors,'GRAPHQL_ERROR');return body.data??body;}
async function native(args){try{return (await run(CLI,args,{cwd:CWD,windowsHide:true,timeout:20000,maxBuffer:2000000,encoding:'utf8'})).stdout;}catch(error){throw Error(error.killed?'CLI_TIMEOUT_UNKNOWN':'CLI_FAILED');}}
const dependencies = {
  cli:native,
  originMain:async()=>{try{return (await run('git',['rev-parse','--verify','origin/main'],{cwd:CWD,windowsHide:true,timeout:5000,encoding:'utf8'})).stdout.trim();}catch{throw Error('ORIGIN_MAIN_UNAVAILABLE');}},
  get:async(url,token)=>{try{const response=await fetch(url,{headers:{accept:'application/json','cache-control':'no-cache',...(token?{authorization:'Bearer '+token}:{})},cache:'no-store',redirect:'error',signal:AbortSignal.timeout(12000)});const body=response.headers.get('content-type')?.includes('application/json')?await response.json():null;return {status:response.status,body};}catch{throw Error('API_PROOF_UNAVAILABLE');}},
  metricsToken:()=>process.env.METRICS_TOKEN,
  readBaseline:()=>{try{return JSON.parse(fs.readFileSync(BASELINE,'utf8'));}catch{throw Error('BASELINE_MISSING_OR_INVALID');}},
  baselineExists:()=>fs.existsSync(BASELINE),
  writeBaseline:value=>fs.writeFileSync(BASELINE,JSON.stringify(value,null,2),{flag:'wx'}),
  writeReport:value=>fs.writeFileSync(path.join(__dirname,'round5-frontend-rollout-'+value.operation+'-'+value.startedAt.replace(/[:.]/g,'-')+'.json'),JSON.stringify(value,null,2),{flag:'wx'}),
};
async function inventory(deps){
  const metadata=JSON.parse(await deps.cli(['status','--json']));
  guard(metadata.id===PROJECT,'PROJECT_MISMATCH');
  const environment=metadata.environments?.edges?.find(edge=>edge.node.id===ENVIRONMENT)?.node;
  guard(environment?.name==='production','ENVIRONMENT_MISMATCH');
  const instances=environment.serviceInstances?.edges?.map(edge=>edge.node)??[];
  const services=[];
  for(const target of TARGETS){
    const instance=instances.find(row=>row.serviceId===target.id);
    guard(instance?.serviceName===target.name&&instance.environmentId===ENVIRONMENT&&instance.source?.repo===REPOSITORY,'SERVICE_IDENTITY_MISMATCH');
    const data=unwrap(await deps.cli(['api',STATUS_QUERY,'--variables',JSON.stringify({environmentId:ENVIRONMENT,projectId:PROJECT,serviceId:target.id}),'--compact']));
    const status=data.serviceInstanceAutoDeployStatus,page=data.deploymentTriggers;
    guard(typeof status?.enabled==='boolean'&&typeof status?.canEnable==='boolean'&&page?.pageInfo?.hasNextPage===false,'AUTODEPLOY_STATUS_INVALID');
    const triggers=page.edges.map(edge=>edge.node);
    guard((triggers.length===1||status.enabled===false&&triggers.length===0)&&triggers.every(row=>validTrigger(row,target.id)),'TRIGGER_IDENTITY_MISMATCH');
    const latest=instance.latestDeployment;
    services.push({name:target.name,id:target.id,enabled:status.enabled,canEnable:status.canEnable,triggers,
      repository:instance.source.repo,rootDirectory:latest?.meta?.rootDirectory??null,configFile:latest?.meta?.configFile??null,
      latestDeployment:{id:UUID.test(latest?.id)?latest.id:null,status:latest?.status??null,commit:SHA.test(latest?.meta?.commitHash)?latest.meta.commitHash:null,createdAt:safeDate(latest?.createdAt)}});
  }
  const api=instances.find(row=>row.serviceId===API_ID);
  guard(api?.serviceName==='intelligent-charm'&&api.environmentId===ENVIRONMENT&&api.source?.repo===REPOSITORY,'API_IDENTITY_MISMATCH');
  return {projectId:PROJECT,environmentId:ENVIRONMENT,environment:'production',checkedAt:stamp(),services,
    api:{id:API_ID,deploymentId:api.latestDeployment?.id??null,status:api.latestDeployment?.status??null,commit:api.latestDeployment?.meta?.commitHash??null}};
}
function baselineOf(deps){
  const value=deps.readBaseline();
  guard(value.version===1&&value.round===5&&value.projectId===PROJECT&&value.environmentId===ENVIRONMENT&&value.services?.length===2,'BASELINE_IDENTITY_MISMATCH');
  for(const target of TARGETS){const row=value.services.find(item=>item.id===target.id);guard(row?.name===target.name&&typeof row.enabled==='boolean','BASELINE_SERVICE_MISMATCH');}
  return value;
}
function validTrigger(row,serviceId){return row.serviceId===serviceId&&row.environmentId===ENVIRONMENT&&row.projectId===PROJECT&&row.repository===REPOSITORY&&row.branch==='main'&&UUID.test(row.id);}
function authorizeMissingTriggers(current,baseline){
  for(const row of current.services){
    if(row.triggers.length!==0)continue;
    const original=baseline?.services?.find(item=>item.id===row.id);
    guard(row.enabled===false&&original?.name===row.name&&original.repository===REPOSITORY&&original.triggers?.length===1&&original.triggers.every(item=>validTrigger(item,row.id)),'ZERO_TRIGGER_REQUIRES_ORIGINAL_BASELINE');
  }
}
async function toggle(deps,service,enabled,report){
  report.actions.push({kind:'AUTODEPLOY_UPDATE',service:service.name,serviceId:service.id,enabled,attemptedAt:stamp()});
  const data=unwrap(await deps.cli(['api',TOGGLE,'--variables',JSON.stringify({input:{enabled,environmentId:ENVIRONMENT,projectId:PROJECT,serviceId:service.id}}),'--compact']));
  guard(data.serviceInstanceAutoDeployUpdate?.enabled===enabled,'TOGGLE_RESULT_MISMATCH');
  report.actions.at(-1).acknowledgedAt=stamp();
}
async function execute(operation='read-status',commit=null,deps=dependencies){
  const report={operation,startedAt:stamp(),mutations:0,secretsEmitted:false,actions:[],status:'IN_PROGRESS'};
  try{
    guard(operation!=='deploy-frontends','CENTRAL_STRICT293_PROMOTION_REQUIRED');
    guard(['read-status','pause-frontends','restore-frontends'].includes(operation),'UNKNOWN_OPERATION');
    guard(operation==='deploy-frontends'?SHA.test(commit):commit===null,'INVALID_ARGUMENTS');
    const before=await inventory(deps);report.before=before;
    if(operation==='read-status'){report.status='READ_ONLY';return report;}
    if(operation==='pause-frontends'){
      guard(!deps.baselineExists(),'BASELINE_ALREADY_EXISTS_DO_NOT_OVERWRITE');
      authorizeMissingTriggers(before,null);
      guard(before.services.every(row=>!row.enabled||row.canEnable),'RESTORE_WOULD_BE_UNAVAILABLE');
      deps.writeBaseline({version:1,round:5,capturedAt:stamp(),projectId:PROJECT,environmentId:ENVIRONMENT,services:before.services});
      for(const row of before.services){if(row.enabled){report.mutations++;await toggle(deps,row,false,report);}}
      report.after=await inventory(deps);authorizeMissingTriggers(report.after,baselineOf(deps));guard(report.after.services.every(row=>row.enabled===false),'PAUSE_READBACK_FAILED');
      report.status='PAUSED_CONFIRMED';return report;
    }
    const baseline=baselineOf(deps);report.baselineCapturedAt=baseline.capturedAt;
    authorizeMissingTriggers(before,baseline);
    if(operation==='restore-frontends'){
      for(const row of before.services){const original=baseline.services.find(item=>item.id===row.id);guard(!original.enabled||row.canEnable,'RESTORE_CANNOT_ENABLE');if(row.enabled!==original.enabled){report.mutations++;await toggle(deps,row,original.enabled,report);}}
      report.after=await inventory(deps);authorizeMissingTriggers(report.after,baseline);guard(report.after.services.every(row=>row.enabled===baseline.services.find(item=>item.id===row.id).enabled),'RESTORE_READBACK_FAILED');
      report.status='ORIGINAL_AUTODEPLOY_RESTORED';return report;
    }
    guard(before.services.every(row=>row.enabled===false),'FRONTENDS_NOT_PAUSED');
    guard(await deps.originMain()===commit,'TARGET_NOT_EXACT_ORIGIN_MAIN');
    guard(before.api.status==='SUCCESS'&&before.api.commit===commit,'API_DEPLOYMENT_NOT_TARGET_SUCCESS');
    const token=deps.metricsToken();guard(typeof token==='string'&&token.trim().length>0,'METRICS_TOKEN_REQUIRED_IN_RAM');
    const health=await deps.get(API_URL+'/ready');guard(health.status===200&&health.body?.status==='ok','API_NOT_READY');
    const version=await deps.get(API_URL+'/version',token);guard(version.status===200&&version.body?.commit===commit&&version.body?.service==='restaurant-os-api','API_VERSION_NOT_TARGET');
    report.apiProof={checkedAt:stamp(),readyStatus:health.status,versionStatus:version.status,commit,processRole:version.body.processRole??null};
    report.targetCommit=commit;
    for(const row of before.services){
      report.actions.push({kind:'DEPLOY_EXACT_COMMIT',service:row.name,serviceId:row.id,commit,attemptedAt:stamp()});report.mutations++;
      const data=unwrap(await deps.cli(['api',DEPLOY,'--variables',JSON.stringify({serviceId:row.id,environmentId:ENVIRONMENT,commitSha:commit}),'--compact']));
      guard(UUID.test(data.serviceInstanceDeployV2),'DEPLOYMENT_ID_INVALID');
      Object.assign(report.actions.at(-1),{deploymentId:data.serviceInstanceDeployV2,acknowledgedAt:stamp()});
    }
    report.status='DEPLOYMENTS_REQUESTED_NOT_YET_SUCCESS';return report;
  }catch(error){report.status='STOPPED';report.errorClass=error?.message&&/^[A-Z0-9_]+$/.test(error.message)?error.message:'UNAVAILABLE';
    // A timeout may have committed remotely. Observe once; never retry writes,
    // restore automatically, or infer that a deployment was not requested.
    if(report.actions.length){try{report.after=await inventory(deps);}catch{report.readback='INCONCLUSIVE';}}
    return report;
  }finally{report.finishedAt=stamp();deps.writeReport(report);}
}
module.exports={execute,inventory,PROJECT,ENVIRONMENT,TARGETS,API_ID,dependencies};
if(require.main===module){execute(process.argv[2]??'read-status',process.argv[3]??null).then(report=>{console.log(JSON.stringify(report));if(report.status==='STOPPED')process.exitCode=1;}).catch(()=>{console.log(JSON.stringify({status:'STOPPED',errorClass:'LOCAL_REPORT_UNAVAILABLE',secretsEmitted:false}));process.exitCode=1;});}

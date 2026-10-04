'use strict';
// Preparation outside the repository. Default is a dry plan with no network.
const fs=require('node:fs'), path=require('node:path'), {pathToFileURL}=require('node:url');
const {execFile}=require('node:child_process'), run=require('node:util').promisify(execFile);
const front=require('./round7-frontend-rollout.cjs'), strict=require('./round7-schema-postdeploy-readonly.cjs');
const CLI='C:/Users/Luiz/AppData/Roaming/npm/node_modules/@railway/cli/bin/railway.exe';
const REPO='C:/Users/Luiz/Documents/GitHub/MaWall', CWD=path.join(REPO,'restaurant-os');
const WORKER=path.join(CWD,'services/external-watchdog'), WRANGLER=path.join(WORKER,'node_modules/wrangler/bin/wrangler.js');
const {PROJECT,ENVIRONMENT,API_ID}=strict;
const API='https://intelligent-charm-production-277c.up.railway.app/api/health';
const PRIMARY='https://pedir.mawall.com.br', SECONDARY='https://storefront-production-aa20.up.railway.app';
const SHA=/^[a-f0-9]{40}$/, UUID=/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const freeze=require('./round7-source-freeze.cjs');
const ROSTER=Object.freeze([
 {name:'intelligent-charm',id:API_ID,manifest:'api'},
 {name:'restaurant-os-worker',id:'70ef1c61-4fba-4f1c-b23f-ab7534df8b4b',manifest:'worker'},
 {name:'restaurant-os-worker-outbound',id:'ffae3e8b-5eae-4e8a-8ec5-f7f3dd244334',manifest:'worker-outbound'},
 {name:'restaurant-os-worker-analytics',id:'8ff27a4a-b77b-4629-b898-2933969b604a',manifest:'worker-analytics'},
 {name:'restaurant-os-kafka-consumer',id:'71ea93b4-738c-4037-8254-935104163259',manifest:'kafka-consumer'},
 {name:'storefront',id:'4e203a13-c1c7-4b64-b9b1-a6a7c51ae156',manifest:'menu'},
 {name:'MaWall',id:'8d45bc0e-6c3e-4b72-94f0-333180698999',manifest:'web'},
]);
const DEPLOY='mutation($serviceId:String!,$environmentId:String!,$commitSha:String!){serviceInstanceDeployV2(serviceId:$serviceId,environmentId:$environmentId,commitSha:$commitSha)}';
const now=()=>new Date().toISOString();
class SafeFailure extends Error {constructor(code){super(code);this.code=code;}}
const guard=(ok,code)=>{if(!ok)throw new SafeFailure(code);};
async function native(file,args,cwd=CWD,timeout=25000){try{return(await run(file,args,{cwd,windowsHide:true,encoding:'utf8',timeout,maxBuffer:8*1024*1024,env:{...process.env,WRANGLER_SEND_METRICS:'false',WRANGLER_WRITE_LOGS:'false'}})).stdout;}catch{throw new SafeFailure('COMMAND_OUTCOME_REQUIRES_OBSERVATION');}}
function parse(raw){try{return JSON.parse(raw);}catch{throw new SafeFailure('JSON_UNAVAILABLE');}}
function graph(raw){const value=parse(raw);guard(!value.errors,'GRAPHQL_FAILED_OUTCOME_REQUIRES_OBSERVATION');return value.data??value;}
function inventory(raw,target){
 const value=typeof raw==='string'?parse(raw):raw;
 guard(value.id===PROJECT,'PROJECT_MISMATCH');
 const env=value.environments?.edges?.find(e=>e.node.id===ENVIRONMENT)?.node;
 guard(env?.name==='production','ENVIRONMENT_MISMATCH');
 const rows=env.serviceInstances?.edges?.map(e=>e.node)??[];
 return ROSTER.map(want=>{
  const matches=rows.filter(r=>r.serviceId===want.id);
  guard(matches.length===1,'SERVICE_IDENTITY_MISMATCH');
  const row=matches[0],latest=row.latestDeployment,meta=latest?.meta??{};
  const config=want.manifest==='web'?'/restaurant-os/railway.json':`/restaurant-os/deploy/railway/${want.manifest}/railway.json`;
  guard(row.serviceName===want.name&&row.environmentId===ENVIRONMENT&&row.source?.repo==='LuizDanielOliveira/MaWall','SERVICE_SOURCE_MISMATCH');
  const pending=['BUILDING','DEPLOYING','INITIALIZING','QUEUED','WAITING'];
  const statuses=['SUCCESS','FAILED','CRASHED','REMOVED',...pending,'SLEEPING','SKIPPED','CANCELED','CANCELLED','NEEDS_APPROVAL'];
  guard(statuses.includes(latest?.status),'DEPLOYMENT_STATUS_UNKNOWN');
  const missingRoot=meta.rootDirectory==null,missingConfig=meta.configFile==null;
  // Missing metadata during admission/build is not contradictory metadata and
  // never certifies a successful deployment. Values actually present must match.
  guard((missingRoot||meta.rootDirectory==='/restaurant-os')&&(missingConfig||meta.configFile===config),'SERVICE_MANIFEST_MISMATCH');
  const unavailable=missingRoot||missingConfig;
  guard(!unavailable||pending.includes(latest.status),'SERVICE_MANIFEST_UNPROVEN');
  guard(UUID.test(latest.id)&&SHA.test(meta.commitHash)&&typeof latest.createdAt==='string'&&/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,9})?Z$/.test(latest.createdAt)&&Number.isFinite(Date.parse(latest.createdAt)),'DEPLOYMENT_IDENTITY_INVALID');
  const active=(row.activeDeployments??[]).filter(d=>d.status==='SUCCESS');
  for(const predecessor of active){
   const prior=predecessor.meta??{};
   guard((prior.rootDirectory==null||prior.rootDirectory==='/restaurant-os')&&(prior.configFile==null||prior.configFile===config),'ACTIVE_PREDECESSOR_MANIFEST_MISMATCH');
  }
  const predecessorContractVerified=active.some(d=>d.meta?.rootDirectory==='/restaurant-os'&&d.meta?.configFile===config);
  return {...want,deploymentId:latest.id,commit:meta.commitHash,status:latest.status,createdAt:latest.createdAt,metadataState:unavailable?'TRANSITIONAL_UNAVAILABLE':'FULLY_DECLARED',activePredecessorContractVerified:predecessorContractVerified,targetSuccess:!unavailable&&latest.status==='SUCCESS'&&meta.commitHash===target};
 });
}
const source=async target=>{
 guard(SHA.test(target??''),'EXACT_SHA_REQUIRED');
 const git=args=>native('git',args,REPO,30000);
 guard((await git(['rev-parse','origin/main'])).trim()===target,'LOCAL_MAIN_CHANGED');
 const frozen=await freeze.verify(target,{git,repo:REPO});
 guard((await git(['ls-remote','origin','refs/heads/main'])).trim().split(/\s+/)[0]===target,'REMOTE_MAIN_CHANGED');
 guard((await git(['diff','--name-only',target,'--','restaurant-os'])).trim()==='','LOCAL_PRODUCT_SOURCE_DIRTY');
 const config=fs.readFileSync(path.join(WORKER,'wrangler.jsonc'),'utf8');
 guard(/"name"\s*:\s*"mawall-external-watchdog"/.test(config)&&/"keep_vars"\s*:\s*true/.test(config)&&/"WATCHDOG_ENVIRONMENT"\s*:\s*"production"/.test(config),'WATCHDOG_CONFIG_IDENTITY_MISMATCH');
 const module=await import(pathToFileURL(path.join(WORKER,'scripts/release-roster.mjs')).href);
 const services=module.buildReleaseRoster(target);
 guard(Object.keys(services).length===3&&Object.values(services).every(s=>s===target),'WHOLE_RELEASE_ROSTER_MISMATCH');
 return {services,line:module.releaseRosterLine(target,services),sourceFreeze:frozen};
};
const deps={now,cli:args=>native(CLI,args),source,inventory:async target=>inventory(await native(CLI,['status','--json'],CWD,30000),target),
 // These exact variable-list reads timed out at 30s with zero writes; root authorized proven failing reads at 60s.
 variables:async service=>parse(await native(CLI,['variable','list','-p',PROJECT,'-e',ENVIRONMENT,'-s',service,'--json'],CWD,[API_ID,ROSTER[2].id].includes(service)?60000:30000)),
 front:(operation,target,token)=>front.execute(operation,target,token?{...front.dependencies,metricsToken:()=>token}:front.dependencies),
 strict:target=>strict.execute('read-status',target),get:strict.dependencies.get,
 baseline:()=>parse(fs.readFileSync(path.join(__dirname,'round7-frontend-autodeploy-baseline.json'),'utf8')),
 strictReceipt:()=>parse(fs.readFileSync(path.join(__dirname,'round7-schema-postdeploy-readonly.json'),'utf8')),
 save:r=>fs.writeFileSync(path.join(__dirname,`round7-executor-${r.operation}-${r.startedAt.replace(/[:.]/g,'-')}.json`),JSON.stringify(r,null,2)+'\n',{flag:'wx'}),
 watchdogDeploy:(target,line)=>native(process.execPath,[WRANGLER,'deploy','--config',path.join(WORKER,'wrangler.jsonc'),'--tag',target,'--var','WATCHDOG_RELEASE_ROSTER:'+line],WORKER,120000),
};
function tokenOf(values){const token=values?.METRICS_TOKEN;guard(typeof token==='string'&&token.length>0&&token.length<=4096&&!/[\r\n]/.test(token),'METRICS_TOKEN_UNAVAILABLE');return token;}
function unchangedSensitiveFlags(values){
 guard(values.PUBLIC_CUSTOMER_PASSWORD_LOGIN==='true'&&values.CUSTOMER_SAVED_CARDS_ENABLED==='true','PASSWORD_OR_WALLET_CHANGED');
 guard(values.PUBLIC_CUSTOMER_LOGIN==='false'&&values.PUBLIC_TABLE==='true','OTP_OR_TABLE_CHANGED');
 guard(values.CUSTOMER_OTP_CHANNEL!=='sms'&&values.CUSTOMER_OTP_CHANNEL!=='whatsapp','OTP_CHANNEL_CHANGED');
}
async function validateBackendFlags(d,rows){
 const maps=[];
 for(const row of rows.slice(0,5)){
  const values=await d.variables(row.id);
  unchangedSensitiveFlags(values);maps.push(values);
 }
 return maps[0];
}
function requireBaseline(value){guard(value.version===1&&value.round===7&&value.projectId===PROJECT&&value.environmentId===ENVIRONMENT&&value.services?.length===2,'ROUND7_BASELINE_REQUIRED');for(const target of front.TARGETS){const row=value.services.find(s=>s.id===target.id);guard(row?.name===target.name&&typeof row.enabled==='boolean','ROUND7_BASELINE_INVALID');}}
async function requirePaused(d){requireBaseline(d.baseline());const result=await d.front('read-status',null);guard(result.status==='READ_ONLY'&&result.before.services.every(s=>s.enabled===false),'FRONTENDS_NOT_PAUSED');return result;}
function assertStrictReceipt(proof,rows,target,time){guard(proof.status==='PASS'&&proof.targetCommit===target&&proof.repositorySchema?.migrationDirectoryCount===293&&proof.repositorySchema.migrationHead===strict.MIGRATION&&proof.requiredSchemaMigrations?.confirmed===true&&proof.services?.length===5,'STRICT293_REQUIRED');guard(Date.parse(time)-Date.parse(proof.finishedAt)>=0&&Date.parse(time)-Date.parse(proof.finishedAt)<=10*60*1000,'STRICT_PROOF_STALE');guard(strict.REQUIRED_MIGRATIONS.every(want=>proof.requiredSchemaMigrations.migrations?.some(m=>m.name===want.name&&m.checksum===want.checksum)),'STRICT_CHECKSUM_MISMATCH');for(const row of rows.slice(0,5))guard(row.targetSuccess&&proof.services.some(s=>s.serviceId===row.id&&s.deploymentId===row.deploymentId&&s.commit===target),'STRICT_DEPLOYMENT_CHANGED');}
async function proveBackend(d,rows,target){const proof=d.strictReceipt();assertStrictReceipt(proof,rows,target,d.now());const values=await validateBackendFlags(d,rows);const token=tokenOf(values);const [version,fleet]=await Promise.all([d.get(API+'/version',token),d.get(API+'/fleet',token)]);guard(version.status===200&&version.body?.commit===target&&version.body.migrationHead===strict.MIGRATION&&version.body.schemaFingerprint===proof.repositorySchema.schemaFingerprint,'API_RUNTIME_SCHEMA_MISMATCH');let projection;try{projection=strict.projectFleet(fleet,target,{schemaFingerprint:proof.repositorySchema.schemaFingerprint},proof.services,d.now());}catch{throw new SafeFailure('FRESH_BACKEND_FLEET_REQUIRED');}return{proof,token,fleet:projection};}
async function proveAll(d,rows,target){guard(rows.length===7&&rows.every(s=>s.targetSuccess),'ALL_SEVEN_TARGET_SUCCESS_REQUIRED');const proven=await proveBackend(d,rows,target);for(const [service,url]of [['restaurant-os-menu',PRIMARY],['restaurant-os-web','https://restaurant-os.up.railway.app']]){const result=await d.get(url+'/version.json');guard(result.status===200&&result.body?.service===service&&result.body.commit===target,'FRONTEND_RUNTIME_MISMATCH');}return proven;}
async function execute(operation='dry-plan',target=null,d=deps){const report={operation:['dry-plan','read-status','pause-frontends','deploy-backends','strict-schema','deploy-frontends','restore-frontends','verify-release','retag-watchdog'].includes(operation)?operation:'INVALID',target:SHA.test(target??'')?target:null,startedAt:d.now(),mutations:0,secretsEmitted:false,actions:[],status:'IN_PROGRESS'};
 try{guard(report.operation!=='INVALID','UNKNOWN_OPERATION');if(operation==='dry-plan'){guard(target===null,'DRY_PLAN_ARGUMENT_INVALID');report.status='DRY_PLAN_NO_NETWORK';report.schema={count:293,head:strict.MIGRATION,checksum:strict.CHECKSUM};report.sourceFreeze=freeze.summary();report.operations=['pause-frontends','verify existing TABLE/password/wallet=true and OTP=false on all five backends; no flag rewrites','merge reviewed candidate externally','read-status SHA','deploy-backends SHA only if missing/SKIPPED','strict-schema SHA','deploy-frontends SHA','verify-release SHA','restore-frontends SHA','retag-watchdog SHA'];return report;}
 if(operation==='pause-frontends'){guard(target===null,'TARGET_ARGUMENT_NOT_ALLOWED');const child=await d.front(operation,null);report.status=child.status;report.mutations=child.mutations;report.actions=child.actions;guard(child.status==='PAUSED_CONFIRMED','PAUSE_NOT_CONFIRMED');return report;}
 guard(SHA.test(target??''),'EXACT_SHA_REQUIRED');const reviewed=await d.source(target);report.sourceFreeze=reviewed.sourceFreeze;const rows=await d.inventory(target);report.services=rows;
 if(operation==='read-status'){report.status=rows.every(r=>r.targetSuccess)?'ALL_SEVEN_TARGET_SUCCESS':'NOT_CONVERGED';return report;}
 if(operation==='strict-schema'){const proof=await d.strict(target);if(proof.status==='PASS')assertStrictReceipt(proof,rows,target,d.now());report.status=proof.status==='PASS'?'STRICT293_PASS':'STRICT293_INCOMPLETE';report.strictSummary={status:proof.status,head:proof.repositorySchema?.migrationHead??null,count:proof.repositorySchema?.migrationDirectoryCount??null,requiredConfirmed:proof.requiredSchemaMigrations?.confirmed===true};return report;}
 if(operation==='deploy-backends'){await requirePaused(d);await validateBackendFlags(d,rows);for(const row of rows.slice(0,5)){const values=await d.variables(row.id);unchangedSensitiveFlags(values);if(row.commit===target&&['SUCCESS','BUILDING','DEPLOYING','INITIALIZING','QUEUED','WAITING'].includes(row.status)){report.actions.push({kind:'TARGET_PRESENT_NO_REDEPLOY',service:row.name,status:row.status});continue;}guard(row.commit!==target||row.status==='SKIPPED','FAILED_TARGET_REQUIRES_INSPECTION');report.mutations++;report.actions.push({kind:'DEPLOY_EXACT_COMMIT',service:row.name,commit:target,attemptedAt:d.now()});const reply=graph(await d.cli(['api',DEPLOY,'--variables',JSON.stringify({serviceId:row.id,environmentId:ENVIRONMENT,commitSha:target}),'--compact']));guard(UUID.test(reply.serviceInstanceDeployV2),'ACK_MISSING_INSPECT_BEFORE_RETRY');report.actions.at(-1).deploymentId=reply.serviceInstanceDeployV2;}report.status='BACKENDS_REQUESTED_OR_PRESENT_NOT_CERTIFIED';return report;}
 if(operation==='deploy-frontends'){await requirePaused(d);const values=await d.variables(ROSTER[5].id);guard(values.STOREFRONT_PUBLIC_ORIGIN===PRIMARY,'CANONICAL_ORIGIN_REQUIRED');await proveBackend(d,rows,target);for(const row of rows.slice(5)){if(row.commit===target&&['SUCCESS','BUILDING','DEPLOYING','INITIALIZING','QUEUED','WAITING'].includes(row.status)){report.actions.push({kind:'TARGET_PRESENT_NO_REDEPLOY',service:row.name,status:row.status});continue;}guard(row.commit!==target||row.status==='SKIPPED','FAILED_TARGET_REQUIRES_INSPECTION');report.mutations++;report.actions.push({kind:'DEPLOY_EXACT_COMMIT',service:row.name,commit:target,attemptedAt:d.now()});const reply=graph(await d.cli(['api',DEPLOY,'--variables',JSON.stringify({serviceId:row.id,environmentId:ENVIRONMENT,commitSha:target}),'--compact']));guard(UUID.test(reply.serviceInstanceDeployV2),'ACK_MISSING_INSPECT_BEFORE_RETRY');report.actions.at(-1).deploymentId=reply.serviceInstanceDeployV2;}report.status='FRONTENDS_REQUESTED_OR_PRESENT_NOT_CERTIFIED';return report;}
 const proven=await proveAll(d,rows,target);report.fleet=proven.fleet;report.wholeSevenVerifiedAt=d.now();
 if(operation==='verify-release'){report.status='WHOLE_SEVEN_STRICT293_RUNTIME_PASS';return report;}
 if(operation==='restore-frontends'){const child=await d.front(operation,null);report.status=child.status;report.mutations=child.mutations;report.actions=child.actions;guard(child.status==='ORIGINAL_AUTODEPLOY_RESTORED','RESTORE_NOT_CONFIRMED');return report;}
 guard(operation==='retag-watchdog','OPERATION_UNAVAILABLE');const sourceAgain=await d.source(target), latest=await d.inventory(target);guard(latest.every((r,i)=>r.targetSuccess&&r.deploymentId===rows[i].deploymentId),'DEPLOYMENTS_CHANGED_BEFORE_WATCHDOG');assertStrictReceipt(proven.proof,latest,target,d.now());guard(proven.fleet.members.every(m=>Date.parse(d.now())-Date.parse(m.seenAt)<=90000),'FLEET_STALE_BEFORE_WATCHDOG');report.roster=sourceAgain.line;report.rosterBasis='Seven target deployments SUCCESS, five fresh backend members with strict293, and both frontend runtime manifests';report.retagStartedAt=d.now();report.mutations=1;const output=await d.watchdogDeploy(target,sourceAgain.line);const id=/Current Version ID:\s*([a-f0-9-]{36})/i.exec(output)?.[1];guard(UUID.test(id??''),'WATCHDOG_ACK_MISSING_INSPECT_BEFORE_RETRY');report.watchdogVersionId=id;report.status='WHOLE_RELEASE_RETAGGED_PROBES_PENDING';return report;
 }catch(error){report.status=report.mutations>0?'WRITE_OUTCOME_REQUIRES_OBSERVATION':'STOPPED';report.errorClass=error instanceof SafeFailure?error.code:'CLOSED_FAILURE';return report;}finally{report.finishedAt=d.now();d.save(report);}}
module.exports={execute,deps,inventory,assertStrictReceipt,unchangedSensitiveFlags,requireBaseline,validateBackendFlags,ROSTER,PRIMARY,SECONDARY,PROJECT,ENVIRONMENT,API_ID,DEPLOY,SafeFailure};
if(require.main===module)execute(process.argv[2]??'dry-plan',process.argv[3]??null).then(r=>{console.log(JSON.stringify(r));if(['STOPPED','WRITE_OUTCOME_REQUIRES_OBSERVATION','STRICT293_INCOMPLETE'].includes(r.status))process.exitCode=1;}).catch(()=>{console.error('SAFE_REPORT_WRITE_FAILED');process.exitCode=1;});

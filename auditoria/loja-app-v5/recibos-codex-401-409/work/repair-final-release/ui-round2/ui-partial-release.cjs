'use strict';
// Release tooling outside the product. Default does not access the network.
// No command below starts Railway deployments, changes variables or triggers.
const fs = require('node:fs');
const path = require('node:path');
const {pathToFileURL} = require('node:url');
const {execFile} = require('node:child_process');
const run = require('node:util').promisify(execFile);
const strict = require('../wave5-schema-postdeploy-readonly.cjs');
const BASE = 'f394796ffe875050ef45f6826f1adc2f8e7083e2';
const REPO = 'C:/Users/Luiz/Documents/GitHub/MaWall';
const CWD = path.join(REPO, 'restaurant-os');
const WORKER = path.join(CWD, 'services/external-watchdog');
const CONFIG = path.join(WORKER, 'wrangler.jsonc');
const WRANGLER = path.join(WORKER, 'node_modules/wrangler/bin/wrangler.js');
const CLI = 'C:/Users/Luiz/AppData/Roaming/npm/node_modules/@railway/cli/bin/railway.exe';
const {PROJECT, ENVIRONMENT, API_ID} = strict;
const API = 'https://intelligent-charm-production-277c.up.railway.app/api/health';
const SHA = /^[a-f0-9]{40}$/;
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const SERVICES = Object.freeze([
  {name:'intelligent-charm', id:API_ID, manifest:'api'},
  {name:'restaurant-os-worker', id:'70ef1c61-4fba-4f1c-b23f-ab7534df8b4b', manifest:'worker'},
  {name:'restaurant-os-worker-outbound', id:'ffae3e8b-5eae-4e8a-8ec5-f7f3dd244334', manifest:'worker-outbound'},
  {name:'restaurant-os-worker-analytics', id:'8ff27a4a-b77b-4629-b898-2933969b604a', manifest:'worker-analytics'},
  {name:'restaurant-os-kafka-consumer', id:'71ea93b4-738c-4037-8254-935104163259', manifest:'kafka-consumer'},
  {name:'storefront', id:'4e203a13-c1c7-4b64-b9b1-a6a7c51ae156', manifest:'menu'},
  {name:'MaWall', id:'8d45bc0e-6c3e-4b72-94f0-333180698999', manifest:'web'},
]);
class SafeFailure extends Error { constructor(code) { super(code); this.code=code; } }
function guard(ok, code) { if (!ok) throw new SafeFailure(code); }
const stamp = () => new Date().toISOString();
const safeTime = value => typeof value === 'string' && Number.isFinite(Date.parse(value)) ? value : null;
function expectedRoster(target) { return {'restaurant-os-api':BASE, 'restaurant-os-web':BASE, 'restaurant-os-menu':target}; }
function rosterEqual(a,b) { return Object.keys(a??{}).length===3 && Object.entries(b).every(([k,v])=>a[k]===v); }
function projectInventory(raw,target) {
  guard(raw?.id===PROJECT, 'PROJECT_MISMATCH');
  const env=raw.environments?.edges?.find(x=>x.node.id===ENVIRONMENT)?.node;
  guard(env?.name==='production', 'ENVIRONMENT_MISMATCH');
  const instances=env.serviceInstances?.edges?.map(x=>x.node)??[];
  return SERVICES.map(service=>{
    const matches=instances.filter(x=>x.serviceId===service.id);
    guard(matches.length===1, 'SERVICE_IDENTITY_MISMATCH');
    const row=matches[0], deployment=row.latestDeployment, meta=deployment?.meta;
    const expected=service.name==='storefront'?target:BASE;
    const config=service.name==='MaWall'?'/restaurant-os/railway.json':`/restaurant-os/deploy/railway/${service.manifest}/railway.json`;
    guard(row.serviceName===service.name&&row.environmentId===ENVIRONMENT&&row.source?.repo==='LuizDanielOliveira/MaWall'&&meta?.rootDirectory==='/restaurant-os'&&meta?.configFile===config, 'SERVICE_SOURCE_MISMATCH');
    guard(UUID.test(deployment.id)&&safeTime(deployment.createdAt)&&SHA.test(meta.commitHash), 'DEPLOYMENT_IDENTITY_INVALID');
    return {name:service.name,serviceId:service.id,deploymentId:deployment.id,createdAt:deployment.createdAt,status:deployment.status==='SUCCESS'?'SUCCESS':'NOT_SUCCESS',commit:meta.commitHash,expectedCommit:expected,passed:deployment.status==='SUCCESS'&&meta.commitHash===expected};
  });
}
function assertBaselineStrict(proof,services) {
  guard(proof?.status==='PASS'&&proof.targetCommit===BASE&&proof.repositorySchema?.migrationDirectoryCount===291&&proof.requiredSchemaMigrations?.confirmed===true&&proof.services?.length===5, 'BASELINE_STRICT_UNPROVEN');
  for (const service of services.slice(0,5)) guard(proof.services.some(x=>x.serviceId===service.serviceId&&x.deploymentId===service.deploymentId&&x.commit===BASE&&x.status==='SUCCESS'), 'BACKEND_DEPLOYMENT_CHANGED_NEEDS_FRESH_STRICT');
  guard(proof.requiredSchemaMigrations.migrations?.length===strict.REQUIRED_MIGRATIONS.length&&strict.REQUIRED_MIGRATIONS.every(want=>proof.requiredSchemaMigrations.migrations.some(x=>x.name===want.name&&x.checksum===want.checksum)), 'BASELINE_MIGRATION_CHECKSUM_MISMATCH');
}
async function native(file,args,cwd=REPO,timeout=20000) {
  try { return (await run(file,args,{cwd,windowsHide:true,encoding:'utf8',timeout,maxBuffer:4*1024*1024,env:{...process.env,WRANGLER_SEND_METRICS:'false',WRANGLER_WRITE_LOGS:'false'}})).stdout; }
  catch { throw new SafeFailure('COMMAND_FAILED_INSPECT_BEFORE_RETRY'); }
}
const MAX_HTTP_BYTES=1048576;
async function readLimitedJson(response) {
  let bytes=0;
  const parts=[];
  // As in the strict schema helper, bound bytes while consuming the stream.
  // Throwing out of for-await cancels the remaining response body.
  for await(const part of response.body) {
    guard(part instanceof Uint8Array,'HTTP_BODY_INVALID');
    bytes+=part.byteLength;
    guard(bytes<=MAX_HTTP_BYTES,'HTTP_BODY_TOO_LARGE');
    parts.push(part);
  }
  return JSON.parse(Buffer.concat(parts,bytes).toString('utf8'));
}
async function get(url, token, fetcher=fetch) {
  try {
    const response=await fetcher(url,{headers:{accept:'application/json','cache-control':'no-cache',...(token?{authorization:'Bearer '+token}:{})},redirect:'error',signal:AbortSignal.timeout(12000)});
    return {status:response.status,body:await readLimitedJson(response)};
  } catch (error) { if (error instanceof SafeFailure) throw error; throw new SafeFailure('HTTP_PROOF_UNAVAILABLE'); }
}
function projectCurrentFleet(fleet,baseline,now) {
  try { return strict.projectFleet(fleet,BASE,baseline.repositorySchema,baseline.services,now); }
  catch(error) {
    const codes=['FLEET_NOT_READY','FLEET_ROSTER_MISMATCH','FLEET_MEMBERS_INVALID','FLEET_SCHEMA_OR_SHA_MISMATCH','FLEET_STALE_OR_PRIOR_DEPLOYMENT','FLEET_COMPONENT_MISSING'];
    throw new SafeFailure(codes.includes(error?.code)?error.code:'FLEET_PROOF_UNAVAILABLE');
  }
}
async function source(target) {
  guard(SHA.test(target), 'EXACT_SHA_REQUIRED');
  const git=args=>native('git',args);
  guard((await git(['rev-parse','origin/main'])).trim()===target, 'LOCAL_MAIN_CHANGED');
  const remote=(await git(['ls-remote','origin','refs/heads/main'])).trim().split(/\s+/)[0];
  guard(remote===target, 'REMOTE_MAIN_CHANGED');
  await git(['merge-base','--is-ancestor',BASE,target]);
  const protectedPaths=['restaurant-os/services/external-watchdog','restaurant-os/deploy/railway','restaurant-os/railway.json','restaurant-os/package.json','restaurant-os/pnpm-lock.yaml'];
  guard((await git(['diff','--name-only',target,'--',...protectedPaths])).trim()==='', 'LOCAL_RELEASE_INPUTS_DIRTY');
  const rosterModule=await import(pathToFileURL(path.join(WORKER,'scripts/release-roster.mjs')).href);
  const services=rosterModule.buildReleaseRoster(target);
  guard(rosterEqual(services,expectedRoster(target)), 'CANONICAL_ROSTER_MISMATCH');
  // Independently protect all four workers, whose individual manifests are not
  // part of the watchdog's three-surface roster.
  for (const service of SERVICES.filter(x=>x.name!=='storefront')) {
    const manifest=rosterModule.readRailwayManifest(service.manifest);
    const specs=rosterModule.pathspecsFromWatchPatterns(manifest.build?.watchPatterns);
    guard(specs.length>0, 'WATCH_PATTERNS_MISSING');
    guard((await git(['diff','--name-only',BASE,target,'--',...specs])).trim()==='', 'PRESERVED_SERVICE_INPUTS_CHANGED');
  }
  const line=rosterModule.releaseRosterLine(target,services);
  const {readReleaseRoster}=await import(pathToFileURL(path.join(WORKER,'src/config.mjs')).href);
  guard(rosterEqual(readReleaseRoster(line,target)?.services,services), 'ROSTER_PARSER_REJECTED');
  const config=fs.readFileSync(CONFIG,'utf8');
  guard(/"name"\s*:\s*"mawall-external-watchdog"/.test(config)&&/"keep_vars"\s*:\s*true/.test(config)&&/"WATCHDOG_ENVIRONMENT"\s*:\s*"production"/.test(config), 'WATCHDOG_CONFIG_IDENTITY_MISMATCH');
  return {services,line};
}
const dependencies={
  now:stamp, source,
  inventory:async()=>JSON.parse(await native(CLI,['status','--json'],CWD)),
  get,
  baseline:()=>JSON.parse(fs.readFileSync(path.join(__dirname,'../hotfix403-final-strict-20260930-231448.json'),'utf8')),
  // Called only by deploy-watchdog, never read-status. The value is never an
  // argument to a child process, report field, or console output.
  token:async()=>{
    let values=JSON.parse(await native(CLI,['variable','list','-p',PROJECT,'-e',ENVIRONMENT,'-s',API_ID,'--json'],CWD));
    const token=values.METRICS_TOKEN; values=null;
    guard(typeof token==='string'&&token.length>0&&token.length<=4096&&!/[\r\n]/.test(token),'METRICS_TOKEN_UNAVAILABLE'); return token;
  },
  deploy:(target,line)=>native(process.execPath,[WRANGLER,'deploy','--config',CONFIG,'--tag',target,'--var','WATCHDOG_RELEASE_ROSTER:'+line],WORKER,120000),
  write:report=>{
    const file=path.join(__dirname,`ui-partial-${report.operation}-${report.startedAt.replace(/[:.]/g,'-')}.json`);
    fs.writeFileSync(file,JSON.stringify(report,null,2)+'\n',{flag:'wx'});
  },
};
async function execute(operation='dry-plan',target=null,deps=dependencies) {
  const report={operation,startedAt:deps.now(),target:SHA.test(target??'')?target:null,baseline:BASE,mutations:0,secretsEmitted:false,status:'IN_PROGRESS'};
  try {
    guard(['dry-plan','read-status','deploy-watchdog'].includes(operation),'INVALID_OPERATION');
    if(operation==='dry-plan') { report.status='DRY_PLAN_NO_NETWORK'; report.expectedMapping={api:BASE,workers:BASE,web:BASE,storefront:'NEW_MERGE_SHA'}; return report; }
    guard(SHA.test(target??''),'EXACT_SHA_REQUIRED');
    if(operation==='deploy-watchdog') guard(target!==BASE,'NEW_MERGE_REQUIRED');
    const proven=await deps.source(target);
    guard(rosterEqual(proven.services,expectedRoster(target)),'SOURCE_ROSTER_MISMATCH');
    report.roster=proven.line; report.services=projectInventory(await deps.inventory(),target);
    report.publicProof=[];
    const endpoints=[['api-ready',API+'/ready',null],['restaurant-os-menu','https://pedir.mawall.com.br/version.json',target],['restaurant-os-web','https://restaurant-os.up.railway.app/version.json',BASE]];
    for(const [service,url,expected] of endpoints) {
      const value=await deps.get(url);
      const passed=value.status===200&&(expected?value.body?.service===service&&value.body.commit===expected:value.body?.status==='ok');
      report.publicProof.push({service,httpStatus:value.status,commit:SHA.test(value.body?.commit??'')?value.body.commit:null,expectedCommit:expected,passed});
    }
    guard(report.services.every(x=>x.passed)&&report.publicProof.every(x=>x.passed),'RUNTIME_MAPPING_NOT_READY');
    const baseline=deps.baseline(); assertBaselineStrict(baseline,report.services);
    report.schemaProof={basis:'Existing strict PASS for the identical five deployments; not a newly executed schema check',capturedAt:baseline.finishedAt,migrations:291,backendCommit:BASE};
    if(operation==='read-status') {report.status='PARTIAL_MAPPING_CONFIRMED_READ_ONLY';return report;}
    let token=await deps.token();
    const version=await deps.get(API+'/version',token), fleet=await deps.get(API+'/fleet',token); token=null;
    guard(version.status===200&&version.body?.service==='restaurant-os-api'&&version.body.commit===BASE&&version.body.migrationHead===baseline.version.migrationHead&&version.body.schemaFingerprint===baseline.version.schemaFingerprint,'API_RUNTIME_IDENTITY_MISMATCH');
    report.fleet=projectCurrentFleet(fleet,baseline,deps.now());
    // Recheck main/source and all deployment identities immediately before the
    // one external write. No automatic retry even if the acknowledgement is lost.
    const recheck=await deps.source(target);
    guard(recheck.line===proven.line,'SOURCE_CHANGED_DURING_PREFLIGHT');
    const latest=projectInventory(await deps.inventory(),target);
    guard(latest.every((x,i)=>x.passed&&x.deploymentId===report.services[i].deploymentId),'DEPLOYMENTS_CHANGED_DURING_PREFLIGHT');
    // git/CLI rechecks can take time. A once-fresh heartbeat must still be
    // within 90 seconds at the actual write boundary, with no await between.
    const beforeWrite=deps.now();
    report.fleet=projectCurrentFleet(fleet,baseline,beforeWrite);
    report.retagStartedAt=beforeWrite; report.mutations=1; report.status='WRITE_ATTEMPTED';
    const output=await deps.deploy(target,proven.line);
    const versionId=/Current Version ID:\s*([a-f0-9-]{36})/i.exec(output)?.[1];
    guard(UUID.test(versionId??''),'ACK_MISSING_INSPECT_BEFORE_RETRY');
    report.watchdogVersionId=versionId; report.status='RETAG_DEPLOYED_PROBES_PENDING';
    return report;
  } catch(error) {
    report.status=report.mutations?'WRITE_OUTCOME_REQUIRES_OBSERVATION':'STOPPED';
    report.errorClass=error instanceof SafeFailure?error.code:'CLOSED_FAILURE';
    return report;
  } finally {report.finishedAt=deps.now();deps.write(report);}
}
module.exports={execute,projectInventory,assertBaselineStrict,expectedRoster,BASE,SERVICES,PROJECT,ENVIRONMENT,dependencies,SafeFailure,get,readLimitedJson,MAX_HTTP_BYTES};
if(require.main===module) execute(process.argv[2]??'dry-plan',process.argv[3]??null).then(report=>{
  console.log(JSON.stringify(report));
  if(!['DRY_PLAN_NO_NETWORK','PARTIAL_MAPPING_CONFIRMED_READ_ONLY','RETAG_DEPLOYED_PROBES_PENDING'].includes(report.status))process.exitCode=1;
}).catch(()=>{console.error('REPORT_WRITE_FAILED_INSPECT_BEFORE_RETRY');process.exitCode=1;});

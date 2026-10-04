'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {pathToFileURL}=require('node:url');
const {execute,projectInventory,expectedRoster,BASE,SERVICES,PROJECT,ENVIRONMENT,get,MAX_HTTP_BYTES}=require('./ui-partial-release.cjs');
const TARGET='b'.repeat(40), VERSION='11111111-2222-3333-4444-555555555555';
const BASELINE=JSON.parse(fs.readFileSync(path.join(__dirname,'../hotfix403-final-strict-20260930-231448.json'),'utf8'));
const WHEN='2026-10-01T04:55:00.000Z';
function context(){
  let tokenReads=0, writes=0, inventories=0, reports=[];
  const metadata={id:PROJECT,environments:{edges:[{node:{id:ENVIRONMENT,name:'production',serviceInstances:{edges:SERVICES.map((x,i)=>({node:{serviceId:x.id,serviceName:x.name,environmentId:ENVIRONMENT,source:{repo:'LuizDanielOliveira/MaWall'},latestDeployment:{id:BASELINE.services[i]?.deploymentId??(i===5?'aaaaaaaa-2222-3333-4444-555555555555':'bbbbbbbb-2222-3333-4444-555555555555'),status:'SUCCESS',createdAt:BASELINE.services[i]?.createdAt??'2026-10-01T04:50:00Z',meta:{commitHash:i===5?TARGET:BASE,rootDirectory:'/restaurant-os',configFile:i===6?'/restaurant-os/railway.json':`/restaurant-os/deploy/railway/${x.manifest}/railway.json`}}}}))}}}]}};
  const baseline=structuredClone(BASELINE), roster=expectedRoster(TARGET);
  const line=`release=${TARGET},restaurant-os-api=${BASE},restaurant-os-web=${BASE},restaurant-os-menu=${TARGET}`;
  const fleet={...baseline.fleet,service:'restaurant-os-api',registryConfigured:true,registryError:null,members:baseline.fleet.members.map(x=>({...x,seenAt:WHEN}))};
  const deps={now:()=>WHEN,source:async()=>({services:roster,line}),inventory:async()=>{inventories++;return metadata;},baseline:()=>baseline,token:async()=>{tokenReads++;return 'secret-do-not-print';},get:async(url,token)=>{
    if(url.endsWith('/ready'))return{status:200,body:{status:'ok'}};
    if(url.endsWith('/fleet')){assert.equal(token,'secret-do-not-print');return{status:200,body:fleet};}
    if(url.endsWith('/version')){assert.equal(token,'secret-do-not-print');return{status:200,body:{...baseline.version,service:'restaurant-os-api'}};}
    const menu=url.includes('pedir.');return{status:200,body:{commit:menu?TARGET:BASE,service:menu?'restaurant-os-menu':'restaurant-os-web'}};
  },deploy:async()=>{writes++;return `Current Version ID: ${VERSION}`;},write:r=>reports.push(structuredClone(r))};
  return{deps,metadata,baseline,roster,fleet,counts:()=>({tokenReads,writes,inventories,reports})};
}
test('dry plan has no network, secret read, or write',async()=>{
  const c=context();c.deps.source=()=>assert.fail('source/network');const r=await execute(undefined,null,c.deps);
  assert.equal(r.status,'DRY_PLAN_NO_NETWORK');assert.equal(c.counts().tokenReads+c.counts().writes+c.counts().inventories,0);
});
test('read-status proves mixed mapping without reading metrics credentials',async()=>{
  const c=context();const r=await execute('read-status',TARGET,c.deps);
  assert.equal(r.status,'PARTIAL_MAPPING_CONFIRMED_READ_ONLY');assert.equal(r.services.length,7);assert.equal(c.counts().tokenReads+c.counts().writes,0);
  assert.match(r.schemaProof.basis,/not a newly executed/);
});
test('retag uses a single write and leaves probe acceptance pending',async()=>{
  const c=context();c.deps.deploy=async(target,line)=>{assert.equal(target,TARGET);assert.equal(line,`release=${TARGET},restaurant-os-api=${BASE},restaurant-os-web=${BASE},restaurant-os-menu=${TARGET}`);return `Current Version ID: ${VERSION}`;};
  const r=await execute('deploy-watchdog',TARGET,c.deps);assert.equal(r.status,'RETAG_DEPLOYED_PROBES_PENDING');assert.equal(r.mutations,1);assert.equal(c.counts().tokenReads,1);assert.equal(c.counts().inventories,2);assert.ok(!JSON.stringify(r).includes('secret-do-not-print'));
});
for(const [name,mutate,code] of [
  ['wrong project',c=>{c.metadata.id='wrong';},'PROJECT_MISMATCH'],
  ['wrong service repository',c=>{c.metadata.environments.edges[0].node.serviceInstances.edges[5].node.source.repo='other/repo';},'SERVICE_SOURCE_MISMATCH'],
  ['wrong config path',c=>{c.metadata.environments.edges[0].node.serviceInstances.edges[6].node.latestDeployment.meta.configFile='/wrong';},'SERVICE_SOURCE_MISMATCH'],
  ['menu not deployed',c=>{c.metadata.environments.edges[0].node.serviceInstances.edges[5].node.latestDeployment.meta.commitHash=BASE;},'RUNTIME_MAPPING_NOT_READY'],
  ['worker failed',c=>{c.metadata.environments.edges[0].node.serviceInstances.edges[3].node.latestDeployment.status='FAILED';},'RUNTIME_MAPPING_NOT_READY'],
  ['backend unexpected redeploy needs strict',c=>{c.metadata.environments.edges[0].node.serviceInstances.edges[0].node.latestDeployment.id=VERSION;},'BACKEND_DEPLOYMENT_CHANGED_NEEDS_FRESH_STRICT'],
  ['failed baseline strict',c=>{c.baseline.status='INCOMPLETE';},'BASELINE_STRICT_UNPROVEN'],
  ['migration checksum mismatch',c=>{c.baseline.requiredSchemaMigrations.migrations[0].checksum='wrong';},'BASELINE_MIGRATION_CHECKSUM_MISMATCH'],
  ['roster cannot absolve newer API',c=>{c.roster['restaurant-os-api']=TARGET;},'SOURCE_ROSTER_MISMATCH'],
])test(name+' stops before credentials/write',async()=>{const c=context();mutate(c);const r=await execute('deploy-watchdog',TARGET,c.deps);assert.equal(r.status,'STOPPED');assert.equal(r.errorClass,code);assert.equal(c.counts().tokenReads+c.counts().writes,0);});
test('stale fleet blocks write',async()=>{const c=context();c.fleet.members[0].seenAt='2026-10-01T04:40:00Z';const r=await execute('deploy-watchdog',TARGET,c.deps);assert.equal(r.status,'STOPPED');assert.equal(c.counts().writes,0);});
test('runtime mismatch blocks write',async()=>{const c=context();const original=c.deps.get;c.deps.get=async(url,token)=>url.endsWith('/version')?{status:200,body:{service:'restaurant-os-api',commit:TARGET}}:original(url,token);const r=await execute('deploy-watchdogdog',TARGET,c.deps);assert.equal(r.status,'STOPPED');assert.equal(r.errorClass,'INVALID_OPERATION');assert.equal(c.counts().writes,0);const actual=await execute('deploy-watchdog',TARGET,c.deps);assert.equal(actual.errorClass,'API_RUNTIME_IDENTITY_MISMATCH');assert.equal(c.counts().writes,0);});
test('deployment changes during preflight blocks write',async()=>{const c=context();const original=c.deps.inventory;let n=0;c.deps.inventory=async()=>{const raw=await original();if(n++)raw.environments.edges[0].node.serviceInstances.edges[5].node.latestDeployment.id=VERSION;return raw;};const r=await execute('deploy-watchdog',TARGET,c.deps);assert.equal(r.errorClass,'DEPLOYMENTS_CHANGED_DURING_PREFLIGHT');assert.equal(c.counts().writes,0);});
test('heartbeat fresh initially but stale after final rechecks blocks all writes',async()=>{
  const c=context();const original=c.deps.inventory;let n=0,current=WHEN;
  c.deps.now=()=>current;
  c.deps.inventory=async()=>{const raw=await original();if(n++)current='2026-10-01T04:56:30.001Z';return raw;};
  const r=await execute('deploy-watchdog',TARGET,c.deps);
  assert.equal(c.counts().inventories,2);assert.equal(c.counts().tokenReads,1);
  assert.equal(r.status,'STOPPED');assert.equal(r.errorClass,'FLEET_STALE_OR_PRIOR_DEPLOYMENT');
  assert.equal(r.mutations,0);assert.equal(c.counts().writes,0);assert.equal(r.retagStartedAt,undefined);
});
test('heartbeat at the 90-second boundary remains eligible and records write-time proof',async()=>{
  const c=context();const original=c.deps.inventory;let n=0,current=WHEN;
  c.deps.now=()=>current;
  c.deps.inventory=async()=>{const raw=await original();if(n++)current='2026-10-01T04:56:30.000Z';return raw;};
  const r=await execute('deploy-watchdog',TARGET,c.deps);
  assert.equal(r.status,'RETAG_DEPLOYED_PROBES_PENDING');assert.equal(c.counts().writes,1);
  assert.equal(r.fleet.capturedAt,current);assert.equal(r.retagStartedAt,current);
});
test('ambiguous mutation is not retried and secret-bearing exception is suppressed',async()=>{const c=context();let calls=0;c.deps.deploy=async()=>{calls++;throw Error('secret-do-not-print');};const r=await execute('deploy-watchdog',TARGET,c.deps);assert.equal(r.status,'WRITE_OUTCOME_REQUIRES_OBSERVATION');assert.equal(calls,1);assert.equal(r.mutations,1);assert.ok(!JSON.stringify(r).includes('secret-do-not-print'));});
test('missing acknowledgement is not promoted to success',async()=>{const c=context();c.deps.deploy=async()=>'';const r=await execute('deploy-watchdog',TARGET,c.deps);assert.equal(r.status,'WRITE_OUTCOME_REQUIRES_OBSERVATION');assert.equal(r.errorClass,'ACK_MISSING_INSPECT_BEFORE_RETRY');});
test('roster matches repository encoder and Worker parser, including cross-tag rejection',async()=>{
  const base='C:/Users/Luiz/Documents/GitHub/MaWall/restaurant-os/services/external-watchdog';
  const {releaseRosterLine,buildReleaseRoster}=await import(pathToFileURL(path.join(base,'scripts/release-roster.mjs')).href);
  const {readReleaseRoster}=await import(pathToFileURL(path.join(base,'src/config.mjs')).href);
  const line=releaseRosterLine(TARGET,expectedRoster(TARGET));assert.deepEqual({...readReleaseRoster(line,TARGET).services},expectedRoster(TARGET));assert.equal(readReleaseRoster(line,BASE),null);
  assert.deepEqual(buildReleaseRoster(BASE),expectedRoster(BASE));
});
test('HTTP reader accepts segmented UTF-8 JSON without reading response.text',async()=>{
  const bytes=Buffer.from(JSON.stringify({name:'João',ok:true}));
  const result=await get('https://example.invalid',undefined,async()=>({status:200,text:()=>assert.fail('unbounded text reader'),body:(async function*(){for(const byte of bytes)yield Uint8Array.of(byte);})()}));
  assert.deepEqual(result,{status:200,body:{name:'João',ok:true}});
});
test('HTTP reader accepts exactly 1 MiB and stops/cancels on the first oversized chunk',async()=>{
  const valid=Buffer.from('"'+'a'.repeat(MAX_HTTP_BYTES-2)+'"');
  const atLimit=await get('https://example.invalid',undefined,async()=>({status:200,body:(async function*(){yield valid;})()}));
  assert.equal(atLimit.body.length,MAX_HTTP_BYTES-2);
  let pulls=0,closed=false;
  await assert.rejects(get('https://example.invalid',undefined,async()=>({status:200,body:(async function*(){try{pulls++;yield valid;pulls++;yield Buffer.from(' ');pulls++;yield Buffer.from('never consumed');}finally{closed=true;}})()})),error=>error.code==='HTTP_BODY_TOO_LARGE');
  assert.equal(pulls,2);assert.equal(closed,true);
});
test('HTTP cap counts bytes, not UTF-16 characters',async()=>{
  const body=Buffer.from('"'+'é'.repeat(MAX_HTTP_BYTES/2)+'"');
  assert.ok(body.toString('utf8').length<MAX_HTTP_BYTES);
  await assert.rejects(get('https://example.invalid',undefined,async()=>({status:200,body:(async function*(){yield body;})()})),error=>error.code==='HTTP_BODY_TOO_LARGE');
});
test('malformed or interrupted HTTP responses keep raw content out of errors',async()=>{
  for(const fail of [false,true]) {
    await assert.rejects(get('https://example.invalid',undefined,async()=>({status:200,body:(async function*(){yield Buffer.from('secret-do-not-print');if(fail)throw Error('secret-do-not-print');})()})),error=>error.code==='HTTP_PROOF_UNAVAILABLE'&&!error.message.includes('secret-do-not-print'));
  }
});

'use strict';
// Read only, closed fleet diagnosis. Secrets and instance identifiers stay in RAM.
const fs=require('node:fs'),path=require('node:path');
const e=require('./round6-release-executor.cjs');
const s=require('./round6-schema-postdeploy-readonly.cjs');
const component=new Set([...s.ROSTER.map(r=>r.component),'background-jobs']);
const kinds=new Set(['missing','stale','no-commit','no-schema','commit-drift','schema-drift','config-drift','role-mismatch','jobs-unready','unexpected']);
const sha=v=>/^[a-f0-9]{40}$/.test(v??'')?v:null;
const date=v=>/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z$/.test(v??'')&&Number.isFinite(Date.parse(v))?v:null;
async function main(){
 const target=process.argv[2];if(!sha(target))throw Error('TARGET_REQUIRED');
 let values=await e.deps.variables(e.API_ID);const token=values.METRICS_TOKEN;values=null;
 if(typeof token!=='string'||token.length===0||token.length>4096||/[\r\n]/.test(token))throw Error('TOKEN_UNAVAILABLE');
 const response=await s.dependencies.get('https://intelligent-charm-production-277c.up.railway.app/api/health/fleet',token),b=response.body;
 if(b?.service!=='restaurant-os-api'||!Array.isArray(b.members)||b.members.length>256||!Array.isArray(b.problems))throw Error('FLEET_SHAPE_UNAVAILABLE');
 const report={status:'READ_ONLY',target,httpStatus:response.status,observedAt:new Date().toISOString(),mutations:0,secretsEmitted:false,ok:b.ok===true,registryConfigured:b.registryConfigured===true,registryErrorPresent:b.registryError!==null,commit:sha(b.commit),members:b.members.map(r=>({component:component.has(r.component)?r.component:'UNEXPECTED',targetCommit:sha(r.commit)===target,targetSchema:r.migrationHead===s.MIGRATION&&r.schemaFingerprint==='sha256:d15736d98c1dd728',startedAt:date(r.startedAt),seenAt:date(r.seenAt),ageSeconds:Number.isFinite(r.heartbeatAgeSeconds)?r.heartbeatAgeSeconds:null})),problems:b.problems.map(p=>({kind:kinds.has(p.kind)?p.kind:'UNEXPECTED',component:component.has(p.component)?p.component:'UNEXPECTED',cause:p.kind==='jobs-unready'?/causa=(fleet-not-ready|scheduler-lag|outbox-stalled|dlq-nonempty|redis-unavailable|jobs-disabled|lock-held|unavailable)/.exec(p.detail??'')?.[1]??'UNCLASSIFIED':null}))};
 fs.writeFileSync(path.join(__dirname,'round6-fleet-observation-'+report.observedAt.replace(/[:.]/g,'-')+'.json'),JSON.stringify(report,null,2)+'\n',{flag:'wx'});
 console.log(JSON.stringify(report));
}
main().catch(()=>{console.error('CLOSED_FLEET_OBSERVATION_FAILURE');process.exitCode=1;});

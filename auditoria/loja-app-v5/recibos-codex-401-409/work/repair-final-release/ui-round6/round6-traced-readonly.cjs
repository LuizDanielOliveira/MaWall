'use strict';
// Read-only instrumentation. Every original dependency and guard still executes.
const fs=require('node:fs'),path=require('node:path'),e=require('./round6-release-executor.cjs');
const target=process.argv[2];
if(!/^[a-f0-9]{40}$/.test(target??''))throw Error('EXACT_SHA_REQUIRED');
const startedAt=new Date().toISOString(),steps=[];
function labelError(error){return typeof error.code==='string'&&/^[A-Z_]+$/.test(error.code)?error.code:'CLOSED_READ_FAILURE';}
const wrap=(name,fn,label=()=>name)=>async(...args)=>{const row={stage:label(...args),startedAt:new Date().toISOString()};steps.push(row);try{const value=await fn(...args);row.status='RETURNED';return value;}catch(error){row.status='THREW';row.errorClass=labelError(error);throw error;}finally{row.finishedAt=new Date().toISOString();}};
const traced={...e.deps,
 source:wrap('source',e.deps.source),inventory:wrap('inventory',e.deps.inventory),
 variables:wrap('variables',e.deps.variables,id=>'variables:'+e.ROSTER.find(row=>row.id===id)?.name),
 get:wrap('get',e.deps.get,url=>'get:'+(url.includes('/fleet')?'fleet':url.includes('/api/health/version')?'api-version':url.startsWith(e.PRIMARY)?'menu-version':'web-version')),
};
e.execute('verify-release',target,traced).then(receipt=>{const report={status:receipt.status,target,startedAt,finishedAt:new Date().toISOString(),mutations:receipt.mutations,secretsEmitted:false,steps};fs.writeFileSync(path.join(__dirname,'round6-traced-readonly-'+startedAt.replace(/[:.]/g,'-')+'.json'),JSON.stringify(report,null,2)+'\n',{flag:'wx'});console.log(JSON.stringify(report));if(receipt.status!=='WHOLE_SEVEN_STRICT293_RUNTIME_PASS')process.exitCode=1;}).catch(()=>{console.error('SAFE_TRACE_WRITE_FAILED');process.exitCode=1;});

'use strict';
// Diagnostic only: no raw CLI values, credentials, response bodies or writes.
const fs=require('node:fs'),path=require('node:path');
const executor=require('./round6-release-executor.cjs');
const target=process.argv[2];
if(!/^[a-f0-9]{40}$/.test(target??''))throw Error('EXACT_SHA_REQUIRED');
const startedAt=new Date().toISOString();
async function closed(stage,fn){const start=Date.now();try{return {stage,...await fn(),elapsedMs:Date.now()-start};}catch(error){return {stage,passed:false,errorClass:typeof error.code==='string'&&/^[A-Z_]+$/.test(error.code)?error.code:'CLOSED_READ_FAILURE',elapsedMs:Date.now()-start};}}
const jobs=executor.ROSTER.slice(0,5).map(row=>closed('FLAGS:'+row.name,async()=>{const values=await executor.deps.variables(row.id);executor.unchangedSensitiveFlags(values);return {passed:true,password:true,wallet:true,table:true,otp:false};}));
jobs.push(...[['restaurant-os-menu',executor.PRIMARY],['restaurant-os-web','https://restaurant-os.up.railway.app']].map(([service,url])=>closed('VERSION:'+service,async()=>{const result=await executor.deps.get(url+'/version.json');return {passed:result.status===200&&result.body?.service===service&&result.body.commit===target,httpStatus:result.status,serviceMatches:result.body?.service===service,targetMatches:result.body?.commit===target};})));
Promise.all(jobs).then(reads=>{const report={status:reads.every(row=>row.passed)?'CLOSED_RUNTIME_READS_PASS':'READ_GAP_PRESENT',target,startedAt,finishedAt:new Date().toISOString(),mutations:0,secretsEmitted:false,reads};fs.writeFileSync(path.join(__dirname,'round6-runtime-readback-'+startedAt.replace(/[:.]/g,'-')+'.json'),JSON.stringify(report,null,2)+'\n',{flag:'wx'});console.log(JSON.stringify(report));}).catch(()=>{console.error('SAFE_DIAGNOSTIC_WRITE_FAILED');process.exitCode=1;});

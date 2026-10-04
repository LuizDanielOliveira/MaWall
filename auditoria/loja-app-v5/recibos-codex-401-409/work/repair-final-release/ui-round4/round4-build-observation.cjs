'use strict';
// Read only. Provider messages stay in RAM; output is a closed progress projection.
const fs=require('node:fs'),path=require('node:path');
const run=require('node:util').promisify(require('node:child_process').execFile);
const executor=require('./round4-release-executor.cjs');
async function main(){
 const target=process.argv[2];
 if(!/^[a-f0-9]{40}$/.test(target??''))throw Error('TARGET_REQUIRED');
 const rows=await executor.deps.inventory(target);
 const mode=process.argv[3]??'backends';
 if(!['backends','frontends'].includes(mode))throw Error('MODE_INVALID');
 const selected=mode==='frontends'?rows.slice(5):rows.slice(0,5);
 const result=[];
 for(let offset=0;offset<selected.length;offset+=2){
  const batch=await Promise.all(selected.slice(offset,offset+2).map(async row=>{
   if(row.commit!==target)return {name:row.name,status:row.status,target:false};
   let raw;
   try{raw=(await run('C:/Users/Luiz/AppData/Roaming/npm/node_modules/@railway/cli/bin/railway.exe',['logs',row.deploymentId,'--build','--lines','250','--json','-p',executor.PROJECT,'-e',executor.ENVIRONMENT,'-s',row.id],{cwd:'C:/Users/Luiz/Documents/GitHub/MaWall/restaurant-os',windowsHide:true,encoding:'utf8',timeout:25000,maxBuffer:2*1024*1024})).stdout;}
   catch{return {name:row.name,status:row.status,deploymentId:row.deploymentId,observation:'READ_UNAVAILABLE'};}
   const messages=raw.split(/\r?\n/).filter(Boolean).flatMap(line=>{try{const value=JSON.parse(line);return typeof value.message==='string'?[value.message]:[];}catch{return [];}});
   const text=messages.join('\n');
   const stages=[['DEPENDENCIES',/pnpm.*install|Resolving packages|Progress: resolved/i],['PRISMA_GENERATE',/prisma generate|Generated Prisma Client/],['API_BUILD',/api.*build|nest build|tsc -p tsconfig/],['FRONTEND_BUILD',/vite build|vite v.*building|transforming|rendering chunks/],['EXPORT_IMAGE',/exporting.*image|exporting layers|pushing.*image/i]];
   const stage=stages.filter(([,pattern])=>pattern.test(text)).at(-1)?.[0]??'NO_RECOGNIZED_STAGE';
   const codes=[...new Set(text.match(/\b(?:TS\d{4}|ERR_PNPM_[A-Z_]+)\b/g)??[])].slice(0,8);
   return {name:row.name,status:row.status,deploymentId:row.deploymentId,stage,recognizedErrorCodes:codes,buildFailureMarker:/process.*did not complete successfully|Build failed|failed to solve:/i.test(text)};
  }));
  result.push(...batch);
 }
 const report={status:'READ_ONLY',target,mode,observedAt:new Date().toISOString(),secretsEmitted:false,mutations:0,services:result};
 fs.writeFileSync(path.join(__dirname,'round4-build-observation-'+report.observedAt.replace(/[:.]/g,'-')+'.json'),JSON.stringify(report,null,2)+'\n',{flag:'wx'});
 console.log(JSON.stringify(report));
}
main().catch(()=>{console.error('CLOSED_BUILD_OBSERVATION_FAILURE');process.exitCode=1;});

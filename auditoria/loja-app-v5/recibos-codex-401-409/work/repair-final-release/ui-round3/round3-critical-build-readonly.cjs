const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { writeFileSync } = require('node:fs');
const { join } = require('node:path');
const { createHash } = require('node:crypto');
const run = promisify(execFile);
const deployment = '08c3b328-de4f-47dc-8b6a-8e2937962630';
const stages = [
  ['INSTALL_DEPENDENCIES',/pnpm install|install.*dependencies/i],
  ['PRISMA_GENERATE',/prisma generate|Generated Prisma Client/i],
  ['TYPESCRIPT_BUILD',/nest build|tsc (?:-p|--)/i],
  ['IMAGE_EXPORT',/exporting.*image|exporting.*layer|pushing.*layer|pushing.*manifest/i],
  ['BUILD_COMPLETED',/build.*complete|successfully built/i],
  ['PREDEPLOY_SCHEMA',/pre.?deploy|schema.preflight|schema.*strict/i],
];
(async()=>{
 const { stdout }=await run('C:/Users/Luiz/AppData/Roaming/npm/node_modules/@railway/cli/bin/railway.exe', ['logs',deployment,'--build','--lines','120','--json','-p','e479532f-934b-48c4-a03b-e4fb52b685e2','-e','462e1f50-6a07-4673-8e63-d3251d91eb78','-s','70ef1c61-4fba-4f1c-b23f-ab7534df8b4b'],{cwd:'C:/Users/Luiz/Documents/GitHub/MaWall/restaurant-os',windowsHide:true,encoding:'utf8',timeout:25000,maxBuffer:1024*1024});
 const report={capturedAt:new Date().toISOString(),deploymentId:deployment,mutations:0,rawLogsSaved:false,rawLogsPrinted:false,parsedLines:0,events:[],errorCodes:[]};
 for(const line of stdout.split(/\r?\n/)){
  let row;try{row=JSON.parse(line);}catch{continue;}
  if(typeof row.message!=='string')continue;
  report.parsedLines++;
  const timestamp=typeof row.timestamp==='string'&&Number.isFinite(Date.parse(row.timestamp))?new Date(row.timestamp).toISOString():null;
  const matching=stages.filter(([,pattern])=>pattern.test(row.message)).map(([name])=>name);
  for(const stage of matching)report.events.push({stage,timestamp});
  for(const code of row.message.match(/\b(?:TS\d{4}|P\d{4}|ERR_PNPM_[A-Z_]+|ELIFECYCLE|ENOSPC|ENOMEM)\b/g)??[]) report.errorCodes.push({code,timestamp,fingerprint:createHash('sha256').update(row.message).digest('hex').slice(0,16)});
 }
 const receipt=join(__dirname,`backend-critical-build-${report.capturedAt.replace(/[:.]/g,'-')}.json`);
 writeFileSync(receipt,JSON.stringify(report,null,2)+'\n',{flag:'wx'});
 console.log(JSON.stringify({...report,receipt}));
})().catch(()=>{console.log(JSON.stringify({status:'BUILD_LOG_PROJECTION_UNAVAILABLE',mutations:0,rawLogsPrinted:false}));process.exitCode=1;});

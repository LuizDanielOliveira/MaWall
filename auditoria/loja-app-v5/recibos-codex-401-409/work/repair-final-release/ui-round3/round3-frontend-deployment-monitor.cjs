const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { writeFileSync } = require('node:fs');
const { join } = require('node:path');
const { projectRow } = require('./round3-backend-deployment-monitor.cjs');
const run = promisify(execFile);
const CLI='C:/Users/Luiz/AppData/Roaming/npm/node_modules/@railway/cli/bin/railway.exe';
const PROJECT='e479532f-934b-48c4-a03b-e4fb52b685e2';
const ENVIRONMENT='462e1f50-6a07-4673-8e63-d3251d91eb78';
const TARGET='faa96e7b6be95e2564a6faa5773dfeb48b75cae5';
const ROSTER=[
 ['menu','4e203a13-c1c7-4b64-b9b1-a6a7c51ae156','27f8d3d7-d38d-48c9-8167-f17f4e08f22e'],
 ['web','8d45bc0e-6c3e-4b72-94f0-333180698999','bf6a16c1-7064-4759-b712-e27a39fd0b5d'],
];
async function snapshot([role,serviceId,expectedDeploymentId]){
 try{
  const {stdout}=await run(CLI,['deployment','list','-p',PROJECT,'-e',ENVIRONMENT,'-s',serviceId,'--limit','6','--json'],{cwd:'C:/Users/Luiz/Documents/GitHub/MaWall/restaurant-os',windowsHide:true,encoding:'utf8',timeout:25000,maxBuffer:3000000});
  const parsed=JSON.parse(stdout);const rows=Array.isArray(parsed)?parsed:parsed.deployments;
  if(!Array.isArray(rows))throw Error('shape');
  const projected=rows.slice(0,6).map(projectRow);
  const current=projected.find(row=>row.deploymentId===expectedDeploymentId)??null;
  return {role,serviceId,expectedDeploymentId,target:current,latestSuccess:projected.find(row=>row.status==='SUCCESS')??null,observation:current?.commit===TARGET?`TARGET_${current.status}`:'TARGET_ID_OR_COMMIT_MISMATCH'};
 }catch(error){return {role,serviceId,expectedDeploymentId,observation:'INCONCLUSIVE',errorClass:error?.killed?'TIMEOUT':'CLI_OR_JSON_UNAVAILABLE'};}
}
(async()=>{
 const report={capturedAt:new Date().toISOString(),project:PROJECT,environment:ENVIRONMENT,targetCommit:TARGET,mutations:0,secretsEmitted:false,scope:'Two requested frontend deployment IDs only; no variables, proxy requests or logs',services:await Promise.all(ROSTER.map(snapshot))};
 report.finishedAt=new Date().toISOString();report.status=report.services.every(row=>row.observation==='TARGET_SUCCESS')?'BOTH_FRONTENDS_TARGET_SUCCESS':'NOT_CONVERGED_OR_INCONCLUSIVE';
 const receipt=join(__dirname,`frontend-deployments-${report.capturedAt.replace(/[:.]/g,'-')}.json`);writeFileSync(receipt,JSON.stringify(report,null,2)+'\n',{flag:'wx'});
 console.log(JSON.stringify({capturedAt:report.capturedAt,status:report.status,receipt,services:report.services.map(row=>({role:row.role,observation:row.observation,deploymentId:row.target?.deploymentId??null,commit:row.target?.commit??null}))}));
})().catch(()=>{console.error('SAFE_READ_ONLY_FRONTEND_MONITOR_FAILED');process.exitCode=1;});

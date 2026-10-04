const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { writeFileSync } = require('node:fs');
const { join } = require('node:path');
const run = promisify(execFile);
const CLI = 'C:/Users/Luiz/AppData/Roaming/npm/node_modules/@railway/cli/bin/railway.exe';
const CWD = 'C:/Users/Luiz/Documents/GitHub/MaWall/restaurant-os';
const PROJECT = 'e479532f-934b-48c4-a03b-e4fb52b685e2';
const ENVIRONMENT = '462e1f50-6a07-4673-8e63-d3251d91eb78';
const ROSTER = [
  ['api','28b1fb2a-f2a0-4a43-bb5a-5d628908decb'],
  ['critical','70ef1c61-4fba-4f1c-b23f-ab7534df8b4b'],
  ['kafka-consumer','71ea93b4-738c-4037-8254-935104163259'],
  ['analytics','8ff27a4a-b77b-4629-b898-2933969b604a'],
  ['outbound','ffae3e8b-5eae-4e8a-8ec5-f7f3dd244334'],
];
const STATUSES = new Set(['SUCCESS','FAILED','BUILDING','INITIALIZING','DEPLOYING','CRASHED','REMOVED','SKIPPED','WAITING','QUEUED','CANCELED','CANCELLED','SLEEPING','NEEDS_APPROVAL']);
const sha = value => typeof value === 'string' && /^[a-f0-9]{40}$/.test(value) ? value : null;
const id = value => typeof value === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value) ? value : null;
const date = value => typeof value === 'string' && Number.isFinite(Date.parse(value)) ? value : null;
const projectRow = row => ({
  deploymentId: id(row.id), status: STATUSES.has(row.status) ? row.status : 'UNKNOWN',
  commit: sha(row.meta?.commitHash ?? row.meta?.commitSha ?? row.meta?.gitCommitHash ?? row.commitHash ?? row.commit),
  createdAt: date(row.createdAt), updatedAt: date(row.updatedAt), deployedAt: date(row.deployedAt),
});
async function snapshot([role,serviceId], target) {
  try {
    const { stdout } = await run(CLI, ['deployment','list','-p',PROJECT,'-e',ENVIRONMENT,'-s',serviceId,'--limit','6','--json'], {cwd:CWD, windowsHide:true, timeout:25000,maxBuffer:3000000,encoding:'utf8'});
    const parsed = JSON.parse(stdout);
    const rows = Array.isArray(parsed) ? parsed : parsed.deployments;
    if (!Array.isArray(rows)) throw Error('shape');
    const projected = rows.slice(0,6).map(projectRow);
    const current = projected.find(row => row.commit === target) ?? null;
    return {role,serviceId,target:current,latestSuccess:projected.find(row=>row.status==='SUCCESS')??null,observation:current ? `TARGET_${current.status}` : 'TARGET_NOT_IN_RECENT_SIX'};
  } catch (error) {
    return {role,serviceId,observation:'INCONCLUSIVE',errorClass:error?.killed ? 'TIMEOUT' : 'CLI_OR_JSON_UNAVAILABLE'};
  }
}
async function main(target) {
  if (!sha(target)) throw Error('SHA40 required');
  const report = {capturedAt:new Date().toISOString(),project:PROJECT,environment:ENVIRONMENT,targetCommit:target,mutations:0,secretsEmitted:false,scope:'Deployment status only; no variables, logs or customer data',services:[]};
  for (let index=0; index<ROSTER.length; index+=2) report.services.push(...await Promise.all(ROSTER.slice(index,index+2).map(row=>snapshot(row,target))));
  report.finishedAt=new Date().toISOString();
  report.status=report.services.every(row=>row.observation==='TARGET_SUCCESS') ? 'ALL_FIVE_TARGET_SUCCESS' : 'NOT_CONVERGED_OR_INCONCLUSIVE';
  const receipt=join(__dirname,`backend-deployments-${report.capturedAt.replace(/[:.]/g,'-')}.json`);
  writeFileSync(receipt,JSON.stringify(report,null,2)+'\n',{flag:'wx'});
  console.log(JSON.stringify({capturedAt:report.capturedAt,status:report.status,receipt,services:report.services.map(row=>({role:row.role,observation:row.observation,deploymentId:row.target?.deploymentId??null,commit:row.target?.commit??null}))}));
}
if(require.main===module) main(process.argv[2]).catch(()=>{console.error('SAFE_READ_ONLY_MONITOR_FAILED');process.exitCode=1;});
module.exports={projectRow,ROSTER};

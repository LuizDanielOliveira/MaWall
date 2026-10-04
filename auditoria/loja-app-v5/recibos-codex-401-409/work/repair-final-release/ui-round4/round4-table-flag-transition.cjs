'use strict';
// PUBLIC_TABLE is the only writable variable. Nothing executes without an explicit operation.
const fs=require('node:fs'),path=require('node:path');
const release=require('./round4-release-executor.cjs');
const freeze=require('./round4-source-freeze.cjs');
const {projectFlags}=require('./read-release-round4.cjs');
const SHA=/^[a-f0-9]{40}$/;
const guard=(ok,code)=>{if(!ok)throw new release.SafeFailure(code);};
const fixedArgs=id=>['variable','set','PUBLIC_TABLE=true','-p',release.PROJECT,'-e',release.ENVIRONMENT,'-s',id,'--skip-deploys'];
function preservedFlags(values){
 guard(values?.PUBLIC_CUSTOMER_PASSWORD_LOGIN==='true'&&values?.CUSTOMER_SAVED_CARDS_ENABLED==='true','PASSWORD_OR_WALLET_CHANGED');
 guard(values?.PUBLIC_CUSTOMER_LOGIN==='false'&&values.CUSTOMER_OTP_CHANNEL!=='sms'&&values.CUSTOMER_OTP_CHANNEL!=='whatsapp','OTP_OR_CHANNEL_CHANGED');
 guard(['true','false'].includes(values.PUBLIC_TABLE),'TABLE_FLAG_MUST_BE_EXPLICIT');
}
function unchangedOtherValues(before,after){
 const keys=new Set([...Object.keys(before),...Object.keys(after)]);keys.delete('PUBLIC_TABLE');
 guard([...keys].every(key=>before[key]===after[key]),'UNRELATED_VARIABLES_CHANGED');
}
const dependencies={...release.deps,
 verifyWorking:()=>freeze.verifyWorking(),
 save:report=>fs.writeFileSync(path.join(__dirname,`round4-table-flag-${report.operation}-${report.startedAt.replace(/[:.]/g,'-')}.json`),JSON.stringify(report,null,2)+'\n',{flag:'wx'}),
};
async function execute(operation='dry-plan',priorRelease=null,d=dependencies){
 const report={operation:['dry-plan','read-status','configure-table'].includes(operation)?operation:'INVALID',priorRelease:SHA.test(priorRelease??'')?priorRelease:null,startedAt:d.now(),mutations:0,secretsEmitted:false,actions:[],status:'IN_PROGRESS'};
 try{
  guard(report.operation!=='INVALID','UNKNOWN_OPERATION');
  if(operation==='dry-plan'){
   guard(priorRelease===null,'DRY_PLAN_ARGUMENT_INVALID');report.status='DRY_PLAN_NO_NETWORK';
   report.commands=release.ROSTER.slice(0,5).map(s=>({name:s.name,args:fixedArgs(s.id)}));
   report.requires=['Explicit root operational authorization','Final round4 frozen working tree','Fresh exclusive round4 frontend pause baseline and both paused','Seven prior-release SUCCESS deployments unchanged','Password/wallet true; OTP false/channel off; all unrelated variables preserved'];return report;
  }
  guard(SHA.test(priorRelease??''),'EXACT_PRIOR_RELEASE_REQUIRED');
  if(operation==='configure-table'){
   report.sourceFreeze=await d.verifyWorking();release.requireBaseline(d.baseline());
   const paused=await d.front('read-status',null);
   guard(paused.status==='READ_ONLY'&&paused.before.services.length===2&&paused.before.services.every(s=>s.enabled===false),'FRONTENDS_NOT_PAUSED');
  }
  const rows=await d.inventory(priorRelease);
  guard(rows.length===7&&rows.every(row=>row.targetSuccess),'PRIOR_WHOLE_RELEASE_NOT_STABLE');
  report.services=rows;
  const values=await Promise.all(rows.slice(0,5).map(row=>d.variables(row.id)));
  values.forEach(preservedFlags);
  report.before=rows.slice(0,5).map((row,index)=>({name:row.name,id:row.id,...projectFlags(values[index])}));
  if(operation==='read-status'){report.status=values.every(v=>v.PUBLIC_TABLE==='true')?'TABLE_ALREADY_TRUE_FIVE':'TABLE_TRANSITION_PENDING';return report;}
  const currentRows=await d.inventory(priorRelease);
  guard(currentRows.every((row,index)=>row.targetSuccess&&row.deploymentId===rows[index].deploymentId),'DEPLOYMENTS_CHANGED_BEFORE_VARIABLE_WRITE');
  for(let index=0;index<5;index+=1){
   const service=rows[index],before=values[index];
   const current=await d.variables(service.id);preservedFlags(current);unchangedOtherValues(before,current);
   guard(current.PUBLIC_TABLE===before.PUBLIC_TABLE,'TABLE_CHANGED_DURING_TRANSITION');
   if(before.PUBLIC_TABLE==='true'){report.actions.push({kind:'ALREADY_TRUE_NO_WRITE',service:service.name});continue;}
   report.mutations+=1;report.actions.push({kind:'SET_TABLE_ONLY_SKIP_DEPLOYS',service:service.name,id:service.id,key:'PUBLIC_TABLE',value:true,attemptedAt:d.now()});
   await d.cli(fixedArgs(service.id));
   const after=await d.variables(service.id);preservedFlags(after);unchangedOtherValues(before,after);
   guard(after.PUBLIC_TABLE==='true','TABLE_READBACK_FAILED');report.actions.at(-1).acknowledgedAt=d.now();
  }
  const after=await Promise.all(rows.slice(0,5).map(row=>d.variables(row.id)));
  after.forEach((value,index)=>{preservedFlags(value);unchangedOtherValues(values[index],value);guard(value.PUBLIC_TABLE==='true','TABLE_FIVE_READBACK_REQUIRED');});
  report.after=rows.slice(0,5).map((row,index)=>({name:row.name,id:row.id,...projectFlags(after[index])}));
  const unchanged=await d.inventory(priorRelease);
  guard(unchanged.every((row,index)=>row.targetSuccess&&row.deploymentId===rows[index].deploymentId),'SKIP_DEPLOYS_RUNTIME_CHANGED');
  report.status='TABLE_TRUE_FIVE_CONFIRMED_NO_DEPLOY';return report;
 }catch(error){report.status=report.mutations>0?'WRITE_OUTCOME_REQUIRES_OBSERVATION':'STOPPED';report.errorClass=error instanceof release.SafeFailure?error.code:'CLOSED_FAILURE';return report;}
 finally{report.finishedAt=d.now();d.save(report);}
}
module.exports={execute,dependencies,fixedArgs,preservedFlags,unchangedOtherValues};
if(require.main===module)execute(process.argv[2]??'dry-plan',process.argv[3]??null).then(r=>{console.log(JSON.stringify(r));if(['STOPPED','WRITE_OUTCOME_REQUIRES_OBSERVATION'].includes(r.status))process.exitCode=1;}).catch(()=>{console.error('TABLE_FLAG_SAFE_RECEIPT_FAILED');process.exitCode=1;});

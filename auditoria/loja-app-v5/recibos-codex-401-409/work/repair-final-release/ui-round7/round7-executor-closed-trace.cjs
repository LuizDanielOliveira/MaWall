'use strict';
// Same producer/guards; trace only fixed stage names, never arguments or values.
const executor=require('./round7-release-executor.cjs');
const operation=process.argv[2],target=process.argv[3];
if(!['deploy-frontends','verify-release','restore-frontends','retag-watchdog'].includes(operation)||!/^[a-f0-9]{40}$/.test(target??''))throw Error('TRACE_EXACT_OPERATION_REQUIRED');
const original=executor.deps,d={...original};
let stage='START';
const label=(name,args)=>name==='variables'?'READ_FLAGS_'+(executor.ROSTER.find(row=>row.id===args[0])?.manifest??'UNKNOWN'):name==='front'?'FRONT_'+args[0]:name==='get'?'READ_PUBLIC_'+(String(args[0]).includes('/fleet')?'FLEET':'VERSION'):name.toUpperCase();
for(const name of ['source','inventory','variables','front','get','cli','watchdogDeploy'])d[name]=async(...args)=>{
 const currentStage=label(name,args);stage=currentStage;console.log(JSON.stringify({traceStage:currentStage,event:'BEGIN',at:new Date().toISOString()}));
 try{
  const value=await original[name](...args);
  console.log(JSON.stringify({traceStage:currentStage,event:'END',at:new Date().toISOString()}));return value;
 }catch(error){stage=currentStage;throw error;}
};
d.save=report=>original.save({...report,closedTraceStage:stage});
executor.execute(operation,target,d).then(report=>{
 console.log(JSON.stringify({...report,closedTraceStage:stage}));if(['STOPPED','WRITE_OUTCOME_REQUIRES_OBSERVATION','STRICT293_INCOMPLETE','DRY_PLAN_NO_NETWORK'].includes(report.status))process.exitCode=1;
}).catch(()=>{console.error('CLOSED_TRACE_FAILURE');process.exitCode=1;});

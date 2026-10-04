'use strict';
// Bind each exact promotion once. A transport timeout requires a later closed
// observation of the unique target deployment created inside its attempt window.
const UUID=/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const time=value=>typeof value==='string'?Date.parse(value):NaN;
const guard=(ok,code)=>{if(!ok)throw Error(code);};
function project(reports,target,digest,fronts,verified){
 const relevant=reports.filter(({report:r})=>r.operation==='deploy-frontends'&&r.target===target);
 const attempts=[];
 for(const entry of relevant){
  const r=entry.report,writes=r.actions.filter(row=>row.kind==='DEPLOY_EXACT_COMMIT');
  guard(r.mutations===writes.length,'PROMOTION_ATTEMPT_COUNT_MISMATCH');
  if(!writes.length)continue;
  guard(r.sourceFreeze?.snapshotDigest===digest&&r.sourceFreeze.schema?.migrationCount===293&&r.secretsEmitted===false&&['FRONTENDS_REQUESTED_OR_PRESENT_NOT_CERTIFIED','WRITE_OUTCOME_REQUIRES_OBSERVATION'].includes(r.status),'PROMOTION_ATTEMPT_PROOF_REQUIRED');
  for(const action of writes){
   guard(fronts.some(row=>row.name===action.service)&&action.commit===target&&time(action.attemptedAt)>=time(r.startedAt)&&time(action.attemptedAt)<=time(r.finishedAt),'EXACT_PROMOTION_ATTEMPT_REQUIRED');
   attempts.push({entry,action});
  }
 }
 guard(attempts.length===2,'EXACTLY_TWO_PROMOTION_WRITES_REQUIRED');
 const frontends=fronts.map(want=>{
  const matches=attempts.filter(row=>row.action.service===want.name);
  guard(matches.length===1,'UNIQUE_FRONTEND_PROMOTION_REQUIRED');
  const {entry,action}=matches[0],current=verified.services.find(row=>row.id===want.id);
  guard(current?.commit===target&&current.status==='SUCCESS'&&UUID.test(current.deploymentId),'PROMOTED_CURRENT_TARGET_REQUIRED');
  const base={service:want.name,serviceId:want.id,deploymentId:current.deploymentId,attemptedAt:action.attemptedAt,attemptReceipt:entry.name};
  if(action.deploymentId){
   guard(entry.report.status==='FRONTENDS_REQUESTED_OR_PRESENT_NOT_CERTIFIED'&&action.deploymentId===current.deploymentId,'ACKNOWLEDGED_PROMOTION_ID_REQUIRED');
   return {...base,confirmation:'ACKNOWLEDGED',confirmedAt:entry.report.finishedAt,observationReceipt:null};
  }
  guard(entry.report.status==='WRITE_OUTCOME_REQUIRES_OBSERVATION','UNKNOWN_PROMOTION_REQUIRES_OBSERVATION');
  const observations=reports.filter(({report:r})=>{
   if(r.operation!=='read-status'||r.target!==target||r.mutations!==0||r.secretsEmitted!==false||!['NOT_CONVERGED','ALL_SEVEN_TARGET_SUCCESS'].includes(r.status)||r.sourceFreeze?.snapshotDigest!==digest||time(r.finishedAt)<time(entry.report.finishedAt))return false;
   const observed=r.services?.find(row=>row.id===want.id),prior=entry.report.services?.find(row=>row.id===want.id);
   return observed?.name===want.name&&observed.commit===target&&observed.deploymentId===current.deploymentId&&prior?.deploymentId!==current.deploymentId&&['SUCCESS','BUILDING','DEPLOYING','INITIALIZING','QUEUED','WAITING'].includes(observed.status)&&time(observed.createdAt)>=time(action.attemptedAt)&&time(observed.createdAt)<=time(entry.report.finishedAt);
  }).sort((a,b)=>time(a.report.finishedAt)-time(b.report.finishedAt));
  guard(observations.length>0,'UNKNOWN_PROMOTION_TARGET_READBACK_REQUIRED');
  return {...base,confirmation:'OBSERVED_AFTER_TIMEOUT',confirmedAt:observations[0].report.finishedAt,observationReceipt:observations[0].name};
 });
 return {mutations:2,frontends,evidence:[...new Set(frontends.flatMap(row=>[row.attemptReceipt,row.observationReceipt].filter(Boolean)))]};
}
module.exports={project};

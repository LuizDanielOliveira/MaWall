'use strict';
const KEYS=Object.freeze(['release:production:first-seen','check:production:api-version','check:production:api-fleet','check:production:admin-version','check:production:menu-version']);
const instant=value=>typeof value==='string'&&/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(value)&&Number.isFinite(Date.parse(value));
function project(snapshot,retag,basis={kind:'POST_RETAG',at:retag.finishedAt}){
 if(!instant(snapshot?.generatedAt)||!instant(retag?.finishedAt)||!instant(retag?.retagStartedAt)||Date.parse(retag.finishedAt)<Date.parse(retag.retagStartedAt)||!['POST_RETAG','POST_PUBLICATION'].includes(basis.kind)||!instant(basis.at)||Date.parse(basis.at)>Date.parse(snapshot.generatedAt))throw Error('MONITOR_TIME_BASIS_INVALID');
 if(basis.kind==='POST_RETAG'&&basis.at!==retag.finishedAt)throw Error('POST_RETAG_ACKNOWLEDGEMENT_REQUIRED');
 const target=retag.target,now=Date.parse(snapshot.generatedAt),retagMs=Date.parse(retag.finishedAt),basisMs=Date.parse(basis.at);
 if(snapshot.targetSha!==target||snapshot.retaggedAt!==retag.retagStartedAt||snapshot.watchdogVersionId!==retag.watchdogVersionId||snapshot.mutations!==0||snapshot.errors?.length!==0||snapshot.observations?.length!==5||!KEYS.every((key,index)=>snapshot.observations[index]?.key===key))throw Error('MONITOR_SNAPSHOT_BINDING_REQUIRED');
 const expected=Object.fromEntries(['restaurant-os-api','restaurant-os-web','restaurant-os-menu'].map(name=>[name,target]));
 if(!Object.entries(expected).every(([name,sha])=>snapshot.expectedServices?.[name]===sha))throw Error('MONITOR_ROSTER_BASIS_REQUIRED');
 const observations=snapshot.observations.map((row,index)=>{
  if(index===0){const at=row.firstSeenAt,validTime=instant(at)&&Date.parse(at)<=now;const currentRoster=Object.entries(expected).every(([name,sha])=>row.services?.[name]===sha);return{...row,currentRoster,afterRetag:instant(at)&&Date.parse(at)>=retagMs,passed:row.version===3&&row.releaseSha===target&&currentRoster&&validTime,proofRole:'PERSISTENT_RELEASE_ROSTER',timeSemantics:'First-seen belongs to the SHA and remains unchanged when the same SHA is retagged.'};}
  const at=row.lastObservedAt,ageSeconds=instant(at)?Math.floor((now-Date.parse(at))/1000):null,afterRetag=instant(at)&&Date.parse(at)>=retagMs,afterPublication=basis.kind==='POST_PUBLICATION'&&instant(at)&&Date.parse(at)>=basisMs,currentIdentity=row.releaseSha===target&&row.expectedSha===target;
  return{...row,ageSeconds,afterRetag,...(basis.kind==='POST_PUBLICATION'?{afterPublication}:{}),currentIdentity,passed:row.phase==='healthy'&&currentIdentity&&instant(at)&&Date.parse(at)>=basisMs&&ageSeconds>=0&&ageSeconds<=75*60,proofRole:'NATURAL_CRON_PROBE'};
 });
 const pass=observations.every(row=>row.passed);
 return{...snapshot,basis:{kind:basis.kind,at:basis.at},status:pass?(basis.kind==='POST_RETAG'?'PASS_CURRENT_RELEASE_PROBES_OBSERVED':'PASS_CURRENT_RELEASE_PROBES_AFTER_PUBLICATION'):'INCOMPLETE_INSPECT_FRESHNESS_AND_RELEASE',observations,postRetagChecksComplete:observations.slice(1).every(row=>row.phase==='healthy'&&row.currentIdentity&&row.afterRetag&&row.ageSeconds>=0&&row.ageSeconds<=75*60),limits:['The first-seen roster proves the current SHA/roster, not the latest Worker activation time.','Four probe timestamps are real persisted observations. Healthy unchanged observations may refresh only hourly.','No forced cron, product/config changes, KV writes or substitution of a scheduled outcome for probe results.']};
}
function publicationBasis(reports,retag,digest){
 const candidates=reports.filter(({report:r})=>r.operation==='read-status'&&r.status==='ALL_SEVEN_TARGET_SUCCESS'&&r.target===retag.target&&r.mutations===0&&r.secretsEmitted===false&&r.sourceFreeze?.snapshotDigest===digest&&instant(r.finishedAt)&&Date.parse(r.finishedAt)<=Date.parse(retag.retagStartedAt)&&r.services?.length===7&&retag.services?.length===7&&retag.services.every(want=>r.services.filter(row=>row.id===want.id&&row.name===want.name&&row.deploymentId===want.deploymentId&&row.commit===retag.target&&row.status==='SUCCESS'&&row.targetSuccess===true).length===1)).sort((a,b)=>Date.parse(a.report.finishedAt)-Date.parse(b.report.finishedAt));
 if(!candidates.length)throw Error('ALL_SEVEN_PUBLICATION_BASIS_REQUIRED');
 return{kind:'POST_PUBLICATION',at:candidates[0].report.finishedAt,evidence:candidates[0].name};
}
module.exports={project,publicationBasis,KEYS};

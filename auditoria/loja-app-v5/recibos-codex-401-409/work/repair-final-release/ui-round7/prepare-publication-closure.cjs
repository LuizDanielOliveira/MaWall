'use strict';
// Local projections only. No provider calls, source changes or remote writes.
const fs=require('node:fs'),path=require('node:path');
const semantics=require('./round7-monitor-semantics.cjs'),freeze=require('./round7-source-freeze.cjs');
const read=name=>JSON.parse(fs.readFileSync(path.join(__dirname,name),'utf8'));
const target='6a7196bd15751b1eb2f25e16455ac6a64faf264e',digest='c4c9ca1014c892b70aec7e391103325d2b717def0873afae78278fd60578adc1';
const reports=fs.readdirSync(__dirname).filter(name=>/^round7-executor-[a-z-]+-[0-9TZ.-]+\.json$/.test(name)).map(name=>({name,report:read(name)}));
const retags=reports.filter(({report:r})=>r.operation==='retag-watchdog'&&r.target===target&&r.mutations>0);
if(retags.length!==1)throw Error('UNIQUE_RETAG_REQUIRED');
const retag=retags[0].report;require('./round7-watchdog-readonly.cjs').approvedRetag(target,retag.retagStartedAt,[retag],freeze.summary());
const basis=semantics.publicationBasis(reports,retag,digest);
const snapshot=fs.readdirSync(__dirname).filter(name=>/^round7-watchdog-readonly-[0-9TZ.-]+\.json$/.test(name)).map(name=>({name,report:read(name)})).filter(({report:r})=>r.targetSha===target&&r.watchdogVersionId===retag.watchdogVersionId&&r.retaggedAt===retag.retagStartedAt&&r.observations?.[0]?.version===3).sort((a,b)=>Date.parse(b.report.generatedAt)-Date.parse(a.report.generatedAt))[0];
if(!snapshot)throw Error('NATURAL_PROBE_SNAPSHOT_REQUIRED');
const monitor=semantics.project(snapshot.report,retag,basis);monitor.sourceSnapshot=snapshot.name;monitor.publicationBasisEvidence=basis.evidence;
if(monitor.status!=='PASS_CURRENT_RELEASE_PROBES_AFTER_PUBLICATION')throw Error('FOUR_POST_PUBLICATION_PROBES_REQUIRED');
const monitorName='round7-watchdog-publication-readonly-'+new Date().toISOString().replace(/[:.]/g,'-')+'.json';
fs.writeFileSync(path.join(__dirname,monitorName),JSON.stringify(monitor,null,2)+'\n',{flag:'wx'});
let source=fs.readFileSync(path.join(__dirname,'assemble-production-rollout-receipt.cjs'),'utf8');
const required=[['/^round7-watchdog-readonly-[0-9TZ.-]+\\.json$/','/^round7-watchdog-publication-readonly-[0-9TZ.-]+\\.json$/'],["r.status==='PASS_CURRENT_RELEASE_PROBES_OBSERVED'","r.status==='PASS_CURRENT_RELEASE_PROBES_AFTER_PUBLICATION'"],["status:'DEPLOYED_AND_MONITORED'","status:'FECHAMENTO_PUBLICACAO'"],["'round7-production-rollout-receipt.json'","'round7-publication-closure-receipt.json'"]];
for(const[from,to]of required){if(!source.includes(from))throw Error('PUBLICATION_ASSEMBLER_ANCHOR_REQUIRED');source=source.replaceAll(from,to);}
const oldGuard=source.split(/\r?\n/).find(line=>line.startsWith('guard(monitored.report.observations.length===5'));
if(!oldGuard)throw Error('MONITOR_ASSEMBLER_GUARD_REQUIRED');
source=source.replace(oldGuard,[
 "const monitorSemantics=require('./round7-monitor-semantics.cjs');",
 "const publicationBasis=monitorSemantics.publicationBasis(reports,retagged.report,digest);",
 "const originalSnapshotName=monitored.report.sourceSnapshot;guard(/^round7-watchdog-readonly-[0-9TZ.-]+\\.json$/.test(originalSnapshotName??''),'SOURCE_MONITOR_SNAPSHOT_REQUIRED');",
 "const originalSnapshot=read(originalSnapshotName);guard(originalSnapshot.basis?.kind==='POST_RETAG'&&originalSnapshot.basis.at===retagged.report.finishedAt,'SEPARATE_POST_RETAG_STATE_REQUIRED');",
 "const publicationProjection=monitorSemantics.project(originalSnapshot,retagged.report,publicationBasis);",
 "guard(publicationProjection.status==='PASS_CURRENT_RELEASE_PROBES_AFTER_PUBLICATION'&&monitored.report.publicationBasisEvidence===publicationBasis.evidence&&monitored.report.basis?.at===publicationBasis.at&&monitored.report.generatedAt===originalSnapshot.generatedAt&&JSON.stringify(publicationProjection.observations)===JSON.stringify(monitored.report.observations),'BOUND_FOUR_POST_PUBLICATION_PROBES_REQUIRED');",
 "guard(monitored.report.observations.length===5&&monitored.report.observations[0].passed&&monitored.report.observations.slice(1).every(o=>o.passed&&o.afterPublication),'POST_PUBLICATION_MONITOR_PROOF_REQUIRED');"
 ].join('\n'));
source=source.replace('This receipt covers deployment/schema/runtime and four normal cron release probes.','This receipt closes publication/schema/runtime/UI and four normal cron probe states observed after all seven target deployments succeeded.');
source=source.replace("const pinnedWatchdog=read",[
 "report.publication={status:'CLOSED',allSevenTargetSuccessAt:publicationBasis.at,inventoryEvidence:publicationBasis.evidence,normalProbeStateEvidence:monitored.name};",
 "report.watchdog.postRetag={status:publicationProjection.postRetagChecksComplete?'COMPLETE':'INCOMPLETE_PERSISTED_OBSERVATIONS_PENDING',certified:publicationProjection.postRetagChecksComplete,acknowledgedAt:retagged.report.finishedAt,evidence:originalSnapshotName,pendingChecks:publicationProjection.observations.slice(1).filter(row=>!row.afterRetag).map(row=>({key:row.key,lastObservedAt:row.lastObservedAt,afterRetag:row.afterRetag}))};",
 "report.evidence.push(publicationBasis.evidence,originalSnapshotName);",
 "report.limits.push('This is publication closure, not DEPLOYED_AND_MONITORED after the final Worker retag. API/fleet persisted healthy times may precede that retag because identical healthy states refresh only hourly. No time was advanced or inferred from a scheduled outcome.');",
 "const pinnedWatchdog=read"
 ].join('\n'));
fs.writeFileSync(path.join(__dirname,'assemble-publication-closure-receipt.cjs'),source,{flag:'wx'});
console.log(JSON.stringify({status:'PUBLICATION_CLOSURE_ASSEMBLER_PREPARED',productionMutations:0,network:0,monitor:monitorName,publicationAt:basis.at,postRetagChecksComplete:monitor.postRetagChecksComplete}));

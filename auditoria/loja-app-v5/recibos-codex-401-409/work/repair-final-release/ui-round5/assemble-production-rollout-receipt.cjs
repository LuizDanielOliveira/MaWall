'use strict';
// Aggregate only closed operation receipts. Never reads credentials or provider raw logs.
const fs=require('node:fs'),path=require('node:path');
const target='7078515e6621347068eb719ffef06ce1af563a75';
const digest='1a4cd91c2d335614a5f4e0a512f2436c692310ac2fae06b348d04d32fee89ce7';
function guard(ok,code){if(!ok)throw Error(code);}
const read=name=>JSON.parse(fs.readFileSync(path.join(__dirname,name),'utf8'));
const reports=fs.readdirSync(__dirname).filter(name=>/^round5-executor-[a-z-]+-[0-9TZ.-]+\.json$/.test(name)).map(name=>({name,report:read(name)}));
function latest(operation,status){const found=reports.filter(({report:r})=>r.operation===operation&&r.target===target&&r.status===status).sort((a,b)=>Date.parse(b.report.finishedAt)-Date.parse(a.report.finishedAt));guard(found.length>0,'OPERATION_PROOF_MISSING');return found[0];}
const verified=latest('verify-release','WHOLE_SEVEN_STRICT293_RUNTIME_PASS');
const strict=latest('strict-schema','STRICT293_PASS');
const promoted=latest('deploy-frontends','FRONTENDS_REQUESTED_OR_PRESENT_NOT_CERTIFIED');
const restored=latest('restore-frontends','ORIGINAL_AUTODEPLOY_RESTORED');
const retagged=latest('retag-watchdog','WHOLE_RELEASE_RETAGGED_PROBES_PENDING');
const baseline=read('round5-frontend-autodeploy-baseline.json');
const monitored=fs.readdirSync(__dirname).filter(name=>/^round5-watchdog-readonly-[0-9TZ.-]+\.json$/.test(name)).map(name=>({name,report:read(name)})).filter(({report:r})=>r.status==='PASS_CURRENT_RELEASE_PROBES_OBSERVED'&&r.targetSha===target&&r.retaggedAt===retagged.report.retagStartedAt).sort((a,b)=>Date.parse(b.report.generatedAt)-Date.parse(a.report.generatedAt))[0];
guard(monitored,'POST_RETAG_MONITOR_PROOF_MISSING');
for(const {report:r}of [verified,strict,promoted,restored,retagged])guard(r.sourceFreeze?.snapshotDigest===digest&&r.sourceFreeze.count===2&&r.sourceFreeze.schema.migrationCount===293&&r.secretsEmitted===false,'FREEZE_PROOF_MISMATCH');
guard(verified.report.services.length===7&&verified.report.services.every(s=>s.commit===target&&s.status==='SUCCESS'&&s.targetSuccess===true),'SEVEN_RUNTIME_PROOF_REQUIRED');
guard(strict.report.strictSummary?.requiredConfirmed===true,'STRICT_CHECKSUM_PROOF_REQUIRED');
guard(baseline.round===5&&baseline.services.length===2&&baseline.services.every(s=>s.enabled===true),'ORIGINAL_BASELINE_MISMATCH');
guard(restored.report.mutations===2&&restored.report.actions.every(a=>a.enabled===true&&a.acknowledgedAt),'RESTORE_PROOF_REQUIRED');
guard(monitored.report.observations.length===5&&monitored.report.observations.every(o=>o.passed&&o.afterRetag),'CURRENT_MONITOR_PROOF_REQUIRED');
guard(retagged.report.mutations===1&&monitored.report.watchdogVersionId===retagged.report.watchdogVersionId,'RETAG_PROOF_REQUIRED');
const fallback=reports.filter(({report:r})=>r.operation==='deploy-backends'&&r.target===target).reduce((n,{report:r})=>n+r.mutations,0);
guard(fallback===0,'UNEXPECTED_BACKEND_FALLBACK');
const report={version:1,round:5,status:'DEPLOYED_AND_MONITORED',targetSha:target,generatedAt:new Date().toISOString(),sourceFreeze:verified.report.sourceFreeze,schemaContract:{count:293,head:verified.report.sourceFreeze.schema.migrationHead,fingerprint:verified.report.sourceFreeze.schema.schemaFingerprint,reviewedRequiredMigrationChecksumsConfirmed:true,databaseTotalMigrationCount:null},services:verified.report.services.map(s=>({name:s.name,id:s.id,deploymentId:s.deploymentId,commit:s.commit,status:s.status})),verifiedAt:verified.report.wholeSevenVerifiedAt,autodeploy:{storefront:true,web:true,restoredAt:restored.report.finishedAt,originalBaseline:'round5-frontend-autodeploy-baseline.json'},watchdog:{versionId:retagged.report.watchdogVersionId,retaggedAt:retagged.report.retagStartedAt,keepVarsPreserved:true,roster:monitored.report.expectedServices,observedAt:monitored.report.generatedAt,observations:monitored.report.observations},manualBackendFallbacks:0,postMergeOperationalWrites:promoted.report.mutations+restored.report.mutations+retagged.report.mutations,actionsDispatched:0,secretsEmitted:false,evidence:[strict.name,promoted.name,verified.name,restored.name,retagged.name,monitored.name],limits:['This receipt covers deployment/schema/runtime and four normal cron release probes.','It does not certify a real Mercado Pago payment, 3DS, physical QR scan, waiter/salon notifications or production account persistence.','This release includes the inspector CSS fix; branch catalog/QR/table enablement and browser acceptance are coordinated separately by the parent.','No Actions, forced cron, secret rotation or ambiguous mutation retry.']};
const githubName='github-automatic-deployment-status-readback.json',github=read(githubName);
guard(Array.isArray(github.runs)&&Number.isSafeInteger(github.total_count)&&github.total_count>=github.runs.length&&github.runs.every(run=>run.head_sha===target&&run.event==='deployment_status'&&run.status==='completed'&&run.conclusion==='startup_failure'&&Number.isSafeInteger(run.id)&&Number.isFinite(Date.parse(run.created_at))),'SAFE_GITHUB_AUTOMATIC_SNAPSHOT_REQUIRED');
report.manualActionsDispatched=0;delete report.actionsDispatched;
report.githubActions={manuallyDispatchedByReleaseTeam:0,automaticRunSnapshot:{evidence:githubName,fileModifiedAt:fs.statSync(path.join(__dirname,githubName)).mtime.toISOString(),reportedTotal:github.total_count,recordedRuns:github.runs.length,event:'deployment_status',status:'completed',conclusion:'startup_failure',runIds:github.runs.map(run=>run.id),scope:'Dated parent read-only snapshot. It does not claim the final global run total or a successful CI result.'}};
report.evidence.push(githubName);
report.limits[3]='No manually dispatched or rerun workflows, forced cron, secret rotation or ambiguous mutation retry. Automatic deployment_status startup failures are recorded separately from Railway success.';
fs.writeFileSync(path.join(__dirname,'round5-production-rollout-receipt.json'),JSON.stringify(report,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify({status:report.status,targetSha:target,services:report.services.length,head:report.schemaContract.head,autodeploy:report.autodeploy,watchdogVersionId:report.watchdog.versionId,monitorObservedAt:report.watchdog.observedAt,manualBackendFallbacks:0,postMergeOperationalWrites:report.postMergeOperationalWrites,manualActionsDispatched:0,githubAutomaticRunsInParentSnapshot:github.total_count}));

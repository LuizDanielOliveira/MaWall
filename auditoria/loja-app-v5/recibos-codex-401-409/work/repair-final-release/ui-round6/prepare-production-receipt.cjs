'use strict';
// Create only the round6 aggregator source. Never copy operational evidence.
const fs=require('node:fs'),path=require('node:path');
const freeze=require('./round6-source-freeze.cjs'),scope=require('./round6-new-source-scope.json');
const target=process.argv[2];
if(process.argv.length!==3||!/^[a-f0-9]{40}$/.test(target??''))throw Error('EXACT_AUTHORIZED_TARGET_REQUIRED');
const snapshot=freeze.validate(JSON.parse(fs.readFileSync(freeze.FILE,'utf8')));
if(snapshot.count!==8||JSON.stringify(snapshot.entries.map(row=>row.path).sort())!==JSON.stringify([...scope.expectedPaths].sort()))throw Error('EXACT_ROUND6_FREEZE_REQUIRED');
const destination=path.join(__dirname,'assemble-production-rollout-receipt.cjs');
if(fs.existsSync(destination))throw Error('ROUND6_RECEIPT_ASSEMBLER_ALREADY_EXISTS');
let source=fs.readFileSync(path.join(__dirname,'../ui-round5/assemble-production-rollout-receipt.cjs'),'utf8');
source=source.replaceAll('round5','round6').replaceAll('round:5','round:6').replaceAll('baseline.round===5','baseline.round===6').replaceAll('count===2','count===8')
 .replace("const target='7078515e6621347068eb719ffef06ce1af563a75';",`const target=${JSON.stringify(target)};`)
 .replaceAll('1a4cd91c2d335614a5f4e0a512f2436c692310ac2fae06b348d04d32fee89ce7',snapshot.snapshotDigest)
 .replace('This release includes the inspector CSS fix; branch catalog/QR/table enablement and browser acceptance are coordinated separately by the parent.','This release fixes authenticated session restoration and removes the temporary public cart undo surface; product photos and browser acceptance are coordinated separately by the parent.');
source=source.replace("const strict=latest('strict-schema','STRICT293_PASS');",`const strict=reports.filter(({report:r})=>r.operation==='strict-schema'&&r.target===target&&r.status==='STRICT293_PASS'&&Date.parse(r.finishedAt)<=Date.parse(verified.report.startedAt)).sort((a,b)=>Date.parse(b.report.finishedAt)-Date.parse(a.report.finishedAt))[0];guard(strict,'STRICT_BEFORE_VERIFICATION_REQUIRED');`);
const binding=`
const fronts=require('./round6-release-executor.cjs').ROSTER.slice(5);
const time=value=>typeof value==='string'?Date.parse(value):NaN;
guard(promoted.report.mutations===2&&promoted.report.actions?.length===2&&fronts.every(want=>promoted.report.actions.filter(action=>action.kind==='DEPLOY_EXACT_COMMIT'&&action.service===want.name&&action.commit===target&&action.deploymentId===verified.report.services.find(row=>row.id===want.id)?.deploymentId).length===1),'FRONTEND_PROMOTION_IDS_REQUIRED');
guard(restored.report.actions?.length===2&&fronts.every(want=>baseline.services.filter(row=>row.id===want.id&&row.name===want.name&&row.enabled===true).length===1&&restored.report.actions.filter(action=>action.kind==='AUTODEPLOY_UPDATE'&&action.serviceId===want.id&&action.service===want.name&&action.enabled===true&&time(action.attemptedAt)>=time(restored.report.startedAt)&&time(action.acknowledgedAt)>=time(action.attemptedAt)&&time(action.acknowledgedAt)<=time(restored.report.finishedAt)).length===1),'BOUND_TWO_FRONTEND_RESTORES_REQUIRED');
guard(time(strict.report.finishedAt)<=time(verified.report.startedAt)&&time(promoted.report.finishedAt)<=time(verified.report.startedAt)&&time(verified.report.finishedAt)<=time(restored.report.startedAt)&&time(restored.report.finishedAt)<=time(retagged.report.retagStartedAt)&&time(retagged.report.retagStartedAt)<=time(retagged.report.finishedAt)&&time(monitored.report.generatedAt)>=time(retagged.report.finishedAt),'OPERATION_CHRONOLOGY_REQUIRED');
guard(verified.report.services.every(want=>restored.report.services?.filter(row=>row.id===want.id&&row.deploymentId===want.deploymentId&&row.commit===target&&row.status==='SUCCESS').length===1&&retagged.report.services?.filter(row=>row.id===want.id&&row.deploymentId===want.deploymentId&&row.commit===target&&row.status==='SUCCESS').length===1)&&verified.report.services.slice(0,5).every(want=>strict.report.services?.filter(row=>row.id===want.id&&row.deploymentId===want.deploymentId&&row.commit===target).length===1),'UNCHANGED_DEPLOYMENT_IDS_REQUIRED');
guard(reports.filter(({report:r})=>r.operation==='retag-watchdog'&&r.target===target&&r.mutations>0).length===1,'UNIQUE_RETAG_WRITE_REQUIRED');
`;
source=source.replace('const report={version:1,round:6',binding+'const report={version:1,round:6');
source=source.replace("const githubName='github-automatic-deployment-status-readback.json'",`const pinnedWatchdog=read('round6-source-freeze.json').dependencyInputs.find(row=>row.path==='restaurant-os/services/external-watchdog/wrangler.jsonc');guard(pinnedWatchdog,'FROZEN_WATCHDOG_INPUT_REQUIRED');
report.watchdog.keepVarsEvidence={path:pinnedWatchdog.path,sha256:pinnedWatchdog.sha256,producerGuard:'round6-release-executor.cjs source gate requires keep_vars:true under WATCHDOG_CONFIG_IDENTITY_MISMATCH'};
report.receiptBindings={exactFrontendPromotionIds:true,exactTwoRestoredServiceIds:true,unchangedSevenDeploymentIds:true,strictBeforeVerification:true,verifyRestoreRetagChronology:true,uniqueRetagWrite:true};
const githubName='github-automatic-deployment-status-readback.json'`);
if(/round5-[a-z-]+\.(?:cjs|json)/.test(source)||!source.includes('OPERATION_CHRONOLOGY_REQUIRED')||!source.includes('keepVarsEvidence'))throw Error('ROUND6_AGGREGATOR_ISOLATION_REQUIRED');
fs.writeFileSync(destination,source,{flag:'wx'});
console.log(JSON.stringify({status:'ROUND6_RECEIPT_ASSEMBLER_PREPARED',network:0,productionMutations:0,target,freezeCount:snapshot.count,snapshotDigest:snapshot.snapshotDigest,copiedReceipts:0}));

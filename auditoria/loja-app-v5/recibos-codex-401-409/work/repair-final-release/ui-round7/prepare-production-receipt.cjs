'use strict';
// Prepare an aggregator only from helper source and this round's final freeze.
// Never copies operational receipts, baselines, freezes or GitHub snapshots.
const fs=require('node:fs'),path=require('node:path');
const freeze=require('./round7-source-freeze.cjs');
const target=process.argv[2];
if(!/^[a-f0-9]{40}$/.test(target??''))throw Error('EXACT_SHA_REQUIRED');
const manifest=JSON.parse(fs.readFileSync(path.join(__dirname,'round7-new-source-scope.json'),'utf8'));
const expected=freeze.explicitPaths(manifest);
const frozen=freeze.validate(JSON.parse(fs.readFileSync(freeze.FILE,'utf8')));
freeze.bindExplicitPaths(expected,frozen.entries.map(row=>row.path));
const output=path.join(__dirname,'assemble-production-rollout-receipt.cjs');
if(fs.existsSync(output))throw Error('ROUND7_ASSEMBLER_ALREADY_EXISTS_DO_NOT_OVERWRITE');
let value=fs.readFileSync(path.join(__dirname,'../ui-round6/assemble-production-rollout-receipt.cjs'),'utf8');
value=value.replaceAll('round6','round7').replaceAll('Round6','Round7').replaceAll('ROUND6','ROUND7');
value=value.replaceAll('baseline.round===6','baseline.round===7').replaceAll('round:6','round:7');
value=value.replace(/^const target=.*;$/m,'const target='+JSON.stringify(target)+';');
value=value.replace(/^const digest=.*;$/m,'const digest='+JSON.stringify(frozen.snapshotDigest)+';');
value=value.replaceAll('r.sourceFreeze.count===8','r.sourceFreeze.count==='+frozen.count);
value=value.replace("monitored.report.observations.every(o=>o.passed&&o.afterRetag)","monitored.report.observations[0].passed&&monitored.report.observations[0].proofRole==='PERSISTENT_RELEASE_ROSTER'&&monitored.report.observations.slice(1).every(o=>o.passed&&o.afterRetag)&&monitored.report.basis?.kind==='POST_RETAG'&&monitored.report.basis.at===retagged.report.finishedAt");
const oldPromotionDeclaration="const promoted=latest('deploy-frontends','FRONTENDS_REQUESTED_OR_PRESENT_NOT_CERTIFIED');";
if(!value.includes(oldPromotionDeclaration))throw Error('ROUND7_PROMOTION_DECLARATION_REQUIRED');
value=value.replace(oldPromotionDeclaration,"const promotionAttempts=reports.filter(({report:r})=>r.operation==='deploy-frontends'&&r.target===target&&r.mutations>0).sort((a,b)=>Date.parse(b.report.finishedAt)-Date.parse(a.report.finishedAt));guard(promotionAttempts.length>0,'PROMOTION_ATTEMPT_PROOF_MISSING');const promoted=promotionAttempts[0];");
const oldPromotionGuard=value.split(/\r?\n/).find(line=>line.startsWith('guard(promoted.report.mutations===2'));
if(!oldPromotionGuard)throw Error('ROUND7_PROMOTION_ID_GUARD_REQUIRED');
value=value.replace(oldPromotionGuard,"const frontendPromotionProof=require('./round7-frontend-promotion-proof.cjs').project(reports,target,digest,fronts,verified.report);\nguard(frontendPromotionProof.frontends.every(row=>time(row.confirmedAt)<=time(verified.report.startedAt)),'PROMOTIONS_CONFIRMED_BEFORE_VERIFICATION_REQUIRED');");
value=value.replace('This release fixes authenticated session restoration and removes the temporary public cart undo surface; product photos and browser acceptance are coordinated separately by the parent.','This release changes customer password minimum/count to five-to-128 Unicode codepoints; authenticated/customer browser acceptance is coordinated separately by the parent.');
const outputAnchor="fs.writeFileSync(path.join(__dirname,'round7-production-rollout-receipt.json')";
if(!value.includes(outputAnchor))throw Error('ROUND7_ASSEMBLER_OUTPUT_ANCHOR_REQUIRED');
const rootUiGate=[
 "report.frontendPromotions=frontendPromotionProof;report.postMergeOperationalWrites=frontendPromotionProof.mutations+restored.report.mutations+retagged.report.mutations;",
 "report.evidence.push(...frontendPromotionProof.evidence.filter(name=>!report.evidence.includes(name)));",
 "report.receiptBindings.unknownPromotionResolvedByWindowBoundTargetReadback=true;",
 "const rootUiName='root-production-ui-receipt.json',rootUi=require('./round7-password-ui-proof.cjs').project(read(rootUiName),target,frontendPromotionProof.frontends.find(row=>row.service==='storefront').confirmedAt);",
 "rootUi.evidence=require('./round7-password-ui-proof.cjs').verifyArtifacts(rootUi.evidence,__dirname);",
 "report.rootProductionUi={receipt:rootUiName,sha256:require('node:crypto').createHash('sha256').update(fs.readFileSync(path.join(__dirname,rootUiName))).digest('hex'),...rootUi};",
 "report.receiptBindings.rootPasswordUiTargetAndPostPromotion=true;report.evidence.push(rootUiName);",
 "report.limits.push('Public password form/copy acceptance comes from the target-bound root UI receipt; no production signup, password change, reset or order was submitted.');"
].join('\n');
value=value.replace(outputAnchor,rootUiGate+'\n'+outputAnchor);
if(/round6-[a-z-]+\.(?:cjs|json)/.test(value))throw Error('ROUND7_IMPORT_ISOLATION_REQUIRED');
fs.writeFileSync(output,value,{flag:'wx'});
console.log(JSON.stringify({status:'ROUND7_RECEIPT_ASSEMBLER_PREPARED',network:0,productionMutations:0,target,freezeCount:frozen.count,snapshotDigest:frozen.snapshotDigest,copiedReceipts:0}));

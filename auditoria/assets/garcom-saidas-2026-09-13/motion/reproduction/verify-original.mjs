import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {resolve,join} from 'node:path';
const base=resolve('.tmp/garcom-saidas');
const read=async path=>JSON.parse(await readFile(path,'utf8'));
const sha=async path=>createHash('sha256').update(await readFile(path)).digest('hex');
const expected='9ce6daca4752d2845691a59353e7256e1ff0cb57';
const distHash='2d29d20e8b1ad6e5121768a79971ece1401e3ae0f6dd04b8c312e1a0132792c5';
const primary=await read(join(base,'after-motion-final/results.json'));
const extras=await read(join(base,'after-motion-extra/results.json'));
const proofs=[];
for(const [name,data,count] of [['after-motion-final',primary,22],['after-motion-extra',extras,8]]){
 assert.equal(data.results.length,count);assert.equal(data.metadata.version.commit,expected);assert.equal(data.metadata.distHash,distHash);
 assert.equal(await sha(join(base,name,'harness.mjs')),data.metadata.harnessHash);assert.equal(await sha(join(base,name,'fixture.json')),data.metadata.fixtureHash);
 for(const result of data.results)assert.equal(result.verdict,'PASS',result.case.id);
 proofs.push({directory:name,cases:count,harnessSha256:data.metadata.harnessHash,fixtureSha256:data.metadata.fixtureHash,resultsSha256:await sha(join(base,name,'results.json'))});
}
const exits=[];
for(const result of primary.results){
 const s=result.departureSettled;assert.deepEqual(s.errors,[]);assert.equal(s.copies,0);assert.equal(s.ids.length,0);
 if(result.case.route!=='orders'){
  assert.equal(result.undo.mutations.length,0);assert.ok(s.mutations[0].at-result.undo.at>=4900,'five-second deadline after undo: '+result.case.id);
  assert.equal(s.mutations.length,result.case.view==='pass'?1:2);
 }else assert.equal(s.mutations.length,0);
 if(result.case.motion==='reduce'){assert.equal(s.exits.length,0);assert.equal(s.calls.length,0);continue;}
 assert.ok(s.exits.length>=1);const last=s.exits.at(-1);assert.ok(result.departureEarly.at-last.at<360,'early sample during exit: '+result.case.id);
 for(const e of s.exits){
  assert.equal(e.duration,360);assert.equal(e.inert,true);assert.equal(e.hidden,'true');assert.equal(e.ids,0);assert.equal(e.enabledControls,0);assert.equal(e.sample100.connected,true);assert.ok(Number(e.sample100.opacity)>.5);assert.equal(e.connectedAfter500,false);assert.ok(e.finishedAt-e.at>=300);assert.ok(e.finishedAt-e.at<500);
  exits.push({case:result.case.id,animationMs:e.duration,observedFinishMs:Number((e.finishedAt-e.at).toFixed(2)),opacityAt100:Number(e.sample100.opacity),earlyMs:Number((result.departureEarly.at-last.at).toFixed(2)),background:e.bg});
 }
}
const burst=extras.results.find(r=>r.case.id==='orders-burst-normal');assert.equal(burst.settled.calls.length,8);assert.equal(burst.settled.exits.length,1);assert.equal(burst.rows.filter(r=>r.visible).length,9);
const hidden=extras.results.find(r=>r.case.id==='kitchen-cancel-hidden');assert.equal(hidden.cancelled.docHidden,true);assert.equal(hidden.cancelled.copies,0);assert.equal(hidden.settled.exits.length,1);
const finalApp='cfd12947e6f9004c4649420c4c470de125ee50df';
const changed=execFileSync('git',['diff','--name-only',expected,finalApp],{encoding:'utf8'}).trim().split(/\r?\n/);
assert.deepEqual(changed,['restaurant-os/apps/web/src/i18n/locales/parts/en-US.waiter.ts','restaurant-os/apps/web/src/i18n/locales/parts/pt-BR.waiter.ts','restaurant-os/apps/web/src/waiter/waiter-service.css','restaurant-os/apps/web/src/waiter/waiter-workspace.css']);
const sourcePaths=['ui/exit-presence.tsx','ui/operational-motion.ts','ui/flip.ts','ui/use-flip.ts','kds/KdsBoard.tsx','kds/KdsTicketCard.tsx','kds/KdsTicketDetails.tsx','kds/KdsColumns.tsx','kds/KdsPassView.tsx','kds/KdsFocusView.tsx','kds/KdsFlowView.tsx','kds/kds-exit-presence.ts','kds/kds-motion.ts','kds/use-kds-motion.ts','components/orders/OrdersList.tsx','components/orders/OrdersCenter.tsx','components/orders/use-orders-row-flip.ts'];
const blobs=sourcePaths.map(path=>{const file='restaurant-os/apps/web/src/'+path;const before=execFileSync('git',['rev-parse',`${expected}:${file}`],{encoding:'utf8'}).trim();const after=execFileSync('git',['rev-parse',`${finalApp}:${file}`],{encoding:'utf8'}).trim();assert.equal(before,after);return{file,blob:before};});
const report={verdict:'PASS',verifiedAt:new Date().toISOString(),runtimeCommit:expected,distSha256:distHash,browser:primary.metadata.browser,proofs,primaryCases:22,extraCases:8,exitSamples:exits,burst:{visibleRows:9,managedAnimations:burst.settled.calls.length,exits:1,travel:7,longTasks:burst.settled.longTasks,maximumRafGapMs:burst.settled.rafMax},nativeHidden:{hidden:true,copiesAfterHide:0,noReplay:true},sourceEquivalence:{target:finalApp,onlyChangedFiles:changed,verifiedBlobs:blobs},boundary:'Chrome Windows, built artifact with mutable HTTP fixture, real advancing timers and native input/visibility. No real backend, production, OS printer or cross-device socket certification. Initial incomplete-disputes fixture and premature disabled clicks are retained as harness diagnostics, not final app failures.'};
await writeFile(join(base,'motion-browser-verification.json'),JSON.stringify(report,null,2));
console.log(JSON.stringify({verdict:report.verdict,cases:30,exitSamples:exits.length,proofs,burst:report.burst,sourceEquivalentFiles:blobs.length},null,2));

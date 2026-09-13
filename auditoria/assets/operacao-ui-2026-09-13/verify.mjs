import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
const root=new URL('./',import.meta.url),json=async p=>JSON.parse(await readFile(new URL(p,root),'utf8'));
const statics=await json('static/verdicts.json'),comparison=await json('static/comparison.json'),dynamic=await json('dynamic/verdicts.json');
const sha='cb9e6e947443fb7ac7a66a535ec3078df484f7e3',distHash='555f5c60f8323ce9eb1c08156634e1dd75ea0ab77333ac7e94d3c46f116485c4';
assert.equal(statics.artifact.manifest.commit,sha);assert.equal(statics.artifact.distHash,distHash);
assert.equal(dynamic.artifact.manifest.commit,sha);assert.equal(dynamic.artifact.distHash,distHash);
assert.equal(statics.cases.length,100);assert.equal(comparison.summary.pairedCases,100);
for(const key of ['harnessErrors','runtimeErrors','idleUnstable','horizontalOverflow','unreachable','edges','collisions','modalFailures','orderSelectionMissing'])assert.deepEqual(comparison.summary[key],[],key);
for(const c of statics.cases){assert.equal(c.status,'CAPTURED');assert.equal(c.idleGeometryStable,true);assert.equal(c.idleNewAnimationCalls,0);assert.deepEqual(c.runtimeErrors,[]);assert.deepEqual(c.consoleErrors,[]);assert.deepEqual(c.unreachableAfterScroll,[]);}
assert.equal(dynamic.cases.length,6);
for(const c of dynamic.cases){assert.equal(c.identicalRefetchNoMotion,true);assert.equal(c.filterNoMotion,true);assert.equal(c.idleNoCardAnimation,true);assert.equal(c.uniqueIds,true);assert.deepEqual(c.finalAnimations,[]);if(c.reducedHasNoCardMotion!==null)assert.equal(c.reducedHasNoCardMotion,true);else{assert.equal(c.hiddenObserved,true);assert.equal(c.animationsStopped,true);}}
const focus=statics.cases.find(c=>c.id.startsWith('54-')).focusLayout;
assert.equal(focus.sourceItems,1);assert.equal(focus.visibleItems,1);assert.equal(focus.more,null);assert.ok(focus.spaceBelowCard<=15);
const functional=await json('functional/cb9e6e94.json');assert.equal(functional.internalCode.code,'#B-C4DA68');assert.deepEqual(functional.internalCode.selected,['2100']);
assert.ok(functional.orders.results.toolsOpen.checkbox.visible&&functional.orders.results.toolsOpen.checkbox.ownsPoint);
assert.ok(functional.orders.results.before.print.visible&&!functional.orders.results.before.print.insideTools);
assert.equal(functional.orders.results.resumeClicked,true);assert.equal(functional.orders.results.resumed.resume,null);assert.deepEqual(functional.orders.results.cleared.pressed,[]);
for(const c of functional.passDetails){assert.equal(c.items,9);assert.ok(c.tabs.every(t=>t.inDetail));assert.ok(c.closed&&c.focus.connected&&c.focus.kiosk&&c.focus.fullscreen);assert.equal(c.focus.class,'kds-pass-station-link');}
for(const c of functional.richDetails){assert.equal(c.items,9);assert.ok(c.closed&&c.lastItem.visible);}
const manifest=await json('manifest.json');
for(const file of manifest.files){const bytes=await readFile(new URL(file.path,root));assert.equal(bytes.length,file.bytes,file.path);assert.equal(createHash('sha256').update(bytes).digest('hex'),file.sha256,file.path);}
console.log(JSON.stringify({staticCases:100,dynamicCases:6,edgesMeasured:comparison.summary.edgesMeasured,focusItemVisible:true,isolatedFunctionalPassed:true,manifestFiles:manifest.files.length,source:sha},null,2));

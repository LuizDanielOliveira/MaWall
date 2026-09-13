import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
const root=new URL('./',import.meta.url),json=async p=>JSON.parse(await readFile(new URL(p,root),'utf8'));
const statics=await json('static/verdicts.json'),comparison=await json('static/comparison.json'),dynamic=await json('dynamic/verdicts.json');
const sha='ba20f9f1a63b063b7f313b8db9787d07bb05ffd6',distHash='14a9766ac9a1992862f694747d04c0e6089cb633a023658936d3ededde7f6337';
assert.equal(statics.artifact.manifest.commit,sha);assert.equal(statics.artifact.distHash,distHash);
assert.equal(dynamic.artifact.manifest.commit,sha);assert.equal(dynamic.artifact.distHash,distHash);
assert.equal(statics.cases.length,100);assert.equal(comparison.summary.pairedCases,100);
for(const key of ['harnessErrors','runtimeErrors','idleUnstable','horizontalOverflow','unreachable','edges','collisions','modalFailures','orderSelectionMissing'])assert.deepEqual(comparison.summary[key],[],key);
for(const c of statics.cases){assert.equal(c.status,'CAPTURED');assert.equal(c.idleGeometryStable,true);assert.equal(c.idleNewAnimationCalls,0);assert.deepEqual(c.runtimeErrors,[]);assert.deepEqual(c.consoleErrors,[]);assert.deepEqual(c.unreachableAfterScroll,[]);}
assert.equal(dynamic.cases.length,6);
for(const c of dynamic.cases){assert.equal(c.identicalRefetchNoMotion,true);assert.equal(c.filterNoMotion,true);assert.equal(c.idleNoCardAnimation,true);assert.equal(c.uniqueIds,true);assert.deepEqual(c.finalAnimations,[]);if(c.reducedHasNoCardMotion!==null)assert.equal(c.reducedHasNoCardMotion,true);else{assert.equal(c.hiddenObserved,true);assert.equal(c.animationsStopped,true);}}
const focus=statics.cases.find(c=>c.id.startsWith('54-')).focusLayout;
assert.equal(focus.sourceItems,1);assert.equal(focus.visibleItems,1);assert.equal(focus.more,null);assert.ok(focus.spaceBelowCard<=15);
const functional=await json('functional/ba20f9f1.json');assert.equal(functional.internalCode.code,'#B-C4DA68');assert.deepEqual(functional.internalCode.selected,['2100']);
assert.ok(functional.orders.results.toolsOpen.checkbox.visible&&functional.orders.results.toolsOpen.checkbox.ownsPoint);
assert.ok(functional.orders.results.before.print.visible&&!functional.orders.results.before.print.insideTools);
assert.equal(functional.orders.results.resumeClicked,true);assert.equal(functional.orders.results.resumed.resume,null);assert.deepEqual(functional.orders.results.cleared.pressed,[]);
for(const c of functional.passDetails){assert.equal(c.items,9);assert.ok(c.tabs.every(t=>t.inDetail));assert.ok(c.closed&&c.focus.connected&&c.focus.kiosk&&c.focus.fullscreen);assert.equal(c.focus.class,'kds-pass-station-link');}
for(const c of functional.richDetails){assert.equal(c.items,9);assert.ok(c.closed&&c.lastItem.visible);}
const initialIdentity=await json('initial-load/identity.json');assert.equal(initialIdentity.version.commit,sha);assert.equal(initialIdentity.directorySha256,distHash);assert.equal(initialIdentity.sourceUnchangedDuringCopy,true);
const cls=await json('initial-load/cls-filters.json');assert.equal(cls.source,sha);assert.equal(cls.runtimeHash,distHash);assert.equal(cls.cases.length,6);
assert.deepEqual(new Set(cls.cases.map(c=>c.width+':'+c.theme)),new Set([768,1024,1100].flatMap(w=>['light','dark'].map(t=>w+':'+t))));
for(const c of cls.cases){assert.equal(c.source,sha);assert.equal(c.config.override,false);assert.ok(c.cls<=0.1);assert.deepEqual(c.errors,[]);assert.ok(c.popover.rect.x>=0&&c.popover.rect.right<=c.width);assert.ok(c.popover.controls.every(e=>e.ownsPoint));assert.ok(c.filterActions.sortClick.clicked&&c.filterActions.lateClick.clicked);assert.equal(c.filterActions.sort,'oldest');assert.equal(c.filterActions.lateChecked,true);assert.ok(c.filterActions.escape.closed);assert.equal(c.filterActions.escape.focusClass,'orders-filters-button');assert.ok(c.tools.open&&c.tools.toolsClick.clicked);assert.ok(c.tools.rect.x>=0&&c.tools.rect.right<=c.width);assert.ok(c.tools.escape.closed);assert.equal(c.tools.escape.focusClass,'orders-tools');}
for(const theme of['light','dark']){const report=await json('initial-load/official-'+theme+'.json');assert.equal(report.gate,'web-browser-quality');assert.equal(report.visualBaseline.mode,'skipped');assert.ok(report.accessibilityChecks.includes('WCAG AA text contrast'));assert.deepEqual(new Set(report.pages.map(p=>p.path)),new Set(['/app/orders','/app/kitchen','/app/bar']));assert.equal(report.pages.length,3);for(const p of report.pages){assert.equal(p.viewport,'tablet-landscape');assert.ok(p.performance.cumulativeLayoutShift<=0.1);assert.deepEqual(p.interaction.failures,[]);}}
const geometry=await json('static/representative-geometry.json'),current=geometry.cases.find(c=>c.source===sha);assert.ok(current);assert.equal(current.content.rect.h,394);assert.equal(current.reader.rect.h,382);assert.equal(current.list.rect.h,311);assert.equal(current.documentOverflowY,0);assert.equal(current.list.scrollTop,0);assert.equal(current.stable,true);
const manifest=await json('manifest.json');
for(const file of manifest.files){const bytes=await readFile(new URL(file.path,root));assert.equal(bytes.length,file.bytes,file.path);assert.equal(createHash('sha256').update(bytes).digest('hex'),file.sha256,file.path);}
console.log(JSON.stringify({staticCases:100,dynamicCases:6,edgesMeasured:comparison.summary.edgesMeasured,focusItemVisible:true,isolatedFunctionalPassed:true,initialClsAndFilters:6,officialContrastAndPerformance:6,manifestFiles:manifest.files.length,source:sha},null,2));

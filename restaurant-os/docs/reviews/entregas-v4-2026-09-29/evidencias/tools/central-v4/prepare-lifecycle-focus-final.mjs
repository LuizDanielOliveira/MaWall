import {readFileSync,writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
let source=readFileSync('.tmp/bench-delivery-scenarios.lifecycle.mjs','utf8');
const anchor='      const canonicalAfterTabs = await readCanonical();';
if(!source.includes(anchor))throw Error('Lifecycle template changed');
source=source.replace(anchor,anchor+`
      const tabsHeap = await heapSnapshotSummary(page,{dumpTo:'.tmp/lifecycle-focus-fixed-tabs20.heapsnapshot.gz'});
      const moreTabs = await heapCycles(page,20);
      await cleanInstrument();
      const afterMoreTabs = await domCounters(page);
      const afterMoreTabsCensus = await listenerCensus(page);
      const canonicalAfterMoreTabs = await readCanonical();
      const moreTabsHeap = await heapSnapshotSummary(page,{dumpTo:'.tmp/lifecycle-focus-fixed-tabs40.heapsnapshot.gz'});`);
source=source.replace('        beforeCensus,afterInspectorCensus,afterTabsCensus,','        beforeCensus,afterInspectorCensus,afterTabsCensus,\n        moreTabs,afterMoreTabs,afterMoreTabsCensus,canonicalAfterMoreTabs,tabsHeap,moreTabsHeap,');
writeFileSync('.tmp/bench-delivery-scenarios.lifecycle-focus-final.mjs',source);
writeFileSync('.tmp/lifecycle-focus-final-generation.json',JSON.stringify({at:new Date().toISOString(),generatedSha256:createHash('sha256').update(source).digest('hex'),method:'Additional20tabcycles after the original20; compare canonical state, DOM/listener census and post-GC heaps within one mounted page. Initial inspector/tab cycles remain recorded; no latency acceptance.'},null,2)+'\n');


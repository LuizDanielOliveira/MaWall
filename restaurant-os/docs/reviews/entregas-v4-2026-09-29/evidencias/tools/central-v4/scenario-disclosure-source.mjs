async function scenarioDestinations(context) {
 const cells=[];
 for(const profile of ['pico','estresse']){
  const snapshot=generateDeliverySnapshot(profile,context.options.seed,{now:new Date().toISOString()}),runs=[],warmups=[];
  for(let index=0;index<context.options.runs+context.options.warmup;index++){
   const opened=await openPage(context,{snapshot,mutations:false});const {page}=opened;
   try{
    await requireCount(page,'.rd-map-destinations summary',n=>n===1,5000);
    const before=await evaluate(page,`(() => {const details=document.querySelector('.rd-map-destinations');if(details.open||details.querySelector('li'))throw Error('DESTINATIONS_NOT_COLD');return {diag:__mawallBench.mapDiag(),nodes:document.querySelectorAll('*').length};})()`);
    await evaluate(page,`(() => {const state=window.__disclosurePaint={domAt:null,proxyAt:null};const observer=new MutationObserver(()=>{const first=document.querySelector('.rd-map-destinations[open] li button');if(!first)return;state.domAt=performance.now();observer.disconnect();requestAnimationFrame(()=>{const channel=new MessageChannel();channel.port1.onmessage=()=>{state.proxyAt=performance.now();channel.port1.close();channel.port2.close();};channel.port2.postMessage(null);});});observer.observe(document.querySelector('.rd-map-destinations'),{childList:true,subtree:true,attributes:true});})()`);
    await bench(page,"bench.startWindow('disclosure-open')");
    const tap=await tapAndStamp(page,'.rd-map-destinations summary');if(!tap)throw Error('DESTINATIONS_TAP_MISSING');
    await requireCount(page,'.rd-map-destinations[open] li',n=>n===before.diag.markersLight,5000);
    await delay(500);
    const interaction=await interactionAfter(page,tap),window=await bench(page,"bench.stopWindow('disclosure-open')");
    const after=await evaluate(page,`({diag:__mawallBench.mapDiag(),nodes:document.querySelectorAll('*').length,buttons:document.querySelectorAll('.rd-map-destinations li button').length,disabled:document.querySelectorAll('.rd-map-destinations li button:disabled').length,paint:window.__disclosurePaint})`);
    if(after.diag.mapCreated!==before.diag.mapCreated||after.buttons!==before.diag.markersLight||after.disabled||!Number.isFinite(after.paint.domAt)||after.paint.domAt<tap.at)throw Error('DESTINATIONS_IDENTITY_OR_CONTENT_FAILED');
    await clickSelector(page,'.rd-map-destinations summary');await requireCount(page,'.rd-map-destinations li',n=>n===0,5000);
    const errors=await runtimeErrors(page);if(errors.length)throw Error('DESTINATIONS_RUNTIME_ERRORS');
    const result={before,after,interaction,window:summarizeWindow(window),feedbackDomMs:after.paint.domAt-tap.at,feedbackProxyMs:after.paint.proxyAt===null?null:after.paint.proxyAt-tap.at,errors};
    (index<context.options.warmup?warmups:runs).push(result);process.stdout.write(`[destinations] ${profile} ${index+1}: ${result.feedbackDomMs.toFixed(2)}ms DOM, ${result.window.longtasks.count} LT\n`);
   }finally{await opened.close();}
  }
  cells.push({profile,snapshot:snapshotSummary(snapshot),runs,warmups});
 }
 return {cells,method:'New disclosure first-open diagnostic with complete 250/1000 fixtures, context-isolated page, native click and full-count guard. DOM/rAF-channel proxy are not paint; nearby legacy EventTiming diagnostic only. Used to detect deferred construction cost before the longer matrix, not to approve five-run budgets.'};
}

async function scenarioColdSurfaces(context) {
  const {options}=context;
  const at=new Date().toISOString();
  const snapshot=generateDeliverySnapshot('pico',options.seed,{now:at});
  const fixtures=Array.from({length:30},(_,index)=>({runId:`cold-run-${String(index+1).padStart(6,'0')}`,receiptId:`cold-receipt-${String(index+1).padStart(6,'0')}`,at,settled:true}));
  const history=historyPage(fixtures.map(f=>historyItem({...f,financialState:'SETTLED',pendingReason:null,closedAt:at,countedCashCents:10000,differenceCents:0})),{asOf:at,nextCursor:null,hasMore:false,pendingCount:0});
  const receipt=staffReceipt(fixtures[0]);
  const cells=[];
  for(const latencyMs of options.latencies){
    const runs=[],warmups=[];
    for(let index=0;index<options.runs+options.warmup;index++){
      const opened=await openPage(context,{snapshot,mutations:false});
      const {page}=opened;
      try{
        await evaluate(page,`(() => {
          const base=globalThis.fetch;
          const history=${JSON.stringify(history)},receipt=${JSON.stringify(receipt)};
          const state=globalThis.__coldSurfaceFixture={requests:[]};
          globalThis.fetch=(input,init={})=>{
            const raw=typeof input==='string'?input:input.url;const url=new URL(raw,location.href);
            const method=String(init.method||'GET').toUpperCase();
            const isHistory=url.pathname==='/api/delivery/runs';
            const isReceipt=url.pathname==='/api/delivery/runs/${fixtures[0].runId}/receipt';
            if(url.origin!==location.origin||method!=='GET'||(!isHistory&&!isReceipt))return base(input,init);
            state.requests.push({path:url.pathname,method,at:performance.now()});
            return new Promise(resolve=>setTimeout(()=>resolve(new Response(JSON.stringify(isHistory?history:receipt),{headers:{'Content-Type':'application/json','Cache-Control':'no-store'}})),${latencyMs}));
          };
        })()`);
        const gesture=async(name,selector,feedbackSelector,readySelector)=>{
          // First-use evidence must begin absent. A retained/hidden panel cannot
          // satisfy the next gesture or produce a negative feedback duration.
          await evaluate(page,`(() => {
            const name=${JSON.stringify(name)};
            const feedbackSelector=${JSON.stringify(feedbackSelector)};
            const readySelector=${JSON.stringify(readySelector)};
            if(document.querySelector(feedbackSelector)||document.querySelector(readySelector))throw Error('COLD_SURFACE_ALREADY_PRESENT:'+name);
            const bench=globalThis.__mawallBench;
            const state={armedAt:performance.now(),feedback:{metAt:null},ready:{metAt:null},timeline:[],overflow:false,sampling:{calls:0,totalMs:0,maxMs:0,method:'MutationObserver plus bounded rAF to observe CSS animation visibility; durations include this instrumentation and are never discounted.'}};
            const identities=new WeakMap();let nextIdentity=0,lastSignature=null;
            const visible=(selector)=>{
              for(const element of document.querySelectorAll(selector)){
                if(!element.isConnected||element.closest('[hidden],[aria-hidden="true"],[inert]'))continue;
                const box=element.getBoundingClientRect();
                if(!(box.width>0&&box.height>0&&box.right>0&&box.bottom>0&&box.left<innerWidth&&box.top<innerHeight))continue;
                let shown=true;
                for(let node=element;node;node=node.parentElement){
                  const style=getComputedStyle(node);
                  if(style.display==='none'||style.visibility==='hidden'||style.visibility==='collapse'||Number(style.opacity)===0){shown=false;break;}
                }
                if(!shown)continue;
                if(!identities.has(element))identities.set(element,++nextIdentity);
                return {node:identities.get(element),kind:element.matches('.rd-inspector-loading')?'loading':element.matches('.rr-receipt, .rr-receipt *')?'receipt-content':'panel-or-history-content',text:element.textContent.trim().replace(/\\s+/g,' ').slice(0,160),rect:{left:box.left,top:box.top,width:box.width,height:box.height}};
              }
              return null;
            };
            const observe=()=>{
              const sampleStartedAt=performance.now();
              const feedback=visible(feedbackSelector),ready=visible(readySelector),at=performance.now();
              if(feedback&&state.feedback.metAt===null)state.feedback={metAt:at,observation:feedback};
              if(ready&&state.ready.metAt===null)state.ready={metAt:at,observation:ready};
              bench.conditions[name+'Feedback']=state.feedback;
              bench.conditions[name+'Ready']=state.ready;
              const signature=JSON.stringify({feedback,ready});
              if(signature!==lastSignature){
                if(state.timeline.length===128)state.overflow=true;
                else state.timeline.push({at,feedback,ready});
                lastSignature=signature;
              }
              const cost=performance.now()-sampleStartedAt;
              state.sampling.calls++;state.sampling.totalMs+=cost;state.sampling.maxMs=Math.max(state.sampling.maxMs,cost);
            };
            const observer=new MutationObserver(observe);
            let frame=0,active=true,timeout;
            state.stop=()=>{active=false;observer.disconnect();cancelAnimationFrame(frame);clearTimeout(timeout);};
            globalThis.__coldSurfaceMeasurements??={};
            globalThis.__coldSurfaceMeasurements[name]=state;
            observe();
            observer.observe(document,{childList:true,subtree:true,attributes:true,characterData:true});
            const sampleFrame=()=>{if(!active)return;observe();frame=requestAnimationFrame(sampleFrame);};
            frame=requestAnimationFrame(sampleFrame);
            timeout=setTimeout(state.stop,${latencyMs+9000});
          })()`);
          await bench(page,`bench.startWindow('${name}')`);
          const tap=await tapAndStamp(page,selector);
          if(!tap)throw Error(`COLD_SURFACE_TARGET_MISSING:${name}`);
          const interaction=await interactionAfter(page,tap);
          const feedback=await waitCondition(page,`${name}Feedback`,5000);
          const ready=await waitCondition(page,`${name}Ready`,latencyMs+7000);
          if(![tap.at,feedback?.metAt,ready?.metAt].every(Number.isFinite)||feedback.metAt<tap.at||ready.metAt<tap.at)throw Error(`COLD_SURFACE_NOT_READY_OR_PREGESTURE:${name}`);
          const observed=await evaluate(page,`(() => {const state=globalThis.__coldSurfaceMeasurements[${JSON.stringify(name)}];state.stop();return {armedAt:state.armedAt,feedback:state.feedback,ready:state.ready,timeline:state.timeline,overflow:state.overflow,sampling:state.sampling};})()`);
          if(observed.overflow)throw Error(`COLD_SURFACE_OBSERVATION_OVERFLOW:${name}`);
          // The non-traced primary run records DOM only. The supplement can
          // prove the state that existed at the exact click's presentation;
          // never attach a nearby frame or assume the first loader survived.
          const traced=interaction?.presentation;
          let feedbackPresentation={confirmed:false,reason:traced?'exact-gesture-presentation-not-proven':'trace-not-collected'};
          if(traced?.presentationConfirmed){
            const down=traced.paired.find(event=>event.type==='pointerdown');
            const clickProof=traced.proofs.find(event=>event.type==='click');
            const native=interaction.nativeGesture?.gestures??[];
            const trusted=['pointerdown','pointerup','click'].every(type=>native.filter(event=>event.name===type&&event.trusted).length===1);
            const originUs=down?.startUs-down?.stamp*1000;
            const presentationUs=clickProof?.presentationUs;
            const pagePresentationMs=(presentationUs-originUs)/1000;
            if(trusted&&clickProof?.confirmed&&[originUs,presentationUs,pagePresentationMs,down?.startUs].every(Number.isFinite)&&pagePresentationMs>=tap.at){
              const stateAtPresentation=observed.timeline.filter(entry=>entry.at<=pagePresentationMs).at(-1);
              const observation=stateAtPresentation?.ready??stateAtPresentation?.feedback;
              const observedAt=stateAtPresentation?.at;
              const nextObservation=observed.timeline.find(entry=>entry.at>pagePresentationMs)?.at??null;
              if(observation&&Number.isFinite(observedAt)&&observedAt>=tap.at){
                feedbackPresentation={confirmed:true,kind:stateAtPresentation.ready?'terminal-content-by-presentation':observation.kind==='loading'?'visible-loading-by-presentation':'visible-panel-by-presentation',observation,observedAt,observedUs:originUs+observedAt*1000,presentationUs,pagePresentationMs,nextObservation,originUs,durationMs:(presentationUs-down.startUs)/1000,reason:'visible-dom-state-before-exact-click-presentation-on-same-gesture'};
              }else feedbackPresentation={confirmed:false,reason:'no-visible-feedback-observed-before-exact-presentation',originUs,presentationUs,pagePresentationMs};
            }else feedbackPresentation={confirmed:false,reason:'untrusted-or-nonfinite-gesture-clock'};
          }
          const window=await bench(page,`bench.stopWindow('${name}')`);
          return {feedbackMs:feedback.metAt-tap.at,readyMs:ready.metAt-tap.at,feedbackEvidence:observed,feedbackPresentation,interaction,window:summarizeWindow(window)};
        };
        if(!await clickSelector(page,'.rd-tabs .rd-tab[data-tone="collect"]'))throw Error('COLLECT_TAB_MISSING');
        await requireCount(page,'.rd-band-history',n=>n===1,5000);
        const historyOpen=await gesture('history','.rd-band-history','.rd-inspector','.rr-history .rr-line-button');
        await requireCount(page,'.rr-history .rr-line-button',n=>n===30,5000);
        const receiptOpen=await gesture('receipt','.rr-history .rr-line-button','.rd-inspector-loading, .rr-receipt','.rr-receipt .rr-head');
        const inventory=await evaluate(page,`({requests:globalThis.__coldSurfaceFixture.requests,historyCount:${history.items.length},receiptCode:document.querySelector('.rr-head')?.textContent??null,translationKeysVisible:/runReceipt\\.[A-Za-z]/.test(document.querySelector('#rd-inspector')?.textContent??'')})`);
        const errors=await runtimeErrors(page);
        const mutations=await bench(page,"bench.requests.filter(x=>x.method!=='GET')");
        const ok=errors.length===0&&mutations.length===0&&inventory.requests.length===2&&!inventory.translationKeysVisible;
        if(!ok)throw Error(`COLD_SURFACE_INVALID:${JSON.stringify({errors,mutations,inventory})}`);
        const result={ok,history:historyOpen,receipt:receiptOpen,inventory,errors,mutations};
        (index<options.warmup?warmups:runs).push(result);
        process.stdout.write(`[superficies] ${latencyMs}ms ${index<options.warmup?'aquecimento':'medida'} ${index+1}: Historico ${historyOpen.feedbackMs.toFixed(1)}ms; Recibo ${receiptOpen.feedbackMs.toFixed(1)}ms; ready ${receiptOpen.readyMs.toFixed(1)}ms\n`);
      }finally{await opened.close();}
    }
    cells.push({latencyMs,runs,warmups});
  }
  return {profile:'pico',snapshot:snapshotSummary(snapshot),cells};
}


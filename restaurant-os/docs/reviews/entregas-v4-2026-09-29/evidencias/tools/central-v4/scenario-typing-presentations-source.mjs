async function scenarioTypingPresentation(context) {
  const runs=[],warmups=[];
  const snapshot=generateDeliverySnapshot('estresse',context.options.seed,{now:new Date().toISOString()});
  for(let index=0;index<context.options.runs+context.options.warmup;index++) {
    const opened=await openPage(context,{snapshot,mutations:false});
    const {page}=opened;
    try {
      if(!await clickSelector(page,'.rd-tabs .rd-tab[data-tone="dispatched"]'))throw Error('TYPING_TAB_MISSING');
      await requireCount(page,'.rd-run-card',n=>n>0,5000);
      if(!(await typeSearch(page,'')).done)throw Error('TYPING_INPUT_MISSING');
      const frameId=(await page.send('Page.getFrameTree')).frameTree.frame.id;
      await evaluate(page,`(() => {
        globalThis.__typingPresentation={gestures:[],window:{domAt:null},expected:''};
        for(const name of ['keydown','keypress','beforeinput','input','keyup'])document.addEventListener(name,event=>{
          const state=globalThis.__typingPresentation;
          state.gestures.push({name,stamp:event.timeStamp,trusted:event.isTrusted});
          if(name==='input'&&event.target===document.querySelector('.rd-triage-search input')&&event.target.value===state.expected)state.window.domAt=performance.now();
        },true);
      })()`);
      const keys=[];
      for(let position=0;position<8;position++) {
        const expected='0'.repeat(position+1);
        await evaluate(page,`Object.assign(globalThis.__typingPresentation,{gestures:[],window:{domAt:null},expected:${JSON.stringify(expected)}});true`);
        const capture=await beginInteractionTrace(page);
        await key(page,{key:'0',code:'Digit0',text:'0',windowsVirtualKeyCode:48});
        await delay(350);
        const sample=await evaluate(page,'globalThis.__typingPresentation');
        await mkdir(presentationFolder,{recursive:true});
        const path=resolve(presentationFolder,'key-'+(++presentationSequence)+'.json');
        await capture.stop(path);
        const proof=await inspectInteractionTrace(path,sample,frameId);
        const value=await evaluate(page,"document.querySelector('.rd-triage-search input')?.value");
        if(value!==expected)throw Error('TYPING_VALUE_INCORRECT');
        keys.push({position:position+1,sample,proof});
      }
      const errors=await runtimeErrors(page),mutations=await bench(page,"bench.requests.filter(x=>x.method!=='GET')");
      if(errors.length||mutations.length)throw Error('TYPING_RUNTIME_ERROR_OR_MUTATION');
      const result={keys,errors,mutations};
      (index<context.options.warmup?warmups:runs).push(result);
      process.stdout.write(`[typing-presentation] ${index<context.options.warmup?'warmup':'measured'} ${index+1}: ${keys.filter(k=>k.proof.gestureMeasurementComplete).length}/8 exact gesture proofs\n`);
    } finally {await opened.close();}
  }
  return {profile:'estresse',snapshot:snapshotSummary(snapshot),runs,warmups,method:'Separate trace supplement: same eight zero keys and full-to-empty filter path, each key individually traced. Native input value is observed within keypress and correlated with exact presentation; missing/fallback endpoints remain explicit. Trace startup/350ms drain between keys differ from primary cadence, so this does not replace primary latency.'};
}

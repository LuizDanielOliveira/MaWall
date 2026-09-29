async function scenarioColdPanels(context) {
  const results=[];
  for(const locale of ['pt-BR','en-US']) for(const surface of ['inspector','simulation','courier']) {
    const localized={...context,fixtureScript:context.fixtureScript.replace(/locale: "pt-BR"/g,`locale: "${locale}"`).replace(/"locale":"pt-BR"/g,`"locale":"${locale}"`)};
    const opened=await openPage(localized,{snapshot:generateDeliverySnapshot('pico',context.options.seed,{now:new Date().toISOString()}),mutations:false});
    const {page}=opened;const pending=[];
    const listener=event=>{const message=JSON.parse(String(event.data));if(message.method==='Fetch.requestPaused')pending.push(message.params);};
    page.socket.addEventListener('message',listener);
    const release=async()=>{for(const item of pending.splice(0))await page.send('Fetch.continueRequest',{requestId:item.requestId});await page.send('Fetch.disable');};
    try {
      const patterns=surface==='inspector'?['*RunInspector-*.js']:surface==='simulation'?['*RouteSimulationPanel-*.js']:['*CourierOperationsModal-*.js','*deliveryOnDemand-*.js'];
      await page.send('Fetch.enable',{patterns:patterns.map(urlPattern=>({urlPattern,requestStage:'Request'}))});
      let trigger,loading,ready,close;
      if(surface==='inspector') {
        await clickSelector(page,'.rd-tabs .rd-tab[data-tone="collect"]');
        await requireCount(page,'.rd-band-history',n=>n===1,5000);
        trigger='.rd-band-history';loading='#rd-inspector[data-loading="true"]';ready='#rd-inspector:not([data-loading])';close=`${loading} button`;
      } else if(surface==='simulation') {
        await evaluate(page,`(() => {const original=globalThis.fetch;globalThis.fetch=(input,init={})=>{const path=new URL(typeof input==='string'?input:input.url,location.href).pathname;let body;if(path==='/api/delivery/address/search')body={originConfigured:false,candidates:[{id:'cold-address',label:'Rua Nova, 200',fullLabel:'Rua Nova, 200, Centro',lat:-23.5,lng:-47.4}]};if(path==='/api/delivery/quote')body={lat:-23.5,lng:-47.4,label:'Rua Nova, 200',distanceKm:null,feeCents:null,outOfRange:false,originConfigured:false,estimated:false,etaMinutes:null,geometry:null,zoneIndex:null,maxKm:20,courierPay:null};return body?Promise.resolve(new Response(JSON.stringify(body),{headers:{'Content-Type':'application/json'}})):original(input,init);};})()`);
        await evaluate(page,`globalThis.__coldFetchPaths=[];const saved=globalThis.fetch;globalThis.fetch=(input,init)=>{globalThis.__coldFetchPaths.push({url:typeof input==='string'?input:input.url,method:init?.method});return saved(input,init);};true`);
        const typed=await typeSearch(page,'Rua Nova 200');
        if(!typed.done)throw Error('Search gesture failed: '+JSON.stringify(typed));
        try {await requireCount(page,'.rd-island-opt',n=>n===1,5000);} catch(error) {
          process.stdout.write(JSON.stringify(await evaluate(page,`({input:document.querySelector('.rd-triage-search input')?.value,found:document.querySelector('.rd-island-found')?.textContent,paths:globalThis.__coldFetchPaths,errors:globalThis.__mawallBench.errors})`))+'\n');throw error;
        }
        trigger='.rd-island-opt';loading='.rd-sim-panel[data-loading="true"]';ready='.rd-sim-panel:not([data-loading])';close=`${loading} button`;
      } else {
        await clickSelector(page,'details.rd-couriers > summary');
        trigger='.rd-team-register';loading='.rd-modal[aria-label]';ready='#courier-modal-title';close='.rd-modal-head button';
      }
      if(!await clickSelector(page,trigger))throw Error(`Missing ${surface} trigger`);
      await requireCount(page,`${loading} [role="status"]`,n=>n===1,5000);
      const placeholder=await evaluate(page,`({lang:document.documentElement.lang,status:document.querySelector(${JSON.stringify(loading+' [role="status"]')})?.textContent,focusInside:document.querySelector(${JSON.stringify(loading)})?.contains(document.activeElement),busyStatus:!!document.querySelector(${JSON.stringify(loading+' [role="status"]')})?.closest('[aria-busy="true"]'),id:document.querySelector(${JSON.stringify(loading)})?.id})`);
      for(let attempt=0;pending.length===0&&attempt<100;attempt++)await delay(20);
      if(!pending.length||!placeholder.status?.trim()||placeholder.busyStatus)throw Error(`Invalid cold state ${surface}: ${JSON.stringify({placeholder,pending:pending.length,assets:await evaluate(page,"performance.getEntriesByType('resource').filter(x=>/CourierOperationsModal|deliveryOnDemand/.test(x.name)).map(x=>({url:x.name,transfer:x.transferSize,type:x.initiatorType}))")})}`);
      await clickSelector(page,close);
      await requireCount(page,loading,n=>n===0,3000);
      const held=pending.map(x=>new URL(x.request.url).pathname);
      await release();await delay(600);
      const resurrected=await evaluate(page,`!!document.querySelector(${JSON.stringify(ready)})`);
      if(resurrected)throw Error(`Cancelled ${surface} reopened after asset completion`);
      if(!await clickSelector(page,trigger))throw Error(`Missing reopen ${surface} trigger`);
      await requireCount(page,ready,n=>n===1,5000);
      const loaded=await evaluate(page,`({lang:document.documentElement.lang,text:document.querySelector(${JSON.stringify(surface==='courier'?'.rd-modal':ready)})?.textContent,rawKeys:/delivery\\.couriers\\.|common\\.loading|common\\.close/.test(document.querySelector(${JSON.stringify(surface==='courier'?'.rd-modal':ready)})?.textContent??'')})`);
      if(loaded.rawKeys||loaded.lang!==locale)throw Error(`Localization failed ${surface}: ${JSON.stringify(loaded)}`);
      if(surface==='courier'&&!(locale==='pt-BR'?/Nome completo/:/Full name/).test(loaded.text))throw Error('Registration catalog absent');
      const errors=await runtimeErrors(page);const mutations=await bench(page,"bench.requests.filter(x=>x.method!=='GET')");
      if(errors.length||mutations.length)throw Error(`Cold panel errors ${JSON.stringify({errors,mutations})}`);
      results.push({locale,surface,held,placeholder,loaded:{lang:loaded.lang,rawKeys:loaded.rawKeys},cancelledWhileAssetPending:true,noResurrection:true,errors,mutations,ok:true});
      process.stdout.write(`[cold-panels] ${locale} ${surface}: localized fallback, cancel, late asset, reopen PASS\n`);
    } finally {
      await release().catch(()=>{});page.socket.removeEventListener('message',listener);await opened.close();
    }
  }
  return {diagnostic:true,method:'Functional only: native CDP clicks; requested dynamic assets paused before first download. Separate pages/locales. No latency acceptance inferred.',results};
}


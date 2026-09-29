async function scenarioLocality(context) {
  const {options}=context;
  const snapshot=generateDeliverySnapshot('pico',options.seed,{now:new Date().toISOString()});
  const runs=[],warmups=[];
  for(let index=0;index<options.runs+options.warmup;index++){
    const opened=await openPage(context,{snapshot,mutations:false});
    const {page}=opened;
    try{
      await evaluate(page,"globalThis.__localityMapNode=document.querySelector('.rd-map.leaflet-container');true");
      const readState=()=>bench(page,`({diag:bench.mapDiag(),requests:bench.requests.length,sameMap:globalThis.__localityMapNode===document.querySelector('.rd-map.leaflet-container'),theme:document.documentElement.dataset.theme})`);
      const phase=async(name,action)=>{
        const before=await readState();await bench(page,`bench.startWindow('${name}')`);
        const value=await action();await delay(400);
        const window=await bench(page,`bench.stopWindow('${name}')`),after=await readState();
        const requests=await bench(page,`bench.requests.slice(${before.requests})`);
        if(!after.sameMap||after.diag?.mapCreated!==before.diag?.mapCreated)throw Error(`LOCALITY_MAP_RECREATED:${name}`);
        if(requests.some(r=>r.method!=='GET'||/geometry|route-options|receipt|\/runs$/.test(r.path)))throw Error(`LOCALITY_UNEXPECTED_REQUEST:${name}`);
        return {before,after,value,requests,window:summarizeWindow(window)};
      };
      const theme=await phase('theme',async()=>{
        const tap=await tapAndStamp(page,'.ros-theme-toggle');if(!tap)throw Error('THEME_BUTTON_MISSING');
        const interaction=await interactionAfter(page,tap);await delay(650);
        const actual=await evaluate(page,'document.documentElement.dataset.theme');
        if(actual!=='dark')throw Error('THEME_DID_NOT_CHANGE');return {interaction,actual};
      });
      const hover=await phase('hover',async()=>{
        const box=await rectOf(page,'.rd-panel .rd-row');if(!box)throw Error('HOVER_CARD_MISSING');
        for(let j=0;j<8;j++){await mouse(page,'mouseMoved',box.x+(j%2?12:0),box.y);await delay(40);}
        await mouse(page,'mouseMoved',1,1);return {moves:8};
      });
      const selection=await phase('selection',()=>selectCards(page,5));
      if(!await clickSelector(page,'.rd-tabs .rd-tab[data-tone="collect"]'))throw Error('COLLECT_TAB_MISSING');
      await requireCount(page,'.rd-collect-difference-toggle',n=>n>0,5000);
      const money=await phase('money',async()=>{
        const tap=await tapAndStamp(page,'.rd-collect-difference-toggle');if(!tap)throw Error('MONEY_BUTTON_MISSING');
        await requireCount(page,'.rd-collect-difference .rd-collect-money input',n=>n>0,5000);
        if(!await clickSelector(page,'.rd-collect-difference .rd-collect-money input'))throw Error('MONEY_INPUT_MISSING');
        for(const character of '123,45'){await key(page,{key:character,text:character,code:character===','?'Comma':`Digit${character}`,windowsVirtualKeyCode:character.charCodeAt(0)});await delay(40);}
        const value=await evaluate(page,"document.querySelector('.rd-collect-difference .rd-collect-money input')?.value");
        if(value!=='123,45')throw Error('MONEY_DRAFT_NOT_RENDERED');return {value};
      });
      const errors=await runtimeErrors(page);if(errors.length)throw Error(`LOCALITY_RUNTIME_ERRORS:${JSON.stringify(errors)}`);
      const result={ok:true,theme,hover,selection,money,errors};(index<options.warmup?warmups:runs).push(result);
      process.stdout.write(`[localidade] ${index<options.warmup?'aquecimento':'medida'} ${index+1}: mapa preservado; tema, hover, selecao e dinheiro sem mutacao/rota externa\n`);
    }finally{await opened.close();}
  }
  return {profile:'pico',snapshot:snapshotSummary(snapshot),runs,warmups};
}

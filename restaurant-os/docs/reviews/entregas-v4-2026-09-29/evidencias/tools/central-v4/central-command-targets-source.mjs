function chooseCanonicalCommandTargets(snapshot) {
  const order = (a, b) => a.id.localeCompare(b.id);
  const delivery = snapshot.deliveries.filter(row => row.status === 'ASSIGNED' && row.courierId).sort(order)[0];
  const run = snapshot.runs.filter(row => row.phase === 'AT_STORE' && row.collect?.eligible && row.collect.blockers.length === 0 && row.collect.unknown.length === 0 && Number.isSafeInteger(row.collect.expectedCashCents)).sort(order)[0];
  const stop = run && snapshot.deliveries.find(row => run.stopIds.includes(row.id));
  if (!delivery || !run || !stop || !/^FX-\d{6}$/.test(delivery.code) || !/^FX-\d{6}$/.test(stop.code)) throw Error('CANONICAL_COMMAND_TARGET_MISSING');
  return {
    dispatch: {id: delivery.id, code: delivery.code, courierId: delivery.courierId, routeIndex: 0},
    collect: {id: run.id, code: stop.code, summaryVersion: run.collect.summaryVersion, expectedCashCents: run.collect.expectedCashCents, version: run.version, stopIds: [...run.stopIds]},
    fullFixture: {deliveries: snapshot.deliveries.length, runs: snapshot.runs.length, deliveryIds: snapshot.deliveries.map(row => row.id).sort(), runIds: snapshot.runs.map(row => row.id).sort()},
    policy: 'First ID-sorted ASSIGNED delivery with courier; first ID-sorted AT_STORE run with no blockers/unknown money. Same IDs/search gestures on both builds. No per-build DOM selection and no fixture thinning.',
  };
}

async function installCanonicalCommandGuard(page, targets) {
  await evaluate(page, `(() => {
    const expected=${JSON.stringify(targets)};
    const guard=globalThis.__canonicalCommandGuard={expected,requests:[],clicks:[],phase:null,armed:null};
    const previous=globalThis.fetch;
    globalThis.fetch=(input,init={})=>{
      const url=new URL(typeof input==='string'?input:input.url,location.href);
      const method=String(init.method||input?.method||'GET').toUpperCase();
      if(url.origin!==location.origin||method==='GET'||!url.pathname.startsWith('/api/'))return previous(input,init);
      let body=null,parseError=null;
      try{if(init.body!==undefined)body=JSON.parse(String(init.body));}catch(error){parseError=String(error);}
      const headers=new Headers(init.headers||input?.headers||{});
      const request={path:url.pathname,method,body,parseError,ifMatch:headers.get('If-Match'),hasIdempotencyKey:Boolean(headers.get('Idempotency-Key')),at:performance.now(),status:null};
      guard.requests.push(request);
      return previous(input,init).then(response=>{request.status=response.status;return response;});
    };
    document.addEventListener('pointerdown',event=>{
      if(!guard.armed)return;
      const target=document.querySelector(guard.armed.selector);
      const node=event.target instanceof Element?event.target:null;
      guard.clicks.push({phase:guard.phase,selector:guard.armed.selector,at:event.timeStamp,trusted:event.isTrusted,targetMatches:Boolean(target&&node&&target.contains(node)),deliveryId:node?.closest('[data-delivery-id]')?.getAttribute('data-delivery-id')??null,runId:node?.closest('[data-run-id]')?.getAttribute('data-run-id')??null});
    },true);
  })()`);
}

async function commandMapFootprint(page) {
  return bench(page, `(() => {const counts=bench.counts(),diag=bench.mapDiag();return {leafletContainers:counts.leafletContainers,mapboxCanvases:counts.mapboxCanvases,vehicleMarkers:counts.vehicleMarkers,markers:diag&&Number.isFinite(diag.markersRich)&&Number.isFinite(diag.markersLight)?diag.markersRich+diag.markersLight:null,uncoveredStops:diag?.uncoveredStops??null};})()`);
}

async function prepareCanonicalCommandTarget(page, targets, kind) {
  const target=targets[kind];
  const before=await commandMapFootprint(page);
  if(before.leafletContainers!==1||!Number.isFinite(before.markers))throw Error('COMMAND_MAP_FOOTPRINT_UNAVAILABLE');
  const tab=kind==='dispatch'?'pending':'collect';
  if(!await clickSelector(page,`.rd-tabs .rd-tab[data-tone="${tab}"]`))throw Error('COMMAND_TAB_MISSING:'+tab);
  if(!(await typeSearch(page,'')).done)throw Error('COMMAND_SEARCH_INPUT_MISSING');
  await key(page,{key:'a',code:'KeyA',windowsVirtualKeyCode:65,modifiers:2,commands:['selectAll']});
  await key(page,{key:'Backspace',code:'Backspace',windowsVirtualKeyCode:8});
  if(await evaluate(page,"document.querySelector('.rd-triage-search input')?.value")!=='')throw Error('COMMAND_SEARCH_NOT_EMPTY');
  for(const character of target.code){
    const code=character==='-'?'Minus':/\d/.test(character)?`Digit${character}`:`Key${character.toUpperCase()}`;
    await key(page,{key:character,code,text:character,windowsVirtualKeyCode:character==='-'?189:character.toUpperCase().charCodeAt(0)});
    await delay(120);
  }
  const scope=kind==='dispatch'?`.rd-row[data-delivery-id=${JSON.stringify(target.id)}]`:`.rd-run-card[data-run-id=${JSON.stringify(target.id)}]`;
  const selector=`.rd-panel .rd-dock-scroll ${scope} ${kind==='dispatch'?'.rd-btn-act:not([aria-expanded])':'.rd-collect-cta'}`;
  await requireCount(page,selector,count=>count===1,5000);
  const targetState=await evaluate(page,`(() => {const button=document.querySelector(${JSON.stringify(selector)});return {query:document.querySelector('.rd-triage-search input')?.value,enabled:Boolean(button&&!button.disabled),deliveryId:button?.closest('[data-delivery-id]')?.getAttribute('data-delivery-id')??null,runId:button?.closest('[data-run-id]')?.getAttribute('data-run-id')??null};})()`);
  if(targetState.query!==target.code||!targetState.enabled||(kind==='dispatch'?targetState.deliveryId:targetState.runId)!==target.id)throw Error('CANONICAL_COMMAND_TARGET_NOT_ENABLED:'+JSON.stringify(targetState));
  const after=await commandMapFootprint(page);
  if(JSON.stringify(before)!==JSON.stringify(after))throw Error('COMMAND_PREPARATION_CHANGED_MAP_UNIVERSE:'+JSON.stringify({before,after}));
  await evaluate(page,`globalThis.__canonicalCommandGuard.phase=${JSON.stringify(kind==='dispatch'?'dispatch-open':'collect')};true`);
  return {target,selector,targetState,mapBefore:before,mapAfter:after,preparationExcluded:true,script:'select tab; focus search; Ctrl+A/Backspace; type full FX code with native keys; await exact enabled ID; retain full map'};
}

async function armCanonicalCommandClick(page, selector, box) {
  return evaluate(page, `(() => {
    const guard=globalThis.__canonicalCommandGuard;
    if(!guard)return null;
    const selector=${JSON.stringify(selector)},nodes=document.querySelectorAll(selector),target=nodes[0],hit=document.elementFromPoint(${box.x},${box.y});
    if(nodes.length!==1||!target||target.disabled||!hit||!target.contains(hit))throw Error('COMMAND_HIT_TEST_FAILED');
    const deliveryId=target.closest('[data-delivery-id]')?.getAttribute('data-delivery-id')??null;
    const runId=target.closest('[data-run-id]')?.getAttribute('data-run-id')??null;
    if(guard.phase==='dispatch-open'&&deliveryId!==guard.expected.dispatch.id)throw Error('COMMAND_WRONG_DELIVERY_TARGET');
    if(guard.phase==='collect'&&runId!==guard.expected.collect.id)throw Error('COMMAND_WRONG_RUN_TARGET');
    if(guard.phase==='dispatch-confirm'){
      const options=guard.requests.filter(r=>r.path==='/api/delivery/'+encodeURIComponent(guard.expected.dispatch.id)+'/route-options');
      if(options.length!==1||options[0].status!==200||!target.closest('.rd-route-planner'))throw Error('COMMAND_PLANNER_TARGET_UNPROVEN');
    }
    guard.armed={selector};
    return {phase:guard.phase,deliveryId,runId,clickIndex:guard.clicks.length,selector,x:${box.x},y:${box.y}};
  })()`);
}

async function verifyCanonicalCommandClick(page, guard, stamp) {
  if(!guard)return null;
  const clicks=await evaluate(page,`(() => {const guard=globalThis.__canonicalCommandGuard;guard.armed=null;return guard.clicks.slice(${guard.clickIndex});})()`);
  const event=clicks[0];
  if(clicks.length!==1||!event?.trusted||!event.targetMatches||!stamp||Math.abs(event.at-stamp.at)>0.001||event.phase!==guard.phase||(guard.phase==='dispatch-open'&&event.deliveryId!==guard.deliveryId)||(guard.phase==='collect'&&event.runId!==guard.runId))throw Error('COMMAND_NATIVE_POINTER_TARGET_MISMATCH');
  return {...guard,event};
}

async function verifyCanonicalCommands(page, targets, dispatch, collect, commands, errors) {
  const evidence=await evaluate(page,'({requests:globalThis.__canonicalCommandGuard.requests,clicks:globalThis.__canonicalCommandGuard.clicks})');
  const optionsPath=`/api/delivery/${encodeURIComponent(targets.dispatch.id)}/route-options`;
  const dispatchPath=`/api/delivery/${encodeURIComponent(targets.dispatch.id)}/dispatch`;
  const collectPath=`/api/delivery/runs/${encodeURIComponent(targets.collect.id)}/collect`;
  const exact=path=>evidence.requests.filter(request=>request.path===path);
  if(!dispatch.ok||!collect.ok||errors.length||dispatch.target!==targets.dispatch.id||collect.runId!==targets.collect.id||evidence.requests.length!==3||[optionsPath,dispatchPath,collectPath].some(path=>exact(path).length!==1))throw Error('CANONICAL_COMMAND_COUNTS_OR_OUTCOME_FAILED:'+JSON.stringify(evidence));
  if(evidence.requests.some(request=>request.method!=='POST'||request.status!==200||request.parseError))throw Error('CANONICAL_COMMAND_TRANSPORT_FAILED');
  const dispatchBody=exact(dispatchPath)[0].body;
  if(!dispatchBody||dispatchBody.routeIndex!==0||Object.keys(dispatchBody).some(name=>name!=='routeIndex'))throw Error('CANONICAL_DISPATCH_BODY_MISMATCH:'+JSON.stringify(dispatchBody));
  const collected=exact(collectPath)[0],body=collected.body;
  if(!body||body.summaryVersion!==targets.collect.summaryVersion||body.expectedCashCents!==targets.collect.expectedCashCents||('receivedCashCents'in body&&body.receivedCashCents!==targets.collect.expectedCashCents)||(body.resolutions?.length??0)!==0||(body.note??'')!==''||Object.keys(body).some(name=>!['summaryVersion','expectedCashCents','receivedCashCents','resolutions','note'].includes(name))||collected.ifMatch!==`"${targets.collect.version}"`||!collected.hasIdempotencyKey)throw Error('CANONICAL_COLLECT_BODY_OR_VERSION_MISMATCH:'+JSON.stringify(collected));
  if(commands.length!==2||commands.filter(command=>command.kind==='dispatch'&&command.id===targets.dispatch.id).length!==1||commands.filter(command=>command.kind==='collect'&&command.id===targets.collect.id).length!==1)throw Error('CANONICAL_COMMAND_EFFECT_COUNT_MISMATCH');
  return {passed:true,targets,evidence,limits:'Synthetic API preserves its original snapshot after mutations. This proves exact user command target/body/count and local UI outcome, not persistence or financial integration.'};
}

/** Final built App evidence. HTTP fixtures emulate documented API contracts; no production writes. */
/*
 * GALERIA FINAL (03/10/2026): copia de `ondas/wave3-final-order-app-probe.mjs` (1p, 1q, 1r, 1s).
 * Fotos em `./fotos/`; relatorio em `./galeria-pedido.json`.
 */
import assert from 'node:assert/strict';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { createSpaServer } from '../../../restaurant-os/apps/menu/serve.mjs';
import { availablePort, captureOutput, CdpClient, requestJson, stopPreview, waitForBrowserJson } from '../../../restaurant-os/scripts/check-web-browser-quality.mjs';
import { MENU_FIXTURE, QUOTE_FIXTURE, STORE_FIXTURE, createSession, evaluate, providerReplyFor, waitForCondition } from '../../../restaurant-os/scripts/check-menu-browser-quality.mjs';
import { captureProbeVariants, closeProbeBrowser, launchProbeBrowser, probeDistribution, probeReceipt, reloadProbePage, replaceProbeField } from './probe-source-artifact.mjs';
const slug='order-final-proof', token='d'.repeat(43), pastToken='h'.repeat(43), product='a1a31731-d86c-4e10-bc87-b82b378ed150';
const report={artifactKind:'built-dist',fixture:'Actual built App and serve.mjs. Same-origin HTTP API fixtures + explicit Mapbox image double; no production, PG ledger or real provider writes.',facts:[],requests:[],captures:[],runtimeErrors:[]};
const menu=structuredClone(MENU_FIXTURE);menu.etag='final-order-fixture';menu.categories[0].items[0].id=product;
const store={...STORE_FIXTURE,slug,name:'MaWall Peixaria',branchLabel:'Filial Matriz',theme:'auto',addressLabel:'Rua do Porto, 12 — Centro',contactPhone:'1130004000',captcha:null,
  fulfillment:{pickup:true,delivery:true,table:false},capabilities:{coupon:true,couponsList:true,addressMap:false,table:false,reviews:true,customerLogin:false},
  tracking:{showsItems:true,showsCourier:true,showsMap:true},onDeliveryPayment:{cash:true,card:true,pix:true,voucher:true},
  variants:{home:'CAPA',product:'PAGE',checkout:'SINGLE'}};
const coupon={code:'PUBLIC15',headline:'15% no primeiro pedido',description:'Condição confirmada no fechamento.',type:'PERCENT',percentOff:15,amountOffCents:null,minSubtotalCents:2000,appliesToPickup:true,appliesToDelivery:true,endsAt:'2026-10-31T23:59:00-03:00',isWelcome:true,firstOrderOnly:true};
let step='EM_PREPARO',review=null,copied,profile,browser,server,debuggingPort,cdp,session;const cleanupErrors=[];
const fact=(condition,label)=>{assert.ok(condition,label);report.facts.push(label);console.log('PASS '+label);};
const track=(which)=>({journeyStep:which===pastToken?'ENTREGUE':step,fulfillment:'DELIVERY',totalCents:which===pastToken?4200:3200,placedAt:new Date(Date.now()-(which===pastToken?86400000:900000)).toISOString(),serverNow:new Date().toISOString(),rejectReason:null,paymentStatus:null,
  promisedWindow:{from:new Date(Date.now()+300000).toISOString(),to:new Date(Date.now()+900000).toISOString()},displayCode:which===pastToken?'#38':'#42',acceptedAt:new Date(Date.now()-840000).toISOString(),readyAt:new Date(Date.now()-300000).toISOString(),dispatchedAt:new Date(Date.now()-180000).toISOString(),deliveredAt:which===pastToken||step==='ENTREGUE'?new Date(Date.now()-120000).toISOString():null,
  items:[{name:'Sanduíche Simples',quantity:1,unitCents:which===pastToken?4200:3200}],courier:which===pastToken?null:{firstName:'Lucas',vehicle:'Moto'},courierPosition:null,mapImageUrl:which===pastToken?null:'https://api.mapbox.com/fixture-static-map.svg',deliveryCode:which===pastToken||step==='ENTREGUE'?null:'123456',review:which===pastToken?{rating:4}:review?{rating:review.rating}:null});
const safeCleanup=async(folder,prefix)=>{const path=resolve(folder),child=relative(resolve(tmpdir()),path);if(!child||child.startsWith('..')||isAbsolute(child)||!child.startsWith(prefix)||/[\\/]/.test(child))throw Error('Unsafe probe cleanup');await rm(path,{recursive:true,force:true,maxRetries:6,retryDelay:250});};
try{
  const require=createRequire(new URL('../../../restaurant-os/apps/menu/package.json',import.meta.url));const {build}=createRequire(require.resolve('vite'))('esbuild');
  const compiled=await build({entryPoints:[fileURLToPath(new URL('../../../restaurant-os/apps/menu/src/public-response-schemas.ts',import.meta.url))],bundle:true,write:false,format:'esm',platform:'node'});
  const schemas=await import('data:text/javascript;base64,'+Buffer.from(compiled.outputFiles[0].text).toString('base64'));schemas.storeResponseV1.parse(store);schemas.menuResponseV1.parse(menu);schemas.trackedOrderResponseV1.parse(track(token));
  copied=await mkdtemp(join(tmpdir(),'mawall-final-order-dist-'));await cp(probeDistribution(),copied,{recursive:true});
  report.htmlSha256=createHash('sha256').update(await readFile(join(copied,'index.html'))).digest('hex');report.receipt=await probeReceipt();
  const spa=createSpaServer(copied),handler=spa.listeners('request')[0];
  server=createServer(async(req,res)=>{const url=new URL(req.url,'http://127.0.0.1');if(!url.pathname.startsWith('/api/public/v1/'))return handler(req,res);
    let raw='';for await(const chunk of req)raw+=chunk;const body=raw?JSON.parse(raw):null;const path=url.pathname.replace('/api/public/v1',''),base='/s/'+slug;
    report.requests.push({path,search:url.search,method:req.method,body,key:req.headers['idempotency-key']??null,authorization:req.headers.authorization??null});
    const json=(value,status=200)=>{res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(value));};
    if(path===base)return json(store);if(path===base+'/menu')return json(menu);if(path===base+'/status')return json({open:true,reason:null,nextOpenAt:null,serverNow:new Date().toISOString(),staleAfter:new Date(Date.now()+30000).toISOString()});
    if(path===base+'/session')return json({cartSession:'final-order-session'});if(path===base+'/coupons')return json({coupons:[coupon]});
    if(path===base+'/quote'){const applied=body.couponCode==='PUBLIC15',discount=applied?Math.floor(body.subtotalCents*0.15):0;return json({...QUOTE_FIXTURE,delivery:{withinRange:true,feeCents:0,distanceMeters:0,etaMinutes:null,estimated:false},coupon:{applied,code:applied?'PUBLIC15':null,discountCents:discount,rule:null},totals:{subtotalCents:body.subtotalCents,feeCents:0,discountCents:discount,totalCents:body.subtotalCents-discount}});}
    if(path===base+'/t/'+token+'/review'){
      if(req.method==='GET')return json({canReview:step==='ENTREGUE'&&!review,review:review?{rating:review.rating}:null});
      assert.equal(req.method,'POST');assert.match(req.headers['idempotency-key'],/^[0-9a-f-]{36}$/);assert.equal(step,'ENTREGUE');assert.equal(review,null);review=body;
      // Commit the declared fixture, then lose its response. Recovery must read; no second POST.
      return json({message:'Declared response loss after commit'},503);
    }
    if(path===base+'/t/'+token)return json(track(token));if(path===base+'/t/'+pastToken)return json(track(pastToken));
    if(path.endsWith('/telemetry')||path.endsWith('/beacon')){res.writeHead(204);return res.end();}return json({message:'No declared fixture route'},404);
  });
  const webPort=await availablePort();await new Promise(resolve=>server.listen(webPort,'127.0.0.1',resolve));const origin='http://127.0.0.1:'+webPort;
  debuggingPort=await availablePort();profile=await mkdtemp(join(tmpdir(),'mawall-final-order-browser-'));browser=launchProbeBrowser({debuggingPort,userDataDirectory:profile});
  await waitForBrowserJson({url:`http://127.0.0.1:${debuggingPort}/json/version`,timeoutMs:60000,code:'FINAL_ORDER_BROWSER_READY',browser,browserOutput:captureOutput(browser)});
  const target=await requestJson(`http://127.0.0.1:${debuggingPort}/json/new?about:blank`,{method:'PUT'});cdp=await CdpClient.connect(target.webSocketDebuggerUrl);await Promise.all([cdp.send('Page.enable'),cdp.send('Runtime.enable'),cdp.send('Network.enable')]);report.browserVersion=await cdp.send('Browser.getVersion');
  cdp.socket.addEventListener('message',event=>{const message=JSON.parse(String(event.data));if(message.method==='Runtime.exceptionThrown')report.runtimeErrors.push(message.params.exceptionDetails?.text??'exception');if(message.method==='Page.javascriptDialogOpening')void cdp.send('Page.handleJavaScriptDialog',{accept:true}).catch(()=>{});});
  await cdp.send('Network.setBlockedURLs',{urls:['*kaspersky-labs.com*','*kis.v2.scr*']});await cdp.send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:false});
  await cdp.send('Page.addScriptToEvaluateOnNewDocument',{source:`(${function(slug,token,pastToken,product){if(!localStorage.getItem('final-order-seeded')){localStorage.clear();sessionStorage.clear();localStorage.setItem('final-order-seeded','true');localStorage.setItem('shop:cart:v1:'+slug,JSON.stringify([{productId:product,name:'Sanduíche Simples',priceCents:3200,quantity:1,note:null}]));localStorage.setItem('shop:orders:v1',JSON.stringify({orders:[{slug,token,placedAt:Date.now()-900000,totalCents:3200,lines:[{productId:product,name:'Nome antigo',quantity:1,note:null,modifiers:[]}]},{slug,token:pastToken,placedAt:Date.now()-86400000,totalCents:4200,lines:[{productId:product,name:'Preço antigo',quantity:1,note:null,modifiers:[]}]}],expiresAt:Date.now()+86400000}));localStorage.setItem('shop:customer:v3',JSON.stringify({version:3,remembered:true,name:'Pessoa Local',phone:'11987654321',address:null,addresses:[],expiresAt:Date.now()+86400000}));}}.toString()})(${JSON.stringify(slug)},${JSON.stringify(token)},${JSON.stringify(pastToken)},${JSON.stringify(product)});`});
  const device={served:[],unmapped:[],onlyDeviceProfile:true};
  cdp.socket.addEventListener('message',event=>{const message=JSON.parse(String(event.data));if(message.method==='Fetch.requestPaused'&&message.params.request.url==='https://api.mapbox.com/fixture-static-map.svg'){
    const svg='<svg xmlns="http://www.w3.org/2000/svg" width="358" height="176"><rect width="358" height="176" fill="#e8e4da"/><path d="M0 40h358M0 90h358M0 140h358M60 0v176M160 0v176M270 0v176" stroke="#ffffff" stroke-width="12"/><path d="M60 40H160V90H270" stroke="#d45e2b" stroke-width="6" fill="none"/><circle cx="60" cy="40" r="10" fill="#d45e2b"/><circle cx="270" cy="90" r="10" fill="#232323"/></svg>';
    void cdp.send('Fetch.fulfillRequest',{requestId:message.params.requestId,responseCode:200,responseHeaders:[{name:'Content-Type',value:'image/svg+xml'}],body:Buffer.from(svg).toString('base64')}).catch(()=>{});
  }else if(message.method==='Fetch.requestPaused'){
    const reply=providerReplyFor(message.params.request,{fullDevice:false});(reply.unmapped?device.unmapped:device.served).push(message.params.request.url);
    void cdp.send('Fetch.fulfillRequest',{requestId:message.params.requestId,responseCode:reply.status,responseHeaders:Object.entries(reply.headers).map(([name,value])=>({name,value})),body:Buffer.from(reply.body).toString('base64')}).catch(()=>{});
  }});
  await cdp.send('Fetch.enable',{patterns:[{urlPattern:'https://www.mercadopago.com/*',requestStage:'Request'},{urlPattern:'https://api.mapbox.com/fixture-static-map.svg',requestStage:'Request'}]});
  session=createSession({cdp,viewport:{width:390,height:844,name:'final-order'},journey:{id:'final-order'}});
  const capture=async(state,selector)=>{await session.waitFor(selector);const variants=await captureProbeVariants(cdp,{name:state+'-390.png',extras:state==='1p-tracking',desktop:state==='1p-tracking'});report.captures.push(...variants.map(value=>({state,...value})));};
  await cdp.send('Page.navigate',{url:`${origin}/pedir/${slug}/p/${token}`});await session.waitFor('.shop-order--tracking .shop-order__timeline');
  fact(await evaluate(cdp,()=>document.querySelector('.shop-notification')===null),'initial tracking projection does not manufacture a notification');
  step='SAIU_PARA_ENTREGA';await waitForCondition(cdp,()=>document.querySelector('.shop-order__courier')!==null,null,25000,'next authoritative tracking poll');await waitForCondition(cdp,()=>document.querySelector('.shop-order__map')?.complete,null,5000,'published image loaded');
  fact(await evaluate(cdp,()=>document.querySelector('.shop-notification')?.textContent.includes('Saiu para entrega')),'1p notification is produced by the next real authoritative GET transition');
  fact(await evaluate(cdp,()=>document.body.innerText.includes('Lucas')&&document.body.innerText.includes('123456')),'1p delivery tracking uses declared public courier/code/map and server timeline');
  report.notificationText200=await evaluate(cdp,async()=>{const root=document.documentElement,previous=root.style.getPropertyValue('font-size');try{root.style.setProperty('font-size','200%');await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));const notice=document.querySelector('.shop-notification');if(!notice)return null;const message=notice.querySelector('.shop-notification__message')??notice.querySelector('div'),close=notice.querySelector('button'),words=[];for(const element of message.querySelectorAll('strong,p')){const node=element.firstChild;for(const match of node.textContent.matchAll(/\p{L}{4,}/gu)){const range=document.createRange();range.setStart(node,match.index);range.setEnd(node,match.index+match[0].length);words.push({word:match[0],fragments:range.getClientRects().length});}}return{notice:notice.getBoundingClientRect().toJSON(),message:message.getBoundingClientRect().toJSON(),close:close.getBoundingClientRect().toJSON(),words,viewport:{width:innerWidth,height:innerHeight}};}finally{if(previous)root.style.setProperty('font-size',previous);else root.style.removeProperty('font-size');}});
  assert.ok(report.notificationText200,'real transition notice is available for text200 proof');assert.ok(report.notificationText200.words.every(word=>word.fragments===1),'text200 notification keeps whole words');assert.ok(report.notificationText200.message.width>=report.notificationText200.notice.width*.65,'text200 notification gives the message a broad row');assert.ok(report.notificationText200.close.width>=44&&report.notificationText200.close.height>=44&&report.notificationText200.close.bottom<=report.notificationText200.viewport.height,'text200 notification remains dismissible');
  await capture('1p-tracking','.shop-order--tracking');
  step='ENTREGUE';await reloadProbePage(cdp,session,'.shop-order--tracking');await waitForCondition(cdp,()=>Array.from(document.querySelectorAll('.shop-order__footer button')).some(button=>button.textContent.includes('Avaliar')),null,5000,'server review admission');
  await session.tapByText('.shop-order__footer button','Avaliar');await session.waitFor('.shop-rate__stars');await session.tap('[name=rating][value="5"]');await session.waitFor('.shop-rate__tags label input');await session.tap('.shop-rate__tags label input');await replaceProbeField(session,cdp,'#review-comment','Peixe muito bom!');
  fact(await evaluate(cdp,()=>document.querySelector('[name=rating][value="5"]').checked&&!document.querySelector('.shop-order__footer button[type=submit]').disabled),'1q form admitted by real GET eligibility and five-star draft is usable');await capture('1q-rating','.shop-rate__stars');
  await session.tap('.shop-order__footer button[type=submit]');await waitForCondition(cdp,()=>document.querySelector('.shop-rate__error')!==null,null,5000,'lost review response');
  const command=report.requests.filter(row=>row.path.endsWith('/review')&&row.method==='POST');fact(command.length===1&&command[0].body.rating===5&&command[0].body.comment==='Peixe muito bom!','review POST carries one immutable UUID/body, then declared response is lost after commit');
  await session.tap('.shop-order__footer button[type=submit]');await session.waitFor('.shop-rate__thanks');fact(report.requests.filter(row=>row.path.endsWith('/review')&&row.method==='POST').length===1,'unknown review recovers by GET receipt, without duplicate POST or loyalty promise');await capture('extra-review-thanks','.shop-rate__thanks');
  await cdp.send('Page.navigate',{url:`${origin}/pedir/${slug}/pedidos`});await session.waitFor('.shop-orders__card');await waitForCondition(cdp,()=>document.querySelectorAll('.shop-orders__rating').length===2,null,5000,'history public facts');
  fact(await evaluate(cdp,()=>document.querySelectorAll('.shop-orders__card').length===2&&/aparelho/i.test(document.body.innerText)),'1r two device-local history cards hydrate public facts without phone lookup');await capture('1r-orders','.shop-orders__card');
  await session.tap('.shop-orders__again');await session.waitFor('.shop-cart');fact(await evaluate(cdp,()=>{const saved=JSON.parse(localStorage.getItem('shop:cart:v1:order-final-proof'));return (Array.isArray(saved)?saved:saved.lines)[0].priceCents===3200;}),'reorder uses the current catalog price through App, never the historical total');
  await cdp.send('Page.navigate',{url:`${origin}/pedir/${slug}/cupons`});await session.waitFor('.shop-coupons__card');fact(await evaluate(cdp,()=>document.body.innerText.includes('15%')&&document.body.innerText.includes('31/10')),'1s public coupon lists server value and branch-timezone date');await capture('1s-coupons','.shop-coupons__card');
  await session.tap('.shop-coupons__actions button:not(.shop-coupons__details-toggle)');await session.waitFor('.shop-cart');fact(report.requests.some(row=>row.path.endsWith('/quote')&&row.body?.couponCode==='PUBLIC15'),'coupon action runs the actual App quote callback before navigation');
  fact(report.requests.every(row=>row.authorization===null)&&report.requests.every(row=>!row.path.includes('/customer')),'all reads and actions are guest/device-local; no fabricated bearer or phone-based account lookup');
  fact(report.requests.filter(row=>/^\/s\/[^/]+\/t\/[^/]+$/.test(row.path)).every(row=>row.search==='?view=v5'||row.search==='?view=v5&paymentView=v2'),'actual final client tracking opts in to v5 on every history and engine read (paymentView=v2 is the R4 k2 contract)');
  if (process.env.ORDER_PROBE_NO_ITEMS === '1') {
    store.tracking.showsItems=false;step='SAIU_PARA_ENTREGA';await cdp.send('Page.navigate',{url:`${origin}/pedir/${slug}/p/${token}`});await session.waitFor('.shop-order--tracking');
    await waitForCondition(cdp,()=>/R\$\s*32,00/.test(document.body.innerText),null,5000,'authoritative total without published items');
    fact(await evaluate(cdp,()=>document.querySelector('.shop-order__items ul')===null&&document.querySelector('.shop-order__total')!==null&&/R\$\s*32,00/.test(document.body.innerText)),'tracking preserves server total when the branch hides order items');
    await capture('1p-tracking-no-items','.shop-order--tracking');
    await evaluate(cdp,()=>document.querySelector('.shop-order__total').scrollIntoView({block:'center',behavior:'instant'}));
    await evaluate(cdp,()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    assert.ok(await evaluate(cdp,()=>{const box=document.querySelector('.shop-order__total').getBoundingClientRect();return box.top>=0&&box.bottom<=innerHeight;}),'authoritative total must be reachable and visible in the mobile viewport without item publication');
    const png=await cdp.send('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});
    const screenshot='fotos/extra-tracking-total-visible-390.png';await writeFile(new URL(screenshot,import.meta.url),Buffer.from(png.data,'base64'));
    const geometry=await evaluate(cdp,()=>({width:innerWidth,height:innerHeight,dataTheme:document.documentElement.dataset.theme,background:getComputedStyle(document.body).backgroundColor,dark:matchMedia('(prefers-color-scheme: dark)').matches,scrollY}));
    report.captures.push({state:'extra-tracking-total-visible',screenshot,mode:geometry.dark?'dark':'light',geometry});
  }
  fact(report.runtimeErrors.length===0,'no browser runtime exceptions');report.providerDouble=device;report.status='PASS';
}catch(error){report.status='FAIL';report.error=String(error);if(cdp)report.failureView=await evaluate(cdp,()=>({text:document.body.innerText,url:location.href})).catch(()=>null);process.exitCode=1;}
finally{cdp?.close();if(browser){await closeProbeBrowser(debuggingPort).catch(()=>{});await stopPreview(browser).catch(()=>{});}if(server)await new Promise(resolve=>server.close(resolve));if(profile)await safeCleanup(profile,'mawall-final-order-browser-').catch(error=>cleanupErrors.push(String(error)));if(copied)await safeCleanup(copied,'mawall-final-order-dist-').catch(error=>cleanupErrors.push(String(error)));}
report.cleanupErrors=cleanupErrors;await writeFile(new URL('./galeria-pedido.json',import.meta.url),JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2));

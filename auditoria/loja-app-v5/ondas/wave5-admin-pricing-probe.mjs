import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
const repo = 'C:/Users/Luiz/Documents/GitHub/MaWall';
const ros = resolve(repo, 'restaurant-os');
const { authenticatedQualityFixtureScript, availablePort, CdpClient, launchBrowser, requestJson, startCompressedPreview, stopPreview, waitForBrowserJson } = await import(pathToFileURL(resolve(ros,'scripts/check-web-browser-quality.mjs')));
const { closeProbeBrowser, launchProbeBrowser } = await import(pathToFileURL(resolve(repo,'auditoria/loja-app-v5/ondas/probe-source-artifact.mjs')));
const dist = process.env.ADMIN_QA_DIST || resolve(ros,'apps/web/dist');
const evidence = process.env.ADMIN_QA_EVIDENCE || resolve(repo,'auditoria/loja-app-v5/ondas/evidence/wave4-admin');
await mkdir(evidence,{recursive:true});
const html = await readFile(resolve(dist,'index.html'));
const source = await readFile(resolve(ros,'apps/web/src/components/settings/StorefrontPanel.tsx'));
const report = { generatedAt:new Date().toISOString(), head:execFileSync('git',['rev-parse','HEAD'],{cwd:repo,encoding:'utf8'}).trim(), scope:'Real built React application; explicit API fixtures; no real API, storage, QR rotation, SMS or production changes; baseline files untouched.', indexSha256:createHash('sha256').update(html).digest('hex'), panelSourceSha256:createHash('sha256').update(source).digest('hex'), sourceSha256:{}, cases:[] };
for(const file of ['auth/auth-context.tsx','auth/MfaStepUpProvider.tsx','lib/authorization-session.ts','lib/async-auth-error-message.ts','components/menu/CatalogIdentityBoundary.tsx','components/menu/catalog-form-request.ts','components/settings/StorefrontPreview.tsx','components/settings/StorefrontCampaignsBlock.tsx','components/settings/StorefrontLoyaltyBlock.tsx','components/settings/StorefrontTablesQrBlock.tsx','components/settings/StorefrontAccountsBlock.tsx','components/settings/StorefrontReviewsBlock.tsx','components/settings/storefront-preview.css','components/settings/storefront-v5-blocks.css','components/menu/MenuCenter.tsx','components/menu/StationsCenter.tsx','components/menu/ProductForm.tsx','components/menu/menu-workspace.css','components/menu/CategoryForm.tsx','components/modifiers/ModifierGroupsCenter.tsx','components/modifiers/ModifierGroupForm.tsx','components/modifiers/ModifierForm.tsx'])report.sourceSha256[file]=createHash('sha256').update(await readFile(resolve(ros,'apps/web/src',file))).digest('hex');
const artifactTools = process.env.ADMIN_QA_STRICT_ARTIFACT ? await import(pathToFileURL(resolve(ros,'scripts/lib/frontend-contract-artifact.mjs'))) : null;
async function verifyFinalArtifact() {
  if(!artifactTools)return;
  assert.ok(!process.env.ADMIN_QA_FAST&&!process.env.ADMIN_QA_ONLY_QR&&!process.env.ADMIN_QA_PRINT_CANDIDATE,'final proof must run all cases without injected product CSS');
  const receipt=JSON.parse(await readFile(resolve(evidence,'build-receipt.json'),'utf8'));
  const manifest=JSON.parse(await readFile(resolve(dist,'version.json'),'utf8'));
  const candidate=artifactTools.candidateInputs(repo,'web');
  const digest=artifactTools.artifactHash(dist);
  artifactTools.assertArtifactReceipt({receipt,candidate,manifest,digest,app:'web'});
  assert.equal(report.head,candidate.commit);
  report.artifact={status:'passed',receipt,candidate,digest,manifest,checkedAt:new Date().toISOString()};
}
await verifyFinalArtifact();
const config={enabled:true,slug:'demo',retiredSlugs:[],logoUrl:null,coverUrl:null,description:null,contactPhone:null,notice:null,networkName:'MaWall',branchLabel:'Centro',tagline:'Peixes e porções',contactWhatsApp:false,theme:'light',homeVariant:'CAPA',productVariant:'PAGE',checkoutVariant:'SINGLE',featuredCategoryId:null,showRating:true,ratingMinReviews:10,showDistance:false,showBranchSwitcher:true,newBadgeDays:14,upsellProductIds:[],acceptsPickup:true,acceptsDelivery:true,acceptsTable:false,deliveryExtraMinutes:15,scheduleEnabled:false,scheduleMinLeadMinutes:30,scheduleMaxDays:7,scheduleSlotMinutes:30,scheduleSlotCapacity:0,minOrderCents:0,prepMinutesMin:20,prepMinutesMax:40,autoAccept:false,acceptsCashOnDelivery:true,acceptsCardOnDelivery:true,acceptsPixOnDelivery:true,acceptsDebitOnDelivery:true,acceptsVoucher:false,acceptsOnlineCard:false,onlinePixMode:'DISABLED',prepayAboveCents:0,cardMaxInstallments:1,cardMinInstallmentCents:0,hourlyCap:120,hourlyValueCapCents:100000,maxOrderCents:100000,maxItems:100,maxChangeCents:10000,changeHourlyCapCents:100000,quoteHourlyCap:0,autoAcceptHourlyCap:0,reviewsEnabled:false,reviewWindowDays:7,customerLoginEnabled:false,otpHourlyCap:6,trackingShowsItems:true,trackingShowsCourier:false,trackingShowsMap:false,trackingMapMonthlyCap:0,rating:{average:null,count:0},activeTableQrCount:0,freeDeliveryAboveCents:null,imageStorageActive:false};
const fixture=`(() => {
  const original=window.fetch; let config=${JSON.stringify(config)};
  window.__adminQA={calls:[],errors:[],csp:[]};
  if(window.__catalogCase){
    __adminQA.groups=[];__adminQA.productSaves=[];__adminQA.categorySaves=[];__adminQA.groupSaves=[];__adminQA.modifierSaves=[];__adminQA.media=[];
    const nativeXHR=window.XMLHttpRequest;
    window.XMLHttpRequest=class {
      constructor(){this.upload={};this.headers={};this.withCredentials=false;}
      open(method,url){this.method=method;this.url=url;}
      setRequestHeader(name,value){this.headers[name]=value;}
      send(blob){__adminQA.media.push({stage:'put',method:this.method,credentials:this.withCredentials,headers:Object.keys(this.headers),byteSize:blob.size,type:blob.type});setTimeout(()=>{this.upload.onprogress?.({lengthComputable:true,loaded:blob.size,total:blob.size});this.status=200;this.onload?.();},20);}
      abort(){this.onabort?.();}
    };
    __adminQA.nativeXHRAvailable=typeof nativeXHR==='function';
  }
  if(window.__qrCase)window.print=()=>{__adminQA.printCalls=(__adminQA.printCalls||0)+1;dispatchEvent(new Event('beforeprint'));setTimeout(()=>dispatchEvent(new Event('afterprint')),20);};
  addEventListener('error',e=>__adminQA.errors.push(String(e.error?.stack||e.message)));
  addEventListener('unhandledrejection',e=>__adminQA.errors.push(String(e.reason?.stack||e.reason)));
  addEventListener('securitypolicyviolation',e=>__adminQA.csp.push({directive:e.violatedDirective,blocked:e.blockedURI}));
  const json=data=>Promise.resolve(new Response(JSON.stringify(data),{status:200,headers:{'Content-Type':'application/json'}}));
  const campaign={id:'banner',title:'Sextou por aqui',subtitle:'Peixes frescos e porções',active:true,sortOrder:0,imageUrl:null,gradientKey:'ember',emoji:'🔥',targetKind:'NONE',targetRef:null,createdAt:'2026-09-30T12:00:00Z',updatedAt:'2026-09-30T12:00:00Z'};
  window.fetch=async(input,options={})=>{
    const url=new URL(typeof input==='string'?input:input.url,location.origin),path=url.pathname,method=options.method||'GET';
    __adminQA.calls.push({path,method});
    if(path==='/api/auth/me') { const response=await original(input,options);const user=await response.json();user.permissions=[...new Set([...user.permissions,'product.view','customer.manage','table.view','table.manage'])];
      if(window.__transitionCase){if(!__adminQA.nextActor)user.supportSession={id:'support-fixture',actorUserId:'actor-fixture',subjectUserId:user.id,subjectName:'Operador A',subjectEmail:'a@example.invalid',ticketId:'fixture'};else{user.branchId='branch-B';user.id='actor-B';await new Promise(resolve=>__adminQA.releaseMe=resolve);}}
      if(window.__catalogDenied)user.permissions=user.permissions.filter(p=>p!=='product.manage');
      return json(user); }
    if(window.__transitionCase&&path==='/api/settings/regionalization') {const response=await original(input,options),value=await response.json();if(__adminQA.nextActor)value.branchId='branch-B';return json(value);}
    if(window.__transitionCase&&path==='/api/auth/support/stop') {__adminQA.abortBeforeCookies=__adminQA.pendingSignal?.aborted===true;await new Promise(resolve=>__adminQA.releaseStop=resolve);__adminQA.nextActor=true;return json({success:true,supportSessionStopped:true});}
    if(window.__catalogCase){
      const body=options.body?JSON.parse(options.body):null;
      if(path==='/api/products'){
        if(method==='GET'){if(!__adminQA.products)__adminQA.products=await(await original(input,options)).json();return json(__adminQA.products);}
        if(method==='POST'){
          __adminQA.productSaves.push(body);
          if(__adminQA.holdProduct){__adminQA.pendingSignal=options.signal;return new Promise((resolve,reject)=>{__adminQA.releaseProduct=()=>resolve(new Response(JSON.stringify({id:'late-product',...body}),{status:200,headers:{'Content-Type':'application/json'}}));options.signal.addEventListener('abort',()=>{__adminQA.commandAborted=true;reject(new DOMException('fixture cancellation','AbortError'));},{once:true});});}
          if(__adminQA.productSaves.length===1)return new Response(JSON.stringify({message:'Validação temporária da prova',code:'PROBE_VALIDATION'}),{status:400,headers:{'Content-Type':'application/json'}});
          const value={id:'product-created',tenantId:'quality-tenant',branchId:'quality-branch',category:null,kitchenStation:null,modifierGroups:[],createdAt:'2026-09-30T12:00:00Z',updatedAt:'2026-09-30T12:00:00Z',...body};__adminQA.products.push(value);return json(value);
        }
      }
      if(path==='/api/categories'){
        if(method==='GET'){if(!__adminQA.categories)__adminQA.categories=await(await original(input,options)).json();return json(__adminQA.categories);}
        if(method==='POST'){__adminQA.categorySaves.push(body);const value={id:'category-created',...body};__adminQA.categories.push(value);return json(value);}
      }
      if(path==='/api/modifier-groups'){
        if(method==='GET')return json(__adminQA.groups);
        if(method==='POST'){__adminQA.groupSaves.push(body);const value={id:'group-created',modifiers:[],...body};__adminQA.groups.push(value);return json(value);}
      }
      if(path==='/api/modifier-groups/group-created/modifiers'&&method==='POST'){__adminQA.modifierSaves.push(body);const value={id:'modifier-created',...body};__adminQA.groups[0].modifiers.push(value);return json(value);}
      if(path==='/api/v1/media/product-uploads') {__adminQA.media.push({stage:'prepare',body});return json({storageKey:'fixture/photo.webp',uploadUrl:'https://fixture-storage.example.invalid/upload',requiredHeaders:{'Content-Type':'image/webp'}});}
      if(path==='/api/v1/media/product-uploads/confirm') {__adminQA.media.push({stage:'confirm',body});await new Promise(resolve=>__adminQA.releaseConfirm=resolve);return json({publicUrl:'https://media.example.invalid/fixture/photo.webp'});}
    }
    if(window.__qrCase&&path==='/api/v1/storefront/tables/table/qr'&&method==='POST'){__adminQA.qrIssues=(__adminQA.qrIssues||0)+1;return json({tableId:'table',tableLabel:'Mesa 1',token:'synthetic-qa-token-not-a-real-qr',createdAt:'2026-09-30T12:00:00Z'});}
    if(path==='/api/v1/storefront/config') { if(method==='PUT')config={...config,...JSON.parse(options.body)};return json(config); }
    if(path==='/api/v1/storefront/opening-hours')return json({windows:[{weekday:5,opensAt:'11:00',closesAt:'23:00'}],exceptions:[],pause:null,timezone:'America/Sao_Paulo'});
    if(path==='/api/public/v1/s/demo')return json({name:'MaWall Centro',slug:'demo',accentColor:null,welcomeCoupon:null,capabilities:{coupon:true,customerLogin:false,reviews:false,loyalty:false,branches:false,couponsList:true,table:false},fulfillment:{pickup:true,delivery:true,table:false},banners:[campaign],stories:[]});
    if(path==='/api/v1/storefront/banners'){
      if(window.__transitionCase&&method==='POST'){__adminQA.pendingSignal=options.signal;__adminQA.bannerBody=JSON.parse(options.body);return new Promise((resolve,reject)=>{__adminQA.releaseBanner=()=>resolve(new Response(JSON.stringify({...campaign,...__adminQA.bannerBody}),{status:200,headers:{'Content-Type':'application/json'}}));options.signal.addEventListener('abort',()=>{__adminQA.commandAborted=true;reject(new DOMException('fixture cancellation','AbortError'));},{once:true});});}
      return json(method==='POST'?{...campaign,...JSON.parse(options.body)}:[campaign]);}
    if(path==='/api/v1/storefront/stories')return json([]);
    if(path==='/api/v1/storefront/loyalty')return json({enabled:false,name:'Clube MaWall',pointsPerReal:10,ratingBonusPoints:50,maxPointsPerDay:1000,pointsExpireMonths:0,levels:[{name:'Prata',minPoints:0},{name:'Ouro',minPoints:1000}],customerLoginResolved:false,rewards:[]});
    if(path==='/api/v1/storefront/reviews')return json({items:[{id:'review',displayCode:'PED-001',rating:5,tags:['SABOR','RAPIDEZ'],createdAt:'2026-09-30T12:00:00Z'}],total:1,page:1,limit:20});
    if(path==='/api/v1/storefront/reviews/summary')return json({average:5,count:1,tags:{SABOR:1,RAPIDEZ:1},windowDays:7,minReviews:10,enabled:false});
    if(path==='/api/v1/storefront/coupons')return json({data:[],total:0,page:1,limit:20,capabilities:{coupon:true}});
    if(path==='/api/v1/storefront/tables/qr')return json({activeCount:0,tables:[{tableId:'table',tableLabel:'Mesa 1',code:'1',active:null,rotatedCount:0}]});
    if(path==='/api/v1/storefront/accounts')return json({accounts:[]});
    return original(input,options);
  };
})();`;
let preview,browser,ownedDebuggingPort;
async function evalJS(cdp,expression){const result=await cdp.send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});if(result.exceptionDetails)throw Error(JSON.stringify(result.exceptionDetails));return result.result.value;}
async function until(cdp,expression){for(let i=0;i<100;i++){if(await evalJS(cdp,'Boolean('+expression+')'))return;await delay(100);}throw Error('Browser state did not settle: '+expression);}
async function tap(cdp,selector,index=0){
  await until(cdp,`document.querySelectorAll(${JSON.stringify(selector)}).length>${index}`);
  await evalJS(cdp,`document.querySelectorAll(${JSON.stringify(selector)})[${index}].scrollIntoView({block:'center',inline:'center',behavior:'instant'})`);await delay(300);
  let point;
  for(let i=0;i<6;i++){
    point=await evalJS(cdp,`(()=>{const e=document.querySelectorAll(${JSON.stringify(selector)})[${index}],r=e.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;return{x,y,hit:e.contains(document.elementFromPoint(x,y))}})()`);
    if(point.hit)break;
    await cdp.send('Input.dispatchMouseEvent',{type:'mouseWheel',x:Math.max(100,Math.min(point.x,1200)),y:450,deltaX:0,deltaY:-450});await delay(300);
  }
  assert.ok(point.hit,'Physical target remains covered '+selector+'/'+index);
  await cdp.send('Input.dispatchMouseEvent',{type:'mousePressed',x:point.x,y:point.y,button:'left',clickCount:1});await cdp.send('Input.dispatchMouseEvent',{type:'mouseReleased',x:point.x,y:point.y,button:'left',clickCount:1});await delay(300);
}
async function key(cdp,key,code=key,windowsVirtualKeyCode=key==='Enter'?13:key==='Escape'?27:key==='Tab'?9:key==='ArrowDown'?40:key==='Home'?36:0,modifiers=0){
  await cdp.send('Input.dispatchKeyEvent',{type:'keyDown',key,code,windowsVirtualKeyCode,modifiers,...(key==='Enter'?{text:'\r'}:{})});await cdp.send('Input.dispatchKeyEvent',{type:'keyUp',key,code,windowsVirtualKeyCode,modifiers});await delay(80);
}
let marked=0;
async function mark(cdp,expression){const id='qa-'+(++marked);await evalJS(cdp,`(()=>{const e=${expression};if(!e)throw Error('QA target missing: '+${JSON.stringify(expression)});e.dataset.qaTarget=${JSON.stringify(id)}})()`);return `[data-qa-target=${id}]`;}
async function fill(cdp,selector,value){await tap(cdp,selector);await key(cdp,'a','KeyA',65,2);await cdp.send('Input.insertText',{text:value});await delay(80);}
async function field(cdp,scope,text){return mark(cdp,`Array.from(document.querySelectorAll(${JSON.stringify(scope+' label')})).find(e=>e.textContent.trim().startsWith(${JSON.stringify(text)}))?.querySelector('input,select,textarea')`);}
async function chooseSecond(cdp,selector){await tap(cdp,selector);await key(cdp,'Home');await key(cdp,'ArrowDown');await key(cdp,'Enter');}
const evidenceFolder=resolve(repo,'auditoria/loja-app-v5/ondas');
const origin=process.env.ADMIN_PRICING_SOURCE_URL;assert.ok(/^http:\/\/127\.0\.0\.1:\d+$/.test(origin),'Explicit loopback Vite origin required');
report.artifactKind='source-dev';report.scope='Real modifier pricing form with declared HTTP fixtures. Geometry, trusted selection, invalid ranges and persisted body. No live API or money changes.';
const sourceFiles=['apps/web/src/styles.css','apps/web/src/components/modifiers/ModifierGroupForm.tsx','apps/web/src/components/menu/menu-form-shell.ts'];const hashes=async()=>Object.fromEntries(await Promise.all(sourceFiles.map(async path=>[path,createHash('sha256').update(await readFile(resolve(ros,path))).digest('hex')])));report.focusedSourceBefore=await hashes();
try{
 const debuggingPort=await availablePort();ownedDebuggingPort=debuggingPort;
 report.browserProfile=resolve('work',`wave5-pricing-profile-${Date.now()}`);browser=launchProbeBrowser({debuggingPort,userDataDirectory:report.browserProfile});
 await waitForBrowserJson({url:`http://127.0.0.1:${debuggingPort}/json/version`,timeoutMs:15000,code:'PRICING_BROWSER_START',browser,browserOutput:()=>''});
 for(const width of process.env.ADMIN_PRICING_WIDTH?[Number(process.env.ADMIN_PRICING_WIDTH)]:[1280,768])for(const theme of ['light','dark']){
  const target=await requestJson(`http://127.0.0.1:${debuggingPort}/json/new?about:blank`,{method:'PUT'}),cdp=await CdpClient.connect(target.webSocketDebuggerUrl);const item={width,theme,checks:[],captures:[]};report.cases.push(item);
  try{
   await Promise.all([cdp.send('Page.enable'),cdp.send('Runtime.enable'),cdp.send('Network.enable')]);await cdp.send('Network.setBlockedURLs',{urls:['*gc.kis.v2.scr.kaspersky-labs.com*','*example.invalid*']});await cdp.send('Network.setCacheDisabled',{cacheDisabled:true});await cdp.send('Network.setBypassServiceWorker',{bypass:true});await cdp.send('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:false});
   await cdp.send('Page.addScriptToEvaluateOnNewDocument',{source:`window.__catalogCase=true;localStorage.setItem('ros-theme',${JSON.stringify(theme)});sessionStorage.setItem('ros-quality-audit','realtime-off');`});await cdp.send('Page.addScriptToEvaluateOnNewDocument',{source:authenticatedQualityFixtureScript()});await cdp.send('Page.addScriptToEvaluateOnNewDocument',{source:fixture});await cdp.send('Page.navigate',{url:origin+'/app/menu'});await until(cdp,"document.querySelector('.mw-tabs button')");await tap(cdp,'.mw-tabs button',1);await until(cdp,"document.querySelector('.modifier-toolbar')");await tap(cdp,'.mw-head__actions .is-primary');await until(cdp,"document.querySelector('.modifier-form-panel')");
   await fill(cdp,await field(cdp,'.modifier-form-panel','Nome'),'Pricing prova');await chooseSecond(cdp,await field(cdp,'.modifier-form-panel','Como cobrar as opções'));assert.equal(await evalJS(cdp,"document.querySelector('.modifier-form-panel select').value"),'MAX_OF_SELECTED');item.checks.push('Trusted selection preserved MAX_OF_SELECTED');
   const geometry=await evalJS(cdp,"(()=>{const f=document.querySelector('.modifier-form-panel'),g=f.querySelector('.modifier-form-grid'),label=g.querySelector('label'),s=label.querySelector('select'),r=e=>e.getBoundingClientRect().toJSON();return{grid:r(g),label:r(label),select:r(s),nextLabel:r(g.querySelectorAll('label')[1]),selectStyle:{height:getComputedStyle(s).height,font:getComputedStyle(s).fontFamily,borderRadius:getComputedStyle(s).borderRadius},viewport:innerWidth,width:document.documentElement.scrollWidth,options:[...s.options].map(o=>o.value)}})()");item.geometry=geometry;assert.ok(geometry.select.left>=geometry.grid.left-1&&geometry.select.right<=geometry.grid.right+1);assert.ok(geometry.nextLabel.top>=geometry.label.bottom-1);assert.ok(geometry.width<=geometry.viewport+1);item.checks.push('Pricing row spans grid and does not overlap minimum/maximum or overflow viewport');
   await evalJS(cdp,"document.querySelector('.modifier-form-panel footer').scrollIntoView({block:'center',behavior:'instant'})");await delay(100);
   item.footer=await evalJS(cdp,"(()=>{const form=document.querySelector('.modifier-form-panel'),shell=form.closest('.ros-operations-shell'),fab=shell.querySelector('.sinapse-fab');return{shellOpen:shell.hasAttribute('data-menu-form-open'),fabDisplay:getComputedStyle(fab).display,buttons:[...form.querySelectorAll('footer button')].map(e=>{const r=e.getBoundingClientRect(),points=[[r.x+r.width/2,r.y+r.height/2],[r.left+4,r.top+4],[r.right-4,r.bottom-4]];return{label:e.textContent,rect:r.toJSON(),hit:points.every(([x,y])=>e.contains(document.elementFromPoint(x,y)))}})}})()");
   assert.equal(item.footer.fabDisplay,'none');assert.equal(item.footer.shellOpen,true);assert.ok(item.footer.buttons.every(b=>b.rect.width>=44&&b.rect.height>=44&&b.hit));item.checks.push('Scoped inline editor removes launcher coverage; Save/Cancel have44px targets with real center and corner hits');
   await tap(cdp,'.modifier-form-panel button[type=submit]');await until(cdp,"document.querySelector('.modifier-form-error')");assert.equal(await evalJS(cdp,'__adminQA.groupSaves.length'),0);item.checks.push('MAX with one choice is rejected without HTTP');
   await fill(cdp,await field(cdp,'.modifier-form-panel','Mínimo'),'3');await fill(cdp,await field(cdp,'.modifier-form-panel','Máximo'),'2');await tap(cdp,'.modifier-form-panel button[type=submit]');assert.equal(await evalJS(cdp,'__adminQA.groupSaves.length'),0);item.checks.push('Minimum larger than maximum is rejected without HTTP');
   await evalJS(cdp,"document.querySelector('.modifier-form-grid select').scrollIntoView({block:'center',behavior:'instant'})");const filename=`admin-pricing-source-${width}-${theme}.png`;await writeFile(resolve(evidenceFolder,'evidence',filename),Buffer.from((await cdp.send('Page.captureScreenshot',{format:'png'})).data,'base64'));item.captures.push(filename);
   await fill(cdp,await field(cdp,'.modifier-form-panel','Mínimo'),'1');await tap(cdp,'.modifier-form-panel button[type=submit]');await until(cdp,"__adminQA.groupSaves.length===1&&!document.querySelector('.modifier-form-panel')");item.saved=await evalJS(cdp,'__adminQA.groupSaves[0]');assert.equal(item.saved.pricingMode,'MAX_OF_SELECTED');assert.equal(item.saved.minSelected,1);assert.equal(item.saved.maxSelected,2);item.checks.push('Valid body preserves pricing mode and range exactly');
   const launcherRestored=()=>evalJS(cdp,"(()=>{const shell=document.querySelector('.ros-operations-shell'),fab=shell.querySelector('.sinapse-fab');return !shell.hasAttribute('data-menu-form-open')&&getComputedStyle(fab).display!=='none'})()");assert.equal(await launcherRestored(),true);item.checks.push('Saving restores the assistant launcher through ref cleanup');
   await tap(cdp,'.modifier-group-row .modifier-row-actions button',0);await until(cdp,"document.querySelector('.modifier-form-panel')");assert.equal(await evalJS(cdp,"document.querySelector('.modifier-form-panel select').value"),'MAX_OF_SELECTED');item.checks.push('Persisted group reopens with actual selected pricing mode');
   const cancel=await mark(cdp,"document.querySelector('.modifier-form-panel footer button[type=button]')");await evalJS(cdp,`document.querySelector(${JSON.stringify(cancel)}).focus()`);await key(cdp,'Enter');await until(cdp,"!document.querySelector('.modifier-form-panel')");assert.equal(await launcherRestored(),true);assert.equal(await evalJS(cdp,'__adminQA.groupSaves.length'),1);item.checks.push('Cancel restores launcher and issues no extra save');
   await tap(cdp,'.mw-head__actions .is-primary');
   await until(cdp,"document.querySelector('.modifier-form-panel')");await tap(cdp,'.mw-tabs button',0);await until(cdp,"!document.querySelector('.modifier-form-panel')");assert.equal(await launcherRestored(),true);item.checks.push('Tab unmount restores launcher without retaining a shell editing marker');
   item.errors=await evalJS(cdp,'__adminQA.errors');assert.deepEqual(item.errors,[]);item.status='passed';
  }catch(error){item.status='failed';item.error=String(error.stack||error);item.diagnostic=await evalJS(cdp,"({body:document.body.innerText.slice(0,2500),location:location.href,errors:globalThis.__adminQA?.errors,calls:globalThis.__adminQA?.calls.slice(-10)})").catch(()=>null);process.exitCode=1;}
  finally{await fetch(`http://127.0.0.1:${debuggingPort}/json/close/${target.id}`);cdp.close();}
 }
 report.focusedSourceAfter=await hashes();assert.deepEqual(report.focusedSourceBefore,report.focusedSourceAfter);report.status=report.cases.every(c=>c.status==='passed')?'passed':'failed';
}catch(error){report.status='failed';report.error=String(error.stack||error);process.exitCode=1;}
finally{
 report.cleanupErrors=[];if(browser)await closeProbeBrowser(ownedDebuggingPort).catch(e=>report.cleanupErrors.push(String(e)));if(browser)await stopPreview(browser).catch(e=>report.cleanupErrors.push(String(e)));
 if(report.browserProfile){const {rm}=await import('node:fs/promises');assert.ok(report.browserProfile.startsWith(resolve('work','wave5-pricing-profile-')));await rm(report.browserProfile,{recursive:true,force:true,maxRetries:5,retryDelay:200}).catch(e=>report.cleanupErrors.push(String(e)));}if(report.cleanupErrors.length){report.status='failed';process.exitCode=1;}
 await writeFile(resolve(evidenceFolder,'wave5-admin-pricing-source.json'),JSON.stringify(report,null,2));console.log(JSON.stringify({status:report.status,cases:report.cases.map(c=>({width:c.width,theme:c.theme,status:c.status,checks:c.checks.length,error:c.error})),cleanupErrors:report.cleanupErrors}));
}

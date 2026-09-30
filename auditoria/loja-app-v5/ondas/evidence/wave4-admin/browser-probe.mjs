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
try {
  const previewPort=await availablePort(),debuggingPort=await availablePort();
  ownedDebuggingPort=debuggingPort;
  preview=await startCompressedPreview(previewPort,dist);
  report.browserProfile=resolve('work',`wave4-browser-profile-${Date.now()}`);
  browser=launchProbeBrowser({debuggingPort,userDataDirectory:report.browserProfile});
  await waitForBrowserJson({url:`http://127.0.0.1:${debuggingPort}/json/version`,timeoutMs:15000,code:'ADMIN_BROWSER_START',browser,browserOutput:()=>''});
  for(const width of (process.env.ADMIN_QA_FAST ? [] : [1280,390]))for(const theme of ['light','dark']){
    const target=await requestJson(`http://127.0.0.1:${debuggingPort}/json/new?about:blank`,{method:'PUT'}),cdp=await CdpClient.connect(target.webSocketDebuggerUrl);
    const item={width,height:900,theme,sections:[],captures:[],errors:[],csp:[]};report.cases.push(item);
    try{
      await Promise.all([cdp.send('Page.enable'),cdp.send('Runtime.enable'),cdp.send('Network.enable')]);
      await cdp.send('Network.setBlockedURLs',{urls:['*gc.kis.v2.scr.kaspersky-labs.com*']});
      await cdp.send('Network.setCacheDisabled',{cacheDisabled:true});await cdp.send('Network.setBypassServiceWorker',{bypass:true});
      await cdp.send('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width===390});
      await cdp.send('Page.addScriptToEvaluateOnNewDocument',{source:`localStorage.setItem('ros-theme',${JSON.stringify(theme)});sessionStorage.setItem('ros-quality-audit','realtime-off');`});
      await cdp.send('Page.addScriptToEvaluateOnNewDocument',{source:authenticatedQualityFixtureScript()});
      await cdp.send('Page.addScriptToEvaluateOnNewDocument',{source:fixture});
      await cdp.send('Page.navigate',{url:`http://127.0.0.1:${previewPort}/app/settings/storefront`});
      await until(cdp,"document.querySelectorAll('.sfp__nav-item').length===12");await delay(500);
      for(let n=0;n<12;n++){
        await tap(cdp,'.sfp__nav-item',n);
        const state=await evalJS(cdp,"({id:document.querySelector('.sfv-shell').dataset.sfpActive,title:document.querySelector('.sfp__nav-item.is-active').textContent,overflow:document.documentElement.scrollWidth>innerWidth+1,content:document.querySelector('.sfv__content').textContent.trim().length})");
        assert.ok(state.content>20);assert.equal(state.overflow,false,`${width}/${theme}/${state.id} overflow`);item.sections.push(state);
      }
      await tap(cdp,'.sfp__nav-item',2);
      const captures=[['vitrine',"document.querySelector('[data-sfp-section=vitrine] button')"],['campaign-draft',null]];
      for(const [name]of captures){
        if(name==='campaign-draft'){
          const selector="[data-sfp-section=vitrine] .sfp__block:first-child button";
          const addIndex=await evalJS(cdp,`Array.from(document.querySelectorAll(${JSON.stringify(selector)})).findIndex(e=>e.textContent.trim()==='Adicionar')`);
          assert.ok(addIndex>=0,'banner add exists');await tap(cdp,selector,addIndex);await until(cdp,"document.querySelector('[data-sfp-section=vitrine] form')");
          await tap(cdp,'[data-sfp-section=vitrine] .sfv__editor input');await cdp.send('Input.insertText',{text:'Campanha em rascunho'});
          if(width===390)await tap(cdp,'.sfv__preview-toggle');
          const tools='.sfv-preview__tools button',promoIndex=await evalJS(cdp,`Array.from(document.querySelectorAll(${JSON.stringify(tools)})).findIndex(e=>e.textContent.trim()==='Promoções')`);
          await tap(cdp,tools,promoIndex);
          assert.equal(await evalJS(cdp,"document.querySelector('.sfv-phone__promo strong').textContent"),'Campanha em rascunho');
          item.draftPreviewWithoutWrite=await evalJS(cdp,"__adminQA.calls.filter(x=>x.path==='/api/v1/storefront/banners'&&x.method==='POST').length===0");assert.equal(item.draftPreviewWithoutWrite,true);
          const phoneShot=await cdp.send('Page.captureScreenshot',{format:'png'}),phoneFile=`${width}-${theme}-phone-draft.png`;await writeFile(resolve(evidence,phoneFile),Buffer.from(phoneShot.data,'base64'));item.captures.push(phoneFile);
        }
        await evalJS(cdp,"document.querySelector('[data-sfp-section=vitrine]').scrollIntoView({block:'start',behavior:'instant'});");await delay(250);
        const shot=await cdp.send('Page.captureScreenshot',{format:'png'}),file=`${width}-${theme}-${name}.png`;
        await writeFile(resolve(evidence,file),Buffer.from(shot.data,'base64'));item.captures.push(file);
      }
      item.dom=await evalJS(cdp,"({width:innerWidth,viewport:visualViewport.width,overflow:document.documentElement.scrollWidth>innerWidth+1,nav:document.querySelectorAll('.sfp__nav-item').length,invalidLabels:[...document.querySelectorAll('input,select,textarea')].filter(e=>e.offsetWidth&&!e.labels?.length&&!e.getAttribute('aria-label')).map(e=>e.outerHTML.slice(0,150))})");
      item.heroColors=await evalJS(cdp,"[...document.querySelectorAll('.sfv-phone__identity h5,.sfv-phone__identity small,.sfv-phone__top > span,.sfv-phone__top > svg,.sfv-phone__meta > span')].map(e=>({part:e.tagName,color:getComputedStyle(e).color}))");
      assert.ok(item.heroColors.length>=5,'hero foreground selectors must exist');for(const color of item.heroColors)assert.equal(color.color,'rgb(255, 255, 255)','store hero foreground stays white independently of admin theme');
      item.previewHeadingContrast=[];
      for(const localDark of [false,true]){
        const toggle='.sfv-preview__tools button:first-child';if(await evalJS(cdp,`document.querySelector(${JSON.stringify(toggle)}).getAttribute('aria-pressed')!=='${localDark}'`))await tap(cdp,toggle);
        const measured=await evalJS(cdp,"(()=>{const h=document.querySelector('.sfv-phone h6'),p=document.querySelector('.sfv-phone'),rgb=c=>c.match(/[\\d.]+/g).slice(0,3).map(Number),lum=c=>rgb(c).map(x=>{x/=255;return x<=.04045?x/12.92:((x+.055)/1.055)**2.4}).reduce((a,x,i)=>a+x*[.2126,.7152,.0722][i],0),color=getComputedStyle(h).color,background=getComputedStyle(p).backgroundColor,a=lum(color),b=lum(background);return{color,background,ratio:(Math.max(a,b)+.05)/(Math.min(a,b)+.05)}})()");item.previewHeadingContrast.push({localDark,...measured});assert.ok(measured.ratio>=4.5,'Preview heading follows local theme with legible contrast');
      }
      await tap(cdp,'.sfv-preview__tools button:first-child');
      item.errors=await evalJS(cdp,'__adminQA.errors');item.csp=await evalJS(cdp,'__adminQA.csp');
      assert.equal(item.dom.overflow,false);assert.deepEqual(item.dom.invalidLabels,[]);assert.deepEqual(item.errors,[]);assert.deepEqual(item.csp,[]);
      item.status='passed';
    }catch(error){item.status='failed';item.error=String(error.stack||error);item.body=await evalJS(cdp,'document.body.innerText');item.errors=await evalJS(cdp,'__adminQA.errors');item.csp=await evalJS(cdp,'__adminQA.csp');const shot=await cdp.send('Page.captureScreenshot',{format:'png'});await writeFile(resolve(evidence,'failure.png'),Buffer.from(shot.data,'base64'));throw error;}finally{cdp.close();}
  }
  if(!process.env.ADMIN_QA_FAST){
    const target=await requestJson(`http://127.0.0.1:${debuggingPort}/json/new?about:blank`,{method:'PUT'}),cdp=await CdpClient.connect(target.webSocketDebuggerUrl);
    const item={width:1280,height:900,theme:'light',purpose:'Real AuthProvider support-cookie transition; fixture mutation is not an allowed production support write',captures:[]};report.cases.push(item);
    try{
      await Promise.all([cdp.send('Page.enable'),cdp.send('Runtime.enable'),cdp.send('Network.enable')]);
      await cdp.send('Network.setBlockedURLs',{urls:['*gc.kis.v2.scr.kaspersky-labs.com*']});
      await cdp.send('Network.setCacheDisabled',{cacheDisabled:true});await cdp.send('Network.setBypassServiceWorker',{bypass:true});
      await cdp.send('Emulation.setDeviceMetricsOverride',{width:1280,height:900,deviceScaleFactor:1,mobile:false});
      await cdp.send('Page.addScriptToEvaluateOnNewDocument',{source:"window.__transitionCase=true;localStorage.setItem('ros-theme','light');sessionStorage.setItem('ros-quality-audit','realtime-off');"});
      await cdp.send('Page.addScriptToEvaluateOnNewDocument',{source:authenticatedQualityFixtureScript()});
      await cdp.send('Page.addScriptToEvaluateOnNewDocument',{source:fixture});
      await cdp.send('Page.navigate',{url:`http://127.0.0.1:${previewPort}/app/settings/storefront`});
      await until(cdp,"document.querySelectorAll('.sfp__nav-item').length===12&&document.querySelector('.ros-support-session-banner button')");
      await tap(cdp,'.sfp__nav-item',2);
      const selector="[data-sfp-section=vitrine] .sfp__block:first-child button";
      const addIndex=await evalJS(cdp,`Array.from(document.querySelectorAll(${JSON.stringify(selector)})).findIndex(e=>e.textContent.trim()==='Adicionar')`);
      assert.ok(addIndex>=0);await tap(cdp,selector,addIndex);
      await tap(cdp,'[data-sfp-section=vitrine] .sfv__editor input');
      await cdp.send('Input.insertText',{text:'Rascunho filial A'});
      await tap(cdp,'[data-sfp-section=vitrine] .sfv__editor button[type=submit]');
      await until(cdp,'__adminQA.pendingSignal');
      await tap(cdp,'.ros-support-session-banner button');
      await until(cdp,'__adminQA.releaseStop');
      assert.equal(await evalJS(cdp,'__adminQA.abortBeforeCookies'),true,'the real command was aborted before cookie-changing HTTP began');
      assert.equal(await evalJS(cdp,'__adminQA.commandAborted'),true);
      await until(cdp,"!document.querySelector('.sfv__editor')");
      item.blockedBeforeActorConfirmation=await evalJS(cdp,"!document.querySelector('.sfv__content')");
      assert.equal(item.blockedBeforeActorConfirmation,true);
      await evalJS(cdp,'__adminQA.releaseStop()');
      await until(cdp,'__adminQA.releaseMe');
      assert.equal(await evalJS(cdp,"!document.querySelector('.sfv__content')"),true,'the fresh actor HTTP read must settle before editors are mounted');
      await evalJS(cdp,'__adminQA.releaseMe()');
      await until(cdp,"!document.querySelector('.ros-support-session-banner')&&document.querySelector('.sfv__content')");
      await tap(cdp,'.sfp__nav-item',2);
      const nextAdd=await evalJS(cdp,`Array.from(document.querySelectorAll(${JSON.stringify(selector)})).findIndex(e=>e.textContent.trim()==='Adicionar')`);
      await tap(cdp,selector,nextAdd);
      item.newActorDraftTitle=await evalJS(cdp,"document.querySelector('[data-sfp-section=vitrine] .sfv__editor input').value");
      assert.equal(item.newActorDraftTitle,'','actor B never receives the old campaign draft');
      await evalJS(cdp,'__adminQA.releaseBanner()');await delay(1000);
      item.bannerPostCount=await evalJS(cdp,"__adminQA.calls.filter(x=>x.path==='/api/v1/storefront/banners'&&x.method==='POST').length");
      assert.equal(item.bannerPostCount,1,'cookie transition never retries an old campaign command in actor B');
      item.abortBeforeCookies=await evalJS(cdp,'__adminQA.abortBeforeCookies');
      item.errors=await evalJS(cdp,'__adminQA.errors');item.csp=await evalJS(cdp,'__adminQA.csp');assert.deepEqual(item.errors,[]);assert.deepEqual(item.csp,[]);
      const shot=await cdp.send('Page.captureScreenshot',{format:'png'});await writeFile(resolve(evidence,'1280-light-auth-transition.png'),Buffer.from(shot.data,'base64'));item.captures.push('1280-light-auth-transition.png');item.status='passed';
    }catch(error){item.status='failed';item.error=String(error.stack||error);item.body=await evalJS(cdp,'document.body.innerText');throw error;}finally{cdp.close();}
  }
  if(!process.env.ADMIN_QA_ONLY_QR){
    const target=await requestJson(`http://127.0.0.1:${debuggingPort}/json/new?about:blank`,{method:'PUT'}),cdp=await CdpClient.connect(target.webSocketDebuggerUrl);
    const item={width:1280,height:900,theme:'light',purpose:'Real catalog forms with controlled CRUD/upload; keyboard, CSS zoom 200% in an admitted desktop viewport, actor replacement',captures:[]};report.cases.push(item);
    try{
      await Promise.all([cdp.send('Page.enable'),cdp.send('Runtime.enable'),cdp.send('Network.enable'),cdp.send('DOM.enable')]);
      await cdp.send('Network.setBlockedURLs',{urls:['*gc.kis.v2.scr.kaspersky-labs.com*','*example.invalid*']});
      await cdp.send('Network.setCacheDisabled',{cacheDisabled:true});await cdp.send('Network.setBypassServiceWorker',{bypass:true});
      await cdp.send('Emulation.setDeviceMetricsOverride',{width:1280,height:900,deviceScaleFactor:1,mobile:false});
      await cdp.send('Page.addScriptToEvaluateOnNewDocument',{source:"window.__catalogCase=true;window.__transitionCase=true;localStorage.setItem('ros-theme','light');sessionStorage.setItem('ros-quality-audit','realtime-off');"});
      await cdp.send('Page.addScriptToEvaluateOnNewDocument',{source:authenticatedQualityFixtureScript()});await cdp.send('Page.addScriptToEvaluateOnNewDocument',{source:fixture});
      await cdp.send('Page.navigate',{url:`http://127.0.0.1:${previewPort}/app/menu`});await until(cdp,"document.querySelector('.mw-head__actions .is-primary')&&!document.querySelector('.remote-data-boundary--error')");
      await cdp.send('Page.bringToFront');await delay(300);await evalJS(cdp,"document.querySelector('.mw-head__actions .is-primary').focus()");await key(cdp,'Enter');await until(cdp,"document.querySelector('.menu-product-form')");
      item.keyboardProductOpened=await evalJS(cdp,"!!document.querySelector('.menu-product-form')");
      await fill(cdp,await field(cdp,'.menu-product-form','Nome'),'Produto prova A3');
      await fill(cdp,await field(cdp,'.menu-product-form','Preço de venda'),'22,90');await fill(cdp,await field(cdp,'.menu-product-form','Custo estimado'),'8,10');await fill(cdp,await field(cdp,'.menu-product-form','Tempo de preparo'),'20');
      const tags=await field(cdp,'.menu-product-form','Etiquetas públicas');await fill(cdp,tags,'Novo');await key(cdp,'Enter');await fill(cdp,tags,'Brasa');await key(cdp,'Enter');
      await chooseSecond(cdp,await field(cdp,'.menu-product-form','Apresentação na loja pública'));
      assert.equal(await evalJS(cdp,"document.querySelector('.menu-product-form select').value"),'HALF_AND_HALF');
      item.tagTargets=await evalJS(cdp,"[...document.querySelectorAll('.menu-product-tags__add,.menu-product-tags__remove')].map(e=>({width:e.getBoundingClientRect().width,height:e.getBoundingClientRect().height,label:e.getAttribute('aria-label')||e.textContent}))");assert.equal(item.tagTargets.length,3);assert.ok(item.tagTargets.every(e=>e.width>=44&&e.height>=44&&e.label.trim()),'tag add/remove targets must retain 44px and accessible labels');assert.equal(await evalJS(cdp,"document.querySelector('.menu-product-tags__list').getAttribute('role')"),'list');
      let shot=await cdp.send('Page.captureScreenshot',{format:'png'});await writeFile(resolve(evidence,'catalog-product-tags-half.png'),Buffer.from(shot.data,'base64'));item.captures.push('catalog-product-tags-half.png');
      await tap(cdp,'.menu-product-form button[type=submit]');await until(cdp,"__adminQA.productSaves.length===1&&document.querySelector('.menu-form-error')");
      item.errorLeavesDraft=await evalJS(cdp,"document.querySelector('.menu-product-form input[placeholder]').value==='Produto prova A3'");assert.equal(item.errorLeavesDraft,true);
      await tap(cdp,'.menu-product-form button[type=submit]');await until(cdp,"__adminQA.productSaves.length===2&&!document.querySelector('.menu-product-form')");
      item.product=await evalJS(cdp,'__adminQA.productSaves[1]');assert.deepEqual(item.product.tags,['Novo','Brasa']);assert.equal(item.product.builderKind,'HALF_AND_HALF');assert.equal(item.product.priceCents,2290);assert.equal(item.product.costCents,810);assert.equal(item.product.preparationTimeMinutes,20);
      assert.deepEqual(await evalJS(cdp,'__adminQA.productSaves[0]'),item.product,'explicit retry preserves the complete original compound body');
      await tap(cdp,'.mw-rail__new');await until(cdp,"document.querySelector('.menu-category-form')");
      await fill(cdp,'.menu-category-form input:not([type])','Peixes prova');await fill(cdp,'.menu-category-form textarea','Do mar para sua mesa');await tap(cdp,'.menu-category-form input[type=checkbox]',0);
      shot=await cdp.send('Page.captureScreenshot',{format:'png'});await writeFile(resolve(evidence,'catalog-category-public-note.png'),Buffer.from(shot.data,'base64'));item.captures.push('catalog-category-public-note.png');
      await tap(cdp,'.menu-category-form button[type=submit]');await until(cdp,"__adminQA.categorySaves.length===1&&!document.querySelector('.menu-category-form')");item.category=await evalJS(cdp,'__adminQA.categorySaves[0]');assert.equal(item.category.publicNote,'Do mar para sua mesa');assert.equal(item.category.isFeatured,true);
      await tap(cdp,'.mw-tabs button',1);await until(cdp,"document.querySelector('.modifier-toolbar')||document.querySelector('.modifier-groups-center')");
      await evalJS(cdp,"document.querySelector('.mw-head__actions .is-primary').focus()");await key(cdp,'Enter');await until(cdp,"document.querySelector('.modifier-form-panel')");assert.equal(await evalJS(cdp,"document.querySelectorAll('.modifier-form-panel').length"),1);
      await fill(cdp,await field(cdp,'.modifier-form-panel','Nome'),'Meio a meio prova');await chooseSecond(cdp,await field(cdp,'.modifier-form-panel','Como cobrar as opções'));
      await tap(cdp,'.modifier-form-panel button[type=submit]');await until(cdp,"document.querySelector('.modifier-form-error')||document.querySelector('.modifier-form-panel [role=alert]')");assert.equal(await evalJS(cdp,'__adminQA.groupSaves.length'),0,'MAX with one choice is rejected before HTTP');
      item.groupLayout=await evalJS(cdp,"(()=>{const f=document.querySelector('.modifier-form-panel'),g=f.querySelector('.modifier-form-grid'),l=g.querySelector('label'),s=l.querySelector('select'),r=e=>e.getBoundingClientRect().toJSON();return{grid:r(g),pricingLabel:r(l),select:r(s),minimumLabel:r(g.querySelectorAll('label')[1]),selectStyle:{width:getComputedStyle(s).width,font:getComputedStyle(s).fontFamily},buttons:[...f.querySelectorAll('footer button')].map(e=>{const rect=r(e),points=[[rect.x+rect.width/2,rect.y+rect.height/2],[rect.left+4,rect.top+4],[rect.right-4,rect.bottom-4]];return{rect,label:e.textContent,hit:points.every(([x,y])=>e.contains(document.elementFromPoint(x,y)))}}),launcher:getComputedStyle(f.closest('.ros-operations-shell').querySelector('.sinapse-fab')).display}})()");assert.ok(item.groupLayout.minimumLabel.top>=item.groupLayout.pricingLabel.bottom-1,'Pricing label and hint finish before min/max');assert.ok(item.groupLayout.select.right<=item.groupLayout.grid.right+1);assert.equal(item.groupLayout.launcher,'none');assert.ok(item.groupLayout.buttons.every(b=>b.rect.width>=44&&b.rect.height>=44&&b.hit),'Save/Cancel actual44px center and corner hits are free of assistant coverage');
      await fill(cdp,await field(cdp,'.modifier-form-panel','Mínimo'),'3');await fill(cdp,await field(cdp,'.modifier-form-panel','Máximo'),'2');await tap(cdp,'.modifier-form-panel button[type=submit]');assert.equal(await evalJS(cdp,'__adminQA.groupSaves.length'),0,'Minimum above maximum is rejected before HTTP');
      shot=await cdp.send('Page.captureScreenshot',{format:'png'});await writeFile(resolve(evidence,'catalog-group-max-invalid.png'),Buffer.from(shot.data,'base64'));item.captures.push('catalog-group-max-invalid.png');
      await fill(cdp,await field(cdp,'.modifier-form-panel','Mínimo'),'1');await tap(cdp,'.modifier-form-panel button[type=submit]');await until(cdp,"__adminQA.groupSaves.length===1&&!document.querySelector('.modifier-form-panel')");item.group=await evalJS(cdp,'__adminQA.groupSaves[0]');assert.equal(item.group.pricingMode,'MAX_OF_SELECTED');assert.equal(item.group.maxSelected,2);
      const launcherRestored=()=>evalJS(cdp,"(()=>{const shell=document.querySelector('.ros-operations-shell');return !shell.hasAttribute('data-menu-form-open')&&getComputedStyle(shell.querySelector('.sinapse-fab')).display!=='none'})()");assert.equal(await launcherRestored(),true,'Save restores assistant');await tap(cdp,'.modifier-group-row .modifier-row-actions button',0);await until(cdp,"document.querySelector('.modifier-form-panel select')");assert.equal(await evalJS(cdp,"document.querySelector('.modifier-form-panel select').value"),'MAX_OF_SELECTED','Reopened persisted pricing mode is preserved');await tap(cdp,'.modifier-form-panel footer button[type=button]');await until(cdp,"!document.querySelector('.modifier-form-panel')");assert.equal(await launcherRestored(),true,'Cancel restores assistant');await tap(cdp,'.modifier-group-row .modifier-row-actions button',0);await until(cdp,"document.querySelector('.modifier-form-panel')");
      await tap(cdp,'.mw-tabs button',2);await until(cdp,"document.querySelector('.stations-form input')");await evalJS(cdp,"document.querySelector('.mw-head__actions .is-primary').focus()");await key(cdp,'Enter');item.stationAction=await evalJS(cdp,"({single:document.querySelectorAll('.stations-form').length===1,focused:document.activeElement===document.querySelector('.stations-form input')})");assert.deepEqual(item.stationAction,{single:true,focused:true});await fill(cdp,'.stations-form input','Station draft');await tap(cdp,'.mw-tabs button',1);await tap(cdp,'.mw-tabs button',2);assert.equal(await evalJS(cdp,"document.querySelector('.stations-form input').value"),'');assert.equal(await evalJS(cdp,"document.activeElement===document.querySelector('.stations-form input')"),false);await tap(cdp,'.mw-tabs button',1);assert.equal(await evalJS(cdp,"!!document.querySelector('.modifier-form-panel')"),false,'group create intent is not replayed after remount');
      await tap(cdp,'.modifier-group-row .modifier-row-actions button',1);await until(cdp,"document.querySelector('.modifier-option-form')");
      await fill(cdp,await field(cdp,'.modifier-option-form','Nome'),'Camarão prova');await fill(cdp,await field(cdp,'.modifier-option-form','Preço'),'5,50');
      const png=resolve('C:/Users/Luiz/Documents/Codex/2026-09-30/use-the-claude-design-mcp-https/work/wave4-admin-fixture.png');await writeFile(png,Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a3foAAAAASUVORK5CYII=','base64'));
      const dom=await cdp.send('DOM.getDocument'),fileNode=await cdp.send('DOM.querySelector',{nodeId:dom.root.nodeId,selector:'.modifier-option-form input[type=file]'});await cdp.send('DOM.setFileInputFiles',{nodeId:fileNode.nodeId,files:[png]});await until(cdp,'__adminQA.releaseConfirm');
      assert.equal(await evalJS(cdp,"document.querySelector('.modifier-option-form input[type=url]').value"),'','unconfirmed upload never becomes a saved URL');
      const saveModifier=await mark(cdp,"document.querySelector('.modifier-dialog-v2 button[type=submit]')");await tap(cdp,saveModifier);await delay(200);assert.equal(await evalJS(cdp,'__adminQA.modifierSaves.length'),0,'saving while confirmation is pending cannot send a modifier body');
      await evalJS(cdp,'__adminQA.releaseConfirm()');await until(cdp,"document.querySelector('.modifier-option-form input[type=url]').value==='https://media.example.invalid/fixture/photo.webp'");await until(cdp,"!document.querySelector('.modifier-option-form .modifier-form-error')");item.waitFeedbackClearedAfterConfirm=true;shot=await cdp.send('Page.captureScreenshot',{format:'png'});await writeFile(resolve(evidence,'catalog-modifier-image-confirmed.png'),Buffer.from(shot.data,'base64'));item.captures.push('catalog-modifier-image-confirmed.png');await tap(cdp,saveModifier);await until(cdp,"__adminQA.modifierSaves.length===1&&!document.querySelector('.modifier-option-form')");item.modifier=await evalJS(cdp,'__adminQA.modifierSaves[0]');assert.equal(item.modifier.priceCents,550);assert.equal(item.modifier.imageUrl,'https://media.example.invalid/fixture/photo.webp');item.media=await evalJS(cdp,'__adminQA.media');assert.deepEqual(item.media.map(x=>x.stage),['prepare','put','confirm']);assert.equal(item.media[1].credentials,false);assert.deepEqual(item.media[1].headers,['Content-Type']);assert.equal(item.media[1].type,'image/webp');
      await tap(cdp,'.mw-tabs button',0);await until(cdp,"document.querySelector('.mw-head__actions .is-primary')");await tap(cdp,'.mw-head__actions .is-primary');await until(cdp,"document.querySelector('.menu-product-form')");
      await cdp.send('Emulation.setDeviceMetricsOverride',{width:2560,height:1800,deviceScaleFactor:1,mobile:false});await evalJS(cdp,"document.documentElement.style.zoom='2'");await delay(300);
      await fill(cdp,await field(cdp,'.menu-product-form','Nome'),'Rascunho antes da troca');item.text200Stress=await evalJS(cdp,"({cssZoom:getComputedStyle(document.documentElement).zoom,width:innerWidth,overflow:document.documentElement.scrollWidth>innerWidth+1,formCount:document.querySelectorAll('.menu-product-form').length})");assert.equal(item.text200Stress.overflow,false);assert.equal(item.text200Stress.cssZoom,'2');assert.equal(item.text200Stress.formCount,1);
      shot=await cdp.send('Page.captureScreenshot',{format:'png'});await writeFile(resolve(evidence,'catalog-text-200-percent.png'),Buffer.from(shot.data,'base64'));item.captures.push('catalog-text-200-percent.png');
      await evalJS(cdp,"document.querySelector('.menu-product-form footer button[type=button]').focus()");await key(cdp,'Enter');await until(cdp,"!document.querySelector('.menu-product-form')");item.keyboardCancelClosed=true;
      await evalJS(cdp,"document.documentElement.style.zoom=''");await cdp.send('Emulation.setDeviceMetricsOverride',{width:1280,height:900,deviceScaleFactor:1,mobile:false});
      await tap(cdp,'.mw-head__actions .is-primary');await until(cdp,"document.querySelector('.menu-product-form')");await fill(cdp,await field(cdp,'.menu-product-form','Nome'),'Draft A pendente');await fill(cdp,await field(cdp,'.menu-product-form','Tempo de preparo'),'20');await evalJS(cdp,'__adminQA.holdProduct=true');await tap(cdp,'.menu-product-form button[type=submit]');await until(cdp,'__adminQA.releaseProduct');
      await tap(cdp,'.ros-support-session-banner button');await until(cdp,'__adminQA.releaseStop');assert.equal(await evalJS(cdp,'__adminQA.abortBeforeCookies'),true);await until(cdp,"!document.querySelector('.menu-product-form')");
      await evalJS(cdp,'__adminQA.releaseStop()');await until(cdp,'__adminQA.releaseMe');assert.equal(await evalJS(cdp,"!!document.querySelector('.menu-product-form')"),false);await evalJS(cdp,'__adminQA.releaseMe()');await until(cdp,"!document.querySelector('.ros-support-session-banner')&&document.querySelector('.mw-head__actions .is-primary')");
      await tap(cdp,'.mw-head__actions .is-primary');await until(cdp,"document.querySelector('.menu-product-form')");item.newActorName=await evalJS(cdp,"Array.from(document.querySelectorAll('.menu-product-form label')).find(e=>e.textContent.trim().startsWith('Nome')).querySelector('input').value");assert.equal(item.newActorName,'');await evalJS(cdp,'__adminQA.releaseProduct()');await delay(300);assert.equal(await evalJS(cdp,'__adminQA.productSaves.length'),3,'old actor command was not replayed');
      item.abortBeforeCookies=await evalJS(cdp,'__adminQA.abortBeforeCookies');item.errors=await evalJS(cdp,'__adminQA.errors');item.csp=await evalJS(cdp,'__adminQA.csp');assert.deepEqual(item.errors,[]);assert.deepEqual(item.csp,[]);item.status='passed';
    }catch(error){item.status='failed';item.error=String(error.stack||error);item.body=await evalJS(cdp,'document.body.innerText');item.calls=await evalJS(cdp,'__adminQA.calls');item.errors=await evalJS(cdp,'__adminQA.errors');throw error;}finally{cdp.close();}
  }
  if(!process.env.ADMIN_QA_ONLY_QR){
    const target=await requestJson(`http://127.0.0.1:${debuggingPort}/json/new?about:blank`,{method:'PUT'}),cdp=await CdpClient.connect(target.webSocketDebuggerUrl),item={width:1280,height:900,theme:'dark',purpose:'Catalog product.manage denied in admitted desktop viewport',captures:[]};report.cases.push(item);
    try{
      await Promise.all([cdp.send('Page.enable'),cdp.send('Runtime.enable'),cdp.send('Network.enable')]);await cdp.send('Network.setBlockedURLs',{urls:['*gc.kis.v2.scr.kaspersky-labs.com*']});await cdp.send('Emulation.setDeviceMetricsOverride',{width:1280,height:900,deviceScaleFactor:1,mobile:false});
      await cdp.send('Page.addScriptToEvaluateOnNewDocument',{source:"window.__catalogDenied=true;localStorage.setItem('ros-theme','dark');sessionStorage.setItem('ros-quality-audit','realtime-off');"});await cdp.send('Page.addScriptToEvaluateOnNewDocument',{source:authenticatedQualityFixtureScript()});await cdp.send('Page.addScriptToEvaluateOnNewDocument',{source:fixture});await cdp.send('Page.navigate',{url:`http://127.0.0.1:${previewPort}/app/menu`});await until(cdp,"document.querySelector('.mw')");item.newProductAbsent=await evalJS(cdp,"!document.querySelector('.mw-head__actions .is-primary')");assert.equal(item.newProductAbsent,true);item.modificationCalls=await evalJS(cdp,"__adminQA.calls.filter(x=>['POST','PATCH','PUT','DELETE'].includes(x.method)&&/products|categories|modifier/.test(x.path)).length");assert.equal(item.modificationCalls,0);item.errors=await evalJS(cdp,'__adminQA.errors');item.csp=await evalJS(cdp,'__adminQA.csp');assert.deepEqual(item.errors,[]);assert.deepEqual(item.csp,[]);item.status='passed';
    }catch(error){item.status='failed';item.error=String(error.stack||error);throw error;}finally{cdp.close();}
  }
  {
    const target=await requestJson(`http://127.0.0.1:${debuggingPort}/json/new?about:blank`,{method:'PUT'}),cdp=await CdpClient.connect(target.webSocketDebuggerUrl),item={width:1280,height:900,theme:'light',purpose:'Synthetic QR print media and controlled afterprint cleanup; no real printer or QR mutation',captures:[]};report.cases.push(item);
    try{
      await Promise.all([cdp.send('Page.enable'),cdp.send('Runtime.enable'),cdp.send('Network.enable')]);await cdp.send('Emulation.setDeviceMetricsOverride',{width:1280,height:900,deviceScaleFactor:1,mobile:false});await cdp.send('Page.addScriptToEvaluateOnNewDocument',{source:"window.__qrCase=true;localStorage.setItem('ros-theme','light');sessionStorage.setItem('ros-quality-audit','realtime-off');"});await cdp.send('Page.addScriptToEvaluateOnNewDocument',{source:authenticatedQualityFixtureScript()});await cdp.send('Page.addScriptToEvaluateOnNewDocument',{source:fixture});await cdp.send('Page.navigate',{url:`http://127.0.0.1:${previewPort}/app/settings/storefront`});await until(cdp,"document.querySelectorAll('.sfp__nav-item').length===12");await tap(cdp,'.sfp__nav-item',6);
      const issue=await mark(cdp,"Array.from(document.querySelectorAll('[data-sfp-section=mesas] button')).find(e=>e.textContent.trim()==='Emitir QR')");await tap(cdp,issue);const confirm=await mark(cdp,"Array.from(document.querySelectorAll('[data-sfp-section=mesas] button')).find(e=>e.textContent.trim()==='Confirmar')");await tap(cdp,confirm);await until(cdp,"document.querySelector('.sfv-qr-print img')");
      if(process.env.ADMIN_QA_PRINT_CANDIDATE){await evalJS(cdp,"(()=>{const s=document.createElement('style');s.textContent='@media print { body:has(.sfv-qr-print) .set-page { animation: none; transform: none; } }';document.head.append(s);})()");item.candidateCssInjected=true;}
      await cdp.send('Emulation.setEmulatedMedia',{media:'print'});item.printMedia=await evalJS(cdp,"({visible:getComputedStyle(document.querySelector('.sfv-qr-print')).visibility,position:getComputedStyle(document.querySelector('.sfv-qr-print')).position,headerHidden:getComputedStyle(document.querySelector('.app-topbar')).visibility})");assert.equal(item.printMedia.visible,'visible');assert.equal(item.printMedia.position,'fixed');assert.equal(item.printMedia.headerHidden,'hidden');
      await delay(300);item.printDebug=await evalJS(cdp,"(()=>{let e=document.querySelector('.sfv-qr-print img');const result=[];while(e){const s=getComputedStyle(e),r=e.getBoundingClientRect();result.push({tag:e.tagName,cls:e.className,display:s.display,visibility:s.visibility,transform:s.transform,contain:s.contain,overflow:s.overflow,x:r.x,y:r.y,width:r.width,height:r.height});e=e.parentElement;}return result;})()");
      const shot=await cdp.send('Page.captureScreenshot',{format:'png'});await writeFile(resolve(evidence,'qr-print-media.png'),Buffer.from(shot.data,'base64'));item.captures.push('qr-print-media.png');
      item.qrPixels=await evalJS(cdp,`new Promise((resolve,reject)=>{const box=document.querySelector('.sfv-qr-print img').getBoundingClientRect();if(box.x<0||box.y<0||box.right>innerWidth||box.bottom>innerHeight)return resolve({inViewport:false,x:box.x,y:box.y});const image=new Image();image.onload=()=>{const canvas=document.createElement('canvas');canvas.width=image.width;canvas.height=image.height;const context=canvas.getContext('2d');context.drawImage(image,0,0);const pixels=context.getImageData(Math.floor(box.x),Math.floor(box.y),Math.floor(box.width),Math.floor(box.height)).data;let black=0;for(let i=0;i<pixels.length;i+=4)if(pixels[i]<80&&pixels[i+1]<80&&pixels[i+2]<80)black++;resolve({inViewport:true,black,total:pixels.length/4,fraction:black/(pixels.length/4)});};image.onerror=reject;image.src=${JSON.stringify('data:image/png;base64,')}+${JSON.stringify(shot.data)};})`);assert.equal(item.qrPixels.inViewport,true,'printed QR must be inside the actual page viewport');assert.ok(item.qrPixels.fraction>.1&&item.qrPixels.fraction<.65,'actual captured QR modules must be painted, not a blank page');await cdp.send('Emulation.setEmulatedMedia',{media:''});
      const print=await mark(cdp,"Array.from(document.querySelectorAll('[data-sfp-section=mesas] button')).find(e=>e.textContent.trim()==='Imprimir folha A4')");await tap(cdp,print);await until(cdp,"!document.querySelector('.sfv-qr-print')");item.printCalls=await evalJS(cdp,'__adminQA.printCalls');assert.equal(item.printCalls,1);item.oneIssue=await evalJS(cdp,'__adminQA.qrIssues');assert.equal(item.oneIssue,1);item.secretNotPersisted=await evalJS(cdp,"![localStorage,sessionStorage].flatMap(storage=>[...Array(storage.length)].map((_,i)=>storage.getItem(storage.key(i)))).join('').includes('synthetic-qa-token-not-a-real-qr')&&!JSON.stringify(__adminQA.calls).includes('synthetic-qa-token-not-a-real-qr')");assert.equal(item.secretNotPersisted,true);item.errors=await evalJS(cdp,'__adminQA.errors');item.csp=await evalJS(cdp,'__adminQA.csp');assert.deepEqual(item.errors,[]);assert.deepEqual(item.csp,[]);item.status='passed';
    }catch(error){item.status='failed';item.error=String(error.stack||error);item.body=await evalJS(cdp,'document.body.innerText');throw error;}finally{cdp.close();}
  }
  if(artifactTools){assert.equal(report.cases.length,8);await verifyFinalArtifact();}
  report.status='passed';
}catch(error){report.status='failed';report.error=String(error.stack||error);process.exitCode=1;}finally{
  report.cleanupErrors=[];
  if(browser)await closeProbeBrowser(ownedDebuggingPort).catch(error=>report.cleanupErrors.push(String(error)));
  if(browser)await stopPreview(browser).catch(error=>report.cleanupErrors.push(String(error)));
  if(preview)await stopPreview(preview).catch(error=>report.cleanupErrors.push(String(error)));
  if(report.browserProfile){const {rm}=await import('node:fs/promises');assert.ok(report.browserProfile.startsWith(resolve('work','wave4-browser-profile-')));await rm(report.browserProfile,{recursive:true,force:true,maxRetries:5,retryDelay:200}).catch(error=>report.cleanupErrors.push(String(error)));}
  if(report.cleanupErrors.length){report.status='failed';process.exitCode=1;}
  await writeFile(resolve(evidence,'browser.json'),JSON.stringify(report,null,2));
  console.log(JSON.stringify({status:report.status,evidence,cases:report.cases.map(x=>({width:x.width,theme:x.theme,status:x.status,error:x.error}))}));
}

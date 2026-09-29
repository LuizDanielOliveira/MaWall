import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { generateDeliverySnapshot } from '../apps/web/src/lib/testing/delivery-fixtures.mjs';
import { ROUTE, benchFixtureScript, clickSelector, delay, evaluate, key, launchChromium, resolveChromium, stopBrowser, storagePinScript, waitForDocument } from '../scripts/bench-delivery-dock.mjs';
import { CdpClient, authenticatedQualityFixtureScript, availablePort, captureOutput, startCompressedPreview, stopPreview, waitForBrowserJson, waitForHttp } from '../scripts/check-web-browser-quality.mjs';
import { EVIDENCE_NOW, prepareVisualCapture } from '../scripts/lib/evidence-clock.mjs';

// Compiled functional/layout proof. No input/paint performance claim.
const root = process.cwd();
const output = resolve(process.argv[2]);
const distribution = resolve(process.argv[3]);
const fixture = generateDeliverySnapshot('estresse', 1, { now: EVIDENCE_NOW });
const expectedCodes = fixture.deliveries.filter(d => !(d.status === 'DELIVERED' && d.returnedAt)).map(d => d.code).sort();
const cases = [
  { id:'desktop-baixo', width:1280, height:640 },
  { id:'estreito', width:640, height:800 },
  { id:'estreito-baixo', width:640, height:520 },
  { id:'texto200', width:1280, height:900, textScale:2 },
  { id:'browser-zoom200', width:1280, height:900, browserZoom:2 },
];
const profiles = [];
const results = [];
const cleanupErrors = [];
let preview;
const factsSource = `(() => {
  const box = el => { if(!el)return null; const r=el.getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height,right:r.right,bottom:r.bottom}; };
  const visible = el => {
    if(!el||!el.getClientRects().length||getComputedStyle(el).visibility==='hidden')return false;
    for(let parent=el.parentElement;parent;parent=parent.parentElement) {
      if(parent.tagName==='DETAILS'&&!parent.open&&!parent.querySelector(':scope > summary')?.contains(el))return false;
    }
    return true;
  };
  const hit = el => {if(!visible(el))return false;const r=el.getBoundingClientRect(),p=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);return p===el||el.contains(p)};
  const details=document.querySelector('.rd-map-destinations'), summary=details?.querySelector('summary'), list=details?.querySelector('ul'), active=document.activeElement;
  const buttons=[...document.querySelectorAll('.rd-map-light-list button')];
  const codes=[...buttons.map(el=>el.textContent.trim().split(',')[0]), ...[...document.querySelectorAll('.rd-lf-marker[aria-label]')].map(el=>el.getAttribute('aria-label').split(',')[0]).filter(x=>x.startsWith('FX-'))].sort();
  return { viewport:{innerWidth,innerHeight,devicePixelRatio,rootFont:getComputedStyle(document.documentElement).fontSize}, open:details?.open, summary:{text:summary?.textContent,box:box(summary),hit:hit(summary)},list:box(list),buttons:buttons.length,codes, horizontalOverflow:Math.max(0,document.documentElement.scrollWidth-document.documentElement.clientWidth),active:{tag:active?.tagName,text:active?.textContent?.trim().slice(0,160),inList:!!active?.closest('.rd-map-light-list'),isSummary:active===summary,hit:hit(active),outline:getComputedStyle(active).outlineStyle}, dock:document.querySelector('.rd-page')?.dataset.dock, controls:[...document.querySelectorAll('.rd-map-controls button,.rd-map-controls summary,.leaflet-control-zoom a')].filter(visible).map(el=>({text:el.getAttribute('aria-label')||el.textContent,box:box(el),hit:hit(el),disabled:el.disabled||el.getAttribute('aria-disabled')==='true'})),errors:globalThis.__mawallBench?.errors||[],commands:globalThis.__mawallBench?.commands||[],nonReads:(globalThis.__mawallBench?.requests||[]).filter(request=>request.method!=='GET')};
})()`;

async function nativeKey(page, name, code, modifiers=0) {
  await key(page,{key:name,code:name,windowsVirtualKeyCode:code,modifiers,...(name==='Enter'?{text:'\r'}:{})});
  await delay(100);
}
async function capture(page,name) {
  const {data}=await page.send('Page.captureScreenshot',{format:'jpeg',quality:86});
  await writeFile(join(output,name+'.jpg'),Buffer.from(data,'base64'));
}
function assertUsable(facts) {
  assert.equal(facts.horizontalOverflow,0,'Document must not overflow horizontally');
  assert.equal(facts.summary.hit,true,'Summary must be visible and receive pointer input');
  assert.ok(facts.summary.box.height>=43,'Summary needs an operable target');
  assert.ok(facts.summary.box.x>=0&&facts.summary.box.right<=facts.viewport.innerWidth+1,'Summary must fit viewport');
  for(const control of facts.controls)if(!control.disabled)assert.equal(control.hit,true,'Map control must remain reachable: '+control.text);
}
async function artifactDigest(directory) {
  const files=[];
  async function walk(path,prefix='') {
    for(const entry of await readdir(path,{withFileTypes:true})) {
      const file=join(path,entry.name),name=prefix+entry.name;
      if(entry.isDirectory())await walk(file,name+'/');
      else files.push({path:name,sha256:createHash('sha256').update(await readFile(file)).digest('hex')});
    }
  }
  await walk(directory);files.sort((a,b)=>a.path.localeCompare(b.path));
  return {files,sha256:createHash('sha256').update(JSON.stringify(files)).digest('hex')};
}
async function examine(testCase,theme,url) {
  const id=testCase.id+'-'+theme;
  const profile=await mkdtemp(join(tmpdir(),'mawall-map-destinations-'));
  profiles.push(profile);
  const port=await availablePort();
  const browser=launchChromium({executable:resolveChromium(),debuggingPort:port,userDataDirectory:profile,headful:false,viewport:testCase});
  let cdp,page;
  const states=[];
  try {
    const version=await waitForBrowserJson({url:`http://127.0.0.1:${port}/json/version`,timeoutMs:60000,code:'BROWSER_NOT_READY',browser,browserOutput:captureOutput(browser)});
    cdp=await CdpClient.connect(version.webSocketDebuggerUrl);
    if(testCase.browserZoom) {
      const target=await cdp.send('Target.createTarget',{url:'chrome://settings/appearance'});
      const settings=await CdpClient.connect(`ws://127.0.0.1:${port}/devtools/page/${target.targetId}`);
      try {
        await settings.send('Runtime.enable');await waitForDocument(settings);
        assert.equal(await evaluate(settings,'typeof chrome.settingsPrivate?.setDefaultZoom'),'function');
        await evaluate(settings,`chrome.settingsPrivate.setDefaultZoom(${testCase.browserZoom});true`);
        await delay(200);
      } finally {settings.close();await cdp.send('Target.closeTarget',{targetId:target.targetId});}
    }
    const target=await cdp.send('Target.createTarget',{url:'about:blank'});
    page=await CdpClient.connect(`ws://127.0.0.1:${port}/devtools/page/${target.targetId}`);
    for(const domain of ['Page','Runtime','Network'])await page.send(domain+'.enable');
    if(!testCase.browserZoom)await page.send('Emulation.setDeviceMetricsOverride',{width:testCase.width,height:testCase.height,deviceScaleFactor:1,mobile:false});
    await prepareVisualCapture(page,{now:EVIDENCE_NOW});
    for(const source of [storagePinScript({mapDiag:false}),`localStorage.setItem('ros-theme',${JSON.stringify(theme)})`,authenticatedQualityFixtureScript(),benchFixtureScript(fixture)])await page.send('Page.addScriptToEvaluateOnNewDocument',{source});
    await page.send('Page.navigate',{url:url+ROUTE});await waitForDocument(page);
    const readyBy=Date.now()+20000;let ready=false;
    while(Date.now()<readyBy) {
      ready=await evaluate(page,`!!document.querySelector('.rd-map-destinations summary') && !!document.querySelector('.leaflet-container')`);
      if(ready)break;await delay(50);
    }
    assert.equal(ready,true,'Compiled map and destinations must mount within the readiness timeout');
    await delay(400);
    if(testCase.browserZoom)assert.ok(Math.abs(await evaluate(page,'devicePixelRatio')-2)<0.05,'Native browser zoom must actually apply');
    if(testCase.textScale){await evaluate(page,`document.documentElement.style.fontSize='200%'`);await delay(200);}
    if(await evaluate(page,`innerWidth<=760 && document.querySelector('.rd-page')?.dataset.dock==='open'`)) {
      assert.ok(await clickSelector(page,'.rd-dock-handle'),'The narrow dock must be collapsible');await delay(250);
    }
    const closed=await evaluate(page,factsSource);states.push({stage:'closed',...closed});
    assertUsable(closed);assert.equal(closed.open,false);assert.equal(closed.buttons,0,'Closed disclosure must not retain a hidden button per pin');
    await evaluate(page,`document.querySelector('.rd-map-destinations summary').focus()`);
    await nativeKey(page,'Tab',9);
    assert.equal((await evaluate(page,factsSource)).active.inList,false,'Native Tab from closed summary must skip list');
    await nativeKey(page,'Tab',9,8);
    assert.equal((await evaluate(page,factsSource)).active.isSummary,true,'Shift+Tab must return to summary');
    await nativeKey(page,'Enter',13);await delay(150);
    const opened=await evaluate(page,factsSource);states.push({stage:'opened',...opened});
    assertUsable(opened);assert.equal(opened.open,true);assert.ok(opened.buttons>500,'Stress fixture must retain the full light-pin population');
    assert.deepEqual(opened.codes,expectedCodes,'Rich pins plus textual destinations must retain every visible fixture destination exactly once');
    await capture(page,id+'-open');
    await nativeKey(page,'Tab',9);
    const first=await evaluate(page,factsSource);states.push({stage:'first-native-tab',...first});
    assert.equal(first.active.inList,true);assert.equal(first.active.hit,true);assert.notEqual(first.active.outline,'none','Keyboard focus must be visible');
    await evaluate(page,`document.querySelector('.rd-map-destinations summary').focus()`);
    await nativeKey(page,'Enter',13);
    assert.equal((await evaluate(page,factsSource)).buttons,0,'Closing must release textual list DOM');
    await capture(page,id+'-closed');
    await nativeKey(page,'Enter',13);await delay(150);
    const chosen=await evaluate(page,`(()=>{const el=[...document.querySelectorAll('.rd-map-light-list button')].at(-1);el.focus();return el.textContent.trim().split(',')[0]})()`);
    const delivery=fixture.deliveries.find(d=>d.code===chosen);assert.ok(delivery);
    await nativeKey(page,'Enter',13);await delay(700);
    const focus=await evaluate(page,`(()=>{const panel=document.querySelector('.rd-panel'),active=document.activeElement;const el=panel?.querySelector('[data-delivery-id="${delivery.id}"]')||panel?.querySelector('[data-stop-id="${delivery.id}"]')?.closest('.rd-run-card');return {code:${JSON.stringify(chosen)},targetFound:!!el,focusInTarget:!!el&&(el===active||el.contains(active)),focusText:active?.textContent?.trim().slice(0,160),mapInstances:document.querySelectorAll('.leaflet-container').length}})()`);
    states.push({stage:'selected-last',...focus});assert.equal(focus.focusInTarget,true,'Selection must reveal and focus the canonical dock target');assert.equal(focus.mapInstances,1);
    const final=await evaluate(page,factsSource);assert.deepEqual(final.errors,[]);assert.equal(final.nonReads.length,0,'Reading/selecting map destinations must not issue a non-GET request');
    return {id,testCase,theme,browser:version.Browser,states,passed:true};
  } catch(error){return {id,testCase,theme,states,error:String(error.stack||error),passed:false};}
  finally {page?.close();cdp?.close();await stopBrowser(browser);}
}
await mkdir(output,{recursive:true});
const artifactBefore=await artifactDigest(distribution);
try {
  const port=await availablePort(),url=`http://127.0.0.1:${port}`;
  preview=await startCompressedPreview(port,distribution);await waitForHttp(url+'/login',20000,'PREVIEW_NOT_READY');
  for(const testCase of cases.filter(item=>item.id==='texto200'))for(const theme of ['light','dark']) {
    const result=await examine(testCase,theme,url);results.push(result);
    console.log(result.id+': '+(result.passed?'PASS':result.error));
    await writeFile(join(output,'facts.json'),JSON.stringify(results,null,2)+'\n');
  }
} finally {
  try{await stopPreview(preview);}catch(error){cleanupErrors.push({target:'preview',error:String(error)});}
  for(const directory of profiles){const absolute=resolve(directory);try{assert.ok(absolute.startsWith(resolve(tmpdir())+sep)&&absolute.includes('mawall-map-destinations-'));await rm(absolute,{recursive:true,force:true,maxRetries:5,retryDelay:200});}catch(error){cleanupErrors.push({target:absolute,error:String(error)});}}
  const artifactAfter=await artifactDigest(distribution);
  await writeFile(join(output,'artifact.json'),JSON.stringify({distribution,artifactBefore,artifactAfter,unchanged:artifactBefore.sha256===artifactAfter.sha256,cleanupErrors,fixtures:'estresse/seed1/EVIDENCE_NOW',scope:'Compiled functional and layout evidence; no paint latency or physical-device claim',completedAt:new Date().toISOString()},null,2)+'\n');
  assert.equal(artifactAfter.sha256,artifactBefore.sha256);
}
if(results.some(result=>!result.passed)||cleanupErrors.length)process.exitCode=1;


/** Real NotificationBanner and storefront styles; the shell state is an explicit local fixture. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { availablePort, captureOutput, CdpClient, requestJson, stopPreview, waitForBrowserJson } from '../../../restaurant-os/scripts/check-web-browser-quality.mjs';
import { evaluate, waitForCondition } from '../../../restaurant-os/scripts/check-menu-browser-quality.mjs';
import { closeProbeBrowser, launchProbeBrowser } from './probe-source-artifact.mjs';

const source = fileURLToPath(new URL('../../../restaurant-os/apps/menu/src/', import.meta.url));
const forceFallback=process.env.NOTIFICATION_PROBE_FORCE_FALLBACK==='1';
const report = { artifactKind: 'source-component', fixture: 'Real NotificationBanner, Icon, dictionaries, local fonts and complete main stylesheet order. Explicit shell-state fixture; no App/order/payment/provider execution.', fallback:forceFallback?'CSS feature condition forced in the isolated compiled fixture; not a Firefox104 engine certification':'native feature support', cases: [], runtimeErrors: [] };
let folder, profile, server, browser, cdp, debuggingPort;
const cleanupErrors = [];
const shell = `import {useSyncExternalStore} from 'react';
const listeners=new Set();let dismissals=0;
const dismissNotification=()=>{dismissals++;state={...state,notification:null};for(const listener of listeners)listener();};
let state={notification:null,modal:null,paymentOpen:false,dismissNotification};
function update(values){state={...state,...values};for(const listener of listeners)listener();}
export function useShopShell(){return useSyncExternalStore(listener=>{listeners.add(listener);return()=>listeners.delete(listener);},()=>state);}
globalThis.notificationFixture={show:()=>update({notification:{title:'Saiu para entrega',text:'O pedido está a caminho do endereço que você informou.'},modal:null,paymentOpen:false}),clear:()=>update({notification:null}),payment:value=>update({paymentOpen:value}),modal:value=>update({modal:value}),count:()=>dismissals};`;
const styles = ['shop-tokens.css','shop.css','shop-v2.css','shop-checkout.css','shop-rodada2.css','shop-paridade.css','shop-experience.css','checkout-experience.css','shop-app.css','shop-catalog.css','shop-account.css','shop-order.css','error-boundary.css','shop-accessibility.css'];
const files = ['components/NotificationBanner.tsx', 'shop-app.css', ...styles.filter(file => file !== 'shop-app.css')];
const hashes = async () => Object.fromEntries(await Promise.all(files.map(async file => [file, createHash('sha256').update(await readFile(join(source,file))).digest('hex')])));
const safelyRemove = async (directory, prefix) => { const target=resolve(directory), child=relative(resolve(tmpdir()),target);if(!child||child.startsWith('..')||isAbsolute(child)||!child.startsWith(prefix)||/[\\/]/.test(child))throw Error('Unsafe probe cleanup');await rm(target,{recursive:true,force:true,maxRetries:6,retryDelay:250}); };
try {
  report.sourceHashes = await hashes();
  folder = await mkdtemp(join(tmpdir(),'mawall-notification-source-'));
  const require=createRequire(new URL('../../../restaurant-os/apps/menu/package.json',import.meta.url));
  const {build}=createRequire(require.resolve('vite'))('esbuild');
  await build({stdin:{contents:`import React from 'react';import {createRoot} from 'react-dom/client';import {NotificationBanner} from './components/NotificationBanner';import '@fontsource-variable/space-grotesk/wght.css';import '@fontsource-variable/hanken-grotesk/wght.css';${styles.map(file=>`import './${file}';`).join('')}createRoot(document.getElementById('root')).render(<main className="shop shop-app"><button id="underlying" onClick={()=>{globalThis.underlyingClicks=(globalThis.underlyingClicks??0)+1;}}>Continuar na loja</button><NotificationBanner /></main>);`,resolveDir:source,loader:'tsx'},outdir:folder,bundle:true,format:'esm',platform:'browser',jsx:'automatic',entryNames:'notification',assetNames:'assets/[name]-[hash]',loader:{'.woff2':'file','.woff':'file'},plugins:[{name:'explicit-shell-state-fixture',setup(builder){builder.onResolve({filter:/^\.\.\/state\/shop-shell$/},()=>({path:'shell-fixture',namespace:'fixture'}));builder.onLoad({filter:/.*/,namespace:'fixture'},()=>({contents:shell,loader:'js',resolveDir:source}));}}]});
  if(forceFallback){const css=await readFile(join(folder,'notification.css'),'utf8');const condition=/@supports\s+not\s*\(\s*container-type\s*:\s*inline-size\s*\)/g;assert.ok(condition.test(css),'actual unsupported-feature fallback exists');await writeFile(join(folder,'notification.css'),css.replace(condition,'@supports (display: grid)'));}
  await writeFile(join(folder,'index.html'),'<!doctype html><html lang="pt-BR" data-theme="auto"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/notification.css"><div id="root"></div><script type="module" src="/notification.js"></script></html>');
  server=createServer(async(req,res)=>{try{const pathname=new URL(req.url,'http://127.0.0.1').pathname;const path=resolve(folder,'.'+(pathname==='/'?'/index.html':pathname));const child=relative(folder,path);if(child.startsWith('..')||isAbsolute(child))throw Error('Invalid fixture path');const body=await readFile(path);res.writeHead(200,{'Content-Type':path.endsWith('.html')?'text/html':path.endsWith('.css')?'text/css':path.endsWith('.woff2')?'font/woff2':'text/javascript','Cache-Control':'no-store'});res.end(body);}catch{res.writeHead(404);res.end();}});
  const port=await availablePort();await new Promise(resolve=>server.listen(port,'127.0.0.1',resolve));
  debuggingPort=await availablePort();profile=await mkdtemp(join(tmpdir(),'mawall-notification-browser-'));browser=launchProbeBrowser({debuggingPort,userDataDirectory:profile});
  await waitForBrowserJson({url:`http://127.0.0.1:${debuggingPort}/json/version`,timeoutMs:60000,code:'NOTIFICATION_SOURCE_BROWSER_READY',browser,browserOutput:captureOutput(browser)});
  const target=await requestJson(`http://127.0.0.1:${debuggingPort}/json/new?about:blank`,{method:'PUT'});cdp=await CdpClient.connect(target.webSocketDebuggerUrl);await Promise.all([cdp.send('Page.enable'),cdp.send('Runtime.enable')]);await cdp.send('Page.bringToFront');
  cdp.socket.addEventListener('message',event=>{const message=JSON.parse(String(event.data));if(message.method==='Runtime.exceptionThrown')report.runtimeErrors.push(message.params.exceptionDetails?.text??'exception');});
  await cdp.send('Page.navigate',{url:`http://127.0.0.1:${port}/`});await waitForCondition(cdp,()=>Boolean(window.notificationFixture),null,10000,'real source fixture mounted');await evaluate(cdp,()=>document.fonts.ready);
  await mkdir(new URL('./evidence/',import.meta.url),{recursive:true});
  for(const width of [390,320])for(const scale of [1,2])for(const height of scale===2?[844,320]:[844]){
    await cdp.send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false});
    await cdp.send('Emulation.setEmulatedMedia',{features:[{name:'prefers-color-scheme',value:'light'},{name:'prefers-reduced-motion',value:'reduce'}]});
    await evaluate(cdp,scale=>{document.documentElement.style.fontSize=scale===2?'200%':'';notificationFixture.clear();},scale);await evaluate(cdp,()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));await evaluate(cdp,()=>notificationFixture.show());
    await waitForCondition(cdp,()=>document.querySelector('.shop-notification')!==null,null,5000,'notification mounted');await evaluate(cdp,()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    const geometry=await evaluate(cdp,()=>{const notice=document.querySelector('.shop-notification'),message=notice.querySelector('.shop-notification__message'),close=notice.querySelector('button'),icon=notice.querySelector('.shop-notification__content > .shop-icon');const words=[];for(const element of message.querySelectorAll('strong,p')){const node=element.firstChild;for(const match of node.textContent.matchAll(/\p{L}{4,}/gu)){const range=document.createRange();range.setStart(node,match.index);range.setEnd(node,match.index+match[0].length);words.push({word:match[0],boxes:[...range.getClientRects()].map(rect=>({x:rect.x,y:rect.y,width:rect.width,height:rect.height}))});}}return{rootFont:getComputedStyle(document.documentElement).fontSize,width:innerWidth,height:innerHeight,scrollWidth:document.documentElement.scrollWidth,notice:notice.getBoundingClientRect().toJSON(),message:message.getBoundingClientRect().toJSON(),close:close.getBoundingClientRect().toJSON(),icon:icon.getBoundingClientRect().toJSON(),words,aria:notice.getAttribute('aria-live')};});
    assert.ok(geometry.scrollWidth<=width,'no horizontal viewport overflow');assert.ok(geometry.close.width>=44&&geometry.close.height>=44,'dismiss target keeps physical44px minimum');assert.ok(geometry.close.top>=0&&geometry.close.bottom<=height,'dismiss remains reachable in low viewport');assert.equal(geometry.aria,'polite');
    assert.ok(geometry.words.every(word=>word.boxes.length===1),'every word remains whole, not split into narrow fragments');
    if(scale===2||forceFallback)assert.ok(geometry.message.width>=geometry.notice.width*.65,'amplified text gets a broad independent row');else assert.ok(geometry.message.left>=geometry.icon.right,'normal-size icon/message arrangement preserved');
    const screenshot=`evidence/Notification-source${forceFallback?'-fallback':''}-${width}-${height}-text${scale*100}.png`;const png=await cdp.send('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});await writeFile(new URL(screenshot,import.meta.url),Buffer.from(png.data,'base64'));
    const before=await evaluate(cdp,()=>notificationFixture.count());await evaluate(cdp,()=>document.querySelector('.shop-notification button').focus());await cdp.send('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13,text:'\r'});await cdp.send('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13});await waitForCondition(cdp,()=>document.querySelector('.shop-notification')===null,null,1000,'keyboard dismissal');assert.equal(await evaluate(cdp,()=>notificationFixture.count()),before+1);await evaluate(cdp,()=>document.getElementById('underlying').click());assert.ok(await evaluate(cdp,()=>underlyingClicks>0),'navigation remains available after dismissal');
    report.cases.push({width,height,scale,status:'PASS',geometry,screenshot});
  }
  await evaluate(cdp,()=>notificationFixture.show());await waitForCondition(cdp,()=>document.querySelector('.shop-notification')!==null,null,1000,'notice before payment');await evaluate(cdp,()=>notificationFixture.payment(true));await waitForCondition(cdp,()=>document.querySelector('.shop-notification')===null,null,1000,'payment hides notification');await evaluate(cdp,()=>notificationFixture.payment(false));await waitForCondition(cdp,()=>document.querySelector('.shop-notification')!==null,null,1000,'notification after payment');await evaluate(cdp,()=>notificationFixture.modal('fixture-dialog'));await waitForCondition(cdp,()=>document.querySelector('.shop-notification')===null,null,1000,'modal hides notification');
  report.sourceHashesAfter=await hashes();assert.deepEqual(report.sourceHashesAfter,report.sourceHashes,'captured source remained stable');assert.equal(report.runtimeErrors.length,0);report.status='PASS';
}catch(error){report.status='FAIL';report.error=String(error);process.exitCode=1;}
finally{cdp?.close();if(browser){await closeProbeBrowser(debuggingPort).catch(()=>{});await stopPreview(browser).catch(()=>{});}if(server)await new Promise(resolve=>server.close(resolve));if(profile)await safelyRemove(profile,'mawall-notification-browser-').catch(error=>cleanupErrors.push(String(error)));if(folder)await safelyRemove(folder,'mawall-notification-source-').catch(error=>cleanupErrors.push(String(error)));}
report.cleanupErrors=cleanupErrors;await writeFile(new URL(forceFallback?'./wave5-notification-source-fallback-probe.json':'./wave5-notification-source-probe.json',import.meta.url),JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2));

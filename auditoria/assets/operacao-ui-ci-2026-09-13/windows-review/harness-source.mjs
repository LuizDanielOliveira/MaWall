import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {createHash} from 'node:crypto';
import {readFile,writeFile,mkdir,mkdtemp,stat} from 'node:fs/promises';
import {resolve,join,extname,sep} from 'node:path';
import {tmpdir} from 'node:os';
import {authenticatedQualityFixtureScript,availablePort,CdpClient,launchBrowser,requestJson} from '../../restaurant-os/scripts/check-web-browser-quality.mjs';
import {directorySha256} from '../../restaurant-os/scripts/lib/web-browser-quality-evidence.mjs';
const arg=name=>process.argv.find(v=>v.startsWith('--'+name+'='))?.slice(name.length+3);
const sha='65df4d0fb2013c1954ae42a07ed635429274f44a',expectedHash=arg('runtime-hash');
assert.match(expectedHash||'',/^[a-f0-9]{64}$/,'Supply the independently verified runtime hash before execution');
assert.ok(arg('runtime'),'Supply the independently verified CI runtime directory');
const dist=resolve(arg('runtime')),out=resolve('.tmp/operacao-ui/'+(arg('label')||'linux65-reference-windows-visual'));
assert.equal(process.platform,'win32','This evidence explicitly describes a Windows renderer');
try{await stat(out);throw Error('Refusing to overwrite an earlier visual run');}catch(e){if(e.code!=='ENOENT')throw e;}
const version=JSON.parse(await readFile(join(dist,'version.json'),'utf8'));assert.equal(version.commit,sha);
assert.equal(await directorySha256(dist),expectedHash,'CI runtime differs from verified bytes');
await mkdir(out,{recursive:true});
const fixture=authenticatedQualityFixtureScript(),digest=bytes=>createHash('sha256').update(bytes).digest('hex');
await writeFile(join(out,'harness-source.mjs'),await readFile(new URL(import.meta.url)));
const matrix=[];for(const width of[1024,1366])for(const theme of['light','dark'])for(const route of['orders','kitchen','bar'])matrix.push({id:`linux65-windows-chrome-${route}-${width}x768-${theme}`,route,width,height:768,theme});
await writeFile(join(out,'matrix.json'),JSON.stringify(matrix,null,2));
const delay=ms=>new Promise(r=>setTimeout(r,ms));
async function evaluate(cdp,expression){const r=await cdp.send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw Error(JSON.stringify(r.exceptionDetails));return r.result.value;}
async function until(cdp,expression){const deadline=Date.now()+20000;while(Date.now()<deadline){if(await evaluate(cdp,expression))return;await delay(100);}throw Error('Ready timeout: '+expression);}
function bootstrap(theme){
 const now=Date.parse('2026-07-14T12:00:00.000Z'),NativeDate=Date;class FixedDate extends NativeDate{constructor(...a){super(...(a.length?a:[now]));}static now(){return now;}}Object.setPrototypeOf(FixedDate,NativeDate);globalThis.Date=FixedDate;
 localStorage.setItem('ros-theme',theme);sessionStorage.setItem('ros-quality-audit','realtime-off');globalThis.__visualQA={runtimeErrors:[]};
 addEventListener('error',e=>__visualQA.runtimeErrors.push(String(e.error||e.message)));addEventListener('unhandledrejection',e=>__visualQA.runtimeErrors.push(String(e.reason)));
}
function measure(){
 const visible=e=>e.checkVisibility({checkOpacity:true,checkVisibilityCSS:true})&&e.getBoundingClientRect().width>0;
 const rect=e=>{if(!e)return null;const r=e.getBoundingClientRect();return{x:r.x,y:r.y,w:r.width,h:r.height,right:r.right,bottom:r.bottom};};
 const selectors=['.app-content','.orders-center','.orders-toolbar','.orders-workspace','.orders-list','.kds-board','.kds-controlbar','.kds-focus','.kds-empty','.kds-conn'];
 const nodes=selectors.map(selector=>{const e=document.querySelector(selector),s=e&&getComputedStyle(e);return{selector,rect:rect(e),text:e?.textContent?.replace(/\s+/g,' ').trim().slice(0,180),color:s?.color,background:s?.backgroundColor,font:s?.font,fontFamily:s?.fontFamily};});
 const openOverlays=[...document.querySelectorAll('.orders-filters-popover,details[open],[role="dialog"],[role="menu"]')].filter(visible).map(e=>({class:e.className,role:e.getAttribute('role'),rect:rect(e)}));
 return{url:location.href,theme:document.documentElement.dataset.theme,viewport:{width:innerWidth,height:innerHeight,dpr:devicePixelRatio},fonts:document.fonts.status,fontFaces:[...document.fonts].map(f=>({family:f.family,status:f.status})),bodyOverflowX:document.documentElement.scrollWidth-innerWidth,bodyOverflowY:document.documentElement.scrollHeight-innerHeight,orderRows:document.querySelectorAll('[data-flip-id]').length,kdsTickets:document.querySelectorAll('[data-kds-ticket-id]').length,openOverlays,nodes,runtimeErrors:__visualQA.runtimeErrors,bodyText:document.body.innerText};
}
const port=await availablePort(),mime={'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json','.woff2':'font/woff2','.svg':'image/svg+xml','.png':'image/png','.webp':'image/webp'};
const server=createServer(async(req,res)=>{try{let f=resolve(dist,'.'+decodeURIComponent(new URL(req.url,'http://localhost').pathname));if(f!==dist&&!f.startsWith(dist+sep)){res.writeHead(403);return res.end();}try{if(!(await stat(f)).isFile())f=join(dist,'index.html');}catch{f=join(dist,'index.html');}res.writeHead(200,{'Content-Type':mime[extname(f)]||'application/octet-stream','Cache-Control':'no-store'});res.end(await readFile(f));}catch{res.writeHead(500);res.end();}});
await new Promise(r=>server.listen(port,'127.0.0.1',r));let browser,cdp;const results=[];
try{
 const debug=await availablePort();browser=launchBrowser({debuggingPort:debug,userDataDirectory:await mkdtemp(join(tmpdir(),'linux65-win-visual-'))});browser.stdout.on('data',()=>{});browser.stderr.on('data',()=>{});let browserVersion;for(let i=0;i<100;i++){try{browserVersion=await requestJson(`http://127.0.0.1:${debug}/json/version`);break;}catch{await delay(100);}}assert.ok(browserVersion);
 const identity={artifactSource:sha,artifactOrigin:'Linux CI artifact supplied and independently verified by audit_orders/root',artifactRuntimeSha256:expectedHash,artifactVersion:version,runtimeDirectory:dist,renderPlatform:process.platform,renderEnvironment:'Chrome headless on Windows; these are NOT Linux browser screenshots',browser:browserVersion.Browser,userAgent:browserVersion['User-Agent'],fixture:'Unmodified authenticatedQualityFixtureScript; empty operational queues',fixtureSha256:digest(fixture),harnessSha256:digest(await readFile(new URL(import.meta.url))),boundaries:['No production API, no native devices, no structural baseline update.','Twelve visual review samples, not a rerun of the 100-case operational matrix or six motion tests.','No popovers were opened; reduced motion and font/image readiness stabilize capture.','This script does not measure or certify initial CLS or frame performance.']};await writeFile(join(out,'identity.json'),JSON.stringify(identity,null,2));
 for(const c of matrix){
  const tab=await requestJson(`http://127.0.0.1:${debug}/json/new?about:blank`,{method:'PUT'});cdp=await CdpClient.connect(tab.webSocketDebuggerUrl);for(const d of['Page','Network','Runtime'])await cdp.send(d+'.enable');await cdp.send('Network.setCacheDisabled',{cacheDisabled:true});await cdp.send('Network.setBypassServiceWorker',{bypass:true});await cdp.send('Network.setBlockedURLs',{urls:['*kaspersky-labs.com*','*kis.v2.scr*']});await cdp.send('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});await cdp.send('Emulation.setDeviceMetricsOverride',{width:c.width,height:c.height,deviceScaleFactor:1,mobile:false,screenWidth:c.width,screenHeight:c.height});
  await cdp.send('Page.addScriptToEvaluateOnNewDocument',{source:`(${bootstrap.toString()})(${JSON.stringify(c.theme)});`});await cdp.send('Page.addScriptToEvaluateOnNewDocument',{source:fixture});await cdp.send('Storage.clearDataForOrigin',{origin:`http://127.0.0.1:${port}`,storageTypes:'local_storage'});await cdp.send('Page.navigate',{url:`http://127.0.0.1:${port}/app/${c.route}`});
  const selector=c.route==='orders'?'.orders-center':'.kds-page-stack .kds-controlbar';await until(cdp,`Boolean(document.querySelector(${JSON.stringify(selector)}))`);await evaluate(cdp,'document.fonts.ready.then(()=>Promise.all([...document.images].map(i=>i.decode().catch(()=>{}))))');await delay(1300);
  const data=await evaluate(cdp,`(${measure.toString()})()`),a=JSON.stringify(data.nodes.map(n=>n.rect));await delay(250);const b=await evaluate(cdp,`(${measure.toString()})()`);const result={case:c,capture:'Linux CI artifact rendered by Chrome Windows; closed default views',idleGeometryStable:a===JSON.stringify(b.nodes.map(n=>n.rect)),...b};assert.equal(result.theme,c.theme);assert.equal(result.orderRows,0);assert.equal(result.kdsTickets,0);assert.deepEqual(result.openOverlays,[]);assert.deepEqual(result.runtimeErrors,[]);assert.ok(result.idleGeometryStable);
  const shot=await cdp.send('Page.captureScreenshot',{format:'png',captureBeyondViewport:false}),png=Buffer.from(shot.data,'base64');result.screenshotSha256=digest(png);await writeFile(join(out,c.id+'.png'),png);await writeFile(join(out,c.id+'.json'),JSON.stringify(result,null,2));results.push(result);await writeFile(join(out,'results.json'),JSON.stringify({identity,results},null,2));console.log(JSON.stringify({id:c.id,captured:true,theme:result.theme,overlays:0,errors:0,stable:result.idleGeometryStable}));cdp.close();cdp=null;await fetch(`http://127.0.0.1:${debug}/json/close/${tab.id}`);
 }
 assert.equal(await directorySha256(dist),expectedHash,'CI runtime changed during captures');await writeFile(join(out,'summary.json'),JSON.stringify({identity,cases:results.length,closedViews:results.every(r=>!r.openOverlays.length),emptyQueues:results.every(r=>!r.orderRows&&!r.kdsTickets),runtimeErrors:results.flatMap(r=>r.runtimeErrors),stable:results.every(r=>r.idleGeometryStable),runtimeUnchanged:true,visualApproval:'Pending root review of the PNGs; capture completion alone is not visual approval.'},null,2));
 await writeFile(join(out,'README.md'),`# Artefato Linux65df renderizado no Chrome Windows\n\nFonte: \`${sha}\`. Runtime SHA256: \`${expectedHash}\`. Browser: ${identity.browser}.\n\nEstas 12 capturas usam a fixture oficial vazia e vistas fechadas. São capturas locais Windows de bytes vindos do CI Linux; não são screenshots do navegador Linux. Não alteram baselines e não substituem a matriz operacional ba20. A conclusão visual depende da revisão humana do root.\n\n| Rota | Viewport | Tema | PNG |\n| --- | --- | --- | --- |\n${matrix.map(c=>`| ${c.route} | ${c.width}×${c.height} | ${c.theme} | [captura](${c.id}.png) |`).join('\n')}\n`);
 console.log('COMPLETE '+out);
}finally{cdp?.close();browser?.kill('SIGTERM');await new Promise(r=>server.close(r));}

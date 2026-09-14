import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { readFile, writeFile, mkdir, mkdtemp, stat } from 'node:fs/promises';
import { resolve, join, extname, sep } from 'node:path';
import { tmpdir } from 'node:os';
import { availablePort, CdpClient, launchBrowser, requestJson } from '../../restaurant-os/scripts/check-web-browser-quality.mjs';
import { directorySha256 } from '../../restaurant-os/scripts/lib/web-browser-quality-evidence.mjs';
import { fixture, install, officialScript } from './fixture.mjs';
import { journey } from './journey.mjs';
import { orderStress, paymentRefresh } from './stress.mjs';

const arg=(name,fallback)=>process.argv.find(v=>v.startsWith('--'+name+'='))?.slice(name.length+3)||fallback;
const defaultDist='.tmp/operacao-ui/rebaseline/34772060876-1-29746ad4b32dbbd95743e8963c3029cec8072c31/runtime';
const out=resolve('.tmp/garcom-saidas',arg('label','before')),dist=resolve(arg('dist',defaultDist));
await mkdir(out,{recursive:true});
const delay=ms=>new Promise(r=>setTimeout(r,ms));
export const evaluate=async(cdp,expression)=>{const r=await cdp.send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw Error(JSON.stringify(r.exceptionDetails));return r.result.value;};
export async function until(cdp,expression,ms=15000){const end=Date.now()+ms;while(Date.now()<end){if(await evaluate(cdp,expression))return;await delay(80);}throw Error('Timeout '+expression+'\n'+await evaluate(cdp,'document.body.innerText.slice(-2200)'));}
export async function click(cdp,selector){const point=await evaluate(cdp,`(()=>{const e=[...document.querySelectorAll(${JSON.stringify(selector)})].find(e=>e.checkVisibility({checkVisibilityCSS:true})&&!e.disabled);if(!e)return null;e.scrollIntoView({block:'center',inline:'nearest',behavior:'instant'});const r=e.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`);if(!point)throw Error('Target missing '+selector);await cdp.send('Input.dispatchMouseEvent',{type:'mousePressed',button:'left',clickCount:1,...point});await cdp.send('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',clickCount:1,...point});}

function measure(){
  const r=e=>{const b=e.getBoundingClientRect();return{x:b.x,y:b.y,w:b.width,h:b.height,right:b.right,bottom:b.bottom};};
  const visible=e=>e.checkVisibility({checkOpacity:true,checkVisibilityCSS:true})&&e.getBoundingClientRect().width>0;
  const name=e=>(e.getAttribute('aria-label')||e.innerText||e.className).trim().replace(/\s+/g,' ').slice(0,150);
  const root=document.querySelector('.wt-page')||document.body;
  const ancestors=e=>{const b=r(e),out=[];for(let p=e.parentElement;p&&p!==document.body;p=p.parentElement){const s=getComputedStyle(p),a=r(p);if(/hidden|clip/.test(s.overflowX)&&(b.x<a.x-1||b.right>a.right+1))out.push({axis:'x',class:p.className});if(/hidden|clip/.test(s.overflowY)&&(b.y<a.y-1||b.bottom>a.bottom+1))out.push({axis:'y',class:p.className});}return out;};
  const controls=[...root.querySelectorAll('button,input,select,summary,a[href]')].filter(visible).map(e=>{const b=r(e),x=b.x+b.w/2,y=b.y+b.h/2,inViewport=x>=0&&x<innerWidth&&y>=0&&y<innerHeight,hit=inViewport?document.elementFromPoint(x,y):null;return{label:name(e),class:e.className,rect:b,disabled:!!e.disabled,inViewport,covered:inViewport&&!e.contains(hit)&&!hit?.contains(e),hit:hit?.className,clipped:ancestors(e),font:getComputedStyle(e).fontSize};});
  const cards=[...root.querySelectorAll('.wt-table-row,.wt-priority-row,.wt-now-card,.wt-order-group')].filter(visible).map(e=>({class:e.className,label:name(e),rect:r(e)}));
  const collisions=[];
  for(const group of root.querySelectorAll('.wt-table-row-title,.wt-timeline,.wt-section-heading,.wt-directory-header,.wt-summary')){
    const leaves=[...group.querySelectorAll('strong,.wt-badge,.wt-timeline-row > div > span,h1,h2,.wt-text-action')].filter(visible);
    for(let i=0;i<leaves.length;i++)for(let j=i+1;j<leaves.length;j++){if(leaves[i].contains(leaves[j])||leaves[j].contains(leaves[i]))continue;const a=r(leaves[i]),b=r(leaves[j]),w=Math.min(a.right,b.right)-Math.max(a.x,b.x),h=Math.min(a.bottom,b.bottom)-Math.max(a.y,b.y);if(w>1&&h>1)collisions.push({a:name(leaves[i]),b:name(leaves[j]),w,h,group:group.className});}
  }
  const firstTable=root.querySelector('.wt-table-row');
  const products=[...root.querySelectorAll('.wt-product')].map(e=>{const copy=e.querySelector('.wt-product-copy'),add=e.querySelector('.wt-product-add'),media=e.querySelector('.wt-product-media'),title=e.querySelector('.wt-product-name');return{name:title.innerText,card:r(e),copy:r(copy),add:r(add),media:media?r(media):null,nameCut:title.scrollWidth>title.clientWidth+1||title.scrollHeight>title.clientHeight+1,display:getComputedStyle(e).display,columns:getComputedStyle(e).gridTemplateColumns,disabled:e.disabled};});
  return{viewport:{w:innerWidth,h:innerHeight},theme:document.documentElement.className,background:getComputedStyle(document.querySelector('.wt-runtime')||document.body).backgroundColor,overflowX:document.documentElement.scrollWidth-innerWidth,root:r(root),cards,controls,collisions,products,firstTableY:firstTable?r(firstTable).y:null,visibleTables:cards.filter(c=>c.class.includes('wt-table-row')&&c.rect.y>=0&&c.rect.bottom<=innerHeight-70).length,headingText:root.querySelector('h1')?.innerText,text:root.innerText,errors:__qa.errors,requests:__qa.requests};
}

function reachability(){
  const root=document.querySelector('.wt-page');if(!root)return[];const position={x:scrollX,y:scrollY};const results=[];
  for(const e of root.querySelectorAll('button,input,select,summary,a[href]')){
    if(!e.checkVisibility({checkOpacity:true,checkVisibilityCSS:true}))continue;
    e.scrollIntoView({block:'center',inline:'center',behavior:'instant'});const r=e.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2,hit=document.elementFromPoint(x,y);
    results.push({label:(e.getAttribute('aria-label')||e.innerText||e.className).trim().slice(0,120),disabled:!!e.disabled,width:r.width,height:r.height,inViewport:x>=0&&x<innerWidth&&y>=0&&y<innerHeight,reachable:e.contains(hit)||!!hit?.contains(e),hit:hit?.className||null});
  }
  scrollTo({...position,behavior:'instant'});return results;
}

const sizes=[[320,740],[360,800],[390,844],[430,932],[768,1024],[1024,768]];
const views=[['tables','/waiter/tables'],['priorities','/waiter/orders'],['ready-detail','/waiter/tables/quality-waiter-table-5'],['partial-detail','/waiter/tables/quality-waiter-table-7']];
let cases=[];for(const [w,h]of sizes)for(const theme of['light','dark'])for(const [view,route]of views)cases.push({w,h,theme,view,route,state:'rich',palette:'amber',id:`${w}-${theme}-${view}`});
for(const theme of ['light','dark'])cases.push({w:390,h:844,theme,view:'tables',route:'/waiter/tables',state:'rich',palette:'coral',id:`390-${theme}-tables-coral`});
if(arg('only',''))cases=cases.filter(c=>arg('only','').split(',').includes(c.id));
if(process.argv.includes('--smoke'))cases=cases.filter(c=>c.w===390&&c.theme==='light');
if(process.argv.includes('--journey'))cases=['light','dark'].map(theme=>({w:390,h:844,theme,view:'journey',route:'/waiter/tables/quality-waiter-table-2',state:'rich',palette:'amber',id:'390-'+theme+'-journey'}));
if(process.argv.includes('--review-smoke'))cases=['light','dark'].map(theme=>({w:390,h:844,theme,view:'journey',reviewOnly:true,route:'/waiter/tables/quality-waiter-table-2',state:'rich',palette:'amber',id:'390-'+theme+'-draft-review'}));
if(process.argv.includes('--stress'))cases=['second-round','latency','failed-a','recent-storage-blocked'].flatMap(stress=>['light','dark'].map(theme=>({w:390,h:844,theme,view:'stress',stress,route:'/waiter/tables/quality-waiter-table-2',state:'rich',palette:'amber',id:'390-'+theme+'-'+stress})));
if(process.argv.includes('--payment-refresh'))cases=['light','dark'].map(theme=>({w:390,h:844,theme,view:'payment-refresh',route:'/waiter/tables/quality-waiter-table-6/checkout',state:'rich',palette:'amber',id:'390-'+theme+'-payment-refresh'}));
if(process.argv.includes('--catalog'))cases=sizes.flatMap(([w,h])=>['light','dark'].map(theme=>({w,h,theme,view:'catalog',catalogFixture:true,route:'/waiter/tables/quality-waiter-table-3/order',state:'rich',palette:'amber',id:w+'-'+theme+'-catalog'})));
if(process.argv.includes('--experiment-320'))cases=cases.filter(c=>c.w===320&&c.view==='tables').map(c=>({...c,experiment320:true}));
const data=fixture(),fixtureBytes=JSON.stringify(data),hash=bytes=>createHash('sha256').update(bytes).digest('hex');
await writeFile(join(out,'fixture.json'),fixtureBytes);await writeFile(join(out,'matrix.json'),JSON.stringify(cases,null,2));
await writeFile(join(out,'harness-source.mjs'),await readFile(new URL(import.meta.url)));await writeFile(join(out,'fixture-source.mjs'),await readFile(new URL('./fixture.mjs',import.meta.url)));
for(const name of ['journey.mjs','stress.mjs'])await writeFile(join(out,name),await readFile(new URL('./'+name,import.meta.url)));
let browser,server,cdp;const results=[];const consoleErrors=[];
try{
  const port=await availablePort();
  server=createServer(async(req,res)=>{try{const url=new URL(req.url,'http://localhost'),candidate=resolve(dist,'.'+decodeURIComponent(url.pathname));if(candidate!==dist&&!candidate.startsWith(dist+sep)){res.writeHead(403);return res.end();}let path=candidate;try{if(!(await stat(path)).isFile())path=join(dist,'index.html');}catch{path=join(dist,'index.html');}const mime={'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json','.woff2':'font/woff2','.svg':'image/svg+xml','.png':'image/png'};res.writeHead(200,{'Content-Type':mime[extname(path)]||'application/octet-stream','Cache-Control':'no-store'});res.end(await readFile(path));}catch(e){res.writeHead(500);res.end(String(e));}});await new Promise(r=>server.listen(port,'127.0.0.1',r));
  const debug=await availablePort();browser=launchBrowser({debuggingPort:debug,userDataDirectory:await mkdtemp(join(tmpdir(),'garcom-ui-'))});browser.stderr.on('data',()=>{});browser.stdout.on('data',()=>{});let version;for(let i=0;i<100;i++){try{version=await requestJson(`http://127.0.0.1:${debug}/json/version`);break;}catch{await delay(100);}}if(!version)throw Error('Browser startup failed');
  const tab=await requestJson(`http://127.0.0.1:${debug}/json/new?about:blank`,{method:'PUT'});cdp=await CdpClient.connect(tab.webSocketDebuggerUrl);for(const d of['Page','Runtime','Network'])await cdp.send(d+'.enable');await cdp.send('Network.setBypassServiceWorker',{bypass:true});await cdp.send('Network.setBlockedURLs',{urls:['https://*']});
  cdp.socket.addEventListener('message',e=>{try{const m=JSON.parse(String(e.data));if(m.method==='Runtime.exceptionThrown')consoleErrors.push(m.params.exceptionDetails.exception?.description||m.params.exceptionDetails.text);if(m.method==='Runtime.consoleAPICalled'&&m.params.type==='error')consoleErrors.push(m.params.args.map(a=>a.value||a.description).join(' '));}catch{}});
  await cdp.send('Page.addScriptToEvaluateOnNewDocument',{source:officialScript});let script;
  await writeFile(join(out,'identity.json'),JSON.stringify({dist,distSha256:await directorySha256(dist),version:JSON.parse(await readFile(join(dist,'version.json'),'utf8')),fixtureSha256:hash(fixtureBytes),harnessSha256:hash(await readFile(new URL(import.meta.url))),journeySha256:hash(await readFile(new URL('./journey.mjs',import.meta.url))),stressSha256:hash(await readFile(new URL('./stress.mjs',import.meta.url))),fixtureSourceSha256:hash(await readFile(new URL('./fixture.mjs',import.meta.url))),officialFixtureSha256:hash(officialScript),browser:version.Browser,caseCount:cases.length,boundary:'Local Windows Chromium, production artifact; deterministic fetch HTTP fixture. No live backend, payment processor or production write.'},null,2));
  for(const c of cases){let result={case:c};const startErrors=consoleErrors.length;
    try{
      if(script)await cdp.send('Page.removeScriptToEvaluateOnNewDocument',{identifier:script});script=(await cdp.send('Page.addScriptToEvaluateOnNewDocument',{source:`(${install.toString()})(${fixtureBytes},${JSON.stringify(c)});`})).identifier;
      await cdp.send('Emulation.setDeviceMetricsOverride',{width:c.w,height:c.h,deviceScaleFactor:1,mobile:c.w<600});await cdp.send('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'no-preference'}]});
      await cdp.send('Page.navigate',{url:`http://127.0.0.1:${port}${c.route}?qa=${c.id}`});await until(cdp,`!!document.querySelector('.wt-page')&&globalThis.__qa?.config.id===${JSON.stringify(c.id)}`);await evaluate(cdp,'document.fonts.ready.then(()=>true)');await delay(450);
      if(c.experiment320){await evaluate(cdp,`(()=>{const s=document.createElement('style');s.dataset.qaExperiment='320-composition';s.textContent='@media(max-width:352px){.wt-floor-page .wt-filter-chips{display:grid;grid-template-columns:repeat(4,minmax(0,1fr))}.wt-workspace.wt-floor-page .wt-now-card{grid-template-columns:minmax(0,1fr) 6rem}}';document.head.append(s);return true})()`);await delay(100);}
      result.measurement=await evaluate(cdp,`(${measure.toString()})()`);
      const shot=await cdp.send('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});await writeFile(join(out,c.id+'.png'),Buffer.from(shot.data,'base64'));
      if(c.view==='journey')result.journey=await journey(cdp,{evaluate,until,click,shot:async(name)=>{const capture=await cdp.send('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});await writeFile(join(out,c.id+'-'+name+'.png'),Buffer.from(capture.data,'base64'));}},c);
      if(c.view==='stress')result.stress=await orderStress(cdp,{evaluate,until,click,shot:async(name)=>{const capture=await cdp.send('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});await writeFile(join(out,c.id+'-'+name+'.png'),Buffer.from(capture.data,'base64'));}},c);
      if(c.view==='payment-refresh')result.paymentRefresh=await paymentRefresh(cdp,{evaluate,until,click,shot:async(name)=>{const capture=await cdp.send('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});await writeFile(join(out,c.id+'-'+name+'.png'),Buffer.from(capture.data,'base64'));}});
      if(c.view.endsWith('detail')){
        result.historyDisclosure=await evaluate(cdp,"!!document.querySelector('details.wt-timeline-panel')");
        if(result.historyDisclosure)await click(cdp,'details.wt-timeline-panel > summary');
        await evaluate(cdp,"document.querySelector('.wt-timeline-panel').scrollIntoView({block:'center',behavior:'instant'})");await delay(100);result.history=await evaluate(cdp,`(${measure.toString()})()`);
        const historyShot=await cdp.send('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});await writeFile(join(out,c.id+'-history.png'),Buffer.from(historyShot.data,'base64'));
      }
      if(c.view==='catalog'){
        await evaluate(cdp,"document.querySelector('.wt-product:has(.wt-product-media)')?.scrollIntoView({block:'center',behavior:'instant'})");await delay(100);result.catalogInspection=await evaluate(cdp,`(${measure.toString()})()`);
        const catalogShot=await cdp.send('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});await writeFile(join(out,c.id+'-inspect.png'),Buffer.from(catalogShot.data,'base64'));
      }
      result.consoleErrors=consoleErrors.slice(startErrors);
      result.reachability=await evaluate(cdp,`(${reachability.toString()})()`);
    }catch(error){result.error=String(error);try{const shot=await cdp.send('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});await writeFile(join(out,c.id+'-error.png'),Buffer.from(shot.data,'base64'));}catch{}}
    results.push(result);await writeFile(join(out,c.id+'.json'),JSON.stringify(result,null,2));console.log(c.id,result.error?'ERROR':'captured');
  }
}finally{await writeFile(join(out,'results.json'),JSON.stringify(results,null,2));cdp?.socket.close();browser?.kill();if(server)await new Promise(r=>server.close(r));}

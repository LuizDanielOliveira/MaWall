/** Built App probe: declared v5 fixtures, isolated profiles; no production requests. */
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { createSpaServer } from '../../../restaurant-os/apps/menu/serve.mjs';
import { availablePort, captureOutput, CdpClient, requestJson, stopPreview, waitForBrowserJson } from '../../../restaurant-os/scripts/check-web-browser-quality.mjs';
import { CLOCK_EPOCH, MENU_FIXTURE, QUOTE_FIXTURE, STORE_FIXTURE, createSession, deterministicEnvironmentSource, evaluate, waitForCondition } from '../../../restaurant-os/scripts/check-menu-browser-quality.mjs';
import { launchProbeBrowser, closeProbeBrowser, reloadProbePage, captureProbeVariants, sourcePreviewOrigin, sourceFingerprint, probeDistribution, probeReceipt } from './probe-source-artifact.mjs';
const slug = STORE_FIXTURE.slug;
const category = MENU_FIXTURE.categories[1].id;
const token = 'TestS1QrToken_01234567890123456789012';
const results = [];
const captureMode = process.env.S1_CAPTURE_ONLY === '1';
let server, browser, profile, copied, debug, htmlSha256, receipt, browserVersion;
const cleanupErrors = [];
let previewUrl = sourcePreviewOrigin();
const artifactKind = previewUrl ? 'source-dev' : 'built-dist';
const sourceHashBefore = previewUrl ? await sourceFingerprint() : null;
async function cleanup(folder, prefix) {
  const target = resolve(folder), child = relative(resolve(tmpdir()), target);
  if (!child || child.startsWith('..') || isAbsolute(child) || !child.startsWith(prefix) || /[\\/]/.test(child)) throw Error('Refusing cleanup outside exact temporary probe folder');
  await rm(target, { recursive: true, force: true, maxRetries: 6, retryDelay: 250 });
}
const assert = (value, message) => { if (!value) throw Error(message); };
const byText = (selector, text) => [...document.querySelectorAll(selector)].find((node) => node.textContent.includes(text));
try {
  if (!previewUrl) {
  copied = await mkdtemp(join(tmpdir(), 'mawall-s1-probe-dist-'));
  await cp(probeDistribution(), copied, { recursive: true });
  htmlSha256 = createHash('sha256').update(await readFile(join(copied, 'index.html'))).digest('hex');
  receipt = await probeReceipt();
  const port = await availablePort(); server = createSpaServer(copied); await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));
  previewUrl = `http://127.0.0.1:${port}`;
  }
  debug = await availablePort(); profile = await mkdtemp(join(tmpdir(), 'mawall-s1-probe-browser-'));
  browser = launchProbeBrowser({ debuggingPort: debug, userDataDirectory: profile });
  await waitForBrowserJson({ url: `http://127.0.0.1:${debug}/json/version`, timeoutMs: 60000, code: 'S1_BROWSER_NOT_READY', browser, browserOutput: captureOutput(browser) });
  for (const scenario of [{id:'promo-390-normal',width:390,promo:true},{id:'promo-1280-normal',width:1280,promo:true},{id:'promo-390-text200',width:390,promo:true,textScale:2},{id:'promo-320-text200',width:320,promo:true,textScale:2}]) {
    const target = await requestJson(`http://127.0.0.1:${debug}/json/new?about:blank`, { method: 'PUT' });
    const cdp = await CdpClient.connect(target.webSocketDebuggerUrl);
    try {
      await Promise.all([cdp.send('Page.enable'), cdp.send('Runtime.enable'), cdp.send('Network.enable')]);
      browserVersion ??= await cdp.send('Browser.getVersion');
      await cdp.send('Network.setBlockedURLs', { urls: ['*kaspersky-labs.com*', '*kis.v2.scr*'] });
      await cdp.send('Emulation.setDeviceMetricsOverride', { width: scenario.width, height: 844, deviceScaleFactor: 1, mobile: false });
      await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }, { name: 'prefers-color-scheme', value: 'light' }] });
      const store = scenario.legacy ? { ...STORE_FIXTURE, theme: 'auto' } : {
        ...STORE_FIXTURE, theme: 'auto', prepMinutes: { min: 20, max: 40 }, branchLabel: 'Matriz', tagline: 'Cozinha da casa',
        ...(scenario.closed ? { schedule: { enabled: true, minLeadMinutes: 30, maxDays: 7, slotMinutes: 30 } } : {}),
        variants: { home: scenario.promo ? 'PROMO' : 'CAPA' },
        fulfillment: { pickup: true, delivery: true, table: true },
        capabilities: { coupon: true, addressMap: false, branches: true, reviews: true, loyalty: true, table: true },
        rating: { average: 4.8, count: 50 }, loyalty: { name: 'Clube da Casa', pointsPerReal: 3, levels: [] },
        delivery: { extraMinutes: 15, freeAboveCents: 8000 },
        welcomeCoupon: { code: 'BEMVINDO', headline: 'Boas-vindas à casa', percentOff: 10, amountOffCents: null, minSubtotalCents: 3000, endsAt: null, firstOrderOnly: false },
        stories: [{ id: 'story-category', label: 'Bebidas', gradientKey: 'sea', emoji: '🥤', targetKind: 'CATEGORY', targetRef: category }],
        banners: [{ id: 'banner-category', title: 'Conheça as bebidas', subtitle: 'Da nossa filial', gradientKey: 'ember', emoji: '🥤', targetKind: 'CATEGORY', targetRef: category }, { id: 'banner-coupon', title: 'Boas-vindas', gradientKey: 'sea', targetKind: 'COUPON', targetRef: 'BEMVINDO' }],
      };
      await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: deterministicEnvironmentSource({ epoch: CLOCK_EPOCH, slug, store, menu: MENU_FIXTURE, quote: QUOTE_FIXTURE, textScale: scenario.textScale ?? 1, storeClosed: Boolean(scenario.closed) }) });
      await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: `(${function (config) {
        globalThis.__s1Shell = () => { const host=document.querySelector('.shop'); const key=host && Object.keys(host).find(k=>k.startsWith('__reactFiber')); let f=host?.[key]; while(f?.return) f=f.return; const stack=[f?.stateNode?.current]; while(stack.length){const node=stack.pop();if(!node)continue;const value=node.memoizedProps?.value;if(value?.goTo&&value?.openCategory)return value;stack.push(node.child,node.sibling);}return null; }; globalThis.__s1Shifts = []; new PerformanceObserver((list) => { for (const e of list.getEntries()) if (!e.hadRecentInput) globalThis.__s1Shifts.push({ value: e.value, sources: e.sources.map(s => ({ tag: s.node?.tagName, cls: s.node?.className, text: s.node?.textContent?.slice(0, 80), before: s.previousRect.toJSON(), after: s.currentRect.toJSON() })) }); }).observe({ type: 'layout-shift', buffered: true });
        if (config.blocked) Storage.prototype.setItem = function () { throw new DOMException('blocked', 'SecurityError'); };
        const original = fetch; let tableCalls = 0;
        globalThis.__s1TableRetry = false;
        document.addEventListener('click', event => { if (event.isTrusted && event.target.closest('.shop-home-aviso button')) globalThis.__s1TableRetry = true; }, true);
        globalThis.fetch = (input, init) => {
          const url = typeof input === 'string' ? input : input.url;
          if (url.includes('/table/')) { tableCalls++; return Promise.resolve(new Response(JSON.stringify(!globalThis.__s1TableRetry ? {} : { tableLabel: 'Mesa 12', sessionOpen: true, tableContextRef: 'table:v1:11111111-1111-4111-8111-111111111111:22222222-2222-4222-8222-222222222222' }), { status: !globalThis.__s1TableRetry ? 503 : 200, headers: { 'content-type': 'application/json' } })); }
          if (url.endsWith('/branches')) return Promise.resolve(new Response(JSON.stringify({ branches: [{ slug: config.slug, label: 'Matriz', name: 'Casa Matriz', addressLabel: 'Rua Central', open: true, reason: null, nextOpenAt: null, closesAt: null, prepMinutes: { min: 20, max: 40 } }, { slug: 'outra-filial', label: 'Outra', name: 'Casa Outra', addressLabel: 'Rua Dois', open: false, reason: null, nextOpenAt: null, closesAt: null, prepMinutes: { min: 20, max: 40 } }] }), { status: 200, headers: { 'content-type': 'application/json' } }));
          return original(input, init);
        };
      }.toString()})(${JSON.stringify({ ...scenario, slug })});` });
      await cdp.send('Page.navigate', { url: `${previewUrl}/pedir/${slug}${scenario.qr ? '#mesa=' + token : ''}` });
      const session = createSession({ cdp, viewport: { width: scenario.width, height: 844, name: scenario.id }, journey: { id: scenario.id } });
      await session.waitFor('.shop-card');
      await new Promise((resolve) => setTimeout(resolve, 350));
      if (scenario.textScale === 2) assert(await evaluate(cdp, () => getComputedStyle(document.documentElement).fontSize === '32px'), '200% text not applied');
      await session.waitFor('.shop-welcome__later');await session.tap('.shop-welcome__later');await waitForCondition(cdp,()=>!document.querySelector('.shop-sheet'),null,3000,'Welcome dismissed');
      await evaluate(cdp,()=>window.scrollTo({top:0,behavior:'instant'}));await evaluate(cdp,()=>document.fonts.ready);await evaluate(cdp,()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
      const geometry=await evaluate(cdp,()=>{const header=document.querySelector('.shop-promo-header'),names=header.querySelector('.shop-homehero__names'),h1=header.querySelector('h1');const rect=e=>e.getBoundingClientRect().toJSON();return{rootFont:getComputedStyle(document.documentElement).fontSize,header:rect(header),names:rect(names),title:rect(h1),titleText:h1.textContent,lineHeight:parseFloat(getComputedStyle(h1).lineHeight),fontSize:parseFloat(getComputedStyle(h1).fontSize),containerWidth:getComputedStyle(header).width,controls:[...header.querySelectorAll('button')].map(e=>({class:e.className,label:e.getAttribute('aria-label')||e.textContent,rect:rect(e),hit:e.contains(document.elementFromPoint(rect(e).x+rect(e).width/2,rect(e).y+rect(e).height/2))})),width:document.documentElement.scrollWidth,viewport:innerWidth,runtime:__menuGate.runtimeErrors,csp:__menuGate.cspViolations,orderPosts:__menuGate.calls.orderPost??0}});
      assert(geometry.width<=geometry.viewport+1,'Header must not create horizontal overflow');assert(geometry.title.height<=geometry.lineHeight*3+1,'Store title must wrap in at most three readable lines');assert(geometry.names.width>=Math.min(200,scenario.width-64),'Store title must retain readable inline space');assert(geometry.controls.every(c=>c.rect.width>=44&&c.rect.height>=44&&c.hit),'All header controls44+ and physically operable at initial position');assert(geometry.titleText==='Cantina da Esquina','Full store heading unchanged');
      if(scenario.textScale===2)assert(geometry.rootFont==='32px','Actual root text200 applied');else assert(geometry.rootFont==='16px','Normal font preserved');
      const filename='S1-promo-header-source-'+scenario.width+'-'+(scenario.textScale===2?'text200':'normal')+'.png';await writeFile(new URL('evidence/'+filename,import.meta.url),Buffer.from((await cdp.send('Page.captureScreenshot',{format:'png'})).data,'base64'));
      await evaluate(cdp,()=>document.querySelector('.shop-banner').scrollIntoView({block:'center',behavior:'instant'}));
      await evaluate(cdp,()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
      const banner=await evaluate(cdp,()=>{const b=document.querySelector('.shop-banner'),copy=b.querySelector('.shop-banner__copy'),title=copy.querySelector('strong'),offer=copy.querySelector('.shop-banner__offer'),r=e=>e.getBoundingClientRect().toJSON(),range=document.createRange();range.setStart(title.firstChild,0);range.setEnd(title.firstChild,7);const rect=r(b);return{button:rect,copy:r(copy),title:r(title),offer:r(offer),wordRects:[...range.getClientRects()].map(r=>r.toJSON()),font:getComputedStyle(title).fontSize,buttonPadding:getComputedStyle(b).padding,copyPadding:getComputedStyle(copy).padding,offerPadding:getComputedStyle(offer).padding,titleText:title.textContent,hit:b.contains(document.elementFromPoint(rect.x+rect.width/2,Math.min(innerHeight-1,Math.max(0,rect.y+rect.height/2)))),documentWidth:document.documentElement.scrollWidth,viewport:innerWidth}});
      assert(banner.documentWidth<=banner.viewport+1,'Banner creates no horizontal overflow');
      assert(banner.wordRects.length===1,'The short title word stays whole at actual font200');assert(banner.hit,'Banner CTA remains physically operable');
      if(scenario.textScale!==2)assert(banner.buttonPadding==='22px'&&banner.copyPadding==='6px'&&banner.offerPadding==='10px 16px','Normal decorative paddings remain exact');
      const bannerFile='S1-promo-banner-source-'+scenario.width+'-'+(scenario.textScale===2?'text200':'normal')+'.png';await writeFile(new URL('evidence/'+bannerFile,import.meta.url),Buffer.from((await cdp.send('Page.captureScreenshot',{format:'png'})).data,'base64'));
      await evaluate(cdp,()=>window.scrollTo({top:0,behavior:'instant'}));await evaluate(cdp,()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
      await session.tap('.shop-promo-header__branch');await session.waitFor('.shop-branch');assert(await evaluate(cdp,()=>document.querySelectorAll('[role="dialog"]').length===1),'One branch dialog opened');await session.tap('.shop-sheet__close');await waitForCondition(cdp,()=>!document.querySelector('.shop-sheet'),null,3000,'Branch closed');assert(await evaluate(cdp,()=>document.activeElement===document.querySelector('.shop-promo-header__branch')),'Opener focus restored');
      for(const type of ['keyDown','keyUp'])await cdp.send('Input.dispatchKeyEvent',{type,key:'Enter',code:'Enter',windowsVirtualKeyCode:13,...(type==='keyDown'?{text:'\r'}:{})});await session.waitFor('.shop-branch');for(const type of ['keyDown','keyUp'])await cdp.send('Input.dispatchKeyEvent',{type,key:'Escape',code:'Escape',windowsVirtualKeyCode:27});await waitForCondition(cdp,()=>!document.querySelector('.shop-sheet'),null,3000,'Keyboard Escape closed branch');assert(await evaluate(cdp,()=>document.activeElement===document.querySelector('.shop-promo-header__branch')),'Keyboard opener focus restored');assert(!geometry.runtime.length&&!geometry.csp.length&&geometry.orderPosts===0,'No runtime/CSP/order side effect');
      results.push({id:scenario.id,banner,status:'passed',geometry,screenshot:'evidence/'+filename,checks:11});
    } catch (error) { results.push({ id: scenario.id, status: 'failed', error: String(error), diagnostic: await evaluate(cdp, () => ({ scrollY, keys: globalThis.__s1Keys, inert: [...document.querySelectorAll("[inert]")].map(n=>({tag:n.tagName,cls:n.className})), body: getComputedStyle(document.body).cssText, bodyStyle: document.body.getAttribute('style'), scrollTop: document.scrollingElement?.scrollTop, sentinel: document.querySelector('.shop-sticky-sentinel')?.getBoundingClientRect().toJSON(), compact: document.querySelector('.shop-sticky')?.outerHTML.slice(0,350), active: document.activeElement?.outerHTML.slice(0,350) })).catch(() => null), body: await evaluate(cdp, () => document.body.innerText.slice(0, 1700)).catch(() => null) }); }
    finally { cdp.close(); await fetch(`http://127.0.0.1:${debug}/json/close/${target.id}`).catch(() => {}); }
  }
} finally {
  if (browser) { await closeProbeBrowser(debug).catch(error => cleanupErrors.push(String(error))); await stopPreview(browser).catch(error => cleanupErrors.push(String(error))); }
  if (server) await stopPreview(server);
  if (profile) await cleanup(profile, 'mawall-s1-probe-browser-').catch(error => cleanupErrors.push(String(error)));
  if (copied) await cleanup(copied, 'mawall-s1-probe-dist-').catch(error => cleanupErrors.push(String(error)));
}
await writeFile(new URL('./wave5-promo-banner-source.json', import.meta.url), JSON.stringify({ artifactKind, sourceHashBefore, sourceHashAfter: artifactKind === 'source-dev' ? await sourceFingerprint() : null, htmlSha256, receipt, browserVersion, fixture: 'declared local v5 + legacy, no production', results, cleanupErrors }, null, 2));
console.log(JSON.stringify(results.map(({ id, status, error, shifts }) => ({ id, status, error, shifts })), null, 2));
if (results.some((result) => result.status !== 'passed')) process.exitCode = 1;

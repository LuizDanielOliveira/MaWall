/** Declared local fixtures, trusted pointer/keyboard events; no production or payment submission. */
/*
 * GALERIA FINAL (03/10/2026): copia de `ondas/wave2-S2-probe.mjs`. So os quatro
 * cenarios que fotografam telas da galeria (1f, 1g, 1h, 1i); os outros cinco sao
 * prova funcional que nao gera foto. Fotos em `./fotos/`, falhas em `./falhas/`.
 */
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createSpaServer } from '../../../restaurant-os/apps/menu/serve.mjs';
import { availablePort, captureOutput, CdpClient, requestJson, stopPreview, waitForBrowserJson } from '../../../restaurant-os/scripts/check-web-browser-quality.mjs';
import { CLOCK_EPOCH, MENU_FIXTURE, PUBLIC_LINK_COUPON, QUOTE_FIXTURE, STORE_FIXTURE, createSession, deterministicEnvironmentSource, evaluate, installProviderDouble, surfaceProbe, waitForCondition } from '../../../restaurant-os/scripts/check-menu-browser-quality.mjs';
import { sourcePreviewOrigin, sourceFingerprint, launchProbeBrowser, closeProbeBrowser, reloadProbePage, captureProbeVariants, probeDistribution, probeReceipt } from './probe-source-artifact.mjs';
const slug = STORE_FIXTURE.slug;
const product = MENU_FIXTURE.categories[0].items.find((item) => item.modifierGroups.length);
const builder = { id: 'BuilderCase', name: 'Travessa de peixe', description: 'Escolha suas metades.', priceCents: 6990, imageUrl: null, available: true, builderKind: 'HALF_AND_HALF', modifierGroups: [
  { id: 'sizes', name: 'Tamanho', description: null, required: true, minSelected: 1, maxSelected: 1, rule: 'Escolha 1', options: [{ id: 'small', name: 'Pequena', priceCents: 0, available: true }, { id: 'large', name: 'Grande', priceCents: 5000, available: true }] },
  { id: 'halves', name: 'Escolha as metades', description: null, required: true, minSelected: 1, maxSelected: 2, pricingMode: 'MAX_OF_SELECTED', rule: 'Escolha de 1 a 2', options: [{ id: 'tilapia', name: 'Tilápia', priceCents: 0, available: true }, { id: 'salmon', name: 'Salmão', priceCents: 1800, available: true }, { id: 'fish', name: 'Pescada', priceCents: 600, available: true }, { id: 'off-fish', name: 'Peixe indisponível', priceCents: 3000, available: false }] },
  { id: 'sides', name: 'Acompanhamento', description: null, required: false, minSelected: 0, maxSelected: 1, rule: 'Escolha até 1', options: [{ id: 'rice', name: 'Arroz da casa', priceCents: 600, available: true }] },
] };
const results = [];
let copied, profile, server, browser, htmlSha256, browserVersion, receipt;
let debuggingPort;
const cleanupErrors = [];
let previewUrl = sourcePreviewOrigin();
const artifactKind = previewUrl ? 'source-dev' : 'built-dist';
const sourceHashBefore = previewUrl ? await sourceFingerprint() : null;
const assert = (condition, message) => { if (!condition) throw Error(message); };
const deleteOwnTemp = async (folder, prefix) => {
  const target=resolve(folder), child=relative(resolve(tmpdir()),target);
  if(!child||child.startsWith('..')||isAbsolute(child)||!child.startsWith(prefix)||/[\\/]/.test(child))throw Error('Refusing cleanup outside the exact temporary probe folder');
  await rm(target,{recursive:true,force:true,maxRetries:6,retryDelay:250});
};
const scenarios = [
  { id: 'product-page', width: 390, variant: 'PAGE', product: true },
  { id: 'product-page-text200', width: 390, variant: 'PAGE', product: true, textScale: 2 },
  { id: 'product-sheet', width: 390, variant: 'SHEET', product: true },
  { id: 'product-desktop-sheet', width: 1280, variant: 'PAGE', product: true, desktop: true },
  { id: 'builder-one-or-two', width: 390, variant: 'PAGE', builder: true },
  { id: 'builder-with-product-sheet', width: 390, variant: 'SHEET', builder: true },
  { id: 'builder-min-two-text200', width: 390, variant: 'PAGE', builder: true, minTwo: true, textScale: 2 },
  { id: 'cart-undo-coupon-address', width: 390, variant: 'PAGE', cart: true },
  { id: 'account-address-focus-local-profile', width: 390, variant: 'PAGE', account: true },
].filter((scenario) => ['product-page', 'product-sheet', 'builder-one-or-two', 'cart-undo-coupon-address'].includes(scenario.id))
  .filter((scenario) => !process.env.S2_PROBE_SCENARIO || scenario.id === process.env.S2_PROBE_SCENARIO);
try {
  if (!previewUrl) {
    copied = await mkdtemp(join(tmpdir(), 'mawall-s2-probe-dist-'));
    await cp(probeDistribution(), copied, { recursive: true });
    htmlSha256 = createHash('sha256').update(await readFile(join(copied, 'index.html'))).digest('hex');
    receipt = await probeReceipt();
    const port = await availablePort(); server = createSpaServer(copied); await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));
    previewUrl = `http://127.0.0.1:${port}`;
  }
  const debug = debuggingPort = await availablePort(); profile = await mkdtemp(join(tmpdir(), 'mawall-s2-probe-browser-'));
  browser = launchProbeBrowser({ debuggingPort: debug, userDataDirectory: profile });
  await waitForBrowserJson({ url: `http://127.0.0.1:${debug}/json/version`, timeoutMs: 60000, code: 'S2_BROWSER_NOT_READY', browser, browserOutput: captureOutput(browser) });
  for (const scenario of scenarios) {
    const target = await requestJson(`http://127.0.0.1:${debug}/json/new?about:blank`, { method: 'PUT' });
    const cdp = await CdpClient.connect(target.webSocketDebuggerUrl);
    const record = { id: scenario.id, status: 'running', checks: [], surfaces: [] };
    const check = (condition, message) => { assert(condition, message); record.checks.push(message); };
    try {
      await Promise.all([cdp.send('Page.enable'), cdp.send('Runtime.enable'), cdp.send('Network.enable')]);
      browserVersion ??= await cdp.send('Browser.getVersion');
      await installProviderDouble(cdp, { fullDevice: false, onlyDeviceProfile: true });
      await cdp.send('Network.setBlockedURLs', { urls: ['*kaspersky-labs.com*', '*kis.v2.scr*'] });
      await cdp.send('Emulation.setDeviceMetricsOverride', { width: scenario.width, height: 844, deviceScaleFactor: 1, mobile: false });
      await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }, { name: 'prefers-color-scheme', value: 'light' }] });
      const configuredBuilder = structuredClone(builder); if (scenario.minTwo) { configuredBuilder.modifierGroups[1].minSelected = 2; configuredBuilder.modifierGroups[1].rule = 'Escolha 2'; }
      const menu = { categories: [...MENU_FIXTURE.categories, { id: 'cat-builder', name: 'Travessas', items: [configuredBuilder] }] };
      const store = { ...STORE_FIXTURE, theme: 'auto', branchLabel: 'Matriz', variants: { home: 'CAPA', product: scenario.variant }, maxOrderCents: 50000, maxItems: 20, fulfillment: { pickup: true, delivery: true }, capabilities: { coupon: true, addressMap: false, couponsList: false, loyalty: false }, delivery: { extraMinutes: 15, freeAboveCents: 8000 }, upsellProductIds: ['prod-refri'] };
      await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: deterministicEnvironmentSource({ epoch: CLOCK_EPOCH, slug, store, menu, quote: QUOTE_FIXTURE, textScale: scenario.textScale ?? 1, preserveStorage: true, publicLink: Boolean(scenario.cart) }) });
      await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: `(${function () {
        if(!sessionStorage.getItem('s2-started')) { localStorage.clear(); sessionStorage.setItem('s2-started','true'); }
        globalThis.__s2Shell = () => { const host=document.querySelector('.shop'); const key=host&&Object.keys(host).find(k=>k.startsWith('__reactFiber'));let f=host?.[key];while(f?.return)f=f.return;const stack=[f?.stateNode?.current];while(stack.length){const node=stack.pop();if(!node)continue;const value=node.memoizedProps?.value;if(value?.goTo&&value?.addConfigured)return value;stack.push(node.child,node.sibling);}return null; };
        globalThis.__s2Inputs = []; document.addEventListener('click', event => { globalThis.__s2Inputs.push({ trusted:event.isTrusted, text:event.target?.textContent?.slice(0,80) }); if(event.isTrusted)sessionStorage.setItem('s2-trusted','true'); },true);
      }.toString()})();` });
      const route = scenario.builder ? `/montar/${builder.id}` : scenario.cart ? '/sacola' : scenario.account ? '/conta' : '';
      if (scenario.cart) await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: `if(!sessionStorage.getItem('s2-seeded')){localStorage.setItem('shop:cart:v1:${slug}',JSON.stringify([{productId:'${MENU_FIXTURE.categories[0].items[0].id}',name:'${MENU_FIXTURE.categories[0].items[0].name}',priceCents:${MENU_FIXTURE.categories[0].items[0].priceCents},quantity:1,note:null}]));sessionStorage.setItem('s2-seeded','true');}` });
      await cdp.send('Page.navigate', { url: `${previewUrl}/pedir/${slug}${route}` });
      const session = createSession({ cdp, viewport: { width: scenario.width, height: 844, name: scenario.id }, journey: { id: scenario.id } });
      const snapshot = async (label) => { record.surfaces.push(await evaluate(cdp, surfaceProbe, { surface: label, destructiveTargetPx: 44 })); };
      const capture = async (filename) => { record.photographs = [...(record.photographs ?? []), ...await captureProbeVariants(cdp, { name: filename, desktop: scenario.id === 'product-page', width: scenario.width, height: 844 })]; record.screenshot=`fotos/${filename}`; };
      if (scenario.product) {
        await session.waitFor('.shop-card'); await session.tapByText('.shop-card__hit', product.name); await session.waitFor('.shop-conf__cta');
        const asSheet = Boolean(scenario.variant === 'SHEET' || scenario.desktop);
        check(await evaluate(cdp,(sheet)=>Boolean(document.querySelector('.shop-product--sheet'))===sheet,asSheet),'page/sheet variant respects mobile + desktop');
        if (asSheet) {
          await cdp.send('Input.dispatchKeyEvent', {type:'keyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
          await cdp.send('Input.dispatchKeyEvent', {type:'keyUp',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
          await waitForCondition(cdp,()=>!document.querySelector('.shop-product--sheet'),null,5000,'Escape closes product sheet');
          record.escapeFocus = await evaluate(cdp,()=>({active:document.activeElement?.outerHTML, opener:document.querySelector('.shop-card__hit')?.outerHTML}));
          check(await evaluate(cdp,(name)=>document.activeElement?.matches('.shop-card__hit')&&document.activeElement.textContent.includes(name),product.name),'Escape restores the equivalent product card control');
          await session.tap(`[data-product-id="${product.id}"] .shop-card__add`); await session.waitFor('.shop-conf__cta');
          await cdp.send('Input.dispatchKeyEvent', {type:'keyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
          await cdp.send('Input.dispatchKeyEvent', {type:'keyUp',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
          await waitForCondition(cdp,()=>!document.querySelector('.shop-product--sheet'),null,5000,'Escape closes plus configuration');
          check(await evaluate(cdp,(id)=>document.activeElement?.matches('.shop-card__add')&&document.activeElement.closest('[data-product-id]')?.dataset.productId===id,product.id),'Escape restores the configurable plus of the same product');
          await session.tapByText('.shop-card__hit', product.name); await session.waitFor('.shop-conf__cta');
        }
        if (scenario.textScale) check(await evaluate(cdp,()=>document.querySelector('.shop-product--page')?.dataset.footerFlow==='true'&&getComputedStyle(document.querySelector('.shop-product__pagefooter')).position==='static'),'200% product footer stays in flow with all controls');
        check(await evaluate(cdp,()=>document.querySelector('.shop-conf__cta').disabled),'required group blocks CTA');
        await session.tap('.shop-product .shop-mod:first-of-type .shop-mod__option:first-of-type');
        if (scenario.textScale) {
          await cdp.send('Input.dispatchKeyEvent',{type:'keyDown',key:'ArrowDown',code:'ArrowDown',windowsVirtualKeyCode:40});await cdp.send('Input.dispatchKeyEvent',{type:'keyUp',key:'ArrowDown',code:'ArrowDown',windowsVirtualKeyCode:40});
          check(await evaluate(cdp,()=>document.activeElement?.matches('.shop-product input[type=radio]')&&document.activeElement.checked),'200% native radio keyboard choice remains operable');
        }
        check(await evaluate(cdp,()=>!document.querySelector('.shop-conf__cta').disabled),'required native choice enables CTA');
        if (scenario.id==='product-page'||scenario.id==='product-sheet') await capture(`S2-${scenario.id}-clean-390.png`);
        await session.fill('.shop-product__note textarea','x'.repeat(281));
        check(await evaluate(cdp,()=>document.querySelector('.shop-product__note textarea').value.length===280),'note max280 enforced');
        await session.tap('.shop-product__footer .shop-stepper button:last-child');
        await snapshot('product configured');
        if (scenario.id==='product-page'||scenario.id==='product-sheet') {await evaluate(cdp,()=>window.scrollTo({top:0,behavior:'instant'}));await capture(`S2-${scenario.id}-390.png`);}
        await session.tap('.shop-conf__cta');await waitForCondition(cdp,()=>globalThis.__s2Shell()?.cart.count===2,null,5000,'configured cartcount2');
        check(await evaluate(cdp,()=>globalThis.__s2Shell().cart.lines[0].note.length===280),'canonical line preserves note');
        if (!scenario.desktop) { await session.tap('.shop-orderbar__btn');await session.waitFor('.shop-cart__edit');await session.tap('.shop-cart__edit');await session.waitFor('.shop-conf__cta');check(await evaluate(cdp,()=>document.querySelector('.shop-product__note textarea').value.length===280&&document.querySelector('.shop-product__footer .shop-stepper b').textContent==='2'),'edit preserves draft quantity/note'); }
        else { await cdp.send('Page.navigate',{url:`${previewUrl}/pedir/${slug}/produto/${product.id}`});await session.waitFor('.shop-conf__cta'); }
        await reloadProbePage(cdp,session,'.shop-conf__cta');
        check(await evaluate(cdp,()=>document.querySelector('.shop-product__name')?.textContent===globalThis.__s2Shell().categories.flatMap(c=>c.items).find(i=>i.id===globalThis.__s2Shell().route.param)?.name),'F5 product route resolves opaque catalog id');
      } else if (scenario.builder) {
        await session.waitFor('.shop-builder__grid button');check(await evaluate(cdp,()=>document.querySelector('.shop-conf__cta').disabled),'empty builder blocks CTA');
        if (scenario.textScale) check(await evaluate(cdp,()=>document.querySelector('.shop-builder').dataset.footerFlow==='true'&&getComputedStyle(document.querySelector('.shop-builder__footer')).position==='static'),'200% builder footer stays in document flow while required choices pending');
        check(await evaluate(cdp,()=>document.querySelectorAll('#conteudo-principal').length===1&&!document.querySelector('.shop-card')),'builder page does not leave Home in front for product Sheet variant');
        await session.tapByText('.shop-builder__sizes .shop-mod__option','Grande');await session.tapByText('.shop-builder__grid button','Tilápia');
        check(await evaluate(cdp,(minTwo)=>document.querySelector('.shop-conf__cta').disabled===minTwo,Boolean(scenario.minTwo)),'published minimum governs one-half CTA');
        await session.tapByText('.shop-builder__grid button','Salmão');await session.tapByText('.shop-builder__grid button','Pescada');
        check(await evaluate(cdp,()=>[...document.querySelectorAll('.shop-builder__grid button[aria-pressed=true]')].map(n=>n.textContent).join('|').includes('Tilápia')&&!document.querySelector('.shop-builder__grid button[aria-pressed=true]')?.textContent.includes('Salmão')),'third half replaces second and preserves first');
        await session.tapByText('.shop-builder .shop-mod__options .shop-mod__option','Arroz da casa');
        check(await evaluate(cdp,()=>document.querySelector('.shop-conf__cta').textContent.includes('131,90')),'MAX price + size + side equals R$131.90');
        check(await evaluate(cdp,()=>[...document.querySelectorAll('.shop-builder__grid button')].find(n=>n.textContent.includes('Peixe indisponível'))?.disabled),'unavailable half stays visible disabled');
        await snapshot('builder two halves');if(!scenario.textScale){await evaluate(cdp,()=>window.scrollTo({top:0,behavior:'instant'}));await capture('S2-builder-390.png');}
        await session.tap('.shop-conf__cta');await waitForCondition(cdp,()=>globalThis.__s2Shell()?.cart.count===1,null,5000,'builder added');
        check(await evaluate(cdp,()=>globalThis.__s2Shell().cart.lines[0].priceCents===13190),'canonical builder unit price correct');
        await session.tap('.shop-orderbar__btn');await session.waitFor('.shop-cart');check(await evaluate(cdp,()=>document.querySelector('.shop-cart__linebody').textContent.includes('meio a meio')),'cart builder name true');
      } else if (scenario.cart) {
        // GALERIA: o "desfazer" da sacola saiu no #408 (93a5a9d9, 01/10, decisao S31 do dono); a remocao so e anunciada. O passo de remover/desfazer da sonda original nao existe mais.
        await session.waitFor('.shop-cart__line');
        check(await evaluate(cdp,()=>globalThis.__s2Shell().cart.count===1),'seeded cart line present');
        await session.tap('.shop-co__couponopen');await session.fill('.shop-catalog-coupon__form input',PUBLIC_LINK_COUPON.code);await session.tap('.shop-catalog-coupon__form button[type=submit]');await waitForCondition(cdp,()=>document.querySelector('.shop-coupon-chip')?.textContent.includes('aplicado'),null,5000,'real fixture quote coupon');
        check(await evaluate(cdp,()=>globalThis.__s2Shell().quote.coupon.applied),'coupon chip requires quote applied');await capture('S2-cart-coupon-390.png');await session.tap('.shop-coupon-chip button');await waitForCondition(cdp,()=>!globalThis.__s2Shell().couponCode,null,5000,'coupon removal freshquote');
        await snapshot('cart configured');await evaluate(cdp,()=>window.scrollTo({top:0,behavior:'instant'}));await capture('S2-cart-390.png');
        await evaluate(cdp,()=>{const shell=globalThis.__s2Shell();shell.updateDeviceProfile({addresses:[{id:'probe-address',label:'Casa',postalCode:'01001000',number:'12',complement:'',reference:''}],remembered:true});shell.changeFulfillment('DELIVERY');});await session.waitFor('.shop-address');
        await evaluate(cdp,()=>globalThis.__s2Shell().goTo({step:'cart'}));await session.waitFor('.shop-cart__address button');await session.tap('.shop-cart__address button');await session.waitFor('.shop-cart__addresses button');await session.tap('.shop-cart__addresses button');await session.waitFor('.shop-address');
        check(await evaluate(cdp,()=>document.querySelector('input[autocomplete=postal-code]')?.value.replace(/\D/g,'')==='01001000'),'saved address prefilled for fresh confirmation');
        await evaluate(cdp,()=>globalThis.__s2Shell().goTo({step:'cart'}));await reloadProbePage(cdp,session,'.shop-cart__line');check(await evaluate(cdp,()=>globalThis.__s2Shell().cart.count===1),'F5 cart restores persisted canonical line');
      } else if (scenario.account) {
        await session.waitFor('.shop-account');
        await evaluate(cdp,()=>globalThis.__s2Shell().updateDeviceProfile({name:'Cliente do aparelho',phone:'11987654321',remembered:true,addresses:[{id:'focus-address',label:'Casa',postalCode:'01001000',number:'12',complement:'',reference:''}]}));
        await session.tapByText('.shop-account__row','Meus endereços');await session.waitFor('.shop-account__address');await session.tap('.shop-account__address button[aria-label^="Editar"]');await session.waitFor('.shop-account__form');
        check(await evaluate(cdp,()=>Boolean(document.activeElement?.closest('.shop-account__form'))),'address editor retains focus inside new form');
        await session.tapByText('.shop-account__form-actions button','Cancelar');await session.waitFor('.shop-account__address');
        check(await evaluate(cdp,()=>Boolean(document.activeElement?.closest('.shop-sheet'))),'address cancel retains focus inside dialog');
        await session.tap('.shop-sheet__close');await waitForCondition(cdp,()=>!document.querySelector('.shop-sheet'),null,5000,'address sheet close');
        await session.tap('.shop-account__erase');await session.waitFor('.shop-sheet');await session.tapByText('.shop-sheet .shop-action','Apagar dados');await waitForCondition(cdp,()=>!globalThis.__s2Shell().customer.phone,null,5000,'forget local profile');
        check(await evaluate(cdp,()=>globalThis.__s2Shell().customer.addresses.length===0&&!localStorage.getItem('shop:customer:v3')),'forget profile clears local phone and addresses');
        await session.tap('.shop-account__entry .shop-action');await session.waitFor('.shop-entry__phone input');await session.fill('.shop-entry__phone input','11999999999');await session.tap('.shop-entry__submit');await session.waitFor('.shop-account');
        check(await evaluate(cdp,()=>globalThis.__s2Shell().customer.phone==='11999999999'&&globalThis.__s2Shell().account===null),'phone-only entry remains local and creates no private credential');
      }
      check(await evaluate(cdp,()=>sessionStorage.getItem('s2-trusted')==='true'),'real trusted browser controls used');
      record.status='passed';
    } catch(error) {
      record.status='failed';record.error=String(error);
      record.failureState=await evaluate(cdp,()=>({path:location.pathname,width:innerWidth,height:innerHeight,visualHeight:visualViewport?.height,rootFont:getComputedStyle(document.documentElement).fontSize,variants:__s2Shell()?.store?.variants,wide:__s2Shell()?.wideViewport,productClass:document.querySelector('.shop-product')?.className,footer:[...document.querySelectorAll('.shop-builder__footer,.shop-product__pagefooter')].map(node=>({rect:node.getBoundingClientRect().toJSON(),flow:node.parentElement.dataset.footerFlow,position:getComputedStyle(node).position,text:node.textContent})),calls:__menuGate.calls,quotes:__menuGate.publicLinkQuotes})).catch(()=>null);
      const shot=await cdp.send('Page.captureScreenshot',{format:'png',captureBeyondViewport:false}).catch(()=>null);if(shot){const folder=new URL('./falhas/',import.meta.url);await mkdir(folder,{recursive:true});const name=`S2-failure-${scenario.id}.png`;await writeFile(new URL(name,folder),Buffer.from(shot.data,'base64'));record.failureScreenshot='falhas/'+name;}
    }
    finally { results.push(record);cdp.close();await requestJson(`http://127.0.0.1:${debug}/json/close/${target.id}`).catch(()=>{}); }
  }
} finally {
  if(browser){await closeProbeBrowser(debuggingPort).catch(()=>{});await stopPreview(browser).catch(()=>{});}
  if(server)await new Promise(resolve=>server.close(resolve));
  if(profile)await deleteOwnTemp(profile,'mawall-s2-probe-browser-').catch(error=>cleanupErrors.push(String(error)));
  if(copied)await deleteOwnTemp(copied,'mawall-s2-probe-dist-').catch(error=>cleanupErrors.push(String(error)));
}
const sourceHashAfter = sourceHashBefore ? await sourceFingerprint() : null;
await writeFile(new URL(artifactKind==='source-dev'?'./galeria-S2-source.json':'./galeria-S2.json',import.meta.url),JSON.stringify({fixture:'Declared v5 test fixtures, not production; no payment submission',artifactKind,sourceHashBefore,sourceHashAfter,htmlSha256,receipt,browserVersion,cleanupErrors,results},null,2));
console.log(JSON.stringify(results.map(({id,status,error,checks})=>({id,status,error,checks:checks.length})),null,2));
if(results.some(result=>result.status!=='passed') || sourceHashBefore!==sourceHashAfter)process.exitCode=1;

/** Real built App navigation; isolated browser and declared PSP/network fixtures. No real provider writes. */
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createSpaServer } from '../../../restaurant-os/apps/menu/serve.mjs';
import { availablePort, captureOutput, CdpClient, requestJson, stopPreview, waitForBrowserJson } from '../../../restaurant-os/scripts/check-web-browser-quality.mjs';
import { CLOCK_EPOCH, JOURNEYS, MENU_FIXTURE, QUOTE_FIXTURE, createSession, deterministicEnvironmentSource, evaluate, installProviderDouble, storeFixtureForJourney, surfaceProbe, waitForCondition } from '../../../restaurant-os/scripts/check-menu-browser-quality.mjs';
import { sourcePreviewOrigin, sourceFingerprint, launchProbeBrowser, closeProbeBrowser, reloadProbePage, captureProbeVariants, probeDistribution, probeReceipt } from './probe-source-artifact.mjs';

const journey = JOURNEYS.find(candidate => candidate.id === 'card-online');
const baseStore = storeFixtureForJourney(journey);
const slug = baseStore.slug;
const results = [];
const standardScenarios = [
  { id: 'checkout-single-mobile', width: 390, variant: 'SINGLE' },
  { id: 'checkout-steps-mobile', width: 390, variant: 'STEPS' },
  { id: 'checkout-steps-dark', width: 390, variant: 'STEPS', dark: true },
  { id: 'checkout-steps-text200', width: 390, variant: 'STEPS', textScale: 2 },
  { id: 'checkout-steps-desktop', width: 1280, variant: 'STEPS' },
];
const scenarios = (process.env.S3A_BUTTON_PRESENTATION === '1' ? [{id:'checkout-buttons-directed',width:390,variant:'STEPS',buttonPresentation:true}] : process.env.S3A_CHECKOUT_REFLOW_MATRIX === '1' ? [390,320].flatMap(width => [844,650].flatMap(height => ['SINGLE','STEPS'].map(variant=>({id:`checkout-${variant.toLowerCase()}-${width}x${height}-text200`,width,height,variant,textScale:2,checkoutLayout:true})))) : process.env.S3A_REFLOW_MATRIX === '1' ? [390,320].flatMap(width => [1,2].flatMap(scale => ['normal','reduce'].map(motion => ({id:`card-reflow-${width}-text${scale*100}-${motion}`,width,variant:'STEPS',textScale:scale===2?2:undefined,motion,reflow:true})))) : standardScenarios).filter(scenario => !process.env.S3A_PROBE_SCENARIO || scenario.id === process.env.S3A_PROBE_SCENARIO);
let copied, profile, server, browser, htmlSha256, browserVersion, receipt;
let debuggingPort;
const cleanupErrors = [];
let previewUrl = sourcePreviewOrigin();
const artifactKind = previewUrl ? 'source-dev' : 'built-dist';
const sourceHashBefore = previewUrl ? await sourceFingerprint() : null;
async function cleanup(folder, prefix) {
  const target = resolve(folder), child = relative(resolve(tmpdir()), target);
  if (!child || child.startsWith('..') || isAbsolute(child) || !child.startsWith(prefix) || /[\\/]/.test(child)) throw Error('Refusing cleanup outside exact temporary probe folder');
  await rm(target, { recursive: true, force: true, maxRetries: 6, retryDelay: 250 });
}
try {
  if (!previewUrl) {
    copied = await mkdtemp(join(tmpdir(), 'mawall-s3a-probe-dist-'));
    await cp(probeDistribution(), copied, { recursive: true });
    htmlSha256 = createHash('sha256').update(await readFile(join(copied, 'index.html'))).digest('hex');
    receipt = await probeReceipt();
    const port = await availablePort(); server = createSpaServer(copied); await new Promise(resolve => server.listen(port, '127.0.0.1', resolve));
    previewUrl = `http://127.0.0.1:${port}`;
  }
  const debug = debuggingPort = await availablePort(); profile = await mkdtemp(join(tmpdir(), 'mawall-s3a-probe-browser-'));
  browser = launchProbeBrowser({ debuggingPort: debug, userDataDirectory: profile });
  await waitForBrowserJson({ url: `http://127.0.0.1:${debug}/json/version`, timeoutMs: 60000, code: 'S3A_BROWSER_NOT_READY', browser, browserOutput: captureOutput(browser) });
  for (const scenario of scenarios) {
    const target = await requestJson(`http://127.0.0.1:${debug}/json/new?about:blank`, { method: 'PUT' });
    const cdp = await CdpClient.connect(target.webSocketDebuggerUrl);
    const record = { id: scenario.id, status: 'running', checks: [], surfaces: [], screenshots: [] };
    const check = (condition, message) => { if (!condition) throw Error(message); record.checks.push(message); };
    try {
      await Promise.all([cdp.send('Page.enable'), cdp.send('Runtime.enable'), cdp.send('Network.enable')]);
      browserVersion ??= await cdp.send('Browser.getVersion');
      await cdp.send('Network.setBypassServiceWorker', { bypass: true });
      await cdp.send('Network.setBlockedURLs', { urls: ['*kaspersky-labs.com*', '*kis.v2.scr*'] });
      await cdp.send('Emulation.setDeviceMetricsOverride', { width: scenario.width, height: scenario.height??844, deviceScaleFactor: 1, mobile: false });
      await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: (scenario.motion??process.env.S3A_PROBE_MOTION) === 'normal' ? 'no-preference' : 'reduce' }, { name: 'prefers-color-scheme', value: scenario.dark ? 'dark' : 'light' }] });
      const store = { ...baseStore, theme: 'auto', name: 'Filial de prova', branchLabel: 'Centro', addressLabel: 'Rua da Loja, 12',
        variants: { home: 'CAPA', product: 'PAGE', checkout: scenario.variant }, schedule: { enabled: false, minLeadMinutes: 30, maxDays: 7, slotMinutes: 30 } };
      await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: deterministicEnvironmentSource({ epoch: CLOCK_EPOCH, slug, store, menu: MENU_FIXTURE, quote: QUOTE_FIXTURE, tracking: journey.tracking, textScale: scenario.textScale ?? 1, preserveStorage: true }) });
      await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: `(${function (slug) {
        if (!sessionStorage.getItem('s3a-started')) {
          localStorage.clear(); sessionStorage.setItem('s3a-started', 'true');
          localStorage.setItem('shop:cart:v1:' + slug, JSON.stringify([{ productId: 'prod-simples', name: 'Sanduiche Simples', priceCents: 3200, quantity: 1, note: null }]));
          localStorage.setItem('shop:customer:v3', JSON.stringify({ version: 3, name: 'Cliente de prova', phone: '11987654321', remembered: true, address: null, addresses: [], expiresAt: Date.now() + 86400000 }));
        }
        document.addEventListener('click', event => { if (event.isTrusted) sessionStorage.setItem('s3a-trusted', 'true'); }, true);
      }.toString()})(${JSON.stringify(slug)});` });
      await installProviderDouble(cdp, { fullDevice: true, onlyDeviceProfile: false });
      await cdp.send('Page.navigate', { url: `${previewUrl}/pedir/${slug}/fechar` });
      const session = createSession({ cdp, viewport: { width: scenario.width, height: scenario.height??844, name: scenario.id }, journey });
      const next = scenario.width >= 992 ? '.shop-co__aside .shop-bar button' : '.shop-bar button';
      const snapshot = async label => record.surfaces.push(await evaluate(cdp, surfaceProbe, { surface: label, destructiveTargetPx: 44 }));
      const capture = async state => {
        await cdp.send('Page.bringToFront'); await evaluate(cdp, () => document.fonts.ready);
        await evaluate(cdp, () => window.getSelection()?.removeAllRanges());
        await evaluate(cdp, () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
        const name = `S3a-${scenario.id}-${state}.png`;
        const photos = await captureProbeVariants(cdp, { name, extras: scenario.id === 'checkout-single-mobile' && state === 'checkout-awaiting-consent', desktop: scenario.id === 'checkout-single-mobile' && state === 'checkout-awaiting-consent', width: scenario.width, height: scenario.height??844, targetSelector:state==='review-awaiting-consent'?'.shop-checkout-review':state==='consent-selected'?'.shop-co__consent':null });
        record.photographs ??= []; record.photographs.push(...photos); record.screenshots.push(...photos.map(photo => photo.screenshot));
      };
      const captureCard = async state => {
        await waitForCondition(cdp,()=>{const card=document.querySelector('.shop-cardpay__preview-card');return card&&card.getBoundingClientRect().width>=card.offsetWidth*.99;},null,1000,'decorative card projected face has settled before photograph');
        await evaluate(cdp,()=>document.fonts.ready);await evaluate(cdp,()=>{window.getSelection()?.removeAllRanges();document.querySelector('.shop-cardpay__preview-card')?.scrollIntoView({block:'start',behavior:'instant'});});await evaluate(cdp,()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));
        const box=await evaluate(cdp,()=>{const rect=document.querySelector('.shop-cardpay__preview-card')?.getBoundingClientRect();return rect?{x:rect.x+scrollX,y:rect.y+scrollY,width:rect.width,height:rect.height,scale:1}:null;});
        if(!box||box.width<=0||box.height<=0)throw Error('Decorative card capture has no area');
        const photo=await cdp.send('Page.captureScreenshot',{format:'png',clip:box,captureBeyondViewport:true});
        const path=`evidence/S3a-${scenario.id}-${artifactKind}-${state}.png`;await mkdir(new URL('./evidence/',import.meta.url),{recursive:true});await writeFile(new URL('./'+path,import.meta.url),Buffer.from(photo.data,'base64'));
        (record.reflowPhotographs??=[]).push({screenshot:path,purpose:'Only decorative card own DOM, no PSP credential fields',box});
      };
      const proveButtonPresentation = async (selector, state) => {
        if(!scenario.buttonPresentation)return;
        for(const mode of ['light','dark']){
          await cdp.send('Emulation.setEmulatedMedia',{features:[{name:'prefers-color-scheme',value:mode},{name:'prefers-reduced-motion',value:'reduce'}]});
          await cdp.send('Input.dispatchKeyEvent',{type:'keyDown',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});
          await cdp.send('Input.dispatchKeyEvent',{type:'keyUp',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});
          const measures=await evaluate(cdp,async selector=>{
            await document.fonts.ready;
            const rgba=value=>{const values=value.match(/[\d.]+/g)?.map(Number);return values?.length>=3?{r:values[0],g:values[1],b:values[2],a:values[3]??1}:null;};
            const lum=c=>[c.r,c.g,c.b].map(v=>{v/=255;return v<=.04045?v/12.92:((v+.055)/1.055)**2.4;}).reduce((n,v,i)=>n+v*[.2126,.7152,.0722][i],0);
            const rows=[];
            for(const node of document.querySelectorAll(selector)){
              node.scrollIntoView({block:'center',behavior:'instant'});node.focus({preventScroll:true});
              await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)));
              const style=getComputedStyle(node),rect=node.getBoundingClientRect();let parent=node,bg=null;
              while(parent){const candidate=rgba(getComputedStyle(parent).backgroundColor);if(candidate?.a===1){bg=candidate;break;}parent=parent.parentElement;}
              const color=rgba(style.color),a=color&&lum(color),b=bg&&lum(bg),hit=document.elementFromPoint(rect.x+rect.width/2,rect.y+rect.height/2);
              rows.push({text:node.textContent,rect:rect.toJSON(),background:style.backgroundColor,color:style.color,opaqueBackground:bg,borderWidths:[style.borderTopWidth,style.borderRightWidth,style.borderBottomWidth,style.borderLeftWidth],fontFamily:style.fontFamily,fontReference:getComputedStyle(document.querySelector('.shop-co')).fontFamily,contrast:a!==null&&b!==null?(Math.max(a,b)+.05)/(Math.min(a,b)+.05):null,hit:hit===node||node.contains(hit),focused:document.activeElement===node,focusVisible:node.matches(':focus-visible'),outlineWidth:style.outlineWidth,outlineStyle:style.outlineStyle});
            }
            return rows;
          },selector);
          (record.buttonPresentation??=[]).push({state,mode,measures});
          check(measures.length>0&&measures.every(row=>row.borderWidths.every(width=>parseFloat(width)===0)&&row.background==='rgba(0, 0, 0, 0)'&&row.fontFamily===row.fontReference),`${state} ${mode} uses borderless transparent token-font presentation`);
          check(measures.every(row=>row.rect.width>=44&&row.rect.height>=44&&row.hit&&row.focused&&row.focusVisible&&parseFloat(row.outlineWidth)>0&&row.outlineStyle!=='none'),`${state} ${mode} keeps44px hit targets and visible focus`);
          check(measures.every(row=>row.contrast>=4.5),`${state} ${mode} text contrast is measurable and at least4.5`);
        }
        await cdp.send('Emulation.setEmulatedMedia',{features:[{name:'prefers-color-scheme',value:'light'},{name:'prefers-reduced-motion',value:'reduce'}]});
      };
      await session.waitFor('.shop-co');
      if (scenario.variant === 'STEPS') {
        check(await evaluate(cdp, () => document.querySelector('.shop-co').dataset.checkoutStep === '0'), 'starts receive step');
        check(await evaluate(cdp, () => document.querySelector('button[type=submit]') === null), 'no send action before review');
        await snapshot('receive step');
        if(scenario.reflow){record.stepsGeometry=await evaluate(cdp,()=>({markers:[...document.querySelectorAll('.shop-checkout-steps__bar')].map(node=>node.getBoundingClientRect().toJSON()),words:[...document.querySelectorAll('.shop-checkout-steps button > span:last-child')].map(span=>{const text=span.lastChild,range=document.createRange();range.selectNodeContents(text);return{label:span.textContent,word:text.textContent,fragments:[...range.getClientRects()].map(rect=>rect.toJSON())};})}));check(record.stepsGeometry.markers.length===3&&(scenario.textScale?record.stepsGeometry.words.every(word=>word.fragments.length===1):record.stepsGeometry.markers.every(marker=>Math.abs(marker.top-record.stepsGeometry.markers[0].top)<=1)),'step markers share one row at normal text and preserve whole label words at text200');}
        if (!scenario.textScale) { await evaluate(cdp, () => window.scrollTo({ top: 0, behavior: 'instant' })); await capture('receive'); }
        await session.tap(next); await waitForCondition(cdp, () => document.querySelector('.shop-co').dataset.checkoutStep === '1', null, 5000, 'pay step');
      }
      await session.tapByText('.shop-pay__card', 'Cartão de crédito');
      await session.waitForCardForm();
      await evaluate(cdp, () => {
        globalThis.__s3aFrame = document.querySelector('#card-secure-number iframe');
        globalThis.__s3aHolder = document.querySelector('input[autocomplete="cc-name"]');
      });
      if (!scenario.textScale && !scenario.reflow) {
        await session.tap('.shop-checkout-card-open'); await session.waitFor('[data-screen=card] #card-title');
        await evaluate(cdp, () => window.scrollTo({ top: 0, behavior: 'instant' })); await capture('card-front-clean');
        await session.tap('.shop-cardpay__preview-card');
        await evaluate(cdp, () => window.scrollTo({ top: 0, behavior: 'instant' })); await capture('card-back-clean');
        await session.tap('.shop-cardpay__page-head > button'); await session.waitFor('[data-screen=checkout]');
      }
      if(scenario.reflow){await session.tap('.shop-checkout-card-open');await session.waitFor('[data-screen=card] #card-title');if(await evaluate(cdp,()=>document.querySelector('.shop-cardpay__preview-card').getAttribute('aria-pressed')==='true'))await session.tap('.shop-cardpay__preview-card');await captureCard('initial-clean');await session.tap('.shop-cardpay__page-head > button');await session.waitFor('[data-screen=checkout]');}
      await session.typeIntoSecureField('card-secure-number', '5031433215406351');
      await session.typeIntoSecureField('card-secure-expiry', '1130');
      await session.typeIntoSecureField('card-secure-cvc', '123');
      await session.fill('.shop-cardpay input[autocomplete="cc-name"]', 'CLIENTE TITULAR');
      await session.fill('.shop-cardpay input[inputmode="numeric"]', '11144477735');
      await session.fill('.shop-cardpay input[type=email]', 'cliente@exemplo.com');
      await session.tap('.shop-checkout-card-open'); await session.waitFor('[data-screen=card] #card-title');
      check(await evaluate(cdp, () => location.pathname.endsWith('/cartao')), 'real card opener changes root route');
      check(await evaluate(cdp, () => document.querySelector('#card-secure-number iframe') === globalThis.__s3aFrame), 'root card route retains identical iframe node');
      await evaluate(cdp, () => {
        globalThis.__s3aFocusTrace = [];
        const trace = event => setTimeout(() => globalThis.__s3aFocusTrace.push({ type: event.type, target: event.target?.tagName ?? 'window', active: document.activeElement?.tagName, host: document.activeElement?.closest('.shop-cardpay__secure-field')?.id ?? document.activeElement?.id ?? null }), 0);
        window.addEventListener('focus', trace); window.addEventListener('blur', trace); document.addEventListener('focusin', trace);
      });
      await session.typeIntoSecureField('card-secure-cvc', '124');
      await waitForCondition(cdp, () => document.querySelector('.shop-cardpay__preview-card').getAttribute('aria-pressed') === 'true', null, 5000, 'automatic CVV back');
      check(await evaluate(cdp, () => document.activeElement === document.querySelector('#card-secure-cvc iframe')), 'trusted CVV iframe focus automatically shows decorative back');
      await session.typeIntoSecureField('card-secure-number', '5031433215406351');
      await waitForCondition(cdp, () => document.querySelector('.shop-cardpay__preview-card').getAttribute('aria-pressed') === 'false', null, 5000, 'automatic number front');
      check(await evaluate(cdp, () => document.activeElement === document.querySelector('#card-secure-number iframe')), 'trusted number iframe focus automatically returns decorative front');
      if (process.env.S3A_PROBE_DIRECT_FOCUS === '1') for (let cycle = 0; cycle < 4; cycle += 1) {
        for (const [id, back] of [['card-secure-cvc', true], ['card-secure-number', false]]) {
          const beforeEvents = await evaluate(cdp, () => globalThis.__s3aFocusTrace.length);
          await session.typeIntoSecureField(id, id.endsWith('cvc') ? '123' : '5031433215406351');
          await waitForCondition(cdp, id => document.activeElement === document.querySelector('#' + id + ' iframe'), id, 5000, 'direct secure iframe actually owns focus');
          const fact = await evaluate(cdp, before => ({ activeHost:document.activeElement?.closest('.shop-cardpay__secure-field')?.id, eventDelta:globalThis.__s3aFocusTrace.length-before, cardPressed:document.querySelector('.shop-cardpay__preview-card').getAttribute('aria-pressed') }), beforeEvents);
          (record.directIframeSwitches ??= []).push({cycle,id,...fact});
          await waitForCondition(cdp, back => document.querySelector('.shop-cardpay__preview-card').getAttribute('aria-pressed') === String(back), back, 1000, 'direct iframe transition updates decorative card');
          record.directIframeSwitches.at(-1).updatedPressed = await evaluate(cdp, () => document.querySelector('.shop-cardpay__preview-card').getAttribute('aria-pressed'));
          check(await evaluate(cdp, ({id,back}) => document.activeElement === document.querySelector('#' + id + ' iframe') && document.querySelector('.shop-cardpay__preview-card').getAttribute('aria-pressed') === String(back), {id,back}), `direct cycle ${cycle} ${id} owns focus and projects the correct face`);
          const projection = await evaluate(cdp, () => {
            const frames = [...document.querySelectorAll('.shop-cardpay__preview-frame[data-active="true"]')], frame = frames[0], face = frame?.closest('.shop-cardpay__preview-face');
            return {count:frames.length,face:face?.className,left:parseFloat(frame?.style.left),top:parseFloat(frame?.style.top),width:parseFloat(frame?.style.width),height:parseFloat(frame?.style.height),faceWidth:face?.clientWidth,faceHeight:face?.clientHeight};
          });
          record.directIframeSwitches.at(-1).projection = projection;
          if (process.env.S3A_FRAME_DIAGNOSTIC === '1') {
            const samples = [];
            for (let sample = 0; sample < 3; sample += 1) {
              if (sample > 0) await evaluate(cdp, () => new Promise(done => setTimeout(done, 100)));
              samples.push(await evaluate(cdp, () => {
                const number=document.querySelector('.shop-cardpay__preview-number'),face=number?.closest('.shop-cardpay__preview-face'),bottom=document.querySelector('.shop-cardpay__preview-bottom');
                return{elapsed:performance.now(),activeFrames:document.querySelectorAll('.shop-cardpay__preview-frame[data-active="true"]').length,numberWidth:number?.offsetWidth,numberHeight:number?.offsetHeight,numberOffsetParent:number?.offsetParent?.className,faceHeight:face?.clientHeight,bottomHeight:bottom?.offsetHeight,numberStyle:number?{display:getComputedStyle(number).display,flex:getComputedStyle(number).flex,fontSize:getComputedStyle(number).fontSize}:null};
              }));
            }
            record.directIframeSwitches.at(-1).layoutDiagnostic=samples;
          }
          check(projection.count === 1 && projection.face.includes(back ? 'preview-back' : 'preview-front') && projection.width > 0 && projection.height > 0 && projection.left >= 0 && projection.top >= 0 && projection.left + projection.width <= projection.faceWidth && projection.top + projection.height <= projection.faceHeight, `direct cycle ${cycle} ${id} highlights only its decorative span within the correct face`);
        }
      }
      if (process.env.S3A_PROBE_DIRECT_FOCUS === '1') {
        record.motionProjection = await evaluate(cdp, () => ({ reduced:matchMedia('(prefers-reduced-motion:reduce)').matches,glare:getComputedStyle(document.querySelector('.shop-cardpay__preview-glare')).animationName,frameTransition:getComputedStyle(document.querySelector('.shop-cardpay__preview-frame')).transitionDuration }));
        check(record.motionProjection.reduced ? record.motionProjection.glare === 'none' && record.motionProjection.frameTransition.split(',').every(duration => parseFloat(duration) <= 0.00001) : record.motionProjection.glare === 'shop-cardpay-glare', 'decorative glare/frame respects the actual reduced-motion preference');
      }
      if(scenario.reflow){await waitForCondition(cdp,()=>{const card=document.querySelector('.shop-cardpay__preview-card');return card&&card.getBoundingClientRect().width>=card.offsetWidth*.99;},null,1000,'decorative flip has settled before measuring interaction targets');record.reflowGeometry=await evaluate(cdp,()=>{const card=document.querySelector('.shop-cardpay__preview-card'),number=document.querySelector('.shop-cardpay__preview-number'),box=card.getBoundingClientRect();return{card:box.toJSON(),numberWidth:number.offsetWidth,numberHeight:number.offsetHeight,numberFont:getComputedStyle(number).fontSize,clientWidth:document.documentElement.clientWidth,scrollWidth:document.documentElement.scrollWidth,targets:[...document.querySelectorAll('.shop-cardpay__page-head > button,.shop-cardpay__preview-card,.shop-cardpay__confirm')].map(node=>({class:node.className,rect:node.getBoundingClientRect().toJSON()}))};});check(record.reflowGeometry.numberHeight>0&&record.reflowGeometry.numberWidth>0&&record.reflowGeometry.scrollWidth<=record.reflowGeometry.clientWidth&&record.reflowGeometry.targets.every(target=>target.rect.width>=44&&target.rect.height>=44),'decorative number stays visible, page has no horizontal overflow and card actions retain 44px targets');await captureCard('filled-front');}
      if (!scenario.textScale) { await evaluate(cdp, () => window.scrollTo({ top: 0, behavior: 'instant' })); await capture('card-front'); }
      await session.tap('.shop-cardpay__preview-card');
      check(await evaluate(cdp, () => document.querySelector('.shop-cardpay__preview-card').getAttribute('aria-pressed') === 'true'), 'decorative card flip is real operable button');
      if (!scenario.textScale) { await evaluate(cdp, () => window.scrollTo({ top: 0, behavior: 'instant' })); await capture('card-back'); }
      await session.tap('.shop-cardpay__confirm'); await session.waitFor('[data-screen=checkout]');
      check(await evaluate(cdp, () => document.querySelector('#card-secure-number iframe') === globalThis.__s3aFrame && document.querySelector('input[autocomplete="cc-name"]') === globalThis.__s3aHolder), 'visual confirmation retains iframe and holder across real root navigation');
      check(await evaluate(cdp, () => globalThis.__menuGate.provider.tokenRequests === 0 && !globalThis.__menuGate.calls.orders), 'visual confirmation does not tokenize or submit');
      await proveButtonPresentation('.shop-cardpay__confirmed > button','confirmed');
      if(scenario.buttonPresentation){await session.tap('.shop-cardpay__confirmed > button');await session.waitFor('[data-screen=card]');check(await evaluate(cdp,()=>document.querySelector('#card-secure-number iframe')===globalThis.__s3aFrame),'Alterar dados opens the real card route without remounting secure fields');await session.tap('.shop-cardpay__confirm');await session.waitFor('[data-screen=checkout]');}
      if (scenario.variant === 'STEPS' && !scenario.textScale) { await evaluate(cdp, () => window.scrollTo({ top: 0, behavior: 'instant' })); await capture('payment-confirmed'); }
      await session.typeIntoSecureField('card-secure-cvc', '125');
      if (scenario.variant === 'STEPS') {
        await session.tap(next); await waitForCondition(cdp, () => document.querySelector('.shop-co').dataset.checkoutStep === '2', null, 5000, 'review step');
        check(await evaluate(cdp, () => document.querySelector('#card-secure-number iframe') === globalThis.__s3aFrame), 'review step retains same secure frame');
        await proveButtonPresentation('.shop-checkout-review__row > button','review');
        if(scenario.buttonPresentation){for(const index of [0,1]){await session.tap(`.shop-checkout-review__row:nth-child(${index+1}) > button`);await waitForCondition(cdp,()=>document.querySelector('.shop-co').dataset.checkoutStep==='0',null,5000,'alter receiving');await session.tap(next);await waitForCondition(cdp,()=>document.querySelector('.shop-co').dataset.checkoutStep==='1',null,5000,'pay after receiving');await session.tap(next);await waitForCondition(cdp,()=>document.querySelector('.shop-co').dataset.checkoutStep==='2',null,5000,'review after receiving');check(await evaluate(cdp,()=>document.querySelector('#card-secure-number iframe')===globalThis.__s3aFrame),`review Alterar row${index+1} keeps the same secure field instance`);}}
        await session.tap('.shop-checkout-review__row:last-child button');
        await waitForCondition(cdp, () => document.querySelector('.shop-co').dataset.checkoutStep === '1', null, 5000, 'alter payment');
        check(await evaluate(cdp, () => document.querySelector('input[autocomplete="cc-name"]').value === 'CLIENTE TITULAR'), 'backward review keeps holder');
        await session.tap(next); await waitForCondition(cdp, () => document.querySelector('.shop-co').dataset.checkoutStep === '2', null, 5000, 'review again');
      }
      await snapshot('checkout ready, unsubmitted');
      if(scenario.checkoutLayout){record.checkoutGeometry=await evaluate(cdp,()=>({clientWidth:document.documentElement.clientWidth,scrollWidth:document.documentElement.scrollWidth,overflow:[...document.querySelectorAll('.shop-co *')].map(node=>({class:node.className,rect:node.getBoundingClientRect().toJSON(),scrollWidth:node.scrollWidth,clientWidth:node.clientWidth})).filter(node=>node.rect.width>0&&(node.rect.right>document.documentElement.clientWidth+1||node.rect.left < -1)),cta:document.querySelector('.shop-bar button').getBoundingClientRect().toJSON(),consent:document.querySelector('.shop-co__consent').getBoundingClientRect().toJSON()}));await evaluate(cdp,()=>window.scrollTo({top:0,behavior:'instant'}));await capture('checkout-top');check(record.checkoutGeometry.scrollWidth<=record.checkoutGeometry.clientWidth,'SINGLE checkout text200 has no horizontal document overflow');}
      if (!scenario.textScale) { await evaluate(cdp, () => window.scrollTo({ top: 0, behavior: 'instant' })); await capture(scenario.variant === 'STEPS' ? 'review-awaiting-consent' : 'checkout-awaiting-consent'); }
      check(await evaluate(cdp, () => !document.querySelector('.shop-co__consent input').checked), 'privacy consent never prechecked');
      if(scenario.checkoutLayout){await session.tap('.shop-co__consent');check(await evaluate(cdp,()=>document.querySelector('.shop-co__consent input').checked),'affirmative consent remains reachable by a real browser click at text200');record.checkoutControls=await evaluate(cdp,()=>({flow:document.querySelector('.shop-co').dataset.checkoutFlow,cta:document.querySelector('.shop-bar button').getBoundingClientRect().toJSON(),consent:document.querySelector('.shop-co__consent').getBoundingClientRect().toJSON(),radio:document.querySelector('.shop-pay__card').getBoundingClientRect().toJSON(),stepStyle:document.querySelector('.shop-checkout-steps button')?{background:getComputedStyle(document.querySelector('.shop-checkout-steps button')).backgroundColor,border:getComputedStyle(document.querySelector('.shop-checkout-steps button')).border}:null}));check(record.checkoutControls.cta.width>=44&&record.checkoutControls.cta.height>=44&&record.checkoutControls.radio.width>=44&&record.checkoutControls.radio.height>=44&&record.checkoutControls.consent.width>=44&&record.checkoutControls.consent.height>=44,'checkout CTA, payment and consent keep 44px targets at text200');await capture('consent-selected');}
      check(await evaluate(cdp, () => globalThis.__menuGate.provider.fieldsMounted.length === 3 && globalThis.__menuGate.provider.fieldsReady.length === 3), 'three provider fields mounted once across navigation');
      check(await evaluate(cdp, () => globalThis.__menuGate.provider.tokenRequests === 0 && !globalThis.__menuGate.calls.orders), 'all presentation/step operations leave financial request count zero');
      check(await evaluate(cdp, () => Object.values(localStorage).every(value => !String(value).includes('5031433215406351'))), 'test PAN absent from application storage');
      record.runtimeErrors=await evaluate(cdp,()=>globalThis.__menuGate?.runtimeErrors??[]);check(record.runtimeErrors.length===0,'presentation has no runtime or ResizeObserver loop errors');
      await reloadProbePage(cdp, session, '.shop-co');
      check(await evaluate(cdp, () => !document.querySelector('#card-secure-number iframe') && !document.querySelector('.shop-co__consent input')?.checked), 'F5 resets nonpersistent card and affirmative consent');
      if (scenario.variant === 'STEPS') check(await evaluate(cdp, () => document.querySelector('.shop-co').dataset.checkoutStep === '0'), 'F5 starts a fresh visual checkout draft');
      check(await evaluate(cdp, () => sessionStorage.getItem('s3a-trusted') === 'true'), 'trusted browser controls used');
      record.status = 'passed';
    } catch (error) { record.status = 'failed'; record.error = String(error); record.focusDiagnostic = await evaluate(cdp, () => ({ activeTag:document.activeElement?.tagName, activeId:document.activeElement?.id, activeHost:document.activeElement?.closest('.shop-cardpay__secure-field')?.id, cardPressed:document.querySelector('.shop-cardpay__preview-card')?.getAttribute('aria-pressed'), events:globalThis.__s3aFocusTrace, providerFocus:globalThis.__menuGate?.provider?.fieldsFocused })).catch(() => null);if(process.env.S3A_FRAME_DIAGNOSTIC==='1'){await evaluate(cdp,()=>{window.getSelection()?.removeAllRanges();document.querySelector('.shop-cardpay__preview-card')?.scrollIntoView({block:'start',behavior:'instant'});});await evaluate(cdp,()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));const box=await evaluate(cdp,()=>{const rect=document.querySelector('.shop-cardpay__preview-card')?.getBoundingClientRect();return rect?{x:rect.x+scrollX,y:rect.y+scrollY,width:rect.width,height:rect.height,scale:1}:null;});if(box&&box.width>0&&box.height>0){const photo=await cdp.send('Page.captureScreenshot',{format:'png',clip:box,captureBeyondViewport:true});const path=`evidence/S3a-${scenario.id}-${artifactKind}-frame-failure.png`;await mkdir(new URL('./evidence/',import.meta.url),{recursive:true});await writeFile(new URL('./'+path,import.meta.url),Buffer.from(photo.data,'base64'));record.negativePhotograph=path;}} }
    finally { if(scenario.checkoutLayout){record.viewportLayout=await evaluate(cdp,()=>{const rect=selector=>document.querySelector(selector)?.getBoundingClientRect().toJSON(),radio=document.querySelector('.shop-pay__card'),box=radio?.getBoundingClientRect(),hit=box?document.elementFromPoint(box.x+box.width/2,box.y+box.height/2):null;return{height:innerHeight,visualHeight:visualViewport?.height,header:rect('.shop-co__head'),steps:rect('.shop-checkout-steps'),grid:rect('.shop-co__grid'),footer:rect('.shop-bar'),radio:box?.toJSON(),radioCenterHit:hit?.className,stepStyle:document.querySelector('.shop-checkout-steps button')?{background:getComputedStyle(document.querySelector('.shop-checkout-steps button')).backgroundColor,border:getComputedStyle(document.querySelector('.shop-checkout-steps button')).border}:null};}).catch(()=>null);} results.push(record); cdp.close(); await requestJson(`http://127.0.0.1:${debug}/json/close/${target.id}`).catch(() => {}); }
  }
} finally {
  if (browser) { await closeProbeBrowser(debuggingPort).catch(() => {}); await stopPreview(browser).catch(() => {}); }
  if (server) await new Promise(resolve => server.close(resolve));
  if (profile) await cleanup(profile, 'mawall-s3a-probe-browser-').catch(error => cleanupErrors.push(String(error)));
  if (copied) await cleanup(copied, 'mawall-s3a-probe-dist-').catch(error => cleanupErrors.push(String(error)));
}
const sourceHashAfter = sourceHashBefore ? await sourceFingerprint() : null;
await writeFile(new URL(process.env.S3A_PROBE_REPORT||(artifactKind==='source-dev'?'./wave2-S3a-source-probe.json':'./wave2-S3a-probe.json'), import.meta.url), JSON.stringify({ fixture: 'Declared local fixtures, real App and cross-origin PSP doubles; no real payments or provider homologation', artifactKind, sourceHashBefore, sourceHashAfter,htmlSha256,receipt,browserVersion,cleanupErrors,results }, null, 2));
console.log(JSON.stringify(results.map(({ id, status, error, checks }) => ({ id, status, error, checks: checks.length })), null, 2));
if (results.some(result => result.status !== 'passed') || sourceHashBefore !== sourceHashAfter) process.exitCode = 1;

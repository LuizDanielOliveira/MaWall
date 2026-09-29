import assert from 'node:assert/strict';
import { cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { generateDeliverySnapshot } from '../apps/web/src/lib/testing/delivery-fixtures.mjs';
import { ROUTE, benchFixtureScript, clickSelector, delay, evaluate, key, launchChromium, resolveChromium, stopBrowser, storagePinScript, waitForDocument, waitForMark } from '../scripts/bench-delivery-dock.mjs';
import { CdpClient, authenticatedQualityFixtureScript, availablePort, captureOutput, startCompressedPreview, stopPreview, waitForBrowserJson, waitForHttp } from '../scripts/check-web-browser-quality.mjs';
import { EVIDENCE_NOW, prepareVisualCapture } from '../scripts/lib/evidence-clock.mjs';

// Preparation only until API tests and the final web build are released.
// Synthetic fixture and native CDP gestures; no measurements of latency.
const root = process.cwd();
const layoutOnly = process.argv.includes('--layout-only');
const collectFlexProbe = process.argv.includes('--collect-flex-probe');
const onlyCase = process.argv.find(value => value.startsWith('--case='))?.slice(7);
const output = resolve(root, process.argv[2] ?? 'docs/reviews/entregas-v4-2026-09-29/evidencias/central-paginacao');
const distribution = resolve(root, process.argv[3] ?? 'apps/web/dist');
const fixture = generateDeliverySnapshot('estresse', 1, { now: EVIDENCE_NOW });
const expectedTotals={pending:230,dispatched:127,collect:191};
const cases = [
  { id: 'desktop-baixo', width: 1280, height: 640 },
  { id: 'tablet-paisagem', width: 1024, height: 768 },
  { id: 'texto200', width: 1280, height: 900, textScale: 2 },
  { id: 'browser-zoom200', width: 1280, height: 900, browserZoom: 2 },
  // Also exercise a wider physical window. The narrower case must remain
  // operable: the Central's existing zoom floor is 600 CSS px.
  { id: 'browser-zoom200-amplo', width: 2560, height: 1600, browserZoom: 2 },
];
const profiles = [];
const results = [];
let preview;
let pinned;

async function digest(directory) {
  const entries = [];
  async function walk(base, prefix = '') {
    for (const entry of await readdir(base, { withFileTypes: true })) {
      const name = prefix + entry.name;
      if (entry.isDirectory()) await walk(join(base, entry.name), name + '/');
      else entries.push({ path: name, sha256: createHash('sha256').update(await readFile(join(base, entry.name))).digest('hex') });
    }
  }
  await walk(directory);
  entries.sort((a, b) => a.path.localeCompare(b.path));
  return { sha256: createHash('sha256').update(JSON.stringify(entries)).digest('hex'), files: entries };
}

const factsScript = `(() => {
  const box = el => { const r=el.getBoundingClientRect(); return {x:r.x,y:r.y,width:r.width,height:r.height,right:r.right,bottom:r.bottom}; };
  const visible = el => el && !el.hidden && el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden';
  const nav = document.querySelector('.rd-dock-pages');
  const rows = [...document.querySelectorAll('.rd-panel .rd-list > .rd-row')].filter(visible);
  const controls = nav ? [...nav.querySelectorAll('button')] : [];
  const hit = el => { const r=el.getBoundingClientRect(); const target=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2); return target===el || el.contains(target); };
  const active=document.activeElement;
  return {
    viewport: {innerWidth,innerHeight,outerWidth,outerHeight,devicePixelRatio,visualScale:visualViewport?.scale,rootFont:getComputedStyle(document.documentElement).fontSize},
    theme:document.documentElement.dataset.theme,
    horizontalOverflow: Math.max(0,document.documentElement.scrollWidth-document.documentElement.clientWidth),
    pager:nav ? {label:nav.getAttribute('aria-label'),range:nav.querySelector('[role=status]')?.textContent.trim(),live:nav.querySelector('[role=status]')?.getAttribute('aria-live'),box:box(nav),controls:controls.map(el=>({text:el.textContent.trim(),disabled:el.disabled,box:box(el),hit:hit(el)}))} : null,
    visibleRows:rows.length,
    rowCounting:'visibleRows means mounted and not CSS-hidden; it does not mean every row intersects the viewport',
    mountedRows:document.querySelectorAll('.rd-panel .rd-list > .rd-row').length,
    first:rows[0]?.dataset.deliveryId || rows[0]?.getAttribute('data-run-id'),
    last:rows.at(-1)?.dataset.deliveryId || rows.at(-1)?.getAttribute('data-run-id'),
    focus:{tag:active?.tagName,classes:active?.className,id:active?.dataset.deliveryId||active?.dataset.runId,text:active?.getAttribute('aria-label')||active?.textContent?.trim().slice(0,100)},
    activeTab:document.querySelector('.rd-tabs [aria-pressed=true]')?.getAttribute('aria-label'),
    tabs:[...document.querySelectorAll('.rd-tabs button')].map(el=>({name:el.getAttribute('aria-label')||el.textContent.trim(),pressed:el.getAttribute('aria-pressed'),box:box(el)})),
    errors:globalThis.__mawallBench?.errors||[],
    writes:(globalThis.__mawallBench?.commands||[]).length,
    financial:[...document.querySelectorAll('.rd-collect-summary > div')].filter(visible).slice(0,12).map(el=>({box:box(el),columns:getComputedStyle(el).gridTemplateColumns,children:[...el.children].map(child=>({tag:child.tagName,text:child.textContent.trim(),box:box(child),scrollWidth:child.scrollWidth,clientWidth:child.clientWidth,fontSize:getComputedStyle(child).fontSize}))})),
    body:nav ? undefined : document.body.innerText.slice(-1400),
  };
})()`;

async function screenshot(page, name) {
  const { data } = await page.send('Page.captureScreenshot', { format: 'jpeg', quality: 86 });
  await writeFile(join(output, name + '.jpg'), Buffer.from(data, 'base64'));
}

async function keyboard(page, name, code) {
  await key(page, { key: name, code: name, windowsVirtualKeyCode: code, ...(name === 'Enter' ? { text: '\r' } : {}) });
  await delay(120);
}

async function examine(testCase, theme, previewUrl) {
  const id = testCase.id + '-' + theme;
  const profile = await mkdtemp(join(tmpdir(), 'mawall-pager-a11y-'));
  profiles.push(profile);
  const debuggingPort = await availablePort();
  const browser = launchChromium({ executable: resolveChromium(), debuggingPort, userDataDirectory: profile, headful: false, viewport: testCase });
  let browserCdp;
  let page;
  try {
    const version = await waitForBrowserJson({ url: `http://127.0.0.1:${debuggingPort}/json/version`, timeoutMs: 60000, code: 'BROWSER_NOT_READY', browser, browserOutput: captureOutput(browser) });
    browserCdp = await CdpClient.connect(version.webSocketDebuggerUrl);
    if (testCase.browserZoom) {
      // Change the native browser preference in this owned disposable profile
      // through Chromium's Settings WebUI. Do not equate CSS zoom or pinch to
      // desktop zoom, and require DPR/innerWidth evidence after navigation.
      const settingsTarget = await browserCdp.send('Target.createTarget', { url: 'chrome://settings/appearance' });
      const settings = await CdpClient.connect(`ws://127.0.0.1:${debuggingPort}/devtools/page/${settingsTarget.targetId}`);
      try {
        await settings.send('Runtime.enable');
        await waitForDocument(settings);
        assert.equal(await evaluate(settings, 'typeof chrome.settingsPrivate?.setDefaultZoom'), 'function', 'Native Settings zoom API is unavailable');
        await evaluate(settings, `chrome.settingsPrivate.setDefaultZoom(${testCase.browserZoom});true`);
        await delay(200);
      } finally { settings.close(); await browserCdp.send('Target.closeTarget', { targetId: settingsTarget.targetId }); }
    }
    const { targetId } = await browserCdp.send('Target.createTarget', { url: 'about:blank' });
    page = await CdpClient.connect(`ws://127.0.0.1:${debuggingPort}/devtools/page/${targetId}`);
    await page.send('Page.enable');
    await page.send('Runtime.enable');
    await page.send('Network.enable');
    if (!testCase.browserZoom) await page.send('Emulation.setDeviceMetricsOverride', { width: testCase.width, height: testCase.height, deviceScaleFactor: 1, mobile: false });
    await prepareVisualCapture(page, { now: EVIDENCE_NOW });
    for (const source of [storagePinScript({ mapDiag: false }), `localStorage.setItem('ros-theme',${JSON.stringify(theme)})`, authenticatedQualityFixtureScript(), benchFixtureScript(fixture)])
      await page.send('Page.addScriptToEvaluateOnNewDocument', { source });
    await page.send('Page.navigate', { url: previewUrl + ROUTE });
    await waitForDocument(page);
    await waitForMark(page, 'page', 'PAGE_NOT_READY', { optional: true });
    await delay(1000);
    if (testCase.browserZoom) assert.ok(Math.abs(await evaluate(page, 'devicePixelRatio')-testCase.browserZoom)<0.05, 'Native browser zoom was not applied; do not certify this case');
    if (testCase.textScale) {
      await evaluate(page, `document.documentElement.style.fontSize = '${testCase.textScale * 100}%'`);
      await delay(200);
    }
    const states = [];
    for (const tone of ['pending', 'dispatched', 'collect']) {
      const clicked = await clickSelector(page, `.rd-tabs button[data-tone="${tone}"]`);
      if (!clicked) {
        states.push({ tone, unavailable: true, facts: await evaluate(page, factsScript) });
        await screenshot(page, id + '-screen');
        throw new Error('Central tab unavailable in a supported viewport; do not approve a width guard');
      }
      await delay(400);
      // Each tab's initial screenshot starts at its list's top. This is setup,
      // not evidence that a product tab change resets the scroll position.
      await evaluate(page, `document.querySelector('.rd-dock-scroll')?.scrollTo(0,0)`);
      if(collectFlexProbe&&tone==='collect') {
        await evaluate(page, `Array.from(document.querySelectorAll('.rd-collect-summary dt')).find(el=>el.textContent.includes('Eletrônicos')&&el.scrollWidth>el.clientWidth+1)?.scrollIntoView({block:'center'})`);
        await delay(100);
      }
      const before = await evaluate(page, factsScript);
      await screenshot(page, id + '-' + tone + '-first');
      assert.equal(before.pager?.range,`1–25 de ${expectedTotals[tone]}`,'Counter must retain the full fixture total, not the mounted page size');
      assert.equal(before.mountedRows,25,'This fixture must mount exactly one 25-row page');
      assert.equal(before.visibleRows,25,'Mounted rows must not be hidden as a substitute for paging');
      const actions = [];
      if (collectFlexProbe && tone === 'collect') {
        const css = '[data-ui-version="2"] .rd-collect-summary > div {display:flex;flex-wrap:wrap;justify-content:space-between;align-items:baseline}[data-ui-version="2"] .rd-collect-summary > div > dt,[data-ui-version="2"] .rd-collect-summary > div > dd {flex:0 1 auto;max-inline-size:100%;min-inline-size:0}[data-ui-version="2"] .rd-collect-summary > div > dt{overflow-wrap:anywhere}';
        await evaluate(page, `(()=>{const style=document.createElement('style');style.textContent=${JSON.stringify(css)};document.head.append(style)})()`);
        await delay(150);
        actions.push({ action:'temporary-layout-probe',css,facts:await evaluate(page,factsScript) });
        await screenshot(page,id+'-'+tone+'-flex-probe');
      }
      if (!layoutOnly && before.pager && !before.pager.controls[1]?.disabled) {
        if (testCase.id === 'desktop-baixo' && tone === 'pending') {
          await evaluate(page, `document.querySelector('.rd-tabs [aria-pressed=true]')?.focus()`);
          const trail = [];
          for (let step = 0; step < 200; step++) {
            await keyboard(page, 'Tab', 9);
            const focus = await evaluate(page, `(() => { const el=document.activeElement; return { tag:el?.tagName,name:el?.getAttribute('aria-label')||el?.textContent?.trim().slice(0,100),isNext:el===document.querySelector('.rd-dock-pages button:last-child') }; })()`);
            trail.push(focus);
            if (focus.isNext) break;
          }
          actions.push({ action: 'tab-traversal', reachedNext: trail.at(-1)?.isNext === true, trail });
          assert.equal(trail.at(-1)?.isNext, true, 'Pager must be reachable by Tab');
        }
        // Set only the keyboard starting point; Enter is dispatched natively.
        // The following page/focus state must come from the real React handler.
        await evaluate(page, `document.querySelector('.rd-dock-pages button:last-child')?.focus()`);
        await keyboard(page, 'Enter', 13);
        await delay(200);
        const nextFacts = await evaluate(page, factsScript);
        actions.push({ action: 'enter-next', facts: nextFacts });
        assert.notEqual(nextFacts.pager?.range, before.pager.range, 'Native Enter must change the page');
        assert.equal(nextFacts.focus.id, nextFacts.first, 'Next page must focus its first row');
        await screenshot(page, id + '-' + tone + '-next');
        await clickSelector(page, '.rd-dock-pages button:first-child');
        await delay(200);
        const previousFacts = await evaluate(page, factsScript);
        actions.push({ action: 'previous', facts: previousFacts });
        assert.equal(previousFacts.pager?.range, before.pager.range);
        assert.equal(previousFacts.focus.id, previousFacts.last);
        // Previous focuses the last row of page1; ArrowDown must cross pages.
        await keyboard(page, 'ArrowDown', 40);
        const downFacts=await evaluate(page,factsScript);
        actions.push({ action: 'arrow-down-boundary', facts:downFacts });
        assert.equal(downFacts.pager?.range,nextFacts.pager.range);
        assert.equal(downFacts.focus.id,downFacts.first);
        await keyboard(page, 'ArrowUp', 38);
        const upFacts=await evaluate(page,factsScript);
        actions.push({ action: 'arrow-up-boundary', facts:upFacts });
        assert.equal(upFacts.pager?.range,before.pager.range);
        assert.equal(upFacts.focus.id,upFacts.last);
        await keyboard(page, 'Home', 36);
        const homeFacts=await evaluate(page,factsScript);
        actions.push({ action: 'home', facts:homeFacts });
        assert.equal(homeFacts.pager?.range,before.pager.range);
        assert.equal(homeFacts.focus.id,homeFacts.first);
        assert.equal(homeFacts.pager?.controls[0]?.disabled,true);
        await keyboard(page, 'End', 35);
        const endFacts=await evaluate(page,factsScript);
        actions.push({ action: 'end', facts:endFacts });
        assert.equal(endFacts.focus.id,endFacts.last);
        assert.equal(endFacts.pager?.controls[1]?.disabled,true);
        await keyboard(page, 'Home', 36);
      }
      if(!layoutOnly&&tone==='collect') {
        await evaluate(page, `Array.from(document.querySelectorAll('.rd-collect-summary > div')).find(el=>el.querySelector('dt')?.textContent.includes('Eletrônicos')&&el.querySelector('dd')?.textContent.includes('143,33'))?.scrollIntoView({block:'center'})`);
        await delay(100);
        const financialFacts=await evaluate(page,factsScript);
        actions.push({action:'financial-visibility-after-keyboard',facts:financialFacts});
        await screenshot(page,id+'-'+tone+'-financial');
        for(const line of financialFacts.financial){
          const [label,value]=line.children;if(!label||!value)continue;
          const overlapX=Math.min(label.box.right,value.box.right)-Math.max(label.box.x,value.box.x);
          const overlapY=Math.min(label.box.bottom,value.box.bottom)-Math.max(label.box.y,value.box.y);
          assert.ok(!(overlapX>1&&overlapY>1),'Financial label and value boxes must not overlap');
          assert.ok(label.scrollWidth<=label.clientWidth+1,'Financial label must fit or wrap');
          assert.ok(value.scrollWidth<=value.clientWidth+1,'Financial value must fit or wrap');
        }
      }
      states.push({ tone, before, actions });
    }
    return { id, testCase, theme, browser: version.Browser, states };
  } finally {
    page?.close();
    browserCdp?.close();
    await stopBrowser(browser);
  }
}

await mkdir(output, { recursive: true });
try {
  pinned = await mkdtemp(join(resolve(root, '.tmp'), 'pager-dist-'));
  await cp(distribution, pinned, { recursive: true });
  await writeFile(join(output, 'artifact.json'), JSON.stringify({ sourceDistribution: distribution, ...(await digest(pinned)) }, null, 2) + '\n');
  const port = await availablePort();
  const previewUrl = `http://127.0.0.1:${port}`;
  preview = await startCompressedPreview(port, pinned);
  await waitForHttp(previewUrl + '/login', 20000, 'PREVIEW_NOT_READY');
  for (const testCase of cases.filter(item=>!onlyCase||item.id===onlyCase)) for (const theme of ['light', 'dark']) {
    try {
      results.push(await examine(testCase, theme, previewUrl));
      console.log('Captured ' + testCase.id + '-' + theme);
    } catch (error) {
      results.push({ id: testCase.id + '-' + theme, error: String(error.message) });
    }
    await writeFile(join(output, 'facts.json'), JSON.stringify(results, null, 2) + '\n');
  }
} finally {
  await stopPreview(preview);
  for (const directory of profiles) {
    if (!resolve(directory).startsWith(resolve(tmpdir()) + sep) || !directory.includes('mawall-pager-a11y-')) throw new Error('Unsafe profile cleanup');
    await rm(directory, { recursive: true, force: true });
  }
  if (pinned) {
    if (!resolve(pinned).startsWith(resolve(root, '.tmp') + sep) || !pinned.includes('pager-dist-')) throw new Error('Unsafe artifact cleanup');
    await rm(pinned, { recursive: true, force: true });
  }
}
console.log('Facts collected; require visual review and explicit findings before acceptance.');
if(results.some(result=>result.error))process.exitCode=1;




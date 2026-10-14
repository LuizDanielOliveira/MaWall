import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { availablePort } from "./check-web-browser-quality.mjs";

// An isolated, real component. This does not bypass the operational app's
// phone gate and is not an authenticated Menu journey or physical iOS proof.
const web = resolve("apps/web");
const { createServer } = await import(pathToFileURL(resolve(web, "node_modules/vite/dist/node/index.js")).href);
const require = createRequire(import.meta.url);
const playwright = require(process.env.PLAYWRIGHT_MODULE_PATH || "playwright");
const output = resolve(process.env.AGENCY_PHOTO_OUTPUT || "artifacts/agency-evolution/ux/photo-mobile");
await mkdir(output, { recursive: true });
const port = await availablePort();
const origin = `http://127.0.0.1:${port}`;
const entry = `import React from 'react'; import {createRoot} from 'react-dom/client';
import i18n from 'i18next'; import {initReactI18next} from 'react-i18next';
import core from '/src/i18n/locales/pt-BR.ts'; import menu from '/src/i18n/locales/parts/pt-BR.menu.ts';
import '@fontsource-variable/space-grotesk'; import '@fontsource-variable/hanken-grotesk';
import '/src/design-system/v2/tokens.css'; import '/src/design-system/v2/foundations.css'; import '/src/styles.css'; import '/src/theme-ember.css'; import '/src/theme-command.css'; import '/src/design-system.css'; import '/src/ui/components.css'; import '/src/design-system/v2/design-100.css';
import {ProductPhotoBrief} from '/src/components/menu/ProductPhotoBrief.tsx';
await i18n.use(initReactI18next).init({lng:'pt-BR',fallbackLng:'pt-BR',interpolation:{escapeValue:false},resources:{'pt-BR':{translation:{...core,...menu}}}});
window.__probe={submit:0,api:[]}; const fetchOriginal=window.fetch; window.fetch=(url,...rest)=>{if(String(url).includes('/api/'))window.__probe.api.push(String(url));return fetchOriginal(url,...rest)};
const scope={id:'synthetic'}; function Probe(){React.useEffect(()=>{window.__probe.ready=true},[]);return React.createElement('form',{onSubmit:e=>{e.preventDefault();window.__probe.submit++}},React.createElement(ProductPhotoBrief,{name:'Prato São João',imageUrl:'https://agency-fixture.invalid/product.webp',scope,disabled:false}),React.createElement('button',{type:'submit'},'Salvar no formulário sintético'));} createRoot(document.getElementById('root')).render(React.createElement(Probe));`;
const server = await createServer({ root: web, configFile: false, server: { host: "127.0.0.1", port, strictPort: true }, plugins: [{ name: "agency-photo-fixture", resolveId(id) { if (id === "/agency-photo-probe.tsx") return "\0agency-photo-probe.tsx"; }, load(id) { if (id === "\0agency-photo-probe.tsx") return entry; }, configureServer(s) { s.middlewares.use((req, res, next) => { if (req.url !== "/agency-photo") return next(); res.setHeader("Content-Type", "text/html"); res.end('<!doctype html><html lang="pt-BR"><head><meta name="viewport" content="width=device-width, initial-scale=1"><style>body{margin:0;padding:12px}#root{max-width:100%;font-size:14px}</style></head><body><main id="root"></main><script type="module" src="/agency-photo-probe.tsx"></script></body></html>'); }); } }] });
await server.listen();
const photo = await readFile(resolve(web, "public/assets/brand/restaurant-service-illustration-v3-480w.webp"));
const receipt = { startedAt: new Date().toISOString(), node: process.version, platform: process.platform, cases: [], limits: ["Real source component in isolated Vite fixture, not built authenticated Menu route.", "390x844 touch/coarse is emulated; no physical iOS/Android, keyboard, OS scaling, clipboard permission or app-install certification.", "Bundled illustration checks crop geometry, not food-photo fidelity. No external requests, provider, product changes or accidental form submits; explicit synthetic Save is tested once per case."] };
try {
  for (const engine of ["chromium", "firefox", "webkit"]) {
    const browser = await playwright[engine].launch({ headless: true, ...(process.env[`AGENCY_${engine.toUpperCase()}_BIN`] ? { executablePath: process.env[`AGENCY_${engine.toUpperCase()}_BIN`] } : {}) });
    try {
      for (const theme of ["light", "dark"]) {
        const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, reducedMotion: "reduce", colorScheme: theme, serviceWorkers: "block" });
        await context.route("**/*", route => route.request().url() === "https://agency-fixture.invalid/product.webp" ? route.fulfill({ status: 200, contentType: "image/webp", body: photo }) : new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
        const page = await context.newPage(); const errors = [];
        page.on("pageerror", e => errors.push(e.message));
        await page.goto(origin + "/agency-photo");
        await page.waitForFunction(() => window.__probe?.ready);
        await page.evaluate(async value => { document.documentElement.dataset.theme = value; document.getElementById('root').dataset.uiVersion = '2'; await document.fonts.ready; }, theme);
        const brief = page.locator(".product-photo-brief");
        await brief.locator("summary[aria-expanded=false]").waitFor();
        await brief.locator("summary").focus(); await brief.locator("summary").press("Enter");
        await brief.locator("textarea").waitFor().catch(async error => { await writeFile(resolve(output, `${engine}-${theme}-failure.json`), JSON.stringify({ errors, dom: await page.content(), focus: await page.evaluate(() => document.activeElement?.outerHTML) })); throw error; });
        const square = brief.getByRole("button", { name: "Recorte mobile 1:1" });
        await square.focus(); await page.keyboard.press("Enter");
        assert.equal(await square.getAttribute("aria-pressed"), "true");
        const fields = brief.locator("input");
        assert.equal(await fields.count(), 3);
        for (let index = 0; index < 3; index++) {
          await fields.nth(index).fill(`Preservar ingredientes reais ${index + 1}`);
          await fields.nth(index).press("Enter");
          assert.equal(await page.evaluate(() => window.__probe.submit), 0, "auxiliary Enter must not submit a valid form with an explicit submit button");
        }
        await page.evaluate(() => Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: () => Promise.reject(new Error("fixture")) } }));
        await brief.getByRole("button", { name: "Copiar briefing", exact: true }).click();
        await brief.getByRole("status").filter({ hasText: "Não foi possível copiar" }).waitFor();
        const metrics = await page.evaluate(() => ({ width: innerWidth, overflow: Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth), coarse: matchMedia("(pointer: coarse)").matches, fields: [...document.querySelectorAll("input,textarea")].map(n => ({ font: parseFloat(getComputedStyle(n).fontSize), width: n.getBoundingClientRect().width })), animation: getComputedStyle(document.querySelector(".product-photo-brief__body")).animationName, ...window.__probe }));
        assert.equal(metrics.overflow, 0); assert.equal(metrics.submit, 0); assert.equal(metrics.api.length, 0); assert.equal(metrics.animation, "none"); assert.ok(metrics.coarse); assert.ok(metrics.fields.every(f => f.font >= 16));
        assert.deepEqual(errors, []);
        await page.screenshot({ path: resolve(output, `${engine}-${theme}.png`), fullPage: true, animations: "disabled" });
        await brief.locator("textarea").focus(); await page.keyboard.press("Escape");
        await brief.locator(".product-photo-brief__body").waitFor({ state: "detached" });
        assert.equal(await brief.locator("summary").evaluate(n => document.activeElement === n), true);
        await page.keyboard.press("Enter"); await brief.locator("textarea").waitFor();
        const submit = page.getByRole("button", { name: "Salvar no formulário sintético", exact: true });
        await submit.focus(); await submit.press("Enter");
        assert.equal(await page.evaluate(() => window.__probe.submit), 1, "the explicit parent form action must remain functional");
        receipt.cases.push({ engine, browser: browser.version(), theme, status: "passed", metrics, auxiliaryInputsEnterChecked: 3, explicitParentSubmit: 1, errors });
        await context.close();
      }
    } finally { await browser.close(); }
  }
} finally { await server.close(); receipt.finishedAt = new Date().toISOString(); await writeFile(resolve(output, "receipt.json"), JSON.stringify(receipt, null, 2)); }
console.log(JSON.stringify({ passed: receipt.cases.length, failed: 0 }));

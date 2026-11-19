#!/usr/bin/env node
/*
 * MEDE A LOJA E PROVA A LINHA "NO CELULAR" DA ABA (R4, E12).
 *
 * A aba Loja publica diz ao dono, enquanto ele digita, em quantas linhas o
 * texto dele aparece na loja a 360 px (`src/components/settings/storefront/
 * phone-lines.ts`). Aquele modulo so presta se os numeros dele forem os da
 * loja de verdade, e este script e a prova, em duas partes:
 *
 *  1. A METRICA. Abre a loja construida (`apps/menu/dist`, o mesmo servidor de
 *     producao que o portao da loja usa) num celular emulado de 360x800, sem
 *     barra de rolagem (como no aparelho), e le, em cada lugar onde o texto do
 *     dono aparece, a fonte, o peso, o tamanho, a entrelinha, a entreletra, a
 *     caixa e a largura do texto. Compara com `PHONE_SURFACES`.
 *  2. A QUEBRA. Escreve uma bateria de frases de dono (curtas, no teto de cada
 *     campo, em caixa alta, com palavra longa) NA PROPRIA LOJA e conta as
 *     linhas como o portao da loja conta. Depois abre o PAINEL construido
 *     (`apps/web/dist`), que carrega as mesmas fontes, roda ali o
 *     `measurePhoneLines` de verdade (o arquivo .ts transpilado, nao uma copia)
 *     para as mesmas frases e exige o MESMO numero de linhas em todas.
 *
 * Se a loja mudar uma regra desses lugares, o contrato
 * `src/lib/storefront-phone-lines.contract.test.mjs` reprova e manda rodar
 * isto de novo; `--print-table` imprime a tabela medida para colar no modulo.
 *
 * Uso (PowerShell, com o semaforo de navegador da maquina):
 *   node apps/web/scripts/measure-storefront-phone-lines.mjs [--print-table]
 *     [--menu-dist=<pasta>] [--web-dist=<pasta>] [--report=<arquivo.json>]
 */
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = resolve(fileURLToPath(new URL("../../..", import.meta.url)));
const argument = (name) =>
  process.argv.find((value) => value.startsWith(`--${name}=`))?.slice(name.length + 3) ?? null;
const menuDist = resolve(root, argument("menu-dist") ?? "apps/menu/dist");
const webDist = resolve(root, argument("web-dist") ?? "apps/web/dist");
const reportPath = argument("report");
const printTable = process.argv.includes("--print-table");

const web = await import(pathToFileURL(join(root, "scripts/check-web-browser-quality.mjs")).href);
const menu = await import(pathToFileURL(join(root, "scripts/check-menu-browser-quality.mjs")).href);
const {
  availablePort,
  captureOutput,
  CdpClient,
  launchBrowser,
  requestJson,
  startCompressedPreview,
  stopPreview,
  waitForBrowserJson,
  waitForHttp,
} = web;
const {
  CLOCK_EPOCH,
  MENU_FIXTURE,
  QUOTE_FIXTURE,
  STORE_FIXTURE,
  deterministicEnvironmentSource,
  evaluate,
  installProviderDouble,
} = menu;
const SLUG = STORE_FIXTURE.slug;

/*
 * O MODULO DE VERDADE, transpilado: no node para ler a tabela; na aba do
 * painel para medir. O `react` do gancho vira um dublê vazio — a conta
 * (`measurePhoneLines`) nao usa React.
 */
const ts = createRequire(join(root, "apps/web/package.json"))("typescript");
const moduleSource = ts.transpileModule(
  await readFile(join(root, "apps/web/src/components/settings/storefront/phone-lines.ts"), "utf8"),
  { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } },
).outputText;
const moduleFactory = `(() => { const exports = {}; const module = { exports }; const require = () => ({ useEffect() {}, useState() { return [null, () => {}]; } }); ${moduleSource}; return module.exports; })()`;
// Ferramenta de medicao: o que se avalia e o phone-lines.ts deste repositorio, transpilado acima.
// nosemgrep: mawall.javascript.no-dynamic-code-evaluation
const phoneLines = new Function(`return ${moduleFactory};`)();
const { PHONE_SURFACES } = phoneLines;

/*
 * Onde medir cada lugar na loja. `screen` e a tela (com a loja montada para
 * ela) e `textNode` marca o rotulo que divide a linha com um icone: ali so o
 * no de texto muda, e a largura do texto e o que sobra do icone e do vao.
 */
const PLACES = {
  notice: { screen: "home", selector: ".shop-home-aviso:not(.is-closed):not(.is-action) > p", max: 200 },
  bannerEyebrow: { screen: "home", selector: ".shop-banners:not(.shop-banners--large) .shop-banner__eyebrow", max: 24 },
  bannerTitle: { screen: "home", selector: ".shop-banners:not(.shop-banners--large) .shop-banner__copy > strong", max: 40 },
  bannerSubtitle: { screen: "home", selector: ".shop-banners:not(.shop-banners--large) .shop-banner__copy > span:not(.shop-banner__eyebrow):not(.shop-banner__offer)", max: 60 },
  storyLabel: { screen: "home", selector: ".shop-story__label", max: 14 },
  clubEyebrow: { screen: "home", selector: ".shop-club-teaser__eyebrow", max: 24, textNode: true },
  clubTitle: { screen: "home", selector: ".shop-club-teaser h3", max: 48 },
  clubDescription: { screen: "home", selector: ".shop-club-teaser__description", max: 96 },
  // `fill`: o botao encolhe para caber o rotulo; a largura util so aparece com
  // um texto maior que a linha (R4: o rodape do Clube quebra a linha, e o
  // botao fica sozinho nela a 360 px).
  clubButton: { screen: "home", selector: ".shop-club-teaser__footer button", max: 32, textNode: true, fill: true },
  clubArtEyebrow: { screen: "clubart", selector: ".shop-club-teaser__eyebrow", max: 24, textNode: true },
  clubArtTitle: { screen: "clubart", selector: ".shop-club-teaser h3", max: 48 },
  clubArtDescription: { screen: "clubart", selector: ".shop-club-teaser__description", max: 96 },
  promoEyebrow: { screen: "promo", selector: ".shop-banners--large .shop-banner__eyebrow", max: 24 },
  promoTitle: { screen: "promo", selector: ".shop-banners--large .shop-banner__copy > strong", max: 40 },
  promoSubtitle: { screen: "promo", selector: ".shop-banners--large .shop-banner__copy > span:not(.shop-banner__eyebrow):not(.shop-banner__offer)", max: 60 },
  couponHeadline: { screen: "coupons", selector: ".shop-coupons__card .shop-coupons__body > h2", max: 48 },
  couponDescription: { screen: "coupons", selector: ".shop-coupons__card .shop-coupons__details > p:first-child", max: 120 },
};

/** A bateria: cada frase cortada de 3 em 3 caracteres ate o teto do campo. */
const BASE = [
  "Hoje tem peixe frito com batata e refrigerante grátis para quem pedir até as 20h no balcão da loja, aproveite a promoção da semana inteira com a família toda",
  "FRETE GRÁTIS ACIMA DE R$ 50 SÓ HOJE NA LOJA TODA, PEÇA JÁ O SEU COMBO",
  "Combo família: 2 pizzas grandes, refrigerante de 2 litros e sobremesa com 20% de desconto no primeiro pedido pelo site",
  "Atenção: entregas atrasadas por causa da chuva. Retirada no balcão segue normal e rápida.",
  "Supercalifragilisticexpialidocious pastelzinhoespecialdacasa maravilhoso",
];
/*
 * AS FRASES DO PORTAO DO PAINEL. O caso `settings-storefront` de
 * `scripts/check-web-browser-quality.mjs` confere que a linha "No celular"
 * diz o numero que a loja mede para os textos da loja Design (fixture) e para
 * os que ele digita. Os numeros dele saem DAQUI (secao `gate` da saida), nunca
 * do olho; esta lista tem de andar junto com `STOREFRONT_GATE_STATES`.
 */
const GATE_TEXTS = {
  notice: [
    "Retire na loja ou receba em casa.",
    "Hoje tem peixe frito com batata e refrigerante grátis para quem pedir",
    "Hoje tem peixe frito com batata e refrigerante grátis para quem pedir até as 20h no balcão da loja, aproveite a promoção da semana inteira com a família toda",
  ],
  bannerEyebrow: ["CUPOM BEMVINDO10"],
  bannerTitle: ["30% OFF no primeiro pedido"],
  bannerSubtitle: ["Use BEMVINDO10 em pedidos a partir de R$ 20"],
  storyLabel: ["Na brasa"],
  clubEyebrow: ["CLUBE DA CASA"],
  clubTitle: ["Seu pedido vale recompensas"],
  // O padrao (2 linhas) e o antigo, que o portao digita para provar o aviso.
  clubDescription: ["Peça e troque seus pontos por recompensas.", "Peça o que você gosta e troque seus pontos por recompensas."],
  clubButton: ["Conhecer o Clube"],
};

function samplesFor(max, id) {
  const out = new Set(GATE_TEXTS[id] ?? []);
  for (const base of BASE) {
    for (let length = 4; length <= max; length += 3) {
      const text = base.slice(0, length).trim();
      if (text) out.add(text);
    }
    out.add(base.slice(0, max).trim());
  }
  return [...out];
}

const MENU = {
  categories: [0, 1, 2, 3].flatMap((round) =>
    MENU_FIXTURE.categories.map((category) => ({
      ...category,
      id: `${category.id}-${round}`,
      name: `${category.name} ${round}`,
      items: category.items.map((item) => ({ ...item, id: `${item.id}-${round}` })),
    })),
  ),
};
const storeFor = (screen) => ({
  ...STORE_FIXTURE,
  notice: BASE[0].slice(0, 120),
  variants: { home: screen === "promo" ? "PROMO" : "CAPA", product: null, checkout: null },
  banners: [
    { id: "b1", eyebrow: "SÓ HOJE", title: "Combo família com 20% de desconto", subtitle: "Duas pizzas grandes, refrigerante e sobremesa", imageUrl: null, gradientKey: "ember", emoji: null,
      // Loja publica 2.0 (17/11/2026): a capa so mostra banner com destino vivo; sem alvo ele some e nao ha o que medir.
      targetKind: "CATEGORY", targetRef: MENU.categories[0].id },
  ],
  stories: [
    { id: "s1", label: "Promoções", imageUrl: null, gradientKey: "fry", emoji: null, targetKind: "CATEGORY", targetRef: MENU.categories[0].id },
  ],
  capabilities: { ...STORE_FIXTURE.capabilities, coupon: true, couponsList: true, loyalty: true },
  loyalty: { name: "Clube da Casa", pointsPerReal: 1, levels: [{ name: "Bronze", minPoints: 0 }] },
  loyaltyTeaser: {
    enabled: true, eyebrow: "CLUBE DA CASA", title: "Seu pedido vale recompensas",
    description: "Peça e troque seus pontos por recompensas.",
    // Com arte propria a coluna do texto encolhe; a imagem nao precisa
    // carregar (a loja cai na arte padrao e o desenho continua o da arte propria).
    imageUrl: screen === "clubart" ? "https://cdn.example.test/club.webp" : null,
    backgroundFrom: "#173F36", backgroundTo: "#0C2B25", textColor: "#FFFFFF", accentColor: "#F8CD81",
    buttonLabel: "Conhecer o Clube", destination: "ACCOUNT", showPoints: true, showRate: true,
  },
});
const COUPONS = JSON.stringify({
  coupons: [
    { code: "PRIMEIRA10", headline: "10% de desconto no primeiro pedido pelo site", description: "Vale para retirada e entrega, uma vez por telefone, enquanto durar a promoção da casa.", type: "PERCENT", percentOff: 10, amountOffCents: null, minSubtotalCents: 3000, appliesToPickup: true, appliesToDelivery: true, endsAt: "2026-10-31T23:00:00.000Z", isWelcome: false, firstOrderOnly: true },
  ],
});
// A lista de cupons nao passa pelo dublê do portao da loja: este responde so ela.
const couponStub = `(() => { const prior = globalThis.fetch; globalThis.fetch = (input, init) => { const raw = typeof input === "string" ? input : input.url; if (/\\/s\\/[^/]+\\/coupons$/.test(new URL(raw, location.href).pathname)) return Promise.resolve(new Response(${JSON.stringify(COUPONS)}, { status: 200, headers: { "content-type": "application/json" } })); return prior(input, init); }; })();`;

/** Roda NA LOJA: metrica e linhas de cada frase, no elemento de verdade. */
function measureStorefront({ places, samples, long }) {
  const linesOf = (rootElement) => {
    const boxes = [];
    const walker = document.createTreeWalker(rootElement, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node = walker.currentNode;
      if (!node.textContent?.trim()) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      for (const box of range.getClientRects()) {
        if (box.width < 1 || box.height < 1) continue;
        boxes.push({ top: box.top, bottom: box.bottom });
      }
    }
    boxes.sort((a, b) => a.top + a.bottom - (b.top + b.bottom));
    const lines = [];
    for (const box of boxes) {
      const center = (box.top + box.bottom) / 2;
      const line = lines.find((c) => center > c.top && center < c.bottom);
      if (line) {
        line.top = Math.min(line.top, box.top);
        line.bottom = Math.max(line.bottom, box.bottom);
      } else lines.push({ ...box });
    }
    return lines.length;
  };
  const out = {};
  for (const [id, place] of Object.entries(places)) {
    const element = document.querySelector(place.selector);
    if (!element) {
      out[id] = { missing: true };
      continue;
    }
    const textNode = place.textNode
      ? [...element.childNodes].find((node) => node.nodeType === 3 && node.textContent.trim()) ?? null
      : null;
    const set = (value) => {
      if (place.textNode) {
        if (textNode) textNode.data = value;
      } else element.textContent = value;
    };
    set(place.fill ? long : long.slice(0, place.max));
    const style = getComputedStyle(element);
    const rect = element.getBoundingClientRect();
    const px = (value) => Number.parseFloat(value) || 0;
    let width = rect.width - px(style.paddingLeft) - px(style.paddingRight) - px(style.borderLeftWidth) - px(style.borderRightWidth);
    if (place.textNode) {
      const gap = px(style.columnGap);
      const others = [...element.children].reduce((sum, child) => sum + child.getBoundingClientRect().width, 0);
      width -= others + gap * element.children.length;
    }
    const counts = {};
    for (const sample of samples[id]) {
      set(sample);
      counts[sample] = linesOf(element);
    }
    out[id] = {
      family: style.fontFamily,
      size: px(style.fontSize),
      weight: Number.parseInt(style.fontWeight, 10),
      lineHeight: px(style.lineHeight),
      letterSpacing: style.letterSpacing === "normal" ? 0 : px(style.letterSpacing),
      uppercase: style.textTransform === "uppercase",
      breakAnywhere: style.overflowWrap === "anywhere",
      width,
      counts,
    };
  }
  out.__layout = { innerWidth, clientWidth: document.documentElement.clientWidth };
  return out;
}

/** Roda NO PAINEL: o `measurePhoneLines` do modulo, depois da fonte carregar. */
async function measureAdmin({ factory, samples }) {
  // O mesmo modulo do repositorio, remontado dentro da pagina que a ferramenta abre.
  // nosemgrep: mawall.javascript.no-dynamic-code-evaluation
  const phone = new Function(`return ${factory};`)();
  const out = {};
  for (const [id, list] of Object.entries(samples)) {
    out[id] = {};
    for (const sample of list) {
      await document.fonts.load(phone.phoneFontSpec(id), sample);
      out[id][sample] = phone.measurePhoneLines(sample, id);
    }
  }
  return out;
}

async function waitUntil(cdp, selector, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const found = await evaluate(cdp, (wanted) => {
      const element = document.querySelector(wanted);
      return Boolean(element) && element.getBoundingClientRect().height > 0;
    }, selector).catch(() => false);
    if (found) return;
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 150));
  }
  throw new Error(`PHONE_LINES_TIMEOUT: ${selector} nao apareceu em ${timeoutMs} ms`);
}

async function openTab(debuggingPort) {
  const target = await requestJson(`http://127.0.0.1:${debuggingPort}/json/new?about:blank`, { method: "PUT" });
  const cdp = await CdpClient.connect(target.webSocketDebuggerUrl);
  await Promise.all([cdp.send("Page.enable"), cdp.send("Runtime.enable"), cdp.send("Network.enable")]);
  await cdp.send("Network.setBypassServiceWorker", { bypass: true });
  return {
    cdp,
    close: async () => {
      cdp.close();
      await requestJson(`http://127.0.0.1:${debuggingPort}/json/close/${target.id}`).catch(() => {});
    },
  };
}

async function main() {
  for (const [label, dist] of [["loja", menuDist], ["painel", webDist]]) {
    if (!existsSync(join(dist, "index.html")))
      throw new Error(`PHONE_LINES_BUILD_MISSING: construa ${label} antes (${dist})`);
  }
  const samples = Object.fromEntries(Object.entries(PLACES).map(([id, place]) => [id, samplesFor(place.max, id)]));
  const missingPlaces = Object.keys(PHONE_SURFACES).filter((id) => !PLACES[id]);
  if (missingPlaces.length) throw new Error(`PHONE_LINES_PLACE_MISSING: ${missingPlaces.join(", ")}`);

  // O mesmo cuidado do portao da loja: mede uma COPIA do dist, para um build
  // de outro agente no meio da rodada nao trocar o artefato embaixo da medida.
  const served = await mkdtemp(join(tmpdir(), "phone-lines-menu-"));
  await cp(menuDist, served, { recursive: true });
  const { createSpaServer } = await import(pathToFileURL(join(root, "apps/menu/serve.mjs")).href);
  const menuPort = await availablePort();
  const menuServer = createSpaServer(served);
  await new Promise((ok, fail) => {
    menuServer.once("error", fail);
    menuServer.listen(menuPort, "127.0.0.1", ok);
  });
  const menuUrl = `http://127.0.0.1:${menuPort}`;
  const webPort = await availablePort();
  const webServer = await startCompressedPreview(webPort, webDist);
  const webUrl = `http://127.0.0.1:${webPort}`;
  const debuggingPort = await availablePort();
  const profile = await mkdtemp(join(tmpdir(), "phone-lines-chrome-"));
  const browser = launchBrowser({ debuggingPort, userDataDirectory: profile });
  const output = captureOutput(browser);
  const failures = [];
  const report = { storefront: {}, admin: {}, layout: {} };
  try {
    await waitForHttp(`${menuUrl}/pedir/${SLUG}`, 20_000, "PHONE_LINES_MENU_PREVIEW");
    await waitForHttp(`${webUrl}/login`, 20_000, "PHONE_LINES_WEB_PREVIEW");
    const version = await waitForBrowserJson({
      url: `http://127.0.0.1:${debuggingPort}/json/version`,
      timeoutMs: 60_000,
      code: "PHONE_LINES_BROWSER",
      browser,
      browserOutput: output,
    });
    report.browser = version.Browser;

    for (const screen of ["home", "clubart", "promo", "coupons"]) {
      const tab = await openTab(debuggingPort);
      try {
        const { cdp } = tab;
        await cdp.send("Emulation.setEmulatedMedia", {
          features: [
            { name: "prefers-reduced-motion", value: "reduce" },
            { name: "prefers-color-scheme", value: "light" },
          ],
        });
        // CELULAR: barra de rolagem por cima do conteudo, como no aparelho.
        // Sem `mobile`, o Chrome reserva 15 px de barra classica e a loja
        // mediria 345 px de largura util, nao 360.
        await cdp.send("Emulation.setDeviceMetricsOverride", {
          width: 360, height: 800, deviceScaleFactor: 1, mobile: true, screenWidth: 360, screenHeight: 800,
        });
        await cdp.send("Page.addScriptToEvaluateOnNewDocument", {
          source: deterministicEnvironmentSource({
            epoch: CLOCK_EPOCH, slug: SLUG, seededCart: null, menu: MENU, store: storeFor(screen),
            storeClosed: false, status: null, quote: QUOTE_FIXTURE, publicLink: false,
          }),
        });
        await cdp.send("Page.addScriptToEvaluateOnNewDocument", { source: couponStub });
        await installProviderDouble(cdp, { fullDevice: false, onlyDeviceProfile: true });
        await cdp.send("Page.navigate", { url: `${menuUrl}/pedir/${SLUG}` });
        await waitUntil(cdp, screen === "promo" ? ".shop-banners--large .shop-banner" : ".shop-home-aviso", 20_000);
        if (screen === "home" || screen === "clubart") {
          await evaluate(cdp, () => {
            document.querySelector(".shop-club-teaser")?.scrollIntoView({ block: "center" });
            return true;
          });
          await waitUntil(cdp, ".shop-club-teaser h3", 10_000);
        }
        if (screen === "coupons") {
          const opened = await evaluate(cdp, () => {
            const button = [...document.querySelectorAll("button, a")].find(
              (element) => /cupons/i.test(element.textContent ?? "") || /cupons/i.test(element.getAttribute("aria-label") ?? ""),
            );
            button?.click();
            return Boolean(button);
          });
          if (!opened) throw new Error("PHONE_LINES_COUPONS: o atalho de cupons nao apareceu");
          await waitUntil(cdp, ".shop-coupons__card", 15_000);
          await evaluate(cdp, () => {
            document.querySelector(".shop-coupons__details-toggle")?.click();
            return true;
          });
          await waitUntil(cdp, ".shop-coupons__details:not([hidden]) > p", 5_000);
        }
        await evaluate(cdp, async () => {
          await document.fonts.ready;
          return true;
        });
        const places = Object.fromEntries(Object.entries(PLACES).filter(([, place]) => place.screen === screen));
        const response = await cdp.send("Runtime.evaluate", {
          expression: `(${measureStorefront.toString()})(${JSON.stringify({ places, samples, long: `${BASE[0]} ${BASE[0]}` })})`,
          returnByValue: true,
          awaitPromise: true,
        });
        if (response.exceptionDetails) throw new Error(`PHONE_LINES_STOREFRONT_EVAL: ${response.exceptionDetails.text}`);
        const { __layout: layout, ...measured } = response.result.value;
        report.layout[screen] = layout;
        if (layout.clientWidth !== 360) failures.push(`${screen}: a loja mediu ${layout.clientWidth} px de largura util, nao 360`);
        Object.assign(report.storefront, measured);
      } finally {
        await tab.close();
      }
    }

    const adminTab = await openTab(debuggingPort);
    try {
      const { cdp } = adminTab;
      await cdp.send("Emulation.setDeviceMetricsOverride", {
        width: 1280, height: 800, deviceScaleFactor: 1, mobile: false, screenWidth: 1280, screenHeight: 800,
      });
      await cdp.send("Page.navigate", { url: `${webUrl}/login` });
      await waitUntil(cdp, "body", 20_000);
      const response = await cdp.send("Runtime.evaluate", {
        expression: `(${measureAdmin.toString()})(${JSON.stringify({ factory: moduleFactory, samples })})`,
        returnByValue: true,
        awaitPromise: true,
      });
      if (response.exceptionDetails) throw new Error(`PHONE_LINES_ADMIN_EVAL: ${response.exceptionDetails.exception?.description ?? response.exceptionDetails.text}`);
      report.admin = response.result.value;
    } finally {
      await adminTab.close();
    }
  } finally {
    browser.kill();
    await stopPreview(webServer);
    await new Promise((ok) => menuServer.close(ok));
    await rm(profile, { recursive: true, force: true }).catch(() => {});
    await rm(served, { recursive: true, force: true }).catch(() => {});
  }

  // 1. A METRICA da tabela contra a medida da loja.
  const table = {};
  for (const [id, surface] of Object.entries(PHONE_SURFACES)) {
    const measured = report.storefront[id];
    if (!measured || measured.missing) {
      failures.push(`${id}: o lugar nao apareceu na loja (${PLACES[id].selector})`);
      continue;
    }
    const face = /Space Grotesk/.test(measured.family.split(",")[0]) ? "display" : /Hanken Grotesk/.test(measured.family.split(",")[0]) ? "ui" : `outra (${measured.family})`;
    table[id] = {
      face,
      sizePx: round(measured.size),
      weight: measured.weight,
      lineHeightPx: round(measured.lineHeight),
      letterSpacingPx: round(measured.letterSpacing),
      uppercase: measured.uppercase,
      breakAnywhere: measured.breakAnywhere,
      widthPx: round(measured.width),
    };
    const near = (a, b, tolerance) => Math.abs(a - b) <= tolerance;
    const checks = [
      ["face", face === surface.face],
      ["sizePx", near(measured.size, surface.sizePx, 0.01)],
      ["weight", measured.weight === surface.weight],
      ["lineHeightPx", near(measured.lineHeight, surface.lineHeightPx, 0.01)],
      ["letterSpacingPx", near(measured.letterSpacing, surface.letterSpacingPx, 0.01)],
      ["uppercase", measured.uppercase === surface.uppercase],
      ["breakAnywhere", measured.breakAnywhere === surface.breakAnywhere],
      ["widthPx", near(measured.width, surface.widthPx, 0.05)],
    ];
    for (const [name, ok] of checks.filter(([, ok]) => !ok))
      failures.push(`${id}.${name}: a tabela diz ${JSON.stringify(surface[name])}, a loja mede ${JSON.stringify(table[id][name])}`);
  }

  // 2. A QUEBRA: o painel conta o que a loja conta, frase por frase.
  let compared = 0;
  const distribution = {};
  for (const [id, counts] of Object.entries(report.storefront)) {
    if (!PHONE_SURFACES[id] || !counts.counts) continue;
    for (const [sample, lines] of Object.entries(counts.counts)) {
      compared += 1;
      distribution[lines] = (distribution[lines] ?? 0) + 1;
      const admin = report.admin[id]?.[sample];
      if (admin !== lines)
        failures.push(`${id}: "${sample.slice(0, 50)}" — a loja quebra em ${lines} linha(s), o painel conta ${admin}`);
    }
  }
  report.compared = compared;
  report.gate = Object.fromEntries(
    Object.entries(GATE_TEXTS).map(([id, texts]) => [
      id,
      Object.fromEntries(texts.map((text) => [text, report.storefront[id]?.counts?.[text] ?? null])),
    ]),
  );
  report.distribution = distribution;
  report.failures = failures;
  if (reportPath) await writeFile(resolve(root, reportPath), `${JSON.stringify(report, null, 2)}\n`);
  if (printTable) console.log(JSON.stringify(table, null, 2));
  console.log(
    JSON.stringify(
      { status: failures.length ? "failed" : "passed", browser: report.browser, surfaces: Object.keys(PHONE_SURFACES).length, compared, linesDistribution: distribution, gate: report.gate, failures: failures.slice(0, 40) },
      null,
      2,
    ),
  );
  if (failures.length) process.exitCode = 1;
}

function round(value) {
  return Math.round(value * 10_000) / 10_000;
}

await main();

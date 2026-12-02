#!/usr/bin/env node
/**
 * SONDA DE CELULAR DO APP DO DONO (/dono).
 *
 * Abre o app num Chromium de verdade, a 360 x 720, 390 x 844 e 430 x 932, no
 * claro e no escuro, com a API SIMULADA (`page.route`): nenhum servidor, nenhum
 * cliente de verdade. Cada aba traz o proprio roteiro em `flows/<aba>.mjs`; esta
 * sonda roda todos e, DEPOIS DE CADA PASSO, aplica os detectores da casa:
 *
 *  - texto cortado (`scrollWidth > clientWidth`, reticencias, corte vertical);
 *  - letra menor que 12 px;
 *  - alvo tocavel (button, a, [role=switch], input) com menos de 48 px de
 *    altura (44 nos botoes de seletor, `[data-ow-segmented]`);
 *  - rolagem horizontal (pagina, aba e folha);
 *  - mensagem (`[data-ow-message]`) com mais de 2 linhas a 360 px;
 *  - irmaos de tamanhos diferentes: filhos diretos de `[data-ow-equal]` com a
 *    mesma altura (e largura, com `data-ow-equal-width`);
 *  - contraste AA com as cores computadas e o fundo REAL sob o texto
 *    (`elementsFromPoint`): 4,5:1, ou 3:1 para texto >= 24 px ou >= 18,66 px
 *    em negrito; texto desabilitado (opacidade < 1) fica de fora;
 *  - erro de pagina ou de console (menos `Failed to load resource` e WebSocket).
 *
 * Uso (de `restaurant-os/`):
 *   node scripts/owner-app/check-owner-app-mobile.mjs [--origin http://127.0.0.1:5199]
 *        [--only hoje] [--sizes 360,390] [--themes light,dark]
 *
 * Saida: OK/FALHA por verificacao (as falhas na tela, tudo em
 * `scripts/owner-app/.out/relatorio.txt`), fotos em `scripts/owner-app/.out/`,
 * codigo de saida 1 se houver falha.
 *
 * REGISTRAR UM FLUXO (as proximas ondas): crie `flows/<aba>.mjs` com
 *
 *   export const fixtures = {
 *     "/api/products": [ ...produtos... ],                  // corpo fixo
 *     "/api/reports/channels": (url) => corpoPara(url),     // ou funcao(URL) -> corpo
 *   };
 *   export async function flow(page, h) {
 *     await h.open({ permissions: h.ALL_PERMISSIONS });     // abre /dono com o cenario
 *     await h.step("carregou", async () => {
 *       h.check("tem tres linhas", (await page.locator(".x").count()) === 3);
 *     });                                                   // detectores rodam depois do passo
 *     await h.shot("carregou");
 *   }
 *
 * `h.open({ permissions, fixtures, url, storage, scenario })` troca o cenario
 * (as `fixtures` dele vencem as do arquivo), `h.reply({ status, body, delayMs })`
 * devolve erro ou atraso numa fixture, `h.combo` diz o tamanho e o tema.
 */
import { mkdir, readdir, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const OUT = join(here, ".out");
const require = createRequire(import.meta.url);

function loadPlaywright() {
  const candidates = [
    process.env.WORKSPACE_PLAYWRIGHT_PATH,
    "playwright",
    "C:/Users/Luiz/.mawall-toolchain/playwright/node_modules/playwright",
  ].filter(Boolean);
  for (const candidate of candidates) {
    try {
      return require(candidate);
    } catch {
      // tenta o proximo
    }
  }
  throw new Error(
    "Playwright nao encontrado. Instale ou aponte WORKSPACE_PLAYWRIGHT_PATH para o pacote.",
  );
}

function argument(name, fallback) {
  const index = process.argv.indexOf(`--${name}`);
  return index > 0 && process.argv[index + 1] ? process.argv[index + 1] : fallback;
}

const ORIGIN = argument("origin", "http://127.0.0.1:5199").replace(/\/$/, "");
const ONLY = argument("only", null);
const SIZES = [
  [360, 720],
  [390, 844],
  [430, 932],
].filter(([width]) => argument("sizes", "360,390,430").split(",").includes(String(width)));
const THEMES = argument("themes", "light,dark").split(",");

/** Todas as permissoes que o app do dono olha. */
export const ALL_PERMISSIONS = [
  "system.access",
  "report.view",
  "order.view",
  "alert.view",
  "alert.manage",
  "product.view",
  "product.manage",
  "settings.view",
  "settings.manage",
  "branch.manage",
];

const REPLY = Symbol.for("ow-sonda-resposta");
const reply = ({ status = 200, body = {}, delayMs = 0 } = {}) => ({ [REPLY]: true, status, body, delayMs });

const user = (permissions) => ({
  id: "u1",
  tenantId: "t1",
  branchId: "b1",
  email: "dono@example.invalid",
  name: "Luiz Daniel",
  roles: ["owner"],
  permissions,
});

const BASE_FIXTURES = {
  "/api/settings/regionalization": {
    tenantId: "t1",
    branchId: "b1",
    timeZone: "America/Sao_Paulo",
    currency: "BRL",
    locale: "pt-BR",
  },
  "/api/feature-flags/effective": { flags: {}, releaseCapabilities: {} },
};

/* ------------------------------------------------------------ detectores */

/** Roda NA PAGINA. Devolve { detector: [falhas] }. */
function detectInPage() {
  const root = document.querySelector(".ow-app, .dn-app") ?? document.body;
  const failures = {
    "texto cortado": [],
    "letra < 12 px": [],
    "alvo < 48 px": [],
    "rolagem horizontal": [],
    "mensagem > 2 linhas": [],
    "irmaos desiguais": [],
    "contraste AA": [],
  };
  const label = (element) => {
    const text = (element.innerText || element.getAttribute("aria-label") || "").trim().replace(/\s+/g, " ");
    const cls = typeof element.className === "string" ? element.className.split(" ")[0] : element.tagName;
    return `${cls}|${text.slice(0, 40)}`;
  };
  const visible = (element) => {
    if (element.closest(".ow-sr")) return false;
    const rect = element.getBoundingClientRect();
    if (rect.width < 2 || rect.height < 2) return false;
    for (let node = element; node && node !== document.documentElement; node = node.parentElement) {
      const style = getComputedStyle(node);
      if (style.display === "none" || style.visibility === "hidden") return false;
    }
    return true;
  };
  const hasOwnText = (element) =>
    [...element.childNodes].some((node) => node.nodeType === 3 && node.textContent.trim());
  // As colunas do odometro guardam os dez digitos; so o visivel conta.
  const texts = [...root.querySelectorAll("*")].filter(
    (element) => hasOwnText(element) && !element.closest(".ow-odo__col") && visible(element),
  );
  const odometers = [...root.querySelectorAll(".ow-odo__cols")].filter(visible);

  for (const element of texts) {
    const style = getComputedStyle(element);
    if (style.textOverflow === "ellipsis" || style.webkitLineClamp !== "none") {
      failures["texto cortado"].push(`reticencias: ${label(element)}`);
    }
    if (style.display !== "inline") {
      if (element.scrollWidth > element.clientWidth + 1) {
        failures["texto cortado"].push(`${label(element)} (${element.scrollWidth}>${element.clientWidth})`);
      }
      if (style.overflowY !== "visible" && element.scrollHeight > element.clientHeight + 1) {
        failures["texto cortado"].push(`vertical: ${label(element)}`);
      }
    }
    if (parseFloat(style.fontSize) < 12) {
      failures["letra < 12 px"].push(`${label(element)} ${style.fontSize}`);
    }
  }

  for (const element of root.querySelectorAll('button, a[href], [role="switch"], input, select, textarea')) {
    if (!visible(element)) continue;
    const height = element.getBoundingClientRect().height;
    const minimum = element.closest("[data-ow-segmented]") ? 44 : 48;
    if (height < minimum - 0.5) failures["alvo < 48 px"].push(`${label(element)} ${height.toFixed(1)}px`);
  }

  const scroller = document.scrollingElement;
  if (scroller.scrollWidth > window.innerWidth + 1) {
    failures["rolagem horizontal"].push(`pagina ${scroller.scrollWidth}>${window.innerWidth}`);
  }
  for (const element of root.querySelectorAll(".ow-view, .ow-sheet")) {
    if (element.scrollWidth > element.clientWidth + 1) {
      failures["rolagem horizontal"].push(`${label(element)} ${element.scrollWidth}>${element.clientWidth}`);
    }
  }

  if (window.innerWidth <= 360) {
    for (const element of root.querySelectorAll("[data-ow-message], [data-dn-message]")) {
      if (!visible(element)) continue;
      const style = getComputedStyle(element);
      const lineHeight =
        style.lineHeight === "normal" ? parseFloat(style.fontSize) * 1.2 : parseFloat(style.lineHeight);
      const box = element.getBoundingClientRect().height - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
      const lines = Math.round(box / lineHeight);
      if (lines > 2) failures["mensagem > 2 linhas"].push(`${label(element)} ${lines} linhas`);
    }
  }

  for (const group of root.querySelectorAll("[data-ow-equal]")) {
    if (!visible(group)) continue;
    const children = [...group.children].filter((child) => {
      const position = getComputedStyle(child).position;
      return visible(child) && position !== "absolute" && position !== "fixed";
    });
    if (children.length < 2) continue;
    const heights = children.map((child) => child.getBoundingClientRect().height);
    if (Math.max(...heights) - Math.min(...heights) > 1) {
      failures["irmaos desiguais"].push(
        `${group.dataset.owEqual}: alturas ${heights.map((h) => h.toFixed(1)).join("/")}`,
      );
    }
    if (group.hasAttribute("data-ow-equal-width")) {
      const widths = children.map((child) => child.getBoundingClientRect().width);
      if (Math.max(...widths) - Math.min(...widths) > 1) {
        failures["irmaos desiguais"].push(
          `${group.dataset.owEqual}: larguras ${widths.map((w) => w.toFixed(1)).join("/")}`,
        );
      }
    }
  }

  /* contraste: cor do texto sobre o fundo REAL debaixo dele */
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  const rgba = (color) => {
    context.clearRect(0, 0, 1, 1);
    context.fillStyle = "rgba(0,0,0,0)";
    context.fillStyle = color;
    context.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = context.getImageData(0, 0, 1, 1).data;
    return [r, g, b, a / 255];
  };
  const over = (top, bottom) => {
    const alpha = top[3] + bottom[3] * (1 - top[3]);
    if (alpha === 0) return [0, 0, 0, 0];
    return [0, 1, 2]
      .map((i) => (top[i] * top[3] + bottom[i] * bottom[3] * (1 - top[3])) / alpha)
      .concat(alpha);
  };
  const luminance = ([r, g, b]) => {
    const channel = (value) => {
      const c = value / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
  };
  const ratio = (a, b) => {
    const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return (hi + 0.05) / (lo + 0.05);
  };
  const scrollers = [...root.querySelectorAll(".ow-view, .ow-sheet")].map((element) => [element, element.scrollTop]);
  const contrastTargets = texts.concat(odometers);
  for (const element of contrastTargets) {
    let faded = false;
    for (let node = element; node; node = node.parentElement) {
      if (parseFloat(getComputedStyle(node).opacity) < 0.99) faded = true;
    }
    if (faded || element.closest("[disabled]")) continue;
    let rect = element.getBoundingClientRect();
    const textNode = [...element.childNodes].find((node) => node.nodeType === 3 && node.textContent.trim());
    if (textNode) {
      const range = document.createRange();
      range.selectNodeContents(textNode);
      rect = range.getClientRects()[0] ?? rect;
    }
    if (rect.top < 0 || rect.bottom > window.innerHeight) {
      element.scrollIntoView({ block: "center" });
      rect = element.getBoundingClientRect();
      if (textNode) {
        const range = document.createRange();
        range.selectNodeContents(textNode);
        rect = range.getClientRects()[0] ?? rect;
      }
    }
    const x = Math.min(window.innerWidth - 1, Math.max(0, rect.left + Math.min(rect.width / 2, 6)));
    const y = Math.min(window.innerHeight - 1, Math.max(0, rect.top + rect.height / 2));
    const stack = document.elementsFromPoint(x, y);
    // Coberto (pela folha e o fundo escuro, por exemplo): nao e o que se le.
    const top = stack[0];
    if (!top || !(element.contains(top) || top.contains(element))) continue;
    const layers = [];
    for (const node of stack) {
      const color = rgba(getComputedStyle(node).backgroundColor);
      if (color[3] > 0) layers.push(color);
      if (color[3] >= 0.999) break;
    }
    let background = [255, 255, 255, 1];
    for (const layer of layers.reverse()) background = over(layer, background);
    const style = getComputedStyle(element);
    const foreground = over(rgba(style.color), background);
    const size = parseFloat(style.fontSize);
    const bold = Number(style.fontWeight) >= 700;
    const minimum = size >= 24 || (size >= 18.66 && bold) ? 3 : 4.5;
    const value = ratio(foreground, background);
    if (value < minimum) {
      failures["contraste AA"].push(`${label(element)} ${value.toFixed(2)}:1 (min ${minimum})`);
    }
  }
  for (const [element, top] of scrollers) element.scrollTop = top;
  return failures;
}

/* ---------------------------------------------------------------- motor */

async function main() {
  const { chromium } = loadPlaywright();
  await mkdir(OUT, { recursive: true });
  const flowFiles = (await readdir(join(here, "flows")))
    .filter((name) => name.endsWith(".mjs"))
    .filter((name) => !ONLY || name === `${ONLY}.mjs`)
    .sort();
  if (flowFiles.length === 0) throw new Error("nenhum fluxo em flows/");

  const lines = [];
  let failed = 0;
  let total = 0;
  const record = (pass, name, detail) => {
    total += 1;
    if (!pass) failed += 1;
    const line = `${pass ? "OK   " : "FALHA"} ${name}${detail ? ` — ${detail}` : ""}`;
    lines.push(line);
    if (!pass) console.log(line);
  };

  const browser = await chromium.launch();
  try {
    for (const file of flowFiles) {
      const flowName = file.replace(/\.mjs$/, "");
      const module = await import(pathToFileURL(join(here, "flows", file)).href);
      for (const [width, height] of SIZES) {
        for (const theme of THEMES) {
          const tag = `${flowName} ${width}-${theme === "dark" ? "escuro" : "claro"}`;
          const context = await browser.newContext({
            viewport: { width, height },
            deviceScaleFactor: 2,
            isMobile: true,
            hasTouch: true,
            colorScheme: theme,
            // O worker do app intercepta a rede por fora do page.route: fica bloqueado na sonda.
            serviceWorkers: "block",
          });
          const page = await context.newPage();
          let scenario = { name: "-", permissions: ALL_PERMISSIONS, fixtures: {} };
          let errors = [];
          const requests = [];
          page.on("pageerror", (error) => errors.push(`pageerror: ${error.message}`));
          page.on("console", (message) => {
            if (message.type() !== "error") return;
            const text = message.text();
            if (/Failed to load resource|WebSocket/i.test(text)) return;
            errors.push(`console: ${text.slice(0, 200)}`);
          });
          // So a API de verdade (`/api/...` na RAIZ). O padrao `**/api/**` casava tambem
          // qualquer pasta chamada `api` no meio do caminho: no servidor de
          // desenvolvimento o modulo `/src/owner/api/*.ts` voltava 404 e o app nem subia.
          await page.route((url) => url.pathname.startsWith("/api/"), async (route) => {
            const request = route.request();
            const url = new URL(request.url());
            const cors = {
              "access-control-allow-origin": ORIGIN,
              "access-control-allow-credentials": "true",
              "access-control-allow-headers": "content-type, x-csrf-token, idempotency-key, accept",
              "access-control-allow-methods": "GET, POST, PATCH, PUT, DELETE, OPTIONS",
            };
            if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
            requests.push(url.pathname + url.search);
            const path = url.pathname;
            let value;
            if (path === "/api/auth/me") value = user(scenario.permissions);
            else if (path in scenario.fixtures) value = scenario.fixtures[path];
            else if (path in (module.fixtures ?? {})) value = module.fixtures[path];
            else if (path in BASE_FIXTURES) value = BASE_FIXTURES[path];
            else value = reply({ status: 404, body: { message: "fora da sonda" } });
            if (typeof value === "function") value = await value(url);
            const answer = value && value[REPLY] ? value : reply({ body: value });
            if (answer.delayMs) await new Promise((resolve) => setTimeout(resolve, answer.delayMs));
            try {
              await route.fulfill({
                status: answer.status,
                headers: { ...cors, "content-type": "application/json" },
                body: JSON.stringify(answer.body),
              });
            } catch {
              // pagina trocou enquanto a resposta atrasada esperava
            }
          });

          const settle = async (ms = 1300) => {
            await page.waitForTimeout(ms);
          };
          const helpers = {
            ALL_PERMISSIONS,
            combo: { width, height, theme },
            reply,
            requests,
            settle,
            check: (name, pass, detail) => record(Boolean(pass), `${tag} ${scenario.name} ${name}`, detail),
            async open({ name, permissions = ALL_PERMISSIONS, fixtures = {}, url = "/dono", storage = {}, wait = true } = {}) {
              scenario = { name: name ?? "-", permissions, fixtures };
              errors = [];
              requests.length = 0;
              // Um arquivo estatico da mesma origem so para preparar o localStorage.
              await page.goto(`${ORIGIN}/dono.webmanifest`);
              await page.evaluate((entries) => {
                localStorage.clear();
                for (const [key, value] of Object.entries(entries)) localStorage.setItem(key, value);
              }, storage);
              await page.goto(`${ORIGIN}${url}`);
              await page.waitForSelector(".ow-app, .ow-denied, .dn-app", { timeout: 30_000 });
              if (wait) await settle(1800);
              const dark = await page.evaluate(() => document.documentElement.dataset.theme ?? "");
              record(
                theme === "dark" ? dark === "dark" : dark !== "dark",
                `${tag} ${scenario.name} tema ${theme === "dark" ? "escuro" : "claro"} aplicado`,
                `data-theme=${dark || "(nenhum)"}`,
              );
            },
            async step(name, action) {
              if (action) await action();
              await settle(700);
              const found = await page.evaluate(detectInPage);
              for (const [detector, list] of Object.entries(found)) {
                record(list.length === 0, `${tag} ${scenario.name}/${name} ${detector}`, list.slice(0, 4).join("; "));
              }
              record(errors.length === 0, `${tag} ${scenario.name}/${name} erros de pagina`, [...new Set(errors)].slice(0, 3).join(" | "));
              errors = [];
            },
            async shot(name) {
              const fileName = `${flowName}-${width}-${theme === "dark" ? "escuro" : "claro"}-${name}.png`;
              await page.screenshot({ path: join(OUT, fileName) });
              return fileName;
            },
          };
          try {
            await module.flow(page, helpers);
          } catch (error) {
            record(false, `${tag} ${scenario.name} o roteiro quebrou`, String(error?.stack ?? error).slice(0, 400));
          }
          await context.close();
        }
      }
    }
  } finally {
    await browser.close();
  }

  const summary = `${total} verificacoes, ${failed} falha(s)`;
  await writeFile(join(OUT, "relatorio.txt"), `${lines.join("\n")}\n\n${summary}\n`);
  console.log(`\n${summary}. Relatorio completo: ${join(OUT, "relatorio.txt")}`);
  process.exitCode = failed > 0 ? 1 : 0;
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});

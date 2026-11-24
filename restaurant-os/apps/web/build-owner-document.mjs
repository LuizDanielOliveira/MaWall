import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

/**
 * O DOCUMENTO DO APP DO DONO: `dono.html`, segunda entrada do Vite.
 *
 * Ate a v1 o `dono.html` era DERIVADO do `index.html` (mesmo JS do painel,
 * trocando so manifesto, titulo e icone). Na v2 ele e um documento proprio:
 * `apps/web/dono.html` aponta para `src/dono/entry.tsx`, e o Vite o constroi
 * ao lado do `index.html` (`build.rolldownOptions.input` em `vite.config.ts`).
 *
 * COMO E SERVIDO. Sem regra nova: o `Caddyfile` resolve
 * `try_files {path} {path}.html`, o `serve.mjs` faz o mesmo, e o Vite (dev e
 * preview) reescreve `/dono` para `/dono.html` sozinho. A navegacao interna
 * usa parametros (`/dono?aba=...`), nunca subcaminho.
 *
 * O QUE ESTE PLUGIN FAZ, depois que o build escreveu tudo:
 *   1. tira o `<link rel="manifest">` do app do garcom que o VitePWA injeta em
 *      todo HTML (o do dono ja esta no documento);
 *   2. tira o `registerSW.js`: o app do dono registra o MESMO worker sozinho,
 *      depois da partida (`src/dono/boot/sw.ts`), para a pre-carga do painel
 *      nao disputar banda com a primeira tela;
 *   3. confere, e FALHA ALTO se nao bater: mesma CSP e mesmo carimbo de
 *      versao do `index.html`, a entrada do dono presente e o JS de entrada do
 *      painel ausente, sem o catalogo de texto do painel pre-carregado.
 */

export const OWNER_DOCUMENT = "dono.html";
export const OWNER_MANIFEST_HREF = "/dono.webmanifest";
export const OWNER_TITLE = "MaWall Dono";
export const OWNER_TOUCH_ICON_HREF = "/icons/owner-apple-touch-icon.png";

const PANEL_MANIFEST = /\s*<link\b[^>]*\brel="manifest"[^>]*\bhref="\/manifest\.webmanifest"[^>]*>/g;
const REGISTER_SW = /\s*<script\b[^>]*\bsrc="\/registerSW\.js"[^>]*><\/script>/g;
const CSP = /<meta http-equiv="Content-Security-Policy" content="([^"]*)"/;
const BUILT_AT = /<meta name="app-built-at" content="([^"]*)"/;
const COMMIT = /<meta name="app-commit" content="([^"]*)"/;
const MODULE_ENTRY = /<script type="module"[^>]*\bsrc="([^"]+)"/;

function fail(what) {
  throw new Error(`dono.html: ${what}`);
}

/**
 * Limpa e confere o `dono.html` emitido, comparando com o `index.html`.
 *
 * @param {string} ownerHtml dono.html como o build escreveu
 * @param {string} indexHtml index.html como o build escreveu
 * @returns {string}
 */
export function ownerDocumentHtml(ownerHtml, indexHtml) {
  let html = String(ownerHtml).replace(PANEL_MANIFEST, "").replace(REGISTER_SW, "");
  const index = String(indexHtml);

  if (!html.includes(`<link rel="manifest" href="${OWNER_MANIFEST_HREF}"`)) {
    fail("sem o manifesto do dono; o app instalaria com a identidade do garcom.");
  }
  if (/\/manifest\.webmanifest/.test(html)) fail("o manifesto do garcom sobrou.");
  if (/registerSW\.js/.test(html)) fail("o registerSW.js sobrou.");
  if (!html.includes(`<title>${OWNER_TITLE}</title>`)) fail("titulo diferente de MaWall Dono.");
  if (!new RegExp(`name="apple-mobile-web-app-title"[^>]*content="${OWNER_TITLE}"`).test(html)) {
    fail("apple-mobile-web-app-title diferente de MaWall Dono.");
  }
  if (!html.includes(`rel="apple-touch-icon" href="${OWNER_TOUCH_ICON_HREF}"`)) {
    fail("icone da tela inicial do iPhone ausente.");
  }
  if (/Restaurant OS/.test(html)) fail('"Restaurant OS" no documento do dono.');

  const ownerCsp = CSP.exec(html)?.[1];
  const indexCsp = CSP.exec(index)?.[1];
  if (!ownerCsp || ownerCsp !== indexCsp) fail("CSP ausente ou diferente da do painel.");
  for (const [name, pattern] of [["app-built-at", BUILT_AT], ["app-commit", COMMIT]]) {
    const own = pattern.exec(html)?.[1];
    if (own === undefined || own !== pattern.exec(index)?.[1]) {
      fail(`carimbo ${name} ausente ou diferente do painel.`);
    }
  }

  const ownerEntry = MODULE_ENTRY.exec(html)?.[1];
  const panelEntry = MODULE_ENTRY.exec(index)?.[1];
  if (!ownerEntry || !/^\/assets\/dono-[^/]+\.js$/.test(ownerEntry)) {
    fail(`entrada do dono ausente (achei ${ownerEntry ?? "nada"}).`);
  }
  if (!panelEntry || html.includes(panelEntry)) {
    fail("o documento do dono referencia o JS de entrada do painel.");
  }
  if (/\/assets\/pt-BR-[^"/]+\.js/.test(html)) {
    fail("o catalogo de texto do painel esta pre-carregado no documento do dono.");
  }
  return html;
}

/**
 * Roda depois que o build escreveu tudo (`writeBundle`): so o arquivo no
 * disco ja passou por todos os `transformIndexHtml` (CSP, carimbo, PWA).
 */
export function ownerDocumentPlugin() {
  let outDir = "dist";
  return {
    name: "owner-document",
    apply: "build",
    enforce: "post",
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir);
    },
    writeBundle() {
      const owner = readFileSync(join(outDir, OWNER_DOCUMENT), "utf8");
      const index = readFileSync(join(outDir, "index.html"), "utf8");
      writeFileSync(join(outDir, OWNER_DOCUMENT), ownerDocumentHtml(owner, index));
    },
  };
}

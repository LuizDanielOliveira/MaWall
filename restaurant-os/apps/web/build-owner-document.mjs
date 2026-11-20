import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

/**
 * O DOCUMENTO DO APP DO DONO: `dono.html`, irmao do `index.html`.
 *
 * POR QUE EXISTE. Um PWA e identificado pelo manifesto que o documento aponta.
 * O `index.html` aponta para o do app do garcom (`start_url: /waiter`), entao
 * quem abrisse `/dono` e tocasse em "Adicionar a tela inicial" instalaria o
 * app errado. O `dono.html` e o MESMO documento (mesmo JS, mesma CSP, mesmo
 * carimbo de build), trocando so o que identifica o app: manifesto, titulo e
 * icone da tela inicial.
 *
 * COMO E SERVIDO. Sem regra nova: o `Caddyfile` ja resolve
 * `try_files {path} {path}.html`, entao `/dono` entrega `dono.html`; o
 * `serve.mjs` faz o mesmo. A navegacao interna do app usa parametros
 * (`/dono?aba=...`), nunca subcaminho, justamente para toda tela nascer deste
 * documento (ver `src/lib/owner-route.js`).
 *
 * A troca FALHA ALTO: se o `index.html` emitido mudar de forma e uma das
 * quatro marcas sumir, o build quebra aqui, em vez de publicar um `dono.html`
 * que instala o app do garcom sem ninguem perceber.
 */

export const OWNER_DOCUMENT = "dono.html";
export const OWNER_MANIFEST_HREF = "/dono.webmanifest";
export const OWNER_TITLE = "MaWall Dono";
export const OWNER_TOUCH_ICON_HREF = "/icons/owner-apple-touch-icon.png";

const SWAPS = [
  {
    what: 'o <link rel="manifest">',
    pattern: /(<link\b[^>]*\brel="manifest"[^>]*\bhref=")[^"]*(")/,
    replacement: `$1${OWNER_MANIFEST_HREF}$2`,
  },
  {
    what: "o <title>",
    pattern: /<title>[^<]*<\/title>/,
    replacement: `<title>${OWNER_TITLE}</title>`,
  },
  {
    what: 'o <meta name="apple-mobile-web-app-title">',
    pattern:
      /(<meta\b[^>]*\bname="apple-mobile-web-app-title"[^>]*\bcontent=")[^"]*(")/,
    replacement: `$1${OWNER_TITLE}$2`,
  },
  {
    what: 'o <link rel="apple-touch-icon">',
    pattern: /(<link\b[^>]*\brel="apple-touch-icon"[^>]*\bhref=")[^"]*(")/,
    replacement: `$1${OWNER_TOUCH_ICON_HREF}$2`,
  },
];

/**
 * Deriva o `dono.html` do `index.html` ja emitido pelo build.
 *
 * @param {string} indexHtml
 * @returns {string}
 */
export function ownerDocumentHtml(indexHtml) {
  let html = String(indexHtml);
  for (const { what, pattern, replacement } of SWAPS) {
    if (!pattern.test(html)) {
      throw new Error(
        `dono.html: nao achei ${what} no index.html emitido; o app do dono instalaria com a identidade do garcom.`,
      );
    }
    html = html.replace(pattern, replacement);
  }
  return html;
}

/**
 * Grava `dono.html` ao lado do `index.html`, depois que o build escreveu tudo.
 * `writeBundle` e nao `generateBundle`: o `index.html` so esta completo (CSP,
 * carimbo, manifesto injetado pelo PWA) depois de todos os
 * `transformIndexHtml`, e o arquivo no disco e a unica fonte que ja passou por
 * todos eles.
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
      const index = readFileSync(join(outDir, "index.html"), "utf8");
      writeFileSync(join(outDir, OWNER_DOCUMENT), ownerDocumentHtml(index));
    },
  };
}

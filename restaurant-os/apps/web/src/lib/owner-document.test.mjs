import assert from "node:assert/strict";
import { once } from "node:events";
import { existsSync, readFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  OWNER_DOCUMENT,
  OWNER_MANIFEST_HREF,
  OWNER_TITLE,
  OWNER_TOUCH_ICON_HREF,
  ownerDocumentHtml,
} from "../../build-owner-document.mjs";
import { cacheControlFor, createSpaServer } from "../../serve.mjs";

/*
 * O app do dono so e um app PROPRIO no celular se o documento de `/dono`
 * apontar para o manifesto dele. Este contrato prende as tres pontas: o
 * documento derivado, o manifesto e o servidor que entrega um pelo outro.
 */

const webRoot = fileURLToPath(new URL("../../", import.meta.url));
// CRLF normalizado na leitura: a arvore no Windows pode vir em CRLF.
const read = (path) => readFileSync(join(webRoot, path), "utf8").replace(/\r\n/g, "\n");

const EMITTED = `<!doctype html>
<html lang="pt-BR">
  <head>
    <meta name="apple-mobile-web-app-title" content="Restaurant OS" />
    <link rel="icon" href="/favicon.svg" type="image/svg+xml" />
    <link rel="apple-touch-icon" href="/icons/apple-touch-icon.png" />
    <title>Restaurant OS</title>
    <meta name="app-commit" content="abc" />
    <link rel="manifest" href="/manifest.webmanifest">
    <script type="module" crossorigin src="/assets/index-abc.js"></script>
  </head>
  <body><div id="root"></div></body>
</html>
`;

test("o documento do dono troca SO a identidade do app", () => {
  const html = ownerDocumentHtml(EMITTED);
  assert.ok(html.includes(`<link rel="manifest" href="${OWNER_MANIFEST_HREF}">`));
  assert.ok(html.includes(`<title>${OWNER_TITLE}</title>`));
  assert.ok(html.includes(`name="apple-mobile-web-app-title" content="${OWNER_TITLE}"`));
  assert.ok(html.includes(`rel="apple-touch-icon" href="${OWNER_TOUCH_ICON_HREF}"`));
  assert.ok(!html.includes("/manifest.webmanifest"), "o manifesto do garcom nao pode sobrar");

  // Tudo o que nao e identidade fica byte a byte: mesmo JS, mesmo carimbo, mesmo favicon.
  const linhasIguais = (texto) =>
    texto.split("\n").filter((linha) => !/manifest|<title>|apple-mobile-web-app-title|apple-touch-icon/.test(linha));
  assert.deepEqual(linhasIguais(html), linhasIguais(EMITTED));
});

test("a troca falha ALTO quando o index.html emitido perde uma das marcas", () => {
  const semMarca = [
    ["manifest", EMITTED.replace(/\s*<link rel="manifest"[^>]*>/, "")],
    ["title", EMITTED.replace(/<title>[^<]*<\/title>/, "")],
    ["apple-mobile-web-app-title", EMITTED.replace(/\s*<meta name="apple-mobile-web-app-title"[^>]*>/, "")],
    ["apple-touch-icon", EMITTED.replace(/\s*<link rel="apple-touch-icon"[^>]*>/, "")],
  ];
  for (const [marca, html] of semMarca) {
    assert.throws(() => ownerDocumentHtml(html), /dono\.html: nao achei/, marca);
  }
});

test("o index.html de origem ainda tem as marcas que o build nao injeta", () => {
  const source = read("index.html");
  assert.match(source, /<title>[^<]+<\/title>/);
  assert.match(source, /name="apple-mobile-web-app-title"[^>]*content="/);
  assert.match(source, /rel="apple-touch-icon"[^>]*href="/);
});

test("o plugin esta ligado no build e nao mexe no manifesto do garcom", () => {
  const config = read("vite.config.ts");
  assert.match(config, /from '\.\/build-owner-document\.mjs'/);
  assert.match(config, /ownerDocumentPlugin\(\)/);
  assert.match(config, /start_url: '\/waiter'/, "o app do garcom segue com o manifesto dele");
});

test("o manifesto do dono e um app PROPRIO: id, inicio e escopo em /dono", () => {
  const manifest = JSON.parse(read("public/dono.webmanifest"));
  assert.ok(manifest.id === "/dono");
  assert.ok(manifest.start_url === "/dono");
  assert.ok(manifest.scope === "/dono");
  assert.ok(manifest.display === "standalone");
  assert.ok(manifest.name === OWNER_TITLE);
  assert.ok(OWNER_MANIFEST_HREF === "/dono.webmanifest");
  assert.ok(OWNER_DOCUMENT === "dono.html");

  // Sem icone o Android nao oferece instalar; cada arquivo citado tem de existir.
  assert.ok(manifest.icons.length >= 3);
  for (const icon of manifest.icons) {
    assert.ok(existsSync(join(webRoot, "public", icon.src)), `icone ausente: ${icon.src}`);
  }
  assert.ok(manifest.icons.some((icon) => icon.purpose === "maskable"));
  assert.ok(manifest.icons.some((icon) => icon.sizes === "192x192" && icon.type === "image/png"));
  assert.ok(manifest.icons.some((icon) => icon.sizes === "512x512" && icon.type === "image/png"));
  assert.ok(existsSync(join(webRoot, "public", OWNER_TOUCH_ICON_HREF)), "icone da tela inicial do iPhone");
});

test("o manifesto sem hash no nome nunca fica congelado em cache", () => {
  assert.ok(cacheControlFor("/dono.webmanifest") === cacheControlFor("/manifest.webmanifest"));
  assert.match(read("../../Caddyfile"), /header \/dono\.webmanifest Cache-Control "no-cache"/);
});

test("o servidor entrega dono.html em /dono e o index.html no resto", async () => {
  const dist = await mkdtemp(join(tmpdir(), "mawall-dono-"));
  try {
    await writeFile(join(dist, "index.html"), "<!doctype html><title>INDEX</title>");
    await writeFile(join(dist, "dono.html"), "<!doctype html><title>DONO</title>");
    const server = createSpaServer(dist);
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const origin = `http://127.0.0.1:${server.address().port}`;
    try {
      const body = async (path) => {
        const response = await fetch(origin + path);
        return { status: response.status, text: await response.text(), cache: response.headers.get("cache-control"), type: response.headers.get("content-type") };
      };
      const root = await body("/");
      for (const path of ["/dono", "/dono?aba=lojas", "/dono?aviso=abc-1"]) {
        const dono = await body(path);
        assert.ok(dono.status === 200, path);
        assert.ok(dono.text.includes("DONO"), `${path} deveria entregar o documento do dono`);
        assert.ok(dono.cache === root.cache, "mesma politica de cache do index");
        assert.ok(dono.type === root.type, "mesmo tipo do index");
      }
      for (const path of ["/", "/app/orders", "/waiter", "/donos", "/dono/cardapio"]) {
        assert.ok((await body(path)).text.includes("INDEX"), `${path} segue no index.html`);
      }
      assert.ok((await body("/dono.js")).status === 404, "asset ausente nunca vira HTML");
    } finally {
      server.close();
      await once(server, "close");
    }
  } finally {
    await rm(dist, { recursive: true, force: true });
  }
});

test("quando ha build, o dist tem os dois documentos com manifestos diferentes", { skip: !existsSync(join(webRoot, "dist", OWNER_DOCUMENT)) }, () => {
  const index = read("dist/index.html");
  const dono = read(`dist/${OWNER_DOCUMENT}`);
  assert.match(index, /rel="manifest" href="\/manifest\.webmanifest"/);
  assert.match(dono, /rel="manifest" href="\/dono\.webmanifest"/);
  assert.ok(!dono.includes('href="/manifest.webmanifest"'));
  assert.ok(dono.includes(`<title>${OWNER_TITLE}</title>`));
  // O mesmo JS de entrada nos dois: um documento nunca aponta para um bundle que o outro nao tem.
  const entry = (html) => /<script type="module"[^>]*src="([^"]+)"/.exec(html)?.[1];
  assert.ok(entry(index) && entry(index) === entry(dono));
});

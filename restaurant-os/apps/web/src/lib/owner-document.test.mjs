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
 * O app do dono e um app PROPRIO: documento proprio (`dono.html`, entrada
 * `src/dono/entry.tsx`), manifesto proprio e o mesmo servidor entregando um
 * pelo outro. Este contrato prende o documento de origem, a conferencia do
 * documento construido, o manifesto e o servidor.
 */

const webRoot = fileURLToPath(new URL("../../", import.meta.url));
// CRLF normalizado na leitura: a arvore no Windows pode vir em CRLF.
const read = (path) => readFileSync(join(webRoot, path), "utf8").replace(/\r\n/g, "\n");

const CSP_META = `<meta http-equiv="Content-Security-Policy" content="default-src 'self'" />`;
const STAMP =
  '<meta name="app-commit" content="abc" />\n    <meta name="app-built-at" content="2026-11-24T00:00:00.000Z" />';

const INDEX = `<!doctype html>
<html lang="pt-BR">
  <head>
    <title>Restaurant OS</title>
    ${CSP_META}
    ${STAMP}
    <link rel="modulepreload" crossorigin href="/assets/pt-BR-abc.js" />
    <script type="module" crossorigin src="/assets/index-abc.js"></script>
    <link rel="manifest" href="/manifest.webmanifest"><script id="vite-plugin-pwa:register-sw" src="/registerSW.js"></script>
  </head>
  <body><div id="root"></div></body>
</html>
`;

const OWNER = `<!doctype html>
<html lang="pt-BR">
  <head>
    <meta name="apple-mobile-web-app-title" content="MaWall Dono" />
    <link rel="apple-touch-icon" href="/icons/owner-apple-touch-icon.png" />
    <link rel="manifest" href="/dono.webmanifest" />
    <title>MaWall Dono</title>
    ${CSP_META}
    ${STAMP}
    <script type="module" crossorigin src="/assets/dono-xyz.js"></script>
    <link rel="manifest" href="/manifest.webmanifest"><script id="vite-plugin-pwa:register-sw" src="/registerSW.js"></script>
  </head>
  <body><div id="dono-root"></div></body>
</html>
`;

test("o documento do dono sai sem o manifesto do garcom e sem o registerSW", () => {
  const html = ownerDocumentHtml(OWNER, INDEX);
  assert.ok(html.includes(`<link rel="manifest" href="${OWNER_MANIFEST_HREF}"`));
  assert.ok(!html.includes("/manifest.webmanifest"), "o manifesto do garcom nao pode sobrar");
  assert.ok(!html.includes("registerSW.js"), "o app do dono registra o worker depois da partida");
  assert.ok(html.includes('src="/assets/dono-xyz.js"'));
  assert.ok(html.includes(CSP_META), "mesma CSP do painel");
});

test("a conferencia falha ALTO quando o documento do dono foge do contrato", () => {
  const casos = [
    ["CSP diferente", OWNER.replace(CSP_META, CSP_META.replace("'self'", "*"))],
    ["sem CSP", OWNER.replace(CSP_META, "")],
    ["carimbo diferente", OWNER.replace("2026-11-24T00:00:00.000Z", "2026-11-23T00:00:00.000Z")],
    ["JS do painel", OWNER.replace("/assets/dono-xyz.js", "/assets/index-abc.js")],
    ["sem entrada do dono", OWNER.replace(/\s*<script type="module"[^>]*><\/script>/, "")],
    ["catalogo do painel", OWNER.replace("<title>", '<link rel="modulepreload" href="/assets/pt-BR-abc.js" />\n    <title>')],
    ["Restaurant OS", OWNER.replace("<body>", "<body>Restaurant OS")],
    ["sem manifesto do dono", OWNER.replace('<link rel="manifest" href="/dono.webmanifest" />', "")],
    ["titulo", OWNER.replace("<title>MaWall Dono</title>", "<title>Restaurant</title>")],
    ["icone", OWNER.replace(/\s*<link rel="apple-touch-icon"[^>]*>/, "")],
  ];
  for (const [caso, html] of casos) {
    assert.throws(() => ownerDocumentHtml(html, INDEX), /^Error: dono\.html: /, caso);
  }
});

test("o dono.html de origem e uma entrada propria com o documento de iPhone", () => {
  const source = read(OWNER_DOCUMENT);
  const scripts = [...source.matchAll(/<script type="module" src="([^"]+)"/g)].map((match) => match[1]);
  assert.deepEqual(scripts, ["/src/dono/entry.tsx"]);
  assert.ok(!source.includes("main.tsx"));
  assert.match(source, /<script src="\/theme-boot\.js"><\/script>/);
  assert.ok(source.includes(`<link rel="manifest" href="${OWNER_MANIFEST_HREF}" />`));
  assert.ok(source.includes(`<title>${OWNER_TITLE}</title>`));
  assert.match(source, new RegExp(`name="apple-mobile-web-app-title"[^>]*content="${OWNER_TITLE}"`));
  assert.ok(source.includes(`rel="apple-touch-icon" href="${OWNER_TOUCH_ICON_HREF}"`));
  const viewport = /name="viewport"\s+content="([^"]+)"/.exec(source)?.[1] ?? "";
  assert.match(viewport, /viewport-fit=cover/);
  assert.doesNotMatch(viewport, /maximum-scale|user-scalable/, "nunca travar o zoom");
  assert.match(source, /name="apple-mobile-web-app-capable" content="yes"/);
  assert.match(source, /name="apple-mobile-web-app-status-bar-style"\s+content="black-translucent"/);
  // Faixa escura fixa no recorte do topo, nos dois temas (fora de media query).
  assert.match(
    source,
    /\.dn-statusbar\s*\{[^}]*position: fixed;[^}]*height: env\(safe-area-inset-top, 0px\);[^}]*background: #171719;/,
  );
  assert.match(source, /<div class="dn-statusbar" aria-hidden="true"><\/div>/);
  // Abertura com o background_color do manifesto e a marca, nunca "Restaurant OS".
  const manifest = JSON.parse(read("public/dono.webmanifest"));
  assert.ok(source.includes(`--dn-boot-canvas: ${manifest.background_color}`));
  assert.match(source, /<span>MaWall Dono<\/span>/);
  assert.ok(!source.includes("Restaurant OS"));
});

test("o build tem as duas entradas e o plugin, e o garcom segue com o manifesto dele", () => {
  const config = read("vite.config.ts");
  assert.match(config, /from '\.\/build-owner-document\.mjs'/);
  assert.match(config, /ownerDocumentPlugin\(\)/);
  assert.match(config, /dono: fileURLToPath\(new URL\('\.\/dono\.html', import\.meta\.url\)\)/);
  assert.match(config, /index: fileURLToPath\(new URL\('\.\/index\.html', import\.meta\.url\)\)/);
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
  const png = (size, purpose) =>
    manifest.icons.some((icon) => icon.sizes === size && icon.type === "image/png" && icon.purpose === purpose);
  assert.ok(png("192x192", "any") && png("512x512", "any") && png("512x512", "maskable"));
  for (const icon of manifest.icons.filter((item) => item.type === "image/png")) {
    const bytes = readFileSync(join(webRoot, "public", icon.src));
    const [width, height] = icon.sizes.split("x").map(Number);
    assert.ok(bytes.readUInt32BE(16) === width && bytes.readUInt32BE(20) === height, `dimensao real de ${icon.src}`);
  }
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

const builtOwner =
  existsSync(join(webRoot, "dist", OWNER_DOCUMENT)) &&
  read(`dist/${OWNER_DOCUMENT}`).includes("/assets/dono-");

test("quando ha build, os dois documentos tem entradas, manifestos e workers proprios", { skip: !builtOwner }, () => {
  const index = read("dist/index.html");
  const dono = read(`dist/${OWNER_DOCUMENT}`);
  assert.match(index, /rel="manifest" href="\/manifest\.webmanifest"/);
  assert.match(dono, /rel="manifest" href="\/dono\.webmanifest"/);
  assert.ok(!dono.includes('href="/manifest.webmanifest"'));
  assert.ok(!dono.includes("registerSW.js"));
  assert.ok(dono.includes(`<title>${OWNER_TITLE}</title>`));
  const entry = (html) => /<script type="module"[^>]*src="([^"]+)"/.exec(html)?.[1];
  assert.match(entry(index), /^\/assets\/index-/);
  assert.match(entry(dono), /^\/assets\/dono-/);
  assert.ok(!dono.includes(entry(index)), "o dono nunca referencia o JS de entrada do painel");
  const csp = (html) => /http-equiv="Content-Security-Policy" content="([^"]+)"/.exec(html)?.[1];
  assert.ok(csp(dono) && csp(dono) === csp(index), "mesma CSP");
});

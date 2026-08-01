import assert from "node:assert/strict";
import { once } from "node:events";
import test from "node:test";

import {
  SECURITY_HEADERS,
  cacheControlFor,
  createSpaServer,
  resolveRequestPath,
} from "../../serve.mjs";

/**
 * Cabecalhos de seguranca da ORIGEM do frontend (achado B2 da auditoria).
 *
 * A CSP do build vem por <meta>, e `frame-ancestors` NAO funciona em meta tag.
 * Com cookies SameSite=None em producao, a ausencia de protecao contra
 * enquadramento permitia UI redress sobre a interface autenticada. Estes testes
 * travam o contrato do servidor que passou a emitir esses cabecalhos.
 */

const dist = new URL("../../dist/", import.meta.url);
const distPath = decodeURIComponent(dist.pathname).replace(/^\/([A-Za-z]:)/, "$1");

async function withServer(run) {
  const server = createSpaServer(distPath);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address();
  try {
    return await run(`http://127.0.0.1:${port}`);
  } finally {
    server.close();
    await once(server, "close");
  }
}

test("declara os cabecalhos que a meta tag nao consegue emitir", () => {
  // frame-ancestors so vale como cabecalho: e a razao de este servidor existir.
  assert.equal(SECURITY_HEADERS["X-Frame-Options"], "DENY");
  assert.match(SECURITY_HEADERS["Content-Security-Policy"], /frame-ancestors 'none'/);
  assert.equal(SECURITY_HEADERS["X-Content-Type-Options"], "nosniff");
  assert.match(SECURITY_HEADERS["Strict-Transport-Security"], /max-age=31536000/);
  assert.match(SECURITY_HEADERS["Strict-Transport-Security"], /includeSubDomains/);
  // O que precisa continuar valendo e "o caminho nunca sai daqui", nao a
  // string exata. `strict-origin-when-cross-origin` entrega so a origem em
  // cross-origin e nada em rebaixamento para HTTP; `no-referrer` tambem
  // satisfaz. `unsafe-url` e `origin-when-cross-origin` NAO — o primeiro manda
  // o caminho inteiro, o segundo continua mandando em conexao rebaixada.
  assert.match(
    SECURITY_HEADERS["Referrer-Policy"],
    /^(no-referrer|strict-origin|strict-origin-when-cross-origin|same-origin)$/,
  );
  assert.match(SECURITY_HEADERS["Permissions-Policy"], /camera=\(\)/);
});

test("recusa a travessia que sobrevive a normalizacao da URL", () => {
  // O parser de URL ja colapsa segmentos `..` literais: `/../package.json` vira
  // `/package.json` antes de chegar aqui, e portanto NAO e travessia. O que o
  // parser nao desfaz e a forma percent-encoded — e e essa que precisa ser
  // recusada depois do decode, que e exatamente o que resolveRequestPath faz.
  for (const encoded of [
    "/%2e%2e%2fpackage.json",
    "/..%2f..%2fpackage.json",
    "/assets/%2e%2e%2f%2e%2e%2fpnpm-lock.yaml",
  ]) {
    const pathname = new URL(encoded, "http://localhost").pathname;
    assert.equal(
      resolveRequestPath(pathname, "/srv/dist"),
      null,
      `deveria recusar: ${encoded}`,
    );
  }

  // Contraprova: o que normaliza para dentro do diretorio continua servido.
  for (const benigno of ["/", "/index.html", "/../index.html", "/assets/app.js"]) {
    const pathname = new URL(benigno, "http://localhost").pathname;
    assert.notEqual(
      resolveRequestPath(pathname, "/srv/dist"),
      null,
      `nao deveria recusar: ${benigno}`,
    );
  }
});

test("o HTML de entrada nunca e cacheado; asset com hash e imutavel", () => {
  assert.equal(cacheControlFor(".html", "/index.html"), "no-store");
  assert.equal(cacheControlFor(".js", "/sw.js"), "no-cache");
  assert.match(cacheControlFor(".js", "/assets/index-abc123.js"), /immutable/);
  assert.match(cacheControlFor(".css", "/assets/main-abc.css"), /immutable/);
});

test("toda resposta real carrega os cabecalhos de seguranca", async (t) => {
  await withServer(async (base) => {
    const index = await fetch(`${base}/`);
    if (index.status === 500) {
      t.skip("dist ausente — rode `vite build` antes deste contrato");
      return;
    }
    assert.equal(index.status, 200);
    assert.equal(index.headers.get("x-frame-options"), "DENY");
    assert.equal(index.headers.get("x-content-type-options"), "nosniff");
    assert.match(index.headers.get("content-security-policy") ?? "", /frame-ancestors/);
    assert.equal(index.headers.get("cache-control"), "no-store");
    assert.match(index.headers.get("content-type") ?? "", /text\/html/);

    // Rota do SPA desconhecida cai no index (roteamento no cliente).
    const spaRoute = await fetch(`${base}/app/floor`);
    assert.equal(spaRoute.status, 200);
    assert.match(spaRoute.headers.get("content-type") ?? "", /text\/html/);
    assert.equal(spaRoute.headers.get("x-frame-options"), "DENY");

    // Asset ausente NAO pode cair no index: devolver HTML com content-type de
    // JS quebraria o carregamento de chunk em silencio.
    const missingAsset = await fetch(`${base}/assets/nao-existe-abc.js`);
    assert.equal(missingAsset.status, 404);

    // Travessia responde 400, como o gate de qualidade ja afirma.
    const traversal = await fetch(`${base}/%2e%2e%2fpackage.json`);
    assert.equal(traversal.status, 400);

    // Metodo de escrita nao existe num servidor de estatico.
    const write = await fetch(`${base}/`, { method: "POST" });
    assert.equal(write.status, 405);
    assert.equal(write.headers.get("x-frame-options"), "DENY");
  });
});

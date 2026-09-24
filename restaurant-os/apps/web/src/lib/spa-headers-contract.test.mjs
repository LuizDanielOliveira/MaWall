import assert from "node:assert/strict";
import { once } from "node:events";
import {
  mkdtemp,
  readFile as bytesDoArquivoAsync,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import {
  SECURITY_HEADERS,
  cacheControlFor,
  createSpaServer,
  resolveRequestPath,
} from "../../serve.mjs";

/*
 * CRLF NORMALIZADO NA LEITURA (29/08/2026). A arvore no Windows vem em CRLF
 * e os recortes deste contrato (indexOf/slice/regex com \n) sao escritos em
 * LF: sem isto ele reprova nesta maquina e passa no CI — o falso vermelho que
 * ensina a ignorar o CI. Mesma cura de
 * `platform-provisioning-contract.test.mjs`; nenhuma assercao muda.
 */
const readFile = async (alvo, opcoes) => {
  const bruto = await bytesDoArquivoAsync(alvo, opcoes);
  return typeof bruto === "string" ? bruto.replace(/\r\n/g, "\n") : bruto;
};

/**
 * Cabecalhos de seguranca da ORIGEM do frontend (achado B2 da auditoria).
 *
 * A CSP do build vem por <meta>, e `frame-ancestors` NAO funciona em meta tag.
 * Com cookies SameSite=None em producao, a ausencia de protecao contra
 * enquadramento permitia UI redress sobre a interface autenticada. Estes testes
 * travam o contrato do servidor que passou a emitir esses cabecalhos.
 */

const dist = new URL("../../dist/", import.meta.url);
const distPath = decodeURIComponent(dist.pathname).replace(
  /^\/([A-Za-z]:)/,
  "$1",
);

async function withServer(run, distribution = distPath) {
  const server = createSpaServer(distribution);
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

const VERSION_MANIFEST = Object.freeze({
  service: "restaurant-os-web",
  commit: "0123456789abcdef0123456789abcdef01234567",
  builtAt: "2026-08-12T00:00:00.000Z",
  configFingerprint: "sha256:0123456789abcdef",
});

async function withTemporaryDist(run) {
  const distribution = await mkdtemp(join(tmpdir(), "web-health-contract-"));
  await writeFile(
    join(distribution, "index.html"),
    "<!doctype html><title>SPA fallback</title>",
  );
  try {
    return await run(distribution);
  } finally {
    await rm(distribution, { recursive: true, force: true });
  }
}

test("declara os cabecalhos que a meta tag nao consegue emitir", () => {
  // frame-ancestors so vale como cabecalho: e a razao de este servidor existir.
  assert.equal(SECURITY_HEADERS["X-Frame-Options"], "DENY");
  assert.match(
    SECURITY_HEADERS["Content-Security-Policy"],
    /frame-ancestors 'none'/,
  );
  // `form-action` NAO cai em `default-src`: nao declarar equivale a permitir
  // qualquer destino de <form>. A <meta> do build ja declara, mas <meta> so
  // existe no HTML — /robots.txt, /version.json e todo 404 saiam sem nada.
  // Alerta ZAP 10055-13 (Medium) do baseline de 02/09/2026; ver
  // docs/security/zap-triage.md.
  assert.match(
    SECURITY_HEADERS["Content-Security-Policy"],
    /form-action 'self'/,
  );
  // So diretivas SEM fallback podem entrar neste cabecalho: as duas politicas
  // se somam por INTERSECAO, e um `default-src`/`script-src` aqui cortaria o
  // https://api.mapbox.com que a <meta> libera.
  assert.doesNotMatch(
    SECURITY_HEADERS["Content-Security-Policy"],
    /(?:^|;)\s*(?:default|script|style|img|connect|font|media|object|worker|manifest)-src/,
  );
  assert.equal(SECURITY_HEADERS["X-Content-Type-Options"], "nosniff");
  assert.match(
    SECURITY_HEADERS["Strict-Transport-Security"],
    /max-age=31536000/,
  );
  assert.match(
    SECURITY_HEADERS["Strict-Transport-Security"],
    /includeSubDomains/,
  );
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
  for (const benigno of [
    "/",
    "/index.html",
    "/../index.html",
    "/assets/app.js",
  ]) {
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
  for (const script of ["/registerSW.js", "/push-sw.js", "/theme-boot.js"]) {
    assert.equal(cacheControlFor(".js", script), "no-cache");
  }
  assert.match(cacheControlFor(".js", "/assets/index-abc123.js"), /immutable/);
  assert.match(cacheControlFor(".css", "/assets/main-abc.css"), /immutable/);
  // O robots.txt nao tem hash no nome: `immutable` por um ano congelaria a
  // politica de indexacao ate o cache expirar. Alerta ZAP 10049-3 do baseline
  // de 02/09/2026; ver docs/security/zap-triage.md.
  assert.equal(cacheControlFor(".txt", "/robots.txt"), "public, max-age=3600");
});

test("o painel publica um robots.txt de verdade, e ele proibe indexacao", async () => {
  // O ZAP mediu `/robots.txt` na origem publicada e recebeu o HTML do painel
  // com 200 (alertas 10109, 10027 e 10055-12 nesse URI, evidencia
  // `<script src="/theme-boot.js">`): o arquivo nunca existiu e o fallback do
  // SPA respondia por ele. Origem administrativa nao tem conteudo publico.
  const robots = await readFile(
    new URL("../../public/robots.txt", import.meta.url),
    "utf8",
  );
  assert.match(robots, /^User-agent: \*$/m);
  assert.match(robots, /^Disallow: \/$/m);
});

test("toda resposta real carrega os cabecalhos de seguranca", async (t) => {
  await withServer(async (base) => {
    const index = await fetch(`${base}/`);
    if (index.status === 500) {
      assert.notEqual(process.env.WEB_ARTIFACT_REQUIRED, "1", "dist obrigatorio ausente");
      t.skip("dist ausente — rode `vite build` antes deste contrato");
      return;
    }
    assert.equal(index.status, 200);
    assert.equal(index.headers.get("x-frame-options"), "DENY");
    assert.equal(index.headers.get("x-content-type-options"), "nosniff");
    assert.match(
      index.headers.get("content-security-policy") ?? "",
      /frame-ancestors/,
    );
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

/*
 * O CASO QUE A PRODUCAO ERRAVA — nao depende de `dist` construido, entao roda
 * sempre (o contrato acima pula quando `dist` falta, e um contrato que pula e
 * um contrato que nao afirma).
 *
 * O baseline ZAP de 02/09/2026 (run 33600973930) pediu `/robots.txt` e
 * `/sitemap.xml` a origem publicada e recebeu 200 com o HTML do painel:
 * evidencia `<script src="/theme-boot.js">` no alerta 10109 e a `<meta>` de CSP
 * no 10055-12, os dois nesses URIs. Nenhum dos dois arquivos existia — o
 * `try_files` do Caddy terminava em /index.html para QUALQUER caminho.
 */
test("caminho com extensao que nao existe e 404, nunca o HTML do painel", async () => {
  await withTemporaryDist(async (distribution) => {
    await withServer(async (base) => {
      // Rota do SPA (sem ponto) continua caindo no index: e o que faz o F5 em
      // rota funda funcionar.
      const rota = await fetch(`${base}/app/floor`);
      assert.equal(rota.status, 200);
      assert.match(rota.headers.get("content-type") ?? "", /text\/html/);
      assert.equal(rota.headers.get("cache-control"), "no-store");

      for (const ausente of [
        "/robots.txt",
        "/sitemap.xml",
        "/assets/nao-existe-abc.js",
      ]) {
        const resposta = await fetch(`${base}${ausente}`);
        assert.equal(resposta.status, 404, ausente);
        // 404 tambem nao pode congelar: o proximo build pode publicar o
        // caminho, e a heuristica liberal do intermediario e de um ano.
        assert.equal(
          resposta.headers.get("cache-control"),
          "no-store",
          ausente,
        );
        assert.doesNotMatch(
          resposta.headers.get("content-type") ?? "",
          /text\/html/,
          ausente,
        );
      }
    }, distribution);
  });
});

test("healthz prova o manifesto local sem cair no fallback do SPA", async () => {
  await withTemporaryDist(async (distribution) => {
    await writeFile(
      join(distribution, "version.json"),
      `${JSON.stringify(VERSION_MANIFEST, null, 2)}\n`,
      "utf8",
    );

    await withServer(async (base) => {
      const health = await fetch(`${base}/healthz`);
      assert.equal(health.status, 200);
      assert.match(
        health.headers.get("content-type") ?? "",
        /^application\/json\b/,
      );
      assert.equal(health.headers.get("cache-control"), "no-store");
      assert.equal(health.headers.get("x-frame-options"), "DENY");
      assert.deepEqual(await health.json(), VERSION_MANIFEST);

      const head = await fetch(`${base}/healthz`, { method: "HEAD" });
      assert.equal(head.status, 200);
      assert.match(
        head.headers.get("content-type") ?? "",
        /^application\/json\b/,
      );
      assert.equal(head.headers.get("cache-control"), "no-store");
      assert.equal(await head.text(), "");
    }, distribution);
  });
});

test("recovery serves the current public shell without cookies or writes", async () => {
  await withTemporaryDist(async distribution => {
    await withServer(async base => {
      for (const method of ["GET", "HEAD"]) {
        const response = await fetch(`${base}/api/app-recovery?returnTo=%2Fapp%2Fcash`, { method, headers: { Cookie: "session=keep-me" } });
        assert.equal(response.status, 200);
        assert.equal(response.headers.get("cache-control"), "no-store");
        assert.match(response.headers.get("content-type"), /text\/html/);
        assert.equal(response.headers.get("set-cookie"), null);
        assert.equal(await response.text(), method === "GET" ? "<!doctype html><title>SPA fallback</title>" : "");
      }
      for (const method of ["POST", "PUT", "DELETE"]) {
        const response = await fetch(`${base}/api/app-recovery`, { method });
        assert.equal(response.status, 405);
        assert.equal(response.headers.get("allow"), "GET, HEAD");
      }
    }, distribution);
  });
  const caddy = await readFile(new URL("../../../../Caddyfile", import.meta.url), "utf8");
  assert.match(caddy, /handle \/api\/app-recovery \{/);
  assert.match(caddy, /@recovery_not_read not method GET HEAD/);
  assert.match(caddy, /@session_backend path \/api \/api\/\* \/socket\.io \/socket\.io\/\*/);
});

test("healthz falha fechado quando version.json esta ausente ou malformado", async () => {
  await withTemporaryDist(async (distribution) => {
    await withServer(async (base) => {
      const missing = await fetch(`${base}/healthz`);
      assert.equal(missing.status, 503);
      assert.match(
        missing.headers.get("content-type") ?? "",
        /^application\/json\b/,
      );
      assert.equal(missing.headers.get("cache-control"), "no-store");
      assert.deepEqual(await missing.json(), {
        status: "unavailable",
        reason: "version_manifest_unreadable",
      });

      await writeFile(
        join(distribution, "version.json"),
        "<html>proxy error</html>",
        "utf8",
      );
      const malformed = await fetch(`${base}/healthz`);
      assert.equal(malformed.status, 503);
      assert.deepEqual(await malformed.json(), {
        status: "unavailable",
        reason: "version_manifest_unreadable",
      });

      for (const invalidManifest of [
        {},
        { ...VERSION_MANIFEST, service: "restaurant-os-menu" },
        { ...VERSION_MANIFEST, commit: null },
        { ...VERSION_MANIFEST, commit: "01234567" },
        { ...VERSION_MANIFEST, commit: [VERSION_MANIFEST.commit] },
        { ...VERSION_MANIFEST, builtAt: "2026-99-99T00:00:00.000Z" },
        { ...VERSION_MANIFEST, configFingerprint: "sha256:curto" },
        {
          ...VERSION_MANIFEST,
          configFingerprint: [VERSION_MANIFEST.configFingerprint],
        },
        { ...VERSION_MANIFEST, secret: "nao pode ampliar o contrato" },
      ]) {
        await writeFile(
          join(distribution, "version.json"),
          `${JSON.stringify(invalidManifest)}\n`,
          "utf8",
        );
        const invalid = await fetch(`${base}/healthz`);
        assert.equal(invalid.status, 503, JSON.stringify(invalidManifest));
        assert.equal(invalid.headers.get("cache-control"), "no-store");
        assert.deepEqual(await invalid.json(), {
          status: "unavailable",
          reason: "version_manifest_unreadable",
        });
      }

      const incompleteHead = await fetch(`${base}/healthz`, { method: "HEAD" });
      assert.equal(incompleteHead.status, 503);
      assert.equal(incompleteHead.headers.get("cache-control"), "no-store");
      assert.equal(await incompleteHead.text(), "");
    }, distribution);
  });
});

test("version e alias no-store de version.json, inclusive em HEAD", async () => {
  await withTemporaryDist(async (distribution) => {
    await writeFile(
      join(distribution, "version.json"),
      JSON.stringify(VERSION_MANIFEST),
      "utf8",
    );

    await withServer(async (base) => {
      for (const pathname of ["/version", "/version.json"]) {
        const response = await fetch(`${base}${pathname}`);
        assert.equal(response.status, 200, pathname);
        assert.match(
          response.headers.get("content-type") ?? "",
          /^application\/json\b/,
        );
        assert.equal(response.headers.get("cache-control"), "no-store");
        assert.deepEqual(await response.json(), VERSION_MANIFEST);
      }

      const head = await fetch(`${base}/version`, { method: "HEAD" });
      assert.equal(head.status, 200);
      assert.equal(head.headers.get("cache-control"), "no-store");
      assert.equal(await head.text(), "");
    }, distribution);
  });
});

test("Caddy reserva healthz e version antes do proxy e do fallback do SPA", async () => {
  const caddy = await readFile(
    new URL("../../../../Caddyfile", import.meta.url),
    "utf8",
  );
  const health = caddy.indexOf("handle /healthz {");
  const version = caddy.indexOf("handle /version {");
  const versionJson = caddy.indexOf("handle /version.json {");
  const proxy = caddy.indexOf("handle @session_backend {");
  const spa = caddy.lastIndexOf("handle {");

  assert.ok(health >= 0, "Caddy precisa de /healthz proprio");
  assert.ok(version >= 0, "Caddy precisa do alias /version");
  assert.ok(
    versionJson >= 0,
    "Caddy precisa reservar /version.json fora do SPA",
  );
  assert.ok(
    health < proxy && version < proxy,
    "endpoints locais nao podem passar pelo proxy",
  );
  assert.ok(
    health < spa && version < spa && versionJson < spa,
    "endpoints locais nao podem cair no SPA",
  );
  // O Caddy e quem serve em PRODUCAO: a mesma CSP do serve.mjs, incluindo o
  // `form-action` do alerta ZAP 10055-13, precisa sair dos DOIS blocos de
  // cabecalho (o principal e o `handle_errors 503`).
  assert.equal(
    [
      ...caddy.matchAll(
        /Content-Security-Policy "frame-ancestors 'none'; form-action 'self'"/g,
      ),
    ].length,
    2,
  );
  // PARIDADE COM O serve.mjs — caminho com extensao que nao existe e 404, nao
  // o HTML do painel. Ate 03/09/2026 so o servidor local cumpria isso; o Caddy
  // terminava `try_files` em /index.html para QUALQUER caminho, e o baseline
  // ZAP de 02/09/2026 mediu o resultado em producao: `/robots.txt` e
  // `/sitemap.xml` responderam 200 com o HTML (alertas 10109, 10027 e 10055-12
  // nesses URIs) e sem Cache-Control (10049-3, heuristica liberal de um ano).
  // O recorte vai ate a chave que fecha o matcher NOMEADO (a que esta sozinha
  // na linha): `{path}` tem uma chave no meio e cortaria o bloco antes da hora.
  const semArquivo = /@arquivo_ausente\s*\{\n([\s\S]*?)\n\s*\}\n/.exec(
    caddy,
  )?.[1];
  assert.ok(
    semArquivo,
    "Caddy precisa nomear o caminho com extensao que nao existe",
  );
  assert.match(semArquivo, /path_regexp\s+\\\.\[\^\.\/\]\+\$/);
  assert.match(semArquivo, /not\s+file\s+\{path\}/);
  assert.match(
    caddy,
    /respond @arquivo_ausente 404/,
    "o caminho ausente com extensao precisa responder 404",
  );
  assert.match(caddy, /header @arquivo_ausente Cache-Control "no-store"/);
  // O bloco precisa estar dentro de um `route`: solto, o Caddy reordena e
  // `try_files` roda ANTES de qualquer `handle` — a regra existiria no arquivo
  // e nao no efeito, que e o pior desfecho possivel.
  const rota = caddy.lastIndexOf("route {");
  assert.ok(
    rota >= 0 &&
      rota < caddy.indexOf("@arquivo_ausente") &&
      caddy.indexOf("@arquivo_ausente") <
        caddy.lastIndexOf("try_files {path} {path}.html"),
    "o 404 de arquivo ausente precisa vir antes do try_files, dentro de route",
  );
  // Sem hash no nome e fora do @spa: o robots.txt precisa de politica propria,
  // senao um intermediario assume a heuristica liberal de um ano.
  assert.match(caddy, /header \/robots\.txt Cache-Control "public, max-age=/);
  assert.match(caddy, /rewrite \* \/version\.json/);
  assert.match(caddy, /fromJson \(readFile "version\.json"\)/);
  assert.match(caddy, /kindIs "map"/);
  assert.match(caddy, /\^\[0-9a-f\]\{40\}\$/);
  assert.match(caddy, /mustToDate "2006-01-02T15:04:05\.000Z"/);
  assert.match(caddy, /regexMatch "\^sha256:/);
  assert.match(caddy, /@healthz_not_read not method GET HEAD/);
  assert.match(caddy, /version_manifest_unreadable/);
  assert.match(caddy, /respond[^\n]*503/);
});

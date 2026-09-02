import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const dist = join(process.cwd(), "apps", "web", "dist");
const html = readFileSync(join(dist, "index.html"), "utf8");
const cspTag = html.match(
  /<meta\b[^>]*http-equiv="Content-Security-Policy"[^>]*>/i,
)?.[0];
const csp = cspTag?.match(/\bcontent="([^"]+)"/i)?.[1];
if (!csp) fail("Production index has no Content-Security-Policy meta tag.");
const required = [
  "default-src 'self'",
  "script-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
];
for (const directive of required) {
  if (!csp.includes(directive)) fail(`CSP is missing: ${directive}`);
}
// `'wasm-unsafe-eval'` e removido ANTES da checagem, de proposito. Ele nao e um
// parente fraco do `'unsafe-eval'`: libera apenas compilar WebAssembly e mantem
// eval()/new Function() sobre string proibidos — o vetor de XSS continua
// fechado. O mapbox-gl v3 (Standard style) precisa dele para decodificar os
// modelos 3D. Fazer o strip explicito evita que a permissao dependa de um
// detalhe do regex ("'unsafe-eval'" exige a aspa de abertura) e deixa claro que
// a excecao foi decidida, nao herdada por acidente.
const scriptSrcUnderTest = csp.replaceAll("'wasm-unsafe-eval'", "");
if (
  /script-src[^;]*(?:'unsafe-inline'|'unsafe-eval'|\*)/.test(scriptSrcUnderTest)
) {
  fail("script-src permits inline/eval/wildcard execution.");
}

const maps = walk(dist).filter((file) => file.endsWith(".map"));
if (maps.length > 0) fail(`Production source maps found: ${maps.join(", ")}`);

const indexScripts = [...html.matchAll(/<script\b[^>]*>/gi)].map(
  (match) => match[0],
);
if (indexScripts.some((tag) => !/\bsrc=/.test(tag))) {
  fail("Production index contains an inline script.");
}

// A CSP em <meta> NAO consegue emitir `frame-ancestors` (a diretiva e ignorada
// por especificacao quando entregue assim). Com cookies SameSite=None, isso
// deixava a origem do frontend aberta a UI redress. A protecao vem do servidor
// estatico, entao o gate precisa verificar o servidor — nao so o HTML.
const serve = readFileSync(
  join(process.cwd(), "apps", "web", "serve.mjs"),
  "utf8",
);
const requiredHeaders = [
  ["X-Frame-Options", /DENY/],
  ["Content-Security-Policy", /frame-ancestors 'none'/],
  // Duas linhas para o MESMO cabecalho de proposito: cada uma nomeia a
  // diretiva que precisa estar la, sem congelar ordem nem string exata.
  // `form-action` nao cai em `default-src` — nao declarar equivale a permitir
  // qualquer destino de <form> — e a <meta> do build, que ja o declara, so
  // existe no HTML. Alerta ZAP 10055-13 (Medium) do baseline de 02/09/2026;
  // ver docs/security/zap-triage.md.
  ["Content-Security-Policy", /form-action 'self'/],
  ["X-Content-Type-Options", /nosniff/],
  ["Strict-Transport-Security", /max-age=31536000/],
  // Politicas que nunca deixam o CAMINHO sair da origem. `no-referrer` e a mais
  // estrita; `strict-origin-when-cross-origin` entrega apenas a origem em
  // cross-origin e omite tudo em rebaixamento para HTTP — necessario porque o
  // Mapbox valida token restrito por URL lendo o `Referer`. `unsafe-url` e
  // `origin-when-cross-origin` continuam reprovando.
  [
    "Referrer-Policy",
    /^(no-referrer|strict-origin|strict-origin-when-cross-origin|same-origin)$/,
  ],
  ["Permissions-Policy", /camera=\(\)/],
];
for (const [header, value] of requiredHeaders) {
  // A aspa de abertura e capturada para casar a de fechamento: valores de CSP
  // contem aspas simples internas ("frame-ancestors 'none'"), e um padrao
  // ingenuo pararia no meio do valor.
  const declared = new RegExp(
    `['"]${header}['"]\\s*:\\s*(['"])((?:(?!\\1).)*)\\1`,
  ).exec(serve);
  if (!declared) fail(`SPA server does not declare ${header}.`);
  if (!value.test(declared[2])) {
    fail(
      `SPA server declares ${header} as "${declared[2]}", which does not satisfy ${value}.`,
    );
  }
}

// QUEM SERVE EM PRODUCAO E O CADDY, nao o serve.mjs. O Railpack detecta o web
// como site estatico e entrega uma imagem sem Node — duas tentativas de subir o
// serve.mjs la falharam com `corepack: command not found`. O `Caddyfile` da raiz
// substitui o template do Railpack e e ele que emite os cabecalhos na origem
// publicada. Verificar so o serve.mjs deixaria de novo o gate verde com a
// producao descoberta, que foi exatamente como o achado B2 sobreviveu.
const caddyfile = readFileSync(join(process.cwd(), "Caddyfile"), "utf8");
for (const [header, value] of requiredHeaders) {
  const declared = new RegExp(`^\\s*${header}\\s+"([^"]*)"`, "m").exec(
    caddyfile,
  );
  if (!declared)
    fail(`Caddyfile (servidor de producao) does not declare ${header}.`);
  if (!value.test(declared[1])) {
    fail(
      `Caddyfile declares ${header} as "${declared[1]}", which does not satisfy ${value}.`,
    );
  }
}
// O SPA precisa cair no index.html, senao rota funda vira 404 no F5.
if (!/try_files\s+.*\/index\.html/.test(caddyfile)) {
  fail(
    "Caddyfile does not fall back to /index.html; deep links would 404 on reload.",
  );
}
// `up.railway.app` consta na Public Suffix List: dois servicos Railway sao
// sites diferentes, e Safari/iOS bloqueia o cookie de autenticacao da API como
// terceiro. O Caddy precisa tornar HTTP e o handshake Socket.IO first-party.
const sensitiveApiHeaders = /header\s+@sensitive_api_path\s*\{([^}]*)\}/s.exec(
  caddyfile,
)?.[1];
if (
  !/@session_backend\s+path\s+\/api\s+\/api\/\*\s+\/socket\.io\s+\/socket\.io\/\*/.test(
    caddyfile,
  ) ||
  !/@sensitive_api_path\s+path_regexp\s+sensitive_api\s+\^\/api\/public\/v1\/s\/\[\^\/\]\+\/t\/\[\^\/\]\+/.test(
    caddyfile,
  ) ||
  !/log_skip\s+@sensitive_api_path/.test(caddyfile) ||
  !sensitiveApiHeaders?.match(/Cache-Control\s+"no-store"/) ||
  !sensitiveApiHeaders.match(/Referrer-Policy\s+"no-referrer"/) ||
  !sensitiveApiHeaders.match(/X-Robots-Tag\s+"noindex, nofollow, noarchive"/) ||
  /log_skip\s+@session_backend/.test(caddyfile) ||
  !/handle\s+@session_backend\s*\{\s*reverse_proxy\s+\{\$API_PROXY_UPSTREAM\}/s.test(
    caddyfile,
  )
) {
  fail(
    "Caddyfile does not proxy /api and /socket.io through the first-party web origin.",
  );
}

// Headers de credencial sao mascarados pelo Caddy; query strings exigem uma
// policy explicita. Convites antigos ainda chegam como `?token=...`, portanto
// conferir somente a rota bearer de acompanhamento deixaria esse segredo no
// access log antes de o SPA removê-lo da barra.
const accessLogQueryPolicy =
  /format\s+filter\s*\{[\s\S]*?request>uri\s+query\s*\{([\s\S]*?)\}[\s\S]*?wrap\s+json[\s\S]*?\}/.exec(
    caddyfile,
  )?.[1];
for (const secretQuery of [
  "token",
  "secret",
  "code",
  "access_token",
  "refresh_token",
  "api_key",
  "signature",
  "client_secret",
  "password",
]) {
  if (
    !accessLogQueryPolicy?.match(new RegExp(`\\bdelete\\s+${secretQuery}\\b`))
  ) {
    fail(
      `Caddyfile access log does not redact query parameter ${secretQuery}.`,
    );
  }
}

// Caddy mascara apenas credenciais HTTP padrao. As chaves e assinaturas
// customizadas precisam sumir do mapa de headers antes de o JSON ser emitido.
// Os nomes abaixo sao a forma MIME canonica produzida por net/http.
for (const secretHeader of [
  "X-Api-Key",
  "X-Csrf-Token",
  "X-Ifood-Signature",
  "X-Restaurant-Os-Signature",
]) {
  const path = secretHeader.replaceAll("-", "\\-");
  if (!new RegExp(`request>headers>${path}\\s+delete\\b`).test(caddyfile)) {
    fail(
      `Caddyfile access log does not redact request header ${secretHeader}.`,
    );
  }
}

// Railway entrega o IP canonico em X-Real-IP e conecta ao container por faixas
// privadas/CGNAT. O proxy precisa reduzir a cadeia a UM XFF confiavel; do
// contrario uma cadeia herdada pode atribuir rate limit e auditoria ao edge.
if (
  !/trusted_proxies\s+static\s+private_ranges\s+100\.64\.0\.0\/10/.test(
    caddyfile,
  ) ||
  !/trusted_proxies_strict/.test(caddyfile) ||
  !/client_ip_headers\s+X-Real-IP/i.test(caddyfile) ||
  !/header_up\s+X-Forwarded-For\s+\{client_ip\}/i.test(caddyfile) ||
  !/header_up\s+X-Real-IP\s+\{client_ip\}/i.test(caddyfile)
) {
  fail(
    "Caddyfile does not preserve Railway's canonical client IP for API rate limits and audit.",
  );
}

const webManifest = JSON.parse(
  readFileSync(
    join(process.cwd(), "deploy", "railway", "web", "railway.json"),
    "utf8",
  ),
);
if (webManifest.deploy?.startCommand !== undefined) {
  fail(
    "Railway web static image must let Caddy start; a Node startCommand is unavailable in that image.",
  );
}

// ATENCAO AO ESCOPO DESTA MENSAGEM. Ela ja afirmou "origin security headers
// served in production", e isso era FALSO: em 01/08/2026 a producao respondia
// apenas com `x-content-type-options`, sem X-Frame-Options, HSTS,
// Referrer-Policy, Permissions-Policy nem CSP `frame-ancestors`. O servico web
// no Railway estava sem `railwayConfigFile`, ignorava o startCommand deste
// manifesto e subia pelo Railpack estatico com Caddy — o `serve.mjs` nunca
// rodava. O gate passava porque le ARQUIVO, e arquivo nao prova deploy.
//
// Este gate prova o CONTRATO (o que o repo promete). Quem prova a REALIDADE e
// `scripts/check-production-headers.mjs`, que mede a origem publicada.
console.log(
  "PASS web security baseline (contrato do repo): CSP de script estrita, diretivas de navegacao, sem JS inline, sem source map e servidor endurecido declarado. Isto NAO prova o deploy — rode `pnpm check:prod:headers` para medir a origem publicada.",
);

function walk(directory) {
  const files = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const target = join(directory, entry.name);
    if (entry.isDirectory()) files.push(...walk(target));
    else if (existsSync(target)) files.push(target);
  }
  return files;
}

function fail(message) {
  console.error(`FAIL ${message}`);
  process.exit(1);
}

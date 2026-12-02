#!/usr/bin/env node
/**
 * Servidor estático do SPA em produção.
 *
 * POR QUE ELE EXISTE. O serviço web era servido pelo modo SPA do Railpack, sem
 * nenhum controle sobre cabeçalhos de resposta. Consequência medida na auditoria
 * (achado B2): a origem do frontend — onde o usuário está e onde vivem os
 * cookies de sessão — não emitia `Strict-Transport-Security`, nem
 * `X-Content-Type-Options`, nem qualquer proteção contra enquadramento.
 *
 * `frame-ancestors` NÃO funciona em `<meta>` por especificação: a CSP injetada
 * no build (vite.config.ts) não podia cobrir clickjacking de jeito nenhum. E os
 * cookies são `SameSite=None` em produção (o frontend e a API estão em domínios
 * diferentes), então o navegador OS ENVIA dentro de um iframe cross-site. Sem
 * `X-Frame-Options`, uma página de terceiro podia sobrepor a interface e induzir
 * o gerente a acionar ações reais na própria conta dele.
 *
 * O desenho segue o servidor de preview do gate de qualidade
 * (scripts/check-web-browser-quality.mjs), que já é verificado contra path
 * traversal pelo próprio gate.
 */

import { createServer } from "node:http";
import { createReadStream } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { extname, isAbsolute, relative, resolve, sep } from "node:path";
import { pipeline } from "node:stream/promises";
import {
  brotliCompressSync,
  constants as zlibConstants,
  gzipSync,
} from "node:zlib";

const DIST = resolve(process.cwd(), process.env.SPA_DIR ?? "dist");
const PORT = Number(process.env.PORT ?? 8080);
const HOST = process.env.HOST ?? "0.0.0.0";
const VERSION_MANIFEST_PATH = "/version.json";
const VERSION_ALIAS_PATH = "/version";
const ROBOTS_PATH = "/robots.txt";
const EXPECTED_SERVICE = "restaurant-os-web";
const VERSION_MANIFEST_KEYS = [
  "builtAt",
  "commit",
  "configFingerprint",
  "service",
];
const COMMIT_PATTERN = /^[0-9a-f]{40}$/;
const FINGERPRINT_PATTERN = /^sha256:[0-9a-f]{16}$/;

const CONTENT_TYPES = new Map([
  [".css", "text/css; charset=utf-8"],
  [".html", "text/html; charset=utf-8"],
  [".ico", "image/x-icon"],
  [".js", "text/javascript; charset=utf-8"],
  [".json", "application/json; charset=utf-8"],
  [".map", "application/json; charset=utf-8"],
  [".mp4", "video/mp4"],
  [".png", "image/png"],
  [".riv", "application/octet-stream"],
  [".svg", "image/svg+xml"],
  [".txt", "text/plain; charset=utf-8"],
  [".wasm", "application/wasm"],
  [".webmanifest", "application/manifest+json"],
  [".webp", "image/webp"],
  [".woff", "font/woff"],
  [".woff2", "font/woff2"],
]);

const COMPRESSIBLE = new Set([
  ".css",
  ".html",
  ".js",
  ".json",
  ".svg",
  ".txt",
  ".webmanifest",
]);

/**
 * Cabeçalhos de segurança da ORIGEM. A CSP continua vindo do `<meta>` do build
 * (ela precisa refletir as origens de API resolvidas em tempo de build);
 * `frame-ancestors` vem daqui porque meta tag não a suporta.
 *
 * `form-action` entrou em 02/09/2026 pelo alerta ZAP `10055-13` (Medium,
 * "CSP: Failure to Define Directive with No Fallback", 2 ocorrências no
 * baseline do run 33600973930). Ele é uma das poucas diretivas que NÃO caem em
 * `default-src`: não declarar é o mesmo que permitir qualquer destino de
 * `<form>`. A `<meta>` do build já declara `form-action 'self'`, mas ela só
 * existe no HTML — `/robots.txt`, `/version.json` e qualquer 404 saíam sem
 * nada. Só entram aqui diretivas SEM fallback: as duas políticas (cabeçalho e
 * meta) se somam por interseção, e declarar `default-src`/`script-src` aqui
 * estreitaria a outra sem querer (o Mapbox de `script-src` deixaria de
 * carregar). Ver `docs/security/zap-triage.md`.
 */
export const SECURITY_HEADERS = Object.freeze({
  // Enquadramento é a lacuna que os cookies SameSite=None tornam explorável.
  "X-Frame-Options": "DENY",
  "Content-Security-Policy": "frame-ancestors 'none'; form-action 'self'",
  "X-Content-Type-Options": "nosniff",
  // Ver o comentario em `index.html`: o Mapbox precisa do `Referer` para
  // validar token restrito por URL. Esta variante entrega apenas a ORIGEM em
  // requisicao cross-origin e nada em rebaixamento para HTTP.
  "Referrer-Policy": "strict-origin-when-cross-origin",
  // A API já declara HSTS; a origem do frontend não declarava nenhuma.
  "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
  "Permissions-Policy":
    "camera=(), microphone=(), payment=(), usb=(), geolocation=(self)",
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Resource-Policy": "same-origin",
});

/**
 * Resolve o caminho pedido dentro do diretório servido.
 * Devolve `null` quando a requisição tenta escapar — o gate de qualidade afirma
 * que `/%2e%2e%2fpackage.json` responde 400.
 */
export function resolveRequestPath(pathname, distribution = DIST) {
  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return null;
  }
  if (decoded.includes("\0")) return null;

  const requestPath =
    decoded === "/" ? "index.html" : decoded.replace(/^\/+/, "");
  const file = resolve(distribution, requestPath);
  const fromDistribution = relative(distribution, file);
  if (
    fromDistribution === ".." ||
    fromDistribution.startsWith(`..${sep}`) ||
    isAbsolute(fromDistribution)
  ) {
    return null;
  }
  return file;
}

/** Arquivo com hash no nome pode ser imutável; o HTML de entrada nunca. */
export function cacheControlFor(extension, pathname) {
  if (extension === ".html") return "no-store";
  if (
    ["/sw.js", "/registerSW.js", "/push-sw.js", "/theme-boot.js"].includes(
      pathname,
    ) ||
    extension === ".webmanifest"
  )
    return "no-cache";
  // O carimbo de release (emitido pelo vite.config.ts a cada build) NAO tem
  // hash no nome: cacheado como imutavel, ele responderia o commit antigo para
  // sempre. Mesma politica declarada no Caddyfile, que e quem serve em producao.
  if (pathname === VERSION_MANIFEST_PATH || pathname === VERSION_ALIAS_PATH)
    return "no-store";
  // O robots.txt tambem nao tem hash no nome, e a politica de indexacao muda
  // sem mudar o build. Mesma hora declarada no Caddyfile.
  if (pathname === ROBOTS_PATH) return "public, max-age=3600";
  return "public, max-age=31536000, immutable";
}

async function readVersionManifest(distribution) {
  const raw = await readFile(resolve(distribution, "version.json"), "utf8");
  const manifest = JSON.parse(raw);
  if (!isReadableVersionManifest(manifest)) {
    throw new Error("version manifest is malformed");
  }
  return manifest;
}

function isReadableVersionManifest(manifest) {
  if (
    manifest === null ||
    typeof manifest !== "object" ||
    Array.isArray(manifest)
  )
    return false;
  if (
    Object.keys(manifest).sort().join(",") !== VERSION_MANIFEST_KEYS.join(",")
  )
    return false;
  if (manifest.service !== EXPECTED_SERVICE) return false;
  if (
    typeof manifest.commit !== "string" ||
    !COMMIT_PATTERN.test(manifest.commit)
  )
    return false;
  if (
    typeof manifest.builtAt !== "string" ||
    Number.isNaN(Date.parse(manifest.builtAt)) ||
    new Date(manifest.builtAt).toISOString() !== manifest.builtAt
  ) {
    return false;
  }
  return (
    typeof manifest.configFingerprint === "string" &&
    FINGERPRINT_PATTERN.test(manifest.configFingerprint)
  );
}

function respondJson(request, response, statusCode, payload) {
  const body = Buffer.from(`${JSON.stringify(payload)}\n`, "utf8");
  response.writeHead(statusCode, {
    ...SECURITY_HEADERS,
    "Cache-Control": "no-store",
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": body.byteLength,
  });
  if (request.method === "HEAD") response.end();
  else response.end(body);
}

// `br;q=0` e recusa explicita (RFC 9110 12.5.3), nao aceite.
function acceptsBrotli(acceptEncoding) {
  return acceptEncoding.split(",").some((part) => {
    const [token, ...params] = part.split(";").map((value) => value.trim());
    if (token.toLowerCase() !== "br") return false;
    const quality = params.find((param) => /^q=/i.test(param));
    return quality === undefined || Number(quality.slice(2)) > 0;
  });
}

function encodeBody(raw, extension, acceptEncoding = "") {
  if (!COMPRESSIBLE.has(extension) || raw.byteLength < 1024) {
    return { body: raw, encoding: null };
  }
  if (acceptsBrotli(acceptEncoding)) {
    return {
      body: brotliCompressSync(raw, {
        params: { [zlibConstants.BROTLI_PARAM_QUALITY]: 5 },
      }),
      encoding: "br",
    };
  }
  if (/(?:^|,)\s*gzip\s*(?:;|,|$)/i.test(acceptEncoding)) {
    return { body: gzipSync(raw), encoding: "gzip" };
  }
  return { body: raw, encoding: null };
}

/**
 * Single byte ranges suffice for MP4 playback. RFC 9110 section 14.2 permits
 * ignoring unsupported units, malformed syntax and multipart ranges: return
 * null for a full 200, false for a valid but unsatisfiable interval.
 */
function singleByteRange(header, size) {
  if (typeof header !== "string") return null;
  const match = /^bytes=(\d*)-(\d*)$/i.exec(header.trim());
  if (!match || (!match[1] && !match[2])) return null;
  const length = BigInt(size);
  if (length === 0n) return false;
  let start;
  let end;
  if (!match[1]) {
    const suffix = BigInt(match[2]);
    if (suffix === 0n) return false;
    start = suffix >= length ? 0n : length - suffix;
    end = length - 1n;
  } else {
    start = BigInt(match[1]);
    end = match[2] ? BigInt(match[2]) : length - 1n;
    if (start >= length || end < start) return false;
    if (end >= length) end = length - 1n;
  }
  return { start: Number(start), end: Number(end) };
}

async function respondMp4(request, response, file, metadata, pathname) {
  // No validators are emitted by this server, so an If-Range condition cannot
  // match: serve the complete representation (RFC 9110 section 13.1.5).
  // Range is defined for GET and must be ignored for HEAD (section 14.2).
  const range =
    request.method === "GET" && request.headers["if-range"] === undefined
      ? singleByteRange(request.headers.range, metadata.size)
      : null;
  const headers = {
    ...SECURITY_HEADERS,
    "Cache-Control": cacheControlFor(".mp4", pathname),
    "Content-Type": CONTENT_TYPES.get(".mp4"),
    "Accept-Ranges": "bytes",
    Vary: "Accept-Encoding",
  };
  if (range === false) {
    response
      .writeHead(416, {
        ...headers,
        "Cache-Control": "no-store",
        "Content-Range": `bytes */${metadata.size}`,
        "Content-Length": 0,
      })
      .end();
    return;
  }
  response.writeHead(range ? 206 : 200, {
    ...headers,
    "Content-Length": range ? range.end - range.start + 1 : metadata.size,
    ...(range
      ? {
          "Content-Range": `bytes ${range.start}-${range.end}/${metadata.size}`,
        }
      : {}),
  });
  if (request.method === "HEAD") {
    // Metadata only: neither readFile nor a file stream is opened for HEAD.
    response.end();
    return;
  }
  // Bound the read to the requested interval and honor response backpressure.
  // pipeline also closes the file stream when the browser aborts a transfer.
  await pipeline(createReadStream(file, range || undefined), response);
}

export function createSpaServer(distribution = DIST) {
  return createServer(async (request, response) => {
    if (request.method !== "GET" && request.method !== "HEAD") {
      response
        .writeHead(405, { Allow: "GET, HEAD", ...SECURITY_HEADERS })
        .end();
      return;
    }

    const pathname = new URL(request.url ?? "/", "http://localhost").pathname;

    // Readiness do PROPRIO frontend. O antigo healthcheck do web atravessava o
    // proxy e aprovava/reprovava o container estatico pelo estado da API. Aqui o
    // artefato so fica pronto quando o carimbo que identifica ESTE build existe
    // e cumpre o mesmo contrato estrito usado pela sonda de release.
    if (pathname === "/healthz") {
      try {
        respondJson(
          request,
          response,
          200,
          await readVersionManifest(distribution),
        );
      } catch {
        respondJson(request, response, 503, {
          status: "unavailable",
          reason: "version_manifest_unreadable",
        });
      }
      return;
    }

    // Alias sem redirect: sondas antigas continuam em /version.json e as novas
    // podem usar /version, recebendo os mesmos bytes do mesmo artefato.
    const servedPathname =
      pathname === "/api/app-recovery"
        ? "/index.html"
        : pathname === VERSION_ALIAS_PATH
          ? VERSION_MANIFEST_PATH
          : pathname;
    const requested = resolveRequestPath(servedPathname, distribution);
    if (!requested) {
      response.writeHead(400, SECURITY_HEADERS).end();
      return;
    }

    try {
      let file = requested;
      const metadata = await stat(file).catch(() => null);
      // Fallback do SPA: qualquer rota desconhecida entrega o index e deixa o
      // roteamento no cliente. Assets ausentes NÃO caem aqui — devolver HTML
      // com content-type de JS quebraria o carregamento de chunk em silêncio.
      // O `Caddyfile` passou a fazer o mesmo em 03/09/2026: até então só este
      // servidor cumpria a regra, e a produção respondia HTML com 200.
      if (!metadata?.isFile()) {
        if (extname(servedPathname)) {
          response
            .writeHead(404, {
              ...SECURITY_HEADERS,
              "Cache-Control": "no-store",
            })
            .end();
          return;
        }
        // Documento irmao: `/dono` entrega `dono.html` (o app do dono, com
        // o manifesto dele), como o `try_files {path} {path}.html` do
        // `Caddyfile`. Qualquer outra rota segue no `index.html`.
        const sibling = resolveRequestPath(
          `${servedPathname}.html`,
          distribution,
        );
        const siblingMetadata = sibling
          ? await stat(sibling).catch(() => null)
          : null;
        file = siblingMetadata?.isFile()
          ? sibling
          : resolve(distribution, "index.html");
      }

      const extension = extname(file).toLowerCase();
      if (extension === ".mp4") {
        await respondMp4(request, response, file, metadata, pathname);
        return;
      }
      const acceptEncoding = request.headers["accept-encoding"] ?? "";
      // Mesmo `precompressed br` do Caddyfile: o build grava `assets/*.br` em
      // brotli 11 (`build-precompress.mjs`); servi-lo poupa a compressao
      // sincrona por requisicao e entrega os mesmos bytes da producao.
      const precompressed = acceptsBrotli(acceptEncoding)
        ? await readFile(`${file}.br`).catch(() => null)
        : null;
      const { body, encoding } = precompressed
        ? { body: precompressed, encoding: "br" }
        : encodeBody(await readFile(file), extension, acceptEncoding);

      response.writeHead(200, {
        ...SECURITY_HEADERS,
        "Cache-Control": cacheControlFor(extension, pathname),
        "Content-Type":
          CONTENT_TYPES.get(extension) ?? "application/octet-stream",
        "Content-Length": body.byteLength,
        Vary: "Accept-Encoding",
        ...(encoding ? { "Content-Encoding": encoding } : {}),
      });
      if (request.method === "HEAD") response.end();
      else response.end(body);
    } catch {
      // A failed/aborted stream may already have sent headers or been closed.
      // Do not send a second response or turn a disconnect into an exception.
      if (response.headersSent || response.destroyed) {
        if (!response.destroyed) response.destroy();
        return;
      }
      // Nunca serializa caminho nem stack para o cliente.
      response
        .writeHead(500, {
          ...SECURITY_HEADERS,
          "Content-Type": "text/plain; charset=utf-8",
        })
        .end("internal error");
    }
  });
}

const isEntrypoint =
  process.argv[1] &&
  import.meta.url ===
    new URL(`file://${process.argv[1].replace(/\\/g, "/")}`).href;

if (isEntrypoint) {
  const server = createSpaServer();
  server.listen(PORT, HOST, () => {
    console.info(
      JSON.stringify({
        event: "spa.listening",
        port: PORT,
        host: HOST,
        dir: DIST,
      }),
    );
  });
  for (const signal of ["SIGTERM", "SIGINT"]) {
    process.once(signal, () => server.close(() => process.exit(0)));
  }
}

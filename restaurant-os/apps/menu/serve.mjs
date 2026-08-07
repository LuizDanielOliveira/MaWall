#!/usr/bin/env node
/**
 * Servidor estatico do STOREFRONT PUBLICO em producao.
 *
 * Mesmo desenho do servidor do admin (apps/web/serve.mjs), pelo mesmo motivo e
 * com uma diferenca importante.
 *
 * O MOTIVO: "frame-ancestors" NAO funciona em <meta> por especificacao. A CSP
 * injetada no build (vite.config.ts) declara a diretiva e o navegador a IGNORA
 * — o proprio console avisa isso em voz alta. Sem cabecalho HTTP, esta pagina
 * podia ser embutida num iframe de terceiro e sobreposta para induzir o cliente
 * a confirmar um pedido que ele nao montou.
 *
 * A DIFERENCA para o servidor do admin: aqui NAO existe sessao nem cookie.
 * Entao "Cross-Origin-Resource-Policy" e "cross-origin" — a pagina PRECISA ser
 * referenciavel de fora, porque o link circula em WhatsApp e Instagram, que
 * buscam a previa. E "Referrer-Policy" e "origin-when-cross-origin": o
 * restaurante consegue ver que o trafego veio do Instagram sem que o caminho
 * completo do pedido vaze para terceiros.
 */

import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, isAbsolute, relative, resolve, sep } from 'node:path';
import { brotliCompressSync, constants as zlibConstants, gzipSync } from 'node:zlib';

const DIST = resolve(process.cwd(), process.env.SPA_DIR ?? 'dist');
const PORT = Number(process.env.PORT ?? 8080);
const HOST = process.env.HOST ?? '0.0.0.0';

const CONTENT_TYPES = new Map([
  ['.css', 'text/css; charset=utf-8'],
  ['.html', 'text/html; charset=utf-8'],
  ['.ico', 'image/x-icon'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.json', 'application/json; charset=utf-8'],
  ['.map', 'application/json; charset=utf-8'],
  ['.png', 'image/png'],
  ['.svg', 'image/svg+xml'],
  ['.txt', 'text/plain; charset=utf-8'],
  ['.webmanifest', 'application/manifest+json'],
  ['.webp', 'image/webp'],
  ['.woff', 'font/woff'],
  ['.woff2', 'font/woff2'],
]);

const COMPRESSIBLE = new Set(['.css', '.html', '.js', '.json', '.svg', '.txt', '.webmanifest']);

/**
 * Cabeçalhos de segurança da ORIGEM. A CSP continua vindo do `<meta>` do build
 * (ela precisa refletir as origens de API resolvidas em tempo de build);
 * `frame-ancestors` vem daqui porque meta tag não a suporta.
 */
export const SECURITY_HEADERS = Object.freeze({
  // Enquadramento é a lacuna que os cookies SameSite=None tornam explorável.
  'X-Frame-Options': 'DENY',
  'Content-Security-Policy': "frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  // `origin-when-cross-origin`: o restaurante consegue ver que o trafego veio do
  // Instagram sem que o caminho completo do pedido vaze para terceiros.
  'Referrer-Policy': 'origin-when-cross-origin',
  // A API já declara HSTS; a origem do frontend não declarava nenhuma.
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
  // Geolocalizacao LIBERADA na propria origem: e como o cliente marca o ponto
  // exato da entrega. Camera, microfone e USB nao tem uso nesta pagina.
  'Permissions-Policy': 'camera=(), microphone=(), payment=(), usb=(), geolocation=(self)',
  'Cross-Origin-Opener-Policy': 'same-origin',
  // A pagina publica PRECISA ser referenciavel de fora: o link circula em
  // WhatsApp e Instagram, que buscam a previa.
  'Cross-Origin-Resource-Policy': 'cross-origin',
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
  if (decoded.includes('\0')) return null;

  const requestPath = decoded === '/' ? 'index.html' : decoded.replace(/^\/+/, '');
  const file = resolve(distribution, requestPath);
  const fromDistribution = relative(distribution, file);
  if (
    fromDistribution === '..' ||
    fromDistribution.startsWith(`..${sep}`) ||
    isAbsolute(fromDistribution)
  ) {
    return null;
  }
  return file;
}

/** Arquivo com hash no nome pode ser imutável; o HTML de entrada nunca. */
export function cacheControlFor(extension, pathname) {
  if (extension === '.html') return 'no-store';
  // O carimbo de release (emitido pelo vite.config.ts a cada build) NAO tem
  // hash no nome: cacheado como imutavel, ele responderia o commit antigo para
  // sempre e a sonda de deploy aprovaria promocoes com base em mentira.
  if (pathname === '/version.json') return 'no-store';
  return 'public, max-age=31536000, immutable';
}

function encodeBody(raw, extension, acceptEncoding = '') {
  if (!COMPRESSIBLE.has(extension) || raw.byteLength < 1024) {
    return { body: raw, encoding: null };
  }
  if (/(?:^|,)\s*br\s*(?:;|,|$)/i.test(acceptEncoding)) {
    return {
      body: brotliCompressSync(raw, {
        params: { [zlibConstants.BROTLI_PARAM_QUALITY]: 5 },
      }),
      encoding: 'br',
    };
  }
  if (/(?:^|,)\s*gzip\s*(?:;|,|$)/i.test(acceptEncoding)) {
    return { body: gzipSync(raw), encoding: 'gzip' };
  }
  return { body: raw, encoding: null };
}

export function createSpaServer(distribution = DIST) {
  return createServer(async (request, response) => {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      response.writeHead(405, { Allow: 'GET, HEAD', ...SECURITY_HEADERS }).end();
      return;
    }

    const pathname = new URL(request.url ?? '/', 'http://localhost').pathname;
    const requested = resolveRequestPath(pathname, distribution);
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
      if (!metadata?.isFile()) {
        if (extname(pathname)) {
          response.writeHead(404, SECURITY_HEADERS).end();
          return;
        }
        file = resolve(distribution, 'index.html');
      }

      const extension = extname(file).toLowerCase();
      const raw = await readFile(file);
      const { body, encoding } = encodeBody(
        raw,
        extension,
        request.headers['accept-encoding'] ?? '',
      );

      response.writeHead(200, {
        ...SECURITY_HEADERS,
        'Cache-Control': cacheControlFor(extension, pathname),
        'Content-Type': CONTENT_TYPES.get(extension) ?? 'application/octet-stream',
        'Content-Length': body.byteLength,
        Vary: 'Accept-Encoding',
        ...(encoding ? { 'Content-Encoding': encoding } : {}),
      });
      if (request.method === 'HEAD') response.end();
      else response.end(body);
    } catch {
      // Nunca serializa caminho nem stack para o cliente.
      response
        .writeHead(500, { ...SECURITY_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' })
        .end('internal error');
    }
  });
}

const isEntrypoint =
  process.argv[1] && import.meta.url === new URL(`file://${process.argv[1].replace(/\\/g, '/')}`).href;

if (isEntrypoint) {
  const server = createSpaServer();
  server.listen(PORT, HOST, () => {
    console.info(
      JSON.stringify({ event: 'spa.listening', port: PORT, host: HOST, dir: DIST }),
    );
  });
  for (const signal of ['SIGTERM', 'SIGINT']) {
    process.once(signal, () => server.close(() => process.exit(0)));
  }
}

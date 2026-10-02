/** First-party customer session bridge. It cannot proxy staff or payment routes. */
import { createHmac, randomBytes } from "node:crypto";
import { BlockList, isIP } from "node:net";
const edgePeers = new BlockList();
for (const [address, prefix] of [
  ["10.0.0.0", 8],
  ["172.16.0.0", 12],
  ["192.168.0.0", 16],
  ["127.0.0.0", 8],
  ["100.64.0.0", 10],
])
  edgePeers.addSubnet(address, prefix, "ipv4");
edgePeers.addSubnet("fc00::", 7, "ipv6");
edgePeers.addSubnet("fe80::", 10, "ipv6");
edgePeers.addAddress("::1", "ipv6");
/** Same Railway peer boundary as the audited admin Caddyfile. Never trust client XFF. */
export function customerClientIp(request) {
  const peer = String(request.socket?.remoteAddress ?? "").replace(
    /^::ffff:/,
    "",
  );
  const family = isIP(peer);
  if (!family) return null;
  const claimed = request.headers["x-real-ip"];
  if (
    edgePeers.check(peer, family === 4 ? "ipv4" : "ipv6") &&
    typeof claimed === "string" &&
    isIP(claimed)
  )
    return claimed;
  return peer;
}
/*
 * QUEM PODE FALAR PELO CLIENTE NO CABECALHO ASSINADO (achado m12 da revisao de
 * seguranca da onda R0, 02/10/2026). `customerClientIp` aceita o `x-real-ip`
 * de QUALQUER par privado (RFC 1918, ULA, loopback) — o que era inofensivo
 * enquanto a API ignorava esse `x-real-ip`. Assinado, ele vira o `req.ip` da
 * API: um servico irmao na rede privada da Railway escolheria o IP do cliente.
 * Por isso so o par na faixa da BORDA (100.64.0.0/10, a mesma do `TRUST_PROXY`
 * da API, ainda a confirmar pela sonda do `docs/deploy-railway.md`) tem o
 * `x-real-ip` assinado; qualquer outro par assina o PROPRIO endereco — no pior
 * caso, o balde de teto de antes.
 */
const signingEdge = new BlockList();
signingEdge.addSubnet("100.64.0.0", 10, "ipv4");
export function signableClientIp(request) {
  const peer = String(request.socket?.remoteAddress ?? "").replace(
    /^::ffff:/,
    "",
  );
  const family = isIP(peer);
  if (!family) return null;
  const claimed = request.headers["x-real-ip"];
  if (
    family === 4 &&
    signingEdge.check(peer, "ipv4") &&
    typeof claimed === "string" &&
    isIP(claimed)
  )
    return claimed;
  return peer;
}
const ROUTE =
  /^\/api\/public\/v1\/s\/([a-z0-9][a-z0-9-]{1,48}[a-z0-9])\/auth\/(?:password\/(?:login|register)|otp\/verify|session\/(?:refresh|logout))$/;
const COOKIE_NAME =
  /^(?:__Secure-)?mw_customer_(?:refresh|csrf)_[A-Za-z0-9_-]{22}$/;
const LIMIT = 16_384;
const RESPONSE_LIMIT = 65_536;

async function boundedResponseBody(result) {
  const declared = result.headers.get("content-length");
  if (
    declared !== null &&
    (!/^\d+$/.test(declared) || Number(declared) > RESPONSE_LIMIT)
  ) {
    await result.body?.cancel();
    return null;
  }
  if (!result.body) return Buffer.alloc(0);
  const reader = result.body.getReader();
  const chunks = [];
  let length = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > RESPONSE_LIMIT) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
    return Buffer.concat(chunks, length);
  } finally {
    reader.releaseLock();
  }
}

export function customerCookies(raw = "") {
  return raw
    .split(";")
    .map((part) => part.trim())
    .filter((part) => {
      const split = part.indexOf("=");
      return (
        split > 0 &&
        COOKIE_NAME.test(part.slice(0, split)) &&
        /^[A-Za-z0-9._~-]{1,2048}$/.test(part.slice(split + 1))
      );
    })
    .join("; ");
}

export function customerSetCookies(headers) {
  return (headers.getSetCookie?.() ?? []).filter((cookie) => {
    const name = cookie.slice(0, cookie.indexOf("="));
    return (
      COOKIE_NAME.test(name) &&
      (!name.startsWith("__Secure-") || /;\s*Secure(?:;|$)/i.test(cookie)) &&
      !/;\s*domain=/i.test(cookie) &&
      /;\s*SameSite=Lax(?:;|$)/i.test(cookie) &&
      (name.includes("_refresh_")
        ? /;\s*HttpOnly(?:;|$)/i.test(cookie) &&
          /;\s*Path=\/api\/public\/v1(?:;|$)/i.test(cookie)
        : /;\s*Path=\/(?:;|$)/i.test(cookie))
    );
  });
}

/*
 * O IP DO CLIENTE, ASSINADO, ATE A API (02/10/2026, achado X11).
 *
 * Login, cadastro e renovacao de sessao passam por esta ponte, e ela chama a
 * API pela URL publica: para a API, o "cliente" dessas rotas era a SAIDA da
 * ponte — um balde de teto (10 logins, 30 cadastros...) dividido por todas as
 * lojas e todos os clientes. `x-real-ip`/`x-forwarded-for` nao resolvem: a API
 * nao confia neles vindos de fora, e nao deve. A ponte passa entao o IP que ela
 * mesma viu (`signableClientIp`, que so aceita o `x-real-ip` da BORDA da
 * Railway) num cabecalho ASSINADO com um segredo que so ela e a API conhecem.
 * A API so o aceita nas cinco rotas de `ROUTE`, com `POST` (achado M2).
 *
 * O CONTRATO e o da API (`services/api/src/security/client-ip.ts`), byte a
 * byte:
 *
 *   x-storefront-client-ip: v1;<ms>;<nonce>;<ip>;<assinatura>
 *   assinatura = base64url(HMAC-SHA256(segredo,
 *     "mawall-storefront-client-ip:v1\n<ms>\n<nonce>\n<ip>\n<METODO>\n<caminho>"))
 *
 * com `<ms>` o relogio desta ponte (13 digitos), `<nonce>` 16 bytes aleatorios
 * em base64url (uso unico), e `<caminho>` o `pathname` da URL chamada NA API —
 * o verbo e o caminho dentro da assinatura impedem levar o cabecalho para outra
 * rota. Segredo ausente ou curto (< 32): o cabecalho nao sai, e a API segue
 * como antes. Nada que o navegador mande atravessa: os cabecalhos de saida sao
 * montados do zero logo abaixo.
 */
export const CLIENT_IP_HEADER = "x-storefront-client-ip";
export const CLIENT_IP_SECRET_ENV = "STOREFRONT_CLIENT_IP_SECRET";
const CLIENT_IP_CONTEXT = "mawall-storefront-client-ip:v1";

/** O valor do cabecalho, ou `null` quando nao ha como assina-lo com seguranca. */
export function signedClientIp({
  secret,
  ip,
  method,
  path,
  now = Date.now(),
  nonce = randomBytes(16).toString("base64url"),
}) {
  if (typeof secret !== "string" || secret.trim().length < 32) return null;
  if (typeof ip !== "string" || !isIP(ip) || ip.length > 45) return null;
  const timestamp = String(Math.trunc(now));
  if (!/^\d{13}$/.test(timestamp) || !/^[A-Za-z0-9_-]{22}$/.test(nonce)) return null;
  const signature = createHmac("sha256", secret.trim())
    .update(
      [CLIENT_IP_CONTEXT, timestamp, nonce, ip, String(method).toUpperCase(), path].join("\n"),
      "utf8",
    )
    .digest("base64url");
  return `v1;${timestamp};${nonce};${ip};${signature}`;
}

export function createCustomerSessionProxy({
  upstream,
  publicOrigin,
  fetcher = fetch,
  // O mesmo nome de variavel nos servicos `menu` e `api`. Lido aqui, e nao no
  // `serve.mjs` (arquivo congelado do trilho de pagamento), para a ponte
  // ganhar o cabecalho sem tocar no servidor da loja.
  clientIpSecret = process.env[CLIENT_IP_SECRET_ENV],
  now = Date.now,
}) {
  let target = null;
  if (upstream && publicOrigin) {
    const parsed = new URL(upstream);
    const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(
      parsed.hostname,
    );
    if (
      (parsed.protocol !== "https:" &&
        !(loopback && parsed.protocol === "http:")) ||
      parsed.username ||
      parsed.password ||
      parsed.search ||
      parsed.hash
    )
      throw new Error("CUSTOMER_SESSION_UPSTREAM_INVALID");
    target = parsed.href.replace(/\/+$/, "");
  }
  return async function proxy(request, response) {
    if (!request.url?.startsWith("/api/")) return false;
    const deny = (status, code) => {
      response.writeHead(status, {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      });
      response.end(JSON.stringify({ code }));
      return true;
    };
    // Match the raw path: encoded separators, queries and alternate paths never enter.
    if (!ROUTE.test(request.url))
      return deny(404, "CUSTOMER_SESSION_ROUTE_NOT_FOUND");
    if (request.method !== "POST")
      return deny(405, "CUSTOMER_SESSION_METHOD_NOT_ALLOWED");
    if (!target) return deny(503, "CUSTOMER_SESSION_UNAVAILABLE");
    if (
      request.headers.origin !== publicOrigin ||
      request.headers["sec-fetch-site"] === "cross-site"
    )
      return deny(403, "CUSTOMER_SESSION_ORIGIN_REFUSED");
    if (
      request.headers["x-customer-session-transport"] !== "cookie-v1" ||
      !/^application\/json(?:\s*;|$)/i.test(
        request.headers["content-type"] ?? "",
      )
    )
      return deny(400, "CUSTOMER_SESSION_TRANSPORT_REQUIRED");
    if (Number(request.headers["content-length"] ?? 0) > LIMIT)
      return deny(413, "CUSTOMER_SESSION_BODY_TOO_LARGE");
    try {
      const chunks = [];
      let length = 0;
      for await (const chunk of request) {
        length += chunk.length;
        if (length > LIMIT) return deny(413, "CUSTOMER_SESSION_BODY_TOO_LARGE");
        chunks.push(chunk);
      }
      const body = Buffer.concat(chunks);
      const decoded = JSON.parse(body.toString("utf8"));
      if (!decoded || typeof decoded !== "object" || Array.isArray(decoded))
        return deny(400, "CUSTOMER_SESSION_BODY_INVALID");
      const headers = {
        accept: "application/json",
        "content-type": "application/json",
        origin: publicOrigin,
        "x-customer-session-transport": "cookie-v1",
      };
      const clientIp = customerClientIp(request);
      const upstreamUrl = `${target}${request.url.slice(4)}`;
      if (clientIp) {
        headers["x-real-ip"] = clientIp;
        headers["x-forwarded-for"] = clientIp;
        const signed = signedClientIp({
          secret: clientIpSecret,
          ip: signableClientIp(request),
          method: "POST",
          path: new URL(upstreamUrl).pathname,
          now: now(),
        });
        if (signed) headers[CLIENT_IP_HEADER] = signed;
      }
      const cookies = customerCookies(request.headers.cookie);
      if (cookies) headers.cookie = cookies;
      const csrf = request.headers["x-customer-csrf"];
      if (typeof csrf === "string" && /^[A-Za-z0-9._~-]{20,2048}$/.test(csrf))
        headers["x-customer-csrf"] = csrf;
      const result = await fetcher(upstreamUrl, {
        method: "POST",
        headers,
        body,
        redirect: "manual",
        signal: AbortSignal.timeout(10_000),
      });
      if (result.status >= 300 && result.status < 400) {
        await result.body?.cancel();
        return deny(502, "CUSTOMER_SESSION_UPSTREAM_REDIRECT");
      }
      if (
        result.status !== 204 &&
        !/^application\/json(?:\s*;|$)/i.test(
          result.headers.get("content-type") ?? "",
        )
      ) {
        await result.body?.cancel();
        return deny(502, "CUSTOMER_SESSION_UPSTREAM_INVALID");
      }
      const content = await boundedResponseBody(result);
      if (content === null)
        return deny(502, "CUSTOMER_SESSION_UPSTREAM_INVALID");
      const outgoing = {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
        "Content-Length": String(content.length),
      };
      const setCookies = customerSetCookies(result.headers);
      if (setCookies.length) outgoing["Set-Cookie"] = setCookies;
      const retry = result.headers.get("retry-after");
      if (retry && /^\d{1,6}$/.test(retry)) outgoing["Retry-After"] = retry;
      response.writeHead(result.status, outgoing);
      response.end(content);
      return true;
    } catch (error) {
      return deny(
        error instanceof SyntaxError ? 400 : 503,
        error instanceof SyntaxError
          ? "CUSTOMER_SESSION_BODY_INVALID"
          : "CUSTOMER_SESSION_UNAVAILABLE",
      );
    }
  };
}

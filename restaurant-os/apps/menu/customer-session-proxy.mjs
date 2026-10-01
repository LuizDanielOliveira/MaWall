/** First-party customer session bridge. It cannot proxy staff or payment routes. */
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

export function createCustomerSessionProxy({
  upstream,
  publicOrigin,
  fetcher = fetch,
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
      if (clientIp) {
        headers["x-real-ip"] = clientIp;
        headers["x-forwarded-for"] = clientIp;
      }
      const cookies = customerCookies(request.headers.cookie);
      if (cookies) headers.cookie = cookies;
      const csrf = request.headers["x-customer-csrf"];
      if (typeof csrf === "string" && /^[A-Za-z0-9._~-]{20,2048}$/.test(csrf))
        headers["x-customer-csrf"] = csrf;
      const result = await fetcher(`${target}${request.url.slice(4)}`, {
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

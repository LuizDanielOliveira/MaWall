import assert from "node:assert/strict";
import test from "node:test";
import { createHmac } from "node:crypto";
import { createServer } from "node:http";
import {
  createCustomerSessionProxy,
  customerClientIp,
  customerCookies,
  customerSetCookies,
  signableClientIp,
  signedClientIp,
} from "./customer-session-proxy.mjs";

const tenant = "a".repeat(22);
const refresh = `__Secure-mw_customer_refresh_${tenant}`;
const csrf = `__Secure-mw_customer_csrf_${tenant}`;
test("only customer cookie families and bounded values cross the bridge", () => {
  assert.equal(
    customerCookies(
      `staff_refresh=secret; ${refresh}=opaque-proof; ${csrf}=csrf-proof; ${refresh}_extra=bad`,
    ),
    `${refresh}=opaque-proof; ${csrf}=csrf-proof`,
  );
  const cookies = [
    `staff_refresh=secret; Path=/; SameSite=Lax`,
    `${refresh}=a; Path=/api/public/v1; HttpOnly; Secure; SameSite=Lax`,
    `${csrf}=a; Path=/; Secure; SameSite=Lax`,
    `${refresh}=a; Domain=.example.com; Path=/api/public/v1; HttpOnly; SameSite=Lax`,
  ];
  assert.deepEqual(
    customerSetCookies({ getSetCookie: () => cookies }),
    cookies.slice(1, 3),
  );
  assert.deepEqual(
    customerSetCookies({
      getSetCookie: () => [
        `${refresh}=a; Path=/api/public/v1; HttpOnly; SameSite=Lax`,
        `${csrf}=a; Path=/; SameSite=Lax`,
        `${refresh}=a; Path=/api/public/v1; HttpOnly; Secure=false; SameSite=Lax`,
      ],
    }),
    [],
  );
});
test("untrusted clients cannot choose quota identity through XFF or X-Real-IP", () => {
  assert.equal(
    customerClientIp({
      socket: { remoteAddress: "203.0.113.8" },
      headers: {
        "x-real-ip": "198.51.100.1",
        "x-forwarded-for": "198.51.100.2",
      },
    }),
    "203.0.113.8",
  );
  assert.equal(
    customerClientIp({
      socket: { remoteAddress: "::ffff:100.64.0.1" },
      headers: {
        "x-real-ip": "198.51.100.1",
        "x-forwarded-for": "198.51.100.2",
      },
    }),
    "198.51.100.1",
  );
  assert.equal(
    customerClientIp({
      socket: { remoteAddress: "10.0.0.4" },
      headers: { "x-real-ip": "198.51.100.1, 127.0.0.1" },
    }),
    "10.0.0.4",
  );
});
/*
 * Achado m12 (revisao de seguranca da onda R0, 02/10/2026): o IP que vai
 * ASSINADO para a API so vem do `x-real-ip` quando quem conecta e a borda da
 * Railway (100.64.0.0/10). Um servico irmao na rede privada (RFC 1918, ULA) ou
 * o loopback assinam o proprio endereco.
 */
test("only the Railway edge may speak for the client in the signed header", () => {
  const claimed = { "x-real-ip": "187.180.162.21" };
  for (const [peer, expected] of [
    ["100.64.0.1", "187.180.162.21"],
    ["::ffff:100.127.255.254", "187.180.162.21"],
    ["10.0.0.4", "10.0.0.4"],
    ["172.16.5.5", "172.16.5.5"],
    ["192.168.1.9", "192.168.1.9"],
    ["fd12:3456::9", "fd12:3456::9"],
    ["127.0.0.1", "127.0.0.1"],
    ["203.0.113.8", "203.0.113.8"],
  ]) {
    assert.equal(
      signableClientIp({ socket: { remoteAddress: peer }, headers: claimed }),
      expected,
      peer,
    );
  }
  // Mesmo da borda, um `x-real-ip` que nao e UM endereco nao e assinado.
  assert.equal(
    signableClientIp({
      socket: { remoteAddress: "100.64.0.1" },
      headers: { "x-real-ip": "198.51.100.1, 127.0.0.1" },
    }),
    "100.64.0.1",
  );
  assert.equal(signableClientIp({ socket: {}, headers: claimed }), null);
});
test("route, origin, method, JSON, size and redirect boundaries precede upstream side effects", async () => {
  let calls = 0;
  let last;
  const proxy = createCustomerSessionProxy({
    upstream: "https://api.example.com/api",
    publicOrigin: "https://store.example.com",
    fetcher: async (url, init) => {
      calls++;
      last = { url, init };
      return new Response('{"ok":true}', {
        headers: {
          "content-type": "application/json",
          "set-cookie": "staff_refresh=blocked; Path=/; SameSite=Lax",
        },
      });
    },
  });
  const server = createServer(async (req, res) => {
    if (!(await proxy(req, res))) res.writeHead(404).end();
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const headers = {
    origin: "https://store.example.com",
    "content-type": "application/json",
    "x-customer-session-transport": "cookie-v1",
    cookie: `staff_refresh=secret; ${refresh}=proof`,
    authorization: "Bearer staff-secret",
  };
  try {
    for (const [path, init, status] of [
      ["/api/auth/refresh", { method: "POST", headers, body: "{}" }, 404],
      [
        "/api/public/v1/s/design/orders",
        { method: "POST", headers, body: "{}" },
        404,
      ],
      [
        "/api/public/v1/s/design/auth/password/login?redirect=evil",
        { method: "POST", headers, body: "{}" },
        404,
      ],
      [
        "/api/public/v1/s/design/auth/password/login",
        { method: "GET", headers },
        405,
      ],
      [
        "/api/public/v1/s/design/auth/password/login",
        {
          method: "POST",
          headers: { ...headers, origin: "https://evil.example.com" },
          body: "{}",
        },
        403,
      ],
      [
        "/api/public/v1/s/design/auth/password/login",
        { method: "POST", headers, body: "[]" },
        400,
      ],
      [
        "/api/public/v1/s/design/auth/password/login",
        {
          method: "POST",
          headers,
          body: JSON.stringify({ data: "x".repeat(20_000) }),
        },
        413,
      ],
    ])
      assert.equal((await fetch(base + path, init)).status, status);
    assert.equal(calls, 0);
    const result = await fetch(
      `${base}/api/public/v1/s/design/auth/password/login`,
      { method: "POST", headers, body: "{}" },
    );
    assert.equal(result.status, 200);
    assert.equal(result.headers.get("set-cookie"), null);
    assert.equal(result.headers.get("cache-control"), "no-store");
    assert.equal(calls, 1);
    assert.equal(
      last.url,
      "https://api.example.com/api/public/v1/s/design/auth/password/login",
    );
    assert.equal(last.init.headers.cookie, `${refresh}=proof`);
    assert.equal(last.init.headers.authorization, undefined);
    assert.equal(last.init.redirect, "manual");
    assert.equal(last.init.headers["x-forwarded-for"], "127.0.0.1");
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
test("invalid upstream credentials/scheme fail before listening", () => {
  const credentialFixture = new URL("https://api.example.com/api");
  credentialFixture.username = "synthetic-fixture-only";
  credentialFixture.password = "never-issued";
  for (const upstream of [
    credentialFixture.href,
    "http://api.example.com/api",
    "https://api.example.com/api?target=evil",
  ])
    assert.throws(
      () =>
        createCustomerSessionProxy({
          upstream,
          publicOrigin: "https://store.example.com",
        }),
      /UPSTREAM_INVALID/,
    );
});

test("upstream redirects, non-JSON and oversized declared responses are refused before cookies cross", async () => {
  let upstreamResponse;
  let lastOptions;
  const proxy = createCustomerSessionProxy({
    upstream: "https://api.example.com/api",
    publicOrigin: "https://store.example.com",
    fetcher: async (_url, options) => {
      lastOptions = options;
      return upstreamResponse;
    },
  });
  const server = createServer(async (req, res) => {
    if (!(await proxy(req, res))) res.writeHead(404).end();
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${server.address().port}/api/public/v1/s/design/auth/session/refresh`;
  const init = {
    method: "POST",
    headers: {
      origin: "https://store.example.com",
      "content-type": "application/json",
      "x-customer-session-transport": "cookie-v1",
    },
    body: "{}",
  };
  const setCookie = `${refresh}=proof; Path=/api/public/v1; HttpOnly; Secure; SameSite=Lax`;
  try {
    for (const [response, expected] of [
      [
        new Response("{}", {
          status: 302,
          headers: {
            location: "https://evil.example.com",
            "content-type": "application/json",
            "set-cookie": setCookie,
          },
        }),
        "CUSTOMER_SESSION_UPSTREAM_REDIRECT",
      ],
      [
        new Response("<html>upstream</html>", {
          headers: { "content-type": "text/html", "set-cookie": setCookie },
        }),
        "CUSTOMER_SESSION_UPSTREAM_INVALID",
      ],
      [
        new Response("{}", {
          headers: {
            "content-type": "application/json",
            "content-length": "65537",
            "set-cookie": setCookie,
          },
        }),
        "CUSTOMER_SESSION_UPSTREAM_INVALID",
      ],
    ]) {
      upstreamResponse = response;
      const result = await fetch(url, init);
      assert.equal(result.status, 502);
      assert.equal(result.headers.get("set-cookie"), null);
      assert.equal(result.headers.get("cache-control"), "no-store");
      assert.equal((await result.json()).code, expected);
      assert.equal(lastOptions.redirect, "manual");
    }
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test("chunked upstream response is cancelled at 64 KiB without collecting its remaining body", async () => {
  let reads = 0;
  let cancelled = false;
  const body = new ReadableStream({
    pull(controller) {
      reads++;
      controller.enqueue(new Uint8Array(32_768));
      if (reads === 20) controller.close();
    },
    cancel() {
      cancelled = true;
    },
  });
  const proxy = createCustomerSessionProxy({
    upstream: "https://api.example.com/api",
    publicOrigin: "https://store.example.com",
    fetcher: async () =>
      new Response(body, { headers: { "content-type": "application/json" } }),
  });
  const server = createServer(async (req, res) => {
    if (!(await proxy(req, res))) res.writeHead(404).end();
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const result = await fetch(
      `http://127.0.0.1:${server.address().port}/api/public/v1/s/design/auth/session/refresh`,
      {
        method: "POST",
        headers: {
          origin: "https://store.example.com",
          "content-type": "application/json",
          "x-customer-session-transport": "cookie-v1",
        },
        body: "{}",
      },
    );
    assert.equal(result.status, 502);
    assert.equal(
      (await result.json()).code,
      "CUSTOMER_SESSION_UPSTREAM_INVALID",
    );
    assert.equal(cancelled, true);
    assert.ok(reads < 20, `read ${reads} chunks from a refused response`);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

/*
 * O IP DO CLIENTE, ASSINADO, ATE A API (02/10/2026, achado X11). A conta abaixo
 * refaz, por conta propria, o contrato documentado em
 * `services/api/src/security/client-ip.ts` — e nao importa a funcao da ponte:
 * se as duas metades divergirem, este teste e o primeiro a saber.
 */
const CONTRACT_SECRET = "segredo-de-teste-da-ponte-com-32-bytes-ou-mais";
function contractSignature(secret, { ms, nonce, ip, method, path }) {
  return createHmac("sha256", secret)
    .update(["mawall-storefront-client-ip:v1", ms, nonce, ip, method, path].join("\n"), "utf8")
    .digest("base64url");
}
test("o cabecalho assinado segue o contrato da API, byte a byte", () => {
  const value = signedClientIp({
    secret: CONTRACT_SECRET, ip: "187.180.162.21", method: "post",
    path: "/api/public/v1/s/design/auth/password/register",
    now: 1_790_878_000_123, nonce: "AAAAAAAAAAAAAAAAAAAAAA",
  });
  const [version, ms, nonce, ip, signature] = value.split(";");
  assert.equal(version, "v1");
  assert.equal(ms, "1790878000123");
  assert.equal(nonce, "AAAAAAAAAAAAAAAAAAAAAA");
  assert.equal(ip, "187.180.162.21");
  assert.match(signature, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(signature, contractSignature(CONTRACT_SECRET, {
    ms, nonce, ip, method: "POST", path: "/api/public/v1/s/design/auth/password/register",
  }));
  // O formato inteiro que a API aceita (HEADER_SHAPE la).
  assert.match(value, /^v1;(\d{13});([A-Za-z0-9_-]{22});([0-9A-Fa-f:.]{2,45});([A-Za-z0-9_-]{43})$/);
  // Sem segredo, segredo curto, IP invalido ou relogio fora de forma: nada sai.
  for (const broken of [
    { secret: undefined }, { secret: "" }, { secret: "curto-demais" },
    { ip: "nao-e-ip" }, { ip: "198.51.100.1, 127.0.0.1" }, { now: 12 },
  ]) {
    assert.equal(signedClientIp({ secret: CONTRACT_SECRET, ip: "198.51.100.1", method: "POST", path: "/api/x", ...broken }), null);
  }
  // Cada chamada sorteia o proprio nonce.
  const first = signedClientIp({ secret: CONTRACT_SECRET, ip: "198.51.100.1", method: "POST", path: "/api/x" });
  const second = signedClientIp({ secret: CONTRACT_SECRET, ip: "198.51.100.1", method: "POST", path: "/api/x" });
  assert.notEqual(first.split(";")[2], second.split(";")[2]);
});

test("a ponte assina o IP do cliente para o caminho EXATO da API, e o navegador nao consegue escolher o seu", async () => {
  const calls = [];
  const proxy = createCustomerSessionProxy({
    upstream: "https://api.example.com/api",
    publicOrigin: "https://store.example.com",
    clientIpSecret: CONTRACT_SECRET,
    now: () => 1_790_878_000_000,
    fetcher: async (url, init) => {
      calls.push({ url, init });
      return new Response('{"ok":true}', { headers: { "content-type": "application/json" } });
    },
  });
  const server = createServer(async (req, res) => {
    if (!(await proxy(req, res))) res.writeHead(404).end();
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const headers = {
    origin: "https://store.example.com",
    "content-type": "application/json",
    "x-customer-session-transport": "cookie-v1",
    // O que o navegador tentar escolher nao atravessa.
    "x-storefront-client-ip": "v1;0000000000000;AAAAAAAAAAAAAAAAAAAAAA;1.1.1.1;forjado",
    "x-real-ip": "198.51.100.77",
  };
  try {
    for (const route of ["auth/password/register", "auth/password/login", "auth/session/refresh"]) {
      const result = await fetch(`${base}/api/public/v1/s/design/${route}`, { method: "POST", headers, body: "{}" });
      assert.equal(result.status, 200);
    }
    assert.equal(calls.length, 3);
    const nonces = new Set();
    for (const { url, init } of calls) {
      const header = init.headers["x-storefront-client-ip"];
      const [, ms, nonce, ip, signature] = header.split(";");
      // O peer do teste e o loopback. Desde o achado m12 (02/10/2026) so a
      // BORDA (100.64.0.0/10) tem o `x-real-ip` assinado: qualquer outro par
      // privado assina o PROPRIO endereco — e o forjado no cabecalho assinado
      // nunca atravessa. O `x-real-ip` sem assinatura continua indo (a API o
      // ignora).
      assert.equal(ip, "127.0.0.1");
      assert.equal(init.headers["x-real-ip"], "198.51.100.77");
      assert.equal(ms, "1790878000000");
      nonces.add(nonce);
      assert.equal(signature, contractSignature(CONTRACT_SECRET, {
        ms, nonce, ip, method: "POST", path: new URL(url).pathname,
      }));
      assert.match(new URL(url).pathname, /^\/api\/public\/v1\/s\/design\/auth\//);
    }
    assert.equal(nonces.size, 3, "nonce de uso unico por chamada");
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test("sem o segredo configurado a ponte nao inventa cabecalho (a API segue como antes)", async () => {
  let seen;
  const proxy = createCustomerSessionProxy({
    upstream: "https://api.example.com/api",
    publicOrigin: "https://store.example.com",
    clientIpSecret: "",
    fetcher: async (_url, init) => {
      seen = init.headers;
      return new Response('{"ok":true}', { headers: { "content-type": "application/json" } });
    },
  });
  const server = createServer(async (req, res) => {
    if (!(await proxy(req, res))) res.writeHead(404).end();
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const result = await fetch(`http://127.0.0.1:${server.address().port}/api/public/v1/s/design/auth/password/login`, {
      method: "POST",
      headers: {
        origin: "https://store.example.com",
        "content-type": "application/json",
        "x-customer-session-transport": "cookie-v1",
        "x-storefront-client-ip": "v1;forjado",
      },
      body: "{}",
    });
    assert.equal(result.status, 200);
    assert.equal(seen["x-storefront-client-ip"], undefined);
    assert.equal(seen["x-forwarded-for"], "127.0.0.1");
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

import assert from "node:assert/strict";
import test from "node:test";
import { createServer } from "node:http";
import {
  createCustomerSessionProxy,
  customerClientIp,
  customerCookies,
  customerSetCookies,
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

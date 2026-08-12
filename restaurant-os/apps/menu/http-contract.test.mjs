import assert from "node:assert/strict";
import test from "node:test";

import {
  fetchJson,
  HttpRequestFailure,
  kindForHttpStatus,
} from "./src/http-contract.ts";

const json = (value, init = {}) =>
  new Response(JSON.stringify(value), {
    status: 200,
    headers: { "content-type": "application/json", ...(init.headers ?? {}) },
    ...init,
  });

async function failureOf(promise) {
  try {
    await promise;
  } catch (error) {
    assert.ok(error instanceof HttpRequestFailure);
    return error;
  }
  assert.fail("request deveria falhar");
}

test("public HTTP status has one stable error taxonomy", () => {
  assert.equal(kindForHttpStatus(401), "auth");
  assert.equal(kindForHttpStatus(403), "permission");
  assert.equal(kindForHttpStatus(409), "conflict");
  assert.equal(kindForHttpStatus(429), "rate");
  assert.equal(kindForHttpStatus(502), "unavailable");
  assert.equal(kindForHttpStatus(422), "validation");
});

test("HTML 502 is unavailable and never a raw SyntaxError", async () => {
  const error = await failureOf(
    fetchJson(
      "https://api.invalid/menu",
      {},
      {
        timeoutMs: 100,
        fetcher: async () =>
          new Response("<html>bad gateway</html>", {
            status: 502,
            headers: { "content-type": "text/html" },
          }),
      },
    ),
  );
  assert.equal(error.kind, "unavailable");
  assert.equal(error.status, 502);
  assert.equal(error.payload, null);
});

for (const [name, response, code] of [
  [
    "HTML 200",
    new Response("<html>spa</html>", {
      status: 200,
      headers: { "content-type": "text/html" },
    }),
    "unexpected_content_type",
  ],
  [
    "empty 200",
    new Response("", {
      status: 200,
      headers: { "content-type": "application/json" },
    }),
    "empty_success_body",
  ],
  [
    "invalid JSON 200",
    new Response('{"broken":', {
      status: 200,
      headers: { "content-type": "application/problem+json" },
    }),
    "invalid_json",
  ],
]) {
  test(`${name} is malformed`, async () => {
    const error = await failureOf(
      fetchJson(
        "https://api.invalid/value",
        {},
        {
          timeoutMs: 100,
          fetcher: async () => response,
        },
      ),
    );
    assert.equal(error.kind, "malformed");
    assert.equal(error.code, code);
  });
}

test("versioned runtime schema rejects an incompatible 200", async () => {
  const error = await failureOf(
    fetchJson(
      "https://api.invalid/versioned",
      {},
      {
        timeoutMs: 100,
        fetcher: async () => json({ accepted: "yes" }),
        schema: {
          id: "public.example.v1",
          parse(value) {
            if (value?.accepted !== true) throw new Error("shape");
            return value;
          },
        },
      },
    ),
  );
  assert.equal(error.kind, "malformed");
  assert.equal(error.schemaId, "public.example.v1");
  assert.equal(error.payload, null);
});

test("timeout, caller abort and offline remain distinguishable", async () => {
  const hangingFetch = (_input, init) =>
    new Promise((_resolve, reject) => {
      init.signal.addEventListener("abort", () => reject(init.signal.reason));
    });

  const timedOut = await failureOf(
    fetchJson(
      "https://api.invalid/hangs",
      {},
      {
        timeoutMs: 5,
        fetcher: hangingFetch,
      },
    ),
  );
  assert.equal(timedOut.kind, "timeout");
  assert.equal(timedOut.code, "request_timeout");

  const controller = new AbortController();
  const pending = fetchJson(
    "https://api.invalid/cancel",
    {},
    {
      timeoutMs: 1_000,
      signal: controller.signal,
      fetcher: hangingFetch,
    },
  );
  controller.abort();
  const aborted = await failureOf(pending);
  assert.equal(aborted.kind, "network");
  assert.equal(aborted.code, "request_aborted");

  const offline = await failureOf(
    fetchJson(
      "https://api.invalid/offline",
      {},
      {
        timeoutMs: 100,
        fetcher: async () => {
          throw new TypeError("fetch failed");
        },
        isOnline: () => false,
      },
    ),
  );
  assert.equal(offline.kind, "network");
  assert.equal(offline.code, "offline");
});

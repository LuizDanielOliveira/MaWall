import assert from "node:assert/strict";
import test from "node:test";

import {
  fetchJson,
  HttpRequestFailure,
  kindForHttpStatus,
} from "./http-contract.ts";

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

test("classifica o contrato HTTP sem depender da mensagem do servidor", () => {
  assert.equal(kindForHttpStatus(401), "auth");
  assert.equal(kindForHttpStatus(403), "permission");
  assert.equal(kindForHttpStatus(409), "conflict");
  assert.equal(kindForHttpStatus(429), "rate");
  assert.equal(kindForHttpStatus(502), "unavailable");
  assert.equal(kindForHttpStatus(422), "validation");
});

test("HTML 502 preserva indisponibilidade e nunca vaza SyntaxError", async () => {
  const error = await failureOf(
    fetchJson(
      "https://api.invalid/orders",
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
    "body vazio",
    new Response("", {
      status: 200,
      headers: { "content-type": "application/json" },
    }),
    "empty_success_body",
  ],
  [
    "JSON invalido",
    new Response('{"broken":', {
      status: 200,
      headers: { "content-type": "application/problem+json" },
    }),
    "invalid_json",
  ],
]) {
  test(`${name} em 2xx vira malformed`, async () => {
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

test("leitura legitimamente nula: corpo JSON `null` resolve para null, sem virar malformed", async () => {
  // Contrato do fio com o servidor (JsonNullResponseInterceptor): "nao ha
  // caixa/turno aberto" trafega como o literal JSON `null`, nunca como corpo
  // vazio. O corpo vazio continua malformed (teste acima) porque e
  // indistinguivel de truncamento de proxy — o null legitimo vira ready-empty
  // PELOS DADOS nas telas, nao por excecao engolida.
  const value = await fetchJson(
    "https://api.invalid/cash-registers/current",
    {},
    {
      timeoutMs: 100,
      fetcher: async () =>
        new Response("null", {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
    },
  );
  assert.equal(value, null);
});

test("schema runtime versionado recusa 200 estruturalmente incompatível", async () => {
  const error = await failureOf(
    fetchJson(
      "https://api.invalid/versioned",
      {},
      {
        timeoutMs: 100,
        fetcher: async () => json({ accepted: "yes" }),
        schema: {
          id: "example.response.v1",
          parse(value) {
            if (value?.accepted !== true) throw new Error("shape");
            return value;
          },
        },
      },
    ),
  );
  assert.equal(error.kind, "malformed");
  assert.equal(error.code, "schema_mismatch");
  assert.equal(error.schemaId, "example.response.v1");
  assert.equal(error.payload, null);
});

test("deadline aborta inclusive fetch que nunca resolve", async () => {
  const error = await failureOf(
    fetchJson(
      "https://api.invalid/hangs",
      {},
      {
        timeoutMs: 5,
        fetcher: (_input, init) =>
          new Promise((_resolve, reject) => {
            init.signal.addEventListener("abort", () =>
              reject(init.signal.reason),
            );
          }),
      },
    ),
  );
  assert.equal(error.kind, "timeout");
  assert.equal(error.code, "request_timeout");
});

test("abort do chamador propaga sem ser falsamente chamado de timeout", async () => {
  const controller = new AbortController();
  const pending = fetchJson(
    "https://api.invalid/cancel",
    {},
    {
      timeoutMs: 1_000,
      signal: controller.signal,
      fetcher: (_input, init) =>
        new Promise((_resolve, reject) => {
          init.signal.addEventListener("abort", () =>
            reject(init.signal.reason),
          );
        }),
    },
  );
  controller.abort();
  const error = await failureOf(pending);
  assert.equal(error.kind, "network");
  assert.equal(error.code, "request_aborted");
});

test("offline é distinguido de falha de rede com o mesmo status desconhecido", async () => {
  const error = await failureOf(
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
  assert.equal(error.kind, "network");
  assert.equal(error.code, "offline");
  assert.equal(error.status, 0);
});

test("application/+json válido atravessa e 204 permanece compatível", async () => {
  const payload = await fetchJson(
    "https://api.invalid/problem",
    {},
    {
      timeoutMs: 100,
      fetcher: async () =>
        new Response('{"ok":true}', {
          status: 200,
          headers: { "content-type": "application/vnd.mawall+json" },
        }),
    },
  );
  assert.deepEqual(payload, { ok: true });

  const empty = await fetchJson(
    "https://api.invalid/delete",
    {},
    {
      timeoutMs: 100,
      fetcher: async () => new Response(null, { status: 204 }),
    },
  );
  assert.equal(empty, null);
});

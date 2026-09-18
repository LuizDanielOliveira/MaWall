import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  CourierRunError,
  fetchRun,
  parseRunView,
  reportArrived,
  reportDelivered,
  reportReturn,
  RUN_TOKEN_PATTERN,
  runPath,
  sendPosition,
} from "./api.ts";
import fixture from "./fixtures/run.json" with { type: "json" };

/*
 * O CONTRATO DO PORTAL, do lado de quem chama.
 *
 * O que estes testes prendem e o que nenhum typecheck prende: que o token so
 * viaja no CAMINHO, que nada vai para cache nem leva cookie, e que cada
 * desfecho do servidor (404 uniforme, 429, rede, 5xx, corpo torto) vira o
 * tipo de falha que a tela sabe traduzir — sem o token em mensagem nenhuma.
 */

const TOKEN = "3fV9kQzR8wL2aB7cD9eF1gH3jK5mN7pQ9rS1tU3vW5xY7zA";

type Call = { url: string; init: RequestInit };

function fetcherOf(
  respond: (call: Call) => Response | Promise<Response>,
  calls: Call[] = [],
) {
  const fetcher = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const call = { url, init: init ?? {} };
    calls.push(call);
    return respond(call);
  }) as typeof fetch;
  return { fetcher, calls };
}

const ok = (body: unknown = fixture) =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { "content-type": "application/json" },
  });

test("a fixture do desenho satisfaz o contrato inteiro", () => {
  const view = parseRunView(fixture);
  assert.equal(view.courier.name, "João Pedro");
  assert.equal(view.run.stops.length, 3);
  assert.equal(view.run.stops[1]?.payment?.method, "CASH");
  assert.equal(view.run.stops[1]?.payment?.changeForCents, 10000);
  assert.equal(view.run.stops[0]?.payment?.totalCents, null);
  assert.equal(view.today.pay.motivos.length, 1);
  assert.equal(view.positionFreshMinutes, 3);
});

test("o token so viaja no caminho: nunca em query, cabecalho ou corpo", async () => {
  const { fetcher, calls } = fetcherOf(() => ok());
  await fetchRun(TOKEN, { fetcher });
  const [call] = calls;
  assert.ok(call);
  const url = new URL(call.url, "http://loja.local");
  assert.equal(url.pathname, `/api/public/v1/run/${TOKEN}`);
  assert.equal(url.search, "");
  assert.equal(url.hash, "");
  assert.equal(
    JSON.stringify(call.init.headers ?? {}).includes(TOKEN),
    false,
    "nenhum cabecalho leva o token",
  );
  assert.equal(call.init.body, undefined);
});

test("toda chamada e no-store, sem credencial e pede JSON", async () => {
  const { fetcher, calls } = fetcherOf(() => ok());
  await fetchRun(TOKEN, { fetcher });
  await reportArrived(TOKEN, "del-1042", { fetcher });
  await reportDelivered(TOKEN, "del-1042", { fetcher });
  await reportReturn(TOKEN, { fetcher });
  await sendPosition(TOKEN, { lat: -23.5, lng: -46.6 }, { fetcher });
  assert.equal(calls.length, 5);
  for (const call of calls) {
    assert.equal(call.init.cache, "no-store");
    assert.equal(call.init.credentials, "omit");
    assert.equal(
      (call.init.headers as Record<string, string>).accept,
      "application/json",
    );
  }
});

test("as cinco rotas: metodo, sufixo e corpo exatos", async () => {
  const { fetcher, calls } = fetcherOf(() => ok());
  await fetchRun(TOKEN, { fetcher });
  await reportArrived(TOKEN, "del-1042", { fetcher });
  await reportDelivered(TOKEN, "del-1045", { fetcher });
  await reportReturn(TOKEN, { fetcher });
  await sendPosition(TOKEN, { lat: -23.556, lng: -46.69 }, { fetcher });
  const seen = calls.map((call) => [
    call.init.method,
    new URL(call.url, "http://loja.local").pathname.replace(`/run/${TOKEN}`, "/run/T"),
    call.init.body ?? null,
  ]);
  assert.deepEqual(seen, [
    ["GET", "/api/public/v1/run/T", null],
    ["POST", "/api/public/v1/run/T/stops/del-1042/arrived", null],
    ["POST", "/api/public/v1/run/T/stops/del-1045/delivered", null],
    ["POST", "/api/public/v1/run/T/return", null],
    ["POST", "/api/public/v1/run/T/position", JSON.stringify({ lat: -23.556, lng: -46.69 })],
  ]);
  // A posicao manda SO latitude e longitude — nada de precisao, altitude ou
  // velocidade, que o contrato nao pede e o servidor nao guarda.
  assert.deepEqual(Object.keys(JSON.parse(String(calls[4]?.init.body))), ["lat", "lng"]);
});

test("toda POST devolve a view, e e ela que a tela renderiza", async () => {
  const afterArrive = {
    ...fixture,
    run: {
      ...fixture.run,
      stops: fixture.run.stops.map((stop) =>
        stop.deliveryId === "del-1042"
          ? { ...stop, arrivedAt: "2026-09-18T23:02:00.000Z", canArrive: false }
          : stop,
      ),
    },
  };
  const { fetcher } = fetcherOf(() => ok(afterArrive));
  const view = await reportArrived(TOKEN, "del-1042", { fetcher });
  assert.equal(view.run.stops[1]?.arrivedAt, "2026-09-18T23:02:00.000Z");
  assert.equal(view.run.stops[1]?.canArrive, false);
});

async function failureOf(promise: Promise<unknown>): Promise<CourierRunError> {
  try {
    await promise;
  } catch (error) {
    assert.ok(error instanceof CourierRunError, `esperava CourierRunError, veio ${String(error)}`);
    return error;
  }
  assert.fail("deveria falhar");
}

test("404 e um so desfecho: gone — inexistente, vencido ou revogado", async () => {
  const { fetcher } = fetcherOf(
    () => new Response(JSON.stringify({ message: "not found" }), { status: 404, headers: { "content-type": "application/json" } }),
  );
  const error = await failureOf(fetchRun(TOKEN, { fetcher }));
  assert.equal(error.kind, "gone");
  assert.equal(error.status, 404);
  assert.equal(error.message.includes(TOKEN), false, "a mensagem nunca leva o token");
});

test("429 vira rate, com o Retry-After quando o servidor o manda", async () => {
  const { fetcher } = fetcherOf(
    () => new Response("", { status: 429, headers: { "retry-after": "60" } }),
  );
  const error = await failureOf(reportDelivered(TOKEN, "del-1042", { fetcher }));
  assert.equal(error.kind, "rate");
  assert.equal(error.retryAfterSeconds, 60);
});

test("falha de rede e 5xx tem nomes proprios, e o corpo torto e malformed", async () => {
  const network = fetcherOf(() => {
    throw new TypeError("Failed to fetch");
  });
  assert.equal((await failureOf(fetchRun(TOKEN, network))).kind, "network");

  const down = fetcherOf(() => new Response("bad gateway", { status: 502 }));
  assert.equal((await failureOf(fetchRun(TOKEN, down))).kind, "unavailable");

  const torto = fetcherOf(() => ok({ courier: { name: "x" } }));
  assert.equal((await failureOf(fetchRun(TOKEN, torto))).kind, "malformed");
});

test("campo obrigatorio ausente ou de outro tipo derruba a view inteira", () => {
  const semStops = { ...fixture, run: { ...fixture.run, stops: null } };
  assert.throws(() => parseRunView(semStops), /run\.stops: array/);
  const canDeliverTexto = {
    ...fixture,
    run: {
      ...fixture.run,
      stops: [{ ...fixture.run.stops[0], canDeliver: "sim" }],
    },
  };
  assert.throws(() => parseRunView(canDeliverTexto), /canDeliver: boolean/);
});

test("payment ausente (API mais antiga) vira null, nunca erro", () => {
  const stop = { ...fixture.run.stops[1] } as Record<string, unknown>;
  delete stop.payment;
  const view = parseRunView({ ...fixture, run: { ...fixture.run, stops: [stop] } });
  assert.equal(view.run.stops[0]?.payment, null);
});

test("campos a mais sao ignorados: o contrato pode crescer sem quebrar a tela", () => {
  const view = parseRunView({ ...fixture, novidade: true, courier: { ...fixture.courier, phone: "x" } });
  assert.equal("novidade" in view, false);
});

test("runPath codifica o token e o token tem o formato da rota", () => {
  assert.equal(runPath(TOKEN), `/run/${TOKEN}`);
  assert.equal(runPath("a b", "/return"), "/run/a%20b/return");
  assert.ok(RUN_TOKEN_PATTERN.test(TOKEN));
  assert.equal(RUN_TOKEN_PATTERN.test("curto"), false);
  assert.equal(RUN_TOKEN_PATTERN.test(`${TOKEN}?x=1`), false);
});

test("CONTRATO: a origem da API e a MESMA expressao de src/api.ts, letra a letra", () => {
  const read = (relative: string) =>
    readFileSync(fileURLToPath(new URL(relative, import.meta.url)), "utf8");
  const expression =
    'const API_ROOT = (\n  (import.meta.env?.VITE_API_URL as string | undefined) ?? "/api"\n).replace(/\\/+$/, "");\n\nconst BASE = `${API_ROOT}/public/v1`;';
  assert.ok(read("../api.ts").includes(expression), "src/api.ts mudou a resolucao da origem");
  assert.ok(read("./api.ts").includes(expression), "courier/api.ts divergiu de src/api.ts");
});

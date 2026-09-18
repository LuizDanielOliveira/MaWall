import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  CourierRunError,
  fetchRun,
  idempotencyKeyFor,
  IDEMPOTENCY_KEY_PATTERN,
  parseRunView,
  POSITION_UNUSABLE_CODE,
  reportArrived,
  reportDelivered,
  reportReturn,
  RUN_TOKEN_PATTERN,
  runPath,
  sendPosition,
  STOPS_PENDING_CODE,
} from "./api.ts";
import fixture from "./fixtures/run.json" with { type: "json" };
import semValor from "./fixtures/run-sem-valor.json" with { type: "json" };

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

/** O cabecalho como a pagina o manda — nome sem caixa, como no HTTP. */
function headerOf(call: Call, name: string): string | null {
  const headers = (call.init.headers ?? {}) as Record<string, string>;
  const found = Object.entries(headers).find(
    ([key]) => key.toLowerCase() === name,
  );
  return found ? String(found[1]) : null;
}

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
  assert.equal(view.today.pay.motivos[0]?.codigo, "DISTANCE_NOT_MEASURED");
  assert.equal(view.today.pay.motivos[0]?.faixa, null);
  assert.equal(view.positionFreshMinutes, 3);
});

/*
 * O TIPO QUE FECHA A PORTA POR ONDE O "R$ 0,00" ENTROU.
 *
 * O total do periodo chegava como `{ cents: number, ... }` em todo estado, e a
 * tela lia `cents` de um periodo em que NADA foi calculado. Agora o `estado`
 * diz quais campos existem: em `nada` NAO HA campo de centavos nenhum, nem
 * `cents` nem `centsCalculados` — nao ha numero para a tela ler nem por engano.
 */
test("o total do periodo chega discriminado: 'nada' nao tem campo de centavos", () => {
  const view = parseRunView(semValor);
  const pay = view.today.pay;
  assert.equal(pay.estado, "nada");
  assert.equal(pay.calculadas, 0);
  assert.equal(pay.pendentes, 3);
  assert.equal("cents" in pay, false, "'nada' nao pode trazer cents");
  assert.equal("centsCalculados" in pay, false, "nem centsCalculados");
  assert.equal(pay.motivos[0]?.codigo, "PAY_MODEL_UNSET");
  assert.equal(
    pay.motivos[0]?.motivo,
    "Forma de pagamento não definida para este entregador.",
  );
});

test("'parcial' traz centsCalculados e NAO traz cents; 'completo' e o contrario", () => {
  const parcial = parseRunView(fixture).today.pay;
  assert.equal(parcial.estado, "parcial");
  assert.equal("cents" in parcial, false, "parcial nao e total do periodo");
  assert.equal(parcial.estado === "parcial" && parcial.centsCalculados, 5652);
  const completo = parseRunView({
    ...fixture,
    today: {
      ...fixture.today,
      pay: {
        model: "PER_KM",
        estado: "completo",
        cents: 5652,
        calculadas: 7,
        pendentes: 0,
        motivos: [],
      },
    },
  }).today.pay;
  assert.equal(completo.estado, "completo");
  assert.equal("centsCalculados" in completo, false);
  assert.equal(completo.estado === "completo" && completo.cents, 5652);
});

test("estado desconhecido derruba a view, em vez de escolher um campo de dinheiro no escuro", () => {
  const torto = {
    ...fixture,
    today: { ...fixture.today, pay: { ...fixture.today.pay, estado: "quase" } },
  };
  assert.throws(() => parseRunView(torto), /today\.pay\.estado: nada \| parcial \| completo/);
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
  await reportReturn(TOKEN, "del-1045", { fetcher });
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
  await reportReturn(TOKEN, "del-1045", { fetcher });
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

test("os TRES relatos mandam Idempotency-Key; a posicao nao manda nenhuma", async () => {
  const { fetcher, calls } = fetcherOf(() => ok());
  await fetchRun(TOKEN, { fetcher });
  await reportArrived(TOKEN, "del-1042", { fetcher });
  await reportDelivered(TOKEN, "del-1042", { fetcher });
  await reportReturn(TOKEN, "del-1045", { fetcher });
  await sendPosition(TOKEN, { lat: -23.556, lng: -46.69 }, { fetcher });
  const keys = calls.map((call) => headerOf(call, "idempotency-key"));
  assert.deepEqual(keys, [
    // O GET nao escreve nada.
    null,
    "courier.arrived.del-1042",
    "courier.delivered.del-1042",
    "courier.return.del-1045",
    // A posicao e leitura para o kernel: chave aqui pediria um registro por
    // posicao a cada 30 s.
    null,
  ]);
  for (const key of keys.filter((value) => value !== null)) {
    assert.ok(
      IDEMPOTENCY_KEY_PATTERN.test(key),
      `${key} nao cabe no formato que o kernel aceita`,
    );
  }
});

test("a chave e ESTAVEL: duas chamadas iguais produzem a mesma, e o toque duplo vira uma escrita", async () => {
  const { fetcher, calls } = fetcherOf(() => ok());
  await reportDelivered(TOKEN, "del-1042", { fetcher });
  await reportDelivered(TOKEN, "del-1042", { fetcher });
  await reportArrived(TOKEN, "del-1042", { fetcher });
  await reportArrived(TOKEN, "del-1042", { fetcher });
  await reportReturn(TOKEN, "del-1045", { fetcher });
  await reportReturn(TOKEN, "del-1045", { fetcher });
  const keys = calls.map((call) => headerOf(call, "idempotency-key"));
  assert.equal(keys[0], keys[1]);
  assert.equal(keys[2], keys[3]);
  assert.equal(keys[4], keys[5]);
  // E a chave nao depende de relogio nem de sorteio: a mesma intencao,
  // reconstruida do zero, da a mesma chave.
  assert.equal(keys[0], idempotencyKeyFor("delivered", "del-1042"));
});

test("a chave distingue acao e alvo — e NUNCA carrega o token", () => {
  const distintas = new Set([
    idempotencyKeyFor("arrived", "del-1042"),
    idempotencyKeyFor("delivered", "del-1042"),
    idempotencyKeyFor("return", "del-1042"),
    idempotencyKeyFor("arrived", "del-1045"),
  ]);
  assert.equal(distintas.size, 4);
  for (const key of distintas) {
    assert.equal(key.includes(TOKEN), false, "a chave vai em cabecalho, e cabecalho vira log");
    assert.ok(IDEMPOTENCY_KEY_PATTERN.test(key));
  }
});

test("a chave cabe no formato mesmo com id estranho ou enorme, e recusa alvo vazio", () => {
  const sujo = idempotencyKeyFor("delivered", "del/10 42#x");
  assert.equal(sujo, "courier.delivered.del-10-42-x");
  assert.ok(IDEMPOTENCY_KEY_PATTERN.test(sujo));
  const gigante = idempotencyKeyFor("arrived", "d".repeat(400));
  assert.ok(IDEMPOTENCY_KEY_PATTERN.test(gigante));
  assert.ok(gigante.length <= 200);
  // Determinismo tambem no caso torto: duas vezes, a mesma chave.
  assert.equal(gigante, idempotencyKeyFor("arrived", "d".repeat(400)));
  assert.throws(() => idempotencyKeyFor("return", ""), /without_target/);
});

test("409 COURIER_RUN_STOPS_PENDING no Voltei vira conflito COM o codigo", async () => {
  const { fetcher } = fetcherOf(
    () =>
      new Response(JSON.stringify({ code: STOPS_PENDING_CODE, message: "x" }), {
        status: 409,
        headers: { "content-type": "application/json" },
      }),
  );
  const error = await failureOf(reportReturn(TOKEN, "del-1045", { fetcher }));
  assert.equal(error.kind, "conflict");
  assert.equal(error.code, STOPS_PENDING_CODE);
});

test("400 COURIER_POSITION_UNUSABLE e descarte, nao falha de rede", async () => {
  const { fetcher } = fetcherOf(
    () =>
      new Response(JSON.stringify({ code: POSITION_UNUSABLE_CODE }), {
        status: 400,
        headers: { "content-type": "application/json" },
      }),
  );
  const error = await failureOf(
    sendPosition(TOKEN, { lat: 999, lng: 999 }, { fetcher }),
  );
  assert.equal(error.kind, "unusable");
  // Um 400 sem codigo conhecido continua sendo uma falha comum.
  const outro = fetcherOf(() => new Response("", { status: 400 }));
  assert.equal((await failureOf(fetchRun(TOKEN, outro))).kind, "other");
});

test("um `code` fora do formato do servidor e ignorado, nunca adotado", async () => {
  const { fetcher } = fetcherOf(
    () =>
      new Response(JSON.stringify({ code: "<script>alert(1)</script>" }), {
        status: 409,
        headers: { "content-type": "application/json" },
      }),
  );
  const error = await failureOf(reportReturn(TOKEN, "del-1045", { fetcher }));
  assert.equal(error.kind, "conflict");
  assert.equal(error.code, null);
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

/*
 * O SERVIDOR DECLARA `history[].dispatchedAt` NULAVEL (`CourierPortalHistoryItem`,
 * `courier-link.service.ts`) — a coluna e nulavel e `unassign` a zera numa
 * entrega que pode ja ter saido. Como `parseRunView` e o schema de TODA
 * resposta, exigir `string` aqui derrubava a view inteira (`malformed`) por
 * causa de UMA linha do historico de 30 dias: sumiam as paradas, "Cheguei",
 * "Entreguei" e "Voltei".
 */
test("dispatchedAt nulo no historico e contrato, nao resposta torta", () => {
  const history = [
    { ...fixture.history[0], dispatchedAt: null },
    ...fixture.history.slice(1),
  ];
  const view = parseRunView({ ...fixture, history });
  assert.equal(view.history[0]?.dispatchedAt, null);
  assert.equal(view.history.length, fixture.history.length);
  assert.equal(view.run.stops.length, 3, "a rota inteira continua legivel");
});

test("campos a mais sao ignorados: o contrato pode crescer sem quebrar a tela", () => {
  const view = parseRunView({ ...fixture, novidade: true, courier: { ...fixture.courier, phone: "x" } });
  assert.equal("novidade" in view, false);
});

/*
 * A POSICAO E A UNICA ROTA QUE PODE RESPONDER DE DUAS FORMAS.
 *
 * Devolver a view inteira a cada batida custava ~3 000 calculos de pagamento,
 * duas vezes por minuto por entregador; a API esta trocando isso por uma
 * confirmacao barata. A pagina tem de aceitar as duas SEM erro na tela: a
 * posicao foi gravada, e a recarga de 60 s traz o estado.
 */
test("a posicao aceita a view inteira e tambem a confirmacao barata", async () => {
  const fix = { lat: -23.556, lng: -46.69 };

  const comView = fetcherOf(() => ok());
  const view = await sendPosition(TOKEN, fix, comView);
  assert.equal(view?.run.stops.length, 3, "veio view, a tela usa");

  const barata = fetcherOf(() =>
    ok({ ok: true, serverNow: "2026-09-18T23:00:00.000Z" }),
  );
  assert.equal(await sendPosition(TOKEN, fix, barata), null);

  const semCorpo = fetcherOf(() => new Response(null, { status: 204 }));
  assert.equal(await sendPosition(TOKEN, fix, semCorpo), null);
});

test("o corpo torto da posicao nao e erro; o dos relatos continua sendo", async () => {
  const fix = { lat: -23.556, lng: -46.69 };
  const torto = fetcherOf(() => ok({ qualquer: "coisa" }));
  assert.equal(await sendPosition(TOKEN, fix, torto), null);
  // O mesmo corpo num relato continua derrubando a resposta: la a tela DEPENDE
  // da view devolvida para mudar a parada.
  assert.equal(
    (await failureOf(reportDelivered(TOKEN, "del-1042", torto))).kind,
    "malformed",
  );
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

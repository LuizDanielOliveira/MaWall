import assert from "node:assert/strict";
import { readFileSync } from "../../../../scripts/lib/read-contract-source.mjs";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  commandBody,
  commandKey,
  CourierRunError,
  DELIVERY_CODE_LOCKED,
  DELIVERY_CODE_WRONG,
  fetchChanges,
  fetchRun,
  freshIdempotencyKey,
  idempotencyKeyFor,
  IDEMPOTENCY_KEY_PATTERN,
  newIntentId,
  parseRunView,
  POSITION_UNUSABLE_CODE,
  reportArrived,
  reportDelivered,
  reportReturn,
  RUN_TOKEN_PATTERN,
  runPath,
  sendPosition,
  STOPS_PENDING_CODE,
  verifyDeliveryCode,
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
  await reportDelivered(TOKEN, "del-1042", null, { fetcher });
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

test("as seis rotas: metodo, sufixo e corpo exatos", async () => {
  const { fetcher, calls } = fetcherOf(() => ok());
  await fetchRun(TOKEN, { fetcher });
  await reportArrived(TOKEN, "del-1042", { fetcher });
  await reportDelivered(TOKEN, "del-1045", null, { fetcher });
  await reportReturn(TOKEN, "del-1045", { fetcher });
  await sendPosition(TOKEN, { lat: -23.556, lng: -46.69 }, { fetcher });
  await verifyDeliveryCode(TOKEN, "del-1045", "482915", { fetcher });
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
    // A sexta chegou em 19/09/2026 com o codigo da porta. Ela entra DEPOIS da
    // posicao para os indices lidos abaixo continuarem apontando para a mesma
    // chamada de sempre.
    ["POST", "/api/public/v1/run/T/stops/del-1045/code", JSON.stringify({ code: "482915" })],
  ]);
  // Sem metadados observados, o corpo legado continua so latitude/longitude.
  assert.deepEqual(Object.keys(JSON.parse(String(calls[4]?.init.body))), ["lat", "lng"]);
});

test("GPS serializes only observed metadata and omits undefined fields without leaking extra input", async () => {
  const { fetcher, calls } = fetcherOf(() => ok());
  const base = { lat: -23.556, lng: -46.69 };
  const observed = { ...base, accuracyMeters: 12.5, recordedAt: "2026-10-23T12:00:00.000Z" };
  const withExtra = { ...observed, altitude: 25 };
  await sendPosition(TOKEN, withExtra, { fetcher });
  await sendPosition(TOKEN, { ...base, accuracyMeters: undefined, recordedAt: undefined }, { fetcher });
  assert.deepEqual(calls.map((call) => call.init.body), [
    JSON.stringify(observed),
    JSON.stringify(base),
  ]);
});

test("os TRES relatos e o CODIGO mandam Idempotency-Key; so a posicao nao manda", async () => {
  const { fetcher, calls } = fetcherOf(() => ok());
  await fetchRun(TOKEN, { fetcher });
  await reportArrived(TOKEN, "del-1042", { fetcher });
  await reportDelivered(TOKEN, "del-1042", null, { fetcher });
  await reportReturn(TOKEN, "del-1045", { fetcher });
  await sendPosition(TOKEN, { lat: -23.556, lng: -46.69 }, { fetcher });
  await verifyDeliveryCode(TOKEN, "del-1045", "482915", { fetcher });
  const keys = calls.map((call) => headerOf(call, "idempotency-key"));
  assert.deepEqual(keys.slice(0, 5), [
    // O GET nao escreve nada.
    null,
    "courier.arrived.del-1042",
    "courier.delivered.del-1042",
    "courier.return.del-1045",
    // A posicao e leitura para o kernel: chave aqui pediria um registro por
    // posicao a cada 30 s.
    null,
  ]);
  // O codigo da porta MANDA chave — o kernel recusa toda mutacao sem ela —,
  // so que sorteada: ela nao pode ser prevista a partir da acao e do alvo,
  // porque uma chave deterministica congelaria o primeiro digito errado no
  // recibo e prenderia a entrega.
  assert.notEqual(keys[5], null);
  assert.ok(String(keys[5]).startsWith("courier.code."));
  assert.notEqual(keys[5], idempotencyKeyFor("delivered", "del-1045"));
  for (const key of keys.filter((value) => value !== null)) {
    assert.ok(
      IDEMPOTENCY_KEY_PATTERN.test(key),
      `${key} nao cabe no formato que o kernel aceita`,
    );
  }
});

test("a chave e ESTAVEL: duas chamadas iguais produzem a mesma, e o toque duplo vira uma escrita", async () => {
  const { fetcher, calls } = fetcherOf(() => ok());
  await reportDelivered(TOKEN, "del-1042", null, { fetcher });
  await reportDelivered(TOKEN, "del-1042", null, { fetcher });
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
  const error = await failureOf(reportDelivered(TOKEN, "del-1042", null, { fetcher }));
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

test("Entregas V3 3.6: o canal de mudancas — GET com a revisao na query, token so no caminho, sem cache, corpo so revisao e relogio", async () => {
  const { fetcher, calls } = fetcherOf(() =>
    ok({ revision: 12, serverNow: "2026-09-18T22:58:00.000Z", extra: "x" }),
  );
  assert.deepEqual(await fetchChanges(TOKEN, 11, { fetcher }), {
    revision: 12,
    serverNow: "2026-09-18T22:58:00.000Z",
  });
  const [call] = calls;
  const url = new URL(call!.url, "https://portal.example");
  assert.equal(url.pathname.endsWith(`/public/v1/run/${TOKEN}/changes`), true);
  assert.equal(url.search, "?after=11");
  assert.equal(url.search.includes(TOKEN), false, "o token nunca vai na query");
  assert.equal(call!.init.method, "GET");
  assert.equal(call!.init.cache, "no-store");
  assert.equal(call!.init.credentials, "omit");
  assert.equal(headerOf(call!, "idempotency-key"), null);
  // O cursor sai inteiro e nunca negativo.
  await fetchChanges(TOKEN, -3.7, { fetcher });
  assert.equal(new URL(calls[1]!.url, "https://x.example").search, "?after=0");
});

test("Entregas V3 3.6: os desfechos do canal — 404 e gone, 503 traz o Retry-After, corpo torto e malformed", async () => {
  const gone = fetcherOf(
    () =>
      new Response(JSON.stringify({ message: "Link não encontrado" }), {
        status: 404,
        headers: { "content-type": "application/json" },
      }),
  );
  assert.equal((await failureOf(fetchChanges(TOKEN, 1, gone))).kind, "gone");
  const cheio = fetcherOf(
    () => new Response("", { status: 503, headers: { "retry-after": "15" } }),
  );
  const busy = await failureOf(fetchChanges(TOKEN, 1, cheio));
  assert.equal(busy.kind, "unavailable");
  assert.equal(busy.retryAfterSeconds, 15);
  for (const body of [
    { revision: 1.5, serverNow: "x" },
    { revision: "12", serverNow: "x" },
    { revision: 12 },
    [],
  ]) {
    const torto = fetcherOf(() => ok(body));
    assert.equal((await failureOf(fetchChanges(TOKEN, 1, torto))).kind, "malformed");
  }
  const rede = fetcherOf(() => {
    throw new TypeError("Failed to fetch");
  });
  assert.equal((await failureOf(fetchChanges(TOKEN, 1, rede))).kind, "network");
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
    (await failureOf(reportDelivered(TOKEN, "del-1042", null, torto))).kind,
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

test("CONTRATO: portal e loja usam o mesmo resolvedor leve da origem da API", () => {
  const read = (relative: string) =>
    readFileSync(fileURLToPath(new URL(relative, import.meta.url)), "utf8").replace(/\r\n/g, "\n");
  const expression =
    'const API_ROOT = publicApiRoot(import.meta.env?.VITE_API_URL);\n\nconst BASE = `${API_ROOT}/public/v1`;';
  assert.ok(read("../api.ts").includes(expression), "src/api.ts mudou a resolucao da origem");
  assert.ok(read("./api.ts").includes(expression), "courier/api.ts divergiu de src/api.ts");
});

/*
 * O CODIGO DA PORTA — a rota, e a chave que ela manda.
 *
 * ATE 19/09/2026 ESTE CASO PRENDIA O CONTRARIO: que a rota ia SEM chave,
 * "porque o controlador nao declara `@RequireIdempotency`". O controlador de
 * fato nao declarava — e por isso a rota respondia 500
 * `IDEMPOTENCY_POLICY_MISSING` em producao, ja que o interceptor do kernel e
 * global e recusa toda mutacao sem politica. O caso carimbava o defeito.
 *
 * Agora a rota tem recibo, e o que este caso prende e o que de fato protege a
 * entrega: a chave vai, e e SORTEADA A CADA ENVIO. Uma chave deterministica
 * faria o recibo devolver o primeiro digito errado para sempre.
 */
test("o codigo vai em rota propria, com o corpo {code} e chave NOVA a cada envio", async () => {
  const { fetcher, calls } = fetcherOf(() => ok());
  await verifyDeliveryCode(TOKEN, "del-1045", "482915", { fetcher });
  const call = calls[0];
  assert.equal(call?.init.method, "POST");
  assert.equal(
    new URL(String(call?.url), "http://loja.local").pathname.replace(
      `/run/${TOKEN}`,
      "/run/T",
    ),
    "/api/public/v1/run/T/stops/del-1045/code",
  );
  assert.equal(call?.init.body, JSON.stringify({ code: "482915" }));
  const primeira = headerOf(call!, "idempotency-key");
  assert.ok(
    primeira && IDEMPOTENCY_KEY_PATTERN.test(primeira),
    "o codigo tem de mandar uma chave que o kernel aceite",
  );
  // O token continua so no caminho, e o corpo leva o codigo e nada mais.
  assert.deepEqual(Object.keys(JSON.parse(String(call?.init.body))), ["code"]);
  assert.equal(String(call?.init.body).includes(TOKEN), false);
  // E a chave nunca carrega o codigo digitado: ela viaja em cabecalho, e
  // cabecalho vira log de proxy.
  assert.equal(primeira.includes("482915"), false);
  assert.equal(primeira.includes(TOKEN), false);

  // DOIS ENVIOS, DUAS CHAVES. E o que faz o segundo "Conferir" ser um comando
  // novo em vez do replay eterno da primeira recusa.
  await verifyDeliveryCode(TOKEN, "del-1045", "482915", { fetcher });
  const segunda = headerOf(calls[1]!, "idempotency-key");
  assert.notEqual(segunda, primeira);
});

test("a chave do codigo nao e previsivel a partir da entrega", () => {
  const chaves = new Set(
    Array.from({ length: 50 }, () => freshIdempotencyKey()),
  );
  assert.equal(chaves.size, 50, "chave repetida vira replay da recusa anterior");
  for (const chave of chaves) {
    assert.ok(IDEMPOTENCY_KEY_PATTERN.test(chave));
    assert.ok(chave.startsWith("courier.code."));
  }
});

test("400 DELIVERY_CODE_WRONG traz o codigo do servidor E as tentativas restantes", async () => {
  const { fetcher } = fetcherOf(
    () =>
      new Response(
        JSON.stringify({
          code: DELIVERY_CODE_WRONG,
          message: "Código errado. Confira com o cliente.",
          restantes: 3,
        }),
        { status: 400, headers: { "content-type": "application/json" } },
      ),
  );
  const error = await failureOf(
    verifyDeliveryCode(TOKEN, "del-1045", "111111", { fetcher }),
  );
  assert.equal(error.kind, "other");
  assert.equal(error.status, 400);
  assert.equal(error.code, DELIVERY_CODE_WRONG);
  assert.equal(error.restantes, 3);
  // E nunca o que ele digitou: a mensagem do erro e o codigo de transporte.
  assert.equal(error.message.includes("111111"), false);
});

test("409 DELIVERY_CODE_LOCKED e conflito nomeado; contagem torta vira 'nao sei'", async () => {
  const travada = fetcherOf(
    () =>
      new Response(JSON.stringify({ code: DELIVERY_CODE_LOCKED, message: "x" }), {
        status: 409,
        headers: { "content-type": "application/json" },
      }),
  );
  const error = await failureOf(
    verifyDeliveryCode(TOKEN, "del-1045", "111111", { fetcher: travada.fetcher }),
  );
  assert.equal(error.kind, "conflict");
  assert.equal(error.code, DELIVERY_CODE_LOCKED);
  assert.equal(error.restantes, null, "o 409 da trava nao conta tentativa");
  /*
   * UM NUMERO QUE NAO E NUMERO NAO VIRA NUMERO. Sem esta regra, `restantes:
   * "tres"` chegaria a tela como contagem e a frase diria uma quantidade que o
   * servidor nunca afirmou — a mesma falta do "R$ 0,00".
   */
  const torta = fetcherOf(
    () =>
      new Response(
        JSON.stringify({ code: DELIVERY_CODE_WRONG, restantes: "tres" }),
        { status: 400, headers: { "content-type": "application/json" } },
      ),
  );
  const outro = await failureOf(
    verifyDeliveryCode(TOKEN, "del-1045", "111111", { fetcher: torta.fetcher }),
  );
  assert.equal(outro.restantes, null);
});

/*
 * A DECLARACAO DE COMO O CLIENTE PAGOU (26/09/2026) — o corpo opcional do
 * "Entreguei", e a chave que NAO muda com ele.
 */
test("o 'Entreguei' com declaracao leva o corpo exato — e sem declaracao continua SEM corpo", async () => {
  const { fetcher, calls } = fetcherOf(() => ok());
  await reportDelivered(TOKEN, "del-1045", null, { fetcher });
  await reportDelivered(
    TOKEN,
    "del-1045",
    { paymentMethod: "DEBIT_MACHINE" },
    { fetcher },
  );
  await reportDelivered(
    TOKEN,
    "del-1042",
    { paymentMethod: "CASH", tenderedCents: 10000 },
    { fetcher },
  );
  // Sem declaracao: o POST de sempre, sem corpo e sem content-type — a API
  // anterior a esta frente le exatamente o mesmo toque.
  assert.equal(calls[0]?.init.body, undefined);
  assert.equal(headerOf(calls[0]!, "content-type"), null);
  // Forma sem nota: a nota AUSENTE nao vira `null` no corpo. Nulo e ausente
  // sao a mesma coisa para o servidor, e o fingerprint do kernel nao pode
  // divergir por serializacao.
  assert.equal(
    calls[1]?.init.body,
    JSON.stringify({ paymentMethod: "DEBIT_MACHINE" }),
  );
  assert.deepEqual(Object.keys(JSON.parse(String(calls[1]?.init.body))), [
    "paymentMethod",
  ]);
  assert.equal(headerOf(calls[1]!, "content-type"), "application/json");
  assert.equal(
    calls[2]?.init.body,
    JSON.stringify({ paymentMethod: "CASH", tenderedCents: 10000 }),
  );
  // O token continua so no caminho: nunca no corpo.
  for (const call of calls)
    assert.equal(String(call.init.body ?? "").includes(TOKEN), false);
});

test("a declaracao acompanha a RETENTATIVA da mesma chave: mesma chave, mesmo corpo", async () => {
  /*
   * Rede ruim: o primeiro toque nao sai da maquina. O segundo — o mesmo dedo,
   * a mesma escolha — tem de produzir a MESMA chave e o MESMO corpo, senao o
   * recibo do servidor nao casa e a entrega e gravada duas vezes (ou o kernel
   * recusa a retentativa legitima como conflito).
   */
  const declaration = { paymentMethod: "CREDIT_MACHINE" } as const;
  const rede = fetcherOf(() => {
    throw new TypeError("Failed to fetch");
  });
  assert.equal(
    (await failureOf(reportDelivered(TOKEN, "del-1045", declaration, rede)))
      .kind,
    "network",
  );
  const depois = fetcherOf(() => ok());
  await reportDelivered(TOKEN, "del-1045", declaration, depois);
  assert.equal(
    headerOf(rede.calls[0]!, "idempotency-key"),
    headerOf(depois.calls[0]!, "idempotency-key"),
  );
  assert.equal(
    headerOf(depois.calls[0]!, "idempotency-key"),
    idempotencyKeyFor("delivered", "del-1045"),
  );
  assert.equal(rede.calls[0]?.init.body, depois.calls[0]?.init.body);
  // E a chave nao depende do corpo: com ou sem declaracao, a mesma intencao
  // ("entreguei esta parada") tem a mesma chave — o corpo e que distingue.
  const sem = fetcherOf(() => ok());
  await reportDelivered(TOKEN, "del-1045", null, sem);
  assert.equal(
    headerOf(sem.calls[0]!, "idempotency-key"),
    headerOf(depois.calls[0]!, "idempotency-key"),
  );
});

test("payment.declared e needsDeclaration: a fixture os traz; a API anterior nao — null e false", () => {
  const view = parseRunView(fixture);
  assert.deepEqual(
    view.run.stops.map((stop) => stop.payment?.needsDeclaration),
    // Ja pago, dinheiro com nota combinada, cartao na porta (credito x debito).
    [false, false, true],
  );
  assert.deepEqual(
    view.run.stops.map((stop) => stop.payment?.declared),
    [null, null, null],
  );
  // Painel e Portal sobem em servicos diferentes: a API anterior a esta frente
  // manda o pagamento sem os dois campos, e "nao pede, nao declarou" e a
  // verdade historica de toda parada criada antes dela.
  const antiga = {
    ...fixture.run.stops[2],
    payment: { method: "CARD_ON_DELIVERY", changeForCents: null, totalCents: 12990 },
  };
  const velha = parseRunView({
    ...fixture,
    run: { ...fixture.run, stops: [antiga] },
  });
  assert.equal(velha.run.stops[0]?.payment?.needsDeclaration, false);
  assert.equal(velha.run.stops[0]?.payment?.declared, null);
  // Declarada: forma, nota e hora como o servidor gravou.
  const at = "2026-09-26T20:00:00.000Z";
  const declarada = parseRunView({
    ...fixture,
    run: {
      ...fixture.run,
      stops: [
        {
          ...fixture.run.stops[2],
          payment: {
            ...fixture.run.stops[2]!.payment,
            declared: { method: "DEBIT_MACHINE", tenderedCents: null, at },
            needsDeclaration: false,
          },
        },
      ],
    },
  });
  assert.deepEqual(declarada.run.stops[0]?.payment?.declared, {
    method: "DEBIT_MACHINE",
    tenderedCents: null,
    at,
  });
  // Declaracao sem hora e resposta torta, nao uma declaracao sem hora.
  assert.throws(
    () =>
      parseRunView({
        ...fixture,
        run: {
          ...fixture.run,
          stops: [
            {
              ...fixture.run.stops[2],
              payment: {
                ...fixture.run.stops[2]!.payment,
                declared: { method: "CASH", tenderedCents: 1000 },
              },
            },
          ],
        },
      }),
    /declared\.at: string/,
  );
});

test("requiresCode: a fixture pede codigo na terceira parada, e a API antiga nao pede em nenhuma", () => {
  const view = parseRunView(fixture);
  assert.deepEqual(
    view.run.stops.map((stop) => stop.requiresCode),
    [false, false, true],
  );
  // Painel e Portal sobem em servicos diferentes: numa API anterior a esta
  // frente o campo nao vem, e "nao pede codigo" e a verdade historica de toda
  // entrega criada antes dela.
  const antiga = { ...fixture.run.stops[2] } as Record<string, unknown>;
  delete antiga.requiresCode;
  const velha = parseRunView({
    ...fixture,
    run: { ...fixture.run, stops: [antiga] },
  });
  assert.equal(velha.run.stops[0]?.requiresCode, false);
});

/*
 * ENTREGAS V3 — revisao, corrida, tentativa e desfecho do comando.
 *
 * A API de hoje NAO manda nenhum deles, e a tela tem de continuar lendo a view
 * exatamente como lia: cada campo novo e opcional (`null` quando falta). Quando
 * vem, vem conferido: uma revisao que nao e inteira ordenaria a tela por um
 * numero que o servidor nao mandou.
 */
const semCamposV3 = (value: ReturnType<typeof parseRunView>) => {
  const { sync: _sync, command: _command, run, ...rest } = value;
  const {
    id: _id,
    dispatchedAt: _at,
    legacy: _legacy,
    stops,
    ...runRest
  } = run;
  return {
    ...rest,
    run: {
      ...runRest,
      stops: stops.map(({ attempt: _attempt, ...stop }) => stop),
    },
  };
};

test("Entregas V3: os campos novos sao opcionais — a view de hoje le igual, com null no lugar", () => {
  const hoje = parseRunView(fixture);
  assert.equal(hoje.sync, null);
  assert.equal(hoje.command, null);
  assert.equal(hoje.run.id, null);
  assert.equal(hoje.run.dispatchedAt, null);
  assert.equal(hoje.run.legacy, null);
  assert.deepEqual(
    hoje.run.stops.map((stop) => stop.attempt),
    [null, null, null],
  );
  const v3 = parseRunView({
    ...fixture,
    sync: { revision: 11, channel: "changes-v1" },
    command: {
      outcome: "already-applied",
      target: { deliveryId: "del-1042", runId: "run-A", attempt: 2 },
    },
    run: {
      ...fixture.run,
      id: "run-A",
      dispatchedAt: "2026-09-18T22:30:00.000Z",
      legacy: false,
      stops: fixture.run.stops.map((stop) => ({
        ...stop,
        attempt: { runId: "run-A", no: 2 },
      })),
    },
  });
  assert.deepEqual(v3.sync, { revision: 11, channel: "changes-v1" });
  assert.deepEqual(v3.command, {
    outcome: "already-applied",
    target: { deliveryId: "del-1042", runId: "run-A", attempt: 2 },
  });
  assert.equal(v3.run.id, "run-A");
  assert.equal(v3.run.dispatchedAt, "2026-09-18T22:30:00.000Z");
  assert.equal(v3.run.legacy, false);
  assert.deepEqual(v3.run.stops[1]?.attempt, { runId: "run-A", no: 2 });
  // Tudo o que existia antes sai IDENTICO nas duas leituras.
  assert.deepEqual(semCamposV3(v3), semCamposV3(hoje));
  // Um canal que esta tela nao conhece nao e erro: ela so nao o usa.
  assert.equal(
    parseRunView({ ...fixture, sync: { revision: 3, channel: "changes-v9" } })
      .sync?.channel,
    null,
  );
  // O alvo do comando pode vir sem tentativa (API legada da corrida).
  assert.deepEqual(
    parseRunView({
      ...fixture,
      command: { outcome: "applied", target: { deliveryId: null } },
    }).command,
    {
      outcome: "applied",
      target: { deliveryId: null, runId: null, attempt: null },
    },
  );
});

test("Entregas V3 3.4: a reserva da proxima saida e opcional; presente, vem conferida e so com codigo, bairro e itens", () => {
  assert.equal(parseRunView(fixture).reservation, null);
  assert.equal(parseRunView({ ...fixture, reservation: null }).reservation, null);
  const view = parseRunView({
    ...fixture,
    reservation: {
      stops: [
        {
          deliveryId: "del-2001",
          code: "#D-2001",
          neighborhood: null,
          items: [{ name: "Pizza", quantity: 2 }, { name: "Suco" }],
          // Campo a mais (ou que uma API futura mande) nao entra na tela.
          customerName: "Nao deveria vir",
        },
      ],
    },
  });
  assert.deepEqual(view.reservation, {
    stops: [
      {
        deliveryId: "del-2001",
        code: "#D-2001",
        neighborhood: null,
        items: [
          { name: "Pizza", quantity: 2 },
          { name: "Suco", quantity: 1 },
        ],
      },
    ],
  });
  assert.throws(
    () => parseRunView({ ...fixture, reservation: { stops: {} } }),
    /reservation\.stops: array/,
  );
  assert.throws(
    () =>
      parseRunView({
        ...fixture,
        reservation: { stops: [{ deliveryId: 1, code: "x", items: [] }] },
      }),
    /reservation\.stops\[0\]\.deliveryId: string/,
  );
});

test("Entregas V3: revisao e tentativa sao inteiros, e o desfecho e um dos tres — senao a view e torta", () => {
  for (const revision of [10.5, "10", -1, Number.MAX_SAFE_INTEGER + 1, null]) {
    assert.throws(
      () => parseRunView({ ...fixture, sync: { revision, channel: null } }),
      /sync\.revision: integer/,
      String(revision),
    );
  }
  assert.throws(
    () =>
      parseRunView({
        ...fixture,
        run: {
          ...fixture.run,
          stops: [
            { ...fixture.run.stops[0], attempt: { runId: "r", no: 1.5 } },
          ],
        },
      }),
    /run\.stops\[0\]\.attempt\.no: integer/,
  );
  assert.throws(
    () =>
      parseRunView({
        ...fixture,
        command: { outcome: "done", target: {} },
      }),
    /command\.outcome/,
  );
  assert.throws(
    () => parseRunView({ ...fixture, command: { outcome: "applied" } }),
    /command\.target: object/,
  );
  assert.throws(
    () => parseRunView({ ...fixture, run: { ...fixture.run, legacy: "sim" } }),
    /run\.legacy: boolean/,
  );
});

test("o envelope do comando leva a MESMA chave de hoje; o sinal cancela a chamada", async () => {
  const { fetcher, calls } = fetcherOf(() => ok());
  // A chave que o envelope carrega (`commandKey`) e a que a rota calcularia.
  await reportArrived(TOKEN, "del-1042", {
    fetcher,
    idempotencyKey: commandKey("arrive", "del-1042", "x"),
  });
  await reportDelivered(TOKEN, "del-1042", null, {
    fetcher,
    idempotencyKey: commandKey("deliver", "del-1042", "x"),
  });
  await reportReturn(TOKEN, "del-1045", {
    fetcher,
    idempotencyKey: commandKey("return", "del-1045", "x"),
  });
  const intent = newIntentId();
  assert.match(intent, /^[0-9a-f]{32}$/);
  await verifyDeliveryCode(TOKEN, "del-1045", "482915", {
    fetcher,
    idempotencyKey: commandKey("code", "del-1045", intent),
  });
  assert.deepEqual(
    calls.map((call) => headerOf(call, "idempotency-key")),
    [
      idempotencyKeyFor("arrived", "del-1042"),
      idempotencyKeyFor("delivered", "del-1042"),
      idempotencyKeyFor("return", "del-1045"),
      `courier.code.${intent}`,
    ],
  );
  // O corpo continua o de hoje: sem corrida, sem tentativa.
  assert.equal(calls[1]?.init.body, undefined);
  assert.equal(calls[3]?.init.body, JSON.stringify({ code: "482915" }));
  // Cancelada (link vencido, pagina desmontada), a chamada nao vira view.
  const controller = new AbortController();
  const hanging = fetcherOf(
    (call) =>
      new Promise<Response>((_resolve, reject) =>
        call.init.signal?.addEventListener("abort", () =>
          reject(new DOMException("aborted", "AbortError")),
        ),
      ),
  );
  const pending = fetchRun(TOKEN, {
    fetcher: hanging.fetcher,
    signal: controller.signal,
  });
  controller.abort();
  await assert.rejects(pending, (error: unknown) => {
    assert.ok(error instanceof CourierRunError);
    assert.equal(error.kind, "network");
    return true;
  });
});

/*
 * ENTREGAS V3 3.3 — O ENVELOPE V2: chave da intencao e corpo com a tentativa.
 */
test("envelope v2: a chave e da intencao (tipo, corrida, entrega, tentativa, gesto) e cabe no alfabeto do kernel", () => {
  const run = "5d7b3c2a-1f4e-4c8b-9a6d-2e1f0c9b8a71";
  const intent = newIntentId();
  const identity = { runId: run, attempt: 2 };
  const keys = [
    commandKey("arrive", "del-1042", intent, identity),
    commandKey("deliver", "del-1042", intent, identity),
    commandKey("code", "del-1042", intent, identity),
    commandKey("return", "del-1045", intent, { runId: run, attempt: null }),
    commandKey("deliver", "del-1042", intent, { runId: null, attempt: 0 }),
  ];
  assert.deepEqual(keys, [
    `courier.v2.arrive.${run}.del-1042.2.${intent}`,
    `courier.v2.deliver.${run}.del-1042.2.${intent}`,
    `courier.v2.code.${run}.del-1042.2.${intent}`,
    `courier.v2.return.${run}.run.0.${intent}`,
    `courier.v2.deliver.legacy.del-1042.0.${intent}`,
  ]);
  for (const key of keys) {
    assert.match(key, IDEMPOTENCY_KEY_PATTERN);
    assert.ok(key.length <= 200);
  }
  // Um gesto novo e outra chave; o mesmo gesto, a mesma.
  assert.notEqual(
    commandKey("deliver", "del-1042", newIntentId(), identity),
    keys[1],
  );
  assert.equal(commandKey("deliver", "del-1042", intent, identity), keys[1]);
  // Texto do servidor fora do alfabeto (ou o ponto separador) nao quebra a
  // chave: vira hifen, e o tamanho fica dentro dos 200.
  const torta = commandKey("deliver", "del/10.42#x", intent, {
    runId: "r".repeat(300),
    attempt: 1,
  });
  assert.match(torta, IDEMPOTENCY_KEY_PATTERN);
  assert.equal(torta.split(".").length, 7);
  // Sem tentativa anunciada: a chave de antes, byte a byte.
  assert.equal(
    commandKey("deliver", "del-1042", intent),
    idempotencyKeyFor("delivered", "del-1042"),
  );
});

test("envelope v2: o corpo leva a tentativa junto do toque; o legado e o de antes; o corpo do envelope e o que viaja", async () => {
  const run = "5d7b3c2a-1f4e-4c8b-9a6d-2e1f0c9b8a71";
  const identity = { runId: run, attempt: 2 };
  assert.deepEqual(commandBody("arrive", identity, null), {
    runId: run,
    attempt: 2,
  });
  assert.deepEqual(
    commandBody("deliver", identity, { paymentMethod: "CASH", tenderedCents: 5000 }),
    { runId: run, attempt: 2, paymentMethod: "CASH", tenderedCents: 5000 },
  );
  assert.deepEqual(commandBody("code", identity, { code: "482915" }), {
    runId: run,
    attempt: 2,
    code: "482915",
  });
  // A parada sem corrida diz so o numero; o "Voltei" so a corrida.
  assert.deepEqual(
    commandBody("arrive", { runId: null, attempt: 0 }, null),
    { attempt: 0 },
  );
  assert.deepEqual(commandBody("return", { runId: run, attempt: null }, null), {
    runId: run,
  });
  assert.equal(commandBody("return", { runId: null, attempt: null }, null), null);
  // Legado: exatamente o corpo de antes.
  assert.equal(commandBody("arrive", null, null), null);
  assert.deepEqual(commandBody("code", null, { code: "482915" }), {
    code: "482915",
  });

  // O CORPO DO ENVELOPE vence o corpo legado da rota — e sai byte a byte.
  const { fetcher, calls } = fetcherOf(() => ok());
  const json = JSON.stringify(commandBody("arrive", identity, null));
  await reportArrived(TOKEN, "del-1042", {
    fetcher,
    idempotencyKey: "courier.v2.arrive.x.del-1042.2.abcdef0123456789",
    body: json,
  });
  await reportDelivered(TOKEN, "del-1042", { paymentMethod: "CASH" }, {
    fetcher,
    body: null,
  });
  assert.equal(calls[0]?.init.body, json);
  assert.equal(headerOf(calls[0]!, "content-type"), "application/json");
  assert.equal(
    headerOf(calls[0]!, "idempotency-key"),
    "courier.v2.arrive.x.del-1042.2.abcdef0123456789",
  );
  // `null` e "sem corpo", nem a declaracao legada.
  assert.equal(calls[1]?.init.body, undefined);
  assert.equal(headerOf(calls[1]!, "content-type"), null);
});

test("a 2xx position receipt marked accepted:false is discarded, while legacy receipts stay compatible", async () => {
  const fix = { lat: -23.556, lng: -46.69 };
  const discarded = await failureOf(
    sendPosition(
      TOKEN,
      fix,
      fetcherOf(() =>
        ok({
          ok: true,
          accepted: false,
          serverNow: "2026-10-23T12:00:00.000Z",
        }),
      ),
    ),
  );
  assert.equal(discarded.kind, "unusable");
  assert.equal(discarded.status, 200);
  assert.equal(discarded.code, POSITION_UNUSABLE_CODE);
  for (const receipt of [
    { ok: true, serverNow: "2026-10-23T12:00:00.000Z" },
    { ok: true, accepted: true, serverNow: "2026-10-23T12:00:00.000Z" },
  ])
    assert.equal(
      await sendPosition(
        TOKEN,
        fix,
        fetcherOf(() => ok(receipt)),
      ),
      null,
    );
});

import assert from "node:assert/strict";
import test from "node:test";

import {
  IDEMPOTENCY_KEY_PATTERN,
  parseRunView,
  stampPlan,
  type CourierRunView,
} from "./api.ts";
import fixture from "./fixtures/run.json" with { type: "json" };
import { renderApp } from "./render.ts";
import { initialState, reduce, type AppState } from "./state.ts";
import { ct } from "./strings.ts";

/*
 * A ROTA ATUALIZADA PELA LOJA NO PORTAL (Entregas V3 5.7), sem DOM:
 *  - o que a view traz (`planUpdate`, `run.removedStops`) e como a API antiga
 *    (sem os campos) continua valendo;
 *  - o carimbo "recebido"/"Entendi": rota, corpo e chave DA REVISAO;
 *  - a frase do anunciador enquanto a revisao nao foi carimbada;
 *  - o banner numa regiao propria, as paradas tiradas so por codigo.
 * O fluxo montado (auto-recebido, "Entendi" e a releitura) esta em
 * `journey-app.test.ts`; o servidor, em
 * `delivery-run-replan.integration.spec.ts`.
 */

const TOKEN = "3fV9kQzR8wL2aB7cD9eF1gH3jK5mN7pQ9rS1tU3vW5xY7zA";
const RUN = "7d1c9e4a-2b3f-4c5d-8e6f-7a8b9c0d1e2f";
const SP = "America/Sao_Paulo";

const PLAN = {
  runId: RUN,
  revision: 2,
  appliedAt: "2026-09-18T23:10:00.000Z",
  reason: "STOP_CANCELLED",
  ackRequired: true,
  receivedAt: null,
  acknowledgedAt: null,
};
const REMOVED = {
  deliveryId: "del-1043",
  code: "#D-1043",
  neighborhood: "Pinheiros",
  status: "CANCELLED",
  removedByStore: true,
  visited: false,
  goodsOnBoard: true,
};

function viewWith(
  planUpdate: Record<string, unknown> | null,
  removedStops: Record<string, unknown>[] = [],
): CourierRunView {
  return parseRunView({
    ...fixture,
    run: { ...fixture.run, id: RUN, removedStops },
    planUpdate,
  });
}

function snapshot(state: AppState, view: CourierRunView): AppState {
  return reduce(state, {
    type: "snapshot",
    view,
    receivedAt: 1000,
    generation: state.sync.generation,
    startedEpoch: state.sync.commandEpoch,
  });
}

test("a view traz a revisao publicada e as paradas tiradas; a API antiga, nada", () => {
  const legacy = parseRunView(fixture);
  assert.equal(legacy.planUpdate, null);
  assert.deepEqual(legacy.run.removedStops, []);

  const view = viewWith(PLAN, [REMOVED, { ...REMOVED, code: "#D-1044", goodsOnBoard: false }]);
  assert.deepEqual(view.planUpdate, {
    runId: RUN,
    revision: 2,
    appliedAt: "2026-09-18T23:10:00.000Z",
    ackRequired: true,
    receivedAt: null,
    acknowledgedAt: null,
  });
  // So o que a tela usa: codigo e sacola — nada de id, bairro ou status.
  assert.deepEqual(view.run.removedStops, [
    { code: "#D-1043", goodsOnBoard: true },
    { code: "#D-1044", goodsOnBoard: false },
  ]);
});

test("revisao torta derruba a view, com o campo na mensagem", () => {
  assert.throws(() => viewWith({ ...PLAN, revision: "2" }), /planUpdate\.revision: integer/);
  assert.throws(() => viewWith({ ...PLAN, runId: null }), /planUpdate\.runId: string/);
  assert.throws(() => viewWith({ ...PLAN, ackRequired: "sim" }), /planUpdate\.ackRequired: boolean/);
  assert.throws(() => viewWith({ ...PLAN, receivedAt: 1 }), /planUpdate\.receivedAt: string/);
  assert.throws(
    () => parseRunView({ ...fixture, planUpdate: [] }),
    /planUpdate: object/,
  );
  assert.throws(
    () => viewWith(null, [{ ...REMOVED, goodsOnBoard: undefined }]),
    /removedStops\[0\]\.goodsOnBoard: boolean/,
  );
  assert.throws(() => viewWith(null, ["#D-1043"] as never), /removedStops\[0\]: object/);
});

type Call = { url: string; init: RequestInit };

function recording() {
  const calls: Call[] = [];
  const fetcher = (async (input: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(input), init: init ?? {} });
    return new Response(JSON.stringify(fixture), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
  return { calls, fetcher };
}

const header = (call: Call, name: string) =>
  (call.init.headers as Record<string, string>)[name] ?? null;

test("o carimbo vai por POST, so com corrida e revisao, e a chave e da revisao", async () => {
  const { calls, fetcher } = recording();
  const plan = viewWith(PLAN).planUpdate!;
  await stampPlan(TOKEN, "received", plan, { fetcher });
  await stampPlan(TOKEN, "received", plan, { fetcher });
  await stampPlan(TOKEN, "ack", plan, { fetcher });
  await stampPlan(TOKEN, "ack", { ...plan, revision: 3 }, { fetcher });

  assert.ok(calls[0]!.url.endsWith(`/public/v1/run/${TOKEN}/plan/received`));
  assert.ok(calls[2]!.url.endsWith(`/public/v1/run/${TOKEN}/plan/ack`));
  for (const call of calls) {
    assert.equal(call.init.method, "POST");
    assert.equal(call.init.credentials, "omit");
    assert.equal(header(call, "content-type"), "application/json");
  }
  // O corpo NAO leva o resto da revisao (hora, motivo, carimbos): o DTO do
  // servidor recusa campo a mais.
  assert.deepEqual(JSON.parse(String(calls[0]!.init.body)), { runId: RUN, revision: 2 });
  assert.deepEqual(JSON.parse(String(calls[3]!.init.body)), { runId: RUN, revision: 3 });

  const keys = calls.map((call) => header(call, "idempotency-key"));
  assert.deepEqual(keys, [
    `courier.v2.plan-received.${RUN}.2`,
    // F5 e reenvio: a mesma chave, o primeiro carimbo vence no servidor.
    `courier.v2.plan-received.${RUN}.2`,
    `courier.v2.plan-ack.${RUN}.2`,
    `courier.v2.plan-ack.${RUN}.3`,
  ]);
  for (const key of keys) assert.match(String(key), IDEMPOTENCY_KEY_PATTERN);
  // O token so viaja no caminho, nunca na chave.
  assert.ok(keys.every((key) => !String(key).includes(TOKEN)));
});

const html = (view: CourierRunView) =>
  renderApp(snapshot(initialState(), view), { nowPerf: 1000, timeZone: SP });

const announcer = (state: AppState) => {
  const markup = renderApp(state, { nowPerf: 1000, timeZone: SP });
  const start = markup.indexOf('data-key="announce">') + 'data-key="announce">'.length;
  return markup.slice(start, markup.indexOf("</p>", start));
};

test("o anunciador diz a rota nova enquanto ela nao foi carimbada, e a proxima revisao volta a ser lida", () => {
  const received = { ...PLAN, receivedAt: "2026-09-18T23:10:02.000Z" };
  let state = snapshot(initialState(), viewWith(PLAN));
  assert.equal(announcer(state), "Rota atualizada pela loja.");
  assert.equal(ct.plan.announce, "Rota atualizada pela loja.");
  // Outra leitura da mesma revisao: o texto nao muda, entao nao e relido.
  state = snapshot(state, viewWith(PLAN));
  assert.equal(announcer(state), "Rota atualizada pela loja.");

  // O desfecho de um toque tem a vez no anunciador.
  assert.equal(
    announcer({ ...state, announce: "Entrega #D-1042 relatada." }),
    "Entrega #D-1042 relatada.",
  );

  // Carimbada, a frase sai...
  state = snapshot(state, viewWith(received));
  assert.equal(announcer(state), "");
  // ...e a revisao seguinte e mudanca de novo.
  state = snapshot(state, viewWith({ ...PLAN, revision: 3 }));
  assert.equal(announcer(state), "Rota atualizada pela loja.");

  // Aberta ja carimbada (F5 depois do recebido), ou sem revisao: nada.
  assert.equal(announcer(snapshot(initialState(), viewWith(received))), "");
  assert.equal(announcer(snapshot(initialState(), viewWith(null, [REMOVED]))), "");
  assert.equal(announcer(snapshot(initialState(), parseRunView(fixture))), "");
});

function planRegion(markup: string): string {
  const start = markup.indexOf('<section class="crun-plan"');
  return start < 0 ? "" : markup.slice(start, markup.indexOf("</section>", start) + 10);
}

test("o aviso azul: regiao da corrida e revisao, hora, tiradas e o Ok (Entendi); a proxima e o cartao abaixo", () => {
  const markup = html(viewWith(PLAN, [REMOVED, { ...REMOVED, code: "#D-1044", goodsOnBoard: false }]));
  const region = planRegion(markup);
  assert.ok(region.startsWith(`<section class="crun-plan" data-key="plan:${RUN}:2">`));
  // O desenho v2: titulo curto e, embaixo, quando a loja mudou.
  assert.ok(region.includes("<h2>Rota atualizada</h2>"));
  assert.ok(region.includes("Saída alterada pela loja às 20:10."));
  assert.ok(
    region.includes("<p>#D-1043 foi cancelada — não vá até lá. Traga o pedido de volta.</p>"),
  );
  assert.ok(region.includes("<p>#D-1044 foi cancelada — não vá até lá.</p>"));
  // A proxima parada e o cartao ativo logo abaixo (a #D-1041 ja foi
  // relatada), com o Maps/Waze dele: o banner nao a repete.
  assert.ok(!region.includes("Próxima:"));
  assert.ok(
    region.includes(
      '<button type="button" class="crun-plan__ok" data-action="plan-ack" aria-label="Entendi">Ok</button>',
    ),
  );
  // Nada de nome, telefone ou endereco de cliente na regiao.
  for (const stop of fixture.run.stops) {
    assert.ok(!region.includes(stop.customerName), "nome no banner");
    assert.ok(!region.includes(stop.address), "endereco no banner");
  }
  // O aviso vem no topo da rota e antes das paradas: a parada ativa continua
  // logo abaixo, e "Entendi" nunca e condicao para agir.
  const plan = markup.indexOf('data-key="plan:');
  const route = markup.indexOf('data-key="route-head"');
  const stops = markup.indexOf("data-stop=");
  assert.ok(plan >= 0 && plan < route && route < stops);
  // E o "Cheguei" da parada ativa esta la, com ou sem ciencia.
  assert.match(markup, /data-action="arrive" data-id="del-1042"/);
});

test("com ciencia dada, o Entendi some; sem revisao, as tiradas ainda dizem para nao ir", () => {
  const acknowledged = planRegion(
    html(viewWith({ ...PLAN, receivedAt: PLAN.appliedAt, acknowledgedAt: PLAN.appliedAt })),
  );
  assert.ok(acknowledged.includes("Rota atualizada"));
  assert.ok(!acknowledged.includes('data-action="plan-ack"'));

  // Cancelada na rua antes de a loja replanejar: a linha aparece sozinha.
  const onlyRemoved = planRegion(html(viewWith(null, [REMOVED])));
  assert.ok(onlyRemoved.startsWith('<section class="crun-plan" data-key="plan:">'));
  assert.ok(onlyRemoved.includes("#D-1043 foi cancelada — não vá até lá."));
  // Sem revisao publicada, nao ha "quando a loja mudou".
  assert.ok(!onlyRemoved.includes("A loja mudou"));
  assert.ok(!onlyRemoved.includes('data-action="plan-ack"'));

  assert.equal(planRegion(html(viewWith(null))), "");
  assert.equal(planRegion(html(parseRunView(fixture))), "");
});

test("o codigo da parada tirada e texto, nunca marcacao", () => {
  const region = planRegion(
    html(viewWith(null, [{ ...REMOVED, code: '<img src=x onerror="alert(1)">' }])),
  );
  assert.ok(!region.includes("<img"));
  assert.ok(region.includes("&lt;img src=x onerror=&quot;alert(1)&quot;&gt;"));
});

/*
 * V3-RUN05 NO PORTAL: B relatada antes de A (loja → A → B). A proxima acao e
 * A — a ordem do plano, nao o ultimo relato —, e depois de A a volta nomeia A:
 * o ultimo FATO, nao a ultima parada da lista.
 */
test("V3-RUN05: B antes de A — a proxima e A, e a volta sai de A", () => {
  const [, a, b] = fixture.run.stops;
  const base = {
    ...fixture,
    run: {
      ...fixture.run,
      // A (#D-1042, Vila Madalena) e B (#D-1045, Pinheiros); a #D-1041 fica
      // fora da conta.
      stops: [
        a,
        { ...b, courierReportedDeliveredAt: "2026-09-18T22:55:00.000Z" },
      ],
    },
  };
  const agora = renderApp(snapshot(initialState(), parseRunView(base)), {
    nowPerf: 1000,
    timeZone: SP,
  });
  assert.match(agora, /data-action="arrive" data-id="del-1042"/);
  assert.doesNotMatch(agora, /data-action="arrive" data-id="del-1045"/);

  const aDepois = parseRunView({
    ...base,
    run: {
      ...base.run,
      stops: [
        { ...a, courierReportedDeliveredAt: "2026-09-18T23:05:00.000Z" },
        base.run.stops[1],
      ],
      canReturn: true,
      returnDueAt: "2026-09-18T23:17:00.000Z",
    },
  });
  const volta = renderApp(snapshot(initialState(), aDepois), {
    nowPerf: 1000,
    timeZone: SP,
  });
  assert.ok(
    volta.includes("12 min da última parada (Vila Madalena) até a loja"),
    "a legenda da volta nomeia A",
  );
  assert.ok(!volta.includes("(Pinheiros) até a loja"));
});

import assert from "node:assert/strict";
import test from "node:test";
import { initPtBrI18n, registerTsxHooks } from "./testing/mount-tsx.mjs";

/*
 * A SUGESTAO DE SAIDA DA SINAPSE, PROJETADA (26/09/2026) — o modulo puro,
 * CHAMADO. Cada caso e um estado que a doca encontra de verdade:
 *
 *  - OBSERVE, sem sugestao e plano expirado -> nada a desenhar (e o expirado
 *    e distinguivel, para a frase "plano expirado, atualizando");
 *  - qualidade UNKNOWN e "sem dado", nunca "ok";
 *  - `missing` e `dataQuality` saem SEMPRE;
 *  - o nome do entregador e do instantaneo; sem nome -> null;
 *  - o plural do titulo vem do catalogo (_one/_other), nao de um `s` colado.
 */
registerTsxHooks();

const sinapse = await import("../components/delivery/sinapse-departures.ts");
const {
  OVERRIDE_REASONS,
  departureCard,
  departureReasons,
  departureState,
  lateMinutes,
  matrixSourceKey,
  newerDepartures,
  overrideReasonKey,
  qualityKey,
  reasonCatalogKey,
  waitingItemKey,
} = await import("../components/delivery/sinapse-departures.ts");
const i18n = await initPtBrI18n();

const NOW = Date.parse("2026-09-26T18:00:00.000Z");
const iso = (minutesFromNow) =>
  new Date(NOW + minutesFromNow * 60_000).toISOString();

function dto(over = {}) {
  return {
    mode: "ASSIST",
    basedOnNow: iso(0),
    computedAt: iso(0),
    expiresAt: iso(2),
    decisionId: "dec-1",
    plan: {
      id: "plan-1",
      status: "FEASIBLE",
      runs: [
        {
          courierId: "courier-a",
          departAt: iso(0),
          returnAt: iso(30),
          totalTravelSec: 1200,
          totalLateSec: 0,
          loadUnits: 2,
          reasons: [],
          stops: [
            {
              id: "s2",
              sequence: 1,
              arriveAt: iso(8),
              departAt: iso(9),
              waitSec: 0,
              lateSec: 0,
              travelSecFromPrev: 480,
              metersFromPrev: 2100,
            },
            {
              id: "s1",
              sequence: 2,
              arriveAt: iso(15),
              departAt: iso(16),
              waitSec: 0,
              lateSec: 200,
              travelSecFromPrev: 360,
              metersFromPrev: null,
            },
          ],
        },
      ],
      unassigned: [],
      violations: [],
      dataQuality: {
        matrixSource: "estimate",
        missingArcs: 1,
        stopsWithoutReadyAt: 1,
        stopsWithoutPromise: 0,
      },
    },
    suggestion: {
      kind: "DEPART_NOW",
      courierId: "courier-a",
      stopIds: ["s1", "s2"],
      departAt: iso(0),
      waitingForStopIds: [],
      reasons: ["dois pedidos prontos no mesmo bairro"],
    },
    stops: [
      {
        id: "s1",
        readyAt: iso(-3),
        readyBasis: "observed",
        promisedAt: iso(20),
        quality: "HIGH",
      },
      {
        id: "s2",
        readyAt: null,
        readyBasis: "unknown",
        promisedAt: null,
        quality: "UNKNOWN",
      },
    ],
    missing: ["prontidao de s2"],
    ...over,
  };
}

const snapshot = {
  deliveries: [
    { id: "s1", code: "1001", customerName: "Cliente Um" },
    { id: "s2", code: "1002", customerName: "Cliente Dois" },
    { id: "s3", code: "1003", customerName: "Cliente Tres" },
  ],
  couriers: [
    { id: "courier-a", name: "Ana" },
    { id: "courier-b", name: "  " },
  ],
};

test("OBSERVE, sem sugestao e sem resposta: nada a desenhar", () => {
  assert.equal(departureCard(null, snapshot, NOW), null);
  assert.equal(departureState(null, NOW), "hidden");
  const observe = dto({ mode: "OBSERVE", suggestion: null, decisionId: null });
  assert.equal(departureCard(observe, snapshot, NOW), null);
  assert.equal(departureState(observe, NOW), "hidden");
  // ASSIST sem sugestao tambem e silencio, nao cartao vazio.
  const quiet = dto({ suggestion: null });
  assert.equal(departureCard(quiet, snapshot, NOW), null);
  assert.equal(departureState(quiet, NOW), "hidden");
});

test("plano expirado nao vira sugestao atual: null, e o estado diz 'expired'", () => {
  const expired = dto({ expiresAt: iso(-1) });
  assert.equal(departureCard(expired, snapshot, NOW), null);
  assert.equal(departureState(expired, NOW), "expired");
  // No instante exato do vencimento ja esta vencido.
  assert.equal(departureState(dto({ expiresAt: iso(0) }), NOW), "expired");
  // Um segundo antes, vale.
  assert.equal(
    departureState(dto({ expiresAt: new Date(NOW + 1000).toISOString() }), NOW),
    "current",
  );
});

test("`expiresAt` ilegivel e VENCIDO, nunca 'atual para sempre' (a mesma regra do KDS)", () => {
  for (const broken of ["nunca", "", "2026-13-45T99:99:99Z"]) {
    const dto2 = dto({ expiresAt: broken });
    assert.equal(
      departureState(dto2, NOW),
      "expired",
      `expiresAt=${JSON.stringify(broken)}`,
    );
    assert.equal(departureCard(dto2, snapshot, NOW), null);
  }
  // OBSERVE com prazo ilegivel continua "hidden": nao ha o que dizer.
  assert.equal(
    departureState(
      dto({ mode: "OBSERVE", suggestion: null, expiresAt: "x" }),
      NOW,
    ),
    "hidden",
  );
});

test("DEPART_NOW: nomes e codigos do instantaneo, paradas na ordem do plano, verdade sobre a conta", () => {
  const card = departureCard(dto(), snapshot, NOW);
  assert.ok(card);
  assert.equal(card.kind, "DEPART_NOW");
  assert.equal(card.decisionId, "dec-1");
  assert.equal(card.courierId, "courier-a");
  assert.equal(card.courierName, "Ana");
  assert.equal(card.stopCount, 2);
  // A ordem e a do plano (s2 antes de s1), nao a da sugestao.
  assert.deepEqual(
    card.stops.map((stop) => stop.id),
    ["s2", "s1"],
  );
  assert.deepEqual(card.stops[0], {
    id: "s2",
    code: "1002",
    customerName: "Cliente Dois",
    arriveAt: iso(8),
    lateSec: 0,
    quality: "UNKNOWN",
    // Sem `qualityDetail` (servidor anterior a 8.5): nenhum numero inventado.
    qualityLimitMinutes: null,
    minutesAfterReady: null,
  });
  assert.equal(card.stops[1].code, "1001");
  assert.equal(card.stops[1].lateSec, 200);
  assert.equal(card.stops[1].quality, "HIGH");
  // dataQuality e missing NUNCA sao filtrados.
  assert.deepEqual(card.dataQuality, {
    matrixSource: "estimate",
    missingArcs: 1,
    stopsWithoutReadyAt: 1,
    stopsWithoutPromise: 0,
    // Servidor anterior a 8.6: sem arcos por fonte, sem roteirizador.
    providerArcs: null,
    providerPending: false,
  });
  assert.deepEqual(card.missing, ["prontidao de s2"]);
  assert.deepEqual(card.reasons, ["dois pedidos prontos no mesmo bairro"]);
  assert.equal(card.planStatus, "FEASIBLE");
});

test("qualidade UNKNOWN e 'sem dado', nunca 'ok'; parada fora do instantaneo mantem a contagem", () => {
  assert.equal(i18n.t(qualityKey("UNKNOWN")), "sem dado");
  assert.notEqual(i18n.t(qualityKey("UNKNOWN")), i18n.t(qualityKey("HIGH")));
  // 8.5: o nivel e RISCO na chegada — "risco alto", nao "confianca alta".
  assert.equal(i18n.t(qualityKey("HIGH")), "alto");
  assert.equal(i18n.t(qualityKey("LOW")), "baixo");
  assert.equal(i18n.t(qualityKey("ATTENTION")), "atenção");
  // Parada que o servidor sugeriu mas o instantaneo nao tem: code null, e
  // a qualidade que o servidor nao mandou e UNKNOWN — nao HIGH por padrao.
  const card = departureCard(
    dto({
      suggestion: {
        kind: "DEPART_NOW",
        courierId: "courier-a",
        stopIds: ["s1", "s9"],
        departAt: iso(0),
        waitingForStopIds: [],
        reasons: [],
      },
    }),
    snapshot,
    NOW,
  );
  assert.equal(card.stopCount, 2);
  const ghost = card.stops.find((stop) => stop.id === "s9");
  assert.deepEqual(ghost, {
    id: "s9",
    code: null,
    customerName: null,
    arriveAt: null,
    lateSec: null,
    quality: "UNKNOWN",
    qualityLimitMinutes: null,
    minutesAfterReady: null,
  });
});

test("entregador sem nome no instantaneo vira null (a tela diz 'entregador'); sem instantaneo idem", () => {
  const withBlankName = departureCard(
    dto({
      suggestion: {
        kind: "DEPART_NOW",
        courierId: "courier-b",
        stopIds: ["s1"],
        departAt: iso(0),
        waitingForStopIds: [],
        reasons: [],
      },
      plan: null,
    }),
    snapshot,
    NOW,
  );
  assert.equal(withBlankName.courierName, null);
  assert.equal(withBlankName.dataQuality, null);
  assert.equal(withBlankName.planStatus, null);
  const noSnapshot = departureCard(dto(), null, NOW);
  assert.equal(noSnapshot.courierName, null);
  assert.equal(noSnapshot.stops[0].code, null);
  assert.equal(i18n.t("delivery.sinapse.courierFallback"), "entregador");
});

test("WAIT_FOR_READY: a lista de espera traz codigo, prontidao e a base dela", () => {
  const card = departureCard(
    dto({
      suggestion: {
        kind: "WAIT_FOR_READY",
        courierId: "courier-a",
        stopIds: ["s1", "s3"],
        departAt: iso(6),
        waitingForStopIds: ["s3", "s2"],
        reasons: [],
      },
      stops: [
        {
          id: "s1",
          readyAt: iso(-3),
          readyBasis: "observed",
          promisedAt: null,
          quality: "HIGH",
        },
        {
          id: "s3",
          readyAt: iso(5),
          readyBasis: "forecast",
          promisedAt: null,
          quality: "ATTENTION",
        },
      ],
    }),
    snapshot,
    NOW,
  );
  assert.equal(card.kind, "WAIT_FOR_READY");
  assert.equal(card.departAt, iso(6));
  assert.deepEqual(card.waitingFor, [
    {
      id: "s3",
      code: "1003",
      readyAt: iso(5),
      readyBasis: "forecast",
      forecastExpired: false,
    },
    // s2 nao esta em `stops` do DTO: sem prontidao e base desconhecida.
    {
      id: "s2",
      code: "1002",
      readyAt: null,
      readyBasis: "unknown",
      forecastExpired: false,
    },
  ]);
});

test("8.2: previsao VENCIDA le 'previsao vencida, ainda em preparo', nunca 'pronto ~'", () => {
  const card = departureCard(
    dto({
      suggestion: {
        kind: "WAIT_FOR_READY",
        courierId: "courier-a",
        stopIds: ["s1", "s3"],
        departAt: iso(1),
        waitingForStopIds: ["s3", "s2", "s1"],
        reasons: [],
      },
      stops: [
        {
          id: "s1",
          readyAt: iso(-3),
          readyBasis: "observed",
          // Base observada nunca e previsao vencida, mesmo que o campo venha.
          forecastExpired: true,
          promisedAt: null,
          quality: "HIGH",
        },
        {
          id: "s3",
          // A previsao presa no proximo minuto: pela hora ela seria futura.
          readyAt: iso(1),
          readyBasis: "forecast",
          forecastExpired: true,
          promisedAt: null,
          quality: "UNKNOWN",
        },
      ],
    }),
    snapshot,
    NOW,
  );
  const [expired, unknown, observed] = card.waitingFor;
  assert.equal(expired.forecastExpired, true);
  assert.equal(waitingItemKey(expired), "delivery.sinapse.waitingItemExpired");
  const line = i18n.t(waitingItemKey(expired), {
    code: expired.code,
    time: "18:01",
  });
  assert.equal(line, "1003 · previsão vencida, ainda em preparo");
  assert.doesNotMatch(line, /pronto ~/);
  assert.equal(observed.forecastExpired, false);
  assert.equal(waitingItemKey(unknown), "delivery.sinapse.waitingItemNoTime");
  // Servidor anterior a 8.2 (sem o campo): a frase de sempre.
  assert.equal(
    waitingItemKey({ ...expired, forecastExpired: false }),
    "delivery.sinapse.waitingItem",
  );
});

test("NO_COURIER: sem entregador, sem nome, sem chegada prevista", () => {
  const card = departureCard(
    dto({
      suggestion: {
        kind: "NO_COURIER",
        courierId: null,
        stopIds: ["s1"],
        departAt: null,
        waitingForStopIds: [],
        reasons: ["nenhum entregador livre"],
      },
    }),
    snapshot,
    NOW,
  );
  assert.equal(card.kind, "NO_COURIER");
  assert.equal(card.courierId, null);
  assert.equal(card.courierName, null);
  assert.equal(card.departAt, null);
  assert.equal(card.stops[0].arriveAt, null);
});

test("o plural do titulo vem do catalogo: 1 pedido / 3 pedidos", () => {
  assert.equal(
    i18n.t("delivery.sinapse.departNow", { courier: "Ana", count: 1 }),
    "Sair agora com Ana · 1 pedido",
  );
  assert.equal(
    i18n.t("delivery.sinapse.departNow", { courier: "Ana", count: 3 }),
    "Sair agora com Ana · 3 pedidos",
  );
  assert.equal(
    i18n.t("delivery.sinapse.departAt", {
      courier: "Bruno",
      count: 2,
      time: "18:06",
    }),
    "Sair às 18:06 com Bruno · 2 pedidos",
  );
  assert.equal(
    i18n.t("delivery.sinapse.withoutReadyAt", { count: 1 }),
    "1 parada sem prontidão",
  );
  assert.equal(
    i18n.t("delivery.sinapse.withoutReadyAt", { count: 2 }),
    "2 paradas sem prontidão",
  );
});

test("fonte da matriz, minutos de atraso e motivos de 'agora nao'", () => {
  assert.equal(i18n.t(matrixSourceKey("estimate")), "matriz: estimada");
  assert.equal(i18n.t(matrixSourceKey("provider")), "matriz: roteirizador");
  assert.equal(i18n.t(matrixSourceKey("mixed")), "matriz: mista");
  assert.equal(lateMinutes(null), 0);
  assert.equal(lateMinutes(0), 0);
  assert.equal(lateMinutes(-30), 0);
  assert.equal(lateMinutes(61), 2);
  assert.equal(lateMinutes(200), 4);
  assert.deepEqual(
    [...OVERRIDE_REASONS],
    ["KITCHEN_LATE", "COURIER_BUSY", "CUSTOMER_TIME", "OTHER"],
  );
  assert.equal(i18n.t(overrideReasonKey("KITCHEN_LATE")), "cozinha atrasada");
  assert.equal(i18n.t(overrideReasonKey("COURIER_BUSY")), "entregador ocupado");
  assert.equal(
    i18n.t(overrideReasonKey("CUSTOMER_TIME")),
    "cliente pediu horário",
  );
  assert.equal(i18n.t(overrideReasonKey("OTHER")), "outro");
});

test("P16 (roteiro): `newerDepartures` so segura a exibida quando ela e COMPROVADAMENTE mais nova; empate, ausente ou ilegivel seguem o que chegou", () => {
  const shown = dto({ computedAt: iso(2), decisionId: "dec-nova" });
  const older = dto({ computedAt: iso(1), decisionId: "dec-velha" });
  const newer = dto({ computedAt: iso(3), decisionId: "dec-3" });
  assert.equal(
    newerDepartures(shown, older),
    shown,
    "calculada antes: fica a exibida",
  );
  assert.equal(newerDepartures(shown, newer), newer);
  assert.equal(
    newerDepartures(undefined, older),
    older,
    "sem cache: o que chegou",
  );
  const tie = dto({ computedAt: iso(2), decisionId: "dec-empate" });
  assert.equal(newerDepartures(shown, tie), tie, "empate: vale o que chegou");
  const unreadable = dto({ computedAt: "ontem", decisionId: "dec-x" });
  assert.equal(newerDepartures(shown, unreadable), unreadable);
  assert.equal(newerDepartures(unreadable, older), older);
});

test("8.4: a carga da corrida sugerida com a unidade — '5 de 8 itens (aprox.) · 1 de 4 paradas'", () => {
  const base = dto();
  base.plan.runs[0].capacity = {
    unit: "ITEMS_APPROX",
    load: 5,
    limit: 8,
    limitSource: "COURIER",
    stops: 1,
    maxStops: 4,
    maxStopsSource: "BRANCH",
  };
  const card = departureCard(base, snapshot, NOW);
  assert.deepEqual(card.capacity, {
    load: 5,
    limit: 8,
    stops: 1,
    maxStops: 4,
    limitSource: "COURIER",
  });
  assert.equal(
    i18n.t("delivery.sinapse.capacityLine", card.capacity),
    "5 de 8 itens (aprox.) · 1 de 4 paradas",
  );
  // Servidor anterior (sem o campo): nenhuma linha inventada.
  assert.equal(departureCard(dto(), snapshot, NOW).capacity, null);
});

test("8.4: STOP_UNPLACED com os numeros da carga diz quanto; sem eles, a frase de sempre", () => {
  const withNumbers = departureReasons(
    [
      {
        code: "STOP_UNPLACED",
        params: {
          violation: "CAPACITY",
          stopId: "s1",
          unit: "ITEMS_APPROX",
          units: 10,
          limit: 6,
        },
      },
      { code: "STOP_UNPLACED", params: { violation: "MAX_STOPS", stopId: "s2", maxStops: 4 } },
      { code: "STOP_UNPLACED", params: { violation: "CAPACITY", stopId: "s3" } },
    ],
    (id) => ({ s1: "1001", s2: "1002", s3: "1003" })[id] ?? null,
    () => null,
  );
  const [capacity, stops, legacy] = withNumbers;
  assert.equal(
    i18n.t(reasonCatalogKey(capacity), {
      code: capacity.stopCode,
      units: capacity.units,
      limit: capacity.limit,
    }),
    "1001 fora do plano: 10 itens (aprox.), e o maior entregador leva 6",
  );
  assert.equal(
    i18n.t(reasonCatalogKey(stops), { code: stops.stopCode, maxStops: stops.maxStops }),
    "1002 fora do plano: nenhuma corrida tem mais de 4 paradas",
  );
  assert.equal(
    reasonCatalogKey(legacy),
    "delivery.sinapse.reasonCode.STOP_UNPLACED.CAPACITY",
  );
});

test("8.5: avisos de qualidade traduzidos com os numeros da loja; parametro faltando cai para o texto do servidor", () => {
  const codeOf = (id) => ({ s1: "1001", s2: "1002" })[id] ?? null;
  const reasons = departureReasons(
    [
      {
        code: "QUALITY_LIMIT_WARN",
        params: { stopId: "s1", minutesAfterReady: 18, limitMinutes: 10 },
      },
      {
        code: "LOAD_INCOMPATIBLE_WARN",
        params: { stopId: "s2", otherStopId: "s1", tags: "CONGELADO,QUENTE" },
      },
      {
        code: "STOP_UNPLACED",
        params: { violation: "QUALITY_LIMIT", stopId: "s2", limitMinutes: 12 },
      },
      {
        code: "STOP_UNPLACED",
        params: { violation: "LOAD_INCOMPATIBLE", stopId: "s1" },
      },
    ],
    codeOf,
    () => null,
  );
  assert.ok(reasons);
  const say = (reason) =>
    i18n.t(reasonCatalogKey(reason), {
      code: reason.stopCode,
      minutes: reason.minutesAfterReady,
      limitMinutes: reason.limitMinutes,
      other: reason.otherStopCode,
      tags: reason.tags,
    });
  assert.deepEqual(reasons.map(say), [
    "1001 chegaria ~18 min depois de pronto; a loja definiu até 10 min",
    "1002 e 1001 na mesma corrida: carga incompatível (CONGELADO, QUENTE)",
    "1002 fora do plano: chegaria depois do limite da loja (12 min depois de pronto)",
    "1001 fora do plano: carga incompatível com outra parada da corrida",
  ]);
  // Nenhuma frase fala de temperatura ou percentual: e regra da loja.
  for (const text of reasons.map(say)) {
    assert.doesNotMatch(text, /°|temperatura|%/u);
  }
  // Sem o limite, o aviso nao tem frase honesta: a lista cai para `reasons`.
  assert.equal(
    departureReasons(
      [{ code: "QUALITY_LIMIT_WARN", params: { stopId: "s1", minutesAfterReady: 18 } }],
      codeOf,
      () => null,
    ),
    null,
  );
});

test("8.5: a parada leva o limite da loja e os minutos depois de pronto do servidor; sem regra, nada inventado", () => {
  const base = dto();
  const withDetail = {
    ...base,
    stops: base.stops.map((stop) =>
      stop.id === "s1"
        ? {
            ...stop,
            quality: "HIGH",
            qualityDetail: {
              level: "HIGH",
              source: "CONFIG",
              confidence: "RULE",
              limitMinutes: 10,
              minutesAfterReady: 17.4,
              sampleSize: 0,
              minSamples: 20,
              observedIssueRate: null,
              incompatibleTags: [],
            },
          }
        : stop,
    ),
  };
  const card = departureCard(withDetail, snapshot, NOW);
  const s1 = card.stops.find((stop) => stop.id === "s1");
  assert.equal(s1.qualityLimitMinutes, 10);
  assert.equal(s1.minutesAfterReady, 18);
  assert.equal(
    i18n.t("delivery.sinapse.qualityLimit", {
      limit: s1.qualityLimitMinutes,
      minutes: s1.minutesAfterReady,
    }),
    "limite da loja: 10 min depois de pronto · chegaria ~18 min depois",
  );
  assert.equal(
    i18n.t("delivery.sinapse.qualityLabel", {
      quality: i18n.t(qualityKey(s1.quality)),
    }),
    "risco na chegada: alto",
  );
  const s2 = card.stops.find((stop) => stop.id === "s2");
  assert.equal(s2.qualityLimitMinutes, null);
  assert.equal(s2.minutesAfterReady, null);
});

test("8.6: o motivo da matriz estimada tem frase; a regra de qualidade sem alvo tambem; o resto segue como veio", () => {
  const { missingReasonKey } = sinapse;
  assert.equal(
    i18n.t(missingReasonKey("matrix:provider:quota_exhausted")),
    "cota do roteirizador esgotada: tempos estimados em linha reta",
  );
  assert.equal(
    i18n.t(missingReasonKey("matrix:provider:unavailable")),
    "roteirizador fora: tempos estimados em linha reta",
  );
  assert.equal(
    i18n.t(missingReasonKey("matrix:provider:circuit_open")),
    "roteirizador em pausa depois de falhas: tempos estimados em linha reta",
  );
  assert.equal(
    i18n.t(missingReasonKey("quality:rule:r-1:target-missing")),
    "regra de qualidade com a categoria ou o produto removido (ignorada)",
  );
  assert.equal(missingReasonKey("origin"), null);
  assert.equal(missingReasonKey("matrix:provider:ok"), null);
});

test("8.6: com trechos do roteirizador o cartao diz o perfil (carro); buscando, diz que ainda busca", () => {
  const base = dto();
  const withProvider = {
    ...base,
    plan: {
      ...base.plan,
      dataQuality: {
        ...base.plan.dataQuality,
        matrixSource: "provider",
        providerArcs: 6,
        estimatedArcs: 0,
        unreachableArcs: 0,
        matrixProvider: {
          status: "OK",
          disabledBy: null,
          until: null,
          oldestCellAgeSec: 30,
        },
      },
    },
  };
  const card = departureCard(withProvider, snapshot, NOW);
  assert.equal(card.dataQuality.providerArcs, 6);
  assert.equal(card.dataQuality.providerPending, false);
  assert.equal(
    i18n.t("delivery.sinapse.matrixProfile"),
    "perfil carro; para a moto é estimativa",
  );
  const pending = departureCard(
    {
      ...withProvider,
      plan: {
        ...withProvider.plan,
        dataQuality: {
          ...withProvider.plan.dataQuality,
          providerArcs: 0,
          matrixProvider: { status: "PARTIAL", disabledBy: null, until: null, oldestCellAgeSec: null },
        },
      },
    },
    snapshot,
    NOW,
  );
  assert.equal(pending.dataQuality.providerPending, true);
});

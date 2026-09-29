import assert from "node:assert/strict";
import test from "node:test";
import ts from "typescript";
import { readFile } from "../../../../../scripts/lib/read-contract-source.mjs";
import {
  FIXTURE_NOW,
  FIXTURE_ORIGIN,
  PROFILES,
  PROFILE_NAMES,
  filterSnapshotForRequest,
  generateDeliverySnapshot,
  mulberry32,
  snapshotSummary,
} from "./delivery-fixtures.mjs";

/**
 * O GERADOR E PROVADO CONTRA O CONSUMIDOR REAL. Alem de determinismo e
 * contagens, os testes executam o `geo-sim.ts` de producao (transpilado, como
 * em `mapa-obedece-o-relato-do-motoboy.test.mjs`) sobre o instantaneo: as
 * corridas que `planRuns` monta tem de ser as MESMAS que `runs[]` declara, e
 * nenhuma perna pode virar "risco reto" — se a perna k>1 nao comecasse no
 * ponto da parada k-1, `appendLeg` duplicaria vertice e a linha da corrida
 * pularia. Uma fixture que o mapa nao le do mesmo jeito que o servidor nao
 * serve para medir nada.
 */
async function importarTs(source) {
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ES2022,
    },
  });
  return import(
    `data:text/javascript;base64,${Buffer.from(outputText).toString("base64")}`
  );
}
const geoSimSource = (
  await readFile(
    new URL("../../components/delivery/geo-sim.ts", import.meta.url),
    "utf8",
  )
).replace(/\r\n/g, "\n");
const geoSim = await importarTs(
  geoSimSource.replace(
    'import { formatCurrency } from "../../ui/formatters";',
    "const formatCurrency = (cents) => String(cents);",
  ),
);

const byId = (snapshot) => new Map(snapshot.deliveries.map((d) => [d.id, d]));

test("mulberry32 e deterministico e cobre [0, 1)", () => {
  const a = mulberry32(42);
  const b = mulberry32(42);
  const seqA = Array.from({ length: 16 }, () => a());
  const seqB = Array.from({ length: 16 }, () => b());
  assert.deepEqual(seqA, seqB);
  for (const value of seqA) assert.ok(value >= 0 && value < 1);
  assert.notDeepEqual(seqA, Array.from({ length: 16 }, mulberry32(43)));
});

test("mesma semente, mesmo perfil, mesmo relogio -> mesmo JSON; semente diferente -> JSON diferente", () => {
  for (const profile of ["vazio", "pequeno", "operacao"]) {
    const a = JSON.stringify(generateDeliverySnapshot(profile, 11));
    const b = JSON.stringify(generateDeliverySnapshot(profile, 11));
    assert.equal(a, b, `${profile}: duas execucoes divergiram`);
    assert.notEqual(a, JSON.stringify(generateDeliverySnapshot(profile, 12)));
  }
  // O relogio e parametro, nao efeito colateral: sem `now` vale FIXTURE_NOW.
  assert.equal(generateDeliverySnapshot("pequeno", 1).serverNow, FIXTURE_NOW);
  const other = generateDeliverySnapshot("pequeno", 1, {
    now: "2026-09-27T20:00:00.000Z",
  });
  assert.equal(other.serverNow, "2026-09-27T20:00:00.000Z");
  assert.throws(
    () => generateDeliverySnapshot("inexistente", 1),
    /perfil desconhecido/,
  );
});

test("as contagens de cada perfil sao as anunciadas", () => {
  assert.deepEqual(PROFILE_NAMES, [
    "vazio",
    "pequeno",
    "operacao",
    "pico",
    "estresse",
    "historico",
  ]);
  for (const profile of PROFILE_NAMES) {
    const spec = PROFILES[profile];
    const snapshot = generateDeliverySnapshot(profile, 3);
    const summary = snapshotSummary(snapshot);
    assert.equal(summary.couriers, spec.couriers, `${profile}: entregadores`);
    assert.equal(
      summary.deliveries,
      spec.stops + spec.history,
      `${profile}: linhas`,
    );
    assert.equal(summary.returned, spec.history, `${profile}: retornadas`);
    // Sem `includeReturned`, as retornadas saem e o resto fica igual.
    const filtered = filterSnapshotForRequest(snapshot, false);
    assert.equal(filtered.deliveries.length, spec.stops, `${profile}: recorte`);
    assert.deepEqual(filtered.stats, snapshot.stats);
    assert.equal(filtered.runs, snapshot.runs);
    // As retornadas ja vem sem geometria, como o servidor manda.
    for (const d of snapshot.deliveries) {
      if (d.status === "DELIVERED" && d.returnedAt) {
        assert.equal(d.routeGeometry, null);
        assert.equal(d.returnGeometry, null);
      }
    }
  }
  const vazio = generateDeliverySnapshot("vazio", 3);
  assert.deepEqual(vazio.deliveries, []);
  assert.deepEqual(vazio.runs, []);
  assert.equal(vazio.stats.pending, 0);
  const pico = snapshotSummary(generateDeliverySnapshot("pico", 3));
  assert.ok(pico.byStatus.PENDING > 0 && pico.byStatus.ASSIGNED > 0);
  assert.ok(pico.byStatus.DISPATCHED > 0 && pico.byStatus.DELIVERED > 0);
  assert.ok(pico.unsettledDelivered > 0, "faltou DELIVERED sem settledAt");
  assert.ok(
    pico.legacyRuns > 0 && pico.legacyRuns < pico.runs,
    "faltou mistura legado/persistido",
  );
  assert.ok(
    pico.freshPositions > 0 && pico.freshPositions < pico.couriers,
    "faltou posicao fresca E velha",
  );
});

test("uma corrida = mesmo dispatchedAt e courierId; routeSeq 1..n; ETA cumulativo; volta so na ultima", () => {
  for (const profile of ["pequeno", "operacao", "pico"]) {
    const snapshot = generateDeliverySnapshot(profile, 5);
    const index = byId(snapshot);
    assert.ok(snapshot.runs.length > 0, `${profile}: sem corridas`);
    for (const run of snapshot.runs) {
      const stops = run.stopIds.map((id) => index.get(id));
      assert.ok(stops.every(Boolean), "stopIds aponta para parada ausente");
      assert.ok(stops.length >= 1 && stops.length <= 4);
      let previousEta = 0;
      stops.forEach((stop, i) => {
        assert.equal(
          stop.dispatchedAt,
          run.dispatchedAt,
          `${run.id}: dispatchedAt divergente`,
        );
        assert.equal(
          stop.courierId,
          run.courierId,
          `${run.id}: courierId divergente`,
        );
        assert.equal(stop.routeSeq, i + 1);
        assert.ok(stop.etaMinutes >= previousEta, "ETA nao e cumulativo");
        previousEta = stop.etaMinutes;
        const last = i === stops.length - 1;
        assert.equal(
          stop.returnGeometry !== null,
          last,
          `${stop.id}: volta fora da ultima parada`,
        );
        assert.equal(stop.returnDistanceMeters !== null, last);
        assert.equal(stop.returnRouteDurationSec !== null, last);
        // O servidor zera duracao e origem da rota fora de DISPATCHED.
        if (stop.status !== "DISPATCHED") {
          assert.equal(stop.routeDurationSec, null);
          assert.equal(stop.routeSource, null);
        } else {
          assert.ok(stop.routeDurationSec > 0);
        }
        // Na rua: a perna existe, tem 100-400 vertices e termina na casa.
        const leg = stop.routeGeometry;
        assert.ok(
          Array.isArray(leg) && leg.length >= 100 && leg.length <= 400,
          `${stop.id}: ${leg?.length} vertices`,
        );
        assert.deepEqual(leg[leg.length - 1], [stop.lng, stop.lat]);
        const from = i === 0 ? snapshot.origin : stops[i - 1];
        assert.deepEqual(
          leg[0],
          [from.lng, from.lat],
          `${stop.id}: a perna nao nasce na parada anterior`,
        );
        if (last) {
          const back = stop.returnGeometry;
          assert.deepEqual(back[0], [stop.lng, stop.lat]);
          assert.deepEqual(back[back.length - 1], [
            snapshot.origin.lng,
            snapshot.origin.lat,
          ]);
        }
        // Raio: nenhuma parada fora dos 8 km da loja.
        const dLat = (stop.lat - FIXTURE_ORIGIN.lat) * 110_574;
        const dLng =
          (stop.lng - FIXTURE_ORIGIN.lng) *
          111_320 *
          Math.cos((FIXTURE_ORIGIN.lat * Math.PI) / 180);
        assert.ok(Math.hypot(dLat, dLng) <= 8_000, `${stop.id} fora do raio`);
      });
      // Entregue antes de despachada nunca: a sequencia fisica e respeitada.
      const firstDispatched = stops.findIndex(
        (stop) => stop.status === "DISPATCHED",
      );
      if (firstDispatched >= 0) {
        assert.ok(
          stops
            .slice(firstDispatched)
            .every((stop) => stop.status === "DISPATCHED"),
        );
        assert.equal(run.phase, "ON_ROUTE");
      }
    }
  }
});

test("o geo-sim de producao le as mesmas corridas que runs[] declara, sem risco reto", () => {
  const snapshot = generateDeliverySnapshot("operacao", 9);
  // Desde o 5.4 o geo-sim recebe `runs[]` (identidade e referencia do
  // servidor) e nao agrupa nada: nenhuma parada fica descoberta.
  const plan = geoSim.planRuns(
    snapshot.deliveries,
    snapshot.origin,
    snapshot.runs,
  );
  assert.equal(plan.uncovered, 0, "parada na rua sem corrida do servidor");
  /*
   * Uma corrida do geo-sim por corrida FISICAMENTE ATIVA do servidor (na rua
   * ou voltando: `ON_ROUTE`/`RETURNING`), e a chave e o id dela. A corrida
   * com a presenca ja relatada (`AT_STORE`, "Voltei") espera o recolhimento
   * na doca e nao tem mais moto nem perna no mapa (projeto do inc5,
   * `activeRunOf`); as paradas dela continuam cobertas — nao viram solo.
   */
  const ativas = snapshot.runs.filter(
    (run) => run.phase === "ON_ROUTE" || run.phase === "RETURNING",
  );
  assert.equal(plan.runs.length, ativas.length);
  for (const run of snapshot.runs.filter((r) => r.phase === "AT_STORE")) {
    for (const id of run.stopIds)
      assert.equal(plan.byDelivery.has(id), false, `${id}: AT_STORE no mapa`);
  }
  const serverByKey = new Map(ativas.map((run) => [run.id, run]));
  for (const run of plan.runs) {
    const server = serverByKey.get(run.id);
    assert.ok(server, `corrida ${run.id} nao existe em runs[]`);
    assert.deepEqual(
      run.stops.map((stop) => stop.deliveryId),
      server.stopIds,
    );
    for (const stop of run.stops) {
      assert.equal(
        stop.legStraight,
        false,
        `${stop.deliveryId}: perna virou risco reto`,
      );
      assert.ok(stop.leg.length >= 100);
      // A perna k>1 comeca exatamente onde a k-1 terminou (a emenda da corrida).
      if (stop.index > 1) {
        const previous = run.stops[stop.index - 2];
        assert.deepEqual(stop.leg[0], previous.leg[previous.leg.length - 1]);
      }
    }
    // A moto existe: a parada da vez tem movimento com relogio real.
    const lead = run.stops.find((stop) => stop.lead);
    assert.ok(lead);
    const delivery = snapshot.deliveries.find((d) => d.id === lead.deliveryId);
    const movement = geoSim.movementStart(delivery, lead);
    if (
      delivery.status === "DISPATCHED" ||
      (delivery.status === "DELIVERED" && lead.returnLeg)
    ) {
      assert.ok(movement, `${delivery.id}: sem movimento`);
      assert.ok(Number.isFinite(Date.parse(movement.startedAt)));
    }
  }
  // Retornadas nao entram em corrida nenhuma (historico).
  const historico = generateDeliverySnapshot("historico", 9);
  const planHist = geoSim.planRuns(
    historico.deliveries,
    historico.origin,
    historico.runs,
  );
  const ativasHist = historico.runs.filter(
    (run) => run.phase === "ON_ROUTE" || run.phase === "RETURNING",
  );
  assert.equal(planHist.runs.length, ativasHist.length);
  // 3 + 3 paradas das corridas ativas; a do "Voltei" (AT_STORE) espera o
  // recolhimento fora do mapa, e nenhuma retornada entra.
  assert.equal(planHist.byDelivery.size, 6, "retornada entrou na corrida");
  assert.equal(
    planHist.byDelivery.size,
    ativasHist.reduce((soma, run) => soma + run.stopIds.length, 0),
  );
});

test("stats e o resumo de recolhimento seguem os predicados do servidor", () => {
  const snapshot = generateDeliverySnapshot("pico", 21);
  const rows = snapshot.deliveries;
  const { stats } = snapshot;
  assert.equal(
    stats.pending,
    rows.filter((d) => d.status === "PENDING").length,
  );
  assert.equal(
    stats.assigned,
    rows.filter((d) => d.status === "ASSIGNED").length,
  );
  assert.equal(
    stats.dispatched,
    rows.filter(
      (d) =>
        d.status === "DISPATCHED" || (d.status === "DELIVERED" && !d.settledAt),
    ).length,
  );
  assert.equal(
    stats.awaitingSettlement,
    rows.filter(
      (d) =>
        (d.status === "DISPATCHED" || d.status === "DELIVERED") && !d.settledAt,
    ).length,
  );
  assert.equal(
    stats.awaitingReturn,
    rows.filter((d) => d.status === "DELIVERED" && d.settledAt && !d.returnedAt)
      .length,
  );
  assert.equal(
    stats.awaitingReturnLate,
    rows.filter((d) => d.returnLate).length,
  );
  assert.ok(stats.awaitingReturnLate > 0, "faltou retorno atrasado");
  assert.ok(
    snapshot.intel.late.length > 0,
    "faltou entrega atrasada em intel.late",
  );
  // `returnLate` e do servidor: previsto + 10 min sem retorno.
  const now = Date.parse(snapshot.serverNow);
  for (const d of rows) {
    const expected = Boolean(
      d.returnDueAt &&
      !d.returnedAt &&
      now > Date.parse(d.returnDueAt) + 10 * 60_000,
    );
    assert.equal(d.returnLate, expected, `${d.id}: returnLate`);
  }
  const index = byId(snapshot);
  let sawUnknown = false;
  let sawEligible = false;
  let sawDeclared = false;
  for (const run of snapshot.runs) {
    const stops = run.stopIds.map((id) => index.get(id));
    const { collect } = run;
    const pending = stops
      .filter((s) => s.status === "DISPATCHED")
      .map((s) => s.id);
    assert.deepEqual(
      collect.blockers
        .filter((b) => b.code === "STOP_PENDING")
        .map((b) => b.deliveryId),
      pending,
    );
    assert.equal(
      collect.eligible,
      pending.length === 0 &&
        !collect.blockers.some((b) => b.code === "CODE_PENDING"),
    );
    if (collect.unknown.length > 0) {
      sawUnknown = true;
      assert.equal(
        collect.expectedCashCents,
        null,
        "especie esperada com forma desconhecida",
      );
      assert.ok(collect.blockers.some((b) => b.code === "PAYMENT_UNKNOWN"));
    } else {
      assert.equal(
        collect.expectedCashCents,
        collect.cashSalesCents + collect.changeFundCents,
      );
    }
    if (collect.eligible) sawEligible = true;
    if (collect.electronic.some((e) => e.declared)) sawDeclared = true;
    assert.equal(collect.changeFundCents, run.changeFundCents ?? 0);
    assert.match(collect.summaryVersion, /^[0-9a-f]{16}$/);
    /*
     * Fase derivada dos carimbos PUBLICADOS, como `buildDeliveryRunDto` faz
     * desde 26/09/2026 tambem no grupo legado: a cabeca sintetica nao tem
     * carimbo, mas o relato/a presenca derivados das paradas ("todas as
     * entregues tem") decidem a fase. Antes disso o servidor devolvia RETURNING
     * para uma corrida legada cujo motoboy ja tinha dito que voltou.
     */
    if (stops.some((s) => s.status === "DISPATCHED"))
      assert.equal(run.phase, "ON_ROUTE");
    else if (run.courierReportedReturnAt || run.returnedAt)
      assert.equal(run.phase, "AT_STORE");
    else assert.equal(run.phase, "RETURNING");
    // Legado: sem linha, versao zero, sem fundo; persistida: runId nas paradas.
    if (run.legacy) {
      assert.equal(run.version, 0);
      assert.equal(run.changeFundCents, null);
      assert.ok(run.id.startsWith("legacy:"));
      for (const s of stops) assert.equal(s.runId, null);
    } else {
      for (const s of stops) assert.equal(s.runId, run.id);
    }
    // Nenhuma corrida do instantaneo esta recolhida ou fechada.
    assert.equal(run.collectedAt, null);
    assert.equal(run.closedAt, null);
    assert.equal(run.returnedAt, null);
  }
  assert.ok(sawUnknown, "faltou corrida com forma desconhecida");
  assert.ok(sawEligible, "faltou corrida elegivel para recolher");
  assert.ok(sawDeclared, "faltou declaracao do motoboy");
});

test("os dados sao obviamente sinteticos: nomes numerados, telefones com DDD 00", () => {
  const snapshot = generateDeliverySnapshot("operacao", 2);
  for (const d of snapshot.deliveries) {
    assert.match(d.customerName, /^Cliente \d{4}$/);
    assert.match(d.addressLine, /^Rua Sintetica \d+, \d+$/);
    if (d.phone !== null) assert.match(d.phone, /^\+55 00 0000-\d{4}$/);
    assert.match(d.code, /^FX-\d{6}$/);
  }
  for (const c of snapshot.couriers) {
    assert.match(c.name, /^Entregador \d{3}$/);
    if (c.phone !== null) assert.match(c.phone, /^\+55 00 0000-\d{4}$/);
    assert.equal(c.photoUrl, null);
    // Posicao FRESCA so com carimbo de ate 3 min; velha viaja sem ponto.
    if (c.position !== null) {
      assert.ok(
        Date.parse(snapshot.serverNow) - Date.parse(c.lastPositionAt) <=
          3 * 60_000,
      );
    }
    if (!c.linkActive) {
      assert.equal(c.lastSeenAt, null);
      assert.equal(c.position, null);
    }
  }
  assert.equal(snapshot.mapboxToken, null);
  assert.equal(snapshot.origin.name, FIXTURE_ORIGIN.name);
});

import assert from "node:assert/strict";
import test from "node:test";
import { loadCentralWithEngines } from "./testing/central-engines-harness.mjs";
import {
  filterSnapshotForRequest,
  generateDeliverySnapshot,
} from "./testing/delivery-fixtures.mjs";
import { ownerElementOf, spyDomWrites } from "./testing/dom-writes.mjs";
import { createFakeMapboxGl } from "./testing/fake-mapbox-gl.mjs";
import { materializeDeliveryThemeTokens } from "./testing/delivery-theme-tokens.mjs";

/*
 * V3-PER07 — HOVER, TEMA, CONTADOR E DINHEIRO: ZERO RECRIACAO DO MAPA, E A
 * ATUALIZACAO E LOCALIZADA (Entregas V3, incremento 7; roteiro §18.3/§18.4 e
 * a meta "Instancia do mapa: zero recriacao por GPS, dinheiro, contador,
 * recolhimento ou tema rotineiro").
 *
 * A Central de verdade com o motor Mapbox de verdade (SDK dublado que conta),
 * montada UMA vez. Para cada evento conta-se:
 *  - `new Map` e carga do SDK (tem de ficar em um);
 *  - `setData` por fonte (rotas nunca; pinos leves so quando o conjunto de
 *    pinos muda);
 *  - leituras de `GET /delivery/map-snapshot` e qualquer outra requisicao
 *    (hover nao geocodifica nem cota nada);
 *  - os NOS DO DOM escritos (`dom-writes.mjs`), agrupados por regiao: o
 *    motor do mapa, a linha/cartao de cada entrega, as abas de contagem, o
 *    resto.
 * `motor-do-mapa-cala-no-dinheiro` (H2.1, `map-engine-lifecycle`) ja prova o
 * motor isolado para refetch, dinheiro, selecao, tema, GPS e relogio; aqui e
 * a pagina inteira, com o que o operador ve mudar.
 */
const PERMISSIONS = [
  "delivery.view",
  "delivery.assign",
  "delivery.dispatch",
  "delivery.deliver",
  "delivery.return",
];
const NOW = new Date(Math.floor(Date.now() / 1000) * 1000).toISOString();
const { openSession } = await loadCentralWithEngines();

function baseSnapshot() {
  return {
    ...filterSnapshotForRequest(
      generateDeliverySnapshot("operacao", 11, { now: NOW }),
      false,
    ),
    mapboxToken: "pk.fixture-token",
  };
}

/** A regiao de um no escrito: motor, entrega, aba de contagem ou resto. */
function regionOf(node, win) {
  const element = ownerElementOf(node, win);
  if (!element) return "solto";
  if (element.closest(".fake-map-stage") || element.closest(".rd-mbx-host"))
    return "mapa";
  const delivery = element.closest("[data-delivery-id]");
  if (delivery) return `entrega:${delivery.getAttribute("data-delivery-id")}`;
  const run = element.closest("[data-run-id]");
  if (run) return `corrida:${run.getAttribute("data-run-id")}`;
  if (element.closest(".rd-tab")) return "abas";
  if (element.closest(".rd-map-wrap")) return "moldura-do-mapa";
  if (!element.isConnected) return "solto";
  return `outro:${element.className || element.nodeName}`;
}

test("V3-PER07: hover, tema, contador novo e dinheiro — um Map, zero rota reescrita, e o DOM escrito e o do que mudou", async (t) => {
  const snapshot = baseSnapshot();
  const session = await openSession(t, { snapshot });
  t.after(materializeDeliveryThemeTokens(session.window));
  const stage = session.document.createElement("div");
  stage.className = "fake-map-stage";
  session.document.body.append(stage);
  const fake = createFakeMapboxGl({ stage });
  session.window.mapboxgl = fake.gl;
  const view = await session.mount({ permissions: PERMISSIONS });
  await session.until(() => fake.aliveMaps().length === 1, "o Map");
  const map = fake.aliveMaps()[0];
  await session.React.act(async () => map.fire("style.load"));
  await session.flush();
  // RELOGIO PARADO: as motos simuladas andam com o tempo, e um evento que
  // acorda o laco desenharia o quanto elas andaram desde o ultimo passo.
  // Com o relogio parado (depois de um passo no instante congelado), o que
  // sobra na conta e so o que o EVENTO muda.
  const realNow = Date.now;
  const frozen = realNow.call(Date);
  Date.now = () => frozen;
  t.after(() => {
    Date.now = realNow;
  });
  await session.fireTimers((entry) => entry.kind === "timeout");
  await session.flush();
  const spy = spyDomWrites(session.window);
  t.after(() => spy.restore());

  const sourceWrites = () => Object.fromEntries(map.setDataCalls);
  const report = [];
  async function measure(label, act) {
    const writesBefore = sourceWrites();
    const requestsBefore = session.requests.length;
    // O laco das motos e o tique do relogio ficam segurados durante a conta:
    // o que se mede e o que o EVENTO escreve, nao o que o tempo escreveria.
    session.holdTimers();
    spy.reset();
    await act();
    await session.flush();
    await session.flush();
    const regions = new Map();
    for (const node of spy.touched) {
      const region = regionOf(node, session.window);
      regions.set(region, (regions.get(region) ?? 0) + 1);
    }
    const after = sourceWrites();
    const setData = {};
    for (const [id, count] of Object.entries(after)) {
      const delta = count - (writesBefore[id] ?? 0);
      if (delta) setData[id] = delta;
    }
    const entry = {
      label,
      maps: fake.created.length,
      setData,
      requests: session.requests
        .slice(requestsBefore)
        .map((request) => `${request.method} ${request.path}`),
      domWrites: spy.writes,
      regions: Object.fromEntries(regions),
    };
    report.push(entry);
    spy.pause();
    await session.releaseTimers();
    spy.resume();
    return entry;
  }
  const refetchWith = (next) => async () => {
    session.session.snapshot = next;
    await session.React.act(async () =>
      view.client.invalidateQueries({ queryKey: ["delivery", "map-snapshot"] }),
    );
  };

  // 1) HOVER num pino rico, num veiculo e no mapa (mousemove do GL).
  const pin = fake
    .aliveMarkers()
    .find((marker) => marker.element.querySelector(".rd-pin-drop"));
  const vehicle = fake
    .aliveMarkers()
    .find((marker) => marker.element.querySelector(".rd-veh"));
  const hover = await measure("hover", async () => {
    for (const target of [pin?.element, vehicle?.element].filter(Boolean)) {
      for (const type of ["pointerover", "pointerenter", "mouseover", "mouseenter", "pointermove", "mousemove", "mouseout", "mouseleave"])
        target.dispatchEvent(new session.window.MouseEvent(type, { bubbles: true }));
    }
    map.fire("mousemove", { type: "mousemove", point: { x: 10, y: 10 } });
  });

  // 2) TEMA escuro, com tokens materializados: cores realmente diferentes.
  const visualNodes = fake.markers.map((marker) => [
    marker, marker.element.querySelector(".rd-mbx-content")?.firstElementChild,
  ]);
  const themeConfigAt = map.configWrites.length;
  const theme = await measure("tema", async () => {
    await session.React.act(async () => {
      session.document.documentElement.dataset.theme = "dark";
    });
  });
  assert.deepEqual(map.configWrites.slice(themeConfigAt), [["basemap", "lightPreset", "night"]]);
  for (const [marker, visual] of visualNodes) {
    assert.equal(marker.element.querySelector(".rd-mbx-content")?.firstElementChild, visual, "o tema preserva os nos visuais, nao so o Marker");
  }

  // 3) CONTADOR: chega um pedido pendente novo (a aba e o total mudam).
  const withNew = structuredClone(snapshot);
  const template = withNew.deliveries.find((d) => d.status === "PENDING");
  withNew.deliveries.push({
    ...structuredClone(template),
    id: "pendente-novo",
    code: "9999",
    version: 1,
    lat: template.lat + 0.001,
    lng: template.lng + 0.001,
  });
  withNew.stats = {
    ...withNew.stats,
    pending: withNew.stats.pending + 1,
    pendingValueCents: withNew.stats.pendingValueCents + template.totalCents,
  };
  const counter = await measure("contador", refetchWith(withNew));

  // 4) DINHEIRO, na aba "Recolher" (e ali que o valor da corrida aparece):
  // uma parada foi paga na porta e o resumo da corrida dela muda.
  await session.click(session.$('.rd-tab[data-tone="collect"]'));
  await session.until(() => session.$(".rd-run-card"), "os cartoes do Recolher");
  await session.flush();
  const withMoney = structuredClone(withNew);
  const run = withMoney.runs.find(
    (candidate) =>
      candidate.collect &&
      candidate.collect.expectedCashCents !== null &&
      session.$(`.rd-run-card[data-run-id="${candidate.id}"]`),
  );
  assert.ok(run, "a fixture precisa de uma corrida no Recolher com resumo");
  const onRoad = withMoney.deliveries.find((d) => run.stopIds.includes(d.id));
  Object.assign(onRoad, {
    version: onRoad.version + 1,
    amountReceivedCents: onRoad.totalCents,
    paymentStatus: "PAID",
    paymentMethod: "CASH",
  });
  run.version += 1;
  run.collect = {
    ...run.collect,
    expectedCashCents: run.collect.expectedCashCents + 1_000,
    cashSalesCents: (run.collect.cashSalesCents ?? 0) + 1_000,
    summaryVersion: `${run.collect.summaryVersion}-pago`,
  };
  const money = await measure("dinheiro", refetchWith(withMoney));

  console.log(`[V3-PER07] ${JSON.stringify(report)}`);
  for (const entry of report) {
    assert.equal(entry.maps, 1, `${entry.label}: o Map foi recriado`);
    assert.equal(
      entry.setData["rd-routes-base"] ?? 0,
      0,
      `${entry.label}: a fonte de rotas foi reescrita`,
    );
  }
  assert.deepEqual(hover.requests, [], "hover saiu para a rede");
  assert.deepEqual(hover.setData, {}, "hover escreveu fonte do mapa");
  assert.deepEqual(theme.requests, [], "o tema saiu para a rede");
  assert.equal(map.config.get("lightPreset"), "night", "o tema chegou ao mapa");
  // A cor real muda no mesmo no por --rd; a geometria fica no worker.
  assert.deepEqual(theme.setData, {}, "o tema reescreveu geometria");
  assert.ok((theme.regions.mapa ?? 0) > 0, "o fixture deve exercitar cores diferentes");
  assert.deepEqual(counter.requests, ["GET /delivery/map-snapshot"]);
  assert.deepEqual(money.requests, ["GET /delivery/map-snapshot"]);
  // Localizado: o dinheiro nao toca o mapa, e so a corrida que recebeu (o
  // cartao dela e as paradas dela) muda — e ela muda de fato.
  assert.equal(money.regions.mapa ?? 0, 0, "o dinheiro escreveu no mapa");
  const moneyRegions = Object.keys(money.regions).filter(
    (region) => region.startsWith("entrega:") || region.startsWith("corrida:"),
  );
  assert.ok(
    moneyRegions.some((region) => region === `corrida:${run.id}`),
    `o cartao da corrida ${run.id} nao mudou com o dinheiro dela: ${moneyRegions}`,
  );
  assert.ok(
    moneyRegions.every(
      (region) =>
        region === `corrida:${run.id}` ||
        run.stopIds.some((id) => region === `entrega:${id}`),
    ),
    `o dinheiro da corrida ${run.id} escreveu em outras: ${moneyRegions}`,
  );
  // O contador novo: so a nova entrega entra; as outras linhas nao mudam.
  const counterRows = Object.keys(counter.regions).filter((region) =>
    region.startsWith("entrega:"),
  );
  assert.ok(
    counterRows.every((region) => region === "entrega:pendente-novo"),
    `o pedido novo reescreveu outras entregas: ${counterRows}`,
  );
});

import assert from "node:assert/strict";
import test from "node:test";
import { installRenderCounter } from "./testing/render-counter.mjs";
import { loadCentralWithEngines } from "./testing/central-engines-harness.mjs";
import {
  filterSnapshotForRequest,
  generateDeliverySnapshot,
} from "./testing/delivery-fixtures.mjs";
import { createFakeMapboxGl } from "./testing/fake-mapbox-gl.mjs";

/*
 * V2-P11 — O CARTAO DE CORRIDA SO REPINTA QUANDO UM MINUTO DELE VIRA
 * (29/09/2026).
 *
 * O relogio da tela bate a cada 1 s (`live-clock.js`), e o `RunCard` assinava
 * o milissegundo: com a aba "Na rua" aberta, TODO cartao re-renderizava (e
 * com ele a linha da corrida, `RunLine`) a cada segundo — no trace do
 * benchmark da doca com mil paradas, 127 cartoes davam uma tarefa de 45 a
 * 68 ms por segundo, no meio de qualquer gesto. O que o cartao mostra do
 * relogio e minuto: "saiu ha N min" e a idade dos chips de ocorrencia.
 *
 * Aqui se CONTA, com a Central de verdade: renders de `RunCard` num tique de
 * 1 s que nao vira o minuto de nenhum cartao (o teto e o numero de cartoes
 * cujo minuto virou), e num tique de 1 min (o controle: todo cartao com saida
 * repinta, e o texto e o do minuto novo).
 */
const counter = installRenderCounter();
const { openSession } = await loadCentralWithEngines();
const PERMISSIONS = [
  "delivery.view",
  "delivery.assign",
  "delivery.dispatch",
  "delivery.deliver",
  "delivery.return",
];
const CARD = /^RunCard\d*$/;
const minuteOf = (nowMs, iso) => Math.floor((nowMs - Date.parse(iso)) / 60_000);

test("V2-P11: tique de 1 s com a aba Na rua — zero cartao de corrida repintado; no minuto, todos e com o texto novo", async (t) => {
  const T0 = Math.floor(Date.now() / 60_000) * 60_000 + 20_000;
  const snapshot = {
    ...filterSnapshotForRequest(
      generateDeliverySnapshot("pico", 5, { now: new Date(T0).toISOString() }),
      false,
    ),
    mapboxToken: "pk.fixture-token",
  };
  const session = await openSession(t, { snapshot });
  const realNow = Date.now;
  let now = T0;
  Date.now = () => now;
  t.after(() => {
    Date.now = realNow;
  });
  const stage = session.document.createElement("div");
  stage.className = "fake-map-stage";
  session.document.body.append(stage);
  const fake = createFakeMapboxGl({ stage });
  session.window.mapboxgl = fake.gl;
  await session.mount({ permissions: PERMISSIONS });
  await session.until(() => fake.aliveMaps().length === 1, "o Map");
  await session.React.act(async () => fake.aliveMaps()[0].fire("style.load"));
  await session.flush();
  await session.fireTimers((entry) => entry.kind === "timeout");
  await session.click(session.$('.rd-tab[data-tone="dispatched"]'));
  await session.until(
    () => session.$$(".rd-panel .rd-run-card").length > 0,
    "os cartoes de corrida",
  );
  await session.fireTimers((entry) => entry.kind === "timeout");
  const tick = session
    .pendingTimers()
    .find((entry) => entry.kind === "interval" && entry.delay === 1_000);
  assert.ok(tick, "o relogio da tela");

  // A saida de cada cartao na tela, pelo instantaneo (corrida do servidor) ou
  // pela chave da corrida legada (`legacy:<entregador>@<saida>`).
  const cards = session.$$(".rd-panel .rd-run-card");
  const dispatchedAt = new Map(
    cards.map((card) => {
      const id = card.getAttribute("data-run-id");
      const run = snapshot.runs.find((item) => item.id === id);
      const legacy = /@(.+)$/.exec(id ?? "")?.[1] ?? null;
      return [id, run?.dispatchedAt ?? legacy];
    }),
  );
  const withClock = [...dispatchedAt.values()].filter(Boolean).length;
  assert.ok(withClock >= 10, `cartoes com saida na tela: ${withClock}`);

  const tickAt = async (at) => {
    const before = now;
    now = at;
    counter.start();
    await session.React.act(async () => tick.callback());
    await session.flush();
    const renders = [...counter.stop()]
      .filter(([name]) => CARD.test(name))
      .reduce((sum, [, count]) => sum + count, 0);
    const turned = [...dispatchedAt.values()].filter(
      (iso) => iso && minuteOf(before, iso) !== minuteOf(at, iso),
    ).length;
    return { renders, turned };
  };

  const second = await tickAt(T0 + 1_000);
  const minute = await tickAt(T0 + 61_000);
  console.log(
    `[V2-P11 relogio] cartoes=${cards.length} com saida=${withClock} ${JSON.stringify({ second, minute })}`,
  );
  // Um cartao cujo minuto nao virou nao tem o que repintar. (Chips de
  // ocorrencia contam idade pelo mesmo minuto; o teto e o dos cartoes.)
  assert.ok(
    second.renders <= second.turned,
    `tique de 1 s: ${second.renders} cartoes repintados, ${second.turned} viraram o minuto`,
  );
  // CONTROLE: no minuto o cartao repinta, e o texto e o do minuto novo.
  assert.ok(
    minute.renders >= withClock,
    `tique de 1 min: ${minute.renders} renders para ${withClock} cartoes com saida`,
  );
  for (const card of session.$$(".rd-panel .rd-run-card")) {
    const iso = dispatchedAt.get(card.getAttribute("data-run-id"));
    if (!iso) continue;
    const shown = card.querySelector(".rd-run-ago")?.textContent ?? "";
    assert.equal(
      Number(/\d+/.exec(shown)?.[0]),
      Math.max(0, minuteOf(now, iso)),
      `${card.getAttribute("data-run-id")}: "${shown}"`,
    );
  }
});

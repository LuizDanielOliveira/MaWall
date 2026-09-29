import assert from "node:assert/strict";
import test from "node:test";
import { loadCentralWithEngines } from "./testing/central-engines-harness.mjs";
import {
  filterSnapshotForRequest,
  generateDeliverySnapshot,
  snapshotSummary,
} from "./testing/delivery-fixtures.mjs";
import { createFakeMapboxGl } from "./testing/fake-mapbox-gl.mjs";

/*
 * V2-P11 — A RELEITURA NAO COMPARA A ROTA VERTICE A VERTICE NO STRUCTURAL
 * SHARING (29/09/2026).
 *
 * No trace do benchmark da doca com mil paradas, o poll de
 * `/delivery/map-snapshot` (30 s) caiu no meio do gesto "digitar" como uma
 * long task de 159 a 202 ms: o `replaceEqualDeep` do TanStack Query descia em
 * cada par [lng, lat] das 269.560 posicoes de rota, alocando uma copia por
 * par para concluir que nada mudou (e o coletor de lixo vinha atras). O
 * resultado e certo — a geometria igual volta com a mesma referencia — e caro.
 *
 * A consulta agora devolve, ANTES do structural sharing, a geometria que nao
 * mudou com a referencia do cache (comparacao numero a numero, sem alocar):
 * o `replaceEqualDeep` para no `===` da linha. Aqui se CONTA, com a Central
 * de verdade: os arrays que o structural sharing inspeciona numa releitura
 * (`Object.keys` de array, o teste de `isPlainArray`). E o resultado continua
 * o mesmo: releitura igual, mesmo objeto no cache; uma perna que mudou chega
 * nova, e so ela.
 */
const { openSession } = await loadCentralWithEngines();
const PERMISSIONS = ["delivery.view", "delivery.dispatch"];
const KEY = ["delivery", "map-snapshot", false];

test("V2-P11: releitura com a mesma geometria — o structural sharing nao desce nos vertices; a perna que mudou chega nova", async (t) => {
  const T0 = Math.floor(Date.now() / 1000) * 1000;
  const snapshot = {
    ...filterSnapshotForRequest(
      generateDeliverySnapshot("pico", 3, { now: new Date(T0).toISOString() }),
      false,
    ),
    mapboxToken: "pk.fixture-token",
  };
  const vertices = snapshotSummary(snapshot).vertices;
  const session = await openSession(t, { snapshot });
  const stage = session.document.createElement("div");
  stage.className = "fake-map-stage";
  session.document.body.append(stage);
  const fake = createFakeMapboxGl({ stage });
  session.window.mapboxgl = fake.gl;
  const view = await session.mount({ permissions: PERMISSIONS });
  await session.until(() => fake.aliveMaps().length === 1, "o Map");
  await session.React.act(async () => fake.aliveMaps()[0].fire("style.load"));
  await session.flush();
  session.holdTimers();
  t.after(() => session.releaseTimers());

  const arrays = { count: 0 };
  const originalKeys = Object.keys;
  const refetch = async () => {
    arrays.count = 0;
    Object.keys = (value) => {
      if (Array.isArray(value)) arrays.count += 1;
      return originalKeys(value);
    };
    try {
      await session.React.act(async () =>
        view.client.invalidateQueries({
          queryKey: ["delivery", "map-snapshot"],
        }),
      );
      await session.flush();
    } finally {
      Object.keys = originalKeys;
    }
    return arrays.count;
  };

  const before = view.client.getQueryData(KEY);
  assert.ok(before?.deliveries?.length > 100, "o instantaneo carregou");
  const same = await refetch();
  const after = view.client.getQueryData(KEY);
  // O resultado de sempre: nada mudou, o cache e o MESMO objeto.
  assert.equal(
    after,
    before,
    "a releitura igual trocou o instantaneo do cache",
  );

  // CONTROLE: uma perna com um vertice deslocado chega nova, e so ela.
  const moved = snapshot.deliveries.find(
    (delivery) => (delivery.routeGeometry?.length ?? 0) > 10,
  );
  const geometry = moved.routeGeometry.map((point) => [...point]);
  geometry[5] = [geometry[5][0] + 0.001, geometry[5][1]];
  session.session.snapshot = {
    ...snapshot,
    deliveries: snapshot.deliveries.map((delivery) =>
      delivery.id === moved.id
        ? { ...delivery, routeGeometry: geometry }
        : delivery,
    ),
  };
  const changed = await refetch();
  const next = view.client.getQueryData(KEY);
  const oldById = new Map(
    before.deliveries.map((delivery) => [delivery.id, delivery]),
  );
  let shared = 0;
  for (const delivery of next.deliveries) {
    const old = oldById.get(delivery.id);
    if (delivery.id === moved.id) {
      assert.notEqual(
        delivery.routeGeometry,
        old.routeGeometry,
        "a perna que mudou ficou velha",
      );
      assert.deepEqual(delivery.routeGeometry, geometry);
    } else if (delivery.routeGeometry) {
      assert.equal(
        delivery.routeGeometry,
        old.routeGeometry,
        `${delivery.id}: perna igual trocada`,
      );
      shared += 1;
    }
  }
  console.log(
    `[V2-P11 releitura] vertices=${vertices} entregas=${before.deliveries.length} ${JSON.stringify({ arraysIgual: same, arraysComUmaPernaNova: changed, pernasCompartilhadas: shared })}`,
  );
  // A descida nos pares custa dois arrays por vertice; sem ela sobram os
  // arrays pequenos do instantaneo (itens, paradas das corridas) e, no
  // controle, os pares da UNICA perna que mudou. O teto: 1/20 dos vertices.
  const ceiling = vertices / 20;
  assert.ok(
    same < ceiling,
    `releitura igual: ${same} arrays inspecionados (${vertices} vertices)`,
  );
  assert.ok(
    changed < ceiling,
    `releitura com uma perna nova: ${changed} arrays inspecionados`,
  );
});

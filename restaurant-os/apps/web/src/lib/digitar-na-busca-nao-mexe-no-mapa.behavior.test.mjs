import assert from "node:assert/strict";
import test from "node:test";
import { installRenderCounter } from "./testing/render-counter.mjs";
import { loadCentralWithEngines } from "./testing/central-engines-harness.mjs";
import {
  filterSnapshotForRequest,
  generateDeliverySnapshot,
} from "./testing/delivery-fixtures.mjs";
import { ownerElementOf, spyDomWrites } from "./testing/dom-writes.mjs";
import { createFakeMapboxGl } from "./testing/fake-mapbox-gl.mjs";

/*
 * V2-P03 E V2-U23 — BUSCAR ENQUANTO O MAPA ESTA NA TELA, A PARTE FUNCIONAL
 * (Entregas V3, incremento 7).
 *
 * "Digitacao responsiva e nenhuma geocodificacao por tecla local." A
 * latencia da tecla e medida de tempo (fica para o bench da doca com a
 * maquina ociosa). O que se prova por contagem, na Central de verdade com o
 * motor Mapbox de verdade:
 *  - a fila filtra NA tecla (no mesmo commit), sem esperar rede nem timer;
 *  - por tecla, o motor do mapa nao renderiza, nenhuma fonte do mapa e
 *    reescrita e nenhum no do mapa e escrito;
 *  - nenhuma requisicao sai por tecla, nem depois do atraso de 320 ms da
 *    busca de endereco: busca por pedido/cliente e local.
 */
const counter = installRenderCounter();
const { openSession } = await loadCentralWithEngines();
const PERMISSIONS = [
  "delivery.view",
  "delivery.assign",
  "delivery.dispatch",
  "delivery.deliver",
  "delivery.return",
  "delivery.create",
];
const ENGINE = /^MapboxDeliveryMap\d*$/;

test("V2-P03/U23: cada tecla filtra a fila no mesmo commit; o motor nao renderiza, nenhuma fonte muda e nada sai para a rede", async (t) => {
  const T0 = Math.floor(Date.now() / 1000) * 1000;
  const snapshot = {
    ...filterSnapshotForRequest(
      generateDeliverySnapshot("operacao", 11, { now: new Date(T0).toISOString() }),
      false,
    ),
    mapboxToken: "pk.fixture-token",
  };
  // O codigo no formato do servidor (`#D-1042`, `delivery.dto.ts`), numa
  // parada da fila de saida: e isso que o operador digita.
  const target = snapshot.deliveries.find((delivery) => delivery.status === "PENDING");
  target.code = "#D-1042";
  const session = await openSession(t, { snapshot });
  const stage = session.document.createElement("div");
  stage.className = "fake-map-stage";
  session.document.body.append(stage);
  const fake = createFakeMapboxGl({ stage });
  session.window.mapboxgl = fake.gl;
  await session.mount({ permissions: PERMISSIONS });
  await session.until(() => fake.aliveMaps().length === 1, "o Map");
  const map = fake.aliveMaps()[0];
  await session.React.act(async () => map.fire("style.load"));
  await session.flush();
  await session.fireTimers((entry) => entry.kind === "timeout");

  const search = session.$('input[type="search"]');
  assert.ok(search, "a busca da Central");
  const setter = Object.getOwnPropertyDescriptor(
    session.window.HTMLInputElement.prototype,
    "value",
  ).set;
  const rows = () =>
    session.$$(".rd-page [data-delivery-id]").map((row) =>
      row.getAttribute("data-delivery-id"),
    );
  const all = rows();
  assert.ok(all.includes(target.id), "a parada do codigo esta na fila");
  const code = target.code;
  const spy = spyDomWrites(session.window);
  t.after(() => spy.restore());
  const requestsBefore = session.requests.length;
  const sourceWrites = () =>
    [...map.setDataCalls.values()].reduce((sum, count) => sum + count, 0);
  const writesBefore = sourceWrites();

  const perKey = [];
  let typed = "";
  for (const char of code) {
    typed += char;
    spy.reset();
    counter.start();
    // UM commit: o `act` sincrono descarrega a tecla; nenhum timer anda.
    session.React.act(() => {
      setter.call(search, typed);
      search.dispatchEvent(new session.window.Event("input", { bubbles: true }));
    });
    const renders = counter.stop();
    const visible = rows();
    const mapNodes = [...spy.touched].filter((node) =>
      ownerElementOf(node, session.window)?.closest?.(".fake-map-stage, .rd-mbx-host"),
    ).length;
    perKey.push({
      typed,
      engineRenders: [...renders.entries()]
        .filter(([name]) => ENGINE.test(name))
        .reduce((sum, [, count]) => sum + count, 0),
      visible: visible.length,
      mapNodes,
      target: visible.includes(target.id),
    });
  }
  // O atraso da busca de endereco (320 ms) vence: nada sai para a rede.
  await session.fireTimers((entry) => entry.kind === "timeout");
  await session.flush();
  console.log(`[V2-P03] ${JSON.stringify(perKey)}`);

  perKey.forEach((entry, index) => {
    assert.equal(entry.engineRenders, 0, `"${entry.typed}": o motor renderizou na tecla`);
    assert.equal(entry.mapNodes, 0, `"${entry.typed}": a tecla escreveu no mapa`);
    // A fila responde NO commit da tecla: o pedido digitado nunca some, e a
    // lista so encolhe enquanto o texto cresce.
    assert.ok(entry.target, `"${entry.typed}": o pedido digitado sumiu da fila`);
    if (index > 0)
      assert.ok(entry.visible <= perKey[index - 1].visible, `"${entry.typed}": a fila cresceu com mais texto`);
  });
  assert.equal(perKey.at(-1).visible, 1, "o codigo inteiro acha so o pedido");
  assert.ok(all.length > 1, "a fila da fixture tem o que filtrar");
  assert.equal(sourceWrites(), writesBefore, "a busca reescreveu fonte do mapa");
  assert.deepEqual(
    session.requests.slice(requestsBefore).map((request) => `${request.method} ${request.path}`),
    [],
    "a busca por codigo saiu para a rede",
  );

  // CONTROLE: um endereco de verdade continua indo a busca de endereco (a
  // Ilha), 320 ms depois de digitado — a guarda so recusa codigo.
  const beforeAddress = session.requests.length;
  session.React.act(() => {
    setter.call(search, "rua sao bento");
    search.dispatchEvent(new session.window.Event("input", { bubbles: true }));
  });
  await session.fireTimers((entry) => entry.kind === "timeout");
  await session.flush();
  assert.deepEqual(
    session.requests
      .slice(beforeAddress)
      .map((request) => `${request.method} ${request.path}`),
    ["POST /delivery/address/search"],
    "o endereco deixou de ser buscado",
  );
});

import assert from "node:assert/strict";
import test from "node:test";
import { loadCentralWithEngines } from "./testing/central-engines-harness.mjs";
import {
  filterSnapshotForRequest,
  generateDeliverySnapshot,
} from "./testing/delivery-fixtures.mjs";
import { createFakeMapboxGl } from "./testing/fake-mapbox-gl.mjs";

/*
 * V2-M15 — A MOTO E O ROTULO NO MOTOR DO MAPA: O WRAPPER DO SDK INTACTO
 * (Entregas V3, incremento 7).
 *
 * O `mapboxgl.Marker` posiciona o elemento que recebe (o wrapper,
 * `.rd-mbx-marker`) escrevendo `transform: translate(...)` inline nele a cada
 * movimento de camera ou `setLngLat`. Um efeito do app que escreva
 * `transform`, `translate`, `rotate`, `scale`, `left`/`top`/`inset` ou
 * `position` nesse MESMO elemento desloca o pino (ou o apaga do lugar) — o
 * rumo, o realce e os movimentos tem de morar DENTRO dele. `delivery-map-
 * performance` prova que o laco so troca `line-trim-offset`; faltava o
 * wrapper e o rotulo.
 *
 * Aqui o SDK dublado faz o que o real faz: escreve o `transform` inline no
 * wrapper no `addTo` e em cada `setLngLat`. A Central de verdade com o motor
 * Mapbox, movimento completo e relogio de mentira, passa por: montagem,
 * selecao de uma entrega, as tres abas, vinte passos do laco (motos andando,
 * rumo, chegadas, estacionadas), GPS ao vivo chegando e o balao aberto por
 * foco. Medido:
 *  - nenhuma escrita do APP nas propriedades de posicao/transformacao do
 *    wrapper (so as do SDK);
 *  - no fim, o `transform` inline de cada marcador vivo e exatamente o
 *    ultimo que o SDK escreveu;
 *  - todo rotulo (balao, cracha da moto, numero do pino, a marca da espera
 *    longa da pendente) mora DENTRO de um wrapper vivo, nunca solto no mapa.
 * O controle final prova que a medida enxerga uma escrita do app.
 */
const { openSession } = await loadCentralWithEngines();
const PERMISSIONS = [
  "delivery.view",
  "delivery.assign",
  "delivery.dispatch",
  "delivery.deliver",
  "delivery.return",
];
const POSITIONAL = new Set([
  "transform",
  "translate",
  "rotate",
  "scale",
  "left",
  "top",
  "right",
  "bottom",
  "inset",
  "position",
  "csstext",
]);
const LABELS = ".rd-mbx-tip, .rd-veh-tag, .rd-pin-drop, [data-waiting]";

test("V2-M15: laco, selecao, GPS e balao nunca escrevem posicao no wrapper do SDK; o transform e o do SDK e todo rotulo mora dentro do wrapper", async (t) => {
  const T0 = Math.floor(Date.now() / 1000) * 1000;
  const snapshot = {
    ...filterSnapshotForRequest(
      generateDeliverySnapshot("operacao", 11, { now: new Date(T0).toISOString() }),
      false,
    ),
    mapboxToken: "pk.fixture-token",
  };
  // Uma pendente esperando ha muito tempo: o pino leva a marca da espera.
  const waiting = snapshot.deliveries.find((delivery) => delivery.status === "PENDING");
  assert.ok(waiting, "a fixture tem pendente");
  waiting.placedAt = new Date(T0 - 90 * 60_000).toISOString();
  const session = await openSession(t, { snapshot });
  session.mediaState.reducedMotion = false;
  let now = T0;
  const realNow = Date.now;
  Date.now = () => now;
  t.after(() => {
    Date.now = realNow;
  });
  const stage = session.document.createElement("div");
  stage.className = "fake-map-stage";
  session.document.body.append(stage);
  const fake = createFakeMapboxGl({ stage });

  // O SDK: `transform` inline no wrapper, no `addTo` e em cada `setLngLat`.
  let inSdk = false;
  const sdkTransform = new WeakMap();
  const place = (marker) => {
    const [lng, lat] = marker.coords;
    const value = `translate(${(lng * 1000).toFixed(1)}px, ${(-lat * 1000).toFixed(1)}px) translate(-50%, -100%)`;
    inSdk = true;
    try {
      marker.element.style.transform = value;
    } finally {
      inSdk = false;
    }
    sdkTransform.set(marker.element, value);
  };
  const { setLngLat, addTo } = fake.gl.Marker.prototype;
  fake.gl.Marker.prototype.setLngLat = function (coords) {
    const result = setLngLat.call(this, coords);
    if (this.onMap) place(this);
    return result;
  };
  fake.gl.Marker.prototype.addTo = function (map) {
    const result = addTo.call(this, map);
    place(this);
    return result;
  };
  session.window.mapboxgl = fake.gl;

  // Cada escrita de estilo POSICIONAL, com o elemento dono e quem escreveu.
  const win = session.window;
  const owners = new WeakMap();
  const writes = [];
  const restore = [];
  const styleGetter = Object.getOwnPropertyDescriptor(win.HTMLElement.prototype, "style");
  Object.defineProperty(win.HTMLElement.prototype, "style", {
    ...styleGetter,
    get() {
      const declaration = styleGetter.get.call(this);
      owners.set(declaration, this);
      return declaration;
    },
  });
  restore.push(() => Object.defineProperty(win.HTMLElement.prototype, "style", styleGetter));
  const note = (declaration, property) => {
    const name = String(property).toLowerCase();
    if (!POSITIONAL.has(name)) return;
    const owner = owners.get(declaration);
    if (owner) writes.push({ owner, name, sdk: inSdk });
  };
  const proto = win.CSSStyleDeclaration.prototype;
  for (const name of ["transform", "translate", "rotate", "scale", "left", "top", "right", "bottom", "inset", "position", "cssText"]) {
    const descriptor = Object.getOwnPropertyDescriptor(proto, name);
    if (!descriptor?.set) continue;
    Object.defineProperty(proto, name, {
      ...descriptor,
      set(value) {
        note(this, name);
        descriptor.set.call(this, value);
      },
    });
    restore.push(() => Object.defineProperty(proto, name, descriptor));
  }
  for (const method of ["setProperty", "removeProperty"]) {
    const original = proto[method];
    proto[method] = function (property, ...rest) {
      note(this, property);
      return original.call(this, property, ...rest);
    };
    restore.push(() => {
      proto[method] = original;
    });
  }
  t.after(() => restore.forEach((undo) => undo()));

  // O roteiro.
  const view = await session.mount({ permissions: PERMISSIONS });
  await session.until(() => fake.aliveMaps().length === 1, "o Map");
  const map = fake.aliveMaps()[0];
  await session.React.act(async () => map.fire("style.load"));
  await session.flush();
  await session.click(session.$("[data-delivery-id]"));
  for (const tone of ["dispatched", "collect", "pending"])
    await session.click(session.$(`.rd-tab[data-tone="${tone}"]`));
  let steps = 0;
  for (let i = 0; i < 20; i += 1) {
    now += 45_000;
    steps += await session.fireTimers((entry) => entry.kind === "timeout");
  }
  // GPS ao vivo chegando para um entregador na rua.
  const moved = structuredClone(session.session.snapshot);
  const onRoad = moved.couriers.find((courier) =>
    moved.runs.some((run) => run.courierId === courier.id && run.phase === "ON_ROUTE"),
  );
  onRoad.position = { lat: -23.5561, lng: -46.6421 };
  onRoad.lastPositionAt = new Date(now).toISOString();
  session.session.snapshot = moved;
  await session.React.act(async () =>
    view.client.invalidateQueries({ queryKey: ["delivery", "map-snapshot"] }),
  );
  await session.flush();
  for (let i = 0; i < 5; i += 1) {
    now += 1_000;
    steps += await session.fireTimers((entry) => entry.kind === "timeout");
    await session.wait(20);
  }
  // O balao aberto por foco num pino interativo.
  const interactive = fake
    .aliveMarkers()
    .find((marker) => marker.element.classList.contains("is-interactive"));
  assert.ok(interactive, "um pino interativo vivo");
  await session.React.act(async () => {
    interactive.element.focus();
    interactive.element.dispatchEvent(new win.FocusEvent("focusin", { bubbles: true }));
    interactive.element.dispatchEvent(new win.MouseEvent("mouseenter"));
  });
  await session.flush();

  const wrappers = new Set(fake.markers.map((marker) => marker.element));
  const fromApp = writes.filter((entry) => wrappers.has(entry.owner) && !entry.sdk);
  const fromSdk = writes.filter((entry) => wrappers.has(entry.owner) && entry.sdk);
  const alive = fake.aliveMarkers();
  const drifted = alive.filter(
    (marker) => marker.element.style.transform !== sdkTransform.get(marker.element),
  );
  const labels = [...stage.querySelectorAll(LABELS)];
  const loose = labels.filter(
    (label) => !alive.some((marker) => marker.element.contains(label)),
  );
  console.log(
    `[V2-M15] ${JSON.stringify({
      steps,
      markers: alive.length,
      sdkWrites: fromSdk.length,
      appWrites: fromApp.map((entry) => `${entry.owner.className}.${entry.name}`),
      drifted: drifted.length,
      labels: labels.length,
      waitingLong: stage.querySelectorAll('[data-waiting="long"]').length,
      tips: stage.querySelectorAll(".rd-mbx-tip").length,
      loose: loose.length,
    })}`,
  );
  assert.ok(steps >= 10, "o laco quase nao andou");
  assert.ok(fromSdk.length > alive.length, "o SDK dublado nao posicionou nada");
  assert.deepEqual(
    fromApp.map((entry) => `${entry.owner.className}.${entry.name}`),
    [],
    "o app escreveu posicao/transformacao no wrapper do SDK",
  );
  assert.equal(drifted.length, 0, "o transform do wrapper nao e o do SDK");
  assert.ok(labels.length > 0 && stage.querySelector(".rd-mbx-tip"), "sem rotulo para conferir");
  assert.ok(stage.querySelector('[data-waiting="long"]'), "a marca da espera longa nao nasceu");
  assert.equal(loose.length, 0, "rotulo fora do wrapper do SDK");

  // CONTROLE: uma escrita do app no wrapper e vista.
  interactive.element.style.transform = "rotate(12deg)";
  assert.equal(
    writes.filter((entry) => entry.owner === interactive.element && !entry.sdk).length,
    1,
    "a medida nao enxerga escrita do app no wrapper",
  );
});

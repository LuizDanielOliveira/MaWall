import assert from "node:assert/strict";
import test from "node:test";

import {
  attachWebVitals,
  armRum,
  connectionClass,
  createRumReporter,
  deviceClass,
  rumSampleRate,
} from "./rum.ts";

/**
 * O CONTRATO DA MEDIDA DE CAMPO DO PAINEL.
 *
 * Gêmeo de `apps/menu/rum.test.mjs`, e ele existe separado pela mesma razão que
 * os dois `rum.ts` existem separados: são dois pacotes sem dependência comum, e
 * o que impede as cópias de divergirem é o servidor recusar vocabulário que só
 * exista de um lado.
 *
 * Três perguntas, e nesta ordem: (1) o que sai daqui consegue descrever o
 * operador, a conta ou a filial? (2) a medida está desligada por padrão, como
 * qualquer coisa nova que gasta rede do salão? (3) um carregamento vira uma
 * amostra por métrica, e não uma por evento?
 *
 * Os observadores de navegador não são testados aqui de propósito: `node --test`
 * não tem `PerformanceObserver`, e a política inteira — amostragem, valor
 * final, envio único, formato — mora em função pura justamente para caber neste
 * arquivo. `attachWebVitals` é vinte linhas de cola que só sabem chamar
 * `record`.
 */

function reporter(overrides = {}) {
  const enviados = [];
  const instance = createRumReporter({
    send: (sample) => enviados.push(sample),
    sampleRate: 1,
    random: () => 0,
    route: "/app/orders",
    connection: "4g",
    device: "low",
    ...overrides,
  });
  return { instance, enviados };
}

test("um carregamento vira no maximo uma amostra por metrica", () => {
  const { instance, enviados } = reporter();

  instance.record("lcp", 1200);
  instance.record("lcp", 2400);
  instance.record("cls", 0.05);
  instance.record("cls", 0.11);
  instance.flush();

  assert.equal(enviados.length, 2);
  assert.deepEqual(
    enviados.map((amostra) => [amostra.metric, amostra.value]).sort(),
    [
      ["cls", 0.11],
      ["lcp", 2400],
    ],
  );
});

test("preserva INP canonico decrescente quando o percentil muda", () => {
  // The canonical percentile can fall as interactions accumulate.
  const { instance, enviados } = reporter();

  instance.record("inp", 320);
  instance.record("inp", 90);
  instance.flush();

  assert.deepEqual(
    enviados.map((amostra) => amostra.value),
    [90],
  );
});

test("envia uma unica vez, mesmo com pagehide e visibilitychange juntos", () => {
  const { instance, enviados } = reporter();

  instance.record("lcp", 1000);
  instance.flush();
  instance.record("lcp", 1000);
  instance.flush();

  assert.equal(enviados.length, 1);
  assert.equal(enviados[0].value, 1000);
});

test("carregamento fora da amostra nao envia nada", () => {
  const { instance, enviados } = reporter({
    sampleRate: 0.1,
    random: () => 0.9,
  });

  instance.record("lcp", 1000);
  instance.flush();

  assert.deepEqual(enviados, []);
});

test("amostragem zero desliga a medida inteira", () => {
  const { instance, enviados } = reporter({ sampleRate: 0, random: () => 0 });

  instance.record("lcp", 1000);
  instance.flush();

  assert.deepEqual(enviados, []);
});

test("o que sai nao descreve o operador nem a filial", () => {
  const { instance, enviados } = reporter();

  instance.record("lcp", 2400);
  instance.flush();

  assert.deepEqual(Object.keys(enviados[0]).sort(), [
    "app",
    "connection",
    "device",
    "metric",
    "route",
    "value",
    "version",
  ]);
  // A rota e uma CLASSE, e o servidor ainda a colapsa de novo: `/app/orders`
  // vira `/app` antes de virar rotulo, entao nem a secao do painel entra em
  // cardinalidade sem uma decisao consciente.
  assert.equal(enviados[0].route, "/app/orders");
  assert.equal(enviados[0].app, "web");
});

test("valor invalido nunca vira amostra", () => {
  const { instance, enviados } = reporter();

  instance.record("lcp", Number.NaN);
  instance.record("inp", Number.POSITIVE_INFINITY);
  instance.record("cls", -1);
  instance.flush();

  assert.deepEqual(enviados, []);
});

test("a amostragem nasce desligada e so liga por variavel de build", () => {
  assert.equal(rumSampleRate(undefined), 0);
  assert.equal(rumSampleRate({}), 0);
  assert.equal(rumSampleRate({ VITE_RUM_SAMPLE_RATE: "0.1" }), 0.1);
  assert.equal(rumSampleRate({ VITE_RUM_SAMPLE_RATE: "5" }), 1);
  assert.equal(rumSampleRate({ VITE_RUM_SAMPLE_RATE: "abacaxi" }), 0);
  assert.equal(rumSampleRate({ VITE_RUM_SAMPLE_RATE: "-1" }), 0);
});

test("teste e desenvolvimento nunca medem, mesmo com a variavel ligada", () => {
  assert.equal(rumSampleRate({ VITE_RUM_SAMPLE_RATE: "1", MODE: "test" }), 0);
  assert.equal(rumSampleRate({ VITE_RUM_SAMPLE_RATE: "1", DEV: true }), 0);
});

test("classe de rede e de aparelho sao vocabulario fechado", () => {
  assert.equal(connectionClass({ connection: { effectiveType: "3g" } }), "3g");
  assert.equal(
    connectionClass({ connection: { effectiveType: "5g" } }),
    "unknown",
  );
  assert.equal(connectionClass(undefined), "unknown");

  assert.equal(deviceClass({ hardwareConcurrency: 4, deviceMemory: 2 }), "low");
  assert.equal(deviceClass({ hardwareConcurrency: 8, deviceMemory: 8 }), "mid");
  assert.equal(
    deviceClass({ hardwareConcurrency: 16, deviceMemory: 32 }),
    "high",
  );
  // Sem nenhum dos dois sinais a resposta e "nao sei", e nao um palpite no
  // meio: um palpite esconderia a coorte fraca dentro da media.
  assert.equal(deviceClass({}), "unknown");
});

test("a changed canonical checkpoint after foregrounding is measured", () => {
  const { instance, enviados } = reporter();
  instance.record("inp", 320);
  instance.flush();
  instance.record("inp", 90);
  instance.flush();
  instance.flush();
  assert.deepEqual(
    enviados.map((sample) => sample.value),
    [320, 90],
  );
  assert.ok(enviados.every((sample) => sample.version === 2));
});

test("canonical observers are delegated to the pinned library and cancellation suppresses reports", () => {
  const callbacks = {};
  const { instance, enviados } = reporter();
  const vitals = Object.fromEntries(
    ["onCLS", "onINP", "onLCP"].map((name) => [
      name,
      (cb, options) => {
        callbacks[name] = cb;
        assert.equal(options.reportAllChanges, true);
      },
    ]),
  );
  const cancel = attachWebVitals(instance, vitals);
  callbacks.onINP({ value: 320 });
  callbacks.onINP({ value: 90 });
  callbacks.onCLS({ value: 0.12 });
  instance.flush();
  cancel();
  callbacks.onCLS({ value: 0.9 });
  instance.flush();
  assert.deepEqual(
    enviados.map((sample) => [sample.metric, sample.value]),
    [
      ["inp", 90],
      ["cls", 0.12],
    ],
  );
});

test("visibility and pagehide are deduplicated; BFCache restoration creates a fresh sample", async () => {
  const originals = ["window", "document", "navigator"].map((key) => [
    key,
    Object.getOwnPropertyDescriptor(globalThis, key),
  ]);
  const windowMock = new EventTarget();
  windowMock.location = { pathname: "/" };
  const doc = new EventTarget();
  doc.visibilityState = "visible";
  const callbacks = {};
  const enviados = [];
  const vitals = Object.fromEntries(
    ["onCLS", "onINP", "onLCP"].map((name) => [
      name,
      (cb) => {
        callbacks[name] = cb;
      },
    ]),
  );
  try {
    Object.defineProperty(globalThis, "window", {
      configurable: true,
      value: windowMock,
    });
    Object.defineProperty(globalThis, "document", {
      configurable: true,
      value: doc,
    });
    Object.defineProperty(globalThis, "navigator", {
      configurable: true,
      value: {},
    });
    armRum(
      (sample) => enviados.push(sample),
      { VITE_RUM_SAMPLE_RATE: "1", MODE: "production" },
      vitals,
    );
    callbacks.onINP({ value: 240 });
    doc.visibilityState = "hidden";
    doc.dispatchEvent(new Event("visibilitychange"));
    windowMock.dispatchEvent(new Event("pagehide"));
    await Promise.resolve();
    assert.equal(enviados.length, 1);
    const restored = new Event("pageshow");
    Object.defineProperty(restored, "persisted", { value: true });
    windowMock.dispatchEvent(restored);
    callbacks.onINP({ value: 80 });
    windowMock.dispatchEvent(new Event("pagehide"));
    await Promise.resolve();
    assert.deepEqual(
      enviados.map((sample) => sample.value),
      [240, 80],
    );
  } finally {
    for (const [key, descriptor] of originals) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  }
});

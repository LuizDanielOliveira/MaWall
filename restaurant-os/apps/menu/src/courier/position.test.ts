import assert from "node:assert/strict";
import test from "node:test";

import {
  createPositionSharer,
  POSITION_INTERVAL_MS,
  type GeoFix,
  type PositionOutcome,
  type PositionSharerDeps,
} from "./position.ts";
import type { PositionStatus } from "./state.ts";

/*
 * A regra que estes testes prendem: NENHUMA posicao sai sem `start()` — e
 * `start()` so e chamado pelo app com o interruptor ligado e a pagina visivel.
 * O resto e ritmo (30 s, nao mais), parada imediata e permissao negada.
 */

type Harness = {
  sharer: ReturnType<typeof createPositionSharer>;
  sent: GeoFix[];
  statuses: PositionStatus[];
  asks: number;
  intervals: { ms: number; handler: () => void }[];
  cleared: number;
  fire: () => void;
  settle: () => Promise<void>;
};

function harness(
  options: {
    geolocation?: PositionSharerDeps["geolocation"];
    fail?: boolean;
    deny?: boolean;
    discard?: boolean;
  } = {},
): Harness {
  const sent: GeoFix[] = [];
  const statuses: PositionStatus[] = [];
  const intervals: { ms: number; handler: () => void }[] = [];
  const state = { asks: 0, cleared: 0, now: 10_000 };
  const geolocation =
    options.geolocation === null
      ? null
      : (options.geolocation ?? {
          getCurrentPosition(onFix, onError) {
            state.asks += 1;
            if (options.deny) {
              onError({ code: 1 });
              return;
            }
            onFix({ coords: { latitude: -23.556, longitude: -46.69 } });
          },
        });
  const sharer = createPositionSharer({
    geolocation,
    send: async (fix): Promise<PositionOutcome> => {
      if (options.fail) throw new Error("rede");
      sent.push(fix);
      return options.discard ? "discarded" : "sent";
    },
    onStatus: (status) => statuses.push(status),
    now: () => state.now,
    setInterval: (handler, ms) => {
      intervals.push({ ms, handler });
      return intervals.length;
    },
    clearInterval: () => {
      state.cleared += 1;
    },
  });
  return {
    sharer,
    sent,
    statuses,
    get asks() {
      return state.asks;
    },
    intervals,
    get cleared() {
      return state.cleared;
    },
    fire: () => intervals.at(-1)?.handler(),
    settle: () => new Promise((resolve) => setTimeout(resolve, 0)),
  };
}

test("sem start() nada acontece: nenhuma pergunta ao GPS, nenhum envio", async () => {
  const h = harness();
  await h.settle();
  assert.equal(h.asks, 0);
  assert.deepEqual(h.sent, []);
  assert.deepEqual(h.statuses, []);
  assert.equal(h.sharer.running(), false);
});

test("start() envia a primeira posicao ja e agenda as seguintes a cada 30 s", async () => {
  const h = harness();
  h.sharer.start();
  await h.settle();
  assert.equal(h.asks, 1);
  assert.deepEqual(h.sent, [{ lat: -23.556, lng: -46.69 }]);
  assert.deepEqual(h.statuses, ["locating", "sent"]);
  assert.equal(h.intervals.length, 1);
  assert.equal(h.intervals[0]?.ms, POSITION_INTERVAL_MS);
  assert.equal(POSITION_INTERVAL_MS, 30_000);
  h.fire();
  await h.settle();
  assert.equal(h.sent.length, 2);
});

test("stop() cancela o ritmo, avisa 'off' e descarta uma leitura que chegue depois", async () => {
  let deliver: ((position: { coords: { latitude: number; longitude: number } }) => void) | null = null;
  const h = harness({
    geolocation: {
      getCurrentPosition(onFix) {
        deliver = onFix;
      },
    },
  });

  h.sharer.start();
  h.sharer.stop();
  assert.equal(h.cleared, 1);
  assert.equal(h.statuses.at(-1), "off");
  deliver!({ coords: { latitude: 1, longitude: 2 } });
  await h.settle();
  assert.deepEqual(h.sent, [], "a leitura tardia nao vira envio");
  assert.equal(h.sharer.running(), false);
});

test("start() duas vezes nao dobra o ritmo", () => {
  const h = harness();
  h.sharer.start();
  h.sharer.start();
  assert.equal(h.intervals.length, 1);
});

test("permissao negada para tudo e diz por que", async () => {
  const h = harness({ deny: true });
  h.sharer.start();
  await h.settle();
  assert.deepEqual(h.statuses, ["locating", "denied"]);
  assert.equal(h.sharer.running(), false);
  assert.deepEqual(h.sent, []);
  assert.equal(h.intervals.length, 0, "synchronous denial must not leave a useless polling timer");
});

test("sem geolocalizacao no navegador: 'unsupported', sem agendar nada", () => {
  const h = harness({ geolocation: null });
  h.sharer.start();
  assert.deepEqual(h.statuses, ["unsupported"]);
  assert.equal(h.intervals.length, 0);
});

test("posicao descartada pelo servidor nao vira 'enviada' nem alarme — o ritmo segue", async () => {
  const h = harness({ discard: true });
  h.sharer.start();
  await h.settle();
  assert.deepEqual(h.sent, [{ lat: -23.556, lng: -46.69 }], "a tentativa acontece");
  assert.deepEqual(h.statuses, ["locating", "discarded"], "descarte explicito, sem 'sent' ou falha de rede");
  assert.equal(h.sharer.running(), true);
});

test("envio que falha vira 'failed' e o ritmo continua para a proxima tentativa", async () => {
  const h = harness({ fail: true });
  h.sharer.start();
  await h.settle();
  assert.deepEqual(h.statuses, ["locating", "failed"]);
  assert.equal(h.sharer.running(), true);
});

/*
 * O GUARDA VALE DESDE A PERGUNTA AO APARELHO, nao desde a resposta dele.
 *
 * `getCurrentPosition` pode demorar ate os 20 s do timeout. Marcado so dentro
 * do callback de sucesso, o guarda deixava a batida seguinte perguntar de novo
 * com a primeira leitura ainda em voo — duas leituras, dois POSTs, e o mapa do
 * restaurante recebendo a mais velha por ultimo.
 */
test("uma leitura de GPS em voo nao deixa a batida seguinte perguntar de novo", async () => {
  const fixes: ((position: { coords: { latitude: number; longitude: number } }) => void)[] = [];
  const h = harness({
    geolocation: {
      getCurrentPosition(onFix) {
        fixes.push(onFix);
      },
    },
  });
  h.sharer.start();
  assert.equal(fixes.length, 1, "a primeira batida pergunta");
  h.fire();
  assert.equal(fixes.length, 1, "a segunda batida NAO pergunta com a primeira em voo");
  // Respondida e enviada, o ritmo volta a perguntar.
  fixes[0]!({ coords: { latitude: -23.556, longitude: -46.69 } });
  await h.settle();
  assert.deepEqual(h.sent, [{ lat: -23.556, lng: -46.69 }]);
  h.fire();
  assert.equal(fixes.length, 2);
});

test("o aparelho que responde com erro solta o guarda: a batida seguinte tenta de novo", async () => {
  const errors: ((error: { code: number }) => void)[] = [];
  const h = harness({
    geolocation: {
      getCurrentPosition(_onFix, onError) {
        errors.push(onError);
      },
    },
  });
  h.sharer.start();
  assert.equal(errors.length, 1);
  // Tempo esgotado no aparelho (codigo 3), nao permissao negada.
  errors[0]!({ code: 3 });
  assert.equal(h.statuses.at(-1), "failed");
  h.fire();
  assert.equal(errors.length, 2, "sem leitura em voo, a batida seguinte pergunta");
});

test("um envio em voo nao deixa o seguinte sair por cima", async () => {
  let release: (() => void) | null = null;
  let tick: (() => void) | null = null;
  const sent: GeoFix[] = [];
  const sharer = createPositionSharer({
    geolocation: {
      getCurrentPosition(onFix) {
        onFix({ coords: { latitude: 0, longitude: 0 } });
      },
    },
    send: (fix) =>
      new Promise<PositionOutcome>((resolve) => {
        sent.push(fix);
        release = () => resolve("sent");
      }),
    onStatus: () => {},
    now: () => 0,
    setInterval: (handler) => {
      tick = handler;
      return 1;
    },
    clearInterval: () => {},
  });
  sharer.start();
  // O tick do intervalo bate enquanto o primeiro POST ainda viaja.
  tick!();
  assert.equal(sent.length, 1);
  release!();
  await new Promise((resolve) => setTimeout(resolve, 0));
  tick!();
  assert.equal(sent.length, 2, "liberado o primeiro, o proximo tick envia");
});

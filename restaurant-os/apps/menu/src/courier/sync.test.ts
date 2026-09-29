import assert from "node:assert/strict";
import test from "node:test";

import { CourierRunError } from "./api.ts";
import {
  backoffMs,
  CHANNEL_RETRY_MS,
  createSync,
  pollMs,
  type SyncConnection,
} from "./sync.ts";

/*
 * O LACO DO CANAL DE MUDANCAS (Entregas V3 3.6), sem DOM e sem relogio de
 * verdade: o tempo anda so quando o teste manda (`advance`), e cada pedido ao
 * canal e uma promessa que o teste resolve ou rejeita.
 */

const flush = async () => {
  for (let index = 0; index < 30; index += 1) await Promise.resolve();
};

function fakeClock() {
  let now = 0;
  let id = 0;
  const timers = new Map<number, { at: number; handler: () => void }>();
  return {
    now: () => now,
    setTimeout(handler: () => void, ms: number) {
      const key = ++id;
      timers.set(key, { at: now + ms, handler });
      return key;
    },
    clearTimeout(handle: unknown) {
      timers.delete(handle as number);
    },
    /** As esperas pendentes, em ms a partir de agora. */
    pending: () => [...timers.values()].map((timer) => timer.at - now),
    async advance(ms: number) {
      const target = now + ms;
      for (;;) {
        const due = [...timers.entries()]
          .filter(([, timer]) => timer.at <= target)
          .sort(([, a], [, b]) => a.at - b.at)[0];
        if (!due) break;
        timers.delete(due[0]);
        now = due[1].at;
        due[1].handler();
        await flush();
      }
      now = target;
      await flush();
    },
  };
}

type Call = {
  after: number;
  signal: AbortSignal;
  resolve(revision: number): void;
  reject(error: Error): void;
};

function harness(options: { random?: () => number } = {}) {
  const clock = fakeClock();
  const calls: Call[] = [];
  const statuses: SyncConnection[] = [];
  let revision: number | null = 10;
  let reads = 0;
  let onRead: () => void | Promise<void> = () => undefined;
  const loop = createSync({
    changes: (after, signal) =>
      new Promise((resolve, reject) => {
        calls.push({
          after,
          signal,
          resolve: (value) => resolve({ revision: value }),
          reject,
        });
      }),
    read: async () => {
      reads += 1;
      await onRead();
    },
    revision: () => revision,
    status: (connection) => statuses.push(connection),
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout,
    random: options.random ?? (() => 0.5),
    now: clock.now,
  });
  return {
    clock,
    calls,
    statuses,
    loop,
    reads: () => reads,
    setRevision(value: number | null) {
      revision = value;
    },
    onRead(handler: () => void | Promise<void>) {
      onRead = handler;
    },
    open: () => calls.filter((call) => !call.signal.aborted),
  };
}

const network = () => new CourierRunError("network", 0);

test("V3-SYN04 no laco: o cursor e a revisao da TELA; o servidor adiante le na hora e pergunta de novo com a nova", async () => {
  const h = harness();
  h.onRead(() => h.setRevision(11));
  h.loop.start();
  await flush();
  assert.deepEqual(
    h.calls.map((call) => call.after),
    [10],
  );
  // A mudanca que aconteceu entre a leitura e a escuta: o servidor ja esta em
  // 11 e responde na hora — a tela le.
  h.calls[0]!.resolve(11);
  await flush();
  assert.equal(h.reads(), 1);
  assert.deepEqual(h.statuses, ["live"]);
  assert.deepEqual(
    h.calls.map((call) => call.after),
    [10, 11],
  );
  // Prazo sem mudanca: pergunta de novo, sem ler nada.
  h.calls[1]!.resolve(11);
  await flush();
  assert.equal(h.reads(), 1);
  assert.equal(h.calls.length, 3);
  h.loop.stop();
});

test("a leitura que nao anda nao martela o canal: espera antes de perguntar de novo", async () => {
  const h = harness();
  h.loop.start();
  await flush();
  // A leitura falhou (a revisao da tela ficou em 10).
  h.calls[0]!.resolve(12);
  await flush();
  assert.equal(h.reads(), 1);
  assert.equal(h.calls.length, 1, "nada sai na hora");
  assert.deepEqual(h.clock.pending(), [1_000]);
  await h.clock.advance(1_000);
  assert.equal(h.calls.length, 2);
  h.loop.stop();
});

test("rede caida: recuo com jitter cheio de 1 s a 30 s; na terceira falha, leitura periodica de 15 s x1.5 ate 60 s, e o canal de novo depois de um minuto", async () => {
  const h = harness();
  h.loop.start();
  await flush();
  h.calls[0]!.reject(network());
  await flush();
  assert.deepEqual(h.statuses, ["reconnecting"]);
  assert.deepEqual(h.clock.pending(), [1_000]);
  await h.clock.advance(1_000);
  h.calls[1]!.reject(network());
  await flush();
  // Teto de 2 s na segunda falha; o sorteio 0.5 cai no meio de 1..2 s.
  assert.deepEqual(h.clock.pending(), [1_500]);
  await h.clock.advance(1_500);
  const lastTry = h.clock.now();
  h.calls[2]!.reject(network());
  await flush();
  assert.deepEqual(h.statuses, ["reconnecting", "reconnecting", "polling"]);
  // Leitura periodica: 15 s, 22,5 s, 33,75 s...
  assert.deepEqual(h.clock.pending(), [15_000]);
  await h.clock.advance(15_000);
  assert.equal(h.reads(), 1);
  assert.deepEqual(h.clock.pending(), [22_500]);
  await h.clock.advance(22_500);
  assert.equal(h.reads(), 2);
  assert.equal(h.calls.length, 3, "o canal espera o minuto");
  assert.deepEqual(h.clock.pending(), [33_750]);
  await h.clock.advance(33_750);
  assert.equal(h.reads(), 3);
  // Passou um minuto desde a ultima tentativa: o canal de novo.
  assert.ok(h.clock.now() - lastTry >= CHANNEL_RETRY_MS);
  assert.equal(h.calls.length, 4);
  h.calls[3]!.resolve(10);
  await flush();
  assert.equal(h.statuses.at(-1), "live");
  assert.equal(h.calls.length, 5, "de volta ao canal");
  h.loop.stop();
});

test("recuo e leitura periodica dentro das faixas, e o Retry-After vira piso", () => {
  for (const random of [0, 0.25, 0.5, 1]) {
    for (let failures = 1; failures <= 12; failures += 1) {
      const cap = Math.min(30_000, 1_000 * 2 ** (failures - 1));
      const wait = backoffMs(failures, () => random);
      assert.ok(wait >= 1_000 && wait <= cap, `${failures} ${random}`);
    }
    for (let step = 0; step <= 10; step += 1) {
      const base = Math.min(60_000, 15_000 * 1.5 ** step);
      const wait = pollMs(step, () => random);
      assert.ok(wait >= base * 0.8 && wait <= base * 1.2, `${step}`);
    }
  }
  assert.equal(backoffMs(12, () => 1), 30_000);
  assert.equal(backoffMs(1, () => 0, 15_000), 15_000);
});

test("503 com Retry-After: o recuo espera o que o servidor pediu", async () => {
  const h = harness();
  h.loop.start();
  await flush();
  h.calls[0]!.reject(new CourierRunError("unavailable", 503, 15));
  await flush();
  assert.deepEqual(h.clock.pending(), [15_000]);
  h.loop.stop();
});

test("V3-SYN07 no laco: 404 do canal — quem decide e a leitura; se a vista abre, o canal desliga para sempre", async () => {
  const h = harness();
  h.loop.start();
  await flush();
  h.calls[0]!.reject(new CourierRunError("gone", 404));
  await flush();
  assert.equal(h.reads(), 1, "a leitura confere");
  assert.equal(h.loop.running(), false);
  h.loop.start();
  await flush();
  assert.equal(h.calls.length, 1, "rota inexistente: nunca mais");
});

test("V3-SYN12 e V3-SYN08 no laco: start repetido nao abre outro; parado, o pedido e abortado e a resposta atrasada nao mexe em nada", async () => {
  const h = harness();
  h.loop.start();
  h.loop.start();
  h.loop.start();
  await flush();
  assert.equal(h.open().length, 1);
  const pendurado = h.calls[0]!;
  h.loop.stop();
  assert.equal(pendurado.signal.aborted, true);
  assert.equal(h.loop.running(), false);
  // A resposta chega depois: nada de leitura nem de estado.
  pendurado.resolve(99);
  await flush();
  assert.equal(h.reads(), 0);
  assert.deepEqual(h.statuses, []);
  // Religado: um pedido novo, so um.
  h.loop.start();
  h.loop.start();
  await flush();
  assert.equal(h.open().length, 1);
  h.loop.stop();
  // Parado no meio de uma espera: o relogio some e nada volta.
  h.loop.start();
  await flush();
  h.open()[0]!.reject(network());
  await flush();
  assert.equal(h.clock.pending().length, 1);
  h.loop.stop();
  assert.deepEqual(h.clock.pending(), []);
  await h.clock.advance(60_000);
  assert.equal(h.open().length, 0);
});

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire, registerHooks } from "node:module";
import test from "node:test";
import { fileURLToPath } from "node:url";

/**
 * O ALARME DE PEDIDO ENTRE ABAS, NO VOLUME E NA TELA — executado (auditoria
 * de testes, item 12, fase 2, continuacao).
 *
 * `order-alarm-contract.test.mjs` provava isto procurando `navigator.locks`,
 * `BroadcastChannel`, `'stop'`, `Math.min(round` e `wakeLock` no texto de
 * `order-alarm.ts`. Aqui o modulo real roda num navegador de mentira com
 * DUAS abas (duas instancias do modulo, um gerente de locks e um canal
 * compartilhados) e um AudioContext que grava cada rampa de volume:
 *
 *   - so a aba que segura o lock toca, e o lock e da aba (Web Locks), nunca
 *     uma marca no localStorage que sobreviveria a aba morta;
 *   - silenciar numa aba silencia todas;
 *   - o volume ESCALA a cada ciclo, com teto, e nao comeca no maximo;
 *   - a tela fica acesa (wake lock) enquanto a chamada toca.
 *
 * Mesma tecnica de `o-alarme-destrava-no-primeiro-gesto.behavior.test.mjs`:
 * o `.ts` e transpilado com o esbuild do Vite e importado de novo por aba.
 */

const requireFromApp = createRequire(import.meta.url);
const esbuild = createRequire(requireFromApp.resolve("vite/package.json"))(
  "esbuild",
);

registerHooks({
  load(url, context, nextLoad) {
    const path = url.split("?")[0];
    if (path.endsWith(".ts")) {
      const file = fileURLToPath(path);
      const { code } = esbuild.transformSync(readFileSync(file, "utf8"), {
        loader: "ts",
        format: "esm",
        sourcefile: file,
      });
      return { format: "module", source: code, shortCircuit: true };
    }
    return nextLoad(url, context);
  },
});

/** O que o navegador compartilha entre as abas: locks, canal e relogio. */
function sharedBrowser({ withLocks = true } = {}) {
  const browser = {
    lockHolder: null,
    lockQueue: [],
    channels: new Set(),
    storageTouched: [],
    wakeRequests: [],
    wakeReleased: 0,
  };
  browser.locks = withLocks
    ? {
        request(name, options, callback) {
          if (browser.lockHolder === null) {
            browser.lockHolder = name;
            void callback();
          } else browser.lockQueue.push(callback);
          return new Promise(() => undefined);
        },
      }
    : undefined;
  class FakeBroadcastChannel {
    constructor(name) {
      this.name = name;
      this.listeners = [];
      browser.channels.add(this);
    }
    addEventListener(type, listener) {
      if (type === "message") this.listeners.push(listener);
    }
    postMessage(data) {
      for (const other of browser.channels) {
        if (other !== this && other.name === this.name)
          for (const listener of other.listeners) listener({ data });
      }
    }
  }
  browser.BroadcastChannel = FakeBroadcastChannel;
  return browser;
}

/** Uma aba: AudioContext que grava as rampas, intervalo manual e wake lock. */
function tab(browser) {
  const ramps = [];
  const intervals = [];
  class Param {
    constructor() {
      this.value = 0;
    }
    setValueAtTime(value) {
      this.value = value;
    }
    exponentialRampToValueAtTime(value) {
      ramps.push(value);
    }
    linearRampToValueAtTime() {}
  }
  const node = () => ({
    gain: new Param(),
    frequency: new Param(),
    connect(next) {
      return next ?? this;
    },
    start() {},
    stop() {},
  });
  class FakeAudioContext {
    constructor() {
      this.state = "running";
      this.currentTime = 0;
      this.destination = node();
    }
    createGain() {
      return node();
    }
    createOscillator() {
      return node();
    }
    async resume() {
      this.state = "running";
    }
  }
  const storage = new Proxy(
    {},
    {
      get(_target, key) {
        browser.storageTouched.push(String(key));
        return () => null;
      },
    },
  );
  const globals = {
    window: { AudioContext: FakeAudioContext, localStorage: storage },
    navigator: {
      locks: browser.locks,
      wakeLock: {
        async request(kind) {
          browser.wakeRequests.push(kind);
          return {
            release: async () => {
              browser.wakeReleased += 1;
            },
          };
        },
      },
    },
    BroadcastChannel: browser.BroadcastChannel,
    localStorage: storage,
    setInterval: (callback) => {
      intervals.push(callback);
      return intervals.length;
    },
    clearInterval: (id) => {
      intervals[id - 1] = null;
    },
  };
  return {
    ramps,
    /** Roda as globais desta aba enquanto `run` executa (modulo e chamadas). */
    async with(run) {
      const saved = new Map(
        Object.keys(globals).map((key) => [
          key,
          Object.getOwnPropertyDescriptor(globalThis, key),
        ]),
      );
      for (const [key, value] of Object.entries(globals))
        Object.defineProperty(globalThis, key, {
          value,
          configurable: true,
          writable: true,
        });
      try {
        return await run();
      } finally {
        for (const [key, descriptor] of saved) {
          if (descriptor) Object.defineProperty(globalThis, key, descriptor);
          else delete globalThis[key];
        }
      }
    },
    /** Um ciclo do `setInterval` do alarme. */
    tick() {
      const live = intervals.filter(Boolean);
      for (const callback of live) callback();
    },
  };
}

let fresh = 0;
async function openTab(browser) {
  const page = tab(browser);
  fresh += 1;
  const alarm = await page.with(
    () => import(`../features/commerce/order-alarm.ts?tab=${fresh}`),
  );
  // O contexto nasce destravado (gesto ja aconteceu nesta aba).
  await page.with(() => alarm.unlockAudio());
  const state = () => {
    let last = null;
    const stop = alarm.onAlarmState((next) => {
      last = next;
    });
    stop();
    return last;
  };
  return { page, alarm, state };
}

test("so a aba que segura o lock toca; a outra nao duplica o som", async () => {
  const browser = sharedBrowser();
  const a = await openTab(browser);
  const b = await openTab(browser);
  await a.page.with(() => a.alarm.startAlarm());
  await b.page.with(() => b.alarm.startAlarm());
  assert.ok(a.page.ramps.length > 0, "a lider toca");
  assert.equal(b.page.ramps.length, 0, "a outra aba nao duplica o toque");
  assert.deepEqual(
    browser.storageTouched,
    [],
    "a lideranca nao mora no localStorage (sobreviveria a aba morta)",
  );
  await a.page.with(() => a.alarm.stopAlarm());
});

test("sem Web Locks cada aba toca por si: barulho duplicado e melhor que silencio", async () => {
  const browser = sharedBrowser({ withLocks: false });
  const a = await openTab(browser);
  const b = await openTab(browser);
  await a.page.with(() => a.alarm.startAlarm());
  await b.page.with(() => b.alarm.startAlarm());
  assert.ok(a.page.ramps.length > 0);
  assert.ok(b.page.ramps.length > 0);
  await a.page.with(() => a.alarm.stopAlarm());
});

test("silenciar em uma tela silencia em todas", async () => {
  const browser = sharedBrowser();
  const a = await openTab(browser);
  const b = await openTab(browser);
  await a.page.with(() => a.alarm.startAlarm());
  await b.page.with(() => b.alarm.startAlarm());
  assert.equal(b.state().audible, true, "a outra aba esta chamando");
  await a.page.with(() => a.alarm.stopAlarm());
  assert.equal(a.state().audible, false);
  assert.equal(b.state().audible, false, "o 'stop' chegou pela outra aba");
  const before = a.page.ramps.length;
  await a.page.with(() => a.page.tick());
  assert.equal(
    a.page.ramps.length,
    before,
    "parado nao volta a tocar no proximo ciclo",
  );
});

test("o som escala ciclo a ciclo, com teto, e nao comeca como sirene", async () => {
  const browser = sharedBrowser();
  const a = await openTab(browser);
  const peaks = [];
  await a.page.with(async () => {
    a.alarm.startAlarm();
    peaks.push(Math.max(...a.page.ramps.splice(0)));
    for (let cycle = 0; cycle < 9; cycle += 1) {
      a.page.tick();
      peaks.push(Math.max(...a.page.ramps.splice(0)));
    }
    a.alarm.stopAlarm();
  });
  assert.ok(
    peaks[0] < peaks[5],
    `primeiro ciclo ${peaks[0]} < sexto ${peaks[5]}`,
  );
  for (let index = 1; index < 6; index += 1)
    assert.ok(peaks[index] > peaks[index - 1], `ciclo ${index} sobe`);
  assert.equal(
    peaks[9],
    peaks[6],
    "a partir do sexto ciclo o volume para de subir",
  );
  assert.ok(peaks[0] <= peaks[9] / 1.5, "comeca bem abaixo do teto");
});

test("a tela do balcao fica acesa enquanto houver pedido, e solta quando acaba", async () => {
  const browser = sharedBrowser();
  const a = await openTab(browser);
  const release = await a.page.with(() => a.alarm.holdScreenAwake());
  assert.deepEqual(browser.wakeRequests, ["screen"]);
  release();
  await new Promise((done) => setImmediate(done));
  assert.equal(browser.wakeReleased, 1);
});

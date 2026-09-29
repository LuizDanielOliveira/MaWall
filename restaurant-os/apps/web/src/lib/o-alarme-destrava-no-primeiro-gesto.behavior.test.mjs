import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire, registerHooks } from "node:module";
import test from "node:test";
import { fileURLToPath } from "node:url";

/**
 * O ALARME DE PEDIDO DESTRAVA NO PRIMEIRO GESTO, E CRIAR O AUDIO NAO CAI NO
 * QUADRO DO TOQUE (29/09/2026, V3-PER01).
 *
 * O trace da Central mostrou o primeiro `AudioContext` custando 46 a 107 ms
 * DENTRO do `pointerdown` que confirmava o despacho. Adiar a criacao para
 * depois do gesto tiraria o custo do toque, mas quebraria o que o alarme
 * promete (order-alarm.ts, item 1): no Safari um contexto criado fora do gesto
 * nasce suspenso e so retoma DENTRO de um gesto, entao o primeiro toque do
 * tablet do balcao deixaria de destravar o som.
 *
 * O desenho: o contexto nasce na tela ociosa depois da montagem
 * (`prepareAudio`), e o gesto so faz o `resume()` dentro dele. O navegador
 * falso abaixo segue a regra mais estrita (a do Safari): criado fora do gesto,
 * nasce suspenso; `resume()` so vale dentro de um gesto.
 *
 * Ambiente: `node --test` puro, sem DOM; o modulo `.ts` e transpilado com o
 * esbuild que o Vite ja traz (mesma tecnica de sinapse-honest-state.test.mjs).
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

/** Um navegador com a regra de audio do Safari e uma fila ociosa manual. */
function strictBrowser() {
  const browser = {
    inGesture: false,
    created: [],
    idle: [],
  };
  class FakeAudioContext {
    constructor() {
      this.createdInGesture = browser.inGesture;
      this.state = browser.inGesture ? "running" : "suspended";
      browser.created.push(this);
    }
    async resume() {
      if (browser.inGesture) this.state = "running";
    }
  }
  globalThis.window = {
    AudioContext: FakeAudioContext,
    requestIdleCallback(callback) {
      browser.idle.push(callback);
      return browser.idle.length;
    },
    cancelIdleCallback(id) {
      browser.idle[id - 1] = null;
    },
  };
  browser.runIdle = () => {
    const queued = browser.idle.splice(0);
    for (const callback of queued) callback?.();
  };
  /** O ouvinte do StorefrontAlert: `void unlockAudio()` DENTRO do gesto. */
  browser.gesture = (unlockAudio) => {
    browser.inGesture = true;
    const pending = unlockAudio();
    browser.inGesture = false;
    return pending;
  };
  return browser;
}

let fresh = 0;
async function loadAlarm() {
  fresh += 1;
  return import(`../features/commerce/order-alarm.ts?fresh=${fresh}`);
}

function lastState(alarm) {
  let state = null;
  const stop = alarm.onAlarmState((next) => {
    state = next;
  });
  stop();
  return state;
}

test("o contexto nasce na tela ociosa e o PRIMEIRO gesto destrava", async () => {
  const browser = strictBrowser();
  const alarm = await loadAlarm();

  alarm.prepareAudio();
  assert.equal(browser.created.length, 0, "nada e criado no render");
  browser.runIdle();
  assert.equal(browser.created.length, 1, "o contexto nasce na tela ociosa");
  assert.equal(browser.created[0].state, "suspended");

  await browser.gesture(alarm.unlockAudio);

  assert.equal(browser.created.length, 1, "o toque nao cria outro contexto");
  assert.equal(
    browser.created[0].createdInGesture,
    false,
    "a criacao (a parte cara) ficou fora do toque",
  );
  assert.equal(
    browser.created[0].state,
    "running",
    "o primeiro gesto destrava",
  );
  assert.equal(lastState(alarm).blocked, false);
});

test("gesto antes da tela ociosa: cria ali mesmo e destrava, como sempre", async () => {
  const browser = strictBrowser();
  const alarm = await loadAlarm();

  alarm.prepareAudio();
  await browser.gesture(alarm.unlockAudio);

  assert.equal(browser.created.length, 1);
  assert.equal(
    browser.created[0].state,
    "running",
    "o primeiro gesto destrava",
  );
  assert.equal(lastState(alarm).blocked, false);

  browser.runIdle();
  assert.equal(browser.created.length, 1, "a preparacao atrasada nao duplica");
});

test("sem gesto nenhum o bloqueio continua REPORTADO", async () => {
  const browser = strictBrowser();
  const alarm = await loadAlarm();

  const cancel = alarm.prepareAudio();
  browser.runIdle();
  await alarm.unlockAudio();

  assert.equal(browser.created[0].state, "suspended");
  assert.equal(lastState(alarm).blocked, true, "som mudo nao e engolido");
  cancel();
});

test("desmontar antes da tela ociosa cancela a preparacao", async () => {
  const browser = strictBrowser();
  const alarm = await loadAlarm();

  const cancel = alarm.prepareAudio();
  cancel();
  browser.runIdle();

  assert.equal(browser.created.length, 0);
});

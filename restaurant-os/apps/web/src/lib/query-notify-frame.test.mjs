import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createFrameNotifyScheduler } from "./query-notify-frame.js";

/*
 * OS AVISOS DO REACT-QUERY DE UM MESMO QUADRO VIRAM UM RENDER SO (rodada 3,
 * 04/10/2026). O porque esta no cabecalho de query-notify-frame.js. Aqui fica o
 * que nao pode mudar sem alguem decidir: junta ate o quadro, nunca espera um
 * quadro que nao vem (aba escondida, quadro estrangulado) e um erro nao derruba
 * os outros avisos.
 */

function fakeWindow(visibilityState = "visible") {
  const timers = new Map();
  const frames = new Map();
  let next = 1;
  return {
    document: { visibilityState },
    requestAnimationFrame(callback) {
      const id = next++;
      frames.set(id, callback);
      return id;
    },
    cancelAnimationFrame(id) {
      frames.delete(id);
    },
    setTimeout(callback, ms = 0) {
      const id = next++;
      timers.set(id, { callback, ms });
      return id;
    },
    clearTimeout(id) {
      timers.delete(id);
    },
    runFrame() {
      const pending = [...frames.values()];
      frames.clear();
      for (const callback of pending) callback();
    },
    runTimers(maxMs = Infinity) {
      const pending = [...timers.entries()].filter(([, t]) => t.ms <= maxMs);
      for (const [id] of pending) timers.delete(id);
      for (const [, t] of pending) t.callback();
    },
    get timers() {
      return [...timers.values()];
    },
    get frames() {
      return frames.size;
    },
  };
}

test("avisos de varias respostas antes do quadro rodam juntos, no quadro", () => {
  const win = fakeWindow();
  const schedule = createFrameNotifyScheduler({ win });
  const log = [];
  schedule(() => log.push("mesas"));
  schedule(() => log.push("cozinha"));
  schedule(() => log.push("alertas"));
  assert.deepEqual(log, [], "nada roda antes do quadro");
  assert.equal(win.frames, 1, "um quadro pedido para todos");
  win.runFrame();
  assert.deepEqual(log, ["mesas", "cozinha", "alertas"], "na ordem de chegada");
  // O teto de espera foi cancelado: nao roda de novo.
  win.runTimers();
  assert.deepEqual(log, ["mesas", "cozinha", "alertas"]);
  // O proximo aviso arma outro quadro.
  schedule(() => log.push("bar"));
  assert.equal(win.frames, 1);
  win.runFrame();
  assert.deepEqual(log.at(-1), "bar");
});

test("sem quadro (estrangulado), o teto de espera solta o aviso", () => {
  const win = fakeWindow();
  const schedule = createFrameNotifyScheduler({ win, maxWaitMs: 50 });
  const log = [];
  schedule(() => log.push("caixa"));
  assert.deepEqual(win.timers.map((t) => t.ms), [50]);
  win.runTimers(50);
  assert.deepEqual(log, ["caixa"]);
  win.runFrame();
  assert.deepEqual(log, ["caixa"], "o quadro atrasado nao repete o aviso");
});

test("aba ou janela escondida: setTimeout(0), sem esperar quadro (som e impressao)", () => {
  const win = fakeWindow("hidden");
  const schedule = createFrameNotifyScheduler({ win });
  const log = [];
  schedule(() => log.push("pedido novo da loja"));
  assert.equal(win.frames, 0, "nao pede quadro a uma aba que nao pinta");
  assert.deepEqual(win.timers.map((t) => t.ms), [0]);
  win.runTimers(0);
  assert.deepEqual(log, ["pedido novo da loja"]);
});

test("um aviso que lanca nao derruba os outros, e o erro sobe sozinho", () => {
  const win = fakeWindow();
  const schedule = createFrameNotifyScheduler({ win });
  const log = [];
  schedule(() => {
    throw new Error("quebrou");
  });
  schedule(() => log.push("seguinte"));
  win.runFrame();
  assert.deepEqual(log, ["seguinte"]);
  const rethrow = win.timers.find((t) => t.ms === 0);
  assert.ok(rethrow, "o erro e relancado numa tarefa propria");
  assert.throws(() => rethrow.callback(), /quebrou/);
});

test("o painel instala o agendador no react-query, antes de qualquer consulta", () => {
  const providers = readFileSync(new URL("../app/providers.tsx", import.meta.url), "utf8");
  assert.match(providers, /notifyManager\.setScheduler\(createFrameNotifyScheduler\(\)\)/);
  assert.ok(
    providers.indexOf("notifyManager.setScheduler") < providers.indexOf("new QueryClient("),
    "instalado antes de o cliente existir",
  );
});

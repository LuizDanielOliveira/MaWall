import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { WARM_GESTURES, warmOnFirstGesture } from "./first-gesture-warm.js";

const appSource = readFileSync(
  new URL("../app/App.tsx", import.meta.url),
  "utf8",
);
const dashboardSource = readFileSync(
  new URL("../pages/OperationalDashboard.tsx", import.meta.url),
  "utf8",
);

/**
 * Codigo, sem prosa. As duas telas EXPLICAM em comentario por que nao usam
 * `requestIdleCallback`, e um contrato que lesse o arquivo cru reprovaria
 * justamente quem documentou a decisao certa.
 */
function code(source) {
  return source.replaceAll(/\/\*[\s\S]*?\*\//g, "").replaceAll(/\/\/.*/g, "");
}

/** EventTarget de mentira que REGISTRA o que foi assinado, e como. */
function recordingTarget() {
  const added = [];
  const removed = [];
  const handlers = new Map();
  return {
    added,
    removed,
    addEventListener(type, handler, capture) {
      added.push({ type, capture });
      handlers.set(type, handler);
    },
    removeEventListener(type, handler, capture) {
      removed.push({ type, capture, handler });
    },
    fire(type) {
      const handler = handlers.get(type);
      assert.ok(handler, `nenhum ouvinte assinado para ${type}`);
      handler(new (class {})());
    },
  };
}

test("assina exatamente os gestos do usuario, em captura", () => {
  const target = recordingTarget();
  warmOnFirstGesture(target, () => {});

  assert.deepEqual(
    target.added.map((entry) => entry.type).sort(),
    [...WARM_GESTURES].sort(),
  );
  assert.ok(
    target.added.every((entry) => entry.capture === true),
    "gesto assinado fora da fase de captura",
  );
});

test("`keydown` NAO e gatilho de aquecimento", () => {
  // A auditoria de foco do gate de navegador percorre a tela com Tab ANTES de
  // amostrar a transferencia. Um gatilho de teclado devolveria o aquecimento
  // inteiro para dentro do orcamento da rota — o defeito que este modulo
  // existe para impedir.
  assert.ok(!WARM_GESTURES.includes("keydown"));
  assert.ok(!WARM_GESTURES.includes("keyup"));
});

test("aquece uma vez so e larga os ouvintes no primeiro gesto", () => {
  const target = recordingTarget();
  let warmed = 0;
  warmOnFirstGesture(target, () => {
    warmed += 1;
  });

  target.fire("pointerdown");
  target.fire("pointerdown");
  target.fire("input");

  assert.equal(warmed, 1);
  assert.deepEqual(
    target.removed.map((entry) => entry.type).sort(),
    [...WARM_GESTURES].sort(),
  );
  assert.ok(target.removed.every((entry) => entry.capture === true));
});

test("o cancelamento larga os ouvintes sem aquecer", () => {
  const target = recordingTarget();
  let warmed = 0;
  const cancel = warmOnFirstGesture(target, () => {
    warmed += 1;
  });

  cancel();

  assert.equal(warmed, 0);
  assert.deepEqual(
    target.removed.map((entry) => entry.type).sort(),
    [...WARM_GESTURES].sort(),
  );
});

/*
 * O CONTRATO QUE REPROVA A REGRESSAO REAL.
 *
 * Aquecimento agendado por relogio cai DENTRO da janela em que o navegador
 * conta o carregamento da rota aberta. Medido em 29/08/2026: o
 * `requestIdleCallback(..., { timeout: 1_800 })` do painel arrastava 34 chunks
 * de Cozinha e Pedidos — 70.145 bytes de transferencia — para TODA rota `/app`,
 * e por isso `/app/delivery` (413.642) e `/app/integrations` (420.271)
 * estouravam o teto de 409.600 do gate de navegador. `/login` tinha vivido a
 * mesma coisa antes, por ~68 kB.
 *
 * O teste olha para a FONTE porque e la que o defeito nasce, e porque o gate
 * que o mede de verdade (`check-web-browser-quality.mjs`) roda so por
 * `workflow_dispatch` — foi assim que o estouro viveu sem ninguem ver.
 */
test("nenhum aquecimento especulativo e agendado por relogio", () => {
  for (const [name, source] of [
    ["App.tsx", appSource],
    ["OperationalDashboard.tsx", dashboardSource],
  ]) {
    assert.ok(
      !code(source).includes("requestIdleCallback"),
      `${name} agenda trabalho por ociosidade: use warmOnFirstGesture`,
    );
  }
});

test("os dois aquecimentos especulativos passam pela politica compartilhada", () => {
  for (const [name, source] of [
    ["App.tsx", appSource],
    ["OperationalDashboard.tsx", dashboardSource],
  ]) {
    assert.match(
      source,
      /from "\.\.\/lib\/first-gesture-warm"/,
      `${name} nao importa a politica de gatilho compartilhada`,
    );
    assert.match(
      source,
      /warmOnFirstGesture\(window,/,
      `${name} nao usa warmOnFirstGesture para aquecer`,
    );
  }
});

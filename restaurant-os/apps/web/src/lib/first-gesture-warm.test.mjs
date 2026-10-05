import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import { JSDOM } from "jsdom";

import {
  deferPastGesture,
  WARM_GESTURES,
  warmOnFirstGesture,
} from "./first-gesture-warm.js";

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
  // Agendador sincrono: aqui se prova o "uma vez so"; QUANDO o trabalho roda
  // e provado no teste do agendador padrao, mais abaixo.
  warmOnFirstGesture(
    target,
    () => {
      warmed += 1;
    },
    (work) => work(),
  );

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

test("filtro recebe o evento real e gesto recusado nao consome o aquecimento", () => {
  const target = new EventTarget();
  const rejected = new Event("pointerdown");
  const accepted = new Event("pointerdown");
  const observed = [];
  const scheduled = [];
  let warmed = 0;
  warmOnFirstGesture(target, () => { warmed += 1; }, work => scheduled.push(work), event => {
    observed.push(event);
    return event === accepted;
  });
  target.dispatchEvent(rejected);
  target.dispatchEvent(rejected);
  assert.equal(scheduled.length, 0);
  assert.equal(warmed, 0);
  target.dispatchEvent(accepted);
  assert.equal(scheduled.length, 1, "o listener continua armado depois da recusa");
  scheduled[0]();
  target.dispatchEvent(accepted);
  target.dispatchEvent(new Event("input"));
  assert.equal(warmed, 1);
  assert.deepEqual(observed, [rejected, rejected, accepted], "apos aceitar, nao observa outros gestos");
});

test("filtro real do Dashboard recusa glifo do tema e transicao, depois aceita gesto operacional", () => {
  // Executar o callback da fonte real, transpilado, com eventos DOM reais.
  // Nenhum predicado de producao e reescrito no teste.
  const source = ts.createSourceFile("OperationalDashboard.tsx", dashboardSource,
    ts.ScriptTarget.ES2022, true, ts.ScriptKind.TSX);
  const calls = [];
  function visit(node) {
    if (ts.isCallExpression(node) && node.expression.getText(source) === "warmOnFirstGesture")
      calls.push(node);
    ts.forEachChild(node, visit);
  }
  visit(source);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].arguments.length, 4, "somente o Dashboard opta pelo filtro");
  const dom = new JSDOM('<button class="ros-theme-toggle"><svg><path id="theme-glyph"></path></svg></button><button id="operational">Pedidos</button>');
  try {
    const predicate = ts.transpileModule(`(${calls[0].arguments[3].getText(source)})`, {
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
    }).outputText;
    const accept = vm.runInNewContext(predicate, { document: dom.window.document });
    let warmed = 0;
    warmOnFirstGesture(dom.window, () => { warmed += 1; }, work => work(), accept);
    const gesture = target => target.dispatchEvent(new dom.window.MouseEvent("pointerdown", { bubbles: true }));
    const root = dom.window.document.documentElement;
    const operational = dom.window.document.getElementById("operational");
    gesture(dom.window.document.getElementById("theme-glyph"));
    assert.equal(warmed, 0, "SVG/filho do botao tambem e gesto de tema");
    for (const className of ["ros-theme-transition", "ros-theme-fading"]) {
      root.classList.add(className);
      gesture(operational);
      assert.equal(warmed, 0, "gesto durante movimento nao consome o gate");
      root.classList.remove(className);
    }
    gesture(operational);
    gesture(operational);
    assert.equal(warmed, 1, "o primeiro gesto operacional depois do tema aquece uma vez");
  } finally { dom.window.close(); }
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

/**
 * Troca rAF, requestIdleCallback e setTimeout do `globalThis` por filas que o
 * teste esvazia na mao, e devolve tudo no fim — o relogio de verdade nunca
 * entra no teste.
 */
function withFakeScheduler(run, { idle = true } = {}) {
  const saved = {
    requestAnimationFrame: globalThis.requestAnimationFrame,
    requestIdleCallback: globalThis.requestIdleCallback,
    setTimeout: globalThis.setTimeout,
  };
  const frames = [];
  const idles = [];
  const timers = [];
  globalThis.requestAnimationFrame = (callback) => frames.push(callback);
  globalThis.requestIdleCallback = idle
    ? (callback, options) => idles.push({ callback, options })
    : undefined;
  globalThis.setTimeout = (callback, delay) => timers.push({ callback, delay });
  try {
    run({ frames, idles, timers });
  } finally {
    Object.assign(globalThis, saved);
  }
}

test("o agendador padrao tira o aquecimento de dentro do gesto", () => {
  // Medido na bancada do Mac Intel (04/10/2026): rodar o aquecimento DENTRO
  // do pointerdown custava 37 a 122 ms ao primeiro clique de cada tela.
  withFakeScheduler(({ frames, idles }) => {
    const target = recordingTarget();
    let warmed = 0;
    warmOnFirstGesture(target, () => {
      warmed += 1;
    });

    target.fire("pointerdown");
    assert.equal(warmed, 0, "o aquecimento rodou dentro do gesto");
    assert.equal(frames.length, 1, "o gesto nao esperou o proximo quadro");

    frames.shift()();
    assert.equal(warmed, 0, "o aquecimento rodou antes do respiro ocioso");
    assert.equal(idles.length, 1);
    assert.ok(
      idles[0].options.timeout > 0 && idles[0].options.timeout <= 2_000,
      "o respiro ocioso precisa de teto para nao esperar para sempre",
    );

    idles.shift().callback();
    assert.equal(warmed, 1);
  });
});

test("sem requestIdleCallback (Safari) o aquecimento cai numa tarefa depois do quadro", () => {
  withFakeScheduler(
    ({ frames, timers }) => {
      let warmed = 0;
      deferPastGesture(() => {
        warmed += 1;
      });
      frames.shift()();
      assert.equal(warmed, 0);
      assert.equal(timers.length, 1);
      // O objeto de opcoes do requestIdleCallback vira atraso zero no
      // setTimeout: a tarefa roda logo depois do quadro que o clique pintou.
      assert.ok(!(Number(timers[0].delay) > 0));
      timers.shift().callback();
      assert.equal(warmed, 1);
    },
    { idle: false },
  );
});

test("cancelar depois do gesto nao apaga o aquecimento ja agendado", () => {
  // O mesmo clique que troca de secao desmonta o efeito (cancel) — quando o
  // aquecimento rodava na hora, ele ja tinha acontecido. Continua igual.
  const target = recordingTarget();
  const scheduled = [];
  let warmed = 0;
  const cancel = warmOnFirstGesture(
    target,
    () => {
      warmed += 1;
    },
    (work) => scheduled.push(work),
  );

  target.fire("pointerdown");
  cancel();
  scheduled.forEach((work) => work());

  assert.equal(warmed, 1);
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

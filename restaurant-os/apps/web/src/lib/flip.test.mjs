import assert from "node:assert/strict";
import test from "node:test";
import {
  FLIP_CAP,
  arrivedIds,
  cancelFlips,
  decideFlip,
  hasFlyingFlips,
  planFlip,
  playFlip,
  readDurationToken,
  readFlipSnapshot,
} from "../ui/flip.ts";

/**
 * FLIP das telas de operacao (12/09/2026): o cartao do KDS e a linha de
 * Pedidos saem de onde estavam e deslizam ate onde estao. A regra de quando
 * animar e pura; o DOM entra aqui por dublês minimos, sem navegador.
 */

const box = (left, top, width = 100, height = 40) => ({ left, top, width, height });

test("planFlip: so o que mudou de lugar anima, do lugar antigo para o novo", () => {
  const before = new Map([
    ["a", box(0, 0)],
    ["b", box(0, 50)],
    ["c", box(0, 100)],
  ]);
  const after = new Map([
    ["a", box(0, 0)],
    ["b", box(300, 10)],
    ["c", box(0, 100.4)],
  ]);
  assert.deepEqual(planFlip(before, after), [{ id: "b", dx: -300, dy: 40, sx: 1, sy: 1 }]);
});

test("planFlip: escala entra so acima de 8% de diferenca de tamanho", () => {
  const before = new Map([
    ["small", box(0, 0, 105, 40)],
    ["big", box(0, 0, 200, 80)],
  ]);
  const after = new Map([
    ["small", box(0, 0, 100, 40)],
    ["big", box(0, 0, 100, 40)],
  ]);
  const moves = planFlip(before, after);
  assert.deepEqual(moves, [{ id: "big", dx: 0, dy: 0, sx: 2, sy: 2 }]);
});

test("planFlip: no maximo 8 por evento, e o alvo do toque ganha a vaga", () => {
  const before = new Map();
  const after = new Map();
  for (let index = 0; index < 12; index += 1) {
    before.set(`t${index}`, box(0, index * 50));
    after.set(`t${index}`, box(0, index * 50 + 20));
  }
  const moves = planFlip(before, after, { priority: ["t11"] });
  assert.equal(moves.length, FLIP_CAP);
  assert.equal(moves[0].id, "t11");
});

test("arrivedIds: chegou e o que nao estava na tela antes", () => {
  const before = new Map([["a", box(0, 0)]]);
  const after = new Map([
    ["a", box(0, 0)],
    ["n", box(0, 50)],
  ]);
  assert.deepEqual(arrivedIds(before, after), ["n"]);
});

test("decideFlip: montagem, troca de vista e refetch nunca animam", () => {
  const same = { eventKey: "e1", layoutKey: "flow" };
  assert.equal(decideFlip({ settled: false, previous: same, eventKey: "e2", layoutKey: "flow", flying: false }), "wait");
  assert.equal(decideFlip({ settled: true, previous: null, eventKey: "e1", layoutKey: "flow", flying: false }), "rebase");
  assert.equal(decideFlip({ settled: true, previous: same, eventKey: "e2", layoutKey: "focus", flying: false }), "rebase");
  assert.equal(decideFlip({ settled: true, previous: same, eventKey: "e1", layoutKey: "flow", flying: false }), "refresh");
  assert.equal(decideFlip({ settled: true, previous: same, eventKey: "e1", layoutKey: "flow", flying: true }), "keep");
  assert.equal(decideFlip({ settled: true, previous: same, eventKey: "e2", layoutKey: "flow", flying: false }), "animate");
});

function fakeDom({ reduce = false, hidden = false, innerHeight = 900, asyncCancel = false } = {}) {
  const listeners = [];
  const preference = new EventTarget();
  preference.matches = reduce;
  const view = {
    innerHeight,
    innerWidth: 1200,
    matchMedia: () => preference,
    getComputedStyle: () => ({
      getPropertyValue: (name) => (name === "--ros-duration-drawer" ? " 0.52s" : ""),
    }),
  };
  const doc = Object.assign(new EventTarget(), { hidden, defaultView: view });
  const animations = [];
  function element(id, rect) {
    return {
      id,
      ownerDocument: doc,
      rect,
      getAttribute: () => id,
      getBoundingClientRect() {
        return { ...this.rect, bottom: this.rect.top + this.rect.height, right: this.rect.left + this.rect.width };
      },
      animate(frames, options) {
        if (options.easing.startsWith("linear(")) throw new TypeError("unsupported easing");
        const handlers = {};
        const animation = {
          element: this,
          frames,
          options,
          addEventListener: (type, handler) => {
            handlers[type] = handler;
          },
          removeEventListener: (type, handler) => {
            if (handlers[type] === handler) delete handlers[type];
          },
          cancelled: false,
          cancel() {
            this.cancelled = true;
            if (!asyncCancel) handlers.cancel?.();
          },
          finish: () => handlers.finish?.(),
        };
        animations.push(animation);
        listeners.push(handlers);
        return animation;
      },
    };
  }
  const children = [];
  const root = {
    ownerDocument: doc,
    scrollLeft: 0,
    scrollTop: 0,
    getBoundingClientRect: () => ({ left: 10, top: 20, width: 1000, height: 800 }),
    querySelectorAll: () => ({ forEach: (callback) => children.forEach(callback) }),
  };
  return { root, children, element, animations, doc, preference };
}

test("readFlipSnapshot: posicao relativa ao conteudo rolado da raiz", () => {
  const dom = fakeDom();
  dom.root.scrollTop = 300;
  dom.children.push(dom.element("a", { left: 110, top: 70, width: 50, height: 20 }));
  assert.deepEqual(readFlipSnapshot(dom.root, "data-flip-id").get("a"), {
    left: 100,
    top: 350,
    width: 50,
    height: 20,
  });
});

test("playFlip: translate do lugar antigo ate none, com fallback de easing", () => {
  const dom = fakeDom();
  dom.children.push(dom.element("b", { left: 300, top: 60, width: 100, height: 40 }));
  const started = playFlip(dom.root, "data-flip-id", [{ id: "b", dx: -300, dy: 40, sx: 1, sy: 1 }], {
    duration: 520,
    easing: "linear(0, 1)",
    fallbackEasing: "cubic-bezier(0.22, 1.1, 0.36, 1)",
  });
  assert.equal(started.length, 1);
  assert.deepEqual(dom.animations[0].frames, [
    { transformOrigin: "top left", transform: "translate(-300px, 40px)" },
    { transformOrigin: "top left", transform: "none" },
  ]);
  assert.equal(dom.animations[0].options.easing, "cubic-bezier(0.22, 1.1, 0.36, 1)");
  assert.equal(hasFlyingFlips(dom.root), true);
  dom.animations[0].finish();
  assert.equal(hasFlyingFlips(dom.root), false);
});

test("playFlip: movimento reduzido, aba oculta e fora da tela nao animam", () => {
  const move = [{ id: "b", dx: 0, dy: 40, sx: 1, sy: 1 }];
  const timing = { duration: 220, easing: "ease-out" };
  for (const options of [{ reduce: true }, { hidden: true }]) {
    const dom = fakeDom(options);
    dom.children.push(dom.element("b", { left: 0, top: 60, width: 100, height: 40 }));
    assert.equal(playFlip(dom.root, "data-flip-id", move, timing).length, 0);
  }
  const far = fakeDom({ innerHeight: 900 });
  far.children.push(far.element("b", { left: 0, top: 2000, width: 100, height: 40 }));
  assert.equal(playFlip(far.root, "data-flip-id", move, timing).length, 0);
});

test("readDurationToken: le ms ou s do token e cai no fallback", () => {
  const dom = fakeDom();
  const element = dom.element("x", box(0, 0));
  assert.equal(readDurationToken(element, "--ros-duration-drawer", 1), 520);
  assert.equal(readDurationToken(element, "--ros-duration-missing", 360), 360);
});

test("cancelFlips: libera o registro antes do evento cancel assincrono do navegador", () => {
  const dom = fakeDom({ asyncCancel: true });
  dom.children.push(dom.element("b", box(0, 60)));
  const [animation] = playFlip(dom.root, "data-flip-id", [{ id: "b", dx: 0, dy: 40, sx: 1, sy: 1 }], {
    duration: 520, easing: "ease-out",
  });
  assert.equal(hasFlyingFlips(dom.root), true);
  cancelFlips(dom.root);
  assert.equal(animation.cancelled, true);
  assert.equal(hasFlyingFlips(dom.root), false);
});

test("playFlip: ocultar a aba ou ativar movimento reduzido interrompe o voo atual", () => {
  for (const change of ["hidden", "reduced"]) {
    const dom = fakeDom({ asyncCancel: true });
    dom.children.push(dom.element("b", box(0, 60)));
    const [animation] = playFlip(dom.root, "data-flip-id", [{ id: "b", dx: 0, dy: 40, sx: 1, sy: 1 }], {
      duration: 520, easing: "ease-out",
    });
    if (change === "hidden") {
      dom.doc.hidden = true;
      dom.doc.dispatchEvent(new Event("visibilitychange"));
    } else {
      dom.preference.matches = true;
      dom.preference.dispatchEvent(new Event("change"));
    }
    assert.equal(animation.cancelled, true, change);
    assert.equal(hasFlyingFlips(dom.root), false, change);
  }
});

test("playFlip: ignora caixas sem area e fora do viewport horizontal", () => {
  for (const rect of [box(0, 60, 0), box(0, 60, 100, 0), box(2400, 60), box(-2400, 60)]) {
    const dom = fakeDom();
    dom.children.push(dom.element("b", rect));
    assert.equal(playFlip(dom.root, "data-flip-id", [{ id: "b", dx: 0, dy: 40, sx: 1, sy: 1 }], {
      duration: 520, easing: "ease-out",
    }).length, 0);
  }
});

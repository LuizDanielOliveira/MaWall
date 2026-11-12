import assert from "node:assert/strict";
import test from "node:test";
import {
  React,
  loadComponent,
  mount,
} from "./test-support/component-harness.mjs";

/*
 * A COMANDA IMPRIME (Onda 3, PR 3.3): o modulo de movimento, com o motor
 * WAAPI falso. Prende o que o operador sente e o que nao pode acontecer:
 *  - o papel sai da fenda pelo PROPRIO poligono serrilhado (mesmos vertices,
 *    `y` em zero no comeco), o carimbo bate depois e a acao entra;
 *  - so as propriedades da lista animam, nenhuma para sempre, nenhuma presa
 *    no fim (`fill` sem `forwards`), e nenhum estilo inline sobra;
 *  - silencio: movimento reduzido, aba oculta, folha fora da tela, motor sem
 *    WAAPI ou que recusa a animacao nao animam nada nem quebram;
 *  - interrupcao: escolher outro pedido no meio cancela o anterior inteiro;
 *  - o gancho imprime na TROCA de id, nunca em atualizacao do mesmo pedido.
 *
 * Asserts com no do DOM so com `assert.ok` (um `equal` com no que falha
 * estoura a memoria do teste).
 */

const POLYGON =
  "polygon(0px 0px, 100% 0px, 100% 100%, 98.33% calc(100% - 9px), 96.67% 100%, 0px 100%)";
const SHADOW = "drop-shadow(rgba(28, 25, 23, 0.2) 0px 16px 22px)";

function motionEnvironment({ tokens = {}, clipPath = POLYGON, refuse } = {}) {
  const animations = [];
  const originalAnimate = HTMLElement.prototype.animate;
  const originalRect = HTMLElement.prototype.getBoundingClientRect;
  const originalMedia = window.matchMedia;
  const originalComputed = window.getComputedStyle;
  const hidden = Object.getOwnPropertyDescriptor(document, "hidden");
  const media = new window.EventTarget();
  media.matches = false;
  window.matchMedia = () => media;
  Object.defineProperty(document, "hidden", { configurable: true, value: false });
  window.getComputedStyle = (element) => ({
    getPropertyValue(name) {
      if (name in tokens) return tokens[name];
      if (name === "clip-path" && element.classList.contains("order-paper")) return clipPath;
      if (name === "filter" && element.classList.contains("order-comanda")) return SHADOW;
      return "";
    },
  });
  HTMLElement.prototype.getBoundingClientRect = () => ({
    x: 20, y: 20, top: 20, left: 20, bottom: 520, right: 560, width: 540, height: 500,
  });
  HTMLElement.prototype.animate = function (frames, options) {
    if (refuse?.(options)) throw new TypeError(`recusado: ${options.easing}`);
    const animation = {
      element: this,
      frames,
      options,
      cancelled: false,
      onfinish: null,
      oncancel: null,
      cancel() {
        this.cancelled = true;
        this.oncancel?.();
      },
    };
    animations.push(animation);
    return animation;
  };
  return {
    animations,
    on: (selector) => animations.filter((a) => a.element.matches(selector)),
    setHidden(value) {
      Object.defineProperty(document, "hidden", { configurable: true, value });
      document.dispatchEvent(new window.Event("visibilitychange"));
    },
    setReduced(value) {
      media.matches = value;
      media.dispatchEvent(new window.Event("change"));
    },
    restore() {
      HTMLElement.prototype.animate = originalAnimate;
      HTMLElement.prototype.getBoundingClientRect = originalRect;
      window.matchMedia = originalMedia;
      window.getComputedStyle = originalComputed;
      if (hidden) Object.defineProperty(document, "hidden", hidden);
      else delete document.hidden;
    },
  };
}

/** A folha como o detalhe monta: comanda (papel + carimbo) e acao. */
function folha({ cancelled = false, channel = false } = {}) {
  const sheet = document.createElement("div");
  sheet.className = "order-sheet";
  sheet.innerHTML = `
    <article class="order-comanda">
      <div class="order-paper"${cancelled ? ' data-cancelled="true"' : ""}>
        <header class="order-detail-header"><span class="order-detail-code">#4821</span></header>
        ${
          channel
            ? `<section class="channel-payment">
                ${cancelled ? '<span class="order-stamp" data-tone="danger">Cancelado</span>' : ""}
                <div class="channel-payment-callout" data-tone="success">
                  <div class="channel-payment-callout-text"><strong>Pago no aplicativo</strong><span>nota</span></div>
                </div>
              </section>`
            : `<section class="order-comanda-pay"><div class="order-comanda-stamp-area">
                <span class="order-stamp" data-tone="success">Paga</span></div></section>`
        }
      </div>
    </article>
    <section class="order-action" tabindex="-1" aria-label="O que fazer">
      <button type="button" class="order-detail-close" aria-label="Fechar">x</button>
      <div class="order-detail-body"><button type="button">Avisar pronto</button></div>
      <div class="order-action-foot"><button type="button">Editar</button></div>
    </section>`;
  document.body.append(sheet);
  return sheet;
}

const { playComandaPrint, collapsedPolygon, useComandaPrint, COMANDA_PRINT_PROPERTIES } =
  loadComponent("components/orders/comanda-print-motion.ts");

const keysOf = (animation) =>
  animation.frames.flatMap((frame) => Object.keys(frame).filter((key) => key !== "offset"));

function semEstiloPreso(sheet) {
  const presos = [sheet, ...sheet.querySelectorAll("*")].filter((node) =>
    node.hasAttribute("style"),
  );
  assert.ok(presos.length === 0, `estilo inline sobrou em ${presos.map((n) => n.className).join(", ")}`);
}

test("o papel sai da fenda pelo proprio poligono, o carimbo bate depois e a acao entra", () => {
  const env = motionEnvironment({
    tokens: {
      "--ros-duration-story": "720ms",
      "--ros-duration-context": "360ms",
      "--ros-duration-spring": "480ms",
      "--ros-ease-enter": "cubic-bezier(0.16, 1, 0.3, 1)",
      "--ros-ease-spring": "linear(0, 1.08 60%, 1)",
    },
  });
  const sheet = folha();
  try {
    playComandaPrint(sheet);
    const [papel] = env.on(".order-paper");
    assert.ok(papel, "o papel anima");
    assert.deepEqual(papel.frames.map((f) => f.clipPath), [
      "polygon(0px 22px, 100% 22px, 100% 22px, 98.33% 22px, 96.67% 22px, 0px 22px)",
      POLYGON,
    ]);
    // O recorte fecha na linha da subida: com o mesmo tempo e a mesma curva do
    // translateY, a borda de cima fica parada na altura de repouso (por baixo da
    // fenda) e o papel nunca aparece acima dela.
    assert.equal(papel.frames[0].transform, `translateY(-${22}px)`);
    assert.ok(papel.frames.every((f) => !f.easing), "uma curva so para recorte e subida");
    assert.equal(papel.frames[0].transform, "translateY(-22px)");
    assert.equal(papel.frames[1].transform, "none");
    assert.equal(papel.options.duration, 720);
    assert.equal(papel.options.easing, "cubic-bezier(0.16, 1, 0.3, 1)");

    const [sombra] = env.on(".order-comanda");
    assert.ok(sombra, "a sombra sai enquanto o papel corre");
    assert.deepEqual(sombra.frames.map((f) => f.filter), ["none", "none", SHADOW]);
    assert.equal(sombra.options.duration, 720 + 360, "acende em context ms depois da alimentacao");
    assert.ok(
      Math.round(sombra.frames[1].offset * sombra.options.duration) >= papel.options.duration,
      "sem sombra nos 720 ms inteiros: ela so comeca a acender depois de o papel parar",
    );

    const [carimbo] = env.on(".order-stamp");
    assert.ok(carimbo, "o carimbo bate");
    assert.deepEqual(carimbo.frames, [
      { opacity: 0, scale: "1.8" },
      { opacity: 1, scale: "1" },
    ]);
    assert.equal(carimbo.options.delay, 480, "depois de o papel sair");
    assert.equal(carimbo.options.duration, 360);
    assert.equal(carimbo.options.easing, "linear(0, 1.08 60%, 1)");

    const acao = env.animations.filter((a) => a.element.parentElement?.matches(".order-action"));
    assert.equal(acao.length, 3, "cada filho da coluna da acao entra");
    for (const filho of acao) {
      assert.equal(filho.options.delay, 72, "dois passos de fila");
      assert.equal(filho.frames[0].opacity, 0);
    }
    assert.equal(acao[0].frames[0].transform, "translateY(8px)");
    assert.ok(
      !("transform" in acao.at(-1).frames[0]),
      "o ultimo filho encosta no fundo: so acende, nunca desce (rolagem)",
    );

    for (const animation of env.animations) {
      for (const key of keysOf(animation)) {
        assert.ok(COMANDA_PRINT_PROPERTIES.includes(key), `anima ${key}`);
      }
      assert.ok(!["forwards", "both"].includes(animation.options.fill), "nada preso no fim");
      assert.notEqual(animation.options.iterations, Infinity);
      assert.ok(animation.options.duration > 0 && animation.options.duration <= 720 + 360);
    }
    semEstiloPreso(sheet);
  } finally {
    sheet.remove();
    env.restore();
  }
});

test("canal pago: o aviso vira carimbo; cancelado: so o CANCELADO bate", () => {
  const env = motionEnvironment();
  const pago = folha({ channel: true });
  const cancelado = folha({ channel: true, cancelled: true });
  try {
    playComandaPrint(pago);
    assert.equal(env.on(".channel-payment-callout-text > strong").length, 1);
    env.animations.length = 0;
    playComandaPrint(cancelado);
    assert.equal(env.on(".channel-payment-callout-text > strong").length, 0, "a nota nao bate");
    assert.equal(env.on(".order-stamp").length, 1);
  } finally {
    pago.remove();
    cancelado.remove();
    env.restore();
  }
});

test("sem tokens na arvore: os tempos e curvas do espelho rosMotion", () => {
  const env = motionEnvironment();
  const sheet = folha();
  try {
    playComandaPrint(sheet);
    const [papel] = env.on(".order-paper");
    assert.equal(papel.options.duration, 720);
    assert.equal(papel.options.easing, "cubic-bezier(0.16, 1, 0.3, 1)");
    const [carimbo] = env.on(".order-stamp");
    assert.equal(carimbo.options.delay, 480);
    assert.equal(carimbo.options.duration, 360);
    assert.equal(carimbo.options.easing, "cubic-bezier(0.34, 1.3, 0.64, 1)");
  } finally {
    sheet.remove();
    env.restore();
  }
});

test("mola recusada pelo motor: o carimbo bate com o cubic-bezier do token", () => {
  const env = motionEnvironment({
    tokens: { "--ros-ease-spring": "linear(0, 1.08 60%, 1)" },
    refuse: (options) => options.easing.startsWith("linear("),
  });
  const sheet = folha();
  try {
    playComandaPrint(sheet);
    const [carimbo] = env.on(".order-stamp");
    assert.ok(carimbo, "o carimbo bate, nao some");
    assert.equal(carimbo.options.easing, "cubic-bezier(0.34, 1.3, 0.64, 1)");
  } finally {
    sheet.remove();
    env.restore();
  }
});

test("silencio: movimento reduzido, aba oculta e folha fora da tela nao animam nem enfileiram", () => {
  const env = motionEnvironment();
  const sheet = folha();
  try {
    env.setReduced(true);
    playComandaPrint(sheet);
    env.setReduced(false);
    env.setHidden(true);
    playComandaPrint(sheet);
    env.setHidden(false);
    assert.equal(env.animations.length, 0);
    const paper = sheet.querySelector(".order-paper");
    paper.getBoundingClientRect = () => ({
      top: 9000, bottom: 9500, left: 20, right: 560, width: 540, height: 500,
    });
    playComandaPrint(sheet);
    assert.equal(env.animations.length, 0, "papel fora da tela nao imprime");
    env.setHidden(true);
    env.setHidden(false);
    assert.equal(env.animations.length, 0, "voltar a aba nao reimprime nada velho");
    semEstiloPreso(sheet);
  } finally {
    sheet.remove();
    env.restore();
  }
});

test("esconder a aba ou pedir menos movimento no meio cancela tudo", () => {
  const env = motionEnvironment();
  const sheet = folha();
  try {
    playComandaPrint(sheet);
    assert.ok(env.animations.length > 0);
    env.setHidden(true);
    assert.ok(env.animations.every((a) => a.cancelled), "aba oculta cancela");
    env.setHidden(false);
    const antes = env.animations.length;
    playComandaPrint(sheet);
    env.setReduced(true);
    assert.ok(env.animations.slice(antes).every((a) => a.cancelled), "menos movimento cancela");
    assert.ok(env.animations.every((a) => a.onfinish === null && a.oncancel === null));
  } finally {
    sheet.remove();
    env.restore();
  }
});

test("outro pedido no meio: a impressao anterior e cancelada inteira, sem estilo preso", () => {
  const env = motionEnvironment();
  const sheet = folha();
  let stop;
  try {
    playComandaPrint(sheet);
    const primeira = env.animations.length;
    stop = playComandaPrint(sheet);
    assert.equal(env.animations.length, primeira * 2);
    assert.ok(env.animations.slice(0, primeira).every((a) => a.cancelled), "a anterior para");
    assert.ok(env.animations.slice(primeira).every((a) => !a.cancelled), "a nova corre");
    // Terminar a nova solta os ouvintes: esconder a aba depois nao cancela nada.
    for (const animation of env.animations.slice(primeira)) animation.onfinish?.();
    env.setHidden(true);
    assert.ok(env.animations.slice(primeira).every((a) => !a.cancelled));
    semEstiloPreso(sheet);
  } finally {
    stop?.();
    sheet.remove();
    env.restore();
  }
});

test("motor sem WAAPI ou que recusa tudo deixa a tela usavel", () => {
  const env = motionEnvironment({ refuse: () => true });
  const sheet = folha();
  try {
    assert.doesNotThrow(() => playComandaPrint(sheet)());
    HTMLElement.prototype.animate = undefined;
    assert.doesNotThrow(() => playComandaPrint(sheet)());
    assert.doesNotThrow(() => playComandaPrint(null)());
    semEstiloPreso(sheet);
  } finally {
    sheet.remove();
    env.restore();
  }
});

test("o poligono fechado tem os mesmos vertices, com todo y em zero", () => {
  assert.equal(
    collapsedPolygon("polygon(0 0, 100% 0, 98.33% calc(100% - 9px), 0 100%)"),
    "polygon(0 0px, 100% 0px, 98.33% 0px, 0 0px)",
  );
  assert.equal(
    collapsedPolygon("polygon(evenodd, 0px 0px, 100% 100%)"),
    "polygon(evenodd, 0px 0px, 100% 0px)",
  );
  assert.equal(collapsedPolygon("inset(0px)"), null);
  assert.equal(collapsedPolygon("polygon(0px)"), null);
});

test("recorte que nao e poligono: o papel ainda sai, sem quebrar", () => {
  const env = motionEnvironment({ clipPath: "none" });
  const sheet = folha();
  try {
    playComandaPrint(sheet);
    const [papel] = env.on(".order-paper");
    assert.deepEqual(papel.frames.map((f) => f.clipPath), ["inset(22px 0px calc(100% - 22px) 0px)", "inset(0px)"]);
  } finally {
    sheet.remove();
    env.restore();
  }
});

test("o gancho imprime na TROCA de pedido; tempo real, refetch e troca de estado nao reimprimem", async () => {
  const env = motionEnvironment();
  function Painel({ id, status, loading }) {
    const ref = useComandaPrint(id);
    if (!id) return React.createElement("p", null, "vazio");
    if (loading) return React.createElement("p", null, "carregando");
    return React.createElement(
      "div",
      { ref, className: "order-sheet" },
      React.createElement(
        "article",
        { className: "order-comanda" },
        React.createElement(
          "div",
          { className: "order-paper" },
          React.createElement("span", { className: "order-stamp" }, status),
        ),
      ),
      React.createElement(
        "section",
        { className: "order-action" },
        React.createElement("button", { type: "button" }, status),
      ),
    );
  }
  const papelDe = () => env.on(".order-paper");
  const view = await mount(Painel, { id: null, status: "OPEN" }, (child) =>
    React.createElement(React.StrictMode, null, child),
  );
  try {
    assert.equal(papelDe().length, 0, "sem pedido, nada imprime");
    await view.render({ id: "A", status: "OPEN" });
    assert.equal(papelDe().filter((a) => !a.cancelled).length, 1, "escolher A imprime");
    const depoisDeA = env.animations.length;
    await view.render({ id: "A", status: "READY" });
    await view.render({ id: "A", status: "READY" });
    assert.equal(env.animations.length, depoisDeA, "o mesmo pedido atualizado nao reimprime");

    await view.render({ id: "B", status: "OPEN", loading: true });
    assert.ok(env.animations.every((a) => a.cancelled || a.onfinish === null), "A para ao sair");
    assert.equal(env.animations.length, depoisDeA, "carregando: nada imprime ainda");
    await view.render({ id: "B", status: "OPEN" });
    assert.equal(papelDe().length, 2, "B imprime quando a folha chega");
    await view.render({ id: "B", status: "OPEN" });
    assert.equal(papelDe().length, 2);

    await view.render({ id: "C", status: "OPEN" });
    assert.equal(papelDe().length, 3);
    const deB = env.animations.filter((a) => a.element.matches(".order-paper"))[1];
    assert.ok(deB.cancelled, "trocar no meio cancela a impressao anterior");

    await view.render({ id: null, status: "OPEN" });
    await view.render({ id: "C", status: "OPEN" });
    assert.equal(papelDe().length, 4, "fechar e reabrir o mesmo pedido e escolher de novo");
  } finally {
    await view.unmount();
    assert.ok(env.animations.at(-1).cancelled, "desmontar no meio cancela");
    env.restore();
  }
});

test("StrictMode montando ja com pedido: imprime uma vez so, e desmontar ainda cancela", async () => {
  const env = motionEnvironment();
  function Painel({ id }) {
    const ref = useComandaPrint(id);
    return React.createElement(
      "div",
      { ref, className: "order-sheet" },
      React.createElement("div", { className: "order-paper" }),
    );
  }
  const view = await mount(Painel, { id: "A" }, (child) =>
    React.createElement(React.StrictMode, null, child),
  );
  try {
    const papeis = env.on(".order-paper");
    assert.equal(papeis.length, 1, "a limpeza dupla do StrictMode nao reimprime");
    assert.ok(!papeis[0].cancelled, "e nao cancela a impressao que esta correndo");
    await view.render({ id: "A" });
    assert.equal(env.on(".order-paper").length, 1);
  } finally {
    await view.unmount();
    assert.ok(env.on(".order-paper").every((a) => a.cancelled), "desmontar de verdade cancela");
    env.restore();
  }
});

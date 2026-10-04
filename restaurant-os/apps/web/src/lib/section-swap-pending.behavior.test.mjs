import assert from "node:assert/strict";
import test from "node:test";
import {
  React,
  act,
  deferred,
  flush,
  loadComponent,
  mount,
} from "./test-support/component-harness.mjs";

/*
 * A BARRA "CARREGANDO" DA TROCA DE SECAO NAO RE-RENDERIZA A TELA QUE SAI
 * (04/10/2026, auditoria/desktop-mac-20261004-desempenho/lisura-painel.md).
 *
 * O `isPending` vivia no OperationalDashboard: virar `true` no toque do trilho
 * re-renderizava o painel e, com ele, a tela que estava saindo — 120-380 ms
 * antes do primeiro quadro num Mac Intel emulado. Agora ele mora na moldura
 * `SectionSwap`: a barra acende so nela, e a tela antiga segue intacta ate a
 * nova fazer commit. Este teste segura a tela nova num Suspense para olhar o
 * meio da transicao.
 *
 * AS TELAS VISITADAS FICAM MONTADAS (rodada 3, 04/10/2026,
 * auditoria/desktop-mac-20261004-desempenho/rodada3/A.md). O segundo bloco
 * prova o que a tela guardada promete: o estado sobrevive, os efeitos param
 * enquanto ela esta oculta e voltam na revelacao, ela nao re-renderiza
 * escondida e o conteudo dela nao fica visivel.
 */
const { SectionSwap } = loadComponent("components/layout/SectionSwap.tsx");

// Observa o hook real, sem fabricar pending: uma Action async ainda aberta
// conserva a lane do React enquanto uma navegacao urgente ja fez commit.
// O ensaio nativo encontrou a mesma fronteira com lanes de Activity guardadas;
// este fixture reproduz a fronteira, nao pretende modelar GPU/pintura do Chromium.
function loadObservedSectionSwap(observe) {
  return loadComponent("components/layout/SectionSwap.tsx", {
    react: {
      ...React,
      useTransition() {
        const transition = React.useTransition();
        React.useLayoutEffect(() => observe(transition[0]));
        return transition;
      },
    },
  }).SectionSwap;
}

const activeFrame = (view) => view.element.querySelector(
  '.app-section-swap:not([data-section-kept="hidden"])',
);

function assertPending(view, expected) {
  const frame = activeFrame(view);
  assert.ok(frame, "ha uma moldura ativa");
  assert.equal(frame.classList.contains("is-pending"), expected);
  assert.equal(frame.getAttribute("aria-busy"), String(expected));
  for (const hidden of view.element.querySelectorAll('[data-section-kept="hidden"]')) {
    assert.equal(hidden.classList.contains("is-pending"), false);
    assert.equal(hidden.getAttribute("aria-busy"), null);
    assert.equal(hidden.hasAttribute("inert"), true);
    assert.equal(hidden.getAttribute("aria-hidden"), "true");
  }
}

test("um pending React ainda aberto nao acompanha o commit nem ressuscita ao voltar para a origem", async () => {
  let nativePending = false;
  const ObservedSectionSwap = loadObservedSectionSwap((value) => { nativePending = value; });
  const background = deferred();
  const second = deferred();
  const handle = { current: null };
  let goTo;
  let actionCalls = 0;
  let actionCompleted = false;
  function Host() {
    const [active, setActive] = React.useState("a");
    goTo = setActive;
    return React.createElement(ObservedSectionSwap, {
      handleRef: handle,
      activeKey: active,
      sections: ["a", "b"].map((key) => ({
        key,
        node: React.createElement("p", { "data-pending-screen": key }, key),
      })),
    });
  }
  const view = await mount(Host);
  try {
    await act(async () => { handle.current(async () => { await background.promise; }); });
    assert.equal(nativePending, true, "a Action real permanece aberta");
    assertPending(view, true);

    await act(async () => goTo("b"));
    assert.equal(nativePending, true, "o commit urgente nao encerrou a Action de fundo");
    assert.equal(activeFrame(view).querySelector("[data-pending-screen]").dataset.pendingScreen, "b");
    assertPending(view, false);

    await act(async () => goTo("a"));
    assert.equal(nativePending, true);
    assertPending(view, false);

    // O mesmo hook ja esta pending. Um novo pedido precisa sinalizar mesmo
    // assim, inclusive uma Action que aguarda na propria secao (self-nav).
    await act(async () => {
      handle.current(async () => {
        actionCalls += 1;
        await second.promise;
        actionCompleted = true;
      });
    });
    assert.equal(actionCalls, 1, "a Action original e encaminhada uma vez");
    assert.equal(actionCompleted, false);
    assert.equal(nativePending, true);
    assertPending(view, true);
    await act(async () => {
      second.resolve();
      background.resolve();
      await Promise.all([second.promise, background.promise]);
    });
    await flush();
    assert.equal(actionCompleted, true, "o resultado async continua sendo acompanhado pelo React");
    assert.equal(nativePending, false);
    assertPending(view, false);
  } finally {
    background.resolve();
    second.resolve();
    await view.unmount();
  }
});

test("dois destinos Suspense rapidos mantem a origem ate o ultimo destino fazer commit", async () => {
  const gates = { b: deferred(), c: deferred() };
  const ready = { b: false, c: false };
  const handle = { current: null };
  let goTo;
  function Screen({ id }) {
    if (id !== "a" && !ready[id]) throw gates[id].promise;
    return React.createElement("p", { "data-rapid-screen": id }, id);
  }
  function Host() {
    const [active, setActive] = React.useState("a");
    goTo = setActive;
    return React.createElement(React.Suspense, { fallback: React.createElement("p", { "data-fallback": true }, "espera") },
      React.createElement(SectionSwap, {
        handleRef: handle,
        activeKey: active,
        sections: [{ key: active, node: React.createElement(Screen, { id: active }) }],
      }));
  }
  const view = await mount(Host);
  try {
    await act(async () => handle.current(() => goTo("b")));
    assertPending(view, true);
    await act(async () => handle.current(() => goTo("c")));
    assertPending(view, true);
    assert.equal(activeFrame(view).querySelector("[data-rapid-screen]").dataset.rapidScreen, "a");
    assert.equal(view.element.querySelector("[data-fallback]"), null);
    ready.c = true;
    await act(async () => { gates.c.resolve(); await gates.c.promise; });
    await flush();
    assert.equal(activeFrame(view).querySelector("[data-rapid-screen]").dataset.rapidScreen, "c");
    assertPending(view, false);
    ready.b = true;
    await act(async () => { gates.b.resolve(); await gates.b.promise; });
    await flush();
    assert.equal(activeFrame(view).querySelector("[data-rapid-screen]").dataset.rapidScreen, "c",
      "o destino antigo que terminou depois nao vence o ultimo pedido");
    assertPending(view, false);
    await act(async () => handle.current(() => goTo("c")));
    await flush();
    assertPending(view, false, "self-navigation sincrona nao deixa progresso preso");
  } finally {
    gates.b.resolve();
    gates.c.resolve();
    await view.unmount();
  }
});

test("interromper um destino Suspense pela origem encerra o feedback sem esperar a tela descartada", async () => {
  const gate = deferred();
  let ready = false;
  let nativePending = false;
  const ObservedSectionSwap = loadObservedSectionSwap((value) => { nativePending = value; });
  const handle = { current: null };
  let goTo;
  function Screen({ id }) {
    if (id === "b" && !ready) throw gate.promise;
    return React.createElement("p", { "data-aborted-screen": id }, id);
  }
  function Host() {
    const [active, setActive] = React.useState("a");
    goTo = setActive;
    return React.createElement(React.Suspense, { fallback: React.createElement("p", null, "espera") },
      React.createElement(ObservedSectionSwap, {
        handleRef: handle,
        activeKey: active,
        sections: [{ key: active, node: React.createElement(Screen, { id: active }) }],
      }));
  }
  const view = await mount(Host);
  try {
    await act(async () => handle.current(() => goTo("b")));
    assert.equal(nativePending, true);
    assertPending(view, true);
    await act(async () => goTo("a"));
    await flush();
    assert.equal(nativePending, false, "a atualizacao urgente descarta o destino que suspendeu");
    assertPending(view, false);
    assert.equal(activeFrame(view).querySelector("[data-aborted-screen]").dataset.abortedScreen, "a");
    ready = true;
    await act(async () => { gate.resolve(); await gate.promise; });
    await flush();
    assert.equal(activeFrame(view).querySelector("[data-aborted-screen]").dataset.abortedScreen, "a");
    assertPending(view, false);
  } finally {
    gate.resolve();
    await view.unmount();
  }
});

test("a barra acende na moldura sem re-renderizar a tela que sai, e apaga no commit da nova", async () => {
  let oldRenders = 0;
  function Old() {
    oldRenders += 1;
    return React.createElement("p", null, "tela antiga");
  }
  let ready = false;
  let release = () => {};
  const gate = new Promise((done) => {
    release = done;
  });
  function Next() {
    if (!ready) throw gate;
    return React.createElement("p", null, "tela nova");
  }
  const handle = { current: null };
  let goTo = () => {};
  function Host() {
    const [section, setSection] = React.useState("old");
    goTo = setSection;
    return React.createElement(
      React.Suspense,
      { fallback: React.createElement("p", null, "carregando") },
      React.createElement(SectionSwap, {
        handleRef: handle,
        activeKey: section,
        sections: [
          {
            key: "guarded",
            node: React.createElement("p", null, "tela guardada"),
          },
          {
            key: section,
            node:
              section === "old"
                ? React.createElement(Old)
                : React.createElement(Next),
          },
        ],
      }),
    );
  }

  const view = await mount(Host);
  try {
    const swap = () => view.element.querySelector('.app-section-swap:not([data-section-kept="hidden"])');
    const guarded = () => view.element.querySelector('[data-section-kept="hidden"]');
    assert.equal(oldRenders, 1);
    assert.equal(swap().className, "app-section-swap");
    assert.equal(swap().hasAttribute("inert"), false);
    assert.equal(swap().getAttribute("aria-hidden"), null);
    assert.equal(guarded().classList.contains("is-pending"), false);
    assert.equal(guarded().hasAttribute("inert"), true);
    assert.equal(guarded().getAttribute("aria-hidden"), "true");
    assert.equal(typeof handle.current, "function", "a moldura entrega o startTransition dela");

    await act(async () => {
      handle.current(() => goTo("next"));
    });
    // A tela nova ainda carrega: a antiga fica na frente, com a barra acesa.
    assert.equal(swap().className, "app-section-swap is-pending");
    assert.equal(swap().getAttribute("aria-busy"), "true");
    assert.equal(swap().hasAttribute("inert"), false, "a tela ainda ativa nao fica oculta enquanto a proxima suspende");
    assert.equal(swap().getAttribute("aria-hidden"), null);
    assert.equal(guarded().classList.contains("is-pending"), false,
      "a barra da ativa nao cria pseudo de progresso na moldura guardada");
    assert.equal(guarded().getAttribute("aria-busy"), null);
    assert.equal(guarded().hasAttribute("inert"), true);
    assert.equal(guarded().getAttribute("aria-hidden"), "true");
    assert.match(view.element.textContent, /tela antiga/);
    assert.equal(oldRenders, 1, "acender a barra nao re-renderiza a tela que sai");

    ready = true;
    await act(async () => {
      release();
      await gate;
    });
    await flush();
    assert.match(view.element.textContent, /tela nova/);
    assert.equal(swap().className, "app-section-swap");
    assert.equal(swap().getAttribute("aria-busy"), "false");
    assert.equal(swap().hasAttribute("inert"), false);
    assert.equal(swap().getAttribute("aria-hidden"), null);
    assert.equal(guarded().classList.contains("is-pending"), false);
  } finally {
    await view.unmount();
  }
});

test("a tela guardada volta com o estado dela, sem rodar nada nem re-renderizar enquanto oculta", async () => {
  const log = [];
  let renders = { a: 0, b: 0 };
  let bump = () => {};
  function Screen({ id, tick }) {
    renders[id] += 1;
    const [typed, setTyped] = React.useState("");
    if (id === "a") bump = setTyped;
    React.useEffect(() => {
      log.push(`efeito ${id} on`);
      // Um intervalo de verdade: oculta, a tela nao pode continuar consultando.
      const timer = setInterval(() => log.push(`tique ${id}`), 1);
      return () => {
        clearInterval(timer);
        log.push(`efeito ${id} off`);
      };
    }, [id]);
    return React.createElement(
      "section",
      { "data-screen": id },
      `tela ${id} ${typed} t${tick}`,
      React.createElement("button", { type: "button" }, `botao ${id}`),
    );
  }
  const handle = { current: null };
  let goTo = () => {};
  let setTick = () => {};
  function Host() {
    const [state, setState] = React.useState({ active: "a", kept: ["a"] });
    const [tick, setTickState] = React.useState(0);
    setTick = setTickState;
    goTo = (next) =>
      setState((current) => ({
        active: next,
        kept: current.kept.includes(next) ? current.kept : [...current.kept, next],
      }));
    return React.createElement(SectionSwap, {
      handleRef: handle,
      activeKey: state.active,
      sections: state.kept.map((key) => ({
        key,
        node:
          key === state.active
            ? React.createElement(Screen, { id: key, tick })
            : null,
      })),
    });
  }

  const view = await mount(Host);
  try {
    const frame = (id) =>
      view.element.querySelector(`[data-screen="${id}"]`)?.parentElement ?? null;
    await act(async () => bump("rascunho"));
    assert.match(view.element.textContent, /tela a rascunho t0/);

    await act(async () => handle.current(() => goTo("b")));
    await flush();
    const frames = [...view.element.querySelectorAll(".app-section-swap")];
    assert.equal(frames.length, 2, "a tela A continua no DOM, guardada");
    assert.equal(frame("a").getAttribute("data-section-kept"), "hidden");
    assert.equal(frame("b").getAttribute("data-section-kept"), null);
    assert.equal(frame("a").getAttribute("aria-busy"), null);
    assert.equal(frame("a").hasAttribute("inert"), true, "a guarda DOM vale tambem no fallback display:none do React");
    assert.equal(frame("a").getAttribute("aria-hidden"), "true");
    assert.equal(frame("b").hasAttribute("inert"), false);
    assert.equal(frame("b").getAttribute("aria-hidden"), null);
    // Oculta: sem `content-visibility` no jsdom, fica o `display: none` do React.
    assert.equal(
      view.element.querySelector('[data-screen="a"]').style.display,
      "none",
      "o conteudo da tela guardada nao aparece",
    );
    assert.ok(log.includes("efeito a off"), "oculta, a tela desmonta os efeitos");

    const rendersOfA = renders.a;
    const ticksBefore = log.filter((line) => line === "tique a").length;
    await act(async () => setTick(1));
    await new Promise((done) => setTimeout(done, 20));
    await flush();
    assert.equal(renders.a, rendersOfA, "oculta, a tela nao re-renderiza quando o painel re-renderiza");
    assert.equal(
      log.filter((line) => line === "tique a").length,
      ticksBefore,
      "oculta, o intervalo da tela parou",
    );

    log.length = 0;
    await act(async () => handle.current(() => goTo("a")));
    await flush();
    assert.equal(
      [...view.element.querySelectorAll(".app-section-swap")].length,
      2,
      "voltar nao remonta nada: as duas molduras sao as mesmas",
    );
    assert.match(
      view.element.querySelector('[data-screen="a"]').textContent,
      /tela a rascunho t1/,
      "a volta traz o estado guardado E as props de agora",
    );
    assert.equal(view.element.querySelector('[data-screen="a"]').style.display, "");
    assert.equal(frame("a").getAttribute("data-section-kept"), null);
    assert.equal(frame("b").getAttribute("data-section-kept"), "hidden");
    assert.equal(frame("a").hasAttribute("inert"), false, "revelar tira a guarda no mesmo commit");
    assert.equal(frame("a").getAttribute("aria-hidden"), null);
    assert.equal(frame("b").hasAttribute("inert"), true);
    assert.equal(frame("b").getAttribute("aria-hidden"), "true");
    assert.ok(log.includes("efeito a on"), "revelada, a tela remonta os efeitos");
    assert.ok(log.includes("efeito b off"), "e a que saiu desmonta os dela");
    // Mesma ordem no DOM de antes: voltar nao move a moldura.
    assert.deepEqual(
      [...view.element.querySelectorAll("[data-screen]")].map((node) => node.dataset.screen),
      ["a", "b"],
    );
  } finally {
    await view.unmount();
  }
});

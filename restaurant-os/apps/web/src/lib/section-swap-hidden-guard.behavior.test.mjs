import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  React,
  act,
  flush,
  loadComponent,
  mount,
} from "./test-support/component-harness.mjs";

/*
 * React + Activity reais, inclusive no caminho que retira o display:none
 * imposto pelo React. O suporte e capturado ao carregar o componente, como
 * no produto; restaurar CSS imediatamente evita contaminar outros fixtures.
 *
 * Este DOM verifica atributos, estado, efeitos e regras CSS. Nao implementa
 * inert nativo, Tab, arvore AX, layout ou pintura: essas provas continuam no
 * keptSectionsProbe do navegador, sem tratar focus()/click() do jsdom como
 * certificacao de inacessibilidade.
 */
function loadSectionSwap(supported = true) {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "CSS");
  Object.defineProperty(globalThis, "CSS", {
    configurable: true,
    value: {
      supports: (property, value) =>
        supported && property === "content-visibility" && value === "hidden",
    },
  });
  try {
    return loadComponent("components/layout/SectionSwap.tsx").SectionSwap;
  } finally {
    if (descriptor) Object.defineProperty(globalThis, "CSS", descriptor);
    else delete globalThis.CSS;
  }
}

const SectionSwap = loadSectionSwap();
const frameOf = (element) => element.closest(".app-section-swap");

function assertActive(frame) {
  assert.ok(frame);
  assert.equal(frame.getAttribute("data-section-kept"), null);
  assert.equal(frame.hasAttribute("inert"), false, "a ativa deixa de ser inert");
  assert.equal(frame.getAttribute("aria-hidden"), null, "a ativa remove a marca aria-hidden");
}

function assertHidden(frame) {
  assert.ok(frame);
  assert.equal(frame.getAttribute("data-section-kept"), "hidden");
  assert.equal(frame.hasAttribute("inert"), true, "a moldura oculta recebe inert booleano");
  assert.equal(frame.getAttribute("aria-hidden"), "true");
  assert.equal(frame.classList.contains("is-pending"), false,
    "a moldura oculta nao recebe o pseudo de progresso");
}

test("a guarda acompanha A/B/A sem perder estado, congelamento, efeitos ou ordem dos nos", async () => {
  const renders = { a: 0, b: 0 };
  const lifecycle = [];
  const pulses = [];
  const edit = new Map();
  const handle = { current: null };
  const pulseName = "section-swap-hidden-guard-pulse";
  let goTo;
  let setTick;

  function Screen({ id, tick }) {
    renders[id] += 1;
    const [draft, setDraft] = React.useState("");
    edit.set(id, setDraft);
    React.useEffect(() => {
      lifecycle.push(`on:${id}`);
      const pulse = () => pulses.push(id);
      document.addEventListener(pulseName, pulse);
      return () => {
        document.removeEventListener(pulseName, pulse);
        lifecycle.push(`off:${id}`);
      };
    }, [id]);
    return React.createElement(
      "section",
      { "data-guard-screen": id, style: { display: "grid" } },
      React.createElement("output", null, `${draft}:tick${tick}`),
      React.createElement("button", { type: "button" }, `acao ${id}`),
    );
  }

  function Host() {
    const [active, setActive] = React.useState("a");
    const [kept, setKept] = React.useState(["a"]);
    const [tick, updateTick] = React.useState(0);
    setTick = updateTick;
    goTo = (next) => {
      setActive(next);
      setKept((current) => current.includes(next) ? current : [...current, next]);
    };
    return React.createElement("main", { className: "ros-operations-shell" },
      React.createElement(SectionSwap, {
        handleRef: handle,
        activeKey: active,
        sections: kept.map((key) => ({
          key,
          node: key === active ? React.createElement(Screen, { id: key, tick }) : null,
        })),
      }));
  }

  const view = await mount(Host);
  try {
    const screen = (id) => view.element.querySelector(`[data-guard-screen="${id}"]`);
    await act(async () => edit.get("a")("rascunho"));
    const a = screen("a");
    const aFrame = frameOf(a);
    assertActive(aFrame);
    assert.equal(a.style.display, "grid");

    await act(async () => handle.current(() => goTo("b")));
    await flush();
    const b = screen("b");
    const bFrame = frameOf(b);
    assert.equal(screen("a"), a, "Activity guarda o proprio no A");
    assert.equal(frameOf(a), aFrame, "a moldura tambem conserva identidade");
    assertHidden(aFrame);
    assertActive(bFrame);
    assert.equal(a.style.getPropertyPriority("display"), "",
      "o caminho com content-visibility retira o none!important do React");
    assert.notEqual(a.style.display, "none");
    assert.ok(lifecycle.includes("off:a"), "esconder desmonta os efeitos de A");

    const aRenders = renders.a;
    document.dispatchEvent(new Event(pulseName));
    assert.deepEqual(pulses, ["b"], "somente a tela visivel conserva o listener");
    await act(async () => setTick(1));
    await flush();
    assert.equal(renders.a, aRenders, "props novas do painel nao renderizam A oculta");
    assert.equal(a.querySelector("output").textContent, "rascunho:tick0");

    // Um estilo proprio sem important nao e a marca de ocultacao do React.
    // Mesmo com um novo commit da moldura, essa declaracao deve permanecer.
    a.style.setProperty("display", "none");
    await act(async () => setTick(2));
    await flush();
    assert.equal(a.style.display, "none");
    assert.equal(a.style.getPropertyPriority("display"), "");
    assertHidden(aFrame);
    assert.equal(renders.a, aRenders);

    await act(async () => handle.current(() => goTo("a")));
    await flush();
    assert.equal(screen("a"), a);
    assert.equal(screen("b"), b);
    assert.equal(frameOf(a), aFrame);
    assert.equal(frameOf(b), bFrame);
    assertActive(aFrame);
    assertHidden(bFrame);
    assert.equal(a.style.display, "grid", "React devolve o display da prop na revelacao");
    assert.equal(a.querySelector("output").textContent, "rascunho:tick2",
      "a volta conserva estado e aplica as props atuais");
    assert.equal(lifecycle.filter((event) => event === "on:a").length, 2);
    assert.ok(lifecycle.includes("off:b"));
    document.dispatchEvent(new Event(pulseName));
    assert.deepEqual(pulses, ["b", "a"]);
    assert.deepEqual([...view.element.querySelectorAll("[data-guard-screen]")]
      .map((node) => node.dataset.guardScreen), ["a", "b"]);
  } finally {
    await view.unmount();
  }
  const deliveredBeforeUnmount = pulses.length;
  document.dispatchEvent(new Event(pulseName));
  assert.equal(pulses.length, deliveredBeforeUnmount, "desmontar libera tambem o ultimo listener");
});

test("Activity com canvas na raiz guarda o no e o estado e atualiza a geometria so na volta", async () => {
  const handle = { current: null };
  let editCanvas;
  let switchTo;
  let resize;

  function CanvasScreen({ width, height }) {
    const [draft, setDraft] = React.useState("original");
    editCanvas = setDraft;
    // Folha DOM, sem mock de Activity e sem simular WebGL, desenho ou layout.
    return React.createElement("canvas", {
      "data-guard-canvas": true,
      "data-draft": draft,
      width,
      height,
      style: { display: "block", width: `${width}px`, height: `${height}px` },
      tabIndex: 0,
    });
  }

  function Host() {
    const [active, setActive] = React.useState("canvas");
    const [size, setSize] = React.useState({ width: 320, height: 180 });
    switchTo = setActive;
    resize = setSize;
    return React.createElement(SectionSwap, {
      handleRef: handle,
      activeKey: active,
      sections: [
        { key: "canvas", node: active === "canvas" ? React.createElement(CanvasScreen, size) : null },
        { key: "other", node: active === "other" ? React.createElement("p", null, "outra tela") : null },
      ],
    });
  }

  const view = await mount(Host);
  try {
    await act(async () => editCanvas("rascunho canvas"));
    const canvas = view.element.querySelector("[data-guard-canvas]");
    const frame = frameOf(canvas);
    await act(async () => handle.current(() => switchTo("other")));
    await flush();
    assertHidden(frame);
    assert.equal(canvas.style.getPropertyPriority("display"), "");
    assert.notEqual(canvas.style.display, "none");
    await act(async () => resize({ width: 640, height: 360 }));
    await flush();
    assert.equal(view.element.querySelector("[data-guard-canvas]"), canvas);
    assert.equal(canvas.width, 320);
    assert.equal(canvas.height, 180);
    assert.equal(canvas.style.width, "320px");
    assert.equal(canvas.style.height, "180px");
    assert.equal(canvas.dataset.draft, "rascunho canvas");

    await act(async () => handle.current(() => switchTo("canvas")));
    await flush();
    assert.equal(view.element.querySelector("[data-guard-canvas]"), canvas);
    assert.equal(frameOf(canvas), frame);
    assertActive(frame);
    assert.equal(canvas.width, 640);
    assert.equal(canvas.height, 360);
    assert.equal(canvas.style.width, "640px");
    assert.equal(canvas.style.height, "360px");
    assert.equal(canvas.style.display, "block");
    assert.equal(canvas.dataset.draft, "rascunho canvas");
  } finally {
    await view.unmount();
  }
});

test("a folha real declara content-visibility na moldura inteira sem herdar visibility para a raiz", async () => {
  const style = document.createElement("style");
  style.textContent = readFileSync(
    new URL("../features/shell/operations-shell-v2.css", import.meta.url), "utf8",
  );
  document.head.append(style);
  let view;
  try {
    const selector = '.ros-operations-shell .app-section-swap[data-section-kept="hidden"]';
    const frameRule = [...style.sheet.cssRules].find((rule) => rule.selectorText === selector);
    const rootRule = [...style.sheet.cssRules].find((rule) => rule.selectorText === `${selector} > *`);
    assert.ok(frameRule, "a guarda precisa estar na moldura real do shell");
    assert.equal(rootRule, undefined, "nao resta uma segunda tranca aplicada ao filho");
    assert.equal(frameRule.style.getPropertyValue("content-visibility"), "hidden");
    assert.equal(frameRule.style.getPropertyValue("visibility"), "",
      "a guarda nao invalida visibility herdada dos descendentes");
    assert.equal(frameRule.style.getPropertyValue("block-size"), "0");
    assert.equal(frameRule.style.getPropertyValue("background"), "none");
    assert.equal(frameRule.style.getPropertyValue("animation"), "none");
    assert.equal(frameRule.style.getPropertyValue("position"), "absolute");
    // CV nao basta como prova de exclusao de pseudos: o ensaio nativo V7/V8
    // conservou progresso apos o ciclo do cache. A folha precisa remover a
    // geracao do conteudo E a animacao antes/depois na propria moldura.
    for (const pseudo of ["::before", "::after"]) {
      const pseudoRule = [...style.sheet.cssRules].find((rule) =>
        rule.selectorText?.split(",").map((entry) => entry.trim()).includes(`${selector}${pseudo}`));
      assert.ok(pseudoRule, `guarda explicita de ${pseudo}`);
      assert.equal(pseudoRule.style.getPropertyValue("content"), "none");
      assert.equal(pseudoRule.style.getPropertyValue("animation"), "none");
    }

    const handle = { current: null };
    let activate;
    function Host() {
      const [active, setActive] = React.useState("a");
      activate = setActive;
      return React.createElement("main", { className: "ros-operations-shell" },
        React.createElement(SectionSwap, {
          handleRef: handle,
          activeKey: active,
          sections: [
            { key: "a", node: React.createElement("section", { "data-css-guard": "plain" }, "A") },
            { key: "b", node: React.createElement("section", {
              "data-css-guard": "inline", style: { visibility: "visible" },
            }, "B") },
          ],
        }));
    }
    view = await mount(Host);
    const plain = view.element.querySelector('[data-css-guard="plain"]');
    const inline = view.element.querySelector('[data-css-guard="inline"]');
    assertActive(frameOf(plain));
    assertHidden(frameOf(inline));
    await act(async () => handle.current(() => activate("b")));
    await flush();
    assertHidden(frameOf(plain));
    assertActive(frameOf(inline));
    assert.notEqual(window.getComputedStyle(frameOf(plain)).visibility, "hidden");
    assert.notEqual(window.getComputedStyle(plain).visibility, "hidden",
      "o experimento nao usa visibility herdada para esconder a raiz");
    assert.equal(inline.style.visibility, "visible", "a guarda nao reescreve o estilo proprio");
    assert.equal(window.getComputedStyle(inline).visibility, "visible");

    await act(async () => handle.current(() => activate("a")));
    await flush();
    assertActive(frameOf(plain));
    assertHidden(frameOf(inline));
    assert.notEqual(window.getComputedStyle(plain).visibility, "hidden");
    assert.equal(inline.style.visibility, "visible");
    // O jsdom nao pinta content-visibility e nao certifica foco/Tab/AX.
    // visibility:visible da raiz nao prova exposicao nem exclusao visual;
    // essa prova pertence ao gate do navegador com inert e CV ativos.
  } finally {
    if (view) await view.unmount();
    style.remove();
  }
});

test("sem suporte a content-visibility a Activity conserva display:none e as mesmas guardas DOM", async () => {
  const FallbackSectionSwap = loadSectionSwap(false);
  const handle = { current: null };
  function Host({ active }) {
    return React.createElement(FallbackSectionSwap, {
      handleRef: handle,
      activeKey: active,
      sections: [
        { key: "a", node: active === "a" ? React.createElement("section", { "data-fallback-screen": "a", style: { display: "grid" } }, "A") : null },
        { key: "b", node: active === "b" ? React.createElement("section", { "data-fallback-screen": "b" }, "B") : null },
      ],
    });
  }
  const view = await mount(Host, { active: "a" });
  try {
    const a = view.element.querySelector('[data-fallback-screen="a"]');
    const frame = frameOf(a);
    await view.render({ active: "b" });
    assert.equal(view.element.querySelector('[data-fallback-screen="a"]'), a);
    assert.equal(frameOf(a), frame);
    assertHidden(frame);
    assert.equal(a.style.display, "none");
    assert.equal(a.style.getPropertyPriority("display"), "important",
      "sem CV o componente nao remove a ocultacao nativa do React");
    await view.render({ active: "a" });
    assert.equal(view.element.querySelector('[data-fallback-screen="a"]'), a);
    assertActive(frame);
    assert.equal(a.style.display, "grid");
    assert.equal(a.style.getPropertyPriority("display"), "");
  } finally {
    await view.unmount();
  }
});

for (const supported of [true, false]) {
  test(`a raiz que sai ${supported ? "ja perdeu" : "conserva"} o none!important quando o layout descendente mede o destino`, async () => {
    const Swap = loadSectionSwap(supported);
    const handle = { current: null };
    const measured = [];
    let outgoing;
    function Screen({ id }) {
      const root = React.useRef(null);
      React.useLayoutEffect(() => {
        if (id !== "b") return;
        const frame = frameOf(outgoing);
        measured.push({
          node: outgoing,
          display: outgoing.style.display,
          priority: outgoing.style.getPropertyPriority("display"),
          hidden: frame.dataset.sectionKept,
          inert: frame.hasAttribute("inert"),
          ariaHidden: frame.getAttribute("aria-hidden"),
        });
        // A chamada acontece no layout consumidor real. jsdom nao prova
        // custo nem layout nativo; verifica a ordem do estilo antes da leitura.
        root.current.getBoundingClientRect();
      }, [id]);
      return React.createElement("section", {
        ref: root, "data-layout-screen": id, style: { display: "grid" },
      }, React.createElement("input", { defaultValue: `draft ${id}` }));
    }
    function Host({ active }) {
      return React.createElement(Swap, {
        handleRef: handle, activeKey: active,
        sections: ["a", "b"].map(key => ({
          key, node: key === active ? React.createElement(Screen, { id: key }) : null,
        })),
      });
    }
    const view = await mount(Host, { active: "a" });
    try {
      outgoing = view.element.querySelector('[data-layout-screen="a"]');
      outgoing.querySelector("input").value = "draft retained through layout";
      await view.render({ active: "b" });
      assert.equal(measured.length, 1);
      assert.equal(measured[0].node, outgoing);
      assert.equal(measured[0].hidden, "hidden");
      assert.equal(measured[0].inert, true);
      assert.equal(measured[0].ariaHidden, "true");
      assert.equal(measured[0].display, supported ? "" : "none");
      assert.equal(measured[0].priority, supported ? "" : "important");
      assert.equal(outgoing.querySelector("input").value, "draft retained through layout");
      assert.equal(view.element.querySelector('[data-layout-screen="b"]').style.display, "grid");
      if (supported) {
        outgoing.style.setProperty("display", "flex", "important");
        await view.render({ active: "b" });
        assert.equal(outgoing.style.display, "flex", "a limpeza nao remove outra declaracao important");
        assert.equal(outgoing.style.getPropertyPriority("display"), "important");
      }
      await view.render({ active: "a" });
      assert.equal(view.element.querySelector('[data-layout-screen="a"]'), outgoing);
      assert.equal(outgoing.style.display, "grid", "React restaura o display da prop ao revelar");
      assertActive(frameOf(outgoing));
    } finally {
      await view.unmount();
    }
  });
}

test("a limpeza de layout continua cobrindo refs reanexados depois de Activity externa", async () => {
  const handle = { current: null };
  const lifecycle = [];
  function Screen({ id }) {
    const [draft] = React.useState(`draft ${id}`);
    React.useEffect(() => {
      lifecycle.push(`on:${id}`);
      return () => lifecycle.push(`off:${id}`);
    }, [id]);
    return React.createElement("section", {
      "data-reattach-screen": id, style: { display: "grid" },
    }, React.createElement("input", { defaultValue: draft }));
  }
  function Host({ active, surface }) {
    return React.createElement(React.Activity, { mode: surface },
      React.createElement(SectionSwap, {
        handleRef: handle, activeKey: active,
        sections: ["a", "b"].map(key => ({
          key, node: key === active ? React.createElement(Screen, { id: key }) : null,
        })),
      }));
  }
  const view = await mount(Host, { active: "a", surface: "visible" });
  try {
    const a = view.element.querySelector('[data-reattach-screen="a"]');
    a.querySelector("input").value = "draft through outer hide";
    await view.render({ active: "b", surface: "visible" });
    const b = view.element.querySelector('[data-reattach-screen="b"]');
    const frames = [frameOf(a), frameOf(b)];
    await view.render({ active: "b", surface: "hidden" });
    assert.equal(handle.current, null, "Activity externa desmonta tambem o imperative handle de layout");
    await view.render({ active: "a", surface: "hidden" });
    await view.render({ active: "a", surface: "visible" });
    assert.equal(view.element.querySelector('[data-reattach-screen="a"]'), a);
    assert.equal(view.element.querySelector('[data-reattach-screen="b"]'), b);
    assert.equal(frameOf(a), frames[0]);
    assert.equal(frameOf(b), frames[1]);
    assert.equal(a.querySelector("input").value, "draft through outer hide");
    assertActive(frames[0]);
    assertHidden(frames[1]);
    assert.equal(a.style.display, "grid");
    assert.notEqual(b.style.display, "none", "refs reanexados continuam recebendo a limpeza de layout");
    assert.equal(b.style.getPropertyPriority("display"), "");
    assert.equal(typeof handle.current, "function");
    assert.equal(lifecycle.filter(entry => entry === "on:a").length, 2);
    assert.equal(lifecycle.filter(entry => entry === "on:b").length, 1);
    assert.equal(lifecycle.filter(entry => entry === "off:b").length, 1);
  } finally {
    await view.unmount();
  }
});

test("uma identidade nova descarta nos e refs antigos antes da limpeza das novas molduras", async () => {
  const handle = { current: null };
  const cleanup = [];
  function Screen({ id, identity }) {
    const [draft] = React.useState(`${identity}:${id}`);
    React.useEffect(() => () => cleanup.push(`${identity}:${id}`), [identity, id]);
    return React.createElement("section", { "data-identity-screen": id },
      React.createElement("input", { defaultValue: draft }));
  }
  function Host({ active, identity }) {
    return React.createElement(SectionSwap, {
      key: identity, handleRef: handle, activeKey: active,
      sections: ["a", "b"].map(key => ({
        key, node: key === active ? React.createElement(Screen, { id: key, identity }) : null,
      })),
    });
  }
  const view = await mount(Host, { active: "a", identity: "session-one" });
  try {
    const old = view.element.querySelector('[data-identity-screen="a"]');
    old.querySelector("input").value = "private draft from old session";
    await view.render({ active: "b", identity: "session-one" });
    old.style.setProperty("display", "flex", "important");
    await view.render({ active: "a", identity: "session-two" });
    const current = view.element.querySelector('[data-identity-screen="a"]');
    assert.notEqual(current, old);
    assert.equal(old.isConnected, false);
    assert.equal(old.style.display, "flex", "a nova moldura nao toca a ref descartada");
    assert.equal(old.style.getPropertyPriority("display"), "important");
    assert.equal(current.querySelector("input").value, "session-two:a");
    assertActive(frameOf(current));
    assertHidden(view.element.querySelector('[data-section-kept="hidden"]'));
    assert.ok(cleanup.includes("session-one:a"));
    assert.ok(cleanup.includes("session-one:b"));
  } finally {
    await view.unmount();
  }
});

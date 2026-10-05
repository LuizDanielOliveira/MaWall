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

const ATTRIBUTE = "data-ros-kept-visibility-experiment";
const MODES = [null, "geometry-control", "opacity", "opacity-pointer"];
const css = readFileSync(
  new URL("../features/shell/operations-shell-v2.css", import.meta.url), "utf8",
);
const frameOf = (element) => element.closest(".app-section-swap");

function loadSectionSwap(supported) {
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

/*
 * JSDOM nao avalia @supports nem layout, inert nativo, pixels, AX ou GPU.
 * A folha real fica instalada; SOMENTE o bloco condicional do experimento
 * e projetado como regras normais quando o fixture declara suporte. O CSS
 * original dos seletores/declaracoes nao e reescrito. Isso verifica sua
 * aplicacao ao DOM/Activity reais, nunca promete geometria ou desempenho.
 */
function installFixture(mode, supported) {
  const before = document.documentElement.getAttribute(ATTRIBUTE);
  if (mode === null) document.documentElement.removeAttribute(ATTRIBUTE);
  else document.documentElement.setAttribute(ATTRIBUTE, mode);
  const style = document.createElement("style");
  style.textContent = css;
  document.head.append(style);
  const group = [...style.sheet.cssRules].find((rule) =>
    rule.conditionText === "(content-visibility: hidden)");
  assert.ok(group, "o experimento precisa da guarda de suporte na folha real");
  const projection = document.createElement("style");
  projection.textContent = supported
    ? [...group.cssRules].map((rule) => rule.cssText).join("\n")
    : "";
  document.head.append(projection);
  return {
    group,
    cleanup() {
      projection.remove();
      style.remove();
      if (before === null) document.documentElement.removeAttribute(ATTRIBUTE);
      else document.documentElement.setAttribute(ATTRIBUTE, before);
    },
  };
}

function assertGuard(frame, hidden) {
  assert.ok(frame);
  assert.equal(frame.getAttribute("data-section-kept"), hidden ? "hidden" : null);
  assert.equal(frame.hasAttribute("inert"), hidden);
  assert.equal(frame.getAttribute("aria-hidden"), hidden ? "true" : null);
  if (hidden) {
    assert.equal(frame.classList.contains("is-pending"), false);
    assert.equal(frame.getAttribute("aria-busy"), null);
  }
}

for (const mode of MODES) {
  test(`V10 ${mode ?? "baseline"}: guarda visual, estado, props e efeitos acompanham A/B/A`, async () => {
    const fixture = installFixture(mode, true);
    const SectionSwap = loadSectionSwap(true);
    const handle = { current: null };
    const edits = new Map();
    const renders = { a: 0, b: 0 };
    const lifecycle = [];
    const pulses = [];
    const pulseName = `v10-${mode ?? "baseline"}-pulse`;
    let activate;
    let advance;

    function Screen({ id, tick }) {
      renders[id] += 1;
      const [draft, setDraft] = React.useState("");
      edits.set(id, setDraft);
      React.useEffect(() => {
        lifecycle.push(`on:${id}`);
        const pulse = () => pulses.push(id);
        document.addEventListener(pulseName, pulse);
        return () => {
          document.removeEventListener(pulseName, pulse);
          lifecycle.push(`off:${id}`);
        };
      }, [id]);
      return React.createElement("section", {
        "data-v10-screen": id,
        // A guarda da moldura nao deve sobrescrever esses estilos proprios.
        style: { display: "grid", opacity: 1, pointerEvents: "none" },
      }, React.createElement("output", null, `${draft}:tick${tick}`),
      React.createElement("button", { type: "button" }, `acao ${id}`));
    }

    function Host() {
      const [active, setActive] = React.useState("a");
      const [tick, setTick] = React.useState(0);
      activate = setActive;
      advance = setTick;
      return React.createElement("main", { className: "ros-operations-shell" },
        React.createElement("div", { className: "app-content", style: { padding: "17px" } },
          React.createElement(SectionSwap, {
            handleRef: handle,
            activeKey: active,
            sections: ["a", "b"].map((key) => ({
              key,
              node: key === active ? React.createElement(Screen, { id: key, tick }) : null,
            })),
          })));
    }

    let view;
    try {
      view = await mount(Host);
      await act(async () => edits.get("a")("rascunho"));
      const a = view.element.querySelector('[data-v10-screen="a"]');
      const aFrame = frameOf(a);
      await act(async () => handle.current(() => activate("b")));
      await flush();
      const b = view.element.querySelector('[data-v10-screen="b"]');
      const bFrame = frameOf(b);
      assertGuard(aFrame, true);
      assertGuard(bFrame, false);
      assert.equal(a.style.getPropertyPriority("display"), "");
      assert.notEqual(a.style.display, "none", "suporte conserva a raiz renderizavel");
      assert.equal(a.style.opacity, "1", "nao existe override aplicado aos filhos");
      assert.equal(a.style.pointerEvents, "none", "o bloqueio proprio nunca e liberado");

      const computed = window.getComputedStyle(aFrame);
      assert.equal(computed.getPropertyValue("content-visibility"),
        mode?.startsWith("opacity") ? "visible" : "hidden");
      assert.equal(computed.opacity || "1", mode?.startsWith("opacity") ? "0" : "1");
      if (mode === "opacity-pointer") assert.equal(computed.pointerEvents, "none");
      assert.equal(window.getComputedStyle(bFrame).opacity || "1", "1",
        "a regra experimental nunca torna a tela ativa transparente");
      assert.equal(window.getComputedStyle(view.element.querySelector(".app-content")).position || "static",
        mode === null ? "static" : "relative");
      assert.ok(lifecycle.includes("off:a"));
      document.dispatchEvent(new Event(pulseName));
      assert.deepEqual(pulses, ["b"], "Activity pausa o listener da tela oculta");

      const hiddenRenders = renders.a;
      await act(async () => advance(1));
      await flush();
      assert.equal(renders.a, hiddenRenders, "a folha nao contorna o congelamento React");
      assert.equal(a.querySelector("output").textContent, "rascunho:tick0");

      await act(async () => handle.current(() => activate("a")));
      await flush();
      assert.equal(view.element.querySelector('[data-v10-screen="a"]'), a);
      assert.equal(frameOf(a), aFrame);
      assert.equal(view.element.querySelector('[data-v10-screen="b"]'), b);
      assertGuard(aFrame, false);
      assertGuard(bFrame, true);
      assert.equal(a.style.display, "grid");
      assert.equal(a.querySelector("output").textContent, "rascunho:tick1");
      assert.equal(window.getComputedStyle(aFrame).opacity || "1", "1");
      assert.equal(lifecycle.filter((entry) => entry === "on:a").length, 2);
      document.dispatchEvent(new Event(pulseName));
      assert.deepEqual(pulses, ["b", "a"]);
    } finally {
      if (view) await view.unmount();
      fixture.cleanup();
    }
    const beforeUnmountPulse = pulses.length;
    document.dispatchEvent(new Event(pulseName));
    assert.equal(pulses.length, beforeUnmountPulse, "desmontar libera o ultimo listener");
  });
}

for (const mode of MODES.filter(Boolean)) {
  test(`V10 ${mode}: sem suporte conserva display!important e guardas do React`, async () => {
    const fixture = installFixture(mode, false);
    const SectionSwap = loadSectionSwap(false);
    const handle = { current: null };
    function Host({ active }) {
      return React.createElement("main", { className: "ros-operations-shell" },
        React.createElement("div", { className: "app-content" },
          React.createElement(SectionSwap, {
            handleRef: handle,
            activeKey: active,
            sections: ["a", "b"].map((key) => ({
              key,
              node: key === active ? React.createElement("section", {
                "data-v10-fallback": key, style: { display: "grid" },
              }, key) : null,
            })),
          })));
    }
    let view;
    try {
      view = await mount(Host, { active: "a" });
      const a = view.element.querySelector('[data-v10-fallback="a"]');
      const frame = frameOf(a);
      await view.render({ active: "b" });
      assertGuard(frame, true);
      assert.equal(a.style.display, "none");
      assert.equal(a.style.getPropertyPriority("display"), "important");
      assert.equal(window.getComputedStyle(frame).opacity || "1", "1",
        "sem suporte nenhuma regra opacity e ativada pelo fixture");
      await view.render({ active: "a" });
      assert.equal(view.element.querySelector('[data-v10-fallback="a"]'), a);
      assertGuard(frame, false);
      assert.equal(a.style.display, "grid");
      assert.equal(a.style.getPropertyPriority("display"), "");
    } finally {
      if (view) await view.unmount();
      fixture.cleanup();
    }
  });
}

test("V10 nao conhece valores arbitrarios nem libera identidade antiga", async () => {
  const fixture = installFixture("opacity-unknown", true);
  const SectionSwap = loadSectionSwap(true);
  const handle = { current: null };
  const edits = new Map();
  const lifecycle = [];
  function Screen({ id }) {
    const [draft, setDraft] = React.useState("limpo");
    edits.set(id, setDraft);
    React.useEffect(() => {
      lifecycle.push(`on:${id}`);
      return () => lifecycle.push(`off:${id}`);
    }, [id]);
    return React.createElement("section", { "data-v10-identity": id }, draft);
  }
  function Host({ identity, active }) {
    return React.createElement("main", { className: "ros-operations-shell" },
      React.createElement("div", { className: "app-content" },
        React.createElement(SectionSwap, {
          key: identity, handleRef: handle, activeKey: active,
          sections: ["a", "b"].map((key) => ({
            key,
            node: key === active ? React.createElement(Screen, { id: identity + key }) : null,
          })),
        })));
  }
  let view;
  try {
    view = await mount(Host, { identity: "old", active: "a" });
    await act(async () => edits.get("olda")("dado antigo"));
    const old = view.element.querySelector('[data-v10-identity="olda"]');
    await view.render({ identity: "old", active: "b" });
    const hidden = frameOf(old);
    assertGuard(hidden, true);
    assert.equal(window.getComputedStyle(hidden).getPropertyValue("content-visibility"), "hidden");
    assert.equal(window.getComputedStyle(hidden).opacity || "1", "1",
      "um valor nao reconhecido conserva o baseline");
    document.documentElement.setAttribute(ATTRIBUTE, "opacity");
    await view.render({ identity: "new", active: "a" });
    assert.equal(old.isConnected, false, "trocar a key elimina o DOM da identidade anterior");
    assert.equal(view.element.querySelector('[data-v10-identity="oldb"]'), null);
    const fresh = view.element.querySelector('[data-v10-identity="newa"]');
    assert.equal(fresh.textContent, "limpo");
    assertGuard(frameOf(fresh), false);
    assert.ok(lifecycle.includes("off:oldb"), "a nova identidade desmonta a ativa anterior");
  } finally {
    if (view) await view.unmount();
    fixture.cleanup();
  }
});

test("V10 preserva clipping, altura limitada, pseudos ocultos e ausencia de camada forcada", () => {
  const fixture = installFixture(null, true);
  try {
    const rules = [...fixture.group.cssRules];
    const hiddenRules = rules.filter((rule) => rule.selectorText.includes('[data-section-kept="hidden"]'));
    assert.equal(hiddenRules.length, 3);
    const geometry = hiddenRules.find((rule) => rule.style.getPropertyValue("padding"));
    assert.equal(geometry.style.getPropertyValue("padding"), "inherit");
    assert.equal(geometry.style.getPropertyValue("box-sizing"), "border-box");
    assert.equal(geometry.style.getPropertyValue("overflow"), "clip");
    for (const rule of hiddenRules) {
      for (const property of ["block-size", "height", "visibility", "transform", "will-change", "animation"]) {
        assert.equal(rule.style.getPropertyValue(property), "",
          `o experimento nao altera ${property} nem desliga animacoes descendentes`);
      }
    }
    const selector = '.ros-operations-shell .app-section-swap[data-section-kept="hidden"]';
    const baseline = [...document.styleSheets].flatMap((sheet) => [...sheet.cssRules])
      .find((rule) => rule.selectorText === selector);
    assert.equal(baseline.style.getPropertyValue("block-size"), "0");
    for (const pseudo of ["::before", "::after"]) {
      const guard = [...document.styleSheets].flatMap((sheet) => [...sheet.cssRules])
        .find((rule) => rule.selectorText?.split(",").map((value) => value.trim())
          .includes(selector + pseudo));
      assert.equal(guard.style.getPropertyValue("content"), "none");
      assert.equal(guard.style.getPropertyValue("animation"), "none");
    }
  } finally {
    fixture.cleanup();
  }
});

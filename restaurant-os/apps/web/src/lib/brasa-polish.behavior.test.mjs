import assert from "node:assert/strict";
import test from "node:test";
import { loadComponent, mount, click } from "./test-support/component-harness.mjs";

test("rolling numbers keep the units column and expose the latest full amount", async () => {
  const { RollingNumber } = loadComponent("ui/components/RollingNumber.tsx");
  const screen = await mount(RollingNumber, { value: "R$ 999,99" });
  const last = () => [...screen.element.querySelectorAll(".ros-roll-stack")].at(-1);
  try {
    const units = last();
    for (const value of ["R$ 1.000,00", "R$ 2,42", "R$ 2,42"]) {
      await screen.render({ value });
      assert.equal(last(), units);
      assert.equal(last().style.transform, "translateY(-" + value.at(-1) + "em)");
      assert.equal(screen.element.querySelector(".ros-roll-sr").textContent, value);
      assert.ok(units.closest('[aria-hidden="true"]'));
    }
  } finally {
    await screen.unmount();
  }
});

test("the action keeps its button and label across phases and rejects duplicate clicks", async () => {
  const { Button } = loadComponent("ui/components/Button.tsx");
  let calls = 0;
  const props = { children: "Salvar", onClick: () => calls++ };
  const screen = await mount(Button, props);
  const button = screen.element.querySelector("button");
  const label = button.querySelector(".ds-btn-content");
  try {
    button.focus();
    for (const state of ["loading", "success", "idle"]) {
      await screen.render({ ...props, state });
      assert.equal(document.activeElement, button);
      assert.equal(button.querySelector(".ds-btn-content"), label);
      assert.equal(button.hasAttribute("aria-busy"), state !== "idle");
      await click(button);
      assert.equal(calls, state === "idle" ? 1 : 0);
    }
  } finally {
    await screen.unmount();
  }
});

test("only the underline travels, and a rapid change cancels the previous slide", async (t) => {
  const { KitTabs } = loadComponent("components/settings/kit/KitTabs.tsx");
  const tabs = ["a", "b", "c"].map(id => ({ id, tabId: id, controls: "p-" + id, label: id }));
  const props = { tabs, label: "Partes", onChange() {} };
  const screen = await mount(KitTabs, { ...props, active: "a" });
  const slides = [];
  let cancelled = 0;
  let reduce = false;
  const saved = Object.getOwnPropertyDescriptor(globalThis, "KeyframeEffect");
  const media = window.matchMedia;
  try {
    globalThis.KeyframeEffect = class { get pseudoElement() { return null; } };
    window.matchMedia = () => ({ matches: !reduce });
    t.mock.method(globalThis, "getComputedStyle", () => ({ left: "10px", right: "10px" }));
    [...screen.element.querySelectorAll("button")].forEach((tab, index) => {
      tab.getBoundingClientRect = () => ({ left: 100 * index, width: 80 + index * 10, top: 0 });
      tab.animate = (frames, options) => {
        slides.push({ frames, options });
        return { cancel: () => cancelled++ };
      };
    });
    await screen.render({ ...props, active: "b" });
    await screen.render({ ...props, active: "c" });
    assert.equal(cancelled, 1);
    assert.equal(slides.length, 2);
    assert.equal(slides[0].options.pseudoElement, "::after");
    assert.match(slides[0].frames[0].transform, /translateX\(-105px\)/);
    reduce = true;
    await screen.render({ ...props, active: "a" });
    assert.equal(cancelled, 2);
    assert.equal(slides.length, 2);
  } finally {
    if (saved) Object.defineProperty(globalThis, "KeyframeEffect", saved);
    else delete globalThis.KeyframeEffect;
    if (media) window.matchMedia = media;
    else delete window.matchMedia;
    await screen.unmount();
  }
});

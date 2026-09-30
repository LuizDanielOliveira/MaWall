import assert from "node:assert/strict";
import test from "node:test";
import { React, act, click, loadComponent, mount } from "./test-support/component-harness.mjs";

const { SettingsSectionNavigation } = loadComponent("components/settings/SettingsSectionNavigation.tsx");
const props = { title: "Configurações", sectionLabel: "Loja online", changeLabel: "Trocar seção" };

test("the compact directory opens, keeps destinations usable and returns focus after selection", async () => {
  let selected = null;
  const children = React.createElement("button", { onClick: () => { selected = "general"; } }, "Geral");
  const screen = await mount(SettingsSectionNavigation, { ...props, children });
  try {
    const toggle = screen.element.querySelector(".set-nav-switch");
    toggle.getClientRects = () => [{}];
    const list = document.getElementById(toggle.getAttribute("aria-controls"));
    assert.equal(toggle.getAttribute("aria-expanded"), "false");
    assert.match(toggle.textContent, /Loja online.*Trocar seção/);
    await click(toggle);
    assert.equal(toggle.getAttribute("aria-expanded"), "true");
    assert.ok(list.classList.contains("is-expanded"));
    await click(list.querySelector("button"));
    assert.equal(selected, "general");
    assert.equal(toggle.getAttribute("aria-expanded"), "false");
    assert.equal(document.activeElement, toggle);
  } finally { await screen.unmount(); }
});

test("Escape closes the directory without navigation and route changes update its label", async () => {
  let navigated = false;
  const children = React.createElement("button", { onClick: () => { navigated = true; } }, "Recebimento");
  const screen = await mount(SettingsSectionNavigation, { ...props, children });
  try {
    const toggle = screen.element.querySelector(".set-nav-switch");
    toggle.getClientRects = () => [{}];
    await click(toggle);
    await act(async () => screen.element.querySelector(".set-nav-items button").dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    assert.equal(navigated, false);
    assert.equal(toggle.getAttribute("aria-expanded"), "false");
    assert.equal(document.activeElement, toggle);
    await click(toggle);
    await screen.render({ ...props, sectionLabel: "Recebimento", children });
    assert.equal(toggle.getAttribute("aria-expanded"), "false");
    assert.match(toggle.textContent, /Recebimento/);
  } finally { await screen.unmount(); }
});

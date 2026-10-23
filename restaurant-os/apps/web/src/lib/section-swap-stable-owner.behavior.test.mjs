import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { React, loadComponent, mount } from "./test-support/component-harness.mjs";

// CSSOM/DOM exercitam os seletores reais e Activity real. Nao sao uma prova
// de layout, pintura, cache de estilo, foco nativo ou desempenho do Chromium.
const css = readFileSync(new URL("../features/operations/operations-v2.css", import.meta.url), "utf8");
const style = document.createElement("style");
style.textContent = css;
document.head.append(style);
function collect(rules, media = [], result = []) {
  for (const rule of rules) {
    if (rule.selectorText) {
      for (const selector of rule.selectorText.split(",")) {
        result.push({ selector: selector.trim().replace(/\s+/g, " "), media, style: rule.style });
      }
    } else if (rule.cssRules && rule.media) {
      collect(rule.cssRules, [...media, rule.media.mediaText], result);
    }
  }
  return result;
}
const rules = collect(style.sheet.cssRules);
style.remove();
const desktop = "(min-width: 900px)";
const tablet = "(min-width: 768px) and (max-width: 899px)";
const flex = { display: "flex", flex: "1", "flex-direction": "column", "min-block-size": "0" };
const declarations = declaration => Object.fromEntries(Array.from({ length: declaration.length }, (_, i) => {
  const property = declaration[i];
  return [property, declaration.getPropertyValue(property).trim()];
}));

// Keep the original operational screens and the three bounded workspaces
// explicit: every rule retains its owner, values and responsive breakpoint.
const groups = [
  { owners: ["kitchen", "bar", "floor", "tables", "delivery", "menu", "inventory", "alerts"], targets: ["app-section-swap"], media: [desktop], values: flex },
  { owners: ["menu", "inventory", "alerts"], targets: ["app-section-swap"], media: [tablet], values: flex },
  { owners: ["kitchen", "bar"], targets: ["kds-page-stack", "production-page-stack"], media: [desktop], values: flex },
  { owners: ["kitchen", "bar"], targets: ["kds-board", "production-board-kds"], media: [desktop], values: { flex: "1", "min-block-size": "0" } },
  { owners: ["kitchen", "bar"], targets: ["production-stage"], media: [desktop], values: { "min-block-size": "0" } },
  { owners: ["delivery"], targets: ["rd-page"], media: [desktop], values: { "block-size": "auto", flex: "1", "min-block-size": "0" } },
  { owners: ["floor", "tables"], targets: ["app-section-swap"], media: [], values: flex },
  { owners: ["tables"], targets: ["table-directory-page"], media: [], values: { flex: "1", "min-block-size": "0", "overflow-y": "auto", "overscroll-behavior": "contain" } },
];

function stableRule(owner, target, media) {
  const subject = target === "app-section-swap"
    ? `.app-main .app-section-swap[data-section-key="${owner}"]`
    : `:where(.app-main) .app-section-swap[data-section-key="${owner}"] .${target}`;
  const found = rules.filter(rule => rule.selector === subject && JSON.stringify(rule.media) === JSON.stringify(media));
  assert.equal(found.length, 1, `${subject} precisa de uma regra no contexto ${media}`);
  return found[0];
}

test("as alternativas internas preservam declaracoes, prioridade e breakpoints por dono", () => {
  const overlay = rules.filter(rule => rule.selector.includes('[data-section-key="menu"]:has('));
  assert.equal(overlay.length, 1, "only an open menu dialog raises its section");
  assert.equal(overlay[0].selector, '.app-main .app-section-swap[data-section-key="menu"]:has(.mw-workspace > [role="dialog"])');
  assert.deepEqual(declarations(overlay[0].style), { "z-index": "var(--ros-z-overlay, 80)" });
  assert.deepEqual(overlay[0].media, []);
  const migrated = rules.filter(rule => rule.selector.includes("[data-section-key=") && !overlay.includes(rule));
  assert.equal(migrated.length, groups.reduce((total, group) => total + group.owners.length * group.targets.length, 0));
  for (const group of groups) for (const owner of group.owners) for (const target of group.targets) {
    const rule = stableRule(owner, target, group.media);
    assert.deepEqual(declarations(rule.style), group.values, rule.selector);
    for (const property of Object.keys(group.values)) assert.equal(rule.style.getPropertyPriority(property), "");
    // :where contribui zero; as outras partes preservam os tres componentes
    // de classe/atributo dos seletores anteriores (sem ganhar especificidade).
    const specificityTerms = rule.selector.replace(/:where\([^)]*\)/g, "").match(/\.[\w-]+|\[[^\]]+\]/g);
    assert.equal(specificityTerms.length, 3, rule.selector);
  }
});

test("o seletor da tela ativa equivale ao anterior e a retida conserva o proprio dono", () => {
  const shell = document.createElement("div");
  shell.className = "ros-operations-shell";
  document.body.append(shell);
  try {
    for (const group of groups) for (const owner of group.owners) for (const target of group.targets) {
      const rule = stableRule(owner, target, group.media);
      // Test only: literal fixture markup; owner and target come from the lists declared above.
      // nosemgrep: mawall.web.no-untrusted-html-sinks
      shell.innerHTML = `<main class="app-main" data-active-section="${owner}"><div class="app-content"><div class="app-section-swap" data-section-key="${owner}"><section class="${target === "app-section-swap" ? "screen-root" : target}"></section></div><div class="app-section-swap" data-section-key="orders"><section class="${target}"></section></div></div></main>`;
      const main = shell.querySelector("main");
      const frame = main.querySelector(".app-section-swap");
      const element = target === "app-section-swap" ? frame : frame.firstElementChild;
      const old = `.app-main[data-active-section="${owner}"] .${target}`;
      assert.equal(element.matches(old), true, `origem ativa: ${old}`);
      assert.equal(element.matches(rule.selector), true, `destino ativo: ${rule.selector}`);
      for (const next of ["overview", "orders", "tables", "kitchen", "delivery"]) {
        main.dataset.activeSection = next;
        frame.dataset.sectionKept = "hidden";
        frame.setAttribute("inert", "");
        frame.setAttribute("aria-hidden", "true");
        assert.equal(element.matches(rule.selector), true, `${owner} nao depende de ${next}`);
      }
      const foreign = main.querySelector('[data-section-key="orders"]');
      assert.equal(foreign.matches(rule.selector), false);
      assert.equal(foreign.firstElementChild.matches(rule.selector), false, "a regra nao cruza para outro dono");
      const outside = document.createElement("section");
      outside.className = target;
      main.append(outside);
      assert.equal(outside.matches(rule.selector), false, "nao captura conteudo fora de SectionSwap");
      main.className = "another-surface";
      assert.equal(element.matches(rule.selector), false, "o escopo app-main permanece obrigatorio");
    }
  } finally { shell.remove(); }
});

test("main e app-content continuam respondendo a ativa sem regras mutaveis nas telas retidas", () => {
  const dynamic = rules.filter(rule => rule.selector.includes("[data-active-section="));
  const expected = [];
  for (const [owners, media] of [
    [["kitchen", "bar", "floor", "tables", "delivery", "menu", "inventory", "alerts"], [desktop]],
    [["menu", "inventory", "alerts"], [tablet]],
    [["floor", "tables"], []],
  ]) {
    for (const owner of owners) for (const child of ["", " .app-content"]) {
      const selector = `.ros-operations-shell .app-main[data-active-section="${owner}"]${child}`;
      expected.push({ selector, media });
      const found = dynamic.filter(rule => rule.selector === selector && JSON.stringify(rule.media) === JSON.stringify(media));
      assert.equal(found.length, 1, selector);
      assert.deepEqual(declarations(found[0].style), child
        ? { ...flex, overflow: "hidden" }
        : { display: "flex", "flex-direction": "column", "max-block-size": "100dvh", overflow: "hidden" });
    }
  }
  const identity = ({ selector, media }) => `${media.join("|")}::${selector}`;
  assert.deepEqual(dynamic.map(identity).sort(), expected.map(identity).sort());
  assert.equal(rules.some(rule => /data-section-key/.test(rule.selector) && /table-operation-v2-shell/.test(rule.selector)), false,
    "o diretorio continua rolando sem aplicar overflow de pagina a operacao de mesa");
});

function loadSwap(supported) {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "CSS");
  Object.defineProperty(globalThis, "CSS", { configurable: true, value: {
    supports: (property, value) => supported && property === "content-visibility" && value === "hidden",
  } });
  try { return loadComponent("components/layout/SectionSwap.tsx").SectionSwap; }
  finally {
    if (descriptor) Object.defineProperty(globalThis, "CSS", descriptor);
    else delete globalThis.CSS;
  }
}

for (const supported of [true, false]) test(`Activity conserva dono/estado/guardas em A/B/A com CV ${supported}`, async () => {
  const Swap = loadSwap(supported);
  const handle = { current: null };
  function Screen({ id }) {
    return React.createElement("section", { "data-screen": id, className: id === "tables" ? "table-directory-page" : "orders-center", style: { display: "grid" } },
      React.createElement("input", { defaultValue: `draft ${id}` }));
  }
  function Host({ active }) {
    return React.createElement("main", { className: "app-main", "data-active-section": active },
      React.createElement(Swap, { activeKey: active, handleRef: handle, sections: ["tables", "orders"].map(key => ({
        key, node: key === active ? React.createElement(Screen, { id: key }) : null,
      })) }));
  }
  const view = await mount(Host, { active: "tables" });
  try {
    const table = view.element.querySelector('[data-screen="tables"]');
    const frame = table.closest(".app-section-swap");
    table.querySelector("input").value = "retained local draft";
    assert.equal(frame.dataset.sectionKey, "tables");
    assert.equal(table.matches(stableRule("tables", "table-directory-page", []).selector), true);
    await view.render({ active: "orders" });
    assert.equal(frame.dataset.sectionKey, "tables");
    assert.equal(frame.dataset.sectionKept, "hidden");
    assert.equal(frame.hasAttribute("inert"), true);
    assert.equal(frame.getAttribute("aria-hidden"), "true");
    assert.equal(table.matches(stableRule("tables", "table-directory-page", []).selector), true);
    assert.equal(table.style.display, supported ? "" : "none");
    assert.equal(table.style.getPropertyPriority("display"), supported ? "" : "important");
    const orders = view.element.querySelector('[data-screen="orders"]');
    assert.equal(orders.closest(".app-section-swap").dataset.sectionKey, "orders");
    await view.render({ active: "tables" });
    assert.equal(view.element.querySelector('[data-screen="tables"]'), table);
    assert.equal(frame.dataset.sectionKey, "tables");
    assert.equal(frame.hasAttribute("inert"), false);
    assert.equal(frame.getAttribute("aria-hidden"), null);
    assert.equal(table.style.display, "grid");
    assert.equal(table.querySelector("input").value, "retained local draft");
  } finally { await view.unmount(); }
});

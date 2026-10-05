import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { JSDOM } from "jsdom";
import { specificity } from "./testing/css-cascade.mjs";

// CSSOM e matches reais do jsdom, sem substituir o seletor da implementação.
// Media/foco são um modelo explícito: estas provas não certificam layout,
// modalidade de teclado nem desempenho do Chromium/Brave físico.
const files = [
  "../features/operations/operations-v2.css",
  "../features/shell/operations-shell-v2.css",
  "../ui/operation-workspace.css",
];
const source = files.map(file => readFileSync(new URL(file, import.meta.url), "utf8"));
const controlBranches = ".table-directory-filters button, .table-visual-card > footer button, .production-status-filter button, .production-view-toggle button, .salon-modal-close";
const darkBranches = ".table-directory-overview span, .table-directory-overview small, .table-area-group > header > strong, .table-visual-card > header small, .table-visual-main span, .table-visual-card > footer > span, .table-directory-empty";
const groups = [
  { id: "controls", marker: ".table-directory-filters button", property: "min-block-size", value: "2.5rem", old: `[data-ui-version="2"] :is(${controlBranches})`, spec: [0, 2, 2], media: [], ids: ["filter", "card-button", "status", "view", "close", "close-anchor", "close-custom"] },
  { id: "coarse", marker: ".table-directory-filters button", property: "min-block-size", value: "2.75rem", old: `[data-ui-version="2"] :is(${controlBranches})`, spec: [0, 2, 2], media: ["(pointer: coarse)"], ids: ["filter", "card-button", "status", "view", "close", "close-anchor", "close-custom"] },
  { id: "dark", marker: ".table-directory-overview span", property: "color", value: "var(--ros-text-soft)", old: `[data-theme="dark"] [data-ui-version="2"] :is(${darkBranches})`, spec: [0, 3, 2], media: [], ids: ["overview-span", "overview-small", "area-strong", "card-small", "main-span", "footer-span", "empty", "empty-custom"] },
  { id: "shell", marker: ".ros-command-heading button", property: "width", value: "40px", old: ".ros-operations-shell :is(.ros-sidebar-collapse, .ros-command-heading button)", spec: [0, 2, 1], media: [], ids: ["collapse", "collapse-custom", "command-button"] },
  { id: "tap", marker: ".operation-workspace", property: "-webkit-tap-highlight-color", value: "transparent", old: ".operation-workspace :where(button, input, select, summary)", spec: [0, 1, 0], media: [], ids: ["work-button", "work-input", "work-select", "work-summary"] },
  { id: "focus", marker: ".operation-workspace", property: "outline", value: "2px solid var(--ros-focus-color)", old: ".operation-workspace :where(button, input, select, summary):focus-visible", spec: [0, 2, 0], media: [], ids: ["work-button"] },
  { id: "touch", marker: ".operation-workspace", property: "touch-action", value: "manipulation", old: ".operation-workspace :where(button, summary)", spec: [0, 1, 0], media: [], ids: ["work-button", "work-summary"] },
];

function splitSelectors(text) {
  const out = [];
  let depth = 0, start = 0;
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] === "(" || text[i] === "[") depth += 1;
    if (text[i] === ")" || text[i] === "]") depth -= 1;
    if (text[i] === "," && depth === 0) { out.push(text.slice(start, i).trim()); start = i + 1; }
  }
  out.push(text.slice(start).trim());
  return out;
}

function parseSheets(texts) {
  const dom = new JSDOM("<!doctype html>");
  const rules = [];
  function collect(items, media = []) {
    for (const item of items) {
      if (item.selectorText && item.style) rules.push({ selector: item.selectorText, body: item.style.cssText, style: item.style, media });
      else if (item.cssRules && item.media) collect(item.cssRules, [...media, item.media.mediaText]);
      // Keyframes are deliberately not ordinary element style rules.
    }
  }
  for (const text of texts) {
    const style = dom.window.document.createElement("style");
    style.textContent = text;
    dom.window.document.head.append(style);
    assert.ok(style.sheet, "a folha real precisa ser legível pelo CSSOM");
    collect(style.sheet.cssRules);
  }
  dom.window.close();
  return rules;
}
const rules = parseSheets(source);
for (const group of groups) {
  const found = rules.filter(rule => rule.selector.includes(group.marker) && rule.style.getPropertyValue(group.property).trim() === group.value);
  assert.equal(found.length, 1, `regra material única: ${group.id}`);
  group.rule = found[0];
}

const fixtureHtml = `<!doctype html><html data-theme="dark"><head></head><body>
  <main id="scope" data-ui-version="2" class="ros-operations-shell">
    <section class="table-directory-filters"><button id="filter">Filtro</button><span id="not-filter">texto</span></section>
    <article class="table-visual-card"><header><small id="card-small">Mesa</small></header><footer><div><button id="card-button">Abrir</button><span id="nested-footer-span">fora do ramo direto</span></div><span id="footer-span">Total</span></footer></article>
    <div class="production-status-filter"><button id="status">Estado</button></div>
    <div class="production-view-toggle"><button id="view">Visão</button></div>
    <button class="salon-modal-close" id="close">Fechar</button><a class="salon-modal-close" id="close-anchor">Fechar</a><foreign-control class="salon-modal-close" id="close-custom"></foreign-control>
    <div class="table-directory-overview"><span id="overview-span"></span><small id="overview-small"></small><b id="not-overview"></b></div>
    <div class="table-area-group"><header><strong id="area-strong"></strong><div><strong id="nested-area-strong"></strong></div></header></div>
    <div class="table-visual-main"><span id="main-span"></span></div>
    <div class="table-directory-empty" id="empty"></div><foreign-control class="table-directory-empty" id="empty-custom"></foreign-control>
    <button class="ros-sidebar-collapse" id="collapse"></button><foreign-control class="ros-sidebar-collapse" id="collapse-custom"></foreign-control>
    <div class="ros-command-heading"><div><button id="command-button"></button></div><span id="not-command"></span></div>
    <section class="operation-workspace"><button id="work-button">Atender</button><input id="work-input"><select id="work-select"><option>Um</option></select><details open><summary id="work-summary">Mais</summary></details><a id="work-anchor">Link</a><div id="work-div"></div></section>
  </main>
  <aside><button id="outside-close" class="salon-modal-close"></button><button id="outside-collapse" class="ros-sidebar-collapse"></button><div class="table-directory-overview"><span id="outside-overview"></span></div><button id="outside-work"></button></aside>
  </body></html>`;

function fixture() {
  return new JSDOM(fixtureHtml, { pretendToBeVisual: true });
}
const matchingIds = (document, selector) => [...document.querySelectorAll(selector)].map(element => element.id).sort();

test("cada alternativa mantém matches e especificidade, inclusive tags não usuais e negativos", () => {
  const dom = fixture();
  try {
    dom.window.document.getElementById("work-button").focus();
    assert.equal(dom.window.document.activeElement.id, "work-button");
    for (const group of groups) {
      assert.deepEqual(matchingIds(dom.window.document, group.old), [...group.ids].sort(), `fixture positiva e negativa de ${group.id}`);
      assert.deepEqual(matchingIds(dom.window.document, group.rule.selector), [...group.ids].sort(), `matches reais de ${group.id}`);
      assert.deepEqual(group.rule.media, group.media, `media de ${group.id}`);
      assert.deepEqual(specificity(group.old), group.spec);
      for (const selector of splitSelectors(group.rule.selector)) assert.deepEqual(specificity(selector), group.spec, selector);
      assert.equal(group.rule.style.getPropertyPriority(group.property), "", `prioridade de ${group.id}`);
    }
  } finally { dom.window.close(); }
});

test("a união não amplia o escopo de tema/UI/shell/workspace nem perde classes sobrepostas", () => {
  const dom = fixture();
  try {
    const { document } = dom.window;
    const scope = document.getElementById("scope");
    document.getElementById("filter").classList.add("salon-modal-close");
    document.getElementById("overview-span").classList.add("table-directory-empty");
    for (const theme of ["dark", "light"]) for (const ui of ["1", "2"]) {
      document.documentElement.dataset.theme = theme;
      scope.dataset.uiVersion = ui;
      for (const group of groups.filter(group => group.id !== "focus")) {
        assert.deepEqual(matchingIds(document, group.rule.selector), matchingIds(document, group.old), `${group.id}/${theme}/UI${ui}`);
      }
      assert.equal(matchingIds(document, groups[0].rule.selector).length, ui === "2" ? 7 : 0);
      assert.equal(matchingIds(document, groups[2].rule.selector).length, ui === "2" && theme === "dark" ? 8 : 0);
    }
    scope.classList.remove("ros-operations-shell");
    assert.deepEqual(matchingIds(document, groups[3].rule.selector), []);
    document.querySelector(".operation-workspace").classList.remove("operation-workspace");
    for (const group of groups.slice(4)) assert.deepEqual(matchingIds(document, group.rule.selector), []);
  } finally { dom.window.close(); }
});

function mediaMatches(query, state) {
  return query.split(",").some(branch => branch.split(/\s+and\s+/i).every(part => {
    const q = part.trim();
    if (q === "screen" || q === "all") return true;
    const size = /^\((min|max)-(width|height):\s*([\d.]+)(px|rem)\)$/.exec(q);
    if (size) {
      const value = Number(size[3]) * (size[4] === "rem" ? 16 : 1);
      return size[1] === "min" ? state[size[2]] >= value : state[size[2]] <= value;
    }
    if (q === "(pointer: coarse)") return state.coarse;
    if (q === "(prefers-reduced-motion: reduce)" || q === "(forced-colors: active)") return false;
    throw new Error(`Condição não modelada: ${q}`);
  }));
}

function stylesheet(state, legacy) {
  return rules.filter(rule => rule.media.every(query => mediaMatches(query, state))).map(rule => {
    const group = groups.find(candidate => candidate.rule === rule);
    return `${legacy && group ? group.old : rule.selector} { ${rule.body} }`;
  }).join("\n");
}

const properties = ["min-block-size", "width", "height", "color", "-webkit-tap-highlight-color", "touch-action", "outline", "outline-offset", "border-color", "background-color"];
function computedSnapshot(state, legacy, focused) {
  const dom = fixture();
  try {
    const { document } = dom.window;
    document.documentElement.dataset.theme = state.theme;
    document.getElementById("scope").dataset.uiVersion = state.ui;
    const style = document.createElement("style");
    // As três folhas inteiras, na mesma ordem, inclusive regras concorrentes.
    // Só as media são materializadas porque jsdom não avalia pointer/coarse.
    style.textContent = stylesheet(state, legacy);
    document.head.append(style);
    document.getElementById("status").disabled = true;
    document.getElementById("view").classList.add("is-active");
    if (focused) document.getElementById("work-button").focus();
    return Object.fromEntries([...document.querySelectorAll("[id]")].map(element => {
      const computed = dom.window.getComputedStyle(element);
      return [element.id, Object.fromEntries(properties.map(property => [property, computed.getPropertyValue(property)]))];
    }));
  } finally { dom.window.close(); }
}

for (const theme of ["light", "dark"]) for (const ui of ["1", "2"]) for (const coarse of [false, true]) {
  test(`folhas completas conservam cascata computada: ${theme}, UI${ui}, ${coarse ? "coarse/móvel" : "fine/desktop"}`, () => {
    const state = { theme, ui, coarse, width: coarse ? 640 : 1792, height: 1120 };
    for (const focused of [false, true]) assert.deepEqual(computedSnapshot(state, false, focused), computedSnapshot(state, true, focused), `foco ${focused}`);
  });
}

test("ponteiro e foco mantêm as dimensões e o anel da regra real", () => {
  for (const coarse of [false, true]) {
    const state = { theme: "dark", ui: "2", coarse, width: 1792, height: 1120 };
    const dom = fixture();
    try {
      const { document } = dom.window;
      const style = document.createElement("style");
      // Aqui isolamos somente a superfície compartilhada para cobrar valores,
      // além da igualdade entre versões das folhas completas acima.
      style.textContent = groups.filter(group => group.rule.media.every(query => mediaMatches(query, state)))
        .map(group => `${group.rule.selector} { ${group.rule.body} }`).join("\n");
      document.head.append(style);
      const control = document.getElementById("filter");
      assert.equal(dom.window.getComputedStyle(control).getPropertyValue("min-block-size"), coarse ? "2.75rem" : "2.5rem");
      const collapse = document.getElementById("collapse-custom");
      assert.equal(dom.window.getComputedStyle(collapse).width, "40px");
      assert.equal(dom.window.getComputedStyle(collapse).height, "40px");
      const button = document.getElementById("work-button");
      assert.equal(button.matches(groups[5].rule.selector), false);
      button.focus();
      assert.equal(button.matches(groups[5].rule.selector), true);
      assert.equal(dom.window.getComputedStyle(button).getPropertyValue("outline-offset"), "3px");
      button.blur();
      assert.equal(button.matches(groups[5].rule.selector), false);
    } finally { dom.window.close(); }
  }
});

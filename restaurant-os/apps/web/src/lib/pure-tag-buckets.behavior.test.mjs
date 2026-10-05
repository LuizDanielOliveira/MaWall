import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { JSDOM } from "jsdom";
import { specificity } from "./testing/css-cascade.mjs";

// Real CSSOM/matches and complete-sheet computed comparisons. Media and
// specificity arbitration are explicit models, not Chromium performance proof.
const source = [
  "../features/shell/operations-shell-v2.css",
  "../components/orders/orders-v3.css",
  "../components/delivery/delivery-flow.css",
].map(file => readFileSync(new URL(file, import.meta.url), "utf8"));
function split(text) {
  const result = []; let depth = 0, start = 0;
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] === "(" || text[i] === "[") depth += 1;
    if (text[i] === ")" || text[i] === "]") depth -= 1;
    if (text[i] === "," && depth === 0) { result.push(text.slice(start, i).trim()); start = i + 1; }
  }
  result.push(text.slice(start).trim()); return result;
}
function parse(texts) {
  const dom = new JSDOM("<!doctype html>"); const rules = [];
  function visit(items, media = []) {
    for (const item of items) {
      if (item.selectorText && item.style) rules.push({ selector: item.selectorText, body: item.style.cssText, style: item.style, media });
      else if (item.cssRules && item.media) visit(item.cssRules, [...media, item.media.mediaText]);
    }
  }
  for (const text of texts) {
    const style = dom.window.document.createElement("style"); style.textContent = text;
    dom.window.document.head.append(style); assert.ok(style.sheet); visit(style.sheet.cssRules);
  }
  dom.window.close(); return rules;
}
const rules = parse(source);
function unique(marker, property, value) {
  const found = rules.filter(rule => rule.selector.includes(marker) && rule.style.getPropertyValue(property).trim() === value);
  assert.equal(found.length, 1, `unique material rule: ${marker}`); return found[0];
}
const strong = unique(".ros-support-session-copy strong", "display", "block");
const supportText = unique(".ros-support-session-copy span", "display", "block");
const groups = [
  { name: "support", old: ".ros-support-session-copy :is(strong, span, small)", rules: [strong, supportText], spec: [0, 1, 1], ids: ["support-strong", "support-span", "support-small", "support-deep"] },
  { name: "order", old: ".orders-center .order-detail-top p, .orders-center .order-detail-body :is(p, li, dd)", rules: [unique(".orders-center .order-detail-body p", "max-inline-size", "none")], spec: [0, 2, 1], ids: ["order-top", "order-p", "order-li", "order-dd", "order-deep"] },
  { name: "option", old: '[data-ui-version="2"] .rd-route-options > button :is(small, em), [data-ui-version="2"] .rd-route-decision > small', rules: [unique(".rd-route-options > button small", "font-size", "0.75rem")], spec: [0, 2, 2], ids: ["option-small", "option-em", "option-deep", "decision-small"] },
  { name: "composition", old: '[data-ui-version="2"] .rd-route-composition :is(ol, ul)', rules: [unique(".rd-route-composition ol", "display", "grid")], spec: [0, 2, 1], ids: ["composition-ol", "composition-ul", "composition-deep"] },
];
const html = `<!doctype html><html data-theme="dark"><head></head><body>
<main id="scope" data-ui-version="2" class="ros-operations-shell orders-center">
  <section class="ros-support-session-copy rival"><strong id="support-strong">Subject</strong><span id="support-span">Address</span><small id="support-small">Expiry</small><div><span id="support-deep">Nested</span></div><b id="support-b">Wrong tag</b><foreign-control id="support-custom" class="strong">Wrong tag</foreign-control></section>
  <section class="order-detail-top"><p id="order-top">Title</p><span id="order-top-span">Wrong tag</span></section>
  <section class="order-detail-body"><p id="order-p">Description</p><ol><li id="order-li">Item</li></ol><dl><dd id="order-dd">Data</dd></dl><div><p id="order-deep">Nested</p></div><span id="order-span">Wrong tag</span><foreign-control id="order-custom" class="p">Wrong tag</foreign-control></section>
  <section class="rd-route-options"><button id="option-button"><small id="option-small">Hint</small><em id="option-em">ETA</em><span><small id="option-deep">Nested</small></span><b id="option-b">Wrong tag</b></button><small id="option-outside-button">Wrong parent</small><div><button><small id="option-wrong-depth">Wrong button depth</small></button></div></section>
  <section class="rd-route-decision"><small id="decision-small">Hint</small><div><small id="decision-deep">Wrong depth</small></div><em id="decision-em">Wrong tag</em></section>
  <section class="rd-route-composition"><ol id="composition-ol"><li>One</li></ol><ul id="composition-ul"><li>Two</li></ul><div><ol id="composition-deep"><li>Nested</li></ol></div><p id="composition-p">Wrong tag</p><foreign-control id="composition-custom" class="ul">Wrong tag</foreign-control></section>
</main>
<aside><strong id="outside-strong">Outside support</strong><span id="outside-span">Outside support</span><p id="outside-p">Outside order</p><section class="rd-route-options"><button><small id="outside-ui">Outside UI2</small></button></section></aside>
</body></html>`;
function fixture() { return new JSDOM(html, { pretendToBeVisual: true }); }
const ids = (document, selector) => [...document.querySelectorAll(selector)].map(node => node.id).sort();
const actual = group => group.rules.map(rule => rule.selector).join(", ");

test("all four unions preserve positive/negative matches and branch specificity", () => {
  const dom = fixture();
  try {
    for (const group of groups) {
      assert.deepEqual(ids(dom.window.document, group.old), [...group.ids].sort(), `legacy fixture: ${group.name}`);
      assert.deepEqual(ids(dom.window.document, actual(group)), [...group.ids].sort(), `actual fixture: ${group.name}`);
      for (const selector of split(actual(group))) {
        // The unchanged route-decision branch has one fewer type than the
        // option branch; preserve that existing distinction as well.
        const expected = selector.includes(".rd-route-decision") ? [0, 2, 1] : group.spec;
        assert.deepEqual(specificity(selector), expected, selector);
      }
      for (const rule of group.rules) assert.deepEqual(rule.media, [], "no moved media scope");
    }
  } finally { dom.window.close(); }
});

test("scope, nesting, overlap, UI version and theme preserve the original match sets", () => {
  const dom = fixture();
  try {
    const { document } = dom.window;
    document.querySelector(".order-detail-body").classList.add("rd-route-composition");
    for (const theme of ["light", "dark"]) for (const ui of ["1", "2"]) {
      document.documentElement.dataset.theme = theme;
      document.getElementById("scope").dataset.uiVersion = ui;
      for (const group of groups) assert.deepEqual(ids(document, actual(group)), ids(document, group.old), `${group.name}/${theme}/${ui}`);
      for (const group of groups.slice(2)) assert.equal(ids(document, actual(group)).length === 0, ui === "1");
    }
    document.querySelector(".ros-support-session-copy").classList.remove("ros-support-session-copy");
    assert.deepEqual(ids(document, actual(groups[0])), []);
    document.getElementById("scope").classList.remove("orders-center");
    assert.deepEqual(ids(document, actual(groups[1])), []);
  } finally { dom.window.close(); }
});

function declarations(style) {
  return Object.fromEntries(Array.from({ length: style.length }, (_, index) => style[index]).map(name => [name, [style.getPropertyValue(name), style.getPropertyPriority(name)]]));
}
test("only display moves into adjacent existing support rules; material declarations remain exact", () => {
  assert.equal(rules.indexOf(supportText), rules.indexOf(strong) + 1, "support rules remain adjacent and in order");
  assert.deepEqual(declarations(strong.style), { display: ["block", ""], font: ["700 0.8125rem/1.2 var(--ros-font-ui, sans-serif)", ""] });
  assert.deepEqual(declarations(supportText.style), { display: ["block", ""], overflow: ["hidden", ""], color: ["var(--ros-text-soft)", ""], font: ["600 0.6875rem/1.3 var(--ros-font-ui, sans-serif)", ""], "text-overflow": ["ellipsis", ""], "white-space": ["nowrap", ""] });
  assert.deepEqual(declarations(groups[1].rules[0].style), { "max-inline-size": ["none", ""] });
  assert.deepEqual(declarations(groups[2].rules[0].style), { "font-size": ["0.75rem", ""], "line-height": ["1.5", ""] });
  assert.deepEqual(declarations(groups[3].rules[0].style), { display: ["grid", ""], gap: ["0.25rem", ""], margin: ["0", ""], "padding-inline-start": ["1.25rem", ""] });
});

function mediaMatches(query, state) {
  return query.split(",").some(branch => branch.split(/\s+and\s+/).every(part => {
    const q = part.trim();
    const size = /^\((min|max)-(width|height):\s*([\d.]+)px\)$/.exec(q);
    if (size) return size[1] === "min" ? state[size[2]] >= Number(size[3]) : state[size[2]] <= Number(size[3]);
    if (q === "(pointer: coarse)") return state.coarse;
    if (q === "(prefers-reduced-motion: reduce)") return state.reduced;
    if (q === "(forced-colors: active)") return state.forced;
    throw new Error(`Unmodelled media: ${q}`);
  }));
}
function stylesheet(state, legacy) {
  return rules.filter(rule => rule.media.every(query => mediaMatches(query, state))).flatMap(rule => {
    if (!legacy) return [`${rule.selector} {${rule.body}}`];
    if (rule === strong || rule === supportText) {
      const body = rule.body.replace(/display:\s*block;/, "");
      const result = [`${rule.selector} {${body}}`];
      if (rule === strong) result.unshift(`${groups[0].old} {display:block;}`);
      return result;
    }
    const group = groups.slice(1).find(item => item.rules[0] === rule);
    return [`${group ? group.old : rule.selector} {${rule.body}}`];
  }).join("\n");
}
const properties = ["display", "max-inline-size", "font-size", "font-weight", "line-height", "overflow", "color", "gap", "margin", "padding-inline-start", "outline", "outline-offset"];
function snapshot(state, legacy) {
  const dom = fixture();
  try {
    const { document } = dom.window;
    document.documentElement.dataset.theme = state.theme;
    document.getElementById("scope").dataset.uiVersion = state.ui;
    const style = document.createElement("style"); style.textContent = stylesheet(state, legacy); document.head.append(style);
    document.getElementById("option-button").focus();
    return Object.fromEntries([...document.querySelectorAll("[id]")].map(node => {
      const computed = dom.window.getComputedStyle(node);
      return [node.id, Object.fromEntries(properties.map(name => [name, computed.getPropertyValue(name)]))];
    }));
  } finally { dom.window.close(); }
}
for (const theme of ["light", "dark"]) for (const ui of ["1", "2"]) {
  test(`complete sheets retain computed values: ${theme}/UI${ui}, desktop/mobile/reduced/forced`, () => {
    for (const mobile of [false, true]) {
      const state = { theme, ui, width: mobile ? 420 : 1792, height: mobile ? 660 : 1120, coarse: mobile, reduced: mobile, forced: mobile };
      assert.deepEqual(snapshot(state, false), snapshot(state, true));
    }
  });
}

// jsdom ignores CSS specificity in computed styles. This explicit arbitration
// uses real matches + the repository specificity parser to cover competitors.
function displayWinner(parsed, element) {
  let winner = null;
  for (let order = 0; order < parsed.length; order += 1) {
    const rule = parsed[order], value = rule.style.getPropertyValue("display");
    if (!value || rule.media.length) continue;
    for (const selector of split(rule.selector)) {
      if (selector.includes("::") || !element.matches(selector)) continue;
      const candidate = { value, important: Number(rule.style.getPropertyPriority("display") === "important"), spec: specificity(selector), order };
      const rank = item => [item.important, ...item.spec, item.order];
      const difference = winner ? rank(candidate).map((value, index) => value - rank(winner)[index]).find(value => value !== 0) ?? 0 : 1;
      if (difference > 0) winner = candidate;
    }
  }
  return winner?.value;
}
test("display keeps the same precedence before/after equal, higher and important rivals", () => {
  const dom = fixture();
  const state = { width: 1792, height: 1120, coarse: false, reduced: false, forced: false };
  try {
    const element = dom.window.document.getElementById("support-strong");
    for (const [before, after, expected] of [
      [".rival strong {display:inline}", "", "block"],
      ["", ".rival strong {display:inline}", "inline"],
      ["#scope strong {display:flex}", "", "flex"],
      [".rival strong {display:inline !important}", "", "inline"],
    ]) {
      for (const legacy of [false, true]) assert.equal(displayWinner(parse([before, stylesheet(state, legacy), after]), element), expected);
    }
    const real = dom.window.document.createElement("style"); real.textContent = stylesheet(state, false); dom.window.document.head.append(real);
    assert.equal(dom.window.getComputedStyle(element).display, "block");
    assert.equal(dom.window.getComputedStyle(dom.window.document.getElementById("composition-ol")).display, "grid");
    assert.equal(dom.window.getComputedStyle(dom.window.document.getElementById("order-p")).getPropertyValue("max-inline-size"), "none");
  } finally { dom.window.close(); }
});

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { React, click, loadComponent, mount } from "./test-support/component-harness.mjs";

/**
 * PREPARANDO A 1366 (16/11/2026, defeitos T-1, T-2 e T-7 da conta de teste).
 *
 * T-1: a medicao do "+ N" escondia um "deve estar pronto" e deixava a vista um
 * cartao do fogo mais baixo, que subia para o buraco depois do reflow. O
 * cabecalho dizia "Confirmar 3" com 2 a vista e o "+ N" ficava neutro. Aqui a
 * coluna roda com a medicao DE VERDADE (`useOverflowCount`) sobre um layout
 * falso que refaz as posicoes a cada `hidden`, como o navegador.
 *
 * T-2: o cartao "deve estar pronto" do cartao estreito tem a altura do
 * prototipo (127 px; o do fogo 86) e o titulo do grupo cabe. Sem layout no
 * jsdom: a soma sai das regras do tudo.css (a altura medida e do caso X-T-2
 * do roteiro de tela).
 *
 * T-7: o "+5 min" fica inteiro no cartao estreito (prototipo, estado 32).
 *
 * Nos do DOM so com `assert.ok(a === b)`.
 */

const t = (key, values) =>
  values && typeof values === "object"
    ? `${key}(${Object.entries(values)
        .map(([name, value]) => `${name}=${value}`)
        .join(",")})`
    : key;

const model = loadComponent("features/tudo/tudo-model.ts");
const view = loadComponent("features/tudo/tudo-view.ts");
const stubs = {
  "react-i18next": { useTranslation: () => ({ t }) },
  "./tudo-view": view,
  "./tudo-model": model,
  "./tudo-ready-locale": {
    ensureTudoReadyLocale: () => Promise.resolve(),
    tudoReadyLocaleLoaded: () => true,
  },
  "./TudoMenu": { TudoMenu: () => null },
};
const { TudoColumn } = loadComponent("features/tudo/TudoBoard.tsx", stubs);
const ready = loadComponent("features/tudo/TudoReady.tsx", stubs);

/* ------------------------- o layout falso ------------------------------ */

// A lista: 2 px de recuo e 8 px entre os filhos. Cada filho a vista ocupa a
// altura dele; o escondido (`hidden`) nao ocupa nada e os de baixo SOBEM, como
// no navegador. A coluna tem `limit` px de altura.
const PAD = 2;
const GAP = 8;
const layout = { limit: 0 };

function heightOf(element) {
  if (element.hidden) return 0;
  if (element.dataset && element.dataset.h) return Number(element.dataset.h);
  if (element.classList.contains("tudo-grp")) return 36;
  if (element.classList.contains("tudo-divider")) return 16;
  if (element.classList.contains("tudo-more")) return 38;
  return 0;
}

function topOf(element) {
  let top = PAD;
  for (let node = element.parentElement?.firstElementChild ?? null; node && node !== element; node = node.nextElementSibling) {
    const height = heightOf(node);
    if (height > 0) top += height + GAP;
  }
  return top;
}

const proto = window.HTMLElement.prototype;
const native = new Map(
  ["offsetTop", "offsetHeight", "clientHeight"].map((name) => [name, Object.getOwnPropertyDescriptor(proto, name)]),
);
Object.defineProperty(proto, "offsetTop", { configurable: true, get() { return topOf(this); } });
Object.defineProperty(proto, "offsetHeight", { configurable: true, get() { return heightOf(this); } });
Object.defineProperty(proto, "clientHeight", {
  configurable: true,
  get() {
    return this.classList.contains("tudo-list") ? layout.limit : 0;
  },
});
test.after(() => {
  for (const [name, descriptor] of native) {
    if (descriptor) Object.defineProperty(proto, name, descriptor);
  }
});

/* ------------------------------ os pedidos ------------------------------ */

const kitchen = [{ id: "k", status: "IN_PREPARATION", kitchenStation: { id: "s", name: "Cozinha", type: "KITCHEN" } }];
// Alturas medidas na rodada 13:54 (cartao do iFood pago a 1366): 142 o que
// deve estar pronto, 100 o do fogo e o da mesa.
const due = (key) => ({ key, name: key, inGroup: true, confirmable: true, due: "due", tickets: kitchen, h: 142 });
const fire = (key) => ({ key, name: key, inGroup: false, confirmable: true, due: "fire", tickets: kitchen, h: 100 });

function readyCtx() {
  return {
    view: {
      waits: new Map(),
      flash: new Map(),
      unsnoozeOffers: new Map(),
      snoozing: new Set(),
      batch: null,
      progress: () => null,
      positionArmed: () => true,
    },
    mode: "clock",
    online: true,
    freeCouriers: [],
    courierName: () => null,
  };
}

function columnProps(cards, revision, confirmed = []) {
  const firstRest = cards.findIndex((card) => !card.inGroup);
  return {
    id: "prep",
    title: "Preparando",
    hint: "",
    empty: "",
    cards,
    revision,
    partial: null,
    onShowAll() {},
    renderCard: (card) =>
      React.createElement("article", { key: card.key, "data-tudo-card": "", "data-key": card.key, "data-h": String(card.h) }),
    lead: (hidden) =>
      React.createElement(ready.ReadyGroupHead, {
        cards,
        hidden,
        can: { kitchen: true, bar: true },
        ready: readyCtx(),
        picking: false,
        onConfirmAll: (list) => confirmed.push(list.map((card) => card.key)),
        onUndoAll() {},
      }),
    dividerAt: firstRest > 0 ? firstRest : null,
    more: (hidden) => React.createElement(ready.ReadyMore, { cards, hidden, onShowAll() {} }),
  };
}

const articles = (root) => [...root.querySelectorAll("article[data-tudo-card]")];
const keysOf = (list) => list.map((element) => element.getAttribute("data-key"));

/** Ninguem a vista depois de um escondido: o "+ N" e sempre o fim da lista. */
function assertSuffix(root) {
  const flags = articles(root).map((element) => element.hidden);
  const firstHidden = flags.indexOf(true);
  assert.ok(firstHidden === -1 || flags.slice(firstHidden).every(Boolean), `cartao a vista depois de um escondido: ${JSON.stringify(flags)}`);
}

/* -------------------------------- T-1 ---------------------------------- */

test("T-1: o 'deve estar pronto' escondido leva o fogo junto; 'Confirmar 2' so dos a vista e o '+ N' ambar", async () => {
  // 1366 x 768 da rodada: cabem o cabecalho e 2 de 142 px com a reserva do "+ N".
  layout.limit = 520;
  const confirmed = [];
  const cards = [due("d1"), due("d2"), due("d3"), fire("f1"), fire("f2"), fire("m1")];
  const column = await mount(TudoColumn, columnProps(cards, "r1", confirmed));
  const list = column.element.querySelector(".tudo-list");
  assertSuffix(list);
  assert.deepEqual(keysOf(articles(list).filter((element) => !element.hidden)), ["d1", "d2"]);
  assert.deepEqual(keysOf(articles(list).filter((element) => element.hidden)), ["d3", "f1", "f2", "m1"]);
  // O divisor "no fogo" vai junto com o fogo.
  const divider = list.querySelector(".tudo-divider");
  assert.ok(divider !== null && divider.hidden === true, "o divisor ficou a vista sem o fogo");
  // "Confirmar 2": o lote nunca leva quem a pessoa nao esta vendo.
  const head = list.querySelector(".tudo-grp");
  const all = [...head.querySelectorAll("button")].find((button) => button.textContent.includes("confirmAll"));
  assert.ok(all, "sem o 'Confirmar os N'");
  assert.match(all.textContent, /tudo\.ready\.group\.confirmAll\(count=2\)/);
  await click(all);
  assert.deepEqual(confirmed, [["d1", "d2"]]);
  // "+ 1 a confirmar e 3 no fogo": ambar.
  const more = list.querySelector(".tudo-more");
  assert.ok(more !== null, "sem o '+ N'");
  assert.equal(more.getAttribute("data-tone"), "warn");
  assert.match(more.textContent, /tudo\.ready\.more\.dueFire\(count=1,fire=3\)/);
  await column.unmount();
});

test("T-1: o divisor escondido entra na medicao; quem so caberia sem ele vai para o '+ N'", async () => {
  layout.limit = 500;
  const cards = [due("d1"), due("d2"), due("d3"), fire("f1"), fire("f2"), fire("m1")];
  const column = await mount(TudoColumn, columnProps(cards, "r1"));
  const list = column.element.querySelector(".tudo-list");
  assert.deepEqual(keysOf(articles(list).filter((element) => !element.hidden)), ["d1", "d2"]);
  // O d3 ficou pronto: a lista muda com o divisor ainda escondido. O f1 so
  // caberia sem o divisor; com ele de volta, passaria da reserva do "+ N".
  const left = cards.filter((card) => card.key !== "d3");
  await column.render(columnProps(left, "r2"));
  assertSuffix(list);
  const room = layout.limit - 48 + 1;
  for (const element of articles(list).filter((node) => !node.hidden)) {
    const bottom = element.offsetTop + element.offsetHeight;
    assert.ok(bottom <= room, `${element.getAttribute("data-key")} termina em ${bottom} px, alem dos ${room} px antes do '+ N'`);
  }
  const divider = list.querySelector(".tudo-divider");
  const firstFire = articles(list).find((element) => element.getAttribute("data-key") === "f1");
  assert.ok(divider !== null && divider.hidden === firstFire.hidden, "o divisor e o primeiro do fogo em estados diferentes");
  await column.unmount();
});

/* -------------------------------- T-7 ---------------------------------- */

test("T-7: o '+5 min' e um rotulo so (o cartao estreito nao troca por '+5')", async () => {
  const snooze = await mount(ready.ReadySnooze, { disabled: false, onSnooze() {} });
  const button = snooze.element.querySelector("button.tudo-snooze");
  assert.ok(button !== null, "sem o botao do +5");
  assert.equal(button.textContent, "tudo.ready.btn.snooze");
  assert.ok(button.querySelector(".tudo-lbl-short") === null, "o +5 ainda tem o rotulo curto do cartao estreito");
  assert.equal(button.getAttribute("aria-label"), "tudo.ready.btn.snoozeAria");
  await snooze.unmount();
});

/* -------------------------------- T-2 ---------------------------------- */

const css = readFileSync(new URL("../features/tudo/tudo.css", import.meta.url), "utf8").replace(/\r\n/g, "\n");

/** O bloco `@container lista (max-width: 287.98px)` (o cartao estreito, 1366 e 1440). */
function narrowBlock() {
  const at = css.indexOf("@container lista (max-width: 287.98px) {");
  assert.ok(at >= 0, "sem o cartao estreito");
  const end = css.indexOf("\n}\n", at);
  return css.slice(at, end);
}

/**
 * O valor de `prop` na regra `selector` (no topo do arquivo ou no bloco, com 2
 * espacos). Com mais de uma regra para o mesmo seletor, vale a ultima que
 * declara a propriedade (a ordem da cascata).
 */
function declOf(source, selector, prop, indent = "") {
  const head = `\n${indent}${selector} {`;
  let found = null;
  for (let at = source.indexOf(head); at >= 0; at = source.indexOf(head, at + head.length)) {
    const body = source.slice(at, source.indexOf(`\n${indent}}`, at));
    const match = body.match(new RegExp(`\\n\\s*${prop}: ([^;]+);`));
    if (match) found = match[1].trim();
  }
  return found;
}

const px = (value) => {
  if (String(value) === "0") return 0;
  const match = String(value).match(/^([\d.]+)(px|rem)$/);
  assert.ok(match, `valor sem unidade conhecida: ${value}`);
  return match[2] === "rem" ? Number(match[1]) * 16 : Number(match[1]);
};

test("T-2: no cartao estreito o 'deve estar pronto' soma ate 130 px (prototipo: 127) e o do fogo ate 90 (prototipo: 86)", () => {
  const narrow = narrowBlock();
  const pick = (selector, prop) => declOf(narrow, selector, prop, "  ") ?? declOf(css, selector, prop);
  const padding = declOf(css, ".tudo-card", "padding").split(/\s+/).map(px);
  const padTop = px(pick(".tudo-card", "padding-top") ?? `${padding[0]}px`);
  const padBottom = px(pick(".tudo-card", "padding-bottom") ?? `${padding[2] ?? padding[0]}px`);
  const gap = px(pick(".tudo-card", "gap"));
  const top = px(pick('.tudo-card[data-stage="prep"] .tudo-card-top', "min-height"));
  // A linha do nome: 16 px na altura de linha do proprio nome (sem regra, a
  // herdada do corpo, 1,55: 25 px).
  const nameLeading = Number(declOf(css, ".tudo-card-name", "line-height") ?? 1.55);
  const row = 16 * nameLeading;
  const line = 14 * Number(declOf(css, ".tudo-card-line", "line-height"));
  const actions = px(declOf(narrow, ".tudo-card-actions .tudo-btn", "--tudo-btn-h", "  "));
  const actionsTop = px(declOf(narrow, ".tudo-card-actions", "margin-top", "  ") ?? "2px");
  const border = 2;
  const fireCard = border + padTop + top + gap + row + gap + line + padBottom;
  const dueCard = fireCard + gap + actionsTop + actions;
  assert.ok(dueCard <= 130, `o 'deve estar pronto' soma ${dueCard.toFixed(1)} px`);
  assert.ok(fireCard <= 90, `o do fogo soma ${fireCard.toFixed(1)} px`);
});

test("T-2: o titulo do grupo no cartao estreito com a letra e o vao do prototipo (13 px e 4 px)", () => {
  const narrow = narrowBlock();
  assert.equal(px(declOf(narrow, ".tudo-grp", "font-size", "  ")), 13);
  assert.equal(px(declOf(narrow, ".tudo-grp-title", "gap", "  ")), 4);
  assert.equal(px(declOf(narrow, '.tudo-grp .tudo-btn[data-size="sm"]', "font-size", "  ")), 13);
});

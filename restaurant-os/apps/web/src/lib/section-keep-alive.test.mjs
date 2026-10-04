import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, relative } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  EMPTY_KEPT_SECTIONS,
  KEEP_ALIVE_LIMIT,
  hasOpenSectionLayer,
  isKeepAliveSection,
  renderedKeptSections,
  visitKeptSection,
} from "./section-keep-alive.js";

/*
 * A REGRA DAS TELAS GUARDADAS (rodada 3, 04/10/2026). O porque esta no
 * cabecalho de section-keep-alive.js; aqui fica o que nao pode mudar sem
 * alguem decidir: dinheiro nunca fica escondido, a ordem do DOM nunca muda e a
 * autoridade e perguntada de novo a cada render.
 */

const visitAll = (sections, options) =>
  sections.reduce(
    (state, section) => visitKeptSection(state, section, options),
    EMPTY_KEPT_SECTIONS,
  );

test("guarda so as telas operacionais do vaivem; dinheiro e gestao nascem limpos", () => {
  for (const section of ["overview", "orders", "floor", "tables", "kitchen", "bar", "delivery"]) {
    assert.equal(isKeepAliveSection(section), true, section);
  }
  for (const section of ["cash", "billing", "sell", "settings", "menu", "reports", "integrations", "alerts", "help"]) {
    assert.equal(isKeepAliveSection(section), false, section);
  }
});

test("a ordem no DOM e a de entrada: voltar a uma tela nunca a move", () => {
  const state = visitAll(["orders", "floor", "kitchen", "orders", "floor"]);
  assert.deepEqual(state.order, ["orders", "floor", "kitchen"]);
  assert.deepEqual(state.recency, ["floor", "orders", "kitchen"]);
});

test("passado o limite, sai a menos recente — e a ativa nunca sai", () => {
  assert.equal(KEEP_ALIVE_LIMIT, 6);
  const state = visitAll(["overview", "orders", "floor", "kitchen", "orders", "delivery", "tables", "bar"]);
  // overview foi a menos recente quando bar entrou como setima.
  assert.deepEqual(state.order, ["orders", "floor", "kitchen", "delivery", "tables", "bar"]);
  assert.deepEqual(state.recency, ["bar", "tables", "delivery", "orders", "kitchen", "floor"]);
  const one = visitAll(["orders", "floor"], { limit: 1 });
  assert.deepEqual(one.order, ["floor"]);
});

test("vaivem de seis telas conserva todas as revisitas e a ordem dos nos", () => {
  const cycle = ["orders", "floor", "kitchen", "delivery", "tables", "overview"];
  let state = visitAll(["overview", ...cycle]);
  const entryOrder = [...state.order];
  assert.equal(entryOrder.length, 6);
  for (let round = 0; round < 2; round += 1) {
    for (const next of cycle) {
      assert.ok(state.order.includes(next), `${next} deve existir antes da revisita`);
      const previous = state;
      const snapshot = JSON.stringify(previous);
      state = visitKeptSection(state, next);
      assert.deepEqual(state.order, entryOrder, "revisita nao remonta nem move a moldura");
      assert.equal(state.recency[0], next);
      assert.equal(new Set(state.recency).size, 6);
      assert.equal(JSON.stringify(previous), snapshot, "recencia nova nao altera estado anterior");
    }
  }
});

test("cache cheio mantem drop imediato e filtra autoridade atual sem esconder dinheiro", () => {
  const state = visitAll(["overview", "orders", "floor", "kitchen", "delivery", "tables"]);
  const dropped = visitKeptSection(state, "bar", { drop: ["floor"] });
  assert.deepEqual(dropped.order, ["overview", "orders", "kitchen", "delivery", "tables", "bar"]);
  assert.ok(!dropped.recency.includes("floor"), "operacao de mesa nao permanece na recencia");
  assert.deepEqual(
    renderedKeptSections(dropped, "bar", section => section !== "orders" && section !== "tables"),
    ["overview", "kitchen", "delivery", "bar"],
    "revogacao retira todas as molduras afetadas no mesmo render",
  );
  const financialVisit = visitKeptSection(dropped, "billing");
  assert.equal(financialVisit, dropped, "superficie financeira nao entra nem amplia o cache");
  assert.deepEqual(renderedKeptSections(financialVisit, "billing", () => true), [...dropped.order, "billing"]);
});

test("tela que nao e guardavel nao entra nem empurra ninguem para fora", () => {
  const state = visitAll(["orders", "kitchen", "cash"]);
  assert.deepEqual(state.order, ["orders", "kitchen"]);
  assert.deepEqual(renderedKeptSections(state, "cash", () => true), ["orders", "kitchen", "cash"]);
});

test("`drop` tira a tela na hora (operacao de mesa aberta nao fica escondida)", () => {
  const state = visitAll(["orders", "floor"]);
  const next = visitKeptSection(state, "kitchen", { drop: ["floor"] });
  assert.deepEqual(next.order, ["orders", "kitchen"]);
  assert.deepEqual(next.recency, ["kitchen", "orders"]);
  // Pedir para largar a propria tela ativa nao a larga.
  const self = visitKeptSection(state, "floor", { drop: ["floor"] });
  assert.deepEqual(self.order, ["orders", "floor"]);
});

test("a autoridade e perguntada a cada render: tela sem permissao some, a ativa fica", () => {
  const state = visitAll(["orders", "floor", "kitchen"]);
  assert.deepEqual(
    renderedKeptSections(state, "kitchen", (section) => section !== "floor"),
    ["orders", "kitchen"],
  );
  // A ativa e desenhada mesmo quando `allowed` diz nao: quem decide a negacao
  // dela e o proprio render da secao (SectionAccessDenied), como sempre foi.
  assert.deepEqual(renderedKeptSections(state, "kitchen", () => false), ["kitchen"]);
});

test("nao muta o estado anterior", () => {
  const before = visitAll(["orders"]);
  const frozen = JSON.stringify(before);
  visitKeptSection(before, "floor");
  assert.equal(JSON.stringify(before), frozen);
});

/*
 * CAMADA ABERTA SEGURA A TELA FORA DO GUARDADO. O portal de um dialogo mora no
 * `<body>`, fora da moldura, e a `<Activity>` nao o esconde: guardar a tela com
 * ele aberto deixaria o dialogo pintado e clicavel sobre a tela seguinte. O
 * painel pergunta `hasOpenSectionLayer()` no gesto de sair.
 */
const { JSDOM } = createRequire(import.meta.url)("jsdom");

function bodyWith(html) {
  return new JSDOM(`<!doctype html><html><body><div id="root"></div>${html}</body></html>`)
    .window.document;
}

test("camada da tela aberta no body impede guardar; casca e extensao nao", () => {
  assert.equal(hasOpenSectionLayer(bodyWith("")), false);
  // Camadas da casca: avisos, alerta da loja, paleta, ajuda.
  assert.equal(
    hasOpenSectionLayer(
      bodyWith(
        '<div class="ros-toast-viewport" data-ui-version="2" data-ui-scope="portal"></div>' +
          '<div class="sfr-degraded" data-ui-version="2" data-ui-scope="portal"></div>' +
          '<div class="cmdp-root" data-ui-version="2" data-ui-scope="portal"></div>' +
          '<div class="help-drawer-backdrop" data-ui-scope="portal"></div>',
      ),
    ),
    false,
  );
  // O no que uma extensao do navegador pendura no body nao e do painel.
  assert.equal(hasOpenSectionLayer(bodyWith('<div id="ext-overlay"></div><grammarly-x></grammarly-x>')), false);
  // Dialogo de Entregas, gaveta do historico da Cozinha, quiosque.
  for (const layer of [
    '<div class="rd-modal-backdrop" data-ui-version="2" data-ui-scope="portal"></div>',
    '<div class="kds-drawer-backdrop" data-ui-version="2"></div>',
    '<div class="kds-kiosk-takeover" data-ui-version="2" data-ui-scope="portal"></div>',
  ]) {
    assert.equal(hasOpenSectionLayer(bodyWith(layer)), true, layer);
  }
  assert.equal(hasOpenSectionLayer({}), false, "sem documento: nada a guardar");
});

/** O fim da tag de abertura que comeca em `start` (pula `{...}` e aspas). */
function openingTagEnd(source, start) {
  let depth = 0;
  let quote = null;
  for (let index = start; index < source.length; index += 1) {
    const char = source[index];
    if (quote) {
      if (char === quote && source[index - 1] !== "\\") quote = null;
    } else if (char === '"' || char === "'" || char === "`") {
      quote = char;
    } else if (char === "{") {
      depth += 1;
    } else if (char === "}") {
      depth -= 1;
    } else if (char === ">" && depth === 0) {
      return index;
    }
  }
  return -1;
}

test("toda raiz de portal declara o escopo do painel (e a regra acima a enxerga)", () => {
  const srcRoot = fileURLToPath(new URL("../", import.meta.url));
  const files = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (/\.tsx$/.test(entry.name)) files.push(path);
    }
  };
  walk(srcRoot);
  let portals = 0;
  for (const file of files) {
    const source = readFileSync(file, "utf8");
    // Um portal cuja raiz nao e JSX escrito ali (uma variavel) escaparia da
    // varredura: entao nao pode existir.
    assert.equal(
      [...source.matchAll(/createPortal\(\s*</g)].length,
      [...source.matchAll(/\bcreatePortal\((?!\s*\))/g)].length,
      `${relative(srcRoot, file)}: createPortal com raiz fora do JSX nao e varrivel`,
    );
    for (const match of source.matchAll(/createPortal\(\s*</g)) {
      portals += 1;
      const tagStart = match.index + match[0].length - 1;
      const tag = source.slice(tagStart, openingTagEnd(source, tagStart) + 1);
      assert.match(
        tag,
        /data-ui-version=|data-ui-scope="portal"/,
        `${relative(srcRoot, file)}: a raiz do portal precisa de data-ui-version ou data-ui-scope="portal" (lib/section-keep-alive.js)`,
      );
    }
  }
  assert.ok(portals >= 20, `achou so ${portals} portais: a varredura quebrou`);
});

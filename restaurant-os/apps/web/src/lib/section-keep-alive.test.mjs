import assert from "node:assert/strict";
import test from "node:test";
import {
  EMPTY_KEPT_SECTIONS,
  KEEP_ALIVE_LIMIT,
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
  assert.equal(KEEP_ALIVE_LIMIT, 4);
  const state = visitAll(["overview", "orders", "floor", "kitchen", "orders", "delivery"]);
  // overview foi a menos recente quando delivery entrou como quinta.
  assert.deepEqual(state.order, ["orders", "floor", "kitchen", "delivery"]);
  assert.deepEqual(state.recency, ["delivery", "orders", "kitchen", "floor"]);
  const one = visitAll(["orders", "floor"], { limit: 1 });
  assert.deepEqual(one.order, ["floor"]);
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

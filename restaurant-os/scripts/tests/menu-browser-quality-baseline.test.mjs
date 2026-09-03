import assert from "node:assert/strict";
import test from "node:test";

import { mergeBaselineEntries } from "../check-menu-browser-quality.mjs";

/*
 * A regravacao da baseline da loja (`--update-baseline`) e a comparacao
 * precisam concordar sobre o que e "intencionalmente externo". Achado de
 * 03/09/2026: a regravacao do perfil beta apagava as oito entradas dos
 * percursos condicionais (entrega, Pix e cartao no link) que ela nunca mede,
 * e o perfil de pagamento online do CI cairia no PR seguinte.
 */
const isRequested = (journeyId) =>
  ({ "delivery-simple": false, "pix-online": false })[journeyId] ?? true;

const existing = {
  "mobile:pickup-simple": { numbers: { steps: 9 } },
  "desktop:pickup-simple": { numbers: { steps: 8 } },
  "mobile:delivery-simple": { numbers: { steps: 14 } },
  "mobile:pix-online": { numbers: { steps: 10 } },
  "mobile:percurso-que-nao-existe-mais": { numbers: { steps: 1 } },
};

test("rodada completa: substitui o medido, preserva o condicional nao pedido, apaga o obsoleto", () => {
  const measured = new Map([
    ["mobile:pickup-simple", { numbers: { steps: 10 } }],
    ["desktop:pickup-simple", { numbers: { steps: 8 } }],
  ]);
  const merged = mergeBaselineEntries(existing, measured, {
    scoped: false,
    isRequested,
  });
  assert.deepEqual(merged, {
    "mobile:delivery-simple": { numbers: { steps: 14 } },
    "mobile:pix-online": { numbers: { steps: 10 } },
    "mobile:pickup-simple": { numbers: { steps: 10 } },
    "desktop:pickup-simple": { numbers: { steps: 8 } },
  });
});

test("rodada com filtro: tudo o que nao foi medido fica, inclusive o obsoleto", () => {
  const measured = new Map([
    ["mobile:pickup-simple", { numbers: { steps: 10 } }],
  ]);
  const merged = mergeBaselineEntries(existing, measured, {
    scoped: true,
    isRequested,
  });
  assert.deepEqual(Object.keys(merged).sort(), Object.keys(existing).sort());
  assert.equal(merged["mobile:pickup-simple"].numbers.steps, 10);
});

test("percurso condicional PEDIDO nesta rodada e regravado, nao preservado", () => {
  const measured = new Map([["mobile:pix-online", { numbers: { steps: 11 } }]]);
  const merged = mergeBaselineEntries(existing, measured, {
    scoped: false,
    isRequested: (journeyId) => journeyId !== "delivery-simple",
  });
  assert.equal(merged["mobile:pix-online"].numbers.steps, 11);
  assert.equal(merged["mobile:delivery-simple"].numbers.steps, 14);
  assert.equal(merged["mobile:percurso-que-nao-existe-mais"], undefined);
});

test("baseline vazia: so o medido", () => {
  const measured = new Map([["mobile:pickup-simple", { numbers: {} }]]);
  assert.deepEqual(
    mergeBaselineEntries({}, measured, { scoped: false, isRequested }),
    { "mobile:pickup-simple": { numbers: {} } },
  );
});

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { registerTsxHooks } from "./testing/mount-tsx.mjs";

registerTsxHooks();

/*
 * A CENTRAL DAS OCORRENCIAS NAO VIAJA NA ABERTURA DE `/app/delivery`
 * (Entregas V3 4.8).
 *
 * A rota mediu 397,58 KiB de 400 na base do 4.8, e o teto nunca sobe. O que
 * a Central ganha aqui (o cartao com as ocorrencias, o painel, o cliente das
 * rotas do 4.5 e o texto delas) chega so por `import()`. O gate de peso
 * (`check-web-bundle-budget.mjs`, `LAZY_ONLY_BY_SECTION`) cobra o mesmo pelos
 * chunks CONSTRUIDOS; aqui a pergunta e feita a FONTE, para a falha dizer o
 * arquivo e a linha.
 */

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const routes = read("../components/delivery/RoutesDeliveries.tsx");
const inspector = read("../components/delivery/RunInspector.tsx");
const card = read("../components/delivery/RunCard.tsx");

const staticImports = (source) =>
  [...source.matchAll(/^import\s+(?!type\b)[^;]*?from\s+"([^"]+)";/gms)].map(
    (match) => match[1],
  );

const exportedNames = (source) =>
  [
    ...source.matchAll(
      /^export\s+(?:const|function|type|interface)\s+([A-Za-z0-9_]+)/gm,
    ),
  ]
    .map((match) => match[1])
    .sort();

test("4.8a: o recolhimento se divide — a rota fica so com o estado, a chave e a leitura das respostas", () => {
  const route = read("../components/delivery/run-collect.ts");
  assert.deepEqual(exportedNames(route), [
    "CollectFailure",
    "CollectShownBase",
    "IDLE_COLLECT_STATE",
    "RunCollectUiState",
    "collectBaseChanged",
    "collectFailure",
    "createRunCollectAttempts",
  ]);
  const view = read("../components/delivery/run-collect-view.ts");
  for (const name of [
    "paymentMethodText",
    "resolutionsReady",
    "projectedExpectedCashCents",
    "buildCollectBody",
    "runCodeOf",
    "runPhaseLabel",
    "collectCta",
  ])
    assert.ok(exportedNames(view).includes(name), `run-collect-view exporta ${name}`);
  // A rota nunca importa a parte do cartao; o cartao e o inspetor, so ela.
  assert.ok(
    !staticImports(routes).includes("./run-collect-view"),
    "RoutesDeliveries importa run-collect-view",
  );
  assert.ok(staticImports(card).includes("./run-collect-view"));
  assert.ok(staticImports(inspector).includes("./run-collect-view"));
  assert.ok(
    !staticImports(card).includes("./run-collect") &&
      !staticImports(inspector).includes("./run-collect"),
    "cartao e inspetor so pegam TIPOS do modulo da rota",
  );
});

test("4.8a: o gate de peso cobra o modulo do cartao fora do fecho estatico da rota", () => {
  const gate = read("../../../../scripts/check-web-bundle-budget.mjs");
  const lazyOnly = gate.slice(
    gate.indexOf("const LAZY_ONLY_BY_SECTION"),
    gate.indexOf("});", gate.indexOf("const LAZY_ONLY_BY_SECTION")),
  );
  assert.match(lazyOnly, /"run-collect-view-"/);
});

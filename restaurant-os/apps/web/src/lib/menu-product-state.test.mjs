import assert from "node:assert/strict";
import test from "node:test";
import {
  indexModifierGroups,
  marginPercentOf,
  resolveProductState,
  summarizeCatalog,
} from "./menu-product-state.js";

/** Produto saudável. Cada teste estraga UMA coisa a partir daqui. */
function product(overrides = {}) {
  return {
    id: "p1",
    name: "Bife ancho",
    sku: "BIF-001",
    type: "SIMPLE",
    categoryId: "cat1",
    category: { id: "cat1", name: "Carnes", isActive: true },
    kitchenStationId: "st1",
    imageUrl: "https://exemplo/bife.jpg",
    priceCents: 8900,
    costCents: 3560,
    preparationTimeMinutes: 18,
    isActive: true,
    isAvailable: true,
    modifierGroups: [],
    ...overrides,
  };
}

const activeStation = { id: "st1", name: "Grelha", isActive: true };

function state(overrides = {}, groups = [], station = activeStation) {
  return resolveProductState(
    product(overrides),
    indexModifierGroups(groups),
    station,
  );
}

test("produto completo vende e a frase diz isso sem badge", () => {
  const result = state();
  assert.equal(result.state, "SELLING");
  assert.equal(result.explanation.key, "menu.state.explain.selling");
  assert.equal(result.issues.length, 0);
});

// Os cinco bloqueios abaixo espelham `throw`s de orders.service.ts. Se algum
// deixar de bater com o servidor, a tela passa a mentir sobre o que vende.
test("sem estacao com estacao ativa na filial vende, e a frase diz para onde vai", () => {
  const result = state(
    { kitchenStationId: null, fallbackStation: { id: "st9", name: "Cozinha" } },
    [],
    null,
  );
  assert.equal(result.state, "SELLING");
  assert.equal(
    result.explanation.key,
    "menu.state.issue.stationDefault.explain",
  );
  assert.equal(result.explanation.params.name, "Cozinha");
  const issue = result.issues.find((item) => item.id === "station-default");
  assert.equal(issue.kind, "ATTENTION");
  assert.equal(issue.params.name, "Cozinha");
  assert.ok(!result.issues.some((item) => item.id === "no-station"));
});

test("a frase da padrao so assume a tela quando ela e a unica atencao", () => {
  const result = state(
    {
      kitchenStationId: null,
      fallbackStation: { id: "st9", name: "Cozinha" },
      preparationTimeMinutes: null,
      modifierGroups: [{ modifierGroup: { id: "g1" } }],
    },
    [
      {
        id: "g1",
        name: "Sabores",
        isActive: true,
        isRequired: true,
        minSelected: 2,
        modifiers: [{ id: "m1", name: "Calabresa", isActive: true }],
      },
    ],
    null,
  );
  assert.equal(result.state, "SELLING");
  assert.equal(
    result.explanation.key,
    "menu.state.explain.sellingWithAttention",
  );
});

test("filial sem nenhuma estacao ativa bloqueia: e o unico caso que o servidor recusa", () => {
  const result = state(
    { kitchenStationId: null, fallbackStation: null },
    [],
    null,
  );
  assert.equal(result.state, "BLOCKED");
  assert.ok(result.issues.some((issue) => issue.id === "no-station"));
});

test("servidor anterior (sem fallbackStation) recusa produto sem praca, entao bloqueia", () => {
  const result = state({ kitchenStationId: null }, [], null);
  assert.equal(result.state, "BLOCKED");
  assert.ok(result.issues.some((issue) => issue.id === "no-station"));
});

test("SERVICE nao precisa de estacao: nao passa pela cozinha", () => {
  const result = state({ type: "SERVICE", kitchenStationId: null }, [], null);
  assert.equal(result.state, "SELLING");
  assert.ok(!result.issues.some((issue) => issue.id === "no-station"));
});

test("estacao inativa bloqueia e a frase nomeia a estacao", () => {
  const result = state({}, [], { id: "st1", name: "Grelha", isActive: false });
  assert.equal(result.state, "BLOCKED");
  assert.equal(result.explanation.params.name, "Grelha");
});

test("categoria inativa bloqueia", () => {
  const result = state({
    category: { id: "cat1", name: "Carnes", isActive: false },
  });
  assert.equal(result.state, "BLOCKED");
  assert.ok(result.issues.some((issue) => issue.id === "category-inactive"));
});

test("grupo obrigatorio sem opcao ativa bloqueia", () => {
  const groups = [
    {
      id: "g1",
      name: "Escolha o ponto",
      isActive: true,
      isRequired: true,
      minSelected: 1,
      maxSelected: 1,
      modifiers: [
        { id: "m1", name: "Mal passado", isActive: false },
        { id: "m2", name: "Ao ponto", isActive: false },
      ],
    },
  ];
  const result = state(
    { modifierGroups: [{ modifierGroup: { id: "g1" } }] },
    groups,
  );
  assert.equal(result.state, "BLOCKED");
  assert.equal(result.explanation.params.name, "Escolha o ponto");
});

test("grupo INATIVO nao bloqueia: o servidor nao o valida", () => {
  const groups = [
    {
      id: "g1",
      name: "Escolha o ponto",
      isActive: false,
      isRequired: true,
      minSelected: 1,
      maxSelected: 1,
      modifiers: [],
    },
  ];
  const result = state(
    { modifierGroups: [{ modifierGroup: { id: "g1" } }] },
    groups,
  );
  assert.equal(result.state, "SELLING");
});

test("bloqueio vence pausa: despausar sozinho nao faria o item vender", () => {
  const result = state(
    { isAvailable: false, kitchenStationId: null, fallbackStation: null },
    [],
    null,
  );
  assert.equal(result.state, "BLOCKED");
});

test("sem estacao com padrao e pausado continua pausado: a pausa e o que trava", () => {
  const result = state(
    {
      isAvailable: false,
      kitchenStationId: null,
      fallbackStation: { id: "st9", name: "Cozinha" },
    },
    [],
    null,
  );
  assert.equal(result.state, "PAUSED");
});

test("pausado sem bloqueio permanece pausado", () => {
  const result = state({ isAvailable: false });
  assert.equal(result.state, "PAUSED");
  assert.equal(result.explanation.key, "menu.state.explain.paused");
});

test("um bloqueio explica o motivo; varios contam quantos", () => {
  const one = state({ kitchenStationId: null, fallbackStation: null }, [], null);
  assert.equal(one.explanation.key, "menu.state.issue.noStation.explain");

  const many = state(
    { isActive: false, kitchenStationId: null, fallbackStation: null },
    [],
    null,
  );
  assert.equal(many.explanation.key, "menu.state.explain.blockedMany");
  assert.equal(many.explanation.params.count, 2);
});

// O ponto do redesign: "sem categoria" nao e erro nem sucesso.
test("sem categoria e organizacao, nao bloqueio — e o item continua vendendo", () => {
  const result = state({ categoryId: null, category: null });
  assert.equal(result.state, "SELLING");
  const issue = result.issues.find((entry) => entry.id === "no-category");
  assert.equal(issue.kind, "POLISH");
});

test("grupo com menos opcoes do que o minimo e atencao, nao bloqueio", () => {
  const groups = [
    {
      id: "g1",
      name: "Acompanhamentos",
      isActive: true,
      isRequired: true,
      minSelected: 3,
      maxSelected: 3,
      modifiers: [{ id: "m1", name: "Fritas", isActive: true }],
    },
  ];
  const result = state(
    { modifierGroups: [{ modifierGroup: { id: "g1" } }] },
    groups,
  );
  assert.equal(result.state, "SELLING");
  const issue = result.issues.find((entry) => entry.id.startsWith("group-short"));
  assert.equal(issue.kind, "ATTENTION");
  assert.equal(issue.params.available, 1);
});

test("margem some quando o custo nao foi informado", () => {
  assert.equal(marginPercentOf(product({ costCents: 0 })), null);
  assert.equal(marginPercentOf(product({ priceCents: 0 })), null);
  assert.equal(
    Math.round(marginPercentOf(product({ priceCents: 100, costCents: 40 }))),
    60,
  );
});

// RED — DUAS RESPOSTAS NO MESMO CARD.
//
// `marginPercentOf` passou a usar `effectiveCostCents` (a autoridade unica do
// servidor), mas `resolveProductState` continuava emitindo o aviso "sem custo
// cadastrado" a partir de `costCents` cru — e e a MESMA funcao que chama
// `marginPercentOf` para montar o objeto de retorno. Um prato com ficha tecnica
// completa e custo manual zerado saia com margem preenchida E com o aviso de
// que nao ha custo, lado a lado, no mesmo card.
test("prato com custo pela receita nao exibe aviso de custo ausente", () => {
  const result = state({ costCents: 0, effectiveCostCents: 3560 });
  assert.ok(!result.issues.some((issue) => issue.id === "no-cost"));
  assert.equal(Math.round(result.marginPercent), 60);
});

test("custo ausente em TODOS os degraus continua avisando, e sem margem", () => {
  const result = state({ costCents: 0, effectiveCostCents: null });
  assert.ok(result.issues.some((issue) => issue.id === "no-cost"));
  assert.equal(result.marginPercent, null);
});

// Servidor antigo (deploy em duas fases) nao manda `effectiveCostCents`: o
// fallback para `costCents` vale para o aviso E para a margem, juntos.
test("servidor sem effectiveCostCents cai para costCents nos DOIS pontos", () => {
  const semCampo = state({ costCents: 3560 });
  assert.ok(!semCampo.issues.some((issue) => issue.id === "no-cost"));
  assert.equal(Math.round(semCampo.marginPercent), 60);

  const zerado = state({ costCents: 0 });
  assert.ok(zerado.issues.some((issue) => issue.id === "no-cost"));
  assert.equal(zerado.marginPercent, null);
});

test("faixa de saude conta produtos, nao reparos", () => {
  // Este item tem QUATRO pendencias de organizacao e deve contar UMA vez.
  const messy = state({
    categoryId: null,
    category: null,
    costCents: 0,
    imageUrl: null,
    sku: null,
  });
  const healthy = state();
  const blocked = state({ kitchenStationId: null }, [], null);

  const health = summarizeCatalog(
    new Map([
      ["a", messy],
      ["b", healthy],
      ["c", blocked],
    ]),
  );

  assert.equal(health.total, 3);
  assert.equal(health.selling, 2);
  assert.equal(health.blocked, 1);
  // O item bagunçado tem QUATRO pendências de organização e entra na conta uma
  // única vez. A faixa mede quantos produtos precisam de mão, não quantos
  // reparos existem — somar reparos faria "2 melhorias" virar "8" e a faixa
  // deixaria de ser legível de relance.
  assert.equal(messy.issues.filter((issue) => issue.kind === "POLISH").length, 4);
  assert.equal(health.polish, 1);
});

test("conta verificacoes aplicaveis, nao um denominador fixo", () => {
  // Produto saudavel: isActive, categoria ativa, exige estacao, estacao ativa,
  // tempo de preparo, + 4 de organizacao = 9 regras, todas passando.
  const healthy = state();
  assert.equal(healthy.issues.length, 0);
  assert.equal(healthy.checksPassed, 9);

  // SERVICE nao passa pela cozinha: as regras de estacao e de tempo de preparo
  // nem chegam a rodar, entao o denominador encolhe em vez de mentir.
  const service = state({ type: "SERVICE", kitchenStationId: null }, [], null);
  assert.equal(service.checksPassed, 6);
});

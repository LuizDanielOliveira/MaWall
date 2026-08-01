import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  CATALOG_PLAN_TTL_MS,
  canPublishCatalog,
  catalogReviewRows,
  countHousePricedChanges,
  countPublicationFailures,
  hasCatalogChanges,
  hasImageWarning,
  isCatalogPlanExpired,
  isFailedPublicationOutcome,
  isPublishedOutcome,
  itemModifierSummary,
  itemPhotoGoesUp,
  providerSupportsCatalogPublication,
  publishedPriceCents,
} from "./catalog-publication-ui.js";

/** Item do plano com os campos que o servidor devolve, sobrescrevendo o caso. */
function item(overrides = {}) {
  return {
    action: "UPDATE",
    localProductId: "product-1",
    externalCode: "product-1",
    partnerItemId: "partner-1",
    name: "Item",
    description: null,
    priceCents: 1000,
    priceSource: "CHANNEL",
    status: "AVAILABLE",
    localCategoryId: "category-1",
    categoryName: "Categoria",
    priceDeltaCents: 0,
    optionGroups: [],
    imageUrl: null,
    ...overrides,
  };
}

/**
 * Grupo de complementos NA FORMA DO FIO (`ItemPlan.optionGroups` do servidor):
 * o fixture espelha o payload real de proposito — os testes antigos alimentavam
 * contagens prontas que o servidor nunca enviou, e o selo morto passou verde.
 */
function optionGroup(optionCount, over = {}) {
  return {
    localGroupId: "group-1",
    name: "Adicionais",
    min: 0,
    max: 3,
    sequence: 0,
    options: Array.from({ length: optionCount }, (_, index) => ({
      localModifierId: `mod-${index + 1}`,
      name: `Opcao ${index + 1}`,
      priceCents: 100 * index,
      sequence: index,
    })),
    ...over,
  };
}

/**
 * ENVELOPE do preview como o servidor devolve: o plano fica ANINHADO em
 * `plan`, e `planFingerprint`/`publishable` moram na raiz. O fixture espelha o
 * servico de proposito — a tela ja quebrou uma vez por ler a forma achatada.
 */
function plan(overrides = {}) {
  const items = overrides.items ?? [item({ priceDeltaCents: 500 })];
  return {
    connection: {
      publicId: "conn-abc",
      provider: "ifood",
      displayName: "iFood Centro",
      status: "ACTIVE",
      adapterVersion: 1,
    },
    catalogId: "catalog-1",
    plan: {
      categories: [],
      orphans: [],
      blockers: [],
      warnings: [],
      ...(overrides.plan ?? {}),
      items,
      preview: {
        categoriesToCreate: 0,
        itemsToCreate: 0,
        itemsToUpdate: 1,
        itemsUnchanged: 0,
        itemsPublishedPaused: 0,
        priceIncreases: 1,
        priceDecreases: 0,
        largestPriceSwingCents: 0,
        orphans: 0,
        ...(overrides.preview ?? {}),
      },
    },
    categoriesToCreate: [],
    planFingerprint: "a".repeat(64),
    readAt: "2026-07-29T12:00:00.000Z",
    connectionBlockers: [],
    itemsOverCap: 0,
    publishable: true,
    ...(overrides.root ?? {}),
  };
}

/** Gate satisfeito: cada teste abaixo derruba UMA clausula por vez. */
const validGate = {
  publicId: "conn-abc",
  confirm: "conn-abc",
  reason: "Alinhando o cardapio do delivery com o salao",
  houseAcknowledged: true,
  swingAcknowledged: true,
};

test("only providers with a real catalog writer offer publication", () => {
  assert.equal(providerSupportsCatalogPublication("ifood"), true);
  assert.equal(providerSupportsCatalogPublication("csv-br-pos"), false);
  assert.equal(providerSupportsCatalogPublication("nuvem-fiscal"), false);
  assert.equal(providerSupportsCatalogPublication("fixture-br-pos"), false);
  assert.equal(providerSupportsCatalogPublication("keeta"), false);
});

/**
 * O plano so devolve a diferenca. Sem derivar o preco anterior a revisao diria
 * "vai ficar R$ 32,00" sem dizer que hoje esta R$ 45,00 — que e justamente o
 * numero que impede publicar uma queda por engano.
 */
test("derives the currently published price from the delta, in whole cents", () => {
  assert.equal(publishedPriceCents(item({ priceCents: 3200, priceDeltaCents: -1300 })), 4500);
  assert.equal(publishedPriceCents(item({ priceCents: 3200, priceDeltaCents: 0 })), 3200);
  // CREATE nao tem preco anterior: `null` e diferente de zero de proposito.
  assert.equal(publishedPriceCents(item({ action: "CREATE", priceDeltaCents: null })), null);
});

test("counts house-priced items only among the ones this publication rewrites", () => {
  const items = [
    item({ action: "CREATE", priceSource: "HOUSE", priceDeltaCents: null }),
    item({ action: "UPDATE", priceSource: "HOUSE", priceDeltaCents: 200 }),
    item({ action: "UPDATE", priceSource: "CHANNEL", priceDeltaCents: 200 }),
    // UNCHANGED nao sera reescrito: inflar o aviso com o cardapio inteiro
    // ensina o operador a ignorar o aviso.
    item({ action: "UNCHANGED", priceSource: "HOUSE", priceDeltaCents: 0 }),
  ];
  assert.equal(countHousePricedChanges(items), 2);
  assert.equal(countHousePricedChanges([]), 0);
  assert.equal(countHousePricedChanges(undefined), 0);
});

test("reports whether anything changes at all", () => {
  assert.equal(hasCatalogChanges([item({ action: "UNCHANGED" })]), false);
  assert.equal(hasCatalogChanges([item({ action: "UNCHANGED" }), item()]), true);
  assert.equal(hasCatalogChanges([]), false);
});

/**
 * A ordem e a defesa contra "confirmei sem ver": o item de maior variacao de
 * preco nunca pode ficar abaixo da dobra, e as linhas sem risco nenhum nao
 * podem empurrar as com risco para fora da tela.
 */
test("ranks the review by what can cost money first", () => {
  const rows = catalogReviewRows([
    item({ name: "Sem mudanca", action: "UNCHANGED", priceDeltaCents: 0 }),
    item({ name: "So o nome", priceDeltaCents: 0 }),
    item({ name: "Novo", action: "CREATE", priceDeltaCents: null }),
    item({ name: "Sobe pouco", priceDeltaCents: 150 }),
    item({ name: "Cai muito", priceDeltaCents: -900 }),
  ]);
  assert.deepEqual(
    rows.map((row) => row.item.name),
    ["Cai muito", "Sobe pouco", "Novo", "So o nome"],
  );
  assert.deepEqual(
    rows.map((row) => row.direction),
    ["down", "up", "flat", "flat"],
  );

  const withUnchanged = catalogReviewRows(
    [item({ name: "Sem mudanca", action: "UNCHANGED" }), item({ name: "Cai", priceDeltaCents: -100 })],
    { includeUnchanged: true },
  );
  assert.deepEqual(
    withUnchanged.map((row) => row.item.name),
    ["Cai", "Sem mudanca"],
  );
});

/**
 * O selo de complementos e por EXCECAO: o caso comum (item sem grupo) nao pode
 * ganhar ruido, senao o operador aprende a ignorar o selo justamente no item
 * que tem escolhas — onde o preco final do pedido muda no parceiro.
 */
test("summarizes modifiers from the REAL wire shape (optionGroups array)", () => {
  // As contagens sao derivadas de `optionGroups`, o campo que o servidor
  // envia de verdade. A versao anterior lia optionGroupsCount/optionsCount —
  // campos que nunca existiram no payload — e o selo ficou morto com a suite
  // toda verde.
  assert.deepEqual(
    itemModifierSummary(
      item({
        optionGroups: [
          optionGroup(2),
          optionGroup(4, { localGroupId: "group-2", sequence: 1 }),
        ],
      }),
    ),
    { groups: 2, options: 6 },
  );
  // Sem grupo subindo, sem selo.
  assert.equal(itemModifierSummary(item()), null);
  // Grupo sem opcao NAO deveria chegar do servidor; se chegar, "2 grupos ·
  // 0 opcoes" seria mentira dupla — sem opcao, sem selo.
  assert.equal(
    itemModifierSummary(
      item({ optionGroups: [optionGroup(0), optionGroup(0)] }),
    ),
    null,
  );
  // Payload fora de forma (campo ausente) conta como vazio — a revisao omite
  // o selo em vez de quebrar a tela.
  const { optionGroups, ...legacy } = item();
  assert.equal(itemModifierSummary(legacy), null);
  assert.equal(itemModifierSummary(undefined), null);
});

test("review rows carry the modifier and photo badges decided by the pure module", () => {
  // A linha ja chega pronta ao JSX: regra de exibicao reimplementada no
  // componente divergiria deste teste sem sintoma visual.
  const rows = catalogReviewRows([
    item({
      name: "Com escolhas",
      optionGroups: [optionGroup(5)],
      imageUrl: "https://fotos.local/pizza.png",
    }),
    item({ name: "Sem escolhas" }),
  ]);
  assert.deepEqual(
    rows.map((row) => [row.item.name, row.modifiers, row.photo]),
    [
      ["Com escolhas", { groups: 1, options: 5 }, true],
      ["Sem escolhas", null, false],
    ],
  );
});

test("the photo badge reads the wire field imageUrl, never an invented boolean", () => {
  // `hasImage` nunca chegou do fio; o campo real do plano e `imageUrl`.
  assert.equal(itemPhotoGoesUp(item({ imageUrl: "https://f.local/a.png" })), true);
  assert.equal(itemPhotoGoesUp(item({ imageUrl: null })), false);
  // String vazia nao e foto: o PUT nao teria o que subir.
  assert.equal(itemPhotoGoesUp(item({ imageUrl: "" })), false);
  assert.equal(itemPhotoGoesUp({}), false);
  assert.equal(itemPhotoGoesUp(undefined), false);
});

/**
 * Foto e acessorio, preco e essencial: o upload que falha NAO derruba o item.
 * O aviso existe para o operador saber que a vitrine ficou sem a foto nova —
 * sem ele, ninguem descobre ate abrir o app do parceiro.
 */
test("an image warning reads the SERVER field photoWarning, with actual text", () => {
  // O campo do fio e `photoWarning` (PublishedItemResult). O apelido
  // `imageWarning` que o cliente inventou nunca existia em runtime, e o aviso
  // de foto jamais renderizou — com a suite verde.
  assert.equal(hasImageWarning({ photoWarning: "upload recusado: 400" }), true);
  assert.equal(hasImageWarning({ photoWarning: null }), false);
  // String vazia seria uma faixa amarela muda na tela.
  assert.equal(hasImageWarning({ photoWarning: "" }), false);
  // O nome antigo NAO conta: aceitar os dois esconderia uma regressao de
  // contrato no servidor.
  assert.equal(hasImageWarning({ imageWarning: "upload recusado: 400" }), false);
  assert.equal(hasImageWarning({}), false);
  assert.equal(hasImageWarning(undefined), false);
});

test("keeps the ordering stable for the same plan", () => {
  const items = [
    item({ name: "Beta", priceDeltaCents: 100 }),
    item({ name: "Alfa", priceDeltaCents: 100 }),
  ];
  assert.deepEqual(
    catalogReviewRows(items).map((row) => row.item.name),
    ["Alfa", "Beta"],
  );
  assert.deepEqual(
    catalogReviewRows([...items].reverse()).map((row) => row.item.name),
    ["Alfa", "Beta"],
  );
});

test("releases the publish button only with a complete, reviewed gate", () => {
  assert.equal(canPublishCatalog({ ...validGate, plan: plan() }), true);
});

test("refuses to publish what the server would refuse anyway", () => {
  // O `confirm` tem que ser exatamente o publicId — o servidor recusa com 400.
  assert.equal(
    canPublishCatalog({ ...validGate, plan: plan(), confirm: "conn-ab" }),
    false,
  );
  assert.equal(canPublishCatalog({ ...validGate, plan: plan(), confirm: "" }), false);
  // publicId ausente nao pode virar "confirm vazio confere com publicId vazio".
  assert.equal(
    canPublishCatalog({ ...validGate, plan: plan(), publicId: "", confirm: "" }),
    false,
  );

  // Justificativa: 12..500 caracteres uteis, igual ao servidor.
  assert.equal(
    canPublishCatalog({ ...validGate, plan: plan(), reason: "a".repeat(11) }),
    false,
  );
  assert.equal(
    canPublishCatalog({ ...validGate, plan: plan(), reason: "a".repeat(12) }),
    true,
  );
  assert.equal(
    canPublishCatalog({ ...validGate, plan: plan(), reason: `   ${"a".repeat(11)}   ` }),
    false,
  );
  assert.equal(
    canPublishCatalog({ ...validGate, plan: plan(), reason: "a".repeat(500) }),
    true,
  );
  assert.equal(
    canPublishCatalog({ ...validGate, plan: plan(), reason: "a".repeat(501) }),
    false,
  );
});

test("never offers publication over an impossible or empty plan", () => {
  assert.equal(canPublishCatalog({ ...validGate, plan: null }), false);
  assert.equal(canPublishCatalog(), false);
  assert.equal(
    canPublishCatalog({
      ...validGate,
      plan: plan({
        plan: {
          blockers: [{ code: "INVALID_PRICE", name: "Batata Frita" }],
        },
        root: { publishable: false },
      }),
    }),
    false,
  );
  assert.equal(
    canPublishCatalog({
      ...validGate,
      plan: plan({ items: [item({ action: "UNCHANGED", priceDeltaCents: 0 })] }),
    }),
    false,
  );
  assert.equal(canPublishCatalog({ ...validGate, plan: plan(), pending: true }), false);
  assert.equal(canPublishCatalog({ ...validGate, plan: plan(), locked: true }), false);
  assert.equal(canPublishCatalog({ ...validGate, plan: plan(), expired: true }), false);
});

test("the gate is fail-closed on the server verdict and on the fingerprint", () => {
  // Sem `planFingerprint` valido o publish morre com 400 no DTO: liberar o
  // botao seria oferecer um clique que nao pode dar certo.
  assert.equal(
    canPublishCatalog({
      ...validGate,
      plan: plan({ root: { planFingerprint: "" } }),
    }),
    false,
  );
  assert.equal(
    canPublishCatalog({
      ...validGate,
      plan: plan({ root: { planFingerprint: "Z".repeat(64) } }),
    }),
    false,
  );
  // `publishable: false` cobre o que so o servidor sabe (blocker de conexao):
  // ausencia de veredito nunca vira permissao.
  assert.equal(
    canPublishCatalog({
      ...validGate,
      plan: plan({ root: { publishable: false } }),
    }),
    false,
  );
  // E um plano com blocker de cardapio nao libera nem que o veredito diga sim:
  // as duas trancas sao independentes de proposito.
  assert.equal(
    canPublishCatalog({
      ...validGate,
      plan: plan({
        plan: { blockers: [{ code: "MISSING_CATEGORY", name: "Suco" }] },
      }),
    }),
    false,
  );
});

test("publishing requires the menu authority, not just screen access", () => {
  // O servidor recusa com 403 de qualquer forma; sem o gate a tela deixaria o
  // operador percorrer o ritual inteiro para descobrir a recusa no fim.
  assert.equal(
    canPublishCatalog({ ...validGate, plan: plan(), allowed: false }),
    false,
  );
  assert.equal(
    canPublishCatalog({ ...validGate, plan: plan(), allowed: true }),
    true,
  );
});

/**
 * O reconhecimento de preco da casa e o unico anteparo contra publicar o preco
 * do salao num canal que retem comissao. Enquanto `ProductChannelPrice` nao for
 * escrito por ninguem, este e o caso de 100% dos itens.
 */
test("requires the house-price acknowledgement exactly when house prices would go up", () => {
  const housePlan = plan({
    items: [item({ priceSource: "HOUSE", priceDeltaCents: 300 })],
  });
  assert.equal(
    canPublishCatalog({ ...validGate, plan: housePlan, houseAcknowledged: false }),
    false,
  );
  assert.equal(
    canPublishCatalog({ ...validGate, plan: housePlan, houseAcknowledged: true }),
    true,
  );

  // Sem preco da casa no lote, o checkbox nao existe e nao pode travar nada.
  const channelPlan = plan({
    items: [item({ priceSource: "CHANNEL", priceDeltaCents: 300 })],
  });
  assert.equal(
    canPublishCatalog({ ...validGate, plan: channelPlan, houseAcknowledged: false }),
    true,
  );
});

test("requires the price-swing acknowledgement exactly when some price moves", () => {
  const swingPlan = plan({ preview: { largestPriceSwingCents: 900 } });
  assert.equal(
    canPublishCatalog({ ...validGate, plan: swingPlan, swingAcknowledged: false }),
    false,
  );
  assert.equal(
    canPublishCatalog({ ...validGate, plan: swingPlan, swingAcknowledged: true }),
    true,
  );

  const noSwing = plan({
    items: [item({ action: "CREATE", priceDeltaCents: null })],
    preview: { largestPriceSwingCents: 0 },
  });
  assert.equal(
    canPublishCatalog({ ...validGate, plan: noSwing, swingAcknowledged: false }),
    true,
  );
});

/**
 * A leitura e ao vivo. Um plano velho descreve uma loja que talvez nao exista
 * mais, e confirmar sobre ele e confirmar numeros inventados.
 */
test("expires the plan instead of trusting an old live reading", () => {
  const readAt = Date.parse("2026-07-29T12:00:00.000Z");
  assert.equal(isCatalogPlanExpired(readAt, readAt), false);
  assert.equal(isCatalogPlanExpired(readAt, readAt + CATALOG_PLAN_TTL_MS), false);
  assert.equal(isCatalogPlanExpired(readAt, readAt + CATALOG_PLAN_TTL_MS + 1), true);
  assert.equal(isCatalogPlanExpired(null), true);
  assert.equal(isCatalogPlanExpired(0), true);
  assert.equal(isCatalogPlanExpired(Number.NaN), true);
});

test("speaks the SERVER outcome vocabulary and does not report skipped as published", () => {
  // O servidor emite PUBLISHED/UNCHANGED/REJECTED/RETRYABLE/UNKNOWN/SKIPPED.
  // A tela ja classificou 100% dos itens como falha uma vez por comparar
  // contra um "SUCCESS" que nunca chega.
  assert.equal(isPublishedOutcome("PUBLISHED"), true);
  assert.equal(isPublishedOutcome("SUCCESS"), false);
  assert.equal(isPublishedOutcome("SKIPPED"), false);
  assert.equal(isPublishedOutcome("RETRYABLE"), false);
  assert.equal(isPublishedOutcome("REJECTED"), false);
  assert.equal(isPublishedOutcome("UNKNOWN"), false);
  assert.equal(isPublishedOutcome("UNCHANGED"), false);
});

test("UNCHANGED is not a failure; everything else that did not publish is", () => {
  // Republicar um cardapio intacto nao pode parecer um desastre de N falhas —
  // e um SKIPPED contado como sucesso esconderia item fora do ar.
  assert.equal(isFailedPublicationOutcome("PUBLISHED"), false);
  assert.equal(isFailedPublicationOutcome("UNCHANGED"), false);
  assert.equal(isFailedPublicationOutcome("REJECTED"), true);
  assert.equal(isFailedPublicationOutcome("RETRYABLE"), true);
  assert.equal(isFailedPublicationOutcome("UNKNOWN"), true);
  assert.equal(isFailedPublicationOutcome("SKIPPED"), true);

  assert.equal(
    countPublicationFailures([
      { outcome: "PUBLISHED" },
      { outcome: "UNCHANGED" },
      { outcome: "REJECTED" },
      { outcome: "SKIPPED" },
    ]),
    2,
  );
  assert.equal(countPublicationFailures(undefined), 0);
});

const panel = readFileSync(
  new URL("../components/integrations/CatalogPublicationPanel.tsx", import.meta.url),
  "utf8",
);

/**
 * A leitura do plano custa um OAuth + 2 GETs na Merchant API do iFood. Se ela
 * usasse a raiz `["integrations"]` como as outras queries do centro, cada
 * `invalidate()` do pai (test, sync, reconcile, replay, pause, mapeamento)
 * refaria essa leitura — com 429 do parceiro como consequencia observavel.
 */
test("the plan query stays out of the invalidation blast radius of the parent", () => {
  assert.match(panel, /queryKey: \["integration-catalog-preview", connection\.publicId\]/);
  assert.doesNotMatch(panel, /queryKey: \["integrations"/);
  // E nunca le o catalogo do parceiro so por abrir a aba Integracoes.
  assert.match(panel, /enabled: opened/);
  assert.match(panel, /refetchOnWindowFocus: false/);
  assert.match(panel, /retry: false/);
});

/**
 * O gate mora no modulo puro. Reimplementar as clausulas no JSX faria a tela e
 * o teste divergirem sem ninguem notar — e o sintoma seria o botao liberando
 * antes da hora, que nao tem aparencia de bug.
 */
test("the panel delegates the gate and the ordering to the tested module", () => {
  assert.match(panel, /canPublishCatalog\(/);
  assert.match(panel, /catalogReviewRows\(/);
  assert.match(panel, /countHousePricedChanges\(/);
  assert.match(panel, /isCatalogPlanExpired\(/);
  assert.doesNotMatch(panel, /console\.(?:log|info|warn|error)/);
  // Nenhuma credencial passa por esta tela; ela nao pode nem mencionar segredo.
  assert.doesNotMatch(panel, /clientSecret|secretRef/);
});

/**
 * Orfaos NAO sao removidos. Sem esse aviso o operador supoe que publicar
 * sincroniza nos dois sentidos e vai caçar por que o item antigo continua
 * vendendo na loja.
 */
test("the panel states that orphans are kept, and shows failures item by item", () => {
  assert.match(panel, /publication\.orphans\.keepNotice/);
  assert.match(panel, /publication\.result\./);
  assert.match(panel, /publication\.items\.statusPaused/);
});

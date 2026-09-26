import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  CATALOG_ISSUE_TYPES,
  MAPPABLE_ISSUE_TYPES,
  canMapIssue,
  catalogIssueAction,
  catalogIssueEvidence,
  catalogIssueSeverity,
  catalogIssueTitle,
  isCatalogIssue,
} from "./catalog-drift-ui.js";

/**
 * Gate dos rotulos de conferencia de cardapio.
 *
 * O defeito que este arquivo existe para impedir nao e "a tela quebrou": e a
 * tela mostrando `CATALOG_PRICE_DRIFT` como titulo, `CRITICAL` como severidade
 * e nenhum botao — visivel, ocupando a fila, e inacionavel.
 */

function issue(overrides = {}) {
  return {
    id: "iss-1",
    issueKey: "catalog-reconciliation:if-1",
    issueType: "CATALOG_PRICE_DRIFT",
    severity: "CRITICAL",
    entityType: "PRODUCT",
    externalId: "if-1",
    localEntityType: null,
    localEntityId: null,
    status: "OPEN",
    firstSeenAt: "2026-08-29T10:00:00.000Z",
    lastSeenAt: "2026-08-29T11:00:00.000Z",
    resolvedAt: null,
    resolutionNote: null,
    expected: { priceCents: 3200, priceSource: "CHANNEL_PRICE", localProductName: "Xis Salada" },
    actual: { priceCents: 3000 },
    ...overrides,
  };
}

// ── O espelho do SERVIDOR ────────────────────────────────────────────────────

const serverSource = readFileSync(
  new URL(
    "../../../../services/api/src/integrations/catalog-reconciliation.ts",
    import.meta.url,
  ),
  "utf8",
);
const mapRouteSource = readFileSync(
  new URL(
    "../../../../services/api/src/integrations/integration-reconciliation.service.ts",
    import.meta.url,
  ),
  "utf8",
);

test("a tela conhece EXATAMENTE os tipos que o servidor produz", () => {
  // Um tipo novo no servidor sem rotulo aqui nasce mostrando a constante crua
  // ao operador — que e o defeito original, repetido.
  const declared = [
    ...serverSource.matchAll(/^\s*'(CATALOG_[A-Z_]+)',$/gm),
  ].map((match) => match[1]);
  assert.ok(declared.length >= 4, "nao consegui ler os tipos do servidor");
  assert.deepEqual([...CATALOG_ISSUE_TYPES].sort(), [...new Set(declared)].sort());
});

test("a lista de mapeaveis espelha a do servidor, sem inferencia", () => {
  // Inferir "tem entityType e externalId" ofereceria o botao para
  // CATALOG_PRICE_DRIFT, que tem os dois e cujo problema nao e mapeamento —
  // o operador levaria 400 depois de preencher o formulario inteiro.
  // A janela e o array literal que a rota compara, achado pelo tipo que so
  // existe nele — `indexOf("issueType: {")` cru pegaria outra consulta antes.
  const anchor = mapRouteSource.indexOf("'CATALOG_PARTNER_ONLY_ITEM',");
  assert.ok(anchor > 0, "a rota de mapeamento nao cita o tipo novo");
  const block = mapRouteSource.slice(anchor - 400, anchor + 100);
  for (const type of MAPPABLE_ISSUE_TYPES) {
    assert.ok(
      block.includes(`'${type}'`),
      `${type} nao esta na lista que a rota de mapeamento aceita`,
    );
  }
  assert.ok(
    MAPPABLE_ISSUE_TYPES.includes("CATALOG_PARTNER_ONLY_ITEM"),
    "o unico tipo acionavel do produtor novo nasceria sem botao",
  );
  assert.ok(
    !MAPPABLE_ISSUE_TYPES.includes("CATALOG_PRICE_DRIFT"),
    "divergencia de preco nao se resolve mapeando",
  );
});

// ── Titulo ───────────────────────────────────────────────────────────────────

test("o titulo NUNCA e o tipo cru", () => {
  assert.equal(catalogIssueTitle(issue()), "Xis Salada");
  assert.equal(
    catalogIssueTitle(issue({ expected: { productName: "Item do parceiro" } })),
    "Item do parceiro",
  );
  // Sem nome nenhum sobra o codigo do parceiro — feio, mas nao e a constante.
  assert.equal(catalogIssueTitle(issue({ expected: null })), "if-1");
  assert.equal(
    catalogIssueTitle(issue({ expected: null, externalId: null })),
    null,
  );
});

// ── Severidade: a assimetria da disponibilidade ──────────────────────────────

test("a severidade vem do SERVIDOR e nao do tipo", () => {
  /*
   * `CATALOG_AVAILABILITY_DRIFT` e critico ou aviso conforme o SENTIDO, e so o
   * servidor sabe o sentido. Derivar do tipo faria "esqueci de despausar la"
   * (venda perdida) gritar tao alto quanto "o parceiro esta vendendo o que nao
   * sai da cozinha" (pedido aceito e nao entregue).
   */
  const perigoso = issue({
    issueType: "CATALOG_AVAILABILITY_DRIFT",
    severity: "CRITICAL",
    expected: { sellable: false, isActive: true, isAvailable: false },
    actual: { sellable: true, status: "AVAILABLE" },
  });
  const inverso = issue({
    issueType: "CATALOG_AVAILABILITY_DRIFT",
    severity: "WARNING",
    expected: { sellable: true, isActive: true, isAvailable: true },
    actual: { sellable: false, status: "UNAVAILABLE" },
  });
  assert.equal(catalogIssueSeverity(perigoso), "CRITICAL");
  assert.equal(catalogIssueSeverity(inverso), "WARNING");

  // E a evidencia nomeia o sentido perigoso, para a tela poder dize-lo.
  assert.equal(
    catalogIssueEvidence(perigoso).partnerSellingWhatHouseCannot,
    true,
  );
  assert.equal(
    catalogIssueEvidence(inverso).partnerSellingWhatHouseCannot,
    false,
  );
});

test("tipo desconhecido nao grita no topo da fila", () => {
  assert.equal(catalogIssueSeverity(issue({ severity: "NOVIDADE" })), "WARNING");
});

// ── Evidencia ────────────────────────────────────────────────────────────────

test("preco: os dois lados, e a ORIGEM que muda a conduta", () => {
  const evidence = catalogIssueEvidence(issue());
  assert.equal(evidence.kind, "PRICE");
  assert.equal(evidence.expectedCents, 3200);
  assert.equal(evidence.actualCents, 3000);
  assert.equal(evidence.fromHousePrice, false);

  /*
   * A distincao que decide onde o operador vai clicar: quando o esperado E o
   * preco do salao, ninguem decidiu preco para o canal. Corrigir no parceiro
   * publicaria o preco do salao com a comissao dentro — a acao certa e decidir
   * o preco do canal.
   */
  const vazando = issue({
    expected: { priceCents: 3200, priceSource: "HOUSE_PRICE", localProductName: "Xis" },
  });
  assert.equal(catalogIssueEvidence(vazando).fromHousePrice, true);
  assert.equal(catalogIssueAction(vazando), "SET_CHANNEL_PRICE");
  assert.equal(catalogIssueAction(issue()), "REPUBLISH");
});

test("meia evidencia nao vira frase", () => {
  // "Agora custa R$ 30" sem o outro lado nao diz se subiu ou desceu.
  assert.equal(catalogIssueEvidence(issue({ actual: null })), null);
  assert.equal(
    catalogIssueEvidence(
      issue({ issueType: "CATALOG_NAME_DRIFT", expected: { name: "A" }, actual: {} }),
    ),
    null,
  );
});

test("nome: comparacao literal dos dois lados", () => {
  const evidence = catalogIssueEvidence(
    issue({
      issueType: "CATALOG_NAME_DRIFT",
      severity: "WARNING",
      expected: { name: "Xis Salada", localProductName: "Xis Salada" },
      actual: { name: "XIS SALADA (PROMO)" },
    }),
  );
  assert.deepEqual(evidence, {
    kind: "NAME",
    expectedName: "Xis Salada",
    actualName: "XIS SALADA (PROMO)",
  });
});

test("item so do parceiro: o que a tela precisa para o operador escolher", () => {
  const so = issue({
    issueType: "CATALOG_PARTNER_ONLY_ITEM",
    severity: "WARNING",
    expected: { localEntityType: "Product", productName: "Combo iFood" },
    actual: { priceCents: 4500, status: "AVAILABLE" },
  });
  assert.deepEqual(catalogIssueEvidence(so), {
    kind: "PARTNER_ONLY",
    partnerName: "Combo iFood",
    partnerPriceCents: 4500,
    partnerStatus: "AVAILABLE",
  });
  assert.equal(catalogIssueAction(so), "MAP");
});

// ── Botao ────────────────────────────────────────────────────────────────────

test("o botao de mapear exige os dois campos que a rota exige", () => {
  const base = { issueType: "CATALOG_PARTNER_ONLY_ITEM", entityType: "PRODUCT", externalId: "if-9" };
  assert.equal(canMapIssue(base), true);
  assert.equal(canMapIssue({ ...base, entityType: null }), false);
  assert.equal(canMapIssue({ ...base, externalId: null }), false);
  assert.equal(canMapIssue(null), false);
  // Os dois tipos antigos continuam mapeaveis — nada regrediu.
  assert.equal(canMapIssue({ ...base, issueType: "MAPPING_MISSING" }), true);
  assert.equal(canMapIssue({ ...base, issueType: "LOCAL_TARGET_MISSING" }), true);
  // E preco nunca.
  assert.equal(canMapIssue({ ...base, issueType: "CATALOG_PRICE_DRIFT" }), false);
});

test("isCatalogIssue separa os quatro do resto", () => {
  for (const type of CATALOG_ISSUE_TYPES) assert.equal(isCatalogIssue(type), true);
  assert.equal(isCatalogIssue("MAPPING_MISSING"), false);
  assert.equal(isCatalogIssue(undefined), false);
});

// ── O painel de verdade usa este modulo ──────────────────────────────────────

test("a lista de pendencias consome os rotulos em vez do tipo cru", () => {
  const source = readFileSync(
    new URL("../components/integrations/IntegrationManagementCenter.tsx", import.meta.url),
    "utf8",
  );
  assert.match(source, /catalogIssueTitle\(/, "o titulo ainda cai no tipo cru");
  assert.match(source, /catalogIssueEvidence\(/, "a evidencia nao chega na tela");
  assert.match(
    source,
    /canMapIssue\(/,
    "o botao de mapear precisa da lista que o servidor aceita",
  );
  assert.doesNotMatch(
    source,
    /issue\.issueType === "MAPPING_MISSING"/,
    "a condicao literal do botao deixaria CATALOG_PARTNER_ONLY_ITEM sem acao",
  );
});

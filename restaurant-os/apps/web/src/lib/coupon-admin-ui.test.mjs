import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";
import {
  COUPON_REFUSAL_CODES,
  COUPON_TYPES,
  couponBodyForType,
  couponExhausted,
  couponLedgerMismatch,
  couponLimitsToFirstPurchase,
  couponReachesSomeone,
  couponRefusalKey,
  couponStatusTone,
  couponValueField,
  couponWallState,
  normalizeCouponCode,
} from "./coupon-admin-ui.js";

/**
 * Gate da administracao de promocoes.
 *
 * A tela nasceu para rotas que existiam e ninguem chamava. O defeito mais caro
 * que ela pode ter nao e quebrar: e afirmar que o cliente vera um cupom que a
 * loja publica recusa em silencio.
 */

function coupon(overrides = {}) {
  return {
    id: "c-1",
    code: "BEMVINDO10",
    type: "PERCENT",
    active: true,
    percentOff: 10,
    amountOffCents: null,
    minSubtotalCents: 0,
    startsAt: null,
    endsAt: null,
    maxRedemptionsPerPhone: 1,
    appliesToPickup: true,
    appliesToDelivery: true,
    createdAt: "2026-08-01T10:00:00.000Z",
    updatedAt: "2026-08-01T10:00:00.000Z",
    status: "ACTIVE",
    usage: { redeemed: 0, cap: 0, remaining: null },
    ...overrides,
  };
}

// ── A PAREDE ─────────────────────────────────────────────────────────────────

test("a parede tem TRES estados, e o desconhecido nao mente para nenhum lado", () => {
  /*
   * Um `true` otimista enquanto a resposta nao chegou faria a tela afirmar,
   * por um instante, que o cliente ja ve o cupom — e essa e a mentira cara,
   * porque e a que o dono acredita e leva para o Instagram. Um `false`
   * otimista faria o aviso piscar em toda abertura e ensinaria a ignora-lo.
   */
  assert.equal(couponWallState(undefined), "UNKNOWN");
  assert.equal(couponWallState({}), "UNKNOWN");
  assert.equal(couponWallState({ capabilities: {} }), "UNKNOWN");
  assert.equal(couponWallState({ capabilities: { coupon: false } }), "BLOCKED");
  assert.equal(couponWallState({ capabilities: { coupon: true } }), "LIVE");
});

test("a tela DIZ a parede em vez de obedecer a ela", () => {
  // Cadastro segue liberado com a parede de pe: preparar promocao antes e
  // trabalho legitimo, e esconder a tela so faria o dono cadastrar por outro
  // caminho. O contrato e que o aviso EXISTA no componente.
  const source = readFileSync(
    new URL("../components/settings/CouponsBlock.tsx", import.meta.url),
    "utf8",
  );
  assert.match(source, /couponWallState\(/, "a tela precisa ler a parede");
  assert.match(
    source,
    /wall === "BLOCKED"/,
    "a tela precisa tratar o estado bloqueado explicitamente",
  );
  assert.match(
    source,
    /coupons\.wall\.blocked/,
    "falta a frase que avisa que o cliente ainda nao ve o cupom",
  );
});

// ── Codigo ───────────────────────────────────────────────────────────────────

test("a normalizacao e IGUAL a do servidor e a do cliente", () => {
  // Duas normalizacoes diferentes fariam a chave unica (tenant, filial, code)
  // significar duas promocoes.
  assert.equal(normalizeCouponCode("Bem Vindo 10"), "BEMVINDO10");
  assert.equal(normalizeCouponCode("promoção"), "PROMOCAO");
  assert.equal(normalizeCouponCode("  natal  50 "), "NATAL50");
  assert.equal(normalizeCouponCode(null), "");
  assert.equal(normalizeCouponCode("A".repeat(40)).length, 32);
});

// ── Tipo e valor ─────────────────────────────────────────────────────────────

test("cada tipo comporta UM campo de valor — e frete gratis, nenhum", () => {
  assert.equal(couponValueField("PERCENT"), "percentOff");
  assert.equal(couponValueField("FIXED"), "amountOffCents");
  assert.equal(couponValueField("FREE_SHIPPING"), null);
  assert.deepEqual([...COUPON_TYPES], ["PERCENT", "FIXED", "FREE_SHIPPING"]);
});

test("trocar o tipo LIMPA o valor do tipo antigo", () => {
  /*
   * Sem isto o rascunho manteria `percentOff` depois de virar FIXED, o servidor
   * recusaria com VALUE_NOT_FOR_TYPE e o dono veria um erro sobre um campo que
   * a tela nem mostra mais.
   */
  const body = couponBodyForType({
    code: "X",
    type: "FIXED",
    percentOff: 10,
    amountOffCents: 500,
  });
  assert.equal("percentOff" in body, false);
  assert.equal(body.amountOffCents, 500);

  const frete = couponBodyForType({
    code: "X",
    type: "FREE_SHIPPING",
    percentOff: 10,
    amountOffCents: 500,
  });
  assert.equal("percentOff" in frete, false);
  assert.equal("amountOffCents" in frete, false);
});

test("promocao que nao alcanca ninguem e barrada antes da rede", () => {
  // Os dois interruptores ficam lado a lado: o estado invalido esta a um
  // clique, e ir a rede para ouvir isso e uma viagem por nada.
  assert.equal(
    couponReachesSomeone({ appliesToPickup: false, appliesToDelivery: false }),
    false,
  );
  assert.equal(
    couponReachesSomeone({ appliesToPickup: true, appliesToDelivery: false }),
    true,
  );
  assert.equal(couponReachesSomeone(null), false);
});

test("a validacao de coerencia NAO e duplicada da do servidor", () => {
  // `refuseCouponDraft` e pura, mora no servidor e ja atravessa o HTTP com o
  // motivo. Uma copia aqui divergiria no dia em que alguem mudasse um teto num
  // lado so.
  const source = readFileSync(new URL("./coupon-admin-ui.js", import.meta.url), "utf8");
  assert.doesNotMatch(
    source,
    /PERCENT_OUT_OF_RANGE['"]\s*[,:]?\s*$[\s\S]{0,200}?percentOff\s*[<>]/m,
    "faixa de percentual reimplementada no cliente",
  );
  assert.doesNotMatch(source, /MAX_PUBLIC_ORDER_CENTS/, "teto de dinheiro duplicado");
});

// ── Recusas ──────────────────────────────────────────────────────────────────

test("cada motivo do servidor tem chave propria; 409 vira codigo em uso", () => {
  for (const code of COUPON_REFUSAL_CODES) {
    assert.equal(couponRefusalKey({ payload: { code } }), code);
  }
  // O conflito de codigo nao tem `code` proprio no servidor — so o status.
  assert.equal(couponRefusalKey({ status: 409 }), "CODE_TAKEN");
  assert.equal(couponRefusalKey({ payload: { code: "NOPE" } }), "unknown");
  assert.equal(couponRefusalKey(null), "unknown");
});

// ── Estado e consumo ─────────────────────────────────────────────────────────

test("o cupom esgotado por TETO nao pode aparecer so como Ativo", () => {
  /*
   * Nao existe estado EXHAUSTED no servidor de proposito. Mas sem este aviso o
   * cupom aparece "Ativo" com zero restantes e o dono passa a tarde
   * perguntando por que o cliente reclama que o codigo nao pega.
   */
  assert.equal(couponExhausted(coupon({ usage: { redeemed: 50, cap: 50, remaining: 0 } })), true);
  assert.equal(couponExhausted(coupon({ usage: { redeemed: 49, cap: 50, remaining: 1 } })), false);
  // Sem teto NUNCA esgota — `cap: 0` e "sem teto", nao "zero permitidos".
  assert.equal(couponExhausted(coupon({ usage: { redeemed: 900, cap: 0, remaining: null } })), false);
});

test("contador e livro divergentes aparecem para o dono", () => {
  assert.equal(
    couponLedgerMismatch({ usage: { redeemed: 5, cap: 0, remaining: null, ledger: 5 } }),
    false,
  );
  assert.equal(
    couponLedgerMismatch({ usage: { redeemed: 5, cap: 0, remaining: null, ledger: 4 } }),
    true,
  );
  // O resumo da lista nao tem `ledger`: nao ha o que comparar, e nao e defeito.
  assert.equal(couponLedgerMismatch(coupon()), false);
});

test("o default de 1 por telefone e uma armadilha e por isso e avisado", () => {
  // Promocao PERMANENTE cadastrada sem tocar no campo vale uma vez por
  // telefone — que e "primeira compra com desconto", nao o que o dono pediu.
  assert.equal(couponLimitsToFirstPurchase({}), true);
  assert.equal(couponLimitsToFirstPurchase({ maxRedemptionsPerPhone: 1 }), true);
  assert.equal(couponLimitsToFirstPurchase({ maxRedemptionsPerPhone: 0 }), false);
  assert.equal(couponLimitsToFirstPurchase({ maxRedemptionsPerPhone: 3 }), false);
});

test("os quatro estados tem tom, e vencido nao e erro", () => {
  assert.equal(couponStatusTone("ACTIVE"), "success");
  assert.equal(couponStatusTone("PAUSED"), "warning");
  assert.equal(couponStatusTone("SCHEDULED"), "info");
  assert.equal(couponStatusTone("EXPIRED"), "muted");
});

// ── As cinco rotas ganharam chamador ─────────────────────────────────────────

test("as CINCO rotas de cupom sao chamadas por uma tela", () => {
  /*
   * O contrato que motiva a onda inteira: rota existe + spec verde nao e
   * entrega. A prova e o grep por chamador.
   */
  const client = readFileSync(new URL("./api.ts", import.meta.url), "utf8");
  for (const method of [
    "coupons(",
    "coupon(",
    "createCoupon(",
    "updateCoupon(",
    "setCouponActive(",
  ]) {
    assert.ok(client.includes(method), `api.ts nao expoe ${method}`);
  }

  const screen = readFileSync(
    new URL("../components/settings/CouponsBlock.tsx", import.meta.url),
    "utf8",
  );
  const syntax = ts.createSourceFile(
    "CouponsBlock.tsx",
    screen,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
  const helperImport = syntax.statements.find(
    (node) =>
      ts.isImportDeclaration(node) &&
      node.moduleSpecifier.text === "../../lib/storefront-admin-api",
  );
  const bindings = helperImport?.importClause?.namedBindings;
  assert.ok(
    bindings && ts.isNamedImports(bindings),
    "cliente lazy nao esta importado pela tela",
  );
  const binding = bindings.elements.find(
    (node) => (node.propertyName ?? node.name).text === "storefrontAdminApi",
  );
  assert.ok(binding, "tela nao usa o cliente administrativo lazy");
  const calls = new Set();
  function visit(node) {
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      ts.isIdentifier(node.expression.expression) &&
      node.expression.expression.text === binding.name.text
    ) {
      calls.add(node.expression.name.text);
    }
    ts.forEachChild(node, visit);
  }
  visit(syntax);
  const helper = readFileSync(
    new URL("./storefront-admin-api.ts", import.meta.url),
    "utf8",
  );
  for (const method of [
    "coupons",
    "coupon",
    "createCoupon",
    "updateCoupon",
    "setCouponActive",
  ]) {
    assert.ok(calls.has(method), `a tela nao chama ${method}`);
    assert.match(
      helper,
      new RegExp(`\\b${method}\\(`),
      `cliente lazy nao expoe ${method}`,
    );
  }
});

test("a tela esta montada num painel que o dono alcanca", () => {
  // Componente sem montagem e rota sem chamador com passos extras. Desde a R2
  // o painel e "Cupons" da casa nova, ligado ao registro de paineis.
  const panel = readFileSync(
    new URL(
      "../components/settings/storefront/panels/CuponsPanel.tsx",
      import.meta.url,
    ),
    "utf8",
  );
  assert.match(panel, /<CouponsBlock/, "CouponsBlock nao esta montado");
  const registry = readFileSync(
    new URL(
      "../components/settings/storefront/panels/registry.ts",
      import.meta.url,
    ),
    "utf8",
  );
  // Cada painel e um chunk proprio: o registro carrega o arquivo do painel
  // sob demanda (panels/registry.ts).
  assert.match(
    registry,
    /^ {2}cupons: \(\) => import\("\.\/CuponsPanel"\)\.then\(pick\("CuponsPanel"\)\),$/m,
    "o painel Cupons nao esta no registro",
  );
});

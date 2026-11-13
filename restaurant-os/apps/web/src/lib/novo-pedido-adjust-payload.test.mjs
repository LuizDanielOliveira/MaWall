import assert from "node:assert/strict";
import test from "node:test";
import { loadComponent } from "./test-support/component-harness.mjs";

/*
 * AJUSTES NO CORPO DO ENVIO E NA CHAVE (10/11/2026).
 *
 * O desconto entra no corpo so com o recurso anunciado; o mesmo rascunho com o
 * mesmo desconto e a mesma aprovacao da a MESMA identidade (tentar de novo
 * nunca cria outro pedido); rascunho sem ajuste guarda a identidade de antes
 * (o envio incerto guardado antes dos Ajustes repete a mesma chave); mudar o
 * desconto ou a aprovacao muda a identidade.
 */
const payload = loadComponent("features/novo-pedido/model/payload.ts");
const { newDraft, reduceDraft } = loadComponent("features/novo-pedido/model/draft.ts");
const { adjustFeaturesOf } = loadComponent("features/novo-pedido/model/adjust-payload.ts");
const rules = loadComponent("features/novo-pedido/model/rules.ts");

const OWNER = { tenantId: "t1", branchId: "b1", userId: "u1" };
const ON = adjustFeaturesOf(["order-discount", "delivery-fee-override", "order-surcharge", "manager-approval"]);
const ctx = (adjust = ON) => ({ itemNotes: false, counterChangeLimit: 10_000, adjust });
const line = (over = {}) => ({
  key: "l1",
  productId: "smash",
  name: "Smash Duplo",
  qty: 1,
  modifiers: [],
  summary: "",
  note: "",
  unitCents: 4490,
  baseCents: 4490,
  ...over,
});
const base = () => ({
  ...newDraft({ owner: OWNER, channel: "balcao", brandId: null, now: 1, key: "draft-1" }),
  lines: [line(), line({ key: "l2", productId: "coca", unitCents: 1900, baseCents: 1900 })],
});
const motivo = { code: "courtesy", other: "" };
const withDiscount = (discount) => reduceDraft(base(), { type: "adjust", patch: { discount } });

test("desconto em R$ vai no corpo com o valor esperado e o motivo", () => {
  const body = payload.directBody(withDiscount({ mode: "brl", value: 1000, reason: motivo, approval: null }), ctx());
  assert.equal(body.discountCents, 1000);
  assert.equal(body.discountReason, "CORTESIA");
  assert.ok(!("discountPercentTenths" in body));
  assert.ok(!("discountNote" in body));
  assert.ok(!("approvalToken" in body));
});

test("desconto em % vai em decimos com o centavo que a tela mostrou (12,5% de R$ 63,90 = R$ 7,99)", () => {
  const body = payload.directBody(withDiscount({ mode: "pct", value: 125, reason: { code: "other", other: " aniversario " }, approval: null }), ctx());
  assert.equal(body.discountCents, 799);
  assert.equal(body.discountPercentTenths, 125);
  assert.equal(body.discountReason, "OUTRO");
  assert.equal(body.discountNote, "aniversario");
});

test("aprovacao do gerente vai como o token", () => {
  const approval = { token: "tk-55", byId: "g1", byName: "Marcos", upToCents: 5500, at: 1 };
  const body = payload.directBody(withDiscount({ mode: "brl", value: 5500, reason: motivo, approval }), ctx());
  assert.equal(body.approvalToken, "tk-55");
});

test("sem o recurso anunciado, nada vai no corpo, e o Falta espera tirar o desconto", () => {
  const draft = withDiscount({ mode: "brl", value: 1000, reason: motivo, approval: null });
  const body = payload.directBody(draft, ctx(adjustFeaturesOf([])));
  assert.ok(!("discountCents" in body));
  const perms = { discount: true, discountHigh: false, fee: false, service: false };
  const miss = rules.missing(draft, { canReceive: true, adjust: { perms, discount: false } });
  assert.equal(miss?.code, "adjustOff");
});

test("sem bill.discount.apply (contrato 1), o desconto guardado so sai: o Falta espera tirar", () => {
  const draft = withDiscount({ mode: "brl", value: 1000, reason: motivo, approval: null });
  const perms = { discount: false, discountHigh: false, fee: false, service: false };
  const miss = rules.missing(draft, { canReceive: true, adjust: { perms, discount: true } });
  assert.equal(miss?.code, "adjustOff");
});

test("o mesmo rascunho da a mesma identidade; outro desconto, outra; a aprovacao nova NAO muda a chave", () => {
  const approval = (token) => ({ token, byId: "g", byName: "G", upToCents: 5500, at: 1 });
  const one = withDiscount({ mode: "brl", value: 5500, reason: motivo, approval: approval("t1") });
  const id = (draft) => payload.directIdentity(draft, payload.directBody(draft, ctx()));
  assert.equal(id(one), id(withDiscount({ mode: "brl", value: 5500, reason: motivo, approval: approval("t1") })));
  assert.notEqual(id(one), id(withDiscount({ mode: "brl", value: 5400, reason: motivo, approval: approval("t1") })));
  // O gerente aprovou de novo (o token de 300 s venceu): o envio repete a MESMA
  // chave, e o servidor devolve o pedido do primeiro envio (contrato 2).
  assert.equal(id(one), id(withDiscount({ mode: "brl", value: 5500, reason: motivo, approval: approval("t2") })));
});

test("rascunho sem ajuste guarda a identidade de antes dos Ajustes", () => {
  const draft = base();
  const body = payload.directBody(draft, ctx());
  assert.ok(!("discountCents" in body) && !("surcharges" in body));
  const legacy = JSON.stringify(["np-v1", "direct", "draft-1", payload.canonicalBody({ ...body })]);
  assert.equal(payload.directIdentity(draft, body), legacy);
  assert.equal(payload.canonicalBody(body).length, 7);
});

test("o total, o troco e o 'troco para' usam o total com desconto", () => {
  const draft = reduceDraft(withDiscount({ mode: "brl", value: 1000, reason: motivo, approval: null }), {
    type: "payment",
    patch: { mode: "depois", method: "dinheiro", cashCents: 10_000 },
  });
  assert.equal(rules.totalOf(draft), 6390 - 1000);
  assert.deepEqual(payload.paymentIntentOf(draft, ctx()), { paymentIntent: "CASH_ON_DELIVERY", cashTenderedCents: 10_000 });
});

test("desconto em R$ maior que os itens depois de tirar um: trava, o corpo nao corta", () => {
  let draft = withDiscount({ mode: "brl", value: 3000, reason: motivo, approval: null });
  draft = reduceDraft(draft, { type: "remove", key: "l1" });
  const perms = { discount: true, discountHigh: false, fee: false, service: false };
  assert.equal(rules.missing(draft, { canReceive: true, adjust: { perms, discount: true } })?.code, "adjustDiscount");
  assert.equal(rules.totalOf(draft), 1900);
  // Se alguem enviasse assim, o corpo leva o valor como esta (o servidor recusa): nunca um corte calado.
  assert.equal(payload.directBody(draft, ctx()).discountCents, 3000);
});

test("entrega: taxa do gerente e acrescimo vao no corpo; desconto nunca come a taxa", () => {
  const draft = reduceDraft(
    { ...base(), channel: "entrega" },
    {
      type: "adjust",
      patch: {
        fee: { feeCents: 0, reason: { code: "frequent", other: "" }, approval: null },
        surcharge: { label: "Embalagem", cents: 200 },
      },
    },
  );
  const { adjustmentFields } = loadComponent("features/novo-pedido/model/adjust-payload.ts");
  const out = adjustmentFields({ adjust: draft.adjust, channel: "entrega", itemsCents: 6390, quotedFeeCents: 700, features: ON });
  assert.equal(out.deliveryFeeOverrideCents, 0);
  assert.equal(out.deliveryFeeOverrideReason, "CLIENTE_FREQUENTE");
  assert.deepEqual(out.surcharges, [{ name: "Embalagem", amountCents: 200 }]);
  // No balcao a taxa nunca vai.
  const counter = adjustmentFields({ adjust: draft.adjust, channel: "balcao", itemsCents: 6390, quotedFeeCents: null, features: ON });
  assert.ok(!("deliveryFeeOverrideCents" in counter));
});

test("depois de criado (ou no meio do envio), os ajustes nao mudam", () => {
  const sending = { ...base(), submit: { state: "sending", tries: 1 } };
  const after = reduceDraft(sending, { type: "adjust", patch: { surcharge: { label: "Embalagem", cents: 200 } } });
  assert.ok(after === sending);
});

test("troco depois do desconto: o troco da tela (changeDue) sai do total com desconto (R$ 100 - R$ 53,90 = R$ 46,10)", () => {
  const draft = withDiscount({ mode: "brl", value: 1000, reason: motivo, approval: null });
  const paying = { ...draft, payment: { ...draft.payment, mode: "agora", method: "dinheiro", cashCents: 10000 } };
  // Itens 4490 + 1900 = 6390; desconto 1000; total 5390.
  assert.equal(rules.totalOf(paying), 5390);
  assert.equal(rules.changeDue(paying, true), 4610);
});

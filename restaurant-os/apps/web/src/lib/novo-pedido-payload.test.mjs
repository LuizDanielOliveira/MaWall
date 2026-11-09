import assert from "node:assert/strict";
import test from "node:test";
import { loadComponent } from "./test-support/component-harness.mjs";

/*
 * NOVO PEDIDO: O CORPO DO ENVIO E A IDENTIDADE DA CHAVE (W0, 08/11/2026).
 *
 * Uma chave fixa por rascunho: a mesma sacola reenviada leva a MESMA
 * identidade (o servidor devolve o recibo do primeiro envio); a ordem dos
 * itens e das escolhas nao e identidade (o servidor tambem ignora); corpo
 * diferente ou outro rascunho = identidade nova.
 */
const payload = loadComponent("features/novo-pedido/model/payload.ts");
const { newDraft } = loadComponent("features/novo-pedido/model/draft.ts");

const OWNER = { tenantId: "t1", branchId: "b1", userId: "u1" };
const ctx = { itemNotes: false, counterChangeLimit: 10_000, canReceive: true };
const line = (over = {}) => ({
  key: "l1",
  productId: "smash",
  name: "Smash Duplo",
  qty: 2,
  modifiers: [],
  summary: "",
  note: "",
  unitCents: 4490,
  baseCents: 4490,
  ...over,
});
const draft = (over = {}) => ({
  ...newDraft({ owner: OWNER, channel: "balcao", brandId: null, now: 1, key: "draft-1" }),
  lines: [
    line({ modifiers: [{ modifierId: "bacon", quantity: 1 }, { modifierId: "aoponto", quantity: 1 }] }),
    line({ key: "l2", productId: "coca", qty: 1, unitCents: 800, baseCents: 800 }),
  ],
  ...over,
});

test("balcao: COUNTER, quantity e modifiers so quando ha escolha", () => {
  const body = payload.directBody(draft(), ctx);
  assert.equal(body.channel, "COUNTER");
  assert.deepEqual(body.items, [
    {
      productId: "smash",
      quantity: 2,
      modifiers: [
        { modifierId: "bacon", quantity: 1 },
        { modifierId: "aoponto", quantity: 1 },
      ],
    },
    { productId: "coca", quantity: 1 },
  ]);
  assert.equal("brandId" in body, false);
  assert.equal("payment" in body, false, "cobrar depois: sem forma de pagamento");
});

test("retirada: TAKEAWAY, nome, telefone com DDD e a forma que o cliente disse", () => {
  const pickup = draft({
    channel: "retirada",
    customer: { name: " Marcos ", phone: "(15) 99812-4410", customerId: null },
    payment: { mode: "depois", method: "cartao", cardKind: null, cashCents: null, editing: false },
    note: " avisar quando ficar pronto ",
  });
  const body = payload.directBody(pickup, ctx);
  assert.equal(body.channel, "TAKEAWAY");
  assert.equal(body.customerName, "Marcos");
  assert.equal(body.customerPhone, "15998124410");
  assert.equal(body.fulfillmentNote, "avisar quando ficar pronto");
  assert.deepEqual(body.payment, { paymentIntent: "CARD_ON_DELIVERY", cashTenderedCents: null });
  const shortPhone = payload.directBody({ ...pickup, customer: { ...pickup.customer, phone: "9981" } }, ctx);
  assert.equal("customerPhone" in shortPhone, false);
});

test("balcao com Cobrar agora: a forma vai na comanda; o troco so dentro do teto", () => {
  const charging = draft({
    payment: { mode: "agora", method: "dinheiro", cardKind: null, cashCents: 20_000, editing: false },
  });
  const total = 2 * 4490 + 800;
  assert.deepEqual(payload.directBody(charging, ctx).payment, {
    paymentIntent: "CASH_ON_DELIVERY",
    cashTenderedCents: 20_000 - total <= 10_000 ? 20_000 : null,
  });
  // Loja sem troco no balcao (`allowOverpayment` desligado): a nota nao vai.
  assert.deepEqual(payload.directBody(charging, { ...ctx, counterChangeLimit: 0 }).payment, {
    paymentIntent: "CASH_ON_DELIVERY",
    cashTenderedCents: null,
  });
  // Sem permissao de receber, o balcao nao cobra: nada de forma.
  assert.equal(payload.directBody(charging, { ...ctx, canReceive: false }).payment, undefined);
});

test("marca: o id real vai fora da mesa; a loja principal (none) nao manda marca", () => {
  assert.equal(payload.directBody(draft({ brandId: "brand-pizza" }), ctx).brandId, "brand-pizza");
  assert.equal("brandId" in payload.directBody(draft({ brandId: "none" }), ctx), false);
  assert.equal(payload.effectiveBrand({ channel: "mesa", brandId: "brand-pizza" }), null);
});

test("observacao do item so quando o servidor anuncia `item-notes` (ate 140)", () => {
  const noted = draft({ lines: [line({ note: "  sem cebola  " })] });
  assert.equal("notes" in payload.directBody(noted, ctx).items[0], false);
  assert.equal(payload.directBody(noted, { ...ctx, itemNotes: true }).items[0].notes, "sem cebola");
  const long = draft({ lines: [line({ note: "x".repeat(300) })] });
  assert.equal(payload.directBody(long, { ...ctx, itemNotes: true }).items[0].notes.length, 140);
});

test("a identidade nao muda com a ordem dos itens nem das escolhas", () => {
  const one = draft();
  const reordered = draft({
    lines: [
      line({ key: "l2", productId: "coca", qty: 1, unitCents: 800, baseCents: 800 }),
      line({ modifiers: [{ modifierId: "aoponto", quantity: 1 }, { modifierId: "bacon", quantity: 1 }] }),
    ],
  });
  const a = payload.directIdentity(one, payload.directBody(one, ctx));
  const b = payload.directIdentity(reordered, payload.directBody(reordered, ctx));
  assert.equal(a, b);
});

test("corpo diferente ou outro rascunho: identidade nova (chave nova)", () => {
  const one = draft();
  const a = payload.directIdentity(one, payload.directBody(one, ctx));
  const more = draft({ lines: [line({ qty: 3 })] });
  assert.notEqual(a, payload.directIdentity(more, payload.directBody(more, ctx)));
  const otherDraft = { ...one, key: "draft-2" };
  assert.notEqual(a, payload.directIdentity(otherDraft, payload.directBody(otherDraft, ctx)));
  assert.ok(a.startsWith('["np-v1","direct","draft-1"'));
});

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
const ctx = { itemNotes: false, counterChangeLimit: 10_000 };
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
});

test("78: com 'Cobrar depois' (e sem a permissao de receber) a forma vai na comanda; a nota so dentro do teto", () => {
  const later = (payment) => draft({ payment: { mode: "depois", cardKind: null, cashCents: null, editing: false, ...payment } });
  assert.deepEqual(payload.directBody(later({ method: "cartao" }), ctx).payment, {
    paymentIntent: "CARD_ON_DELIVERY",
    cashTenderedCents: null,
  });
  assert.deepEqual(payload.directBody(later({ method: "dinheiro", cashCents: 10_000 }), ctx).payment, {
    paymentIntent: "CASH_ON_DELIVERY",
    cashTenderedCents: 10_000,
  });
  assert.deepEqual(payload.directBody(later({ method: "dinheiro", cashCents: 10_000 }), { ...ctx, counterChangeLimit: 0 }).payment, {
    paymentIntent: "CASH_ON_DELIVERY",
    cashTenderedCents: null,
  });
  // Sem forma escolhida, nada de forma (a comanda diz "confirmar com o cliente").
  assert.equal(payload.directBody(later({ method: null }), ctx).payment, undefined);
});

test("33: retirada em dinheiro: o 'troco para' vai com o teto do balcao; abaixo do total ou sem teto, nao", () => {
  const pickup = (cashCents) =>
    draft({
      channel: "retirada",
      customer: { name: "Rita", phone: "", customerId: null },
      payment: { mode: "depois", method: "dinheiro", cardKind: null, cashCents, editing: false },
    });
  assert.equal(payload.directBody(pickup(10_000), ctx).payment.cashTenderedCents, 10_000);
  assert.equal(payload.directBody(pickup(10_000), { ...ctx, counterChangeLimit: 0 }).payment.cashTenderedCents, null);
  assert.equal(payload.directBody(pickup(2_000), ctx).payment.cashTenderedCents, null);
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

/* --------------------------- entrega (revisao 32) ------------------------- */

const place = (over = {}) => ({
  id: "aguirre",
  label: "Rua Dom Aguirre, 1500",
  street: "Rua Dom Aguirre",
  houseNumber: "1500",
  lat: -23.51,
  lng: -47.46,
  approx: false,
  whole: false,
  kind: "address",
  city: "Sorocaba",
  state: "SP",
  district: "Centro",
  ...over,
});
const delivery = (over = {}, addressOver = {}) => ({
  ...draft({
    channel: "entrega",
    customer: { name: " Juliana Prado ", phone: "(15) 99630-2214", customerId: null },
    payment: { mode: "depois", method: "cartao", cardKind: null, cashCents: null, editing: false },
    note: " deixar na portaria ",
  }),
  address: {
    query: "",
    place: place(),
    number: "1500",
    noNumber: false,
    complement: "Apto 12",
    reference: "",
    pin: null,
    approxOk: false,
    confirmed: true,
    tried: false,
    quote: { state: "ready", feeCents: 500, km: 2.4, out: false },
    force: false,
    reason: "",
    ...addressOver,
  },
  ...over,
});
const dctx = { itemNotes: false, deliveryNote: false };

test("entrega: nome, telefone, endereco composto, ponto confirmado e itens com qty", () => {
  const body = payload.deliveryBody(delivery(), dctx);
  assert.equal(body.customerName, "Juliana Prado");
  assert.equal(body.phone, "15996302214");
  assert.equal(body.address, "Rua Dom Aguirre, 1500 — Apto 12, Centro, Sorocaba, SP");
  assert.equal(body.lat, -23.51);
  assert.equal(body.lng, -47.46);
  assert.deepEqual(body.items[0], { productId: "smash", qty: 2, modifiers: [{ modifierId: "bacon", quantity: 1 }, { modifierId: "aoponto", quantity: 1 }] });
  assert.deepEqual(body.items[1], { productId: "coca", qty: 1 });
  assert.equal("note" in body, false, "nota sem o servidor que a guarda");
  assert.equal("outOfRangeReason" in body, false);
  assert.equal("brandId" in body, false);
});

test("entrega: a nota so com delivery-note (ate 200); a do item so com item-notes (ate 140)", () => {
  const noted = delivery({ note: "a".repeat(260), lines: [line({ note: "b".repeat(200) })] });
  assert.equal("note" in payload.deliveryBody(noted, dctx), false);
  assert.equal(payload.deliveryBody(noted, { ...dctx, deliveryNote: true }).note.length, 200);
  assert.equal("notes" in payload.deliveryBody(noted, dctx).items[0], false);
  assert.equal(payload.deliveryBody(noted, { ...dctx, itemNotes: true }).items[0].notes.length, 140);
});

test("entrega: as quatro formas; o troco so com dinheiro", () => {
  const forms = { dinheiro: "CASH_ON_DELIVERY", cartao: "CARD_ON_DELIVERY", pix: "PIX_ON_DELIVERY", vale: "VOUCHER_ON_DELIVERY" };
  for (const [method, intent] of Object.entries(forms)) {
    const body = payload.deliveryBody(delivery({ payment: { mode: "depois", method, cardKind: null, cashCents: 10_000, editing: false } }), dctx);
    assert.deepEqual(body.payment, { paymentIntent: intent, cashTenderedCents: method === "dinheiro" ? 10_000 : null });
  }
});

test("entrega: fora da area so com liberacao e motivo (>= 3, ate 200); marca real", () => {
  const out = (force, reason) => delivery({}, { quote: { state: "ready", feeCents: 1200, km: 12.4, out: true }, force, reason });
  assert.equal("outOfRangeReason" in payload.deliveryBody(out(false, "cliente antigo"), dctx), false);
  assert.equal("outOfRangeReason" in payload.deliveryBody(out(true, "ok"), dctx), false);
  assert.equal(payload.deliveryBody(out(true, "c".repeat(300)), dctx).outOfRangeReason.length, 200);
  assert.equal(payload.deliveryBody(delivery({ brandId: "b-sabor" }), dctx).brandId, "b-sabor");
  assert.equal("brandId" in payload.deliveryBody(delivery({ brandId: "none" }), dctx), false);
});

test("entrega: a identidade ignora a ordem dos itens e muda com o corpo ou o rascunho", () => {
  const one = delivery();
  const body = payload.deliveryBody(one, dctx);
  const swapped = payload.deliveryBody({ ...one, lines: [...one.lines].reverse() }, dctx);
  assert.equal(payload.deliveryIdentity(one, body), payload.deliveryIdentity(one, swapped));
  assert.ok(payload.deliveryIdentity(one, body).startsWith('["np-v1","delivery","draft-1"'));
  const other = payload.deliveryBody(delivery({ note: "x" }), { ...dctx, deliveryNote: true });
  assert.notEqual(payload.deliveryIdentity(one, body), payload.deliveryIdentity(one, other));
  assert.notEqual(payload.deliveryIdentity(one, body), payload.deliveryIdentity({ key: "draft-2" }, body));
});

test("o numero digitado vence o do provedor no endereco que vai (72)", () => {
  const body = payload.deliveryBody(delivery({}, { number: "1502", approxOk: true }), dctx);
  assert.match(body.address, /^Rua Dom Aguirre, 1502/);
});

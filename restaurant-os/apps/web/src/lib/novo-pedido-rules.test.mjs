import assert from "node:assert/strict";
import test from "node:test";
import { loadComponent } from "./test-support/component-harness.mjs";

/*
 * NOVO PEDIDO: AS REGRAS DO "FALTA", DO BOTAO E DO TROCO (W0, 08/11/2026).
 *
 * Cada caso diz em literal o que o prototipo aprovado (design6/src/5-state.js)
 * decide e o que a critica cobrou (N12, M4, B3). Nada aqui le o modulo para
 * descobrir a resposta: a resposta esta escrita.
 */
const rules = loadComponent("features/novo-pedido/model/rules.ts");
const { newDraft, reduceDraft } = loadComponent("features/novo-pedido/model/draft.ts");

const OWNER = { tenantId: "t1", branchId: "b1", userId: "u1" };
const base = (channel = "balcao") =>
  newDraft({ owner: OWNER, channel, brandId: null, now: 1_000, key: "k1" });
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
const withLines = (draft, ...lines) => ({ ...draft, lines });
const pay = (draft, patch) => ({ ...draft, payment: { ...draft.payment, ...patch } });
const ctx = (over = {}) => ({ canReceive: true, ...over });

test("sem item, o que falta e um produto; com item, o balcao cria e produz", () => {
  assert.deepEqual(rules.missing(base(), ctx()), { code: "product", focus: "search" });
  const one = withLines(base(), line());
  assert.equal(rules.missing(one, ctx()), null);
  assert.equal(rules.primaryLabel(one, true), "createAndProduce");
});

test("a montagem aberta fala primeiro: terminar o item", () => {
  const one = withLines(base(), line());
  assert.deepEqual(rules.missing(one, ctx({ building: "Burger Artesanal" })), {
    code: "finishBuild",
    name: "Burger Artesanal",
    focus: "build",
  });
});

test("Cobrar agora no balcao pede a forma, o valor recebido e nunca um valor menor", () => {
  const charging = pay(withLines(base(), line()), { mode: "agora" });
  assert.equal(rules.primaryLabel(charging, true), "chargeAndProduce");
  assert.equal(rules.missing(charging, ctx()).code, "payHow");
  assert.equal(rules.missing(pay(charging, { method: "dinheiro" }), ctx()).code, "cashReceived");
  assert.equal(
    rules.missing(pay(charging, { method: "dinheiro", cashCents: 4000 }), ctx()).code,
    "cashShort",
  );
  assert.equal(rules.missing(pay(charging, { method: "dinheiro", cashCents: 0 }), ctx()), null);
  assert.equal(rules.missing(pay(charging, { method: "cartao" }), ctx()).code, "cardKind");
  assert.equal(
    rules.missing(pay(charging, { method: "cartao", cardKind: "DEBIT" }), ctx()),
    null,
  );
});

test("sem permissao de receber, o balcao so cria (o caixa cobra depois)", () => {
  const charging = pay(withLines(base(), line()), { mode: "agora" });
  assert.equal(rules.primaryLabel(charging, false), "createAndProduce");
  assert.equal(rules.missing(charging, ctx({ canReceive: false })), null);
});

test("caixa fechado: receber agora pede o motivo da carteira", () => {
  const charging = pay(withLines(base(), line()), { mode: "agora", method: "pix" });
  assert.equal(rules.missing(charging, ctx({ walletNeeded: true })).code, "walletReason");
  assert.equal(
    rules.missing(charging, ctx({ walletNeeded: true, walletReason: "caixa abre as 18h" })),
    null,
  );
});

test("nome com uma letra e recusado; retirada pede nome OU telefone", () => {
  const one = withLines(base(), line());
  const named = { ...one, customer: { ...one.customer, name: "R" } };
  assert.equal(rules.missing(named, ctx()).code, "customerName2");
  const pickup = withLines(base("retirada"), line());
  assert.equal(rules.missing(pickup, ctx()).code, "nameOrPhone");
  assert.equal(rules.primaryLabel(pickup, true), "createPickup");
  assert.equal(
    rules.missing({ ...pickup, customer: { ...pickup.customer, phone: "15998124410" } }, ctx()),
    null,
  );
  assert.equal(
    rules.missing({ ...pickup, customer: { ...pickup.customer, name: "Marcos" } }, ctx()),
    null,
  );
});

test("N12: na entrega so o nome e obrigatorio (Falta: nome do cliente)", () => {
  const delivery = withLines(base("entrega"), line());
  const withPhone = { ...delivery, customer: { ...delivery.customer, phone: "15998124410" } };
  assert.equal(rules.missing(withPhone, ctx()).code, "customerName");
});

test("linha recusada ou que acabou: resolver vem antes de tudo", () => {
  const draft = withLines(
    base(),
    line(),
    line({ key: "l2", productId: "trufada", bad: { kind: "soldout" } }),
  );
  assert.deepEqual(rules.missing(draft, ctx()), { code: "resolveLines", count: 1, focus: "lines" });
});

test("item de outra marca: tirar antes de criar", () => {
  const draft = withLines(base(), line());
  assert.deepEqual(rules.missing(draft, ctx({ otherBrandLines: 2 })), {
    code: "otherBrand",
    count: 2,
    focus: "brand",
  });
});

test("depois de criado (balcao com cobranca), so falta receber", () => {
  const created = {
    ...pay(withLines(base(), line()), { mode: "agora" }),
    created: { orderId: "o1", billId: "b1", code: "#B-1", totalCents: 4490 },
  };
  assert.equal(rules.primaryLabel(created, true), "receive");
  assert.equal(rules.missing(created, ctx()).code, "receiveHow");
  assert.equal(rules.totalOf(created), 4490);
});

test("M4: o troco e o valor devolvido (50 - 44,90 = 5,10; 200 - 44,90 = 155,10)", () => {
  const charging = pay(withLines(base(), line()), { mode: "agora", method: "dinheiro" });
  assert.equal(rules.changeDue(pay(charging, { cashCents: 5000 }), true), 510);
  assert.equal(rules.changeDue(pay(charging, { cashCents: 20000 }), true), 15510);
  assert.equal(rules.changeDue(pay(charging, { cashCents: 0 }), true), 0);
  assert.equal(rules.changeDue(pay(charging, { mode: "depois", cashCents: 5000 }), true), 0);
});

test("B3: tres notas sugeridas para o valor recebido (R$ 44,90 -> 50, 100, 200)", () => {
  assert.deepEqual(rules.receivedChips(4490), [5000, 10000, 20000]);
  assert.deepEqual(rules.receivedChips(9000), [10000, 20000]);
});

test("Q1: sem allowOverpayment registra o total; com ele, o recebido", () => {
  assert.equal(rules.cashAmountToRegister(4490, 10000, false), 4490);
  assert.equal(rules.cashAmountToRegister(4490, 10000, true), 10000);
  assert.equal(rules.cashAmountToRegister(4490, 0, true), 4490);
});

test("qualquer coisa digitada conta como conteudo (Esc guarda o rascunho)", () => {
  assert.equal(rules.hasContent(base()), false);
  assert.equal(rules.hasContent({ ...base(), customer: { ...base().customer, phone: "15" } }), false);
  assert.equal(rules.hasContent({ ...base(), customer: { ...base().customer, name: "Rita" } }), true);
  assert.equal(rules.hasContent({ ...base(), note: "sem cebola" }), true);
});

test("a sacola soma linha igual, apara a quantidade e troca de canal sem perder nada", () => {
  let draft = base();
  draft = reduceDraft(draft, { type: "add", line: line() });
  draft = reduceDraft(draft, { type: "add", line: line({ key: "other" }) });
  assert.equal(draft.lines.length, 1);
  assert.equal(draft.lines[0].qty, 2);
  draft = reduceDraft(draft, { type: "qty", key: "l1", delta: 500 });
  assert.equal(draft.lines[0].qty, 100);
  draft = reduceDraft(draft, { type: "add", line: line({ key: "n", note: "sem sal" }) });
  assert.equal(draft.lines.length, 2, "observacao diferente e outra linha");
  draft = reduceDraft(draft, { type: "customer", patch: { name: "Rita" } });
  draft = reduceDraft(draft, { type: "channel", channel: "retirada" });
  draft = reduceDraft(draft, { type: "channel", channel: "balcao" });
  assert.equal(draft.lines.length, 2);
  assert.equal(draft.customer.name, "Rita");
});

test("tirar guarda o lugar para o Desfazer; rascunho congelado nao muda", () => {
  let draft = withLines(base(), line(), line({ key: "l2", productId: "b" }), line({ key: "l3", productId: "c" }));
  const removed = draft.lines[1];
  draft = reduceDraft(draft, { type: "remove", key: "l2" });
  draft = reduceDraft(draft, { type: "insert", line: removed, index: 1 });
  assert.deepEqual(draft.lines.map((item) => item.key), ["l1", "l2", "l3"]);
  const frozen = { ...draft, submit: { state: "unknown", tries: 1 } };
  assert.equal(reduceDraft(frozen, { type: "add", line: line({ key: "x", productId: "x" }) }), frozen);
  assert.equal(reduceDraft(frozen, { type: "channel", channel: "retirada" }), frozen);
});

test("tirar a ultima linha recusada volta o botao ao normal", () => {
  let draft = withLines(base(), line({ bad: { kind: "soldout" } }), line({ key: "l2", productId: "b" }));
  draft = { ...draft, submit: { state: "refused", tries: 1, msg: "Produto indisponivel: Smash Duplo." } };
  draft = reduceDraft(draft, { type: "remove", key: "l1" });
  assert.equal(draft.submit.state, "idle");
});

test("trocar de canal mantem o rascunho inteiro: endereco cotado, forma, nota e marca (74)", () => {
  let draft = { ...base("entrega"), brandId: "b-sabor", note: "portao azul" };
  draft = reduceDraft(draft, { type: "add", line: line() });
  draft = reduceDraft(draft, {
    type: "address",
    patch: {
      place: { id: "p", label: "Rua A, 10", street: "Rua A", houseNumber: "10", lat: -23.5, lng: -47.4, whole: true, kind: "address" },
      number: "10",
      complement: "Apto 1",
      reference: "portao",
      confirmed: true,
      quote: { state: "ready", feeCents: 500, km: 2, out: false },
    },
  });
  draft = reduceDraft(draft, { type: "payment", patch: { mode: "agora", method: "pix", editing: false } });
  const before = draft;
  draft = reduceDraft(draft, { type: "channel", channel: "retirada" });
  draft = reduceDraft(draft, { type: "channel", channel: "entrega" });
  assert.deepEqual({ ...draft, channel: before.channel }, before);
});

test("79/33: a nota da comanda (balcao e retirada) nunca abaixo do total nem com troco acima do teto", () => {
  const total = 4490;
  const counter = (patch) => pay(withLines(base(), line()), patch);
  const pickup = (patch) => pay(withLines({ ...base("retirada"), customer: { name: "Rita", phone: "", customerId: null } }, line()), patch);
  const cap = { counterChangeLimit: 10_000 };
  // Cobrar agora: R$ 200 para R$ 44,90 passa do teto de R$ 100.
  assert.deepEqual(rules.missing(counter({ mode: "agora", method: "dinheiro", cashCents: 20_000 }), ctx(cap)), {
    code: "changeMax",
    max: 10_000,
    focus: "cash",
  });
  assert.equal(rules.missing(counter({ mode: "agora", method: "dinheiro", cashCents: 10_000 }), ctx(cap)), null);
  // Loja sem troco no balcao (teto 0): a tela nao barra (o caixa da o troco).
  assert.equal(rules.missing(counter({ mode: "agora", method: "dinheiro", cashCents: 20_000 }), ctx({ counterChangeLimit: 0 })), null);
  // Cobrar depois: o "troco para" tambem obedece ao teto e ao total.
  assert.equal(rules.missing(counter({ mode: "depois", method: "dinheiro", cashCents: 20_000 }), ctx(cap)).code, "changeMax");
  assert.deepEqual(rules.missing(counter({ mode: "depois", method: "dinheiro", cashCents: 2_000 }), ctx(cap)), {
    code: "changeShort",
    total,
    focus: "cash",
  });
  // Retirada: o mesmo.
  assert.equal(rules.missing(pickup({ method: "dinheiro", cashCents: 20_000 }), ctx(cap)).code, "changeMax");
  assert.equal(rules.missing(pickup({ method: "dinheiro", cashCents: 2_000 }), ctx(cap)).code, "changeShort");
  assert.equal(rules.missing(pickup({ method: "dinheiro", cashCents: 5_000 }), ctx(cap)), null);
  // "Sem troco" (0) nunca trava.
  assert.equal(rules.missing(pickup({ method: "dinheiro", cashCents: 0 }), ctx(cap)), null);
});

test("A3: a observacao conta como o servidor (uma linha, ponto de codigo) e a entrega so tem o que sobra dos 300", () => {
  const entrega = loadComponent("features/novo-pedido/model/entrega.ts");
  // Emoji e um; quebra de linha vira um espaco; as pontas saem.
  const typed = ["  ola ", "", " mundo 🙂 "].join(String.fromCharCode(10));
  assert.equal(entrega.noteSize(typed), Array.from("ola mundo 🙂").length);
  const place = { id: "x", label: "Rua A, 10", street: "Rua A", houseNumber: "10", lat: -23.5, lng: -47.4, whole: true, kind: "address" };
  const address = (extra = {}) => ({
    query: "", place, number: "10", noNumber: false, complement: "", reference: "", pin: null, approxOk: true,
    confirmed: true, tried: false,
    quote: { state: "ready", feeCents: 500, km: 2, out: false, label: "Rua A, 10", lat: -23.5, lng: -47.4, etaMinutes: 10 },
    force: false, reason: "", ...extra,
  });
  // Endereco curto: os 200 da porta.
  assert.equal(entrega.deliveryNoteRoom({ address: address() }), 200);
  // Endereco de 280: 300 - 280 - " · " - "Obs.: " = 11.
  const long = { ...place, label: "R".repeat(280) };
  assert.equal(entrega.deliveryNoteRoom({ address: address({ place: long }) }), 11);
  // Motivo do fora do raio liberado: desconta " · Fora do raio liberado: " + motivo.
  const out = address({ quote: { ...address().quote, out: true }, force: true, reason: "x".repeat(100) });
  assert.equal(entrega.deliveryNoteRoom({ address: out }), 300 - (9 + 3 + 23 + 100) - 9);
  // Motivo sem a liberacao nao vai no corpo e nao desconta.
  assert.equal(entrega.deliveryNoteRoom({ address: { ...out, force: false } }), 200);
  // Endereco que ja enche a nota: nada cabe (nunca negativo).
  assert.equal(entrega.deliveryNoteRoom({ address: address({ place: { ...place, label: "R".repeat(300) } }) }), 0);
  assert.equal(rules.noteLimit({ channel: "retirada", address: null }), 300);
});

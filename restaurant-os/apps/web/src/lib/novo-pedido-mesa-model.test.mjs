import assert from "node:assert/strict";
import test from "node:test";
import { loadComponent } from "./test-support/component-harness.mjs";

/*
 * A MESA DO "NOVO PEDIDO", PARTE PURA (revisao da Mesa, 09/11/2026).
 *
 * As decisoes que o lancamento e a tela tomam sem rede: o que e de outra
 * pessoa no rascunho da sessao, o que entra na conta, a mesa que virou, a
 * recusa que e da conta (e nao de uma linha), a cobranca viva, a linha que ja
 * esta no servidor (nunca "ruim", nunca reprecificada), a ordem do "Falta" com
 * a conta travada e o teto da espera que nunca apaga mesa comecada. Cada
 * resposta esta escrita em literal.
 */
const mesa = loadComponent("features/novo-pedido/model/mesa.ts");
const rules = loadComponent("features/novo-pedido/model/rules.ts");
const { newDraft, reduceDraft } = loadComponent("features/novo-pedido/model/draft.ts");
const store = loadComponent("features/novo-pedido/model/draft-store.ts");

const OWNER = { tenantId: "t1", branchId: "b1", userId: "u1" };
const line = (key, over = {}) => ({
  key,
  productId: key,
  name: key,
  qty: 1,
  modifiers: [],
  summary: "",
  note: "",
  unitCents: 1000,
  baseCents: 1000,
  ...over,
});
const table = (progress = {}, over = {}) => ({
  tableId: "t3",
  code: "03",
  people: 2,
  reopen: false,
  together: [],
  seen: "s-03",
  progress: { ...mesa.EMPTY_PROGRESS, sent: [], ...progress },
  ...over,
});
const mesaDraft = (progress = {}, lines = [line("a"), line("b")], over = {}) => ({
  ...newDraft({ owner: OWNER, channel: "mesa", brandId: null, now: 1_000, key: "d1" }),
  lines,
  table: table(progress, over),
});
const view = (over = {}) => ({
  id: "t3",
  code: "03",
  tone: "busy",
  sessionId: "s-03",
  billId: "bill-03",
  billCents: 4279,
  paidCents: 0,
  requested: false,
  closed: false,
  people: 4,
  openedAt: null,
  openable: false,
  selectable: true,
  draftItems: [],
  ...over,
});

test("a mesa escolhida guarda a sessao vista (livre = null); a ref do rascunho e a sessao que ele usou, senao a vista", () => {
  assert.equal(mesa.newMesa(view()).seen, "s-03");
  assert.equal(mesa.newMesa(view({ sessionId: null })).seen, null);
});

test("2: mesa que virou: outro cliente (turned), livre de novo (turned free), a conta foi para outra mesa (moved); livre escolhida e aberta por outro segue", () => {
  const tables = [view(), view({ id: "t5", code: "05", sessionId: "s-other" })];
  assert.deepEqual(mesa.tableTurn(table(), view(), tables), { kind: "ok" });
  assert.deepEqual(mesa.tableTurn(table(), view({ sessionId: "s-new" }), tables), { kind: "turned", free: false });
  assert.deepEqual(mesa.tableTurn(table(), view({ sessionId: null }), tables), { kind: "turned", free: true });
  // O progresso vence a escolha: o rascunho abriu s-1, e a mesa agora tem s-2.
  assert.deepEqual(mesa.tableTurn(table({ sessionId: "s-1" }, { seen: null }), view({ sessionId: "s-2" }), tables).kind, "turned");
  // A sessao do rascunho esta em outra mesa: segue o cliente.
  const moved = mesa.tableTurn(table({}, { seen: "s-other" }), view({ sessionId: null }), tables);
  assert.equal(moved.kind, "moved");
  assert.equal(moved.to.code, "05");
  // Escolhida livre: a mesa aberta por outra pessoa (a mesma familia) nao vira.
  assert.deepEqual(mesa.tableTurn(table({}, { seen: null }), view({ sessionId: "s-9" }), tables), { kind: "ok" });
});

test("27: recusa da conta, da sessao ou do pedido nunca e de uma linha; recusa de item continua sendo", () => {
  const error = (message, status = 400, payload) => Object.assign(new Error(message), { status, payload });
  assert.equal(mesa.contextRefusal(error("A conta já foi solicitada. Não é possível alterar pedidos.")), "billRequested");
  assert.equal(mesa.contextRefusal(error("A conta já foi fechada. Não é possível alterar pedidos.")), "billClosed");
  assert.equal(mesa.contextRefusal(error("Pedido em draft não encontrado")), "order");
  assert.equal(mesa.contextRefusal(error("Apenas pedidos em draft podem ser enviados")), "order");
  assert.equal(mesa.contextRefusal(error("Sessão de mesa aberta não encontrada")), "session");
  assert.equal(mesa.contextRefusal(error("A conta mudou. Atualize a mesa antes de criar o pedido.", 409)), "changed");
  assert.equal(mesa.contextRefusal(error("O atendimento mudou. Atualize a mesa antes de criar o pedido.", 409)), "changed");
  assert.equal(
    mesa.contextRefusal(error("Cancele ou concilie a cobranca na maquininha antes de alterar o total da conta.", 409, { code: "TERMINAL_CHARGE_LIVE_LOCK" })),
    "charge",
  );
  assert.equal(mesa.contextRefusal(error("Existe uma cobranca online ativa. Concilie-a antes de alterar o total da conta.", 409)), "charge");
  // Do item: marca a linha.
  assert.equal(mesa.contextRefusal(error("Produto indisponível: Batata Trufada.")), null);
  assert.equal(mesa.contextRefusal(error("A estação deste produto está inativa")), null);
  assert.equal(mesa.contextRefusal(error("rede", 0)), null);
  assert.equal(mesa.contextRefusal(error("erro", 503)), null);
});

test("M2-2: cobranca viva = PENDING, PAID (ainda nao lancada) ou DISPUTED, de qualquer trilho; maquininha e nomeada", () => {
  assert.equal(mesa.liveCharge(null), null);
  assert.equal(mesa.liveCharge({ paymentCharges: [{ status: "SETTLED", rail: "TERMINAL" }, { status: "CANCELLED", rail: "PIX" }] }), null);
  assert.equal(mesa.liveCharge({ paymentCharges: [{ status: "PENDING", rail: "PIX" }] }), "online");
  assert.equal(mesa.liveCharge({ paymentCharges: [{ status: "PAID", rail: "CARD" }] }), "online");
  assert.equal(mesa.liveCharge({ paymentCharges: [{ status: "DISPUTED", rail: "PIX" }, { status: "PENDING", rail: "TERMINAL" }] }), "terminal");
});

const order = (id, status, items) => ({ id, status, items: items.map(([itemId, productId, cents, itemStatus = "DRAFT"]) => ({ id: itemId, productId, quantity: 1, status: itemStatus, unitPriceCents: cents, totalCents: cents, notes: null })) });

test("5: o que entra na conta e o rascunho inteiro como o servidor o tem mais o que falta entrar; com linha em duvida, nao se sabe", () => {
  const sent = order("o-old", "SENT", [["i-old", "smash", 3890, "SENT"]]);
  const draftOrder = order("o-1", "DRAFT", [["i-a", "a", 1000], ["i-w", "chopp", 2400], ["i-x", "x", 500, "CANCELLED"]]);
  // A linha "a" ja entrou (no rascunho, preco do servidor); "b" falta; o Chopp e alheio e vai junto.
  const draft = mesaDraft({ sessionId: "s-03", orderId: "o-1", sent: ["a"], own: ["i-a"] });
  assert.equal(mesa.centsToBill({ pendingCents: 1000, orders: [sent, draftOrder], mesa: draft.table, hasSession: true }), 1000 + 1000 + 2400);
  // O pedido deste modal ja foi enviado (resposta perdida): nada de rascunho, so o que falta.
  assert.equal(mesa.centsToBill({ pendingCents: 0, orders: [sent, order("o-1", "SENT", [["i-a", "a", 1000, "SENT"]])], mesa: draft.table, hasSession: true }), 0);
  // POST /items sem resposta: a linha pode estar nos dois lados.
  assert.equal(mesa.centsToBill({ pendingCents: 1000, orders: [draftOrder], mesa: table({ doubt: "b" }), hasSession: true }), null);
  assert.equal(mesa.centsToBill({ pendingCents: 1000, orders: null, mesa: draft.table, hasSession: true }), null);
  assert.equal(mesa.centsToBill({ pendingCents: 2000, orders: [], mesa: draft.table, hasSession: false }), 2000);
});

test("77: a projecao subtrai o desconto, trava a taxa na conta pedida e nunca fica abaixo de zero", () => {
  const open = { status: "OPEN", subtotalCents: 3890, serviceFeeCents: 389, discountCents: 500 };
  assert.deepEqual(mesa.projectBill({ bill: open, free: false, percent: 10, reopening: false, addCents: 2890 }), { totalCents: 6780 + 678 - 500, serviceCents: 678, subtotalCents: 6780, discountCents: 500 });
  const requested = { ...open, status: "PAYMENT_REQUESTED" };
  assert.deepEqual(mesa.projectBill({ bill: requested, free: false, percent: 10, reopening: false, addCents: 2890 }), { totalCents: 6780 + 389 - 500, serviceCents: 389, subtotalCents: 6780, discountCents: 500 });
  assert.deepEqual(mesa.projectBill({ bill: requested, free: false, percent: 10, reopening: true, addCents: 2890 }), { totalCents: 6780 + 678 - 500, serviceCents: 678, subtotalCents: 6780, discountCents: 500 });
  const big = { ...open, discountCents: 99_999 };
  assert.equal(mesa.projectBill({ bill: big, free: false, percent: 10, reopening: false, addCents: 100 }).totalCents, 0);
  assert.equal(mesa.projectBill({ bill: open, free: false, percent: null, reopening: false, addCents: 100 }), null);
});

test("33/73: alheio = a base ate PROVA de cancelamento + o que a leitura mostra no rascunho e nao e deste modal; em duvida, so a base", () => {
  const lines = [
    { id: "i-a", orderId: "o-1", name: "a", qty: 1, cents: 1000, draft: true },
    { id: "i-g", orderId: "o-1", name: "Chopp", qty: 2, cents: 2400, draft: true },
  ];
  const m = table({ orderId: "o-1", base: ["i-w"], own: ["i-a"] });
  // i-w (da base, ausente numa leitura velha) continua alheio; i-g chegou depois (garcom).
  assert.deepEqual(mesa.foreignIds(lines, m, [], new Set()).sort(), ["i-g", "i-w"]);
  // i-w cancelado (prova): sai. Contagem fantasma acabou.
  assert.deepEqual(mesa.foreignIds(lines, m, [], new Set(["i-w"])), ["i-g"]);
  // Mandado junto: sai.
  assert.deepEqual(mesa.foreignIds(lines, { ...m, together: ["i-g", "i-w"] }, [], new Set()), []);
  // POST /items em duvida: a leitura pode mostrar o item deste modal; so a base vale.
  assert.deepEqual(mesa.foreignIds(lines, table({ orderId: "o-1", base: ["i-w"], own: ["i-a"], doubt: "b" }), [], new Set()), ["i-w"]);
  // Antes de os pedidos carregarem: a lista de mesas.
  assert.deepEqual(mesa.foreignIds(null, table(), ["i-z"], new Set()), ["i-z"]);
});

test("33: depois de um POST /items, o item deste modal e o que bate com o corpo; o resto novo e de outra pessoa", () => {
  const response = order("o-1", "DRAFT", [["i-a", "a", 1000], ["i-g", "chopp", 2400], ["i-b", "b", 1000]]);
  assert.deepEqual(mesa.itemsAfterAdd(response, new Set(["i-a"]), { productId: "b", quantity: 1 }), { mine: "i-b", others: ["i-g"] });
  assert.deepEqual(mesa.itemsAfterAdd(response, new Set(["i-a", "i-b"]), { productId: "b", quantity: 1 }), { mine: null, others: ["i-g"] });
});

test("24/44: o rascunho de pedido deste modal: ainda rascunho, enviado por outra pessoa, ou cancelado", () => {
  assert.equal(mesa.orderFate([order("o-1", "DRAFT", [])], "o-1"), "draft");
  assert.equal(mesa.orderFate([order("o-1", "SENT", [])], "o-1"), "left");
  assert.equal(mesa.orderFate([order("o-1", "IN_PREPARATION", [])], "o-1"), "left");
  assert.equal(mesa.orderFate([order("o-1", "CANCELLED", [])], "o-1"), "cancelled");
  assert.equal(mesa.orderFate([], "o-1"), "cancelled");
});

test("3/6/7: duas copias do progresso se juntam sem esquecer passo feito; as chaves de cada passo ficam", () => {
  const here = { ...mesa.EMPTY_PROGRESS, sent: [], sessionId: "s-03", keys: { a: "k-a" } };
  const there = { ...mesa.EMPTY_PROGRESS, sessionId: "s-03", orderId: "o-1", base: ["i-w"], sent: ["a"], own: ["i-a"], keys: { b: "k-b" } };
  const merged = mesa.mergeProgress(here, there);
  assert.equal(merged.orderId, "o-1");
  assert.deepEqual(merged.sent, ["a"]);
  assert.deepEqual(merged.own, ["i-a"]);
  assert.deepEqual(merged.base, ["i-w"]);
  assert.deepEqual(merged.keys, { a: "k-a", b: "k-b" });
  // Pedido que ja saiu de DRAFT nao volta pela copia velha.
  const gone = mesa.mergeProgress({ ...here, gone: ["o-1"] }, there);
  assert.equal(gone.orderId, null);
  assert.deepEqual(gone.sent, []);
});

test("as linhas pendentes nao contam o que ja esta no rascunho nem o que ja foi para a cozinha; a rodada muda a chave", () => {
  const draft = mesaDraft({ sent: ["a"], launched: ["b"] }, [line("a"), line("b"), line("c")]);
  assert.deepEqual(mesa.pendingLines(draft).map((item) => item.key), ["c"]);
  assert.notEqual(mesa.mesaIdentity("open", { key: "d1" }, ["t1", 2]), mesa.mesaIdentity("open", { key: "d1" }, ["t1", 2], 1));
  assert.equal(mesa.mesaIdentity("open", { key: "d1" }, ["t1", 2], 0), mesa.mesaIdentity("open", { key: "d1" }, ["t1", 2]));
});

test("10/13/25: linha ja no servidor nunca vira 'ruim', nunca e reprecificada e nao trava o Falta; carregar limpa a marca velha", () => {
  let draft = mesaDraft({ sent: ["a"] });
  draft = reduceDraft(draft, { type: "mark", problems: { a: { kind: "soldout" }, b: { kind: "refused" } } });
  assert.equal(draft.lines[0].bad ?? null, null, "a linha enviada ganhou marca");
  assert.deepEqual(draft.lines[1].bad, { kind: "refused" });
  const priced = { ...mesaDraft({ sent: ["a"] }), lines: [line("a", { bad: { kind: "price", toCents: 1500 } }), line("b")] };
  const accepted = reduceDraft(priced, { type: "acceptPrice", key: "a" });
  assert.equal(accepted.lines[0].unitCents, 1000, "a linha enviada foi reprecificada");
  const loaded = reduceDraft(mesaDraft(), { type: "load", draft: priced });
  assert.equal(loaded.lines[0].bad, null, "a marca gravada na linha enviada voltou");
  // O Falta so conta linha ruim fora do servidor.
  const stuck = { ...mesaDraft({ sent: ["a"] }), lines: [line("a", { bad: { kind: "soldout" } }), line("b")] };
  const ctx = { canReceive: true, mesa: { view: view(), locked: false, canReopen: true, foreign: 0 } };
  assert.equal(rules.missing(stuck, ctx), null);
});

test("15/42: conta travada vem antes de 'um produto' (com a permissao, reabrir; sem, trocar de mesa); rascunho alheio vem depois", () => {
  const empty = { ...mesaDraft(), lines: [] };
  const locked = (canReopen) => ({ canReceive: true, mesa: { view: view({ requested: true }), locked: true, canReopen, foreign: 0 } });
  assert.deepEqual(rules.missing(empty, locked(true)), { code: "reopenBill", name: "03", focus: "reopen", client: true });
  assert.deepEqual(rules.missing(empty, locked(false)), { code: "reopenBillAsk", name: "03", focus: "table", client: true });
  // Com a intencao de reabrir, volta a pedir o produto.
  const intent = { ...empty, table: table({}, { reopen: true }) };
  assert.deepEqual(rules.missing(intent, locked(true)), { code: "product", focus: "search" });
  // Rascunho alheio: nao trava a ida aos itens (Q4): depois do produto.
  const foreign = { canReceive: true, mesa: { view: view(), locked: false, canReopen: true, foreign: 1 } };
  assert.deepEqual(rules.missing(empty, foreign), { code: "product", focus: "search" });
  // Mesa virada e cobranca viva tambem vem antes do produto.
  assert.equal(rules.missing(empty, { canReceive: true, mesa: { view: view(), locked: false, canReopen: true, foreign: 0, turn: "turned" } }).code, "tableTurned");
  assert.equal(rules.missing(empty, { canReceive: true, mesa: { view: view(), locked: false, canReopen: true, foreign: 0, charge: true } }).code, "chargeLive");
  // Canal que sumiu vence tudo (nem consertar linha adianta).
  const bad = { ...mesaDraft(), lines: [line("a", { bad: { kind: "soldout" } })] };
  assert.equal(rules.missing(bad, { canReceive: true, channelOff: true }).code, "channelOff");
});

function fakeStorage() {
  const map = new Map();
  return {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => map.set(key, String(value)),
    removeItem: (key) => map.delete(key),
    key: (index) => [...map.keys()][index] ?? null,
    get length() {
      return map.size;
    },
  };
}

test("70: o teto da espera nunca apaga rascunho de mesa com passo no servidor (fica fora da conta dos 10)", () => {
  const storage = fakeStorage();
  const started = { ...mesaDraft({ sessionId: "s-03", orderId: "o-1", sent: ["a"] }), key: "mesa-1" };
  store.holdDraft(started, { storage, now: 1_000 });
  for (let index = 0; index < 11; index += 1) {
    const other = { ...newDraft({ owner: OWNER, channel: "balcao", brandId: null, now: 2_000 + index, key: `b${index}` }), lines: [line("x")] };
    store.holdDraft(other, { storage, now: 2_000 + index });
  }
  const held = store.readHeld(OWNER, { storage, now: 3_000 });
  assert.ok(held.some((draft) => draft.key === "mesa-1"), "a mesa comecada foi apagada pelo teto");
  assert.equal(held.filter((draft) => draft.channel === "balcao").length, 10);
});

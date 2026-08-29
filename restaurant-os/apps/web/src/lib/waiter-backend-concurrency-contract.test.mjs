import assert from "node:assert/strict";
import { readFile as bytesDoArquivoAsync } from "node:fs/promises";
import test from "node:test";

/*
 * CRLF NORMALIZADO NA LEITURA (29/08/2026). A arvore no Windows vem em CRLF
 * e os recortes deste contrato (indexOf/slice/regex com \n) sao escritos em
 * LF: sem isto ele reprova nesta maquina e passa no CI — o falso vermelho que
 * ensina a ignorar o CI. Mesma cura de
 * `platform-provisioning-contract.test.mjs`; nenhuma assercao muda.
 */
const readFile = async (alvo, opcoes) => {
  const bruto = await bytesDoArquivoAsync(alvo, opcoes);
  return typeof bruto === "string" ? bruto.replace(/\r\n/g, "\n") : bruto;
};

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

const orders = await read(
  "../../../../services/api/src/orders/orders.service.ts",
);
const kitchen = await read(
  "../../../../services/api/src/kitchen/kitchen.service.ts",
);
const sessions = await read(
  "../../../../services/api/src/table-sessions/table-sessions.service.ts",
);
const bills = await read("../../../../services/api/src/bills/bills.service.ts");
const checkout = await read("../waiter/routes/WaiterCheckout.tsx");

function section(source, start, end) {
  const startAt = source.search(start);
  assert.notEqual(startAt, -1, `inicio ausente: ${start}`);
  const remainder = source.slice(startAt);
  const endAt = remainder.search(end);
  assert.notEqual(endAt, -1, `fim ausente: ${end}`);
  return remainder.slice(0, endAt);
}

test("envio serializa com fechamento e transferencia antes de criar tickets", () => {
  const send = section(orders, /async send\(user:/, /\n\s*async cancel\(/);
  const billLock = send.indexOf("lockBillForUpdate(");
  const tableLock = send.indexOf("lockRestaurantTableForUpdate(");
  const orderLock = send.indexOf('FROM "Order"');
  const firstEffect = send.indexOf("tx.kitchenTicket.create(");

  assert.ok(
    billLock >= 0 && tableLock >= 0 && orderLock >= 0 && firstEffect >= 0,
  );
  assert.ok(
    billLock < tableLock && tableLock < orderLock && orderLock < firstEffect,
  );
  assert.match(send, /currentOrder\.status !== OrderStatus\.DRAFT/);
  assert.match(
    send,
    /currentOrder\.session\.table\.currentSessionId !== tableSessionId/,
  );
  assert.match(
    send,
    /currentOrder\.session\.status !== TableSessionStatus\.OPEN/,
  );
  assert.match(
    send,
    /currentOrder\.session\.tableId !== session\.tableId/,
    "o envio nao pode escrever em uma mesa transferida que nao foi bloqueada",
  );
});

test("criacao de rascunho serializa com encerramento da sessao", () => {
  const create = section(orders, /async create\(user:/, /\n\s*async addItem\(/);
  const billLock = create.indexOf("lockBillForUpdate(");
  const tableLock = create.indexOf("lockRestaurantTableForUpdate(");
  const firstEffect = create.indexOf("tx.order.create(");
  assert.ok(billLock >= 0 && tableLock >= 0 && firstEffect >= 0);
  assert.ok(billLock < tableLock && tableLock < firstEffect);
  assert.match(create, /currentSession\.status !== TableSessionStatus\.OPEN/);
  assert.match(
    create,
    /currentSession\.table\.currentSessionId !== dto\.tableSessionId/,
  );
  assert.match(create, /const concurrentDraft = await tx\.order\.findFirst/);
});

test("mutacoes do rascunho serializam conta, mesa, pedido e item", () => {
  const lockDraft = section(
    orders,
    /private async lockDraftTableOrderForMutation\(/,
    /\n\s*private async ensureSessionOpen\(/,
  );
  const billLock = lockDraft.indexOf("lockBillForUpdate(");
  const tableLock = lockDraft.indexOf("lockRestaurantTableForUpdate(");
  const orderLock = lockDraft.indexOf('FROM "Order"');
  const orderReload = lockDraft.indexOf("tx.order.findFirst(");

  assert.ok(
    billLock >= 0 && tableLock >= 0 && orderLock >= 0 && orderReload >= 0,
  );
  assert.ok(
    billLock < tableLock && tableLock < orderLock && orderLock < orderReload,
  );
  assert.match(lockDraft, /currentOrder\.status !== OrderStatus\.DRAFT/);
  assert.match(
    lockDraft,
    /currentSession\.status !== TableSessionStatus\.OPEN/,
  );
  assert.match(
    lockDraft,
    /currentSession\.table\.currentSessionId !== expected\.tableSessionId/,
  );
  assert.match(lockDraft, /currentBill\.id !== expected\.billId/);

  const addItem = section(orders, /async addItem\(/, /\n\s*async updateItem\(/);
  assert.ok(
    addItem.indexOf("lockDraftTableOrderForMutation(") <
      addItem.indexOf("tx.orderItem.create("),
  );

  const updateItem = section(
    orders,
    /async updateItem\(/,
    /\n\s*async cancelItem\(/,
  );
  assert.ok(
    updateItem.indexOf("lockDraftTableOrderForMutation(") <
      updateItem.indexOf("tx.orderItem.findFirst(") &&
      updateItem.indexOf("tx.orderItem.findFirst(") <
        updateItem.indexOf("tx.orderItem.update("),
  );
  assert.match(updateItem, /status: OrderItemStatus\.DRAFT/);

  const cancelItem = section(orders, /async cancelItem\(/, /\n\s*async send\(/);
  assert.ok(
    cancelItem.indexOf("lockDraftTableOrderForMutation(") <
      cancelItem.indexOf("tx.orderItem.findFirst(") &&
      cancelItem.indexOf("tx.orderItem.findFirst(") <
        cancelItem.indexOf("tx.orderItem.update("),
  );
  assert.match(cancelItem, /status: OrderItemStatus\.DRAFT/);
});

test("retry da entrega do garcom e idempotente na mesma sessao", () => {
  const readyScope = section(
    sessions,
    /async readyTicketScope\(/,
    /\n\s*async findBill\(/,
  );
  assert.match(
    readyScope,
    /ticket\.status !== KitchenTicketStatus\.READY[\s\S]*?ticket\.status !== KitchenTicketStatus\.DELIVERED/,
  );

  // A ORDEM e o contrato, e ela nao mudou: a convergencia (repetir o que ja
  // aconteceu) tem de ser decidida ANTES da guarda estrita. Invertidas, um
  // retry legitimo levaria 409 e a tela mandaria refazer trabalho ja feito.
  //
  // O que mudou em 09/08/2026 foi a EXPRESSAO da convergencia: era a
  // comparacao literal `ticket.status === KitchenTicketStatus.DELIVERED`
  // condicionada a `expectedTableSessionId` (so o modo garcom); virou
  // `jaCumprido`, sem condicao de origem, porque o passe do KDS ganhou fila
  // offline e reenvia pelo mesmo motivo — a resposta 2xx que se perdeu.
  const deliver = section(kitchen, /async deliverTicket\(/, /\n\s*\/\*\*/);
  const idempotent = deliver.indexOf(
    "this.jaCumprido(ticket.status, KitchenTicketStatus.DELIVERED)",
  );
  const readyGuard = deliver.indexOf(
    "ticket.status !== KitchenTicketStatus.READY",
  );

  assert.ok(idempotent >= 0 && readyGuard >= 0 && idempotent < readyGuard);
  // A trava do garcom continua escopada pela sessao esperada quando ela vem —
  // e o que prova que o ticket nao trocou de mesa no meio do caminho.
  assert.match(deliver, /expectedTableSessionId\s*$/m);
  assert.match(deliver, /restaurant_order\."tableSessionId" = \$\{expectedTableSessionId\}/);
  assert.match(deliver, /if \(result\.alreadyDelivered\)/);

  // `jaCumprido` so pode responder "ja aconteceu" para quem chegou ao alvo ou
  // passou dele. Se ele virasse um "sempre true", a guarda estrita acima nunca
  // seria alcancada e nao haveria teste aqui para perceber.
  const convergencia = section(
    kitchen,
    /private jaCumprido\(/,
    /\n\s*\/\*\*/,
  );
  assert.match(convergencia, /return atual >= desejado;/);
  assert.match(convergencia, /if \(atual < 0 \|\| desejado < 0\) return false;/);
});

test("fechamento e retomada revalidam estado terminal sob lock", () => {
  const close = section(sessions, /async close\(user:/, /\n\s*async cancel\(/);
  assert.ok(
    close.indexOf("lockBillForUpdate(") <
      close.indexOf("lockRestaurantTableForUpdate("),
  );
  assert.match(close, /currentSession\.table\.currentSessionId !== id/);
  assert.match(close, /status: OrderStatus\.DRAFT/);
  assert.match(close, /KitchenTicketStatus\.READY/);

  const resume = section(
    bills,
    /async resume\(user:/,
    /\n\s*async applyDiscount\(/,
  );
  assert.match(resume, /lockRestaurantTableForUpdate\(/);
  assert.match(
    resume,
    /currentSession\.table\.currentSessionId !== tableSessionId/,
  );
  assert.match(resume, /recalculateBill\(/);
  assert.match(resume, /recalculated\.status === BillStatus\.CLOSED/);
  assert.match(resume, /recalculated\.closedAt/);
});

test("cancelamento, solicitacao e fechamento preservam Bill -> Table", () => {
  const cancel = section(
    sessions,
    /async cancel\(user:/,
    /\n\s*async transfer\(/,
  );
  assert.ok(
    cancel.indexOf("lockBillForUpdate(") <
      cancel.indexOf("lockRestaurantTableForUpdate("),
  );
  assert.match(cancel, /const currentBlockingOrders =/);
  assert.ok(
    cancel.indexOf("const currentBlockingOrders =") <
      cancel.indexOf("tx.tableSession.update("),
  );

  const request = section(
    bills,
    /async requestPayment\(/,
    /\n\s*async resume\(/,
  );
  assert.ok(
    request.indexOf("recalculateBill(") <
      request.indexOf("lockRestaurantTableForUpdate("),
  );
  assert.match(
    request,
    /currentSession\.table\.currentSessionId !== tableSessionId/,
  );

  const closeBill = section(
    bills,
    /async close\(user:/,
    /\n\s*private async getBillForAction/,
  );
  assert.ok(
    closeBill.indexOf("recalculateBill(") <
      closeBill.indexOf("lockRestaurantTableForUpdate("),
  );
  assert.match(
    closeBill,
    /currentSession\.table\.status !== TableStatus\.WAITING_PAYMENT/,
  );
});

test("merge bloqueia contas ordenadas antes de mesas ordenadas", () => {
  const merge = section(
    sessions,
    /async merge\(user:/,
    /\n\s*private assertSessionsCanMerge/,
  );
  assert.ok(
    merge.indexOf("for (const billId of") <
      merge.indexOf("for (const tableId of"),
  );
});

test("dinheiro envia o valor recebido ao backend para a regra canonica de troco", () => {
  const pay = section(
    checkout,
    /const pay = useMutation/,
    /\n\s*const finishTable/,
  );
  assert.match(
    pay,
    /api\.registerBillPayment\(\s*token \?\? "",\s*bill\.id,\s*payment,\s*\)/,
  );
  assert.match(
    pay,
    /api\.confirmBillPaymentIntent\(\s*updated\.id,\s*payment,\s*idempotencyKey/,
  );
  assert.doesNotMatch(
    pay,
    /registerBillPayment\([\s\S]{0,120}amountCents:\s*appliedAmountCents/,
  );
});

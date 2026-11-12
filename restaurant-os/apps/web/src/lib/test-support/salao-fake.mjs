import { click, waitFor } from "./component-harness.mjs";
import { $, $$, button, setupNovoPedido, tile } from "./novo-pedido-fixture.mjs";

/*
 * O SALAO DE MENTIRA DOS TESTES DA MESA (W4, 09/11/2026; fiel ao servidor na
 * revisao da Mesa, achado 28).
 *
 * Responde as rotas do salao como o servidor, e RECUSA o que ele recusa:
 * - toda escrita exige a chave (400 "Idempotency-Key e obrigatorio...");
 * - o recibo e por (rota, chave) com a impressao do corpo: a mesma chave
 *   devolve a mesma resposta sem repetir o efeito; a mesma chave com outro
 *   corpo (ou em outro pedido) e 409 IDEMPOTENCY_FINGERPRINT_MISMATCH. Abrir a
 *   mesa e reabrir a conta tambem tem recibo (`@RequireTransactionalMutations`).
 *   Se a tela mandar chave nova numa retentativa, a linha DUPLICA aqui, e o
 *   teste pega;
 * - abrir: so com a permissao (403), nunca mesa ocupada (409), bloqueada ou
 *   suja com a limpeza exigida (400);
 * - `POST /orders`: sessao aberta, conta nao fechada e a regra da conta pedida
 *   (`ensureOrderingAllowed`: conta pedida ou mesa esperando pagamento recusa
 *   sem `allowAfter`); devolve o rascunho que a sessao ja tem;
 * - itens e envio so em pedido DRAFT ("Pedido em draft nao encontrado",
 *   "Apenas pedidos em draft podem ser enviados"), com a mesma regra da conta;
 *   envio sem itens recusa;
 * - soma a conta pela regra de `recalculateBill` (`orders.service` e
 *   `bills.service`): os itens so entram na conta no envio (`PATCH /send`); a
 *   taxa de servico acompanha o subtotal enquanto a conta esta aberta
 *   (`Math.round(subtotal * pct / 100)`) e trava na conta pedida; total =
 *   max(subtotal + taxa - desconto, 0);
 * - sem `bill.view` (`billView: false`) a conta nao viaja na lista de mesas e
 *   a leitura da conta recusa (403).
 * As leituras (GET) nao entram em `log` (que e so das escritas): ficam em
 * `reads`, para a prova esperar a releitura em vez de um relogio.
 */

export const PRICES = { trufada: 2890, coca: 800, smash: 3890 };
export const NAMES = { trufada: "Batata Trufada", coca: "Coca-Cola Lata", smash: "Smash Duplo", chopp: "Chopp" };
export const offline = () => Object.assign(new Error("rede"), { status: 0 });
export const refused = (message, status = 400, payload = undefined) => () =>
  Object.assign(new Error(message), { status, ...(payload ? { payload } : {}) });

const REQUESTED = ["PAYMENT_REQUESTED", "PARTIALLY_PAID"];
const HARD_CLOSED = ["PAID", "CLOSED", "CANCELLED"];

export function salao({ tables, sessions = [], allowAfter = false, pct = 10, billView = true, canOpen = true, requireClean = true }) {
  let next = 1;
  const id = (prefix) => `${prefix}-${next++}`;
  const log = [];
  const reads = [];
  const receipts = new Map();
  const failures = [];
  // A conta da sessao pode demorar a recarregar (rede lenta): o teste segura.
  let sessionGate = null;
  let billGate = null;
  const recalc = (bill) => {
    bill.subtotalCents = bill.items.reduce((sum, item) => sum + item.totalCents, 0);
    // O servico DESTA conta (`PATCH /bills/:id/service`) vence o da filial e
    // vale com a conta pedida (`recalculateBill` de `bills.service`).
    if (typeof bill.serviceFeeOverridePercent === "number") {
      bill.serviceFeeCents = Math.round(bill.subtotalCents * (bill.serviceFeeOverridePercent / 100));
    } else if (bill.status === "OPEN") bill.serviceFeeCents = Math.round(bill.subtotalCents * (pct / 100));
    bill.totalCents = Math.max(bill.subtotalCents + bill.serviceFeeCents - bill.discountCents, 0);
  };
  const billItem = (item) => ({
    id: `bi-${item.id}`,
    nameSnapshot: item.product?.name ?? item.productId,
    quantity: item.quantity,
    unitPriceCents: item.unitPriceCents,
    totalCents: item.totalCents,
  });
  const state = {
    tables: tables.map((table, index) => ({ sortOrder: index + 1, currentSessionId: null, status: "AVAILABLE", ...table })),
    sessions: new Map(
      sessions.map((config) => {
        const session = structuredClone(config);
        session.status = session.status ?? "OPEN";
        const status = session.bill.status ?? "OPEN";
        // A conta nasce dos itens ja enviados, somada aberta; a conta pedida
        // trava a taxa no valor da hora do pedido.
        session.bill = {
          id: session.bill.id,
          status: "OPEN",
          discountCents: session.bill.discountCents ?? 0,
          serviceFeeCents: 0,
          paidCents: session.bill.paidCents ?? 0,
          splits: session.bill.splits ?? [],
          paymentCharges: session.bill.paymentCharges ?? [],
          items: session.orders
            .filter((order) => order.status !== "DRAFT" && order.status !== "CANCELLED")
            .flatMap((order) => order.items.filter((item) => item.status !== "CANCELLED").map(billItem)),
        };
        recalc(session.bill);
        session.bill.status = status;
        return [session.id, session];
      }),
    ),
  };
  const tableOf = (tableId) => state.tables.find((table) => table.id === tableId);
  const findOrder = (orderId) => {
    for (const session of state.sessions.values()) {
      const order = session.orders.find((item) => item.id === orderId);
      if (order) return { session, order };
    }
    return null;
  };
  const fail = (message, status = 400, payload = undefined) =>
    Object.assign(new Error(message), { status, ...(payload ? { payload } : {}) });
  // `ensureOrderingAllowed` do servidor.
  const ensureOrdering = (session) => {
    if (HARD_CLOSED.includes(session.bill.status)) throw fail("A conta já foi fechada. Não é possível alterar pedidos.");
    const table = tableOf(session.tableId);
    const requested = REQUESTED.includes(session.bill.status) || table?.status === "WAITING_PAYMENT";
    if (requested && !allowAfter) throw fail("A conta já foi solicitada. Não é possível alterar pedidos.");
  };
  const view = () =>
    state.tables.map((table) => {
      const session = table.currentSessionId ? state.sessions.get(table.currentSessionId) : null;
      return {
        ...table,
        sessions: session
          ? [
              {
                id: session.id,
                partySize: session.partySize,
                openedAt: session.openedAt,
                status: session.status,
                ...(billView
                  ? {
                      bill: {
                        id: session.bill.id,
                        status: session.bill.status,
                        totalCents: session.bill.totalCents,
                        paidCents: session.bill.paidCents,
                      },
                    }
                  : {}),
                orders: session.orders.map((order) => ({
                  id: order.id,
                  status: order.status,
                  items: order.items.map((item) => ({ id: item.id, quantity: item.quantity, status: item.status })),
                })),
              },
            ]
          : [],
      };
    });
  // A rota de cada escrita (o escopo do recibo, como o servidor).
  const scopeOf = (method, path) =>
    `${method} ${path.replace(/^\/orders\/[^/]+\//, "/orders/:id/").replace(/^\/bills\/[^/]+\//, "/bills/:id/")}`;
  const apply = (method, path, body) => {
    if (method === "POST" && path === "/table-sessions/open") {
      if (!canOpen) throw fail("Sem permissao para abrir a mesa", 403);
      const table = tableOf(body.tableId);
      if (!table) throw fail("Mesa não encontrada", 404);
      if (table.currentSessionId) throw fail("Mesa já possui sessão aberta", 409);
      if (table.status === "BLOCKED") throw fail("Mesa bloqueada");
      if (table.status === "DIRTY" && requireClean) throw fail("Mesa suja. Marque como disponível antes de abrir");
      const session = {
        id: id("s"),
        tableId: table.id,
        status: "OPEN",
        partySize: body.partySize,
        openedAt: new Date().toISOString(),
        bill: {
          id: id("bill"),
          status: "OPEN",
          discountCents: 0,
          serviceFeeCents: 0,
          subtotalCents: 0,
          totalCents: 0,
          paidCents: 0,
          splits: [],
          paymentCharges: [],
          items: [],
        },
        orders: [],
      };
      state.sessions.set(session.id, session);
      table.currentSessionId = session.id;
      table.status = "OCCUPIED";
      return { id: session.id };
    }
    if (method === "POST" && path === "/orders") {
      const session = state.sessions.get(body.tableSessionId);
      if (!session || session.status !== "OPEN") throw fail("Sessão de mesa aberta não encontrada");
      ensureOrdering(session);
      const draft = session.orders.find((order) => order.status === "DRAFT");
      if (draft) return structuredClone(draft);
      const order = { id: id("o"), status: "DRAFT", tableSessionId: session.id, items: [] };
      session.orders.push(order);
      return structuredClone(order);
    }
    let match = /^\/orders\/([^/]+)\/items$/.exec(path);
    if (method === "POST" && match) {
      const found = findOrder(match[1]);
      if (!found || found.order.status !== "DRAFT") throw fail("Pedido em draft não encontrado");
      ensureOrdering(found.session);
      const unit = PRICES[body.productId] ?? 1000;
      found.order.items.push({
        id: id("i"),
        productId: body.productId,
        quantity: body.quantity,
        notes: body.notes ?? null,
        status: "DRAFT",
        unitPriceCents: unit,
        totalCents: unit * body.quantity,
        product: { name: NAMES[body.productId] ?? body.productId },
      });
      return structuredClone(found.order);
    }
    match = /^\/orders\/([^/]+)\/send$/.exec(path);
    if (method === "PATCH" && match) {
      const found = findOrder(match[1]);
      if (!found) throw fail("Pedido não encontrado", 404);
      const { session, order } = found;
      if (order.status !== "DRAFT") throw fail("Apenas pedidos em draft podem ser enviados");
      if (session.status !== "OPEN") throw fail("Sessão da mesa não está aberta");
      ensureOrdering(session);
      const items = order.items.filter((item) => item.status === "DRAFT");
      if (!items.length) throw fail("Pedido sem itens para enviar");
      order.status = "SENT";
      order.fulfillmentNote = body?.note ?? null;
      for (const item of items) {
        item.status = "SENT";
        session.bill.items.push(billItem(item));
      }
      recalc(session.bill);
      tableOf(session.tableId).status = "ORDER_IN_PROGRESS";
      return structuredClone(order);
    }
    match = /^\/bills\/([^/]+)\/resume$/.exec(path);
    if (method === "PATCH" && match) {
      const session = [...state.sessions.values()].find((item) => item.bill.id === match[1]);
      if (!session) throw fail("Conta não encontrada", 404);
      if (session.bill.status === "CANCELLED") throw fail("Conta cancelada", 400, { code: "BILL_CANCELLED" });
      if (session.bill.status === "CLOSED") throw fail("Conta já fechada", 400, { code: "BILL_ALREADY_CLOSED" });
      session.bill.status = "OPEN";
      recalc(session.bill);
      const table = tableOf(session.tableId);
      if (table.status === "WAITING_PAYMENT") table.status = "OCCUPIED";
      return { id: session.bill.id, status: "OPEN" };
    }
    // O desconto desta conta (contrato 4): valor absoluto, sobre o subtotal, com motivo.
    match = /^\/bills\/([^/]+)\/discount$/.exec(path);
    if (method === "PATCH" && match) {
      const session = [...state.sessions.values()].find((item) => item.bill.id === match[1]);
      if (!session) throw fail("Conta não encontrada", 404);
      if (body.discountCents > session.bill.subtotalCents) throw fail("O desconto é maior que os itens da conta.", 400, { code: "DISCOUNT_OVER_ITEMS" });
      if (body.discountCents >= 5000 && !body.approvalToken) throw fail("Este desconto precisa da aprovação do gerente.", 403, { code: "APPROVAL_REQUIRED" });
      session.bill.discountCents = body.discountCents;
      session.bill.discountReason = body.reason ?? null;
      recalc(session.bill);
      return structuredClone(session.bill);
    }
    // O servico desta conta (contrato 3): valor absoluto, sem chave (repetir grava o mesmo).
    match = /^\/bills\/([^/]+)\/service$/.exec(path);
    if (method === "PATCH" && match) {
      const session = [...state.sessions.values()].find((item) => item.bill.id === match[1]);
      if (!session) throw fail("Conta não encontrada", 404);
      if (session.bill.status === "CLOSED") throw fail("Conta já fechada", 400, { code: "BILL_ALREADY_CLOSED" });
      session.bill.serviceFeeOverridePercent = body.servicePercent;
      session.bill.serviceReason = body.reason ?? null;
      recalc(session.bill);
      return structuredClone(session.bill);
    }
    throw new Error(`rota inesperada ${method} ${path}`);
  };
  const server = async (path, init) => {
    if (path === "GET /tables") {
      reads.push({ path: "/tables", at: Date.now() });
      return structuredClone(view());
    }
    const method = init.method ?? "GET";
    const sessionOrders = /^\/orders\/session\/(.+)$/.exec(path);
    if (sessionOrders) {
      reads.push({ path, at: Date.now() });
      if (sessionGate) await sessionGate.promise;
      // Como o servidor (`ensureSessionOpen`): sessao fechada ou cancelada nao se le.
      const session = state.sessions.get(sessionOrders[1]);
      if (!session || session.status !== "OPEN") throw fail("Sessão de mesa aberta não encontrada");
      return structuredClone(session.orders);
    }
    // `GET /orders/:id`: um pedido, em qualquer estado da sessao.
    const oneOrder = /^\/orders\/([^/]+)$/.exec(path);
    if (oneOrder && method === "GET") {
      reads.push({ path, at: Date.now() });
      const found = findOrder(oneOrder[1]);
      if (!found) throw fail("Pedido não encontrado", 404);
      return structuredClone(found.order);
    }
    const sessionBill = /^\/(?:table-sessions\/([^/]+)\/bill|bills\/session\/([^/]+))$/.exec(path);
    if (sessionBill && method === "GET") {
      reads.push({ path, at: Date.now() });
      if (billGate) await billGate.promise;
      if (!billView) throw Object.assign(new Error("Sem permissao"), { status: 403 });
      return structuredClone(state.sessions.get(sessionBill[1] ?? sessionBill[2])?.bill ?? null);
    }
    const body = init.body === undefined ? undefined : structuredClone(init.body);
    log.push({ method, path, body, key: init.idempotencyKey });
    const failure = failures.findIndex((item) => item.when(method, path, body));
    const rule = failure >= 0 ? failures.splice(failure, 1)[0] : null;
    if (rule && !rule.afterCommit) throw rule.error();
    if (!init.idempotencyKey) throw fail("Idempotency-Key e obrigatorio para este comando.");
    const scope = scopeOf(method, path);
    const receiptKey = `${scope} ${init.idempotencyKey}`;
    // O comprovante do gerente fica fora da impressao digital (contrato 2 e 8.4).
    const printed = body && typeof body === "object" ? { ...body } : body;
    if (printed && typeof printed === "object") delete printed.approvalToken;
    const fingerprint = JSON.stringify([path, printed ?? null]);
    let result;
    const kept = receipts.get(receiptKey);
    if (kept) {
      if (kept.fingerprint !== fingerprint) {
        throw fail("A chave ja foi usada com outro comando.", 409, { code: "IDEMPOTENCY_FINGERPRINT_MISMATCH" });
      }
      result = structuredClone(kept.result);
    } else {
      // Recusa nao grava recibo (a transacao do servidor volta inteira).
      result = apply(method, path, body);
      receipts.set(receiptKey, { fingerprint, result: structuredClone(result) });
    }
    if (rule?.afterCommit) throw rule.error();
    return result;
  };
  const gate = () => {
    let release;
    const promise = new Promise((done) => (release = done));
    return { promise, release };
  };
  const sessionOf = (tableId) => {
    const table = tableOf(tableId);
    return table?.currentSessionId ? state.sessions.get(table.currentSessionId) ?? null : null;
  };
  return {
    server,
    log,
    state,
    /** Falha a proxima chamada que casar; `afterCommit` = gravou e a resposta se perdeu. */
    fail: (when, error = offline, afterCommit = false) => failures.push({ when, error, afterCommit }),
    calls: (pattern) => log.filter((entry) => pattern.test(`${entry.method} ${entry.path}`)),
    /** As leituras feitas (GET), separadas das escritas. */
    reads: (pattern) => reads.filter((entry) => pattern.test(entry.path)),
    /** Segura a leitura dos pedidos da sessao ate `release()`. */
    holdSession: () => {
      const held = gate();
      sessionGate = held;
      return () => {
        sessionGate = null;
        held.release();
      };
    },
    /** Segura a leitura da conta ate `release()`. */
    holdBill: () => {
      const held = gate();
      billGate = held;
      return () => {
        billGate = null;
        held.release();
      };
    },
    orderOf: (tableId) => sessionOf(tableId)?.orders ?? [],
    /** A conta da mesa agora (a do servidor de mentira). */
    billOf: (tableId) => sessionOf(tableId)?.bill ?? null,
    sessionOf,
    tableOf,
    recalc,
    /* --- o que outro aparelho faz no meio (o garcom, o caixa) --- */
    /** O garcom envia o rascunho da sessao pelo app dele. */
    waiterSend: (tableId) => {
      const session = sessionOf(tableId);
      const order = session.orders.find((item) => item.status === "DRAFT");
      order.status = "SENT";
      for (const item of order.items) {
        if (item.status !== "DRAFT") continue;
        item.status = "SENT";
        session.bill.items.push(billItem(item));
      }
      recalc(session.bill);
      return order;
    },
    /** O garcom lanca um item no rascunho da sessao (o mesmo pedido DRAFT). */
    waiterAdd: (tableId, item) => {
      const session = sessionOf(tableId);
      let order = session.orders.find((entry) => entry.status === "DRAFT");
      if (!order) {
        order = { id: id("o"), status: "DRAFT", tableSessionId: session.id, items: [] };
        session.orders.push(order);
      }
      order.items.push({ status: "DRAFT", notes: null, ...item });
      return order;
    },
    /** Alguem cancela a sessao da mesa (a mesa volta a livre; o rascunho e cancelado junto). */
    cancelSession: (tableId) => {
      const table = tableOf(tableId);
      const session = state.sessions.get(table.currentSessionId);
      session.status = "CANCELLED";
      session.bill.status = "CANCELLED";
      for (const order of session.orders) if (order.status === "DRAFT") order.status = "CANCELLED";
      table.currentSessionId = null;
      table.status = "AVAILABLE";
      return session;
    },
    /** A mesa virou: a sessao fechou e outro cliente sentou (sessao nova). */
    turnOver: (tableId, sessionId = "s-new") => {
      const table = tableOf(tableId);
      const old = state.sessions.get(table.currentSessionId);
      old.status = "CLOSED";
      old.bill.status = "CLOSED";
      const fresh = {
        id: sessionId,
        tableId,
        status: "OPEN",
        partySize: 2,
        openedAt: new Date().toISOString(),
        bill: {
          id: `bill-${sessionId}`,
          status: "OPEN",
          discountCents: 0,
          serviceFeeCents: 0,
          subtotalCents: 0,
          totalCents: 0,
          paidCents: 0,
          splits: [],
          paymentCharges: [],
          items: [],
        },
        orders: [],
      };
      state.sessions.set(fresh.id, fresh);
      table.currentSessionId = fresh.id;
      table.status = "OCCUPIED";
      return fresh;
    },
    /** A conta da mesa foi para outra mesa (transferencia da sessao). */
    transfer: (fromId, toId) => {
      const from = tableOf(fromId);
      const to = tableOf(toId);
      const session = state.sessions.get(from.currentSessionId);
      session.tableId = toId;
      to.currentSessionId = session.id;
      to.status = from.status;
      from.currentSessionId = null;
      from.status = "AVAILABLE";
      return session;
    },
    /** O caixa pede a conta (a taxa trava no valor da hora). */
    requestBill: (tableId) => {
      const session = sessionOf(tableId);
      recalc(session.bill);
      session.bill.status = "PAYMENT_REQUESTED";
      tableOf(tableId).status = "WAITING_PAYMENT";
    },
  };
}

export const freeTable = (id, code) => ({ id, code, status: "AVAILABLE" });

/** Mesa 03 ocupada, com um item ja enviado na conta (R$ 38,90). */
export function occupied({
  billStatus = "OPEN",
  tableStatus = "OCCUPIED",
  draftItems = [],
  allowAfter = false,
  pct = 10,
  billView = true,
  discountCents = 0,
  paidCents = 0,
  paymentCharges = [],
  splits = [],
  canOpen = true,
} = {}) {
  const orders = [
    {
      id: "o-old",
      status: "SENT",
      tableSessionId: "s-03",
      items: [
        { id: "i-old", productId: "smash", quantity: 1, status: "SENT", unitPriceCents: 3890, totalCents: 3890, product: { name: "Smash Duplo" } },
      ],
    },
  ];
  if (draftItems.length) orders.push({ id: "o-draft", status: "DRAFT", tableSessionId: "s-03", items: draftItems });
  return {
    allowAfter,
    pct,
    billView,
    canOpen,
    tables: [
      freeTable("t1", "01"),
      { id: "t3", code: "03", status: tableStatus, currentSessionId: "s-03" },
      freeTable("t5", "05"),
    ],
    sessions: [
      {
        id: "s-03",
        tableId: "t3",
        partySize: 4,
        openedAt: new Date(Date.now() - 25 * 60_000).toISOString(),
        bill: { id: "bill-03", status: billStatus, discountCents, paidCents, paymentCharges, splits },
        orders,
      },
    ],
  };
}

export const tableTile = (code) => $$(".np-table").find((element) => element.querySelector("b")?.textContent === code);

export async function openMesa(sal, options = {}) {
  const np = setupNovoPedido({ table: true, tableServer: sal.server, ...options });
  const view = await np.open();
  await click(button("novoPedido.channel.mesa"));
  await waitFor(() => $(".np-table"), "a grade de mesas nao abriu");
  return { np, view };
}

export async function pickAndItems(code, products = ["Batata Trufada", "Coca-Cola Lata"]) {
  await click(tableTile(code));
  await waitFor(() => tableTile(code)?.getAttribute("aria-checked") === "true", `a mesa ${code} nao ficou escolhida`);
  await waitFor(() => $("#np-go-menu, #np-skip"), "faltou o caminho para os itens");
  await click($("#np-go-menu") ?? $("#np-skip"));
  await waitFor(() => tile(products[0]), "o cardapio nao abriu");
  for (const name of products) await click(tile(name));
}

export const writes = (sal) => sal.log.map((entry) => `${entry.method} ${entry.path}`);

/** Os valores em reais de um texto ("R$ 83,38" vira 8338), na ordem. */
export function cents(text) {
  return [...String(text ?? "").matchAll(/R\$ (\d+(?:\.\d{3})*),(\d{2})/g)].map(
    (match) => Number(match[1].replace(/\./g, "")) * 100 + Number(match[2]),
  );
}

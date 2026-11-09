import { click, waitFor } from "./component-harness.mjs";
import { $, $$, button, setupNovoPedido, tile } from "./novo-pedido-fixture.mjs";

/*
 * O SALAO DE MENTIRA DOS TESTES DA MESA (W4, 09/11/2026).
 *
 * Responde as rotas do salao como o servidor:
 * - guarda o recibo por chave: a mesma chave devolve a mesma resposta sem
 *   repetir o efeito (abrir a sessao e reabrir a conta nao tem idempotencia,
 *   como la). Se a tela mandar chave nova numa retentativa, a linha DUPLICA
 *   aqui, e o teste pega;
 * - soma a conta pela regra de `recalculateBill` (`orders.service` e
 *   `bills.service`): os itens so entram na conta no envio (`PATCH /send`); a
 *   taxa de servico acompanha o subtotal enquanto a conta esta aberta
 *   (`Math.round(subtotal * pct / 100)`) e trava na conta pedida; total =
 *   max(subtotal + taxa - desconto, 0);
 * - sem `bill.view` (`billView: false`) a conta nao viaja na lista de mesas e
 *   `GET /table-sessions/:id/bill` recusa (403).
 */

export const PRICES = { trufada: 2890, coca: 800, smash: 3890 };
export const NAMES = { trufada: "Batata Trufada", coca: "Coca-Cola Lata", smash: "Smash Duplo", chopp: "Chopp" };
export const offline = () => Object.assign(new Error("rede"), { status: 0 });

export function salao({ tables, sessions = [], allowAfter = false, pct = 10, billView = true }) {
  let next = 1;
  const id = (prefix) => `${prefix}-${next++}`;
  const log = [];
  const receipts = new Map();
  const failures = [];
  // A conta da sessao pode demorar a recarregar (rede lenta): o teste segura.
  let sessionGate = null;
  const recalc = (bill) => {
    bill.subtotalCents = bill.items.reduce((sum, item) => sum + item.totalCents, 0);
    if (bill.status === "OPEN") bill.serviceFeeCents = Math.round(bill.subtotalCents * (pct / 100));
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
        const status = session.bill.status ?? "OPEN";
        // A conta nasce dos itens ja enviados, somada aberta; a conta pedida
        // trava a taxa no valor da hora do pedido.
        session.bill = {
          id: session.bill.id,
          status: "OPEN",
          discountCents: session.bill.discountCents ?? 0,
          serviceFeeCents: 0,
          paidCents: 0,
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
    throw Object.assign(new Error("Pedido nao encontrado"), { status: 404 });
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
                status: "OPEN",
                ...(billView
                  ? { bill: { id: session.bill.id, status: session.bill.status, totalCents: session.bill.totalCents, paidCents: 0 } }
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
  const apply = (method, path, body) => {
    if (method === "POST" && path === "/table-sessions/open") {
      const table = tableOf(body.tableId);
      if (table.currentSessionId) throw Object.assign(new Error("Mesa já possui sessão aberta"), { status: 409 });
      const session = {
        id: id("s"),
        tableId: table.id,
        partySize: body.partySize,
        openedAt: new Date().toISOString(),
        bill: { id: id("bill"), status: "OPEN", discountCents: 0, serviceFeeCents: 0, subtotalCents: 0, totalCents: 0, paidCents: 0, items: [] },
        orders: [],
      };
      state.sessions.set(session.id, session);
      table.currentSessionId = session.id;
      table.status = "OCCUPIED";
      return { id: session.id };
    }
    if (method === "POST" && path === "/orders") {
      const session = state.sessions.get(body.tableSessionId);
      if (!allowAfter && ["PAYMENT_REQUESTED", "PARTIALLY_PAID"].includes(session.bill.status)) {
        throw Object.assign(new Error("A conta já foi solicitada. Não é possível alterar pedidos."), { status: 400 });
      }
      const draft = session.orders.find((order) => order.status === "DRAFT");
      if (draft) return structuredClone(draft);
      const order = { id: id("o"), status: "DRAFT", tableSessionId: session.id, items: [] };
      session.orders.push(order);
      return structuredClone(order);
    }
    let match = /^\/orders\/([^/]+)\/items$/.exec(path);
    if (method === "POST" && match) {
      const { order } = findOrder(match[1]);
      const unit = PRICES[body.productId] ?? 1000;
      order.items.push({
        id: id("i"),
        productId: body.productId,
        quantity: body.quantity,
        notes: body.notes ?? null,
        status: "DRAFT",
        unitPriceCents: unit,
        totalCents: unit * body.quantity,
        product: { name: NAMES[body.productId] ?? body.productId },
      });
      return structuredClone(order);
    }
    match = /^\/orders\/([^/]+)\/send$/.exec(path);
    if (method === "PATCH" && match) {
      const { session, order } = findOrder(match[1]);
      order.status = "SENT";
      order.fulfillmentNote = body?.note ?? null;
      for (const item of order.items) {
        if (item.status === "CANCELLED") continue;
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
      session.bill.status = "OPEN";
      recalc(session.bill);
      tableOf(session.tableId).status = "OCCUPIED";
      return { id: session.bill.id, status: "OPEN" };
    }
    throw new Error(`rota inesperada ${method} ${path}`);
  };
  const server = async (path, init) => {
    if (path === "GET /tables") return structuredClone(view());
    const sessionOrders = /^\/orders\/session\/(.+)$/.exec(path);
    if (sessionOrders) {
      if (sessionGate) await sessionGate.promise;
      return structuredClone(state.sessions.get(sessionOrders[1])?.orders ?? []);
    }
    const sessionBill = /^\/table-sessions\/([^/]+)\/bill$/.exec(path);
    if (sessionBill && (init.method ?? "GET") === "GET") {
      if (!billView) throw Object.assign(new Error("Sem permissao"), { status: 403 });
      return structuredClone(state.sessions.get(sessionBill[1])?.bill ?? null);
    }
    const method = init.method ?? "GET";
    const body = init.body === undefined ? undefined : structuredClone(init.body);
    log.push({ method, path, body, key: init.idempotencyKey });
    const failure = failures.findIndex((item) => item.when(method, path, body));
    const rule = failure >= 0 ? failures.splice(failure, 1)[0] : null;
    if (rule && !rule.afterCommit) throw rule.error();
    const receiptKey = init.idempotencyKey ? `${method} ${path} ${init.idempotencyKey}` : null;
    const replayable = receiptKey && !path.startsWith("/table-sessions") && !path.endsWith("/resume");
    let result;
    if (replayable && receipts.has(receiptKey)) {
      result = structuredClone(receipts.get(receiptKey));
    } else {
      result = apply(method, path, body);
      if (replayable) receipts.set(receiptKey, structuredClone(result));
    }
    if (rule?.afterCommit) throw rule.error();
    return result;
  };
  return {
    server,
    log,
    state,
    /** Falha a proxima chamada que casar; `afterCommit` = gravou e a resposta se perdeu. */
    fail: (when, error = offline, afterCommit = false) => failures.push({ when, error, afterCommit }),
    calls: (pattern) => log.filter((entry) => pattern.test(`${entry.method} ${entry.path}`)),
    /** Segura a leitura dos pedidos da sessao ate `release()`. */
    holdSession: () => {
      let release;
      const promise = new Promise((done) => (release = done));
      sessionGate = { promise };
      return () => {
        sessionGate = null;
        release();
      };
    },
    orderOf: (tableId) => {
      const table = tableOf(tableId);
      return state.sessions.get(table.currentSessionId)?.orders ?? [];
    },
    /** A conta da mesa agora (a do servidor de mentira). */
    billOf: (tableId) => {
      const table = tableOf(tableId);
      return state.sessions.get(table.currentSessionId)?.bill ?? null;
    },
    tableOf,
  };
}

export const freeTable = (id, code) => ({ id, code, status: "AVAILABLE" });

/** Mesa 03 ocupada, com um item ja enviado na conta (R$ 38,90). */
export function occupied({ billStatus = "OPEN", tableStatus = "OCCUPIED", draftItems = [], allowAfter = false, pct = 10, billView = true } = {}) {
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
        bill: { id: "bill-03", status: billStatus },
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

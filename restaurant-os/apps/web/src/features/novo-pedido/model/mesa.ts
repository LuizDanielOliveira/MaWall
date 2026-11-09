/*
 * A MESA DO NOVO PEDIDO (W4 do plano do modal "Novo pedido").
 *
 * Puro: sem React, sem rede. O controle (`use-novo-pedido`) le as mesas do
 * painel (`GET /tables`, a mesma chave da Tela de Tudo e do salao) e os
 * pedidos da sessao (`GET /orders/session/:id`); aqui so as decisoes:
 * - o que a mesa e agora (livre, ocupada, cozinha, conta pedida...);
 * - a regra do servidor para conta pedida (`orders.service.ts`
 *   `ensureOrderingAllowed`): conta PAYMENT_REQUESTED/PARTIALLY_PAID ou mesa
 *   WAITING_PAYMENT recusa item novo, a nao ser que a filial deixe
 *   (`allowNewOrdersAfterBillRequested`); conta paga ou fechada recusa sempre;
 * - o progresso do lancamento (`TableProgress`), gravado a cada passo
 *   concluido: uma falha no meio retoma do ponto exato, sem abrir a mesa de
 *   novo, sem reabrir a conta duas vezes e sem duplicar linha;
 * - o rascunho de pedido que a sessao ja tinha (de um garcom, por exemplo):
 *   `POST /orders` devolve ESSE rascunho, e o envio leva junto o que estiver
 *   nele. Itens que nao entraram por este modal so vao com "Enviar junto".
 *
 * Pedido de mesa nao leva marca: `create-order` e `add-order-item` nao tem
 * `brandId` (a marca e da loja, nao da mesa).
 *
 * Comentario sem acento de proposito (catraca de i18n).
 */
import type { Order, RestaurantTable } from "../../../lib/api";
import type { Draft, Line } from "./draft";

export type TableProgress = {
  /** A sessao usada (a que ja estava aberta ou a que este rascunho abriu). */
  sessionId: string | null;
  /** Este rascunho abriu a sessao (nunca abre duas vezes). */
  opened: boolean;
  /** Este rascunho reabriu a conta pedida (nunca reabre duas vezes). */
  resumed: boolean;
  /** O rascunho de pedido da sessao (`POST /orders`). */
  orderId: string | null;
  /**
   * Os itens que o rascunho da sessao ja tinha quando este modal o recebeu
   * (ids). Sao os alheios: tudo que entrou depois foi este modal.
   */
  base: string[] | null;
  /** Linhas deste modal que ja entraram no pedido (chave da linha). */
  sent: string[];
};

export type MesaDraft = {
  tableId: string;
  code: string;
  /** Pessoas, para abrir a mesa livre (1 a 20). */
  people: number;
  /** "Reabrir a conta": so a intencao; o PATCH sai ao lancar. */
  reopen: boolean;
  /** Itens alheios do rascunho da sessao que o operador mandou junto. */
  together: string[];
  progress: TableProgress;
};

export const EMPTY_PROGRESS: TableProgress = Object.freeze({
  sessionId: null,
  opened: false,
  resumed: false,
  orderId: null,
  base: null,
  sent: [],
}) as TableProgress;

export const PEOPLE_MIN = 1;
export const PEOPLE_MAX = 20;
export const PEOPLE_DEFAULT = 2;

export function newMesa(table: Pick<TableView, "id" | "code">): MesaDraft {
  return {
    tableId: table.id,
    code: table.code,
    people: PEOPLE_DEFAULT,
    reopen: false,
    together: [],
    progress: { ...EMPTY_PROGRESS, sent: [] },
  };
}

/** Algum passo ja foi feito no servidor: a mesa e as linhas enviadas travam. */
export function mesaStarted(mesa: MesaDraft | null | undefined) {
  const progress = mesa?.progress;
  if (!progress) return false;
  return Boolean(
    progress.opened || progress.resumed || progress.orderId || progress.sent.length,
  );
}

/* ------------------------------ a mesa agora ------------------------------ */

export type TableTone = "free" | "busy" | "kitchen" | "bill" | "call" | "dirty" | "blocked" | "paid";

export type TableView = {
  id: string;
  code: string;
  tone: TableTone;
  sessionId: string | null;
  /** So com `bill.view` (o servidor nao manda a conta sem ela). */
  billId: string | null;
  billCents: number | null;
  /** Conta pedida (o cliente pediu a conta). */
  requested: boolean;
  /** Conta paga ou fechada: nada mais entra. */
  closed: boolean;
  people: number | null;
  openedAt: string | null;
  /** Livre e pode ser aberta agora (nao suja, nao bloqueada). */
  openable: boolean;
  /** O operador pode escolher (com a permissao de abrir para as livres). */
  selectable: boolean;
  /**
   * Itens do rascunho que a sessao ja tem (ids), vindos da propria lista de
   * mesas: sabe do rascunho alheio antes de a conta da mesa carregar.
   */
  draftItems: string[];
};

const REQUESTED = new Set(["PAYMENT_REQUESTED", "PARTIALLY_PAID"]);
const CLOSED = new Set(["PAID", "CLOSED", "CANCELLED"]);

export function tableView(
  table: RestaurantTable,
  options: { canOpen: boolean; cleanRequired: boolean },
): TableView {
  const session = table.sessions?.[0] ?? null;
  const sessionId = table.currentSessionId ?? session?.id ?? null;
  const bill = session?.bill ?? null;
  const requested = Boolean(
    sessionId && ((bill && REQUESTED.has(bill.status)) || table.status === "WAITING_PAYMENT"),
  );
  const closed = Boolean(sessionId && bill && CLOSED.has(bill.status));
  const free = !sessionId;
  const status = table.status;
  const openable =
    free &&
    (status === "AVAILABLE" ||
      status === "WAITING_SERVICE" ||
      (status === "DIRTY" && !options.cleanRequired));
  let tone: TableTone;
  if (status === "BLOCKED") tone = "blocked";
  else if (free) tone = status === "DIRTY" && options.cleanRequired ? "dirty" : "free";
  else if (closed) tone = "paid";
  else if (requested) tone = "bill";
  else if (status === "WAITING_SERVICE") tone = "call";
  else if (status === "ORDER_IN_PROGRESS") tone = "kitchen";
  else tone = "busy";
  const selectable =
    tone !== "blocked" && tone !== "dirty" && tone !== "paid" && (!free || (openable && options.canOpen));
  const draftItems = (session?.orders ?? [])
    .filter((order) => order.status === "DRAFT")
    .flatMap((order) => (order.items ?? []).filter((item) => item.status !== "CANCELLED").map((item) => item.id));
  return {
    id: table.id,
    code: table.code,
    tone,
    sessionId,
    billId: bill?.id ?? null,
    billCents: bill && typeof bill.totalCents === "number" ? bill.totalCents : null,
    requested,
    closed,
    people: session?.partySize ?? null,
    openedAt: session?.openedAt ?? null,
    openable,
    selectable,
    draftItems,
  };
}

/**
 * Na ordem do salao e da Tela de Tudo: `sortOrder`, depois o numero da mesa
 * (natural: 2 antes de 10). Nunca pelo estado: a mesa que muda de estado nao
 * muda de lugar na grade.
 */
export function sortTables(tables: readonly RestaurantTable[]) {
  return [...tables].sort(
    (a, b) =>
      a.sortOrder - b.sortOrder ||
      a.code.localeCompare(b.code, undefined, { numeric: true, sensitivity: "base" }),
  );
}

/** A conta pedida trava item novo (a regra do servidor, a mesma de la). */
export function billLocked(view: Pick<TableView, "requested"> | null, allowAfterRequest: boolean) {
  return Boolean(view?.requested) && !allowAfterRequest;
}

/** Vai reabrir ao lancar: a intencao marcada, a conta travada, ainda nao feito. */
export function reopenAtSend(mesa: MesaDraft | null, view: TableView | null, allowAfterRequest: boolean) {
  return Boolean(
    mesa && mesa.reopen && !mesa.progress.resumed && view && view.id === mesa.tableId && billLocked(view, allowAfterRequest),
  );
}

/** Filtro pelo numero da mesa ("3" acha a 03 e a 13). */
export function filterTables<T extends { code: string }>(tables: readonly T[], query: string): T[] {
  const digits = query.replace(/\D/g, "");
  const text = query.trim().toLowerCase();
  if (!text) return [...tables];
  return tables.filter((table) => {
    const code = table.code.toLowerCase();
    if (code.includes(text)) return true;
    return Boolean(digits) && String(Number(table.code.replace(/\D/g, "") || "x")) === String(Number(digits));
  });
}

/* --------------------------- o que esta na conta --------------------------- */

export type SessionLine = {
  id: string;
  orderId: string;
  name: string;
  qty: number;
  cents: number;
  /** Item do rascunho (ainda nao foi para a cozinha). */
  draft: boolean;
};

/** Os itens da sessao, sem os cancelados; o rascunho por ultimo. */
export function sessionLines(orders: readonly Order[] | null | undefined): SessionLine[] {
  const lines: SessionLine[] = [];
  for (const order of orders ?? []) {
    if (order.status === "CANCELLED") continue;
    for (const item of order.items ?? []) {
      if (item.status === "CANCELLED") continue;
      lines.push({
        id: item.id,
        orderId: order.id,
        name: item.product?.name ?? "",
        qty: item.quantity,
        cents: typeof item.totalCents === "number" ? item.totalCents : item.unitPriceCents * item.quantity,
        draft: order.status === "DRAFT",
      });
    }
  }
  return lines.sort((a, b) => Number(a.draft) - Number(b.draft));
}

/*
 * A CONTA DA MESA COMO O SERVIDOR A GUARDA (`GET /table-sessions/:id/bill`,
 * com `bill.view`). As linhas sao os itens da conta (o que o servidor somou),
 * e o total e o dele: itens + servico - desconto. Sem `bill.view` a conta nao
 * viaja e a tela nao imprime total nenhum (os itens do pedido sozinhos nao
 * sao o total: falta a taxa de servico).
 */
export type SessionBill = {
  id: string;
  status: string;
  subtotalCents: number;
  serviceFeeCents: number;
  discountCents: number;
  totalCents: number;
  items?: Array<{ id: string; nameSnapshot: string; quantity: number; totalCents: number }>;
};

/** Os itens da conta, no formato das linhas do cartao. */
export function billLines(bill: SessionBill | null | undefined): SessionLine[] | null {
  if (!bill) return null;
  return (bill.items ?? []).map((item) => ({
    id: item.id,
    orderId: "",
    name: item.nameSnapshot,
    qty: item.quantity,
    cents: item.totalCents,
    draft: false,
  }));
}

/** A taxa de servico de um subtotal: a mesma conta do servidor (`recalculateBill`). */
export function serviceFeeOf(subtotalCents: number, percent: number) {
  return Math.round(subtotalCents * (percent / 100));
}

/**
 * O QUE A CONTA DA MESA FICA DEPOIS DE LANCAR, pela regra do servidor
 * (`recalculateBill` em `orders.service` e `bills.service`):
 * - subtotal = itens da conta + o que entra no envio;
 * - a taxa de servico acompanha o subtotal enquanto a conta esta ABERTA
 *   (`Math.round(subtotal * pct / 100)`) e TRAVA na conta pedida (a filial
 *   que deixa lancar depois da conta pedida nao muda a taxa); reabrir a conta
 *   volta a acompanhar;
 * - total = max(subtotal + taxa - desconto, 0). Nao existe couvert.
 * Sem a conta (falta `bill.view`) ou sem a taxa da filial (`settings.view`)
 * nao ha projecao exata: `null`, e a tela mostra so os fatos.
 */
export function projectBill(input: {
  bill: Pick<SessionBill, "status" | "subtotalCents" | "serviceFeeCents" | "discountCents"> | null;
  free: boolean;
  percent: number | null;
  reopening: boolean;
  addCents: number | null;
}): { totalCents: number; serviceCents: number } | null {
  if (input.addCents == null) return null;
  const percent = input.percent;
  if (input.free) {
    // Mesa livre: a conta nasce no envio, aberta e sem desconto.
    if (percent == null) return null;
    const service = serviceFeeOf(input.addCents, percent);
    return { totalCents: Math.max(input.addCents + service, 0), serviceCents: service };
  }
  const bill = input.bill;
  if (!bill) return null;
  const open = bill.status === "OPEN" || input.reopening;
  if (open && percent == null) return null;
  const subtotal = bill.subtotalCents + input.addCents;
  const service = open ? serviceFeeOf(subtotal, percent as number) : bill.serviceFeeCents;
  return { totalCents: Math.max(subtotal + service - bill.discountCents, 0), serviceCents: service };
}

/**
 * O que entra na conta quando o rascunho da sessao for enviado (os itens so
 * viram conta no `PATCH /send`, nunca no `POST /items`): todas as linhas da
 * sacola (inclusive as que ja entraram no rascunho numa tentativa anterior)
 * mais os itens alheios do rascunho, que vao junto. Se o pedido deste modal
 * ja foi enviado (a resposta se perdeu), tudo ja esta na conta: zero. `null`
 * quando ainda nao da para saber (pedidos da sessao nao carregaram, ou o
 * rascunho que o servidor devolveu ainda nao apareceu na leitura).
 */
export function centsToBill(input: {
  cartCents: number;
  orders: readonly Order[] | null;
  mesa: MesaDraft;
  hasSession: boolean;
}): number | null {
  if (!input.hasSession) return input.cartCents;
  const orders = input.orders;
  if (!orders) return null;
  const mine = input.mesa.progress.orderId;
  if (mine && orders.some((order) => order.id === mine && order.status !== "DRAFT")) return 0;
  const draftItems = orders
    .filter((order) => order.status === "DRAFT")
    .flatMap((order) => (order.items ?? []).filter((item) => item.status !== "CANCELLED"));
  const base = input.mesa.progress.base;
  if (base && base.some((id) => !draftItems.some((item) => item.id === id))) return null;
  const foreign = base ? draftItems.filter((item) => base.includes(item.id)) : draftItems;
  return (
    input.cartCents +
    foreign.reduce(
      (sum, item) => sum + (typeof item.totalCents === "number" ? item.totalCents : item.unitPriceCents * item.quantity),
      0,
    )
  );
}

/**
 * Itens do rascunho da sessao que NAO entraram por este modal e que o
 * operador ainda nao mandou junto. Com eles na mesa, lancar pede "Enviar
 * junto" antes (Q4): o envio leva o rascunho inteiro para a cozinha. Antes de
 * receber o rascunho, todo item dele e alheio; depois, so os que ja estavam
 * nele (`base`).
 */
export function foreignIds(
  lines: readonly SessionLine[] | null,
  mesa: MesaDraft | null,
  fallback: readonly string[] = [],
): string[] {
  if (!mesa) return [];
  const ok = new Set(mesa.together);
  // Depois do `POST /orders` a lista e a do servidor (gravada no progresso):
  // nao depende da conta recarregar, entao lancar de novo logo em seguida nao
  // leva o rascunho alheio sem a confirmacao.
  if (mesa.progress.base) return mesa.progress.base.filter((id) => !ok.has(id));
  // Antes de os pedidos da sessao carregarem, vale o que a lista de mesas ja
  // diz do rascunho (`draftItems`).
  if (!lines) return fallback.filter((id) => !ok.has(id));
  return lines.filter((line) => line.draft && !ok.has(line.id)).map((line) => line.id);
}

/** Os itens alheios que a conta ja mostra (nome, quantidade e preco). */
export function foreignLines(lines: readonly SessionLine[] | null, mesa: MesaDraft | null): SessionLine[] {
  const ids = new Set(foreignIds(lines, mesa));
  return (lines ?? []).filter((line) => ids.has(line.id));
}

/** Os itens que um rascunho devolvido pelo servidor ja tinha (sem os cancelados). */
export function draftItemIds(order: Pick<Order, "items">): string[] {
  return (order.items ?? []).filter((item) => item.status !== "CANCELLED").map((item) => item.id);
}

/* --------------------------------- envio --------------------------------- */

export type TableItemBody = {
  productId: string;
  quantity: number;
  notes?: string;
  modifiers?: Array<{ modifierId: string; quantity: number }>;
};

/** `POST /orders/:id/items`: a nota do item vai sempre (a mesa sempre teve). */
export function tableItemBody(line: Line): TableItemBody {
  const modifiers = line.modifiers
    .filter((choice) => choice.quantity > 0)
    .map((choice) => ({ modifierId: choice.modifierId, quantity: choice.quantity }))
    .sort((a, b) => a.modifierId.localeCompare(b.modifierId));
  const note = line.note.trim();
  return {
    productId: line.productId,
    quantity: line.qty,
    ...(note ? { notes: note } : {}),
    ...(modifiers.length ? { modifiers } : {}),
  };
}

/** `PATCH /orders/:id/send`: a nota REAL do pedido, ou nenhuma. */
export function tableSendBody(draft: Pick<Draft, "note">): { note?: string } {
  const note = draft.note.trim();
  return note ? { note } : {};
}

/** Uma identidade (chave) por passo e por rascunho. */
export function mesaIdentity(
  step: "open" | "resume" | "order" | "item" | "send",
  draft: Pick<Draft, "key">,
  detail: unknown,
): string {
  return JSON.stringify(["np-v1", `mesa-${step}`, draft.key, detail]);
}

/** Linhas que ainda faltam entrar (na ordem da sacola). */
export function pendingLines(draft: Pick<Draft, "lines" | "table">): Line[] {
  const sent = new Set(draft.table?.progress.sent ?? []);
  return draft.lines.filter((line) => !sent.has(line.key));
}

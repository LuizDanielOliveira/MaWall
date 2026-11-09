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
  };
}

/** Na ordem do salao (a mesma da Tela de Tudo). */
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

/** Total do que ja esta na conta (a conta do servidor quando ela viaja). */
export function sessionTotal(view: TableView | null, lines: readonly SessionLine[] | null) {
  if (view?.billCents != null) return view.billCents;
  if (!lines) return null;
  return lines.reduce((sum, line) => sum + line.cents, 0);
}

/**
 * Itens do rascunho da sessao que NAO entraram por este modal e que o
 * operador ainda nao mandou junto. Com eles na mesa, lancar pede "Enviar
 * junto" antes (Q4): o envio leva o rascunho inteiro para a cozinha. Antes de
 * receber o rascunho, todo item dele e alheio; depois, so os que ja estavam
 * nele (`base`).
 */
export function foreignIds(lines: readonly SessionLine[] | null, mesa: MesaDraft | null): string[] {
  if (!mesa) return [];
  const ok = new Set(mesa.together);
  // Depois do `POST /orders` a lista e a do servidor (gravada no progresso):
  // nao depende da conta recarregar, entao lancar de novo logo em seguida nao
  // leva o rascunho alheio sem a confirmacao.
  if (mesa.progress.base) return mesa.progress.base.filter((id) => !ok.has(id));
  return (lines ?? []).filter((line) => line.draft && !ok.has(line.id)).map((line) => line.id);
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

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
import { fold } from "./catalog-model";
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
   * Os itens do rascunho da sessao que NAO sao deste modal (ids): os que ele
   * ja tinha no `POST /orders` e os que outra pessoa pos depois (cada
   * resposta de `POST /items` traz o rascunho inteiro).
   */
  base: string[] | null;
  /** Linhas deste modal que ja entraram no rascunho da sessao (chave da linha). */
  sent: string[];
  /** Os itens (ids) que este modal criou no rascunho (um por linha enviada). */
  own?: string[];
  /**
   * Linhas que ja foram para a cozinha e para a conta, mas pelo envio de outra
   * pessoa (o garcom mandou o rascunho da sessao com elas dentro).
   */
  launched?: string[];
  /**
   * A chave de cada passo (identidade -> chave), guardada ANTES do passo sair
   * e mantida ate o rascunho acabar (lancado ou descartado). Qualquer copia
   * do rascunho (outra aba, recarregar, espera) que repetir um passo repete a
   * chave, e o servidor devolve o recibo em vez de criar de novo.
   */
  keys?: Record<string, string>;
  /** Rascunhos de pedido desta mesa que sairam de DRAFT sem o envio deste modal. */
  gone?: string[];
  /** Quantas vezes este rascunho reabriu a conta (a chave do proximo reabrir). */
  resumes?: number;
  /** Sobe quando o operador aceita a mesa como esta agora (os passos velhos nao valem). */
  round?: number;
  /** Linha cujo `POST /items` ficou sem resposta (em duvida ate a retentativa). */
  doubt?: string | null;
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
  /**
   * A sessao (o cliente) que a mesa tinha quando o operador a escolheu; `null`
   * = estava livre. O lancamento nunca troca de cliente sozinho: mesa que
   * virou pede um gesto ("Lancar na conta nova").
   */
  seen?: string | null;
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

export function newMesa(table: Pick<TableView, "id" | "code"> & Partial<Pick<TableView, "sessionId">>): MesaDraft {
  return {
    tableId: table.id,
    code: table.code,
    people: PEOPLE_DEFAULT,
    reopen: false,
    together: [],
    seen: table.sessionId ?? null,
    progress: { ...EMPTY_PROGRESS, sent: [] },
  };
}

/** Algum passo ja foi feito no servidor: a mesa e as linhas enviadas travam. */
export function mesaStarted(mesa: MesaDraft | null | undefined) {
  const progress = mesa?.progress;
  if (!progress) return false;
  return Boolean(
    progress.opened ||
      progress.resumed ||
      progress.orderId ||
      progress.sent.length ||
      progress.launched?.length,
  );
}

/** Linhas deste modal que estao no servidor: no rascunho da mesa ou ja na cozinha. */
export function doneKeys(mesa: MesaDraft | null | undefined): Set<string> {
  return new Set([...(mesa?.progress.sent ?? []), ...(mesa?.progress.launched ?? [])]);
}

/**
 * Junta duas copias do progresso do mesmo rascunho (a desta aba e a gravada
 * no aparelho, que outra aba pode ter levado mais longe). O que um passo fez
 * no servidor nunca se desfaz por ter sido esquecido numa das copias.
 *
 * Copias de RODADAS diferentes (o gesto da mesa virada abre uma rodada nova):
 * vale a mais nova; da velha so ficam as chaves, o que ja foi para a cozinha e
 * os rascunhos que se foram. A sessao velha nunca volta por uma copia
 * gravada antes do gesto (B2).
 */
export function mergeProgress(here: TableProgress, there: TableProgress | null | undefined): TableProgress {
  if (!there) return here;
  const union = (a: readonly string[] | null | undefined, b: readonly string[] | null | undefined) =>
    [...new Set([...(a ?? []), ...(b ?? [])])];
  if ((here.round ?? 0) !== (there.round ?? 0)) {
    const [newer, older] = (here.round ?? 0) > (there.round ?? 0) ? [here, there] : [there, here];
    return {
      ...newer,
      launched: union(newer.launched, older.launched),
      keys: { ...(older.keys ?? {}), ...(newer.keys ?? {}) },
      gone: union(newer.gone, older.gone),
      resumes: Math.max(newer.resumes ?? 0, older.resumes ?? 0),
    };
  }
  const gone = union(here.gone, there.gone);
  const orderId = here.orderId ?? (there.orderId && !gone.includes(there.orderId) ? there.orderId : null);
  return {
    ...here,
    sessionId: here.sessionId ?? there.sessionId,
    opened: here.opened || (there.opened && (here.sessionId ?? there.sessionId) === there.sessionId),
    resumed: here.resumed || there.resumed,
    orderId,
    base: here.base || there.base ? union(here.base, there.base) : null,
    sent: union(here.sent, orderId && orderId === there.orderId ? there.sent : []),
    own: union(here.own, orderId && orderId === there.orderId ? there.own : []),
    launched: union(here.launched, there.launched),
    keys: { ...(there.keys ?? {}), ...(here.keys ?? {}) },
    gone,
    resumes: Math.max(here.resumes ?? 0, there.resumes ?? 0),
    round: Math.max(here.round ?? 0, there.round ?? 0),
  };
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
  /** O que a conta ja recebeu (so com `bill.view`). */
  paidCents: number | null;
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
    paidCents: bill && typeof bill.paidCents === "number" ? bill.paidCents : null,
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
 * A CONTA DA MESA COMO O SERVIDOR A GUARDA (`GET /bills/session/:id`, com
 * `bill.view`). As linhas sao os itens da conta (o que o servidor somou), e o
 * total e o dele: itens + servico - desconto. Vem junto o que ela ja recebeu
 * e as cobrancas do provedor (maquininha, Pix): com uma cobranca viva, nada
 * pode mudar o total. Sem `bill.view` a conta nao viaja e a tela nao imprime
 * total nenhum (os itens do pedido sozinhos nao sao o total: falta o servico).
 */
export type SessionBill = {
  id: string;
  status: string;
  subtotalCents: number;
  serviceFeeCents: number;
  discountCents: number;
  totalCents: number;
  /** O servico desta conta (contrato 5): `null` = o da casa. */
  serviceFeeOverridePercent?: number | null;
  paidCents?: number;
  items?: Array<{ id: string; nameSnapshot: string; quantity: number; totalCents: number }>;
  splits?: unknown[];
  paymentCharges?: Array<{ id?: string; status: string; rail?: string | null; amountCents?: number }>;
};

/** Cobranca do provedor que ainda pode virar dinheiro na conta (a trava do servidor). */
const LIVE_CHARGE = new Set(["PENDING", "PAID", "DISPUTED"]);

/**
 * Cobranca viva na conta (maquininha esperando, Pix pendente, paga e ainda nao
 * lancada, em disputa): reabrir ou lancar mudaria o total que o provedor esta
 * cobrando. "terminal" = a maquininha; "online" = Pix ou link.
 */
export function liveCharge(bill: Pick<SessionBill, "paymentCharges"> | null | undefined): "terminal" | "online" | null {
  const live = (bill?.paymentCharges ?? []).filter((charge) => LIVE_CHARGE.has(charge.status));
  if (!live.length) return null;
  return live.some((charge) => charge.rail === "TERMINAL") ? "terminal" : "online";
}

/** O que a conta ja recebeu (0 sem a leitura). */
export function paidOf(bill: Pick<SessionBill, "paidCents"> | null | undefined) {
  return typeof bill?.paidCents === "number" && bill.paidCents > 0 ? bill.paidCents : 0;
}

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

/** A conta da mesa depois de lancar: total, servico, subtotal (itens) e desconto. */
export type TableProjection = { totalCents: number; serviceCents: number; subtotalCents: number; discountCents: number };

function discountWithin(discountOf: ((subtotalCents: number) => number) | null | undefined, subtotal: number, kept: number): number {
  if (!discountOf) return kept;
  const cents = discountOf(subtotal);
  return cents > subtotal ? 0 : cents;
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
  bill: Pick<SessionBill, "status" | "subtotalCents" | "serviceFeeCents" | "discountCents" | "serviceFeeOverridePercent"> | null;
  free: boolean;
  percent: number | null;
  reopening: boolean;
  addCents: number | null;
  /**
   * O servico DESTA conta (Ajustes, `PATCH /bills/:id/service`): vence o da
   * filial e vale tambem com a conta pedida (`recalculateBill` do servidor).
   */
  servicePct?: number | null;
  /**
   * O desconto DESTA conta (Ajustes, `PATCH /bills/:id/discount`), sobre o
   * subtotal depois de lancar; troca o que a conta tem. Maior que o subtotal
   * nao entra (o envio trava com o Falta).
   */
  discountOf?: ((subtotalCents: number) => number) | null;
}): TableProjection | null {
  if (input.addCents == null) return null;
  // O servico desta conta: o do ajuste; sem ajuste, o que a conta JA tem
  // (`serviceFeeOverridePercent`); sem nenhum, o da casa.
  const override = input.servicePct ?? input.bill?.serviceFeeOverridePercent ?? null;
  const percent = override ?? input.percent;
  if (input.free) {
    // Mesa livre: a conta nasce no envio, aberta e sem desconto.
    if (percent == null) return null;
    const service = serviceFeeOf(input.addCents, percent);
    const discount = discountWithin(input.discountOf, input.addCents, 0);
    return { totalCents: Math.max(input.addCents + service - discount, 0), serviceCents: service, subtotalCents: input.addCents, discountCents: discount };
  }
  const bill = input.bill;
  if (!bill) return null;
  const open = bill.status === "OPEN" || input.reopening || override !== null;
  if (open && percent == null) return null;
  const subtotal = bill.subtotalCents + input.addCents;
  const service = open ? serviceFeeOf(subtotal, percent as number) : bill.serviceFeeCents;
  const discount = discountWithin(input.discountOf, subtotal, bill.discountCents);
  return { totalCents: Math.max(subtotal + service - discount, 0), serviceCents: service, subtotalCents: subtotal, discountCents: discount };
}

/** Os itens vivos (nao cancelados) dos rascunhos de pedido da sessao. */
export function draftItemsOf(orders: readonly Order[] | null | undefined) {
  return (orders ?? [])
    .filter((order) => order.status === "DRAFT")
    .flatMap((order) => (order.items ?? []).filter((item) => item.status !== "CANCELLED"));
}

const itemCents = (item: { totalCents?: number; unitPriceCents: number; quantity: number }) =>
  typeof item.totalCents === "number" ? item.totalCents : item.unitPriceCents * item.quantity;

/**
 * O que entra na conta quando o rascunho da sessao for enviado (os itens so
 * viram conta no `PATCH /send`, nunca no `POST /items`): o rascunho INTEIRO da
 * sessao, como o servidor o tem (as linhas deste modal que ja entraram, com o
 * preco que o servidor gravou, e as de outra pessoa, que vao junto), mais as
 * linhas da sacola que ainda nao entraram. O que ja foi enviado (por este
 * modal ou por outra pessoa) ja esta na conta. `null` quando ainda nao da para
 * saber: os pedidos da sessao nao carregaram, ou um `POST /items` ficou sem
 * resposta (a linha pode estar nos dois lados).
 */
export function centsToBill(input: {
  pendingCents: number;
  orders: readonly Order[] | null;
  mesa: MesaDraft;
  hasSession: boolean;
}): number | null {
  if (!input.hasSession) return input.pendingCents;
  if (!input.orders || input.mesa.progress.doubt) return null;
  return input.pendingCents + draftItemsOf(input.orders).reduce((sum, item) => sum + itemCents(item), 0);
}

/** Itens (ids) que a leitura da sessao prova cancelados (o item ou o pedido inteiro). */
export function cancelledIds(orders: readonly Order[] | null | undefined): Set<string> {
  const ids = new Set<string>();
  for (const order of orders ?? []) {
    for (const item of order.items ?? []) {
      if (order.status === "CANCELLED" || item.status === "CANCELLED") ids.add(item.id);
    }
  }
  return ids;
}

/**
 * Itens do rascunho da sessao que NAO entraram por este modal e que o
 * operador ainda nao mandou junto. Com eles na mesa, lancar pede "Enviar
 * junto" antes (Q4): o envio leva o rascunho inteiro para a cozinha.
 * - O que o servidor mostrou ao modal (`base`) conta ate a leitura PROVAR que
 *   foi cancelado: item so ausente numa leitura velha continua alheio.
 * - O que a leitura da sessao mostra no rascunho e nao e deste modal (`own`)
 *   tambem conta: o garcom lanca item a item no MESMO rascunho.
 * - Com um `POST /items` sem resposta (`doubt`), so a `base` vale: o item em
 *   duvida pode ser deste modal, e a retentativa (mesma chave) resolve.
 * Antes de os pedidos da sessao carregarem, vale o que a lista de mesas ja
 * diz do rascunho (`fallback`).
 */
export function foreignIds(
  lines: readonly SessionLine[] | null,
  mesa: MesaDraft | null,
  fallback: readonly string[] = [],
  cancelled: ReadonlySet<string> = new Set(),
): string[] {
  if (!mesa) return [];
  const progress = mesa.progress;
  const ok = new Set([...mesa.together, ...(progress.own ?? [])]);
  const found = new Set<string>();
  for (const id of progress.base ?? []) if (!cancelled.has(id)) found.add(id);
  if (lines) {
    if (!progress.doubt) for (const line of lines) if (line.draft) found.add(line.id);
  } else if (!progress.base) {
    for (const id of fallback) found.add(id);
  }
  return [...found].filter((id) => !ok.has(id));
}

/** Os itens alheios que a conta ja mostra (nome, quantidade e preco). */
export function foreignLines(lines: readonly SessionLine[] | null, ids: readonly string[]): SessionLine[] {
  const wanted = new Set(ids);
  return (lines ?? []).filter((line) => wanted.has(line.id));
}

/** Os itens alheios que o operador mandou junto e que ainda estao no rascunho. */
export function togetherLines(lines: readonly SessionLine[] | null, mesa: MesaDraft | null): SessionLine[] {
  if (!mesa || !mesa.together.length) return [];
  const ids = new Set(mesa.together);
  return (lines ?? []).filter((line) => line.draft && ids.has(line.id));
}

/** Os itens que um rascunho devolvido pelo servidor ja tinha (sem os cancelados). */
export function draftItemIds(order: Pick<Order, "items">): string[] {
  return (order.items ?? []).filter((item) => item.status !== "CANCELLED").map((item) => item.id);
}

/**
 * Depois de um `POST /items` (a resposta e o rascunho inteiro): o item que
 * este modal acabou de criar e os que outra pessoa pos no meio. Novo e o que
 * nao era conhecido; o deste modal e o que bate com o corpo enviado (o mais
 * novo, se o garcom lancou igual ao mesmo tempo).
 */
export function itemsAfterAdd(
  order: Pick<Order, "items">,
  known: ReadonlySet<string>,
  body: TableItemBody,
): { mine: string | null; others: string[] } {
  const fresh = (order.items ?? []).filter((item) => item.status !== "CANCELLED" && !known.has(item.id));
  const same = (item: (typeof fresh)[number]) =>
    item.productId === body.productId && item.quantity === body.quantity && (item.notes ?? "") === (body.notes ?? "");
  const match = [...fresh].reverse().find(same) ?? null;
  return { mine: match?.id ?? null, others: fresh.filter((item) => item !== match).map((item) => item.id) };
}

/**
 * O que aconteceu com o rascunho de pedido deste modal (relido do servidor):
 * - "draft": continua aberto (o lancamento segue nele);
 * - "left": saiu de DRAFT pelo envio de outra pessoa (as linhas dele ja estao
 *   na cozinha e na conta);
 * - "cancelled": alguem o cancelou (as linhas dele nao foram a lugar nenhum).
 */
export function orderFate(orders: readonly Order[] | null | undefined, orderId: string): "draft" | "left" | "cancelled" {
  const order = (orders ?? []).find((item) => item.id === orderId);
  if (!order || order.status === "CANCELLED") return "cancelled";
  return order.status === "DRAFT" ? "draft" : "left";
}

/**
 * A MESA MUDOU DE ATENDIMENTO desde que o operador a escolheu (ou desde que
 * este rascunho a usou)? O rascunho e preso a sessao: a que ele usou, ou a que
 * a mesa tinha na escolha. Mesa escolhida livre (`seen` nulo) e depois aberta
 * por outra pessoa e o caso do garcom que abriu a mesa para a mesma familia:
 * os itens entram nela. Fora isso, mesa com outra sessao (outro cliente) ou
 * livre de novo (a sessao fechou ou foi cancelada) pede um gesto do
 * operador; a sessao que foi para outra mesa (transferida) segue o cliente.
 */
export function tableTurn(
  mesa: MesaDraft | null,
  view: Pick<TableView, "sessionId"> | null,
  tables: readonly TableView[],
): { kind: "ok" } | { kind: "turned"; free: boolean } | { kind: "moved"; to: TableView } {
  if (!mesa || !view) return { kind: "ok" };
  const ref = mesa.progress.sessionId ?? mesa.seen ?? null;
  if (!ref || view.sessionId === ref) return { kind: "ok" };
  const to = tables.find((table) => table.id !== mesa.tableId && table.sessionId === ref);
  if (to) return { kind: "moved", to };
  return { kind: "turned", free: !view.sessionId };
}

/**
 * Recusa que e da CONTA, da SESSAO ou do PEDIDO, nunca de uma linha: nenhuma
 * linha se marca por ela (o operador tiraria um item certo). Ate o servidor
 * mandar o codigo estruturado (S7), as frases dele, sem acento:
 * - "billRequested": conta pedida (a filial nao deixa lancar);
 * - "billClosed": conta paga, fechada ou cancelada;
 * - "order": o rascunho deste modal nao e mais rascunho (enviado ou cancelado);
 * - "session": a sessao da mesa fechou;
 * - "charge": cobranca viva na conta (maquininha, Pix);
 * - "changed": conta, mesa ou atendimento mudaram (409).
 */
export function contextRefusal(error: unknown): "billRequested" | "billClosed" | "order" | "session" | "charge" | "changed" | null {
  const value = (error ?? {}) as { status?: unknown; message?: unknown; payload?: unknown };
  const status = typeof value.status === "number" ? value.status : 0;
  if (status < 400 || status >= 500) return null;
  const payload = value.payload && typeof value.payload === "object" ? (value.payload as { code?: unknown }) : null;
  const code = typeof payload?.code === "string" ? payload.code : "";
  const text = fold(String(value.message ?? ""));
  if (code === "TERMINAL_CHARGE_LIVE_LOCK" || code.startsWith("CHARGE_LIVE") || /cobranca (online )?ativa|cobranca na maquininha/.test(text)) return "charge";
  if (/conta ja foi solicitada/.test(text)) return "billRequested";
  if (/conta ja foi fechada|conta ja fechada|conta cancelada/.test(text)) return "billClosed";
  if (/pedido em draft nao encontrado|apenas pedidos em draft|pedido sem itens/.test(text)) return "order";
  if (/sessao de mesa aberta nao encontrada|sessao da mesa nao esta aberta/.test(text)) return "session";
  if (status === 409 || /conta mudou|mesa mudou|pedido mudou|atendimento mudou|omnicanal/.test(text)) return "changed";
  return null;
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

/**
 * Uma identidade (chave) por passo e por rascunho. A rodada (`round`) separa
 * os passos de antes e de depois de o operador aceitar a mesa como esta agora
 * (a sessao velha fechou): abrir de novo e outro comando, nunca o recibo velho.
 */
export function mesaIdentity(
  step: "open" | "resume" | "order" | "item" | "send" | "service" | "discount",
  draft: Pick<Draft, "key">,
  detail: unknown,
  round = 0,
): string {
  return JSON.stringify(round ? ["np-v1", `mesa-${step}`, draft.key, detail, round] : ["np-v1", `mesa-${step}`, draft.key, detail]);
}

/** Linhas que ainda faltam entrar (na ordem da sacola). */
export function pendingLines(draft: Pick<Draft, "lines" | "table">): Line[] {
  const done = doneKeys(draft.table);
  return draft.lines.filter((line) => !done.has(line.key));
}

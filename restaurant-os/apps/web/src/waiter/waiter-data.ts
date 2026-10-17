import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "../auth/use-auth";
import {
  api,
  type AuthUser,
  type Bill,
  type RestaurantTable,
  type TableSession,
  type TableStatus,
} from "../lib/api";
import { formatCurrency, getActiveFormatting } from "../ui/formatters";
import i18n from "../i18n";
import { isActiveProductionTicket } from "../lib/kitchen-production-status";
import { orderHasReadyToServe } from "../lib/ready-to-serve.js";
import { demoSessionById, useWaiterDemo } from "./waiter-demo-data";
import { waiterReceiptBalance } from "./waiter-receipts";

/** A zero price does not mean the table had no consumption. */
export function hasWaiterConsumption(
  bill: Partial<Pick<Bill, "items" | "totalCents">> | null | undefined,
  orders: Array<{ status: string; items?: Array<{ status?: string }> }> = [],
): boolean {
  if ((bill?.items?.length ?? 0) > 0) return true;
  return orders.some(
    (order) =>
      !["DRAFT", "CANCELLED"].includes(order.status) &&
      order.items?.some(
        (item) => !["DRAFT", "CANCELLED"].includes(item.status ?? ""),
      ),
  );
}

/** Garcom "puro": tem o papel de garcom e nao e dono/gerente. */
export function isWaiterOnly(user: AuthUser | null): boolean {
  if (!user) return false;
  const roles = user.roles ?? [];
  const waiterRoles = ["waiter", "garcom"];
  const managerial = ["owner", "manager", "admin"];
  return (
    roles.some((role) => waiterRoles.includes(role)) &&
    !roles.some((role) => managerial.includes(role))
  );
}

/**
 * Permissao minima para operar o salao pelo app.
 *
 * A decisao mora em `lib/waiter-app-access` — um lugar so, compartilhado com a
 * tela de contencao (`lib/use-viewport-access`). Duas copias da mesma regra
 * foram o que deixou o cargo "Visualizador" entrar no app operacional e a
 * "visao de rua" nao alcancar /waiter. Este reexport existe para os
 * consumidores de dentro de `waiter/` nao precisarem saber onde a politica
 * mora; a regra em si nunca e reescrita aqui.
 */
export { canOperateFloorApp as canUseWaiterApp } from "../lib/waiter-app-access";

/**
 * `ready` nao e status cru de mesa (a API nao tem READY para mesa): nasce da
 * resolucao operacional quando ha item pronto esperando entrega. Ate
 * 24/09/2026 esse caso emprestava o tom `production`, e a lista de mesas do
 * garcom pintava "Pronto" com o azul de "Em preparo" enquanto o mapa, a
 * maquete e a fila de Mesas ja diziam pronto com outra cor. Agora ele tem tom
 * proprio, que a folha liga a `--ros-table-ready`.
 */
export type WaiterTone =
  | "available"
  | "occupied"
  | "production"
  | "ready"
  | "payment"
  | "attention"
  | "dirty"
  | "blocked";

export function tableStatusInfo(status: TableStatus): {
  label: string;
  tone: WaiterTone;
} {
  switch (status) {
    case "AVAILABLE":
      return { label: i18n.t("waiter.status.available"), tone: "available" };
    case "OCCUPIED":
      return { label: i18n.t("waiter.status.occupied"), tone: "occupied" };
    case "ORDER_IN_PROGRESS":
      return { label: i18n.t("waiter.status.production"), tone: "production" };
    case "WAITING_SERVICE":
      return { label: i18n.t("waiter.status.calling"), tone: "attention" };
    case "WAITING_PAYMENT":
      return { label: i18n.t("waiter.status.payment"), tone: "payment" };
    case "DIRTY":
      return { label: i18n.t("waiter.status.dirty"), tone: "dirty" };
    case "BLOCKED":
      return { label: i18n.t("waiter.status.blocked"), tone: "blocked" };
    default:
      return { label: status, tone: "occupied" };
  }
}

export function openSessionOf(table: RestaurantTable) {
  const open = (table.sessions ?? []).filter(
    (session) => session.status === "OPEN",
  );
  // A stale projection must not attach another session's bill or commands to
  // the current table. Ambiguous legacy data is an incident, not a guess.
  if (table.currentSessionId) {
    return (
      open.find((session) => session.id === table.currentSessionId) ?? null
    );
  }
  return open.length === 1 ? open[0] : null;
}

type WaiterOperationalSources = {
  table: RestaurantTable;
  tablesUpdatedAt: number;
  detail?: TableSession | null;
  detailUpdatedAt?: number;
  bill?: Bill | null;
  billUpdatedAt?: number;
};

/**
 * One operational projection for the items, bill, explanation and command.
 * dataUpdatedAt orders local cache receipts, not server revisions. Concurrent
 * mutations still require the server's transactional checks. Never let a
 * response for a previous session/branch replace the current table's identity.
 */
export function waiterOperationalTable({
  table,
  tablesUpdatedAt,
  detail,
  detailUpdatedAt = 0,
  bill,
  billUpdatedAt = 0,
}: WaiterOperationalSources): RestaurantTable {
  const current = openSessionOf(table);
  if (!current || current.id !== table.currentSessionId) return table;
  let selected = current;
  let selectedAt = tablesUpdatedAt;
  const sameBranch = (source: { tenantId: string; branchId: string }) =>
    source.tenantId === table.tenantId && source.branchId === table.branchId;
  if (
    detail &&
    detail.id === current.id &&
    detail.tableId === table.id &&
    sameBranch(detail) &&
    detailUpdatedAt > 0 &&
    detailUpdatedAt >= selectedAt
  ) {
    selected = { ...detail, waiterId: detail.waiterId ?? null };
    selectedAt = detailUpdatedAt;
  }
  if (
    selected.status === "OPEN" &&
    bill &&
    bill.tableSessionId === current.id &&
    sameBranch(bill) &&
    billUpdatedAt > 0 &&
    billUpdatedAt >= selectedAt
  ) {
    selected = { ...selected, bill };
  }
  if (selected === current) return table;
  return {
    ...table,
    sessions: (table.sessions ?? []).map((session) =>
      session.id === current.id ? selected : session,
    ),
  };
}

export function tableTotalCents(table: RestaurantTable): number {
  return openSessionOf(table)?.bill?.totalCents ?? 0;
}

export function billRemainingCents(
  bill: Pick<Bill, "totalCents" | "paidCents"> | null | undefined,
) {
  if (!bill) return 0;
  return Math.max(0, bill.totalCents - bill.paidCents);
}

/**
 * Keeps SLA and elapsed-time labels honest without refetching operational
 * data. A shared query refresh is unnecessary when only the clock changed.
 */
export function useWaiterClock(intervalMs = 30_000) {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    let timer: number | undefined;
    const resume = () => {
      window.clearInterval(timer);
      timer = undefined;
      if (document.visibilityState === "hidden") return;
      setNow(Date.now());
      timer = window.setInterval(() => setNow(Date.now()), intervalMs);
    };
    resume();
    document.addEventListener("visibilitychange", resume);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", resume);
    };
  }, [intervalMs]);
  return now;
}

/**
 * Ha itens em producao na mesa?
 *
 * READY conta. Prato pronto no balcao ainda nao chegou ao cliente, e o servidor
 * bloqueia solicitar a conta nesse estado — a lista vem de
 * `lib/kitchen-production-status`, que espelha a consulta do backend. A copia
 * local que existia aqui omitia READY: a tela oferecia "Fechar conta" e
 * escondia a faixa da regra exatamente quando a regra mordia.
 */
export function tableHasPendingProduction(table: RestaurantTable): boolean {
  const session = openSessionOf(table);
  if (!session?.orders) return false;
  return session.orders.some((order) =>
    (order.kitchenTickets ?? []).some((ticket) =>
      isActiveProductionTicket(ticket.status),
    ),
  );
}

export function tableBelongsToWaiter(
  table: RestaurantTable,
  waiterId?: string | null,
): boolean {
  if (!waiterId) return false;
  return openSessionOf(table)?.waiterId === waiterId;
}

export const WAITER_TABLE_STATES = [
  "dirty",
  "free",
  "blocked",
  "call",
  "partial",
  "payment",
  "paid",
  "ready",
  "production",
  "draft",
  "no-order",
  "consumption",
] as const;

export type WaiterOperationalState = (typeof WAITER_TABLE_STATES)[number];

export type WaiterPriorityCategory =
  "ready" | "call" | "payment" | "cleaning" | "production" | "incident";

export type WaiterPrimaryActionKind =
  | "clean"
  | "open"
  | "unblock"
  | "inspect"
  | "resolve"
  | "bill-summary"
  | "finish"
  | "deliver"
  | "follow"
  | "continue-order"
  | "new-order";

export type WaiterPrimaryAction = {
  kind: WaiterPrimaryActionKind;
  label: string;
  href: string;
  allowed: boolean;
  /**
   * Permissao principal (ou a primeira ausente) para a UI explicar por que a
   * acao nao foi oferecida. O backend continua sendo a autoridade final.
   */
  requiredPermission?: string;
  /** Known operational dependency; permissions remain a separate guard. */
  blockedReason?: "draft" | "production" | "incomplete";
};

export type WaiterWait = {
  waitMinutes: number;
  /** Event is an actual timestamp; session is attendance age, never SLA. */
  waitBasis: "event" | "session" | "unknown";
  eventTime: string | null;
};

export type WaiterTableResolution = WaiterWait & {
  state: WaiterOperationalState;
  tone: WaiterTone;
  label: string;
  category: WaiterPriorityCategory;
  primaryAction: WaiterPrimaryAction;
  severity: 0 | 1 | 2 | 3;
  evidence: string[];
  /** True only when the suggested command can advance the known state. */
  actionable: boolean;
};

/**
 * Permissao ausente -> frase que o operador entende.
 *
 * Nunca imprima a CHAVE. "Sem permissao: bill.payment.register" nao diz nada a
 * um garcom e ainda expoe o catalogo interno; o que resolve o dia dele e saber
 * que a acao existe, que o perfil dele nao a tem, e a quem pedir.
 */
const PERMISSION_REASON_KEYS: Readonly<Record<string, string>> = {
  "table.manage": "waiter.permissions.tableManage",
  "table.session.open": "waiter.permissions.sessionOpen",
  "table.session.close": "waiter.permissions.sessionClose",
  "order.create": "waiter.permissions.orderCreate",
  "order.item.add": "waiter.permissions.orderItemAdd",
  "order.item.cancel": "waiter.permissions.orderItemCancel",
  "bill.payment.register": "waiter.permissions.paymentRegister",
  "bill.request_payment": "waiter.permissions.billRequest",
};

/**
 * Por que esta acao esta apagada — ou `null` quando ela nao esta.
 *
 * A guarda de `allowed` mora AQUI, dentro do helper, e nao em cada consumidor,
 * por um motivo concreto: `operationalAction` preenche `requiredPermission` com
 * `missing ?? requiredPermissions[0]`, entao o campo tem valor mesmo quando a
 * acao E permitida — ali ele aponta uma permissao que o usuario TEM. Qualquer
 * tela que fizesse `{action.requiredPermission && <Motivo/>}` carimbaria "sem
 * permissao" em botao que funciona. Com a decisao centralizada, esse erro nao
 * tem onde acontecer.
 */
export function waiterActionDenialReason(
  action: WaiterPrimaryAction,
): string | null {
  if (action.allowed) return null;
  if (action.blockedReason) {
    return i18n.t(`waiter.intelligence.blocked.${action.blockedReason}`);
  }
  const key = action.requiredPermission
    ? PERMISSION_REASON_KEYS[action.requiredPermission]
    : undefined;
  // Chave nova no catalogo de permissoes sem frase propria ainda cai numa
  // explicacao verdadeira, nunca num botao mudo.
  return i18n.t(key ?? "waiter.permissions.generic");
}

export type WaiterPermissionSet = readonly string[] | ReadonlySet<string>;

function permissionAllowed(
  permissions: WaiterPermissionSet | undefined,
  permission: string,
): boolean {
  // Missing authentication context must never authorize a command.
  if (permissions === undefined) return false;
  const set = permissions as ReadonlySet<string>;
  return typeof set.has === "function"
    ? set.has(permission)
    : (permissions as readonly string[]).includes(permission);
}

function operationalAction(
  permissions: WaiterPermissionSet | undefined,
  kind: WaiterPrimaryActionKind,
  label: string,
  href: string,
  requiredPermissions: readonly string[] = [],
): WaiterPrimaryAction {
  const missing = ["table.view", ...requiredPermissions].find(
    (permission) => !permissionAllowed(permissions, permission),
  );
  return {
    kind,
    label,
    href,
    allowed: !missing,
    requiredPermission: missing ?? requiredPermissions[0],
  };
}

function inspectAction(
  table: RestaurantTable,
  permissions: WaiterPermissionSet | undefined,
): WaiterPrimaryAction {
  return operationalAction(
    permissions,
    "inspect",
    i18n.t("waiter.tables.action.follow"),
    `/tables/${table.id}`,
    ["table.view"],
  );
}

function readyTicketCount(table: RestaurantTable): number {
  let count = 0;
  const session = openSessionOf(table);
  for (const order of session?.orders ?? []) {
    if (order.status === "CANCELLED") continue;
    for (const ticket of order.kitchenTickets ?? []) {
      if (ticket.status === "READY") count += 1;
    }
  }
  return count;
}

type CompactOrder = NonNullable<
  NonNullable<RestaurantTable["sessions"]>[number]["orders"]
>[number];

/*
 * "Pronto" era decidido aqui por uma funcao local, e o mapa e a fila de Mesas
 * decidiam cada um do seu jeito. A regra desta funcao era a certa — item ou
 * ticket `READY`; sem detalhe, o status agregado do pedido — e desde
 * 24/09/2026 ela mora em `lib/ready-to-serve`, onde as tres telas a leem.
 */

function hasPreparingWork(order: CompactOrder): boolean {
  const tickets = order.kitchenTickets ?? [];
  return (
    tickets.some(
      (ticket) =>
        ticket.status === "OPEN" || ticket.status === "IN_PREPARATION",
    ) ||
    (tickets.length === 0 &&
      (order.status === "SENT" || order.status === "IN_PREPARATION"))
  );
}

function oldestInstant(
  values: Array<string | null | undefined>,
  now: number,
): string | null {
  const valid = values.filter((value): value is string => {
    if (!value || !/(?:Z|[+-]\d{2}:\d{2})$/i.test(value)) return false;
    const time = Date.parse(value);
    return Number.isFinite(time) && time <= now;
  });
  return (
    valid.sort(
      (a, b) => Date.parse(a) - Date.parse(b) || a.localeCompare(b),
    )[0] ?? null
  );
}

function stateWait(
  table: RestaurantTable,
  state: WaiterOperationalState,
  now: number,
): WaiterWait {
  const session = openSessionOf(table);
  const orders = (session?.orders ?? []).filter(
    (order) => order.status !== "CANCELLED",
  );
  let basis: WaiterWait["waitBasis"] = "event";
  let times: Array<string | null | undefined> = [];
  if (state === "ready") {
    times = orders.flatMap((order) => [
      ...(order.items ?? [])
        .filter((item) => item.status === "READY")
        .map((item) => item.readyAt),
      ...(order.kitchenTickets ?? [])
        .filter((ticket) => ticket.status === "READY")
        .map((ticket) => ticket.readyAt),
    ]);
  } else if (state === "production") {
    times = orders.flatMap((order) => {
      const tickets = (order.kitchenTickets ?? []).filter(
        (ticket) =>
          ticket.status === "OPEN" || ticket.status === "IN_PREPARATION",
      );
      return tickets.length
        ? tickets.map((ticket) => ticket.createdAt)
        : order.status === "SENT" || order.status === "IN_PREPARATION"
          ? [order.sentAt]
          : [];
    });
  } else if (state === "draft") {
    times = orders
      .filter((order) => order.status === "DRAFT")
      .map((order) => order.createdAt);
  } else if (state === "no-order" || state === "consumption") {
    basis = "session";
    times = [session?.openedAt];
  }
  // updatedAt is not the time of a call/payment request/cleaning transition.
  // Unknown stays unknown; opening the session is never a fallback SLA clock.
  const eventTime = oldestInstant(times, now);
  return {
    eventTime,
    waitBasis: eventTime ? basis : "unknown",
    waitMinutes: eventTime
      ? Math.max(0, Math.floor((now - Date.parse(eventTime)) / 60_000))
      : 0,
  };
}

export function waiterWaitLabel(wait: WaiterWait): string {
  if (wait.waitBasis === "unknown")
    return i18n.t("waiter.intelligence.waitUnknown");
  if (wait.waitBasis === "session")
    return i18n.t("waiter.intelligence.sessionAge", {
      count: wait.waitMinutes,
    });
  return wait.waitMinutes < 1
    ? i18n.t("ui.time.now")
    : i18n.t("waiter.common.waitMinutes", { count: wait.waitMinutes });
}

function stateLabel(state: WaiterOperationalState): string {
  switch (state) {
    case "dirty":
      return i18n.t("waiter.status.dirty");
    case "free":
      return i18n.t("waiter.status.available");
    case "blocked":
      return i18n.t("waiter.status.blocked");
    case "call":
      return i18n.t("waiter.status.calling");
    case "partial":
      return i18n.t("waiter.detail.billStatus.partial");
    case "payment":
      return i18n.t("waiter.status.payment");
    case "paid":
      return i18n.t("waiter.detail.billStatus.paid");
    case "ready":
      return i18n.t("waiter.detail.orderStatus.ready");
    case "production":
      return i18n.t("waiter.status.production");
    case "draft":
      return i18n.t("waiter.detail.orderStatus.draft");
    case "no-order":
      return i18n.t("waiter.detail.itemsEmptyTitle");
    case "consumption":
      return i18n.t("waiter.detail.billStatus.open");
  }
}

/**
 * Fonte unica para o estado operacional e a proxima acao de uma mesa.
 *
 * Incidentes de identidade sao terminais. Nos demais estados, chamado,
 * entrega, conta e rascunho coexistem; uma necessidade nunca apaga outra.
 */
export function resolveWaiterNeeds(
  table: RestaurantTable,
  permissions?: WaiterPermissionSet,
  now = Date.now(),
): WaiterTableResolution[] {
  const rows: WaiterTableResolution[] = [];
  const session = openSessionOf(table);
  const activeOrders = (session?.orders ?? []).filter(
    (order) => order.status !== "CANCELLED",
  );
  const bill = session?.bill ?? null;
  const totalCents = bill?.totalCents ?? 0;
  const paidCents = bill?.paidCents ?? 0;
  const remainingCents = billRemainingCents(bill);
  const receiptBalance = waiterReceiptBalance(bill);
  const receiptDetail = !receiptBalance.known
    ? i18n.t("waiter.checkout.receipt.unknown")
    : receiptBalance.pending > 0
      ? i18n.t("waiter.checkout.receipt.pendingDetail", {
          amount: money(receiptBalance.pending),
        })
      : `${i18n.t("waiter.checkout.receipt.available")}: ${money(receiptBalance.available)}`;
  const draftOrder = activeOrders.find((order) => order.status === "DRAFT");
  const readyOrders = activeOrders.filter(orderHasReadyToServe);
  const readyItems = readyOrders.reduce(
    (sum, order) =>
      sum +
      (order.items ?? [])
        .filter((item) => item.status === "READY")
        .reduce((itemSum, item) => itemSum + item.quantity, 0),
    0,
  );
  const readyTickets = readyTicketCount(table);
  const hasPendingProduction =
    tableHasPendingProduction(table) || activeOrders.some(hasPreparingWork);

  const build = (
    state: WaiterOperationalState,
    tone: WaiterTone,
    category: WaiterPriorityCategory,
    severity: 0 | 1 | 2 | 3,
    evidence: string[],
    primaryAction: WaiterPrimaryAction,
  ): WaiterTableResolution => ({
    state,
    tone,
    label:
      state === "paid" && bill?.totalCents === 0
        ? i18n.t("waiter.checkout.handoff.noBalanceTitle")
        : stateLabel(state),
    category,
    primaryAction,
    severity,
    ...stateWait(table, state, now),
    evidence,
    actionable:
      primaryAction.allowed &&
      !["inspect", "follow", "bill-summary"].includes(primaryAction.kind),
  });

  const openSessions = (table.sessions ?? []).filter(
    (candidate) => candidate.status === "OPEN",
  );
  if (
    (table.currentSessionId && !session) ||
    openSessions.length > 1 ||
    (session && table.currentSessionId !== session.id)
  ) {
    return [
      build(
        "no-order",
        "attention",
        "incident",
        3,
        [i18n.t("waiter.intelligence.inconsistentSession")],
        inspectAction(table, permissions),
      ),
    ];
  }
  if (session && !Array.isArray(session.orders)) {
    return [
      build(
        "no-order",
        "attention",
        "incident",
        3,
        [i18n.t("waiter.intelligence.incompleteOrders")],
        inspectAction(table, permissions),
      ),
    ];
  }

  if (table.status === "DIRTY") {
    const inconsistent = Boolean(session);
    return [
      build(
        "dirty",
        "dirty",
        inconsistent ? "incident" : "cleaning",
        inconsistent ? 3 : 2,
        inconsistent
          ? [
              i18n.t("waiter.status.dirty"),
              i18n.t("waiter.tables.statusLine.open"),
            ]
          : [i18n.t("waiter.detail.dirtyBody")],
        inconsistent
          ? inspectAction(table, permissions)
          : operationalAction(
              permissions,
              "clean",
              i18n.t("waiter.detail.cleanAction"),
              `/tables/${table.id}`,
              ["table.manage"],
            ),
      ),
    ];
  }

  if (table.status === "AVAILABLE") {
    const inconsistent = Boolean(session);
    return [
      build(
        "free",
        "available",
        "incident",
        inconsistent ? 3 : 0,
        inconsistent
          ? [
              i18n.t("waiter.tables.statusLine.free"),
              i18n.t("waiter.tables.statusLine.open"),
            ]
          : [i18n.t("waiter.tables.statusLine.free")],
        inconsistent
          ? inspectAction(table, permissions)
          : operationalAction(
              permissions,
              "open",
              i18n.t("waiter.tables.action.open"),
              `/tables/${table.id}`,
              ["table.session.open"],
            ),
      ),
    ];
  }

  if (table.status === "BLOCKED") {
    const unblock = operationalAction(
      permissions,
      "unblock",
      i18n.t("waiter.tables.action.unblock"),
      `/tables/${table.id}`,
      ["table.manage"],
    );
    return [
      build(
        "blocked",
        "blocked",
        "incident",
        2,
        [i18n.t("waiter.detail.blockedBody")],
        session || table.currentSessionId
          ? inspectAction(table, permissions)
          : unblock,
      ),
    ];
  }

  /**
   * Mesa ocupada SEM sessao aberta — e o que fazer com ela.
   *
   * Antes, os quatro status que chegam aqui sem sessao caiam todos em
   * `inspect`: um botao "Acompanhar" que imprime um aviso e acaba. Nao havia
   * abrir (o painel exige AVAILABLE), nao havia liberar, nao havia cancelar
   * atendimento (todas as acoes secundarias vivem dentro de `{session && ...}`).
   * A mesa ficava morta ate alguem entrar pelo admin.
   *
   * As transicoes aqui sao as LEGAIS do servidor, nao as convenientes:
   *
   * - `WAITING_SERVICE` sem sessao e um chamado em mesa livre. A saida nao e
   *   liberar, e ABRIR — que o backend aceita.
   * - Para os demais, `AVAILABLE` nao esta na lista de destino de
   *   `ORDER_IN_PROGRESS` nem de `WAITING_SERVICE`: um botao unico mandando
   *   AVAILABLE devolveria 400 "Transicao invalida". `DIRTY` esta em TODAS as
   *   listas e nao tem guarda de `currentSessionId`, entao e a unica saida
   *   segura para os quatro — e de la o "Mesa limpa" que ja existe leva a
   *   AVAILABLE.
   * - Com `currentSessionId` preenchido e nenhuma sessao OPEN, o app nao tem
   *   conserto: `AVAILABLE` e barrado pelo guard do servidor, e close/cancel/
   *   transfer exigem sessao OPEN. Nem o gerente resolve pela UI. Entao NAO se
   *   oferece botao, e o texto diz a verdade — pedir "chame o gerente" sugeriria
   *   um gesto que nao existe.
   */
  if (!session) {
    if (table.status === "WAITING_SERVICE" && !table.currentSessionId) {
      return [
        build(
          "call",
          "attention",
          "call",
          3,
          [i18n.t("waiter.priorities.callDetail")],
          operationalAction(
            permissions,
            "open",
            i18n.t("waiter.tables.action.open"),
            `/tables/${table.id}`,
            ["table.session.open"],
          ),
        ),
      ];
    }
    if (table.currentSessionId) {
      return [
        build(
          "no-order",
          "attention",
          "incident",
          3,
          [
            i18n.t("waiter.tables.stuckSession", {
              id: table.currentSessionId.slice(0, 8),
            }),
          ],
          inspectAction(table, permissions),
        ),
      ];
    }
    return [
      build(
        "no-order",
        "attention",
        "incident",
        3,
        [i18n.t("waiter.tables.recoverBody")],
        operationalAction(
          permissions,
          "clean",
          i18n.t("waiter.tables.action.recover"),
          `/tables/${table.id}`,
          ["table.manage"],
        ),
      ),
    ];
  }

  if (table.status === "WAITING_SERVICE") {
    rows.push(
      build(
        "call",
        "attention",
        "call",
        3,
        [i18n.t("waiter.priorities.callDetail")],
        operationalAction(
          permissions,
          "resolve",
          i18n.t("waiter.tables.action.serve"),
          `/tables/${table.id}`,
          ["table.manage"],
        ),
      ),
    );
  }

  // A entrega fisica vem antes do fechamento financeiro. O backend impede
  // encerrar a sessao enquanto houver ticket READY; esconder esse estado
  // atras de uma conta paga deixaria o garcom preso em "Finalizar".
  if (readyOrders.length > 0) {
    const deliver = operationalAction(
      permissions,
      "deliver",
      i18n.t("waiter.detail.suggestReady", {
        count: Math.max(readyItems, 1),
      }),
      `/tables/${table.id}`,
      ["table.manage"],
    );
    const canConfirmDelivery = readyTickets > 0 && deliver.allowed;
    rows.push(
      build(
        "ready",
        "ready",
        "ready",
        3,
        [
          readyItems > 0
            ? i18n.t("waiter.detail.readyBanner", { count: readyItems })
            : i18n.t("waiter.priorities.readyDetail"),
          ...(!deliver.allowed ? [waiterActionDenialReason(deliver)!] : []),
        ],
        canConfirmDelivery
          ? deliver
          : operationalAction(
              permissions,
              "follow",
              i18n.t("waiter.tables.action.follow"),
              `/tables/${table.id}`,
              ["table.view"],
            ),
      ),
    );
  }

  if (
    bill &&
    remainingCents > 0 &&
    (bill.status === "PARTIALLY_PAID" ||
      (bill.status === "PAYMENT_REQUESTED" && paidCents > 0))
  ) {
    rows.push(
      build(
        "partial",
        "payment",
        "payment",
        3,
        [
          i18n.t("waiter.detail.heroPartial", { amount: money(paidCents) }),
          receiptDetail,
        ],
        operationalAction(
          permissions,
          "bill-summary",
          i18n.t("waiter.checkout.handoff.viewBill"),
          `/tables/${table.id}/checkout`,
          ["bill.view"],
        ),
      ),
    );
  } else if (
    bill &&
    remainingCents === 0 &&
    (bill.status === "PAID" || bill.status === "CLOSED")
  ) {
    const finish =
      bill.status === "CLOSED"
        ? operationalAction(
            permissions,
            "finish",
            i18n.t("waiter.detail.finishTable"),
            `/tables/${table.id}`,
            ["bill.view", "table.session.close"],
          )
        : operationalAction(
            permissions,
            "bill-summary",
            i18n.t("waiter.checkout.handoff.viewBill"),
            `/tables/${table.id}/checkout`,
            ["bill.view"],
          );
    const blockedReason =
      bill.status !== "CLOSED"
        ? undefined
        : draftOrder
          ? "draft"
          : tableHasPendingProduction(table)
            ? "production"
            : undefined;
    rows.push(
      build(
        "paid",
        "payment",
        "payment",
        3,
        [
          i18n.t(
            bill.status === "CLOSED"
              ? "waiter.detail.heroPaid"
              : bill.totalCents === 0
                ? "waiter.checkout.handoff.noBalanceBody"
                : "waiter.checkout.handoff.paidBody",
          ),
          `${i18n.t("waiter.detail.summaryTotal")}: ${money(totalCents)}`,
        ],
        blockedReason ? { ...finish, allowed: false, blockedReason } : finish,
      ),
    );
  } else if (
    table.status === "WAITING_PAYMENT" ||
    bill?.status === "PAYMENT_REQUESTED"
  ) {
    const canReview =
      Boolean(bill) &&
      remainingCents > 0 &&
      (bill?.status === "PAYMENT_REQUESTED" ||
        bill?.status === "PARTIALLY_PAID");
    rows.push(
      build(
        "payment",
        "payment",
        "payment",
        3,
        [
          bill
            ? receiptDetail
            : i18n.t(
                permissionAllowed(permissions, "bill.view")
                  ? "waiter.checkout.errors.noBill"
                  : "waiter.intelligence.billHidden",
              ),
        ],
        canReview
          ? operationalAction(
              permissions,
              "bill-summary",
              i18n.t("waiter.checkout.handoff.viewBill"),
              `/tables/${table.id}/checkout`,
              ["bill.view"],
            )
          : inspectAction(table, permissions),
      ),
    );
  }

  if (
    activeOrders.some(hasPreparingWork) ||
    (hasPendingProduction && readyOrders.length === 0)
  ) {
    rows.push(
      build(
        "production",
        "production",
        "production",
        1,
        [i18n.t("waiter.detail.suggestProduction")],
        operationalAction(
          permissions,
          "follow",
          i18n.t("waiter.tables.action.follow"),
          `/tables/${table.id}`,
          ["table.view"],
        ),
      ),
    );
  }

  if (draftOrder) {
    const draftPermission = [
      "order.item.add",
      "order.send_to_kitchen",
      "order.item.cancel",
    ].find((permission) => permissionAllowed(permissions, permission));
    rows.push(
      build(
        "draft",
        "occupied",
        "incident",
        2,
        [i18n.t("waiter.priorities.draftDetail")],
        draftPermission
          ? operationalAction(
              permissions,
              "continue-order",
              i18n.t("waiter.detail.continueOrder"),
              `/tables/${table.id}/order`,
              [draftPermission],
            )
          : inspectAction(table, permissions),
      ),
    );
  }

  if (rows.length > 0) return rows;

  if (
    activeOrders.length === 0 &&
    totalCents === 0 &&
    !hasWaiterConsumption(bill, activeOrders)
  ) {
    return [
      build(
        "no-order",
        "attention",
        "incident",
        2,
        [i18n.t("waiter.detail.itemsEmptyBody")],
        operationalAction(
          permissions,
          "new-order",
          i18n.t("waiter.detail.newOrder"),
          `/tables/${table.id}/order`,
          ["order.create", "order.item.add"],
        ),
      ),
    ];
  }

  return [
    build(
      "consumption",
      "occupied",
      "incident",
      0,
      [
        i18n.t("waiter.detail.heroInProgress"),
        i18n.t("waiter.priorities.overdueDetail", {
          elapsed: elapsedLabel(session.openedAt, now),
        }),
      ],
      operationalAction(
        permissions,
        "new-order",
        i18n.t("waiter.detail.newOrder"),
        `/tables/${table.id}/order`,
        ["order.create", "order.item.add"],
      ),
    ),
  ];
}

const STATE_TIE_ORDER: Readonly<Record<WaiterOperationalState, number>> = {
  ready: 0,
  call: 1,
  partial: 2,
  payment: 3,
  paid: 4,
  dirty: 5,
  draft: 6,
  "no-order": 7,
  blocked: 8,
  production: 9,
  consumption: 10,
  free: 11,
};

/** Transparent queue policy, not a prediction or a restaurant SLA.
 * A known five-minute interval contributes one aging step. It is unbounded:
 * an older actionable need can eventually pass newly arriving ones. Unknown
 * event clocks never borrow the session's age to gain urgency.
 */
function priorityScore(
  resolved: Pick<
    WaiterTableResolution,
    "severity" | "waitBasis" | "waitMinutes"
  >,
): number {
  return (
    resolved.severity * 30 +
    (resolved.waitBasis === "unknown"
      ? 0
      : Math.floor(resolved.waitMinutes / 5))
  );
}

function compareNeeds(
  a: WaiterTableResolution,
  b: WaiterTableResolution,
): number {
  return (
    Number(b.actionable) - Number(a.actionable) ||
    Number(b.primaryAction.allowed) - Number(a.primaryAction.allowed) ||
    priorityScore(b) - priorityScore(a) ||
    b.waitMinutes - a.waitMinutes ||
    STATE_TIE_ORDER[a.state] - STATE_TIE_ORDER[b.state]
  );
}

/** One useful next action per table; the queue retains every concurrent need. */
export function resolveWaiterTable(
  table: RestaurantTable,
  permissions?: WaiterPermissionSet,
  now = Date.now(),
): WaiterTableResolution {
  return resolveWaiterNeeds(table, permissions, now).sort(compareNeeds)[0];
}

export type WaiterPriorityKind =
  "call" | "ready" | "payment" | "draft" | "overdue";
export type WaiterPriority = WaiterWait & {
  id: string;
  kind: WaiterPriorityKind;
  category: WaiterPriorityCategory;
  state: WaiterOperationalState;
  tableId: string;
  tableCode: string;
  title: string;
  detail: string;
  severity: 1 | 2 | 3;
  evidence: string[];
  action: WaiterPrimaryAction;
  actionable: boolean;
  rankScore: number;
};

export function prioritiesFromTables(
  tables: RestaurantTable[],
  waiterId?: string | null,
  ownOnly = false,
  permissions?: WaiterPermissionSet,
  now = Date.now(),
): WaiterPriority[] {
  const rows: WaiterPriority[] = [];
  for (const table of tables) {
    const session = openSessionOf(table);
    const mine = Boolean(waiterId && session?.waiterId === waiterId);
    // Shared floor tasks have no active owner. A call on another waiter's
    // occupied table does not become "mine" merely by changing status.
    const shared =
      !session &&
      !table.currentSessionId &&
      (table.status === "DIRTY" ||
        table.status === "BLOCKED" ||
        table.status === "WAITING_SERVICE");
    if (ownOnly && !mine && !shared) continue;

    for (const resolved of resolveWaiterNeeds(table, permissions, now)) {
      const overdue =
        resolved.state === "consumption" &&
        resolved.waitBasis === "session" &&
        resolved.waitMinutes >= 120;
      if (resolved.severity === 0 && !overdue) continue;
      let kind: WaiterPriorityKind = "overdue";
      let title = i18n.t("waiter.common.table", { code: table.code });
      if (resolved.state === "call") {
        kind = "call";
        title = i18n.t("waiter.priorities.callTitle", { code: table.code });
      } else if (resolved.state === "ready") {
        kind = "ready";
        title = i18n.t("waiter.priorities.readyTitle", { code: table.code });
      } else if (["partial", "payment", "paid"].includes(resolved.state)) {
        kind = "payment";
        title = i18n.t("waiter.priorities.paymentTitle", { code: table.code });
      } else if (resolved.state === "draft" || resolved.state === "no-order") {
        kind = "draft";
        title = i18n.t("waiter.priorities.draftTitle", { code: table.code });
      } else if (overdue) {
        title = i18n.t("waiter.priorities.overdueTitle", { code: table.code });
      }
      const suggested = overdue
        ? inspectAction(table, permissions)
        : resolved.primaryAction;
      const action =
        suggested.href === `/tables/${table.id}`
          ? { ...suggested, href: `${suggested.href}?need=${resolved.state}` }
          : suggested;
      const severity = overdue ? 1 : (resolved.severity as 1 | 2 | 3);
      const evidence = [...resolved.evidence];
      const denied = waiterActionDenialReason(action);
      if (denied && !evidence.includes(denied)) evidence.push(denied);
      rows.push({
        id: `${table.id}:${resolved.state}`,
        kind,
        category: resolved.category,
        state: resolved.state,
        tableId: table.id,
        tableCode: table.code,
        title,
        detail: evidence[0] ?? resolved.label,
        severity,
        waitMinutes: resolved.waitMinutes,
        waitBasis: resolved.waitBasis,
        eventTime: resolved.eventTime,
        evidence,
        action,
        actionable: !overdue && resolved.actionable,
        rankScore: priorityScore({ ...resolved, severity }),
      });
    }
  }
  const locale = getActiveFormatting().locale;
  return rows.sort(
    (a, b) =>
      Number(b.actionable) - Number(a.actionable) ||
      Number(b.action.allowed) - Number(a.action.allowed) ||
      b.rankScore - a.rankScore ||
      b.waitMinutes - a.waitMinutes ||
      STATE_TIE_ORDER[a.state] - STATE_TIE_ORDER[b.state] ||
      a.tableCode.localeCompare(b.tableCode, locale, { numeric: true }) ||
      a.tableId.localeCompare(b.tableId, "en") ||
      a.id.localeCompare(b.id, "en"),
  );
}

export const money = formatCurrency;

export function elapsedLabel(iso?: string | null, now = Date.now()): string {
  if (!iso || !oldestInstant([iso], now)) return "—";
  const min = Math.max(0, Math.floor((now - Date.parse(iso)) / 60_000));
  if (min < 1) return i18n.t("ui.time.now");
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  return m === 0 ? `${h}h` : `${h}h${String(m).padStart(2, "0")}`;
}

/** Lista de mesas — mesma query key do dashboard, entao o realtime atualiza. */
function assignDemoSessionsToWaiter(
  tables: RestaurantTable[],
  waiterId?: string | null,
): RestaurantTable[] {
  if (!waiterId) return tables;
  return tables.map((table) => ({
    ...table,
    sessions: table.sessions?.map((session) =>
      session.status === "OPEN" && session.waiterId !== waiterId
        ? { ...session, waiterId }
        : session,
    ),
  }));
}

function useWaiterDataSource() {
  const { token, user } = useAuth();
  const { demoMode, tables: fixtureTables } = useWaiterDemo();
  const demoTables = useMemo(
    () => assignDemoSessionsToWaiter(fixtureTables, user?.id),
    [fixtureTables, user?.id],
  );
  return { token, user, demoMode, demoTables };
}

export function useWaiterTables() {
  const { token, user, demoMode, demoTables } = useWaiterDataSource();
  return useQuery<RestaurantTable[]>({
    queryKey: demoMode
      ? ["waiter-demo", "tables", user?.id ?? "anonymous"]
      : ["tables"],
    queryFn: () =>
      demoMode ? Promise.resolve(demoTables) : api.tables(token ?? ""),
    enabled: demoMode || Boolean(token),
    initialData: demoMode ? demoTables : undefined,
    staleTime: demoMode ? Infinity : 0,
    refetchOnWindowFocus: !demoMode,
    // Realtime may miss an event during reconnection. Repair the shared table
    // projection while visible; the clock itself never triggers a fetch.
    refetchInterval: demoMode ? false : 30_000,
    refetchIntervalInBackground: false,
    refetchOnReconnect: !demoMode,
  });
}

/** Detalhe da sessao (inclui pedidos + conta). Key compartilhada com o dashboard. */
export function useSessionDetail(sessionId: string | null | undefined) {
  const { token, user, demoMode, demoTables } = useWaiterDataSource();
  const demoSession = demoMode ? demoSessionById(demoTables, sessionId) : null;
  return useQuery({
    queryKey: demoMode
      ? [
          "waiter-demo",
          "table-session-detail",
          user?.id ?? "anonymous",
          sessionId,
        ]
      : ["table-session-detail", sessionId],
    queryFn: () => {
      if (demoMode && demoSession) return Promise.resolve(demoSession);
      return api.tableSession(token ?? "", sessionId as string);
    },
    enabled: Boolean(sessionId && (demoMode ? demoSession : token)),
    initialData: demoMode ? (demoSession ?? undefined) : undefined,
    staleTime: demoMode ? Infinity : 0,
    refetchOnWindowFocus: !demoMode,
  });
}

/** Conta por sessao. Usa a rota canonica /bills/session/:id. */
export function useBillBySession(sessionId: string | null | undefined) {
  const { token, user, demoMode, demoTables } = useWaiterDataSource();
  const demoBill = demoMode
    ? (demoSessionById(demoTables, sessionId)?.bill ?? null)
    : null;
  return useQuery({
    queryKey: demoMode
      ? ["waiter-demo", "bill", "session", user?.id ?? "anonymous", sessionId]
      : ["bill", "session", sessionId],
    queryFn: () => {
      if (demoMode && demoBill) return Promise.resolve(demoBill);
      return api.billBySession(token ?? "", sessionId as string);
    },
    enabled: Boolean(sessionId && (demoMode ? demoBill : token)),
    initialData: demoMode ? (demoBill ?? undefined) : undefined,
    staleTime: demoMode ? Infinity : 0,
    refetchOnWindowFocus: !demoMode,
  });
}

import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "../auth/use-auth";
import {
  api,
  type AuthUser,
  type Bill,
  type RestaurantTable,
  type TableStatus,
} from "../lib/api";
import {
  formatCurrency,
  getActiveFormatting,
  minutesSince,
} from "../ui/formatters";
import i18n from "../i18n";
import { isActiveProductionTicket } from "../lib/kitchen-production-status";
import { demoSessionById, useWaiterDemo } from "./waiter-demo-data";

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

export type WaiterTone =
  | "available"
  | "occupied"
  | "production"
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
  return table.sessions?.find((s) => s.status === "OPEN") ?? null;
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
  const [, setTick] = useState(0);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setTick((current) => current + 1);
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [intervalMs]);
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
  | "receive"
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
};

export type WaiterTableResolution = {
  state: WaiterOperationalState;
  tone: WaiterTone;
  label: string;
  category: WaiterPriorityCategory;
  primaryAction: WaiterPrimaryAction;
  severity: 0 | 1 | 2 | 3;
  waitMinutes: number;
  evidence: string[];
  /** 0..1. Cai quando o payload compacto nao traz o timestamp/dado decisivo. */
  confidence: number;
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
  // Compatibilidade: consumidores antigos nao passavam permissoes.
  if (permissions === undefined) return true;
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
  const missing = requiredPermissions.find(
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
    for (const ticket of order.kitchenTickets ?? []) {
      if (ticket.status === "READY") count += 1;
    }
  }
  return count;
}

function stateWaitMinutes(
  table: RestaurantTable,
  state: WaiterOperationalState,
): number {
  const session = openSessionOf(table);
  const activeOrders = (session?.orders ?? []).filter(
    (order) => order.status !== "CANCELLED",
  );
  const stateOrder =
    state === "draft"
      ? activeOrders.find((order) => order.status === "DRAFT")
      : state === "ready"
        ? activeOrders.find(
            (order) =>
              order.status === "READY" ||
              order.status === "PARTIALLY_READY" ||
              (order.items ?? []).some((item) => item.status === "READY") ||
              (order.kitchenTickets ?? []).some(
                (ticket) => ticket.status === "READY",
              ),
          )
        : state === "production"
          ? activeOrders.find(
              (order) =>
                order.status === "SENT" ||
                order.status === "IN_PREPARATION" ||
                (order.kitchenTickets ?? []).some(
                  (ticket) =>
                    ticket.status === "OPEN" ||
                    ticket.status === "IN_PREPARATION",
                ),
            )
          : undefined;

  if (stateOrder?.createdAt) return minutesSince(stateOrder.createdAt);
  if (
    state === "dirty" ||
    state === "free" ||
    state === "blocked" ||
    state === "call"
  ) {
    return minutesSince(table.updatedAt ?? session?.openedAt);
  }
  return minutesSince(session?.openedAt ?? table.updatedAt);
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
 * A ordem das regras e intencional: integridade/atendimento direto, financeiro,
 * expedicao, producao e por fim consumo. Assim uma mesa paga nao continua
 * aparecendo como "aguardando pagamento", nem um item pronto fica escondido
 * atras de um rascunho mais novo.
 */
export function resolveWaiterTable(
  table: RestaurantTable,
  permissions?: WaiterPermissionSet,
): WaiterTableResolution {
  const session = openSessionOf(table);
  const activeOrders = (session?.orders ?? []).filter(
    (order) => order.status !== "CANCELLED",
  );
  const bill = session?.bill ?? null;
  const totalCents = bill?.totalCents ?? 0;
  const paidCents = bill?.paidCents ?? 0;
  const remainingCents = billRemainingCents(bill);
  const draftOrder = activeOrders.find((order) => order.status === "DRAFT");
  const readyOrders = activeOrders.filter(
    (order) =>
      order.status === "READY" ||
      order.status === "PARTIALLY_READY" ||
      (order.items ?? []).some((item) => item.status === "READY") ||
      (order.kitchenTickets ?? []).some((ticket) => ticket.status === "READY"),
  );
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
    tableHasPendingProduction(table) ||
    activeOrders.some(
      (order) => order.status === "SENT" || order.status === "IN_PREPARATION",
    );

  const build = (
    state: WaiterOperationalState,
    tone: WaiterTone,
    category: WaiterPriorityCategory,
    severity: 0 | 1 | 2 | 3,
    evidence: string[],
    confidence: number,
    primaryAction: WaiterPrimaryAction,
  ): WaiterTableResolution => ({
    state,
    tone,
    label: stateLabel(state),
    category,
    primaryAction,
    severity,
    waitMinutes: stateWaitMinutes(table, state),
    evidence,
    confidence,
  });

  if (table.status === "DIRTY") {
    const inconsistent = Boolean(session);
    return build(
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
      inconsistent ? 0.45 : 1,
      inconsistent
        ? inspectAction(table, permissions)
        : operationalAction(
            permissions,
            "clean",
            i18n.t("waiter.detail.cleanAction"),
            `/tables/${table.id}`,
            ["table.manage"],
          ),
    );
  }

  if (table.status === "AVAILABLE") {
    const inconsistent = Boolean(session);
    return build(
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
      inconsistent ? 0.4 : 1,
      inconsistent
        ? inspectAction(table, permissions)
        : operationalAction(
            permissions,
            "open",
            i18n.t("waiter.tables.action.open"),
            `/tables/${table.id}`,
            ["table.session.open"],
          ),
    );
  }

  if (table.status === "BLOCKED") {
    const unblock = operationalAction(
      permissions,
      "unblock",
      i18n.t("waiter.tables.action.unblock"),
      `/tables/${table.id}`,
      ["table.manage"],
    );
    return build(
      "blocked",
      "blocked",
      "incident",
      2,
      [i18n.t("waiter.detail.blockedBody")],
      1,
      unblock.allowed ? unblock : inspectAction(table, permissions),
    );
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
      return build(
        "call",
        "attention",
        "call",
        3,
        [i18n.t("waiter.priorities.callDetail")],
        0.9,
        operationalAction(
          permissions,
          "open",
          i18n.t("waiter.tables.action.open"),
          `/tables/${table.id}`,
          ["table.session.open"],
        ),
      );
    }
    if (table.currentSessionId) {
      return build(
        "no-order",
        "attention",
        "incident",
        3,
        [
          i18n.t("waiter.tables.stuckSession", {
            id: table.currentSessionId.slice(0, 8),
          }),
        ],
        0.35,
        inspectAction(table, permissions),
      );
    }
    return build(
      "no-order",
      "attention",
      "incident",
      3,
      [i18n.t("waiter.tables.recoverBody")],
      0.6,
      operationalAction(
        permissions,
        "clean",
        i18n.t("waiter.tables.action.recover"),
        `/tables/${table.id}`,
        ["table.manage"],
      ),
    );
  }

  if (table.status === "WAITING_SERVICE") {
    return build(
      "call",
      "attention",
      "call",
      3,
      [i18n.t("waiter.priorities.callDetail")],
      1,
      operationalAction(
        permissions,
        "resolve",
        i18n.t("waiter.tables.action.serve"),
        `/tables/${table.id}`,
        ["table.manage"],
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
    return build(
      "ready",
      "production",
      "ready",
      3,
      [
        readyItems > 0
          ? i18n.t("waiter.detail.readyBanner", { count: readyItems })
          : i18n.t("waiter.priorities.readyDetail"),
      ],
      readyItems > 0 || readyTickets > 0 ? 0.96 : 0.82,
      canConfirmDelivery
        ? deliver
        : operationalAction(
            permissions,
            "follow",
            i18n.t("waiter.tables.action.follow"),
            `/tables/${table.id}`,
            ["order.view"],
          ),
    );
  }

  if (
    bill &&
    remainingCents > 0 &&
    (bill.status === "PARTIALLY_PAID" || paidCents > 0)
  ) {
    return build(
      "partial",
      "payment",
      "payment",
      3,
      [
        i18n.t("waiter.detail.heroPartial", { amount: money(paidCents) }),
        `${i18n.t("waiter.detail.heroRemaining")}: ${money(remainingCents)}`,
      ],
      0.98,
      operationalAction(
        permissions,
        "receive",
        i18n.t("waiter.tables.action.receive"),
        `/tables/${table.id}/checkout`,
        ["bill.payment.register"],
      ),
    );
  }

  if (
    bill &&
    totalCents > 0 &&
    remainingCents === 0 &&
    (bill.status === "PAID" ||
      bill.status === "CLOSED" ||
      paidCents >= totalCents)
  ) {
    const required =
      bill.status === "CLOSED"
        ? ["table.session.close"]
        : ["bill.close", "table.session.close"];
    return build(
      "paid",
      "payment",
      "payment",
      3,
      [
        i18n.t("waiter.detail.heroPaid"),
        `${i18n.t("waiter.detail.summaryTotal")}: ${money(totalCents)}`,
      ],
      0.98,
      operationalAction(
        permissions,
        "finish",
        i18n.t("waiter.detail.finishTable"),
        `/tables/${table.id}`,
        required,
      ),
    );
  }

  if (
    table.status === "WAITING_PAYMENT" ||
    bill?.status === "PAYMENT_REQUESTED"
  ) {
    const canReceive =
      Boolean(bill) &&
      remainingCents > 0 &&
      (bill?.status === "PAYMENT_REQUESTED" ||
        bill?.status === "PARTIALLY_PAID");
    return build(
      "payment",
      "payment",
      "payment",
      3,
      [
        bill
          ? i18n.t("waiter.priorities.paymentDetail", {
              amount: money(remainingCents),
            })
          : i18n.t("waiter.checkout.errors.noBill"),
      ],
      bill ? 0.98 : 0.5,
      canReceive
        ? operationalAction(
            permissions,
            "receive",
            i18n.t("waiter.tables.action.receive"),
            `/tables/${table.id}/checkout`,
            ["bill.payment.register"],
          )
        : inspectAction(table, permissions),
    );
  }

  if (hasPendingProduction) {
    return build(
      "production",
      "production",
      "production",
      1,
      [i18n.t("waiter.detail.suggestProduction")],
      tableHasPendingProduction(table) ? 0.96 : 0.86,
      operationalAction(
        permissions,
        "follow",
        i18n.t("waiter.tables.action.follow"),
        `/tables/${table.id}`,
        ["order.view"],
      ),
    );
  }

  if (draftOrder) {
    return build(
      "draft",
      "occupied",
      "incident",
      2,
      [i18n.t("waiter.priorities.draftDetail")],
      0.97,
      operationalAction(
        permissions,
        "continue-order",
        i18n.t("waiter.detail.continueOrder"),
        `/tables/${table.id}/order`,
        ["order.item.add"],
      ),
    );
  }

  if (activeOrders.length === 0 && totalCents === 0) {
    return build(
      "no-order",
      "attention",
      "incident",
      2,
      [i18n.t("waiter.detail.itemsEmptyBody")],
      0.9,
      operationalAction(
        permissions,
        "new-order",
        i18n.t("waiter.detail.newOrder"),
        `/tables/${table.id}/order`,
        ["order.create", "order.item.add"],
      ),
    );
  }

  return build(
    "consumption",
    "occupied",
    "incident",
    0,
    [
      i18n.t("waiter.detail.heroInProgress"),
      i18n.t("waiter.priorities.overdueDetail", {
        elapsed: elapsedLabel(session.openedAt),
      }),
    ],
    0.88,
    operationalAction(
      permissions,
      "new-order",
      i18n.t("waiter.detail.newOrder"),
      `/tables/${table.id}/order`,
      ["order.create", "order.item.add"],
    ),
  );
}

export type WaiterPriorityKind =
  "call" | "ready" | "payment" | "draft" | "overdue";
export type WaiterPriority = {
  kind: WaiterPriorityKind;
  category: WaiterPriorityCategory;
  state: WaiterOperationalState;
  tableId: string;
  tableCode: string;
  title: string;
  detail: string;
  severity: 1 | 2 | 3;
  waitMinutes: number;
  evidence: string[];
  confidence: number;
  action: WaiterPrimaryAction;
};

export function prioritiesFromTables(
  tables: RestaurantTable[],
  waiterId?: string | null,
  ownOnly = false,
  permissions?: WaiterPermissionSet,
): WaiterPriority[] {
  const rows: WaiterPriority[] = [];
  for (const table of tables) {
    const session = openSessionOf(table);
    if (ownOnly && session?.waiterId !== waiterId) {
      // Limpeza, bloqueio e chamado sem sessao sao responsabilidades visiveis
      // do salao; as demais mesas continuam estritamente pessoais.
      if (
        table.status !== "DIRTY" &&
        table.status !== "BLOCKED" &&
        table.status !== "WAITING_SERVICE"
      ) {
        continue;
      }
    }

    const resolved = resolveWaiterTable(table, permissions);
    const overdue = Boolean(
      resolved.state === "consumption" &&
      session &&
      minutesSince(session.openedAt) >= 120,
    );
    if (resolved.severity === 0 && !overdue) continue;

    let kind: WaiterPriorityKind = "overdue";
    let title = i18n.t("waiter.common.table", { code: table.code });
    if (resolved.state === "call") {
      kind = "call";
      title = i18n.t("waiter.priorities.callTitle", { code: table.code });
    } else if (resolved.state === "ready") {
      kind = "ready";
      title = i18n.t("waiter.priorities.readyTitle", { code: table.code });
    } else if (
      resolved.state === "partial" ||
      resolved.state === "payment" ||
      resolved.state === "paid"
    ) {
      kind = "payment";
      title = i18n.t("waiter.priorities.paymentTitle", {
        code: table.code,
      });
    } else if (resolved.state === "draft" || resolved.state === "no-order") {
      kind = "draft";
      title = i18n.t("waiter.priorities.draftTitle", {
        code: table.code,
      });
    } else if (overdue) {
      title = i18n.t("waiter.priorities.overdueTitle", {
        code: table.code,
      });
    }

    const action = overdue
      ? operationalAction(
          permissions,
          "follow",
          i18n.t("waiter.tables.action.follow"),
          `/tables/${table.id}`,
          ["table.view"],
        )
      : resolved.primaryAction;
    const evidence =
      overdue && session
        ? [
            i18n.t("waiter.priorities.overdueDetail", {
              elapsed: elapsedLabel(session.openedAt),
            }),
            ...resolved.evidence,
          ]
        : resolved.evidence;
    rows.push({
      kind,
      category: overdue ? "incident" : resolved.category,
      state: resolved.state,
      tableId: table.id,
      tableCode: table.code,
      title,
      detail: evidence[0] ?? resolved.label,
      severity: overdue ? 1 : (resolved.severity as 1 | 2 | 3),
      waitMinutes:
        overdue && session
          ? minutesSince(session.openedAt)
          : resolved.waitMinutes,
      evidence,
      confidence: resolved.confidence,
      action,
    });
  }
  return rows.sort(
    (a, b) =>
      b.severity - a.severity ||
      b.waitMinutes - a.waitMinutes ||
      a.tableCode.localeCompare(b.tableCode, getActiveFormatting().locale, {
        numeric: true,
      }),
  );
}

export const money = formatCurrency;

export function elapsedLabel(iso?: string | null): string {
  if (!iso) return "—";
  const min = minutesSince(iso);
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

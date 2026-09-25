/* -------------------------------------------------------------------------- */
/* Camada de inteligencia operacional (MVP por regras).                        */
/* Calcula, a partir das mesas/sessoes reais, metricas vivas: tempo, carga,    */
/* risco de insatisfacao, alertas acionaveis e um resumo em linguagem natural. */
/* E deterministica e auditavel — quando a IA real entrar, troca-se so aqui.   */
/* -------------------------------------------------------------------------- */

import type { RestaurantTable, TableStatus } from './api';
import { formatCurrency, formatElapsed, minutesSince } from '../ui/formatters';
import i18n from '../i18n';
import { tableHasReadyToServe } from './ready-to-serve.js';

// Duracao: fonte unica no Design System (ui/formatters), reexportada.
export { formatElapsed, minutesSince };

export type RiskLevel = 'calm' | 'attention' | 'high' | 'critical';

export type TableMeta = {
  occupied: boolean;
  /** Sessao aberta por tempo incompativel com uma operacao normal. */
  staleSession: boolean;
  partySize: number;
  capacity: number;
  elapsedMin: number;
  elapsedLabel: string;
  orders: number;
  lastOrderMin: number;
  preparing: number;
  ready: number;
  billCents: number;
};

export type TableRisk = {
  score: number;
  level: RiskLevel;
  confidence: number;
  reasons: string[];
};

export type FloorAlert = {
  id: string;
  tableId: string | null;
  title: string;
  detail: string;
  action: string;
  severity: 'info' | 'warning' | 'high' | 'critical';
  kind: 'service' | 'payment' | 'delay' | 'ready' | 'dirty' | 'bottleneck' | 'integrity';
  score: number;
};

export type FloorPriority = 'high' | 'medium' | 'low';

export type FloorCockpitAction = {
  id: string;
  tableId: string | null;
  tableLabel: string | null;
  title: string;
  detail: string;
  action: string;
  priority: FloorPriority;
  kind: FloorAlert['kind'] | 'opening' | 'cash' | 'flow';
  score: number;
  metric?: string;
};

export type FloorAreaSignal = {
  key: 'bar' | 'kitchen' | 'cashier' | 'entrance';
  label: string;
  value: string;
  detail: string;
  tone: FloorPriority | 'neutral';
  counters: Record<string, number>;
};

export type FloorCockpitSnapshot = {
  generatedAt: string;
  actions: FloorCockpitAction[];
  priorityCounts: Record<FloorPriority, number>;
  areaSignals: Record<FloorAreaSignal['key'], FloorAreaSignal>;
};

const activeStatuses: TableStatus[] = [
  'OCCUPIED',
  'WAITING_SERVICE',
  'ORDER_IN_PROGRESS',
  'WAITING_PAYMENT',
];

/** Acima deste limite, a sessao exige saneamento e nao alimenta previsao de giro. */
export const STALE_SESSION_MIN = 12 * 60;

function tableLabelOf(table: RestaurantTable): string {
  return table.name ?? i18n.t('floorIntel.common.table', { code: table.code });
}

export function tableMeta(table: RestaurantTable): TableMeta {
  const session = table.sessions?.[0] ?? null;
  const orders = session?.orders ?? [];
  const realOrders = orders.filter((order) => order.status !== 'DRAFT');
  const tickets = orders.flatMap((order) => order.kitchenTickets ?? []);
  const preparing = tickets.filter((ticket) =>
    ['OPEN', 'IN_PREPARATION', 'PARTIALLY_READY'].includes(ticket.status),
  ).length;
  const ready = tickets.filter((ticket) => ticket.status === 'READY').length;

  const lastOrderAt = realOrders
    .map((order) => order.createdAt)
    .sort()
    .at(-1);

  const elapsedMin = session ? minutesSince(session.openedAt) : 0;
  const staleSession = Boolean(session && elapsedMin > STALE_SESSION_MIN);

  return {
    occupied: Boolean(session),
    staleSession,
    partySize: session?.partySize ?? 0,
    capacity: table.capacity,
    elapsedLabel: staleSession
      ? i18n.t('floorIntel.predictions.reviewSession')
      : formatElapsed(elapsedMin),
    elapsedMin,
    orders: realOrders.length,
    lastOrderMin: lastOrderAt ? minutesSince(lastOrderAt) : elapsedMin,
    preparing,
    ready,
    billCents: session?.bill?.totalCents ?? 0,
  };
}

export function tableRisk(table: RestaurantTable, meta = tableMeta(table)): TableRisk {
  let score = 0;
  const reasons: string[] = [];

  if (meta.staleSession) {
    score += 80;
    reasons.push(
      i18n.t('floorIntel.risk.staleOpen', { elapsed: formatElapsed(meta.elapsedMin) }),
    );
  }

  if (table.status === 'WAITING_SERVICE') {
    score += 48;
    reasons.push(i18n.t('floorIntel.risk.serviceCalled'));
  }

  if (table.status === 'WAITING_PAYMENT') {
    score += 26;
    reasons.push(i18n.t('floorIntel.risk.paymentRequested'));
  }

  if (meta.occupied && !meta.staleSession && meta.orders === 0 && meta.elapsedMin > 7) {
    const add = Math.min(38, (meta.elapsedMin - 7) * 3);
    score += add;
    reasons.push(i18n.t('floorIntel.risk.seatedNoOrder', { minutes: meta.elapsedMin }));
  }

  if (!meta.staleSession && meta.preparing > 0 && meta.lastOrderMin > 16) {
    const add = Math.min(32, (meta.lastOrderMin - 16) * 2.4);
    score += add;
    reasons.push(i18n.t('floorIntel.risk.orderInProduction', { minutes: meta.lastOrderMin }));
  }

  if (meta.ready > 0) {
    const add = Math.min(24, 9 + meta.ready * 6);
    score += add;
    reasons.push(i18n.t('floorIntel.risk.readyWaiting', { count: meta.ready }));
  }

  if (
    meta.occupied &&
    !meta.staleSession &&
    meta.orders > 0 &&
    meta.preparing === 0 &&
    meta.ready === 0 &&
    meta.lastOrderMin > 22
  ) {
    const add = Math.min(20, meta.lastOrderMin - 22);
    score += add;
    reasons.push(i18n.t('floorIntel.risk.noNewOrder', { minutes: meta.lastOrderMin }));
  }

  if (table.status === 'DIRTY') {
    score = Math.max(score, 14);
    reasons.push(i18n.t('floorIntel.risk.dirtyTable'));
  }

  score = Math.round(Math.min(100, Math.max(0, score)));
  const confidence = Math.min(0.92, 0.62 + reasons.length * 0.08);

  let level: RiskLevel = 'calm';
  if (score >= 76) level = 'critical';
  else if (score >= 51) level = 'high';
  else if (score >= 21) level = 'attention';

  return { score, level, confidence, reasons };
}

/** Metrica de "calor" 0..1 para o heatmap — combina consumo e permanencia. */
export function tableHeat(table: RestaurantTable, meta = tableMeta(table)): number {
  if (!meta.occupied) return 0;
  const moneyHeat = Math.min(1, meta.billCents / 20_000);
  const timeHeat = Math.min(1, meta.elapsedMin / 120);
  return Math.min(1, moneyHeat * 0.7 + timeHeat * 0.3);
}

export type HeatMode = 'consumo' | 'permanencia' | 'atraso' | 'movimento';

// Getters: a traducao e resolvida no ACESSO, nunca no import (idioma pode mudar).
export const heatModeLabel: Record<HeatMode, string> = {
  get consumo() {
    return i18n.t('floorIntel.heat.consumptionLabel');
  },
  get permanencia() {
    return i18n.t('floorIntel.heat.stayLabel');
  },
  get atraso() {
    return i18n.t('floorIntel.heat.delayLabel');
  },
  get movimento() {
    return i18n.t('floorIntel.heat.movementLabel');
  },
};

export const heatModeHint: Record<HeatMode, string> = {
  get consumo() {
    return i18n.t('floorIntel.heat.consumptionHint');
  },
  get permanencia() {
    return i18n.t('floorIntel.heat.stayHint');
  },
  get atraso() {
    return i18n.t('floorIntel.heat.delayHint');
  },
  get movimento() {
    return i18n.t('floorIntel.heat.movementHint');
  },
};

/** Calor 0..1 por dimensao — alimenta os subfiltros do mapa de calor. */
export function tableHeatBy(
  table: RestaurantTable,
  meta = tableMeta(table),
  mode: HeatMode = 'consumo',
): number {
  if (!meta.occupied) return 0;
  switch (mode) {
    case 'consumo':
      return Math.min(1, meta.billCents / 20_000);
    case 'permanencia':
      return Math.min(1, meta.elapsedMin / 120);
    case 'atraso': {
      let h = 0;
      if (meta.preparing > 0 && meta.lastOrderMin > 12) {
        h += Math.min(0.6, (meta.lastOrderMin - 12) / 28);
      }
      if (meta.ready > 0) h += Math.min(0.5, 0.2 + meta.ready * 0.15);
      if (table.status === 'WAITING_SERVICE') h += 0.4;
      if (table.status === 'WAITING_PAYMENT') h += 0.25;
      return Math.min(1, h);
    }
    case 'movimento':
      return Math.min(
        1,
        meta.orders * 0.2 + (meta.partySize / Math.max(1, meta.capacity)) * 0.5,
      );
    default:
      return tableHeat(table, meta);
  }
}

export type SalonPulse = {
  total: number;
  free: number;
  occupied: number;
  service: number;
  payment: number;
  dirty: number;
  blocked: number;
  kitchenLoad: number;
  barReady: number;
  occupancyPct: number;
  guests: number;
};

export function salonPulse(tables: RestaurantTable[]): SalonPulse {
  let kitchenLoad = 0;
  let barReady = 0;
  let guests = 0;

  for (const table of tables) {
    const meta = tableMeta(table);
    kitchenLoad += meta.preparing;
    barReady += meta.ready;
    guests += meta.partySize;
  }

  const count = (status: TableStatus) =>
    tables.filter((table) => table.status === status).length;

  const occupiedLike = tables.filter((table) =>
    activeStatuses.includes(table.status),
  ).length;

  return {
    total: tables.length,
    free: count('AVAILABLE'),
    occupied: count('OCCUPIED') + count('ORDER_IN_PROGRESS'),
    service: count('WAITING_SERVICE'),
    payment: count('WAITING_PAYMENT'),
    dirty: count('DIRTY'),
    blocked: count('BLOCKED'),
    kitchenLoad,
    barReady,
    occupancyPct: tables.length ? Math.round((occupiedLike / tables.length) * 100) : 0,
    guests,
  };
}

// Severidade e id de tipo do alerta sao contratos (ids); o texto vem do i18n.
const alertSeverity = {
  service: 'high',
  payment: 'warning',
  delay: 'high',
  ready: 'warning',
  dirty: 'info',
  integrity: 'high',
} as const;

type CopyAlertKind = keyof typeof alertSeverity;

export function buildAlerts(tables: RestaurantTable[]): FloorAlert[] {
  const alerts: FloorAlert[] = [];

  for (const table of tables) {
    const meta = tableMeta(table);
    const risk = tableRisk(table, meta);
    const label = tableLabelOf(table);

    if (meta.staleSession) {
      alerts.push(
        makeAlert(
          'integrity',
          table,
          label,
          i18n.t('floorIntel.alerts.integrity.detail', {
            elapsed: formatElapsed(meta.elapsedMin),
          }),
          risk.score + 50,
        ),
      );
      continue;
    }

    /*
     * PRATO NO PASSE VEM ANTES DO CHAMADO (24/09/2026). "Pronto" e a regra
     * unica de `lib/ready-to-serve` — a do no do mapa, da fila de Mesas e do
     * garcom —, e nao mais so a contagem de tickets: um item pronto num ticket
     * ainda em preparo ja pinta o no de Lima. E ele fica ACIMA do chamado
     * (+45 contra +40) e nao some quando a mesa chamou: o dono levou para o
     * mapa a ordem da fila, pronto > conta > chamado. Sem ticket pronto para
     * contar, a frase nao inventa numero.
     */
    if (tableHasReadyToServe(table)) {
      alerts.push(
        makeAlert(
          'ready',
          table,
          label,
          meta.ready > 0
            ? i18n.t('floorIntel.alerts.ready.detail', { count: meta.ready })
            : i18n.t('floorIntel.alerts.ready.detailNoCount'),
          risk.score + 45,
        ),
      );
    }
    if (table.status === 'WAITING_SERVICE') {
      alerts.push(
        makeAlert(
          'service',
          table,
          label,
          i18n.t('floorIntel.alerts.service.waitingDetail', { elapsed: meta.elapsedLabel }),
          risk.score + 40,
        ),
      );
      continue;
    }
    if (meta.preparing > 0 && meta.lastOrderMin > 16) {
      alerts.push(
        makeAlert(
          'delay',
          table,
          label,
          i18n.t('floorIntel.alerts.delay.detail', { minutes: meta.lastOrderMin }),
          risk.score + 20,
        ),
      );
    }
    if (table.status === 'WAITING_PAYMENT') {
      alerts.push(
        makeAlert(
          'payment',
          table,
          label,
          i18n.t('floorIntel.alerts.payment.detail', { elapsed: meta.elapsedLabel }),
          risk.score + 10,
        ),
      );
    }
    if (meta.occupied && meta.orders === 0 && meta.elapsedMin > 7) {
      alerts.push(
        makeAlert(
          'service',
          table,
          label,
          i18n.t('floorIntel.alerts.service.idleDetail', { elapsed: meta.elapsedLabel }),
          risk.score + 15,
        ),
      );
    }
    if (table.status === 'DIRTY') {
      alerts.push(
        makeAlert('dirty', table, label, i18n.t('floorIntel.alerts.dirty.detail'), risk.score),
      );
    }
  }

  return alerts.sort((a, b) => b.score - a.score).slice(0, 8);
}

/**
 * Adapter do cockpit vivo.
 * Hoje agrega regras locais com dados de mesas/sessoes/pedidos/tickets.
 * Quando a IA/API assumir, este formato pode continuar alimentando a UI.
 */
export function buildFloorCockpit(tables: RestaurantTable[]): FloorCockpitSnapshot {
  const actions = buildCockpitActions(tables);
  const priorityCounts: Record<FloorPriority, number> = {
    high: actions.filter((action) => action.priority === 'high').length,
    medium: actions.filter((action) => action.priority === 'medium').length,
    low: actions.filter((action) => action.priority === 'low').length,
  };

  return {
    generatedAt: new Date().toISOString(),
    actions,
    priorityCounts,
    areaSignals: buildAreaSignals(tables),
  };
}

function buildCockpitActions(tables: RestaurantTable[]): FloorCockpitAction[] {
  const mappedAlerts = buildAlerts(tables).map((alert) => {
    const table = alert.tableId ? tables.find((item) => item.id === alert.tableId) ?? null : null;
    const meta = table ? tableMeta(table) : null;

    return {
      id: alert.id,
      tableId: alert.tableId,
      tableLabel: table ? tableLabelOf(table) : null,
      title: alert.title,
      detail: alert.detail,
      action: alert.action,
      priority: priorityFromAlert(alert),
      kind: alert.kind,
      score: alert.score,
      metric: meta?.occupied ? meta.elapsedLabel : undefined,
    } satisfies FloorCockpitAction;
  });

  const flowActions: FloorCockpitAction[] = [];
  const largeAvailableTables: RestaurantTable[] = [];

  for (const table of tables) {
    const meta = tableMeta(table);
    const label = tableLabelOf(table);

    if (meta.occupied && meta.billCents >= 15_000 && table.status !== 'WAITING_PAYMENT') {
      flowActions.push({
        id: `flow-ticket-${table.id}`,
        tableId: table.id,
        tableLabel: label,
        title: i18n.t('floorIntel.cockpit.highSpend.title', { label }),
        detail: i18n.t('floorIntel.cockpit.highSpend.detail', {
          amount: formatMoneyShort(meta.billCents),
          elapsed: meta.elapsedLabel,
        }),
        action: i18n.t('floorIntel.cockpit.highSpend.action'),
        priority: 'medium',
        kind: 'flow',
        score: 42,
        metric: formatMoneyShort(meta.billCents),
      });
    }

    if (table.status === 'AVAILABLE' && meta.occupied === false && table.capacity >= 6) {
      largeAvailableTables.push(table);
    }
  }

  if (largeAvailableTables.length > 0) {
    const candidates = largeAvailableTables
      .sort((a, b) => b.capacity - a.capacity || a.code.localeCompare(b.code))
      .slice(0, 4);
    const minCapacity = Math.min(...candidates.map((table) => table.capacity));

    flowActions.push({
      id: 'opening-large-group',
      tableId: candidates[0]?.id ?? null,
      tableLabel: null,
      title: i18n.t('floorIntel.cockpit.largeGroup.title', { capacity: minCapacity }),
      detail: i18n.t('floorIntel.cockpit.largeGroup.detail', {
        options: formatTableList(candidates),
      }),
      action: i18n.t('floorIntel.cockpit.largeGroup.action'),
      priority: 'low',
      kind: 'opening',
      score: 8 + candidates.length,
      metric: i18n.t('floorIntel.cockpit.largeGroup.metric', { count: candidates.length }),
    });
  }

  return compactCockpitActions([...mappedAlerts, ...flowActions])
    .sort((a, b) => priorityWeight(b.priority) - priorityWeight(a.priority) || b.score - a.score)
    .slice(0, 10);
}

function compactCockpitActions(actions: FloorCockpitAction[]): FloorCockpitAction[] {
  const grouped: FloorCockpitAction[] = [];
  const passThrough: FloorCockpitAction[] = [];

  for (const kind of ['ready', 'dirty', 'flow'] as const) {
    const matches = actions.filter((action) => action.kind === kind && action.tableLabel);
    if (matches.length <= 1) continue;

    grouped.push({
      id: `group-${kind}`,
      tableId: matches[0]?.tableId ?? null,
      tableLabel: null,
      title: i18n.t(`floorIntel.cockpit.groups.${kind}.title`),
      detail: `${formatActionTableList(matches)}.`,
      action: i18n.t(`floorIntel.cockpit.groups.${kind}.action`),
      priority: kind === 'dirty' && matches.length < 3 ? 'low' : 'medium',
      kind,
      score: Math.max(...matches.map((action) => action.score)) + matches.length,
      metric: i18n.t('floorIntel.common.tables', { count: matches.length }),
    });
  }

  for (const action of actions) {
    if (
      (action.kind === 'ready' && actions.filter((item) => item.kind === 'ready').length > 1) ||
      (action.kind === 'dirty' && actions.filter((item) => item.kind === 'dirty').length > 1) ||
      (action.kind === 'flow' && actions.filter((item) => item.kind === 'flow').length > 1)
    ) {
      continue;
    }

    passThrough.push(action);
  }

  return [...grouped, ...passThrough];
}

function formatActionTableList(actions: FloorCockpitAction[]) {
  return joinList(actions.map((action) => action.tableLabel).filter(Boolean) as string[]);
}

function formatTableList(tables: RestaurantTable[]) {
  return joinList(tables.map((table) => tableLabelOf(table)));
}

function joinList(values: string[]) {
  if (values.length <= 1) return values[0] ?? '';
  return i18n.t('floorIntel.common.listOr', {
    items: values.slice(0, -1).join(', '),
    last: values[values.length - 1],
  });
}

function buildAreaSignals(tables: RestaurantTable[]): Record<FloorAreaSignal['key'], FloorAreaSignal> {
  const stats = collectOperationalStats(tables);

  return {
    kitchen: {
      key: 'kitchen',
      label: i18n.t('floorIntel.areas.kitchen'),
      value: `${stats.kitchenActive}`,
      detail:
        stats.kitchenActive > 0
          ? i18n.t('floorIntel.areas.productionDetail', {
              preparing: stats.kitchenPreparing,
              ready: stats.kitchenReady,
            })
          : i18n.t('floorIntel.areas.kitchenCalm'),
      tone: stats.kitchenReady > 0 || stats.kitchenPreparing >= 6 ? 'high' : stats.kitchenActive > 0 ? 'medium' : 'neutral',
      counters: {
        active: stats.kitchenActive,
        preparing: stats.kitchenPreparing,
        ready: stats.kitchenReady,
      },
    },
    bar: {
      key: 'bar',
      label: i18n.t('floorIntel.areas.bar'),
      value: `${stats.barActive}`,
      detail:
        stats.barActive > 0
          ? i18n.t('floorIntel.areas.productionDetail', {
              preparing: stats.barPreparing,
              ready: stats.barReady,
            })
          : i18n.t('floorIntel.areas.barCalm'),
      tone: stats.barReady > 0 || stats.barPreparing >= 4 ? 'high' : stats.barActive > 0 ? 'medium' : 'neutral',
      counters: {
        active: stats.barActive,
        preparing: stats.barPreparing,
        ready: stats.barReady,
      },
    },
    cashier: {
      key: 'cashier',
      label: i18n.t('floorIntel.areas.cashier'),
      value: `${stats.paymentTables}`,
      detail:
        stats.paymentTables > 0
          ? i18n.t('floorIntel.areas.cashierDetail', {
              amount: formatMoneyShort(stats.paymentRemainingCents),
            })
          : i18n.t('floorIntel.areas.cashierCalm'),
      tone: stats.paymentTables >= 3 ? 'high' : stats.paymentTables > 0 ? 'medium' : 'neutral',
      counters: {
        waiting: stats.paymentTables,
        remainingCents: stats.paymentRemainingCents,
      },
    },
    entrance: {
      key: 'entrance',
      label: i18n.t('floorIntel.areas.entrance'),
      value: `${stats.availableTables}`,
      detail: i18n.t('floorIntel.areas.entranceDetail', {
        seats: stats.availableSeats,
        dirty: stats.dirtyTables,
      }),
      tone: stats.availableTables === 0 ? 'high' : stats.dirtyTables > 0 ? 'medium' : 'neutral',
      counters: {
        tables: stats.availableTables,
        seats: stats.availableSeats,
        dirty: stats.dirtyTables,
      },
    },
  };
}

function collectOperationalStats(tables: RestaurantTable[]) {
  const stats = {
    kitchenActive: 0,
    kitchenPreparing: 0,
    kitchenReady: 0,
    barActive: 0,
    barPreparing: 0,
    barReady: 0,
    paymentTables: 0,
    paymentRemainingCents: 0,
    availableTables: 0,
    availableSeats: 0,
    dirtyTables: 0,
  };

  for (const table of tables) {
    if (table.status === 'AVAILABLE') {
      stats.availableTables += 1;
      stats.availableSeats += table.capacity;
    }

    if (table.status === 'DIRTY') {
      stats.dirtyTables += 1;
    }

    const bill = table.sessions?.[0]?.bill;
    if (table.status === 'WAITING_PAYMENT' || bill?.status === 'PAYMENT_REQUESTED' || bill?.status === 'PARTIALLY_PAID') {
      stats.paymentTables += 1;
      stats.paymentRemainingCents += Math.max(0, (bill?.totalCents ?? 0) - (bill?.paidCents ?? 0));
    }

    for (const order of table.sessions?.[0]?.orders ?? []) {
      for (const ticket of order.kitchenTickets ?? []) {
        if (ticket.status === 'CANCELLED' || ticket.status === 'DELIVERED') continue;

        const station = ticket.kitchenStation?.type ?? 'KITCHEN';
        const isBar = station === 'BAR' || station === 'COFFEE';
        const isReady = ticket.status === 'READY';

        if (isBar) {
          stats.barActive += 1;
          if (isReady) stats.barReady += 1;
          else stats.barPreparing += 1;
        } else {
          stats.kitchenActive += 1;
          if (isReady) stats.kitchenReady += 1;
          else stats.kitchenPreparing += 1;
        }
      }
    }
  }

  return stats;
}

function priorityFromAlert(alert: FloorAlert): FloorPriority {
  if (alert.severity === 'critical' || alert.severity === 'high') return 'high';
  if (alert.severity === 'warning') return 'medium';
  return 'low';
}

function priorityWeight(priority: FloorPriority) {
  if (priority === 'high') return 3;
  if (priority === 'medium') return 2;
  return 1;
}

function makeAlert(
  kind: CopyAlertKind,
  table: RestaurantTable,
  label: string,
  detail: string,
  score: number,
): FloorAlert {
  return {
    id: `${kind}-${table.id}`,
    tableId: table.id,
    title: `${i18n.t(`floorIntel.alerts.${kind}.title`)} - ${label}`,
    detail,
    action: i18n.t(`floorIntel.alerts.${kind}.action`),
    severity: alertSeverity[kind],
    kind,
    score,
  };
}

/* -------------------------------------------------------------------------- */
/* Camada do "Salao vivo" (redesign 2026-07): predicao de giro por mesa,       */
/* KPIs agregados e insights rotativos — tudo derivado das mesas reais.        */
/* -------------------------------------------------------------------------- */

/** Permanencia esperada (min) — FALLBACK quando nao ha perfil aprendido. */
export const EXPECTED_STAY_MIN = 85;

/** Espelho do perfil operacional do backend (Fase 8-A) — so o que o preditor usa. */
export type OperatingProfileLike = {
  stayByBucket: Record<string, { medianMin: number; sample: number }>;
  stayOverallMin: number | null;
};

const PROFILE_MIN_SAMPLE = 5;

function daypartOf(date: Date): string {
  const hour = date.getHours();
  if (hour >= 5 && hour <= 10) return 'manha';
  if (hour >= 11 && hour <= 14) return 'almoco';
  if (hour >= 15 && hour <= 17) return 'tarde';
  if (hour >= 18 && hour <= 22) return 'jantar';
  return 'noite';
}

function sizeBandOf(partySize: number): string {
  if (partySize <= 2) return '1-2';
  if (partySize <= 4) return '3-4';
  return '5+';
}

/**
 * Permanencia esperada APRENDIDA (mediana do bucket dia x horario x grupo do
 * perfil da filial). Cadeia de fallback honesta: bucket exato -> sem dia da
 * semana -> mediana global -> null (chamador usa EXPECTED_STAY_MIN).
 */
export function expectedStayFromProfile(
  profile: OperatingProfileLike | null | undefined,
  openedAt: Date,
  partySize: number,
): number | null {
  if (!profile) return null;
  const daypart = daypartOf(openedAt);
  const band = sizeBandOf(Math.max(1, partySize));
  const exact = profile.stayByBucket[`${openedAt.getDay()}|${daypart}|${band}`];
  if (exact && exact.sample >= PROFILE_MIN_SAMPLE) return exact.medianMin;
  const byDaypart = profile.stayByBucket[`any|${daypart}|${band}`];
  if (byDaypart && byDaypart.sample >= PROFILE_MIN_SAMPLE) return byDaypart.medianMin;
  return profile.stayOverallMin;
}

export type TurnPrediction = {
  /** Rotulo curto exibido no card ("girando · libera logo", "libera em ~12min"...). */
  label: string;
  /** True quando a mesa deve liberar nos proximos ~15 minutos. */
  releasingSoon: boolean;
};

/** Predicao de giro da mesa — regra deterministica sobre dados reais. */
export function tableTurnPrediction(
  table: RestaurantTable,
  meta = tableMeta(table),
  expectedStay: number = EXPECTED_STAY_MIN,
): TurnPrediction | null {
  if (!meta.occupied) return null;

  if (meta.staleSession) {
    return { label: i18n.t('floorIntel.predictions.reviewSession'), releasingSoon: false };
  }

  if (table.status === 'WAITING_PAYMENT') {
    return { label: i18n.t('floorIntel.predictions.releasingSoon'), releasingSoon: true };
  }

  if (meta.orders === 0) {
    return { label: i18n.t('floorIntel.predictions.awaitingFirstOrder'), releasingSoon: false };
  }

  const remaining = expectedStay - meta.elapsedMin;
  if (remaining <= 8) {
    return { label: i18n.t('floorIntel.predictions.releasingSoon'), releasingSoon: true };
  }
  if (remaining <= 25) {
    return {
      label: i18n.t('floorIntel.predictions.releasesIn', {
        minutes: Math.max(1, Math.round(remaining)),
      }),
      releasingSoon: remaining <= 15,
    };
  }
  return { label: i18n.t('floorIntel.predictions.onTrack'), releasingSoon: false };
}

export type SalonKpis = {
  totalTables: number;
  activeTables: number;
  freeTables: number;
  freeSeats: number;
  dirtyTables: number;
  occupancyPct: number;
  guests: number;
  /** Ticket medio (centavos) entre as mesas ativas agora. */
  avgTicketCents: number;
  /** Tempo medio de permanencia (min) entre as mesas ativas agora. */
  avgStayMin: number;
  /** Mesas que devem liberar nos proximos ~15 minutos. */
  releasingSoon: number;
  /** Sessoes anomalas, excluidas de medias e previsoes. */
  staleSessions: number;
};

/** KPIs vivos do salao — alimentam o hero de inteligencia e a ocupacao. */
export function salonKpis(
  tables: RestaurantTable[],
  expectedStayFor?: (table: RestaurantTable, meta: TableMeta) => number | null,
): SalonKpis {
  const activeRows = tables
    .filter((table) => activeStatuses.includes(table.status))
    .map((table) => {
      const meta = tableMeta(table);
      return {
        table,
        meta,
        prediction: tableTurnPrediction(
          table,
          meta,
          expectedStayFor?.(table, meta) ?? EXPECTED_STAY_MIN,
        ),
      };
    });

  const active = activeRows.length;
  const freeRows = tables.filter((table) => table.status === 'AVAILABLE');
  const totalBill = activeRows.reduce((sum, row) => sum + row.meta.billCents, 0);
  const healthyRows = activeRows.filter((row) => !row.meta.staleSession);
  const totalStay = healthyRows.reduce((sum, row) => sum + row.meta.elapsedMin, 0);

  return {
    totalTables: tables.length,
    activeTables: active,
    freeTables: freeRows.length,
    freeSeats: freeRows.reduce((sum, table) => sum + table.capacity, 0),
    dirtyTables: tables.filter((table) => table.status === 'DIRTY').length,
    occupancyPct: tables.length ? Math.round((active / tables.length) * 100) : 0,
    guests: activeRows.reduce((sum, row) => sum + row.meta.partySize, 0),
    avgTicketCents: active ? Math.round(totalBill / active) : 0,
    avgStayMin: healthyRows.length ? Math.round(totalStay / healthyRows.length) : 0,
    releasingSoon: activeRows.filter((row) => row.prediction?.releasingSoon).length,
    staleSessions: activeRows.length - healthyRows.length,
  };
}

export type SalonInsight = {
  id: string;
  text: string;
  cta: string | null;
  tableId: string | null;
};

/** Recomendacoes rotativas do hero "Inteligencia ao vivo" — regras reais. */
export function buildSalonInsights(
  tables: RestaurantTable[],
  kpis = salonKpis(tables),
): SalonInsight[] {
  const insights: SalonInsight[] = [];

  const stale = tables
    .map((table) => ({ table, meta: tableMeta(table) }))
    .filter(({ meta }) => meta.staleSession);
  if (stale.length > 0) {
    insights.push({
      id: 'stale-sessions',
      text: i18n.t('floorIntel.insights.staleSessions', { count: stale.length }),
      cta: i18n.t('floorIntel.insights.staleSessionsCta'),
      tableId: stale[0].table.id,
    });
  }

  const calling = tables
    .map((table) => ({ table, meta: tableMeta(table) }))
    .find(
      ({ table, meta }) =>
        table.status === 'WAITING_SERVICE' ||
        (meta.occupied && !meta.staleSession && meta.orders === 0 && meta.elapsedMin > 7),
    );
  if (calling) {
    insights.push({
      id: `call-${calling.table.id}`,
      text: i18n.t('floorIntel.insights.noOrder', {
        label: tableLabelOf(calling.table),
        elapsed: calling.meta.elapsedLabel,
      }),
      cta: i18n.t('floorIntel.insights.noOrderCta'),
      tableId: calling.table.id,
    });
  }

  const payment = tables.find((table) => table.status === 'WAITING_PAYMENT');
  if (payment) {
    const bill = payment.sessions?.[0]?.bill;
    const remaining = Math.max(0, (bill?.totalCents ?? 0) - (bill?.paidCents ?? 0));
    insights.push({
      id: `pay-${payment.id}`,
      text: i18n.t('floorIntel.insights.readyToClose', {
        label: tableLabelOf(payment),
        amount: formatMoneyShort(remaining),
      }),
      cta: i18n.t('floorIntel.insights.readyToCloseCta'),
      tableId: payment.id,
    });
  }

  if (kpis.releasingSoon > 0) {
    insights.push({
      id: 'releasing',
      text: i18n.t('floorIntel.insights.releasingSoon', { count: kpis.releasingSoon }),
      cta: null,
      tableId: null,
    });
  }

  if (kpis.freeTables > 0) {
    insights.push({
      id: 'free',
      text: i18n.t('floorIntel.insights.freeTables', { count: kpis.freeTables }),
      cta: null,
      tableId: null,
    });
  }

  if (kpis.avgTicketCents > 0) {
    insights.push({
      id: 'ticket',
      text: i18n.t('floorIntel.insights.avgTicket', {
        amount: formatMoneyShort(kpis.avgTicketCents),
      }),
      cta: null,
      tableId: null,
    });
  }

  const dirty = tables.find((table) => table.status === 'DIRTY');
  if (dirty) {
    insights.push({
      id: `dirty-${dirty.id}`,
      text: i18n.t('floorIntel.insights.dirtyTable', { label: tableLabelOf(dirty) }),
      cta: i18n.t('floorIntel.insights.dirtyTableCta'),
      tableId: dirty.id,
    });
  }

  if (insights.length === 0) {
    insights.push({
      id: 'calm',
      text: i18n.t('floorIntel.insights.calm'),
      cta: null,
      tableId: null,
    });
  }

  return insights;
}

export type DaySummaryInput = {
  pulse: SalonPulse;
  topRiskTable: { label: string; risk: TableRisk } | null;
  topConsumptionTable: { label: string; billCents: number } | null;
  grossCents: number | null;
  closedBills: number | null;
  avgTicketCents: number | null;
};

/** Resumo em linguagem natural — o "gerente invisivel" do plano (por regras). */
export function buildDaySummary(input: DaySummaryInput): string[] {
  const lines: string[] = [];
  const { pulse } = input;

  if (pulse.total === 0) {
    return [i18n.t('floorIntel.summary.noTables')];
  }

  const moodWord =
    pulse.occupancyPct >= 75
      ? i18n.t('floorIntel.summary.moodFull')
      : pulse.occupancyPct >= 40
        ? i18n.t('floorIntel.summary.moodHealthy')
        : pulse.occupancyPct > 0
          ? i18n.t('floorIntel.summary.moodQuiet')
          : i18n.t('floorIntel.summary.moodEmpty');

  lines.push(
    i18n.t('floorIntel.summary.now', {
      mood: moodWord,
      occupied: pulse.occupied + pulse.service + pulse.payment,
      total: pulse.total,
      pct: pulse.occupancyPct,
      guests: pulse.guests,
    }),
  );

  if (input.topRiskTable && input.topRiskTable.risk.level !== 'calm') {
    const r = input.topRiskTable.risk;
    lines.push(
      i18n.t('floorIntel.summary.risk', {
        label: input.topRiskTable.label,
        score: r.score,
        confidence: Math.round(r.confidence * 100),
        reason: r.reasons[0] ?? i18n.t('floorIntel.summary.riskFallbackReason'),
      }),
    );
  } else if (pulse.kitchenLoad > 0 || pulse.barReady > 0) {
    lines.push(
      i18n.t('floorIntel.summary.production', {
        preparing: pulse.kitchenLoad,
        ready: pulse.barReady,
      }),
    );
  } else {
    lines.push(i18n.t('floorIntel.summary.allClear'));
  }

  if (input.grossCents !== null && input.grossCents > 0) {
    const ticket = input.avgTicketCents
      ? i18n.t('floorIntel.summary.avgTicketSuffix', {
          amount: formatMoneyShort(input.avgTicketCents),
        })
      : '';
    lines.push(
      i18n.t('floorIntel.summary.cash', {
        amount: formatMoneyShort(input.grossCents),
        closed: input.closedBills ?? 0,
        ticket,
      }),
    );
  } else if (input.topConsumptionTable && input.topConsumptionTable.billCents > 0) {
    lines.push(
      i18n.t('floorIntel.summary.topConsumption', {
        label: input.topConsumptionTable.label,
        amount: formatMoneyShort(input.topConsumptionTable.billCents),
      }),
    );
  }

  return lines;
}

function formatMoneyShort(cents: number): string {
  return formatCurrency(cents);
}

// Getters: traducao resolvida no acesso (ver heatModeLabel).
export const riskLevelLabel: Record<RiskLevel, string> = {
  get calm() {
    return i18n.t('floorIntel.risk.levelCalm');
  },
  get attention() {
    return i18n.t('floorIntel.risk.levelAttention');
  },
  get high() {
    return i18n.t('floorIntel.risk.levelHigh');
  },
  get critical() {
    return i18n.t('floorIntel.risk.levelCritical');
  },
};

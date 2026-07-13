/**
 * Simulador / Digital Twin (Fase 5) — núcleo PURO. Porque o spine guarda
 * occurredAt + stream de eventos, replay/fork/what-if caem de graça: dobra-se o
 * stream de eventos do Order em métricas operacionais, sem tocar o banco.
 *
 * - replay até T  = filtrar eventos por occurredAt <= T e dobrar.
 * - fork          = copiar o array de eventos.
 * - contrafactual = injetar/alterar eventos e re-dobrar.
 * - medir         = diff entre as métricas baseline e contrafactual.
 */

const DEFAULT_PREP_MINUTES = 15;

export interface SimEvent {
  eventType: string;
  occurredAt: Date;
  payload: Record<string, unknown>;
}

export interface OrderSimMetrics {
  itemsSent: number;
  itemsReady: number;
  itemsDelivered: number;
  itemsCancelled: number;
  avgPrepMinutes: number | null;
  lateItems: number;
}

interface ItemTrack {
  sentAt?: Date;
  readyAt?: Date;
  deliveredAt?: Date;
  cancelled?: boolean;
  prepTarget: number;
}

function minutes(from: Date, to: Date): number {
  return Math.max(0, (to.getTime() - from.getTime()) / 60000);
}

/** Dobra o stream do Order em métricas. Ordena por occurredAt (determinístico). */
export function computeOrderMetrics(events: SimEvent[]): OrderSimMetrics {
  const ordered = [...events].sort(
    (a, b) => a.occurredAt.getTime() - b.occurredAt.getTime(),
  );
  const items = new Map<string, ItemTrack>();

  const track = (id: string): ItemTrack => {
    let t = items.get(id);
    if (!t) {
      t = { prepTarget: DEFAULT_PREP_MINUTES };
      items.set(id, t);
    }
    return t;
  };

  for (const event of ordered) {
    switch (event.eventType) {
      case 'order.sent': {
        const sentItems =
          (event.payload.items as
            | Array<{
                orderItemId: string;
                status: string;
                prepMinutes?: number | null;
              }>
            | undefined) ?? [];
        for (const item of sentItems) {
          if (item.status !== 'IN_PREPARATION') continue;
          const t = track(item.orderItemId);
          t.sentAt = event.occurredAt;
          t.prepTarget = item.prepMinutes ?? DEFAULT_PREP_MINUTES;
        }
        break;
      }
      case 'order.item.ready': {
        for (const id of asIds(event.payload)) {
          const t = track(id);
          if (!t.readyAt) t.readyAt = event.occurredAt;
        }
        break;
      }
      case 'order.item.delivered': {
        for (const id of asIds(event.payload)) {
          track(id).deliveredAt = event.occurredAt;
        }
        break;
      }
      case 'order.item.cancelled': {
        const id = event.payload.orderItemId as string | undefined;
        if (id) track(id).cancelled = true;
        break;
      }
      default:
        break;
    }
  }

  let itemsSent = 0;
  let itemsReady = 0;
  let itemsDelivered = 0;
  let itemsCancelled = 0;
  let lateItems = 0;
  const prepDurations: number[] = [];

  for (const t of items.values()) {
    if (t.cancelled) {
      itemsCancelled += 1;
      continue;
    }
    if (t.sentAt) itemsSent += 1;
    if (t.readyAt) itemsReady += 1;
    if (t.deliveredAt) itemsDelivered += 1;
    if (t.sentAt && t.readyAt) {
      const prep = minutes(t.sentAt, t.readyAt);
      prepDurations.push(prep);
      if (prep > t.prepTarget) lateItems += 1;
    }
  }

  const avgPrepMinutes =
    prepDurations.length > 0
      ? round1(prepDurations.reduce((a, b) => a + b, 0) / prepDurations.length)
      : null;

  return {
    itemsSent,
    itemsReady,
    itemsDelivered,
    itemsCancelled,
    avgPrepMinutes,
    lateItems,
  };
}

function asIds(payload: Record<string, unknown>): string[] {
  const ids = payload.orderItemIds;
  return Array.isArray(ids) ? (ids as string[]) : [];
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

export interface WhatIfOptions {
  /** Eventos contrafactuais a injetar no stream (que "não aconteceram"). */
  inject?: SimEvent[];
  /** Adianta cada order.item.ready em N min (clamp: não antes do envio). */
  shiftReadyEarlierMinutes?: number;
}

/** Aplica o contrafactual sobre uma CÓPIA do stream (fork). */
export function applyCounterfactual(
  events: SimEvent[],
  options: WhatIfOptions,
): SimEvent[] {
  let forked: SimEvent[] = events.map((e) => ({ ...e }));

  if (
    options.shiftReadyEarlierMinutes &&
    options.shiftReadyEarlierMinutes > 0
  ) {
    const shiftMs = options.shiftReadyEarlierMinutes * 60000;
    forked = forked.map((e) =>
      e.eventType === 'order.item.ready'
        ? { ...e, occurredAt: new Date(e.occurredAt.getTime() - shiftMs) }
        : e,
    );
  }

  if (options.inject?.length) {
    forked = [...forked, ...options.inject];
  }

  return forked;
}

export interface OrderMetricsDiff {
  itemsDelivered: number;
  avgPrepMinutes: number | null;
  lateItems: number;
}

export interface WhatIfResult {
  baseline: OrderSimMetrics;
  counterfactual: OrderSimMetrics;
  diff: OrderMetricsDiff;
}

/** Roda baseline e contrafactual sobre o mesmo stream e mede a diferença. */
export function simulateWhatIf(
  events: SimEvent[],
  options: WhatIfOptions,
): WhatIfResult {
  const baseline = computeOrderMetrics(events);
  const counterfactual = computeOrderMetrics(
    applyCounterfactual(events, options),
  );
  return {
    baseline,
    counterfactual,
    diff: {
      itemsDelivered: counterfactual.itemsDelivered - baseline.itemsDelivered,
      avgPrepMinutes:
        baseline.avgPrepMinutes != null && counterfactual.avgPrepMinutes != null
          ? round1(counterfactual.avgPrepMinutes - baseline.avgPrepMinutes)
          : null,
      lateItems: counterfactual.lateItems - baseline.lateItems,
    },
  };
}

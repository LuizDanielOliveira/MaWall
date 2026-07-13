/**
 * Forense operacional (subproduto do spine): "por que a mesa X demorou?".
 * Reconstrói a timeline da sessão a partir dos eventos relacionados (Order/
 * Bill/TableSession) e ATRIBUI os atrasos — cada achado rastreável a eventos,
 * com minutos medidos (não chute). PURO e testável.
 */

const DEFAULT_PREP_MINUTES = 15;

export interface ForensicEvent {
  aggregateType: string;
  eventType: string;
  occurredAt: Date;
  payload: Record<string, unknown>;
}

export type FindingKind =
  | 'item_prep_late'
  | 'payment_latency'
  | 'session_duration';

export interface Finding {
  kind: FindingKind;
  detail: string;
  minutes: number;
}

export interface SessionForensics {
  tableSessionId: string;
  openedAt: Date | null;
  closedAt: Date | null;
  durationMinutes: number | null;
  findings: Finding[];
}

interface ItemTrack {
  orderItemId: string;
  sentAt?: Date;
  readyAt?: Date;
  prepTarget: number;
}

function diffMin(from: Date, to: Date): number {
  return Math.max(
    0,
    Math.round(((to.getTime() - from.getTime()) / 60000) * 10) / 10,
  );
}

export function buildSessionForensics(
  tableSessionId: string,
  events: ForensicEvent[],
): SessionForensics {
  const ordered = [...events].sort(
    (a, b) => a.occurredAt.getTime() - b.occurredAt.getTime(),
  );

  let openedAt: Date | null = null;
  let closedAt: Date | null = null;
  let paymentRequestedAt: Date | null = null;
  let paidAt: Date | null = null;
  const items = new Map<string, ItemTrack>();

  const track = (id: string): ItemTrack => {
    let t = items.get(id);
    if (!t) {
      t = { orderItemId: id, prepTarget: DEFAULT_PREP_MINUTES };
      items.set(id, t);
    }
    return t;
  };

  for (const e of ordered) {
    switch (e.eventType) {
      case 'table_session.opened':
        openedAt = e.occurredAt;
        break;
      case 'table_session.closed':
      case 'table_session.cancelled':
        closedAt = e.occurredAt;
        break;
      case 'order.sent': {
        const sentItems =
          (e.payload.items as
            | Array<{
                orderItemId: string;
                status: string;
                prepMinutes?: number | null;
              }>
            | undefined) ?? [];
        for (const item of sentItems) {
          if (item.status !== 'IN_PREPARATION') continue;
          const t = track(item.orderItemId);
          t.sentAt = e.occurredAt;
          t.prepTarget = item.prepMinutes ?? DEFAULT_PREP_MINUTES;
        }
        break;
      }
      case 'order.item.ready': {
        const ids = Array.isArray(e.payload.orderItemIds)
          ? (e.payload.orderItemIds as string[])
          : [];
        for (const id of ids) {
          const t = track(id);
          if (!t.readyAt) t.readyAt = e.occurredAt;
        }
        break;
      }
      case 'bill.payment_requested':
        paymentRequestedAt = e.occurredAt;
        break;
      case 'bill.payment_registered':
        paidAt = e.occurredAt;
        break;
      default:
        break;
    }
  }

  const findings: Finding[] = [];

  // Atraso de preparo por item (acima do alvo).
  for (const t of items.values()) {
    if (t.sentAt && t.readyAt) {
      const prep = diffMin(t.sentAt, t.readyAt);
      if (prep > t.prepTarget) {
        findings.push({
          kind: 'item_prep_late',
          detail: `Item ${t.orderItemId} levou ${prep}min para ficar pronto (alvo ${t.prepTarget}min)`,
          minutes: Math.round((prep - t.prepTarget) * 10) / 10,
        });
      }
    }
  }

  // Latência de pagamento (conta solicitada → registrada).
  if (paymentRequestedAt && paidAt) {
    findings.push({
      kind: 'payment_latency',
      detail: `Pagamento levou ${diffMin(paymentRequestedAt, paidAt)}min após a conta ser solicitada`,
      minutes: diffMin(paymentRequestedAt, paidAt),
    });
  }

  const durationMinutes =
    openedAt && closedAt ? diffMin(openedAt, closedAt) : null;

  // Ordena por impacto (minutos) desc → maiores contribuintes do atraso no topo.
  findings.sort((a, b) => b.minutes - a.minutes);

  return { tableSessionId, openedAt, closedAt, durationMinutes, findings };
}

import { ORDER_READY_OVERDUE } from '../operational-alerts/ready-overdue-alert';
import { PARTNER_STORE_CLOSED } from '../operational-alerts/alert.constants';
import { PARTNER_NAME } from './owner-text';
import { clockOf } from './owner-time';
import {
  MAIN_STORE_ID,
  type OwnerNeed,
  type OwnerNeedKind,
} from './owner.types';

/**
 * "PRECISA DE VOCE": os avisos operacionais abertos, do mais grave ao mais
 * novo (a ordem do `OperationalAlertsService.list`), como frase para o dono.
 *
 * Titulo nosso, curto, por tipo; o detalhe e a PRIMEIRA FRASE da mensagem do
 * servidor (como o cartao da v1, `alertCardText`), ou a frase do parceiro no
 * aviso de loja fechada. O alvo so aponta para loja, pedido ou produto quando
 * o aviso carrega esse id; senao, o proprio aviso.
 */

/** O minimo do aviso que a frase e o alvo leem. */
export type NeedAlert = {
  id: string;
  type: string;
  severity: 'CRITICAL' | 'WARNING' | 'INFO';
  title: string;
  message: string;
  entity: string | null;
  entityId: string | null;
  metadata: unknown;
  createdAt: Date;
};

export const LATE_ORDER_TYPES: readonly string[] = [
  ORDER_READY_OVERDUE,
  'KITCHEN_TICKET_LATE',
  'KITCHEN_TICKET_CRITICAL',
  'BAR_TICKET_LATE',
  'BAR_TICKET_CRITICAL',
];

const KIND_BY_TYPE: Readonly<Record<string, OwnerNeedKind>> = {
  [PARTNER_STORE_CLOSED]: 'partner_store_closed',
  ...Object.fromEntries(LATE_ORDER_TYPES.map((type) => [type, 'late_order'])),
  LOW_STOCK: 'low_stock',
  OUT_OF_STOCK: 'low_stock',
  CASH_REGISTER_DIFFERENCE: 'cash_difference',
};

export function needKind(type: string): OwnerNeedKind {
  return KIND_BY_TYPE[type] ?? 'other';
}

/** A primeira frase (com pelo menos 24 letras), sem cortar no meio. */
export function firstSentence(message: string): string {
  const text = String(message ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  const pattern = /[.!?](?=\s+[A-ZÀ-ÚÇ0-9"“])/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text)) !== null) {
    const end = match.index + 1;
    if (end >= 24) return text.slice(0, end);
  }
  return text;
}

function meta(alert: NeedAlert): Record<string, unknown> {
  return alert.metadata &&
    typeof alert.metadata === 'object' &&
    !Array.isArray(alert.metadata)
    ? (alert.metadata as Record<string, unknown>)
    : {};
}

export type NeedContext = {
  timeZone: string;
  /** Nome da loja por id (`main` e o nome da casa). */
  storeNames: ReadonlyMap<string, string>;
  /** Comanda -> pedido, para o aviso de comanda atrasada apontar o pedido. */
  ticketOrders: ReadonlyMap<string, string>;
};

export function needOf(alert: NeedAlert, context: NeedContext): OwnerNeed {
  const kind = needKind(alert.type);
  const severity =
    alert.severity === 'CRITICAL'
      ? 'critical'
      : alert.severity === 'WARNING'
        ? 'warning'
        : 'info';
  return {
    id: alert.id,
    kind,
    severity,
    ...phrases(alert, kind, context),
    since: alert.createdAt.toISOString(),
    target: targetOf(alert, context),
  };
}

function phrases(
  alert: NeedAlert,
  kind: OwnerNeedKind,
  context: NeedContext,
): { title: string; detail: string } {
  const detail = firstSentence(alert.message);
  switch (kind) {
    case 'partner_store_closed':
      return partnerStorePhrases(alert, context, detail);
    case 'late_order':
      return {
        title:
          alert.type === ORDER_READY_OVERDUE
            ? 'Pedido passou do prazo'
            : 'Pedido atrasado',
        detail,
      };
    case 'low_stock':
      return {
        title:
          alert.type === 'OUT_OF_STOCK' ? 'Acabou no estoque' : 'Estoque baixo',
        detail,
      };
    case 'cash_difference':
      return { title: 'Diferença no caixa', detail };
    default:
      return { title: alert.title, detail };
  }
}

function partnerStorePhrases(
  alert: NeedAlert,
  context: NeedContext,
  fallback: string,
) {
  const data = meta(alert);
  const partner =
    data.provider === 'ninetynine-food'
      ? PARTNER_NAME.ninetynine
      : PARTNER_NAME.ifood;
  const storeId = storeIdOf(data);
  const storeName = storeId ? context.storeNames.get(storeId) : undefined;
  const paused = data.state === 'PAUSED';
  const verb = paused ? 'pausou' : 'fechou';
  const title = storeName
    ? `${partner} da ${storeName} ${verb}`
    : `${partner} ${verb}`;
  const reason =
    typeof data.reason === 'string' && data.reason.trim()
      ? data.reason.replace(/\s+/g, ' ').trim()
      : null;
  const until =
    paused && typeof data.pausedUntil === 'string'
      ? Date.parse(data.pausedUntil)
      : NaN;
  if (paused && Number.isFinite(until)) {
    return {
      title,
      detail: `Pausada fora do MaWall até ${clockOf(new Date(until), context.timeZone)}.`,
    };
  }
  return { title, detail: reason ? firstSentence(reason) : fallback };
}

/** A loja do aviso do parceiro: a marca, ou `main` quando o servidor disse "sem marca". */
function storeIdOf(data: Record<string, unknown>): string | null {
  if (typeof data.brandId === 'string' && data.brandId) return data.brandId;
  if (
    Object.prototype.hasOwnProperty.call(data, 'brandId') &&
    data.brandId === null
  ) {
    return MAIN_STORE_ID;
  }
  return null;
}

function targetOf(alert: NeedAlert, context: NeedContext): OwnerNeed['target'] {
  if (alert.type === PARTNER_STORE_CLOSED) {
    const storeId = storeIdOf(meta(alert));
    if (storeId) return { type: 'store', id: storeId };
  }
  if (alert.entityId) {
    if (alert.entity === 'Order') return { type: 'order', id: alert.entityId };
    if (alert.entity === 'Product') {
      return { type: 'product', id: alert.entityId };
    }
    if (alert.entity === 'KitchenTicket') {
      const orderId = context.ticketOrders.get(alert.entityId);
      if (orderId) return { type: 'order', id: orderId };
    }
  }
  return { type: 'alert', id: alert.id };
}

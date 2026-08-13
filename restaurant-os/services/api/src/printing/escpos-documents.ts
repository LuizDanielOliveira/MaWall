import {
  formatDateTime,
  formatMoney,
  parseExplicitInstant,
} from '@restaurant-os/money-core';
import type {
  DocumentBranchInfo,
  DocumentEnvelope,
} from '../documents/documents.types';
import { EscPosBuilder, THERMAL_COLUMNS, wrapText } from './escpos-encoder';

/**
 * M4 — renderiza os envelopes da camada de documentos (thermal-80mm) em
 * bytes ESC/POS. Comandas e contas têm layout dedicado; os demais tipos caem
 * num renderizador chave→valor legível (nunca falha por tipo novo).
 */

interface TicketData {
  ticketCode: string;
  station: string;
  table: string;
  orderCode: string;
  attendant: string | null;
  sentAt: string;
  itemCount: number;
  items: Array<{
    quantity: number;
    name: string;
    notes: string | null;
    modifiers: Array<{ group: string; name: string }>;
  }>;
}

interface BillItem {
  quantity: number;
  name: string;
  unitPriceCents: number;
  totalCents: number;
}

interface BillData {
  billCode?: string;
  table: string;
  openedAt: string;
  closedAt?: string | null;
  items: BillItem[];
  subtotalCents: number;
  serviceFeeCents: number;
  discountCents: number;
  totalCents: number;
  paidCents?: number;
  payments?: Array<{ method: string; amountCents: number }>;
}

function money(cents: number, branch: DocumentBranchInfo): string {
  return formatMoney(cents, branch, { whitespace: 'ascii' });
}

function clock(iso: string, branch: DocumentBranchInfo): string {
  try {
    return formatDateTime(
      parseExplicitInstant(iso),
      { locale: branch.locale, timeZone: branch.timezone },
      {
        day: '2-digit',
        month: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
      },
    );
  } catch {
    return iso;
  }
}

function header(builder: EscPosBuilder, envelope: DocumentEnvelope): void {
  builder
    .init()
    .align('center')
    .doubleSize(true)
    .line(envelope.branch.name)
    .doubleSize(false)
    .bold(true)
    .line(envelope.title)
    .bold(false)
    .line(clock(envelope.issuedAt, envelope.branch))
    .align('left')
    .hr();
}

function footer(builder: EscPosBuilder, envelope: DocumentEnvelope): void {
  if (envelope.footer.length > 0) {
    builder.hr().align('center');
    for (const line of envelope.footer) {
      for (const wrapped of wrapText(line)) builder.line(wrapped);
    }
    builder.align('left');
  }
  builder.feed(4).cut();
}

function renderTicket(
  builder: EscPosBuilder,
  envelope: DocumentEnvelope,
): void {
  const data = envelope.data as TicketData;
  builder
    .align('center')
    .doubleSize(true)
    .line(`MESA ${data.table}`)
    .doubleSize(false)
    .align('left')
    .row(data.ticketCode, data.orderCode)
    .row(`Estação: ${data.station}`, '')
    .row(
      `Envio: ${clock(data.sentAt, envelope.branch)}`,
      data.attendant ? `Atend: ${data.attendant}`.slice(0, 20) : '',
    )
    .hr();

  for (const item of data.items) {
    builder.bold(true);
    for (const line of wrapText(`${item.quantity}x ${item.name}`)) {
      builder.line(line);
    }
    builder.bold(false);
    for (const modifier of item.modifiers) {
      for (const line of wrapText(
        `  + ${modifier.group}: ${modifier.name}`,
        THERMAL_COLUMNS,
      )) {
        builder.line(line);
      }
    }
    if (item.notes) {
      for (const line of wrapText(`  Obs: ${item.notes}`)) builder.line(line);
    }
  }

  builder.hr().row('Total de itens', String(data.itemCount));
}

function renderBill(builder: EscPosBuilder, envelope: DocumentEnvelope): void {
  const data = envelope.data as BillData;
  builder.row(`Mesa/canal: ${data.table}`, '');
  if (data.billCode) builder.row('Conta', data.billCode);
  builder.row('Abertura', clock(data.openedAt, envelope.branch)).hr();

  for (const item of data.items) {
    const total = money(item.totalCents, envelope.branch);
    for (const [index, line] of wrapText(
      `${item.quantity}x ${item.name}`,
      THERMAL_COLUMNS - total.length - 1,
    ).entries()) {
      if (index === 0) builder.row(line, total);
      else builder.line(line);
    }
  }

  builder.hr().row('Subtotal', money(data.subtotalCents, envelope.branch));
  if (data.serviceFeeCents > 0) {
    builder.row('Serviço', money(data.serviceFeeCents, envelope.branch));
  }
  if (data.discountCents > 0) {
    builder.row('Desconto', `-${money(data.discountCents, envelope.branch)}`);
  }
  builder
    .bold(true)
    .doubleSize(true)
    .row('TOTAL', money(data.totalCents, envelope.branch))
    .doubleSize(false)
    .bold(false);

  if (data.payments && data.payments.length > 0) {
    builder.hr();
    for (const payment of data.payments) {
      builder.row(payment.method, money(payment.amountCents, envelope.branch));
    }
  }
}

function renderGeneric(
  builder: EscPosBuilder,
  envelope: DocumentEnvelope,
): void {
  const data = envelope.data as Record<string, unknown>;
  for (const [key, value] of Object.entries(data)) {
    if (value === null || value === undefined) continue;
    if (Array.isArray(value)) {
      builder.bold(true).line(key).bold(false);
      for (const entry of value.slice(0, 40)) {
        for (const line of wrapText(`  ${summarize(entry)}`)) {
          builder.line(line);
        }
      }
      continue;
    }
    if (typeof value === 'object') {
      builder.row(key, '');
      for (const line of wrapText(`  ${summarize(value)}`)) builder.line(line);
      continue;
    }
    builder.row(key, scalarText(value).slice(0, 24));
  }
}

function scalarText(value: unknown): string {
  if (typeof value === 'string') return value;
  if (
    typeof value === 'number' ||
    typeof value === 'boolean' ||
    typeof value === 'bigint'
  ) {
    return `${value}`;
  }
  return '';
}

function summarize(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value !== 'object') return scalarText(value);
  return Object.entries(value as Record<string, unknown>)
    .filter(([, entry]) => entry !== null && typeof entry !== 'object')
    .map(([key, entry]) => `${key}=${scalarText(entry)}`)
    .join(' ');
}

export function renderEnvelopeToEscPos(envelope: DocumentEnvelope): Uint8Array {
  const builder = new EscPosBuilder();
  header(builder, envelope);

  switch (envelope.type) {
    case 'KITCHEN_TICKET':
    case 'BAR_TICKET':
      renderTicket(builder, envelope);
      break;
    case 'CUSTOMER_PRE_BILL':
    case 'CUSTOMER_FINAL_BILL':
      renderBill(builder, envelope);
      break;
    default:
      renderGeneric(builder, envelope);
      break;
  }

  footer(builder, envelope);
  return builder.build();
}

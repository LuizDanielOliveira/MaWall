import { BadRequestException } from '@nestjs/common';

export type BillingEventType =
  | 'invoice.opened'
  | 'invoice.voided'
  | 'payment.succeeded'
  | 'payment.failed';

export interface NormalizedBillingEvent {
  type: BillingEventType;
  tenantId: string;
  subscriptionId: string;
  invoiceId: string;
  paymentId: string | null;
  amountCents: number;
  currency: string;
  occurredAt: Date;
  dueAt: Date | null;
  periodStart: Date | null;
  periodEnd: Date | null;
  failureCode: string | null;
}

export interface BillingProviderAdapter {
  readonly provider: string;
  normalize(body: unknown): NormalizedBillingEvent;
}

export class ManualSandboxBillingProvider implements BillingProviderAdapter {
  readonly provider = 'manual-sandbox';

  normalize(body: unknown): NormalizedBillingEvent {
    const value = object(body);
    if (!isBillingEventType(value.type)) {
      throw new BadRequestException('Tipo de evento de billing invalido.');
    }
    const type = value.type;
    const periodStart = optionalDate(value.periodStart, 'periodStart');
    const periodEnd = optionalDate(value.periodEnd, 'periodEnd');
    if (periodStart && periodEnd && periodEnd <= periodStart) {
      throw new BadRequestException('Periodo do evento de billing invalido.');
    }
    const amountCents = Number(value.amountCents);
    if (!Number.isSafeInteger(amountCents) || amountCents < 0) {
      throw new BadRequestException('Valor de billing invalido.');
    }
    const paymentId = text(value.paymentId, 'paymentId', false);
    if (type.startsWith('payment.') && !paymentId) {
      throw new BadRequestException('paymentId e obrigatorio.');
    }
    const failureCode = text(value.failureCode, 'failureCode', false);
    if (type === 'payment.failed' && !failureCode) {
      throw new BadRequestException('failureCode e obrigatorio.');
    }
    const rawCurrency = value.currency ?? 'BRL';
    if (typeof rawCurrency !== 'string') {
      throw new BadRequestException('Moeda de billing invalida.');
    }
    const currency = rawCurrency.toUpperCase();
    if (!/^[A-Z]{3}$/.test(currency)) {
      throw new BadRequestException('Moeda de billing invalida.');
    }
    return {
      type,
      tenantId: text(value.tenantId, 'tenantId', true)!,
      subscriptionId: text(value.subscriptionId, 'subscriptionId', true)!,
      invoiceId: text(value.invoiceId, 'invoiceId', true)!,
      paymentId,
      amountCents,
      currency,
      occurredAt: optionalDate(value.occurredAt, 'occurredAt') ?? new Date(),
      dueAt: optionalDate(value.dueAt, 'dueAt'),
      periodStart,
      periodEnd,
      failureCode,
    };
  }
}

function isBillingEventType(value: unknown): value is BillingEventType {
  return (
    value === 'invoice.opened' ||
    value === 'invoice.voided' ||
    value === 'payment.succeeded' ||
    value === 'payment.failed'
  );
}

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new BadRequestException('Evento de billing invalido.');
  }
  return value as Record<string, unknown>;
}

function text(value: unknown, field: string, required: boolean) {
  if (value === undefined || value === null || value === '') {
    if (required) throw new BadRequestException(`${field} e obrigatorio.`);
    return null;
  }
  if (typeof value !== 'string' || value.length > 191) {
    throw new BadRequestException(`${field} e invalido.`);
  }
  return value;
}

function optionalDate(value: unknown, field: string) {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string' && !(value instanceof Date)) {
    throw new BadRequestException(`${field} e invalido.`);
  }
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime())) {
    throw new BadRequestException(`${field} e invalido.`);
  }
  return date;
}

import {
  IntegrationAdapterError,
  type HttpResponse,
} from '../integrations/contracts/integration-adapter';

/** Durable, sanitized evidence of a refused creation, never a paid charge. */
export const PAYMENT_ACCOUNT_MISMATCH_MARKER = 'MP_ACCOUNT_MISMATCH_2034';

export class PaymentAccountMismatchError extends IntegrationAdapterError {
  constructor() {
    super(
      'PAYMENT_ACCOUNT_MISMATCH',
      'O provedor recusou a criação do pagamento por incompatibilidade entre contas de teste e reais.',
    );
    this.name = 'PaymentAccountMismatchError';
    this.providerCauses = ['2034'];
  }
}

/** Only codes cross the boundary: provider descriptions may contain payer data. */
export function mercadoPagoErrorCauses(body: unknown): readonly string[] {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return [];
  const cause = (body as Record<string, unknown>).cause;
  if (!Array.isArray(cause)) return [];
  return cause.slice(0, 8).flatMap((item: unknown) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return [];
    const code = (item as Record<string, unknown>).code;
    if (typeof code !== 'string' && typeof code !== 'number') return [];
    const value = String(code);
    return /^[A-Za-z0-9_.-]{1,32}$/.test(value) ? [value] : [];
  });
}

/**
 * Narrow proof that POST /v1/payments refused creation. A 5xx, a loose cause
 * code, malformed body or any payment identity is still an unknown outcome.
 * Call only for creation responses, never consultation or refunds.
 */
export function isMercadoPagoAccountMismatch(response: HttpResponse): boolean {
  if (response.status !== 400) return false;
  const body = response.body;
  if (!body || typeof body !== 'object' || Array.isArray(body)) return false;
  const record = body as Record<string, unknown>;
  return (
    record.error === 'bad_request' &&
    record.status === 400 &&
    record.id == null &&
    record.payment_id == null &&
    mercadoPagoErrorCauses(record).includes('2034')
  );
}

export function hasPaymentAccountMismatch(charge: {
  status: string;
  settleError: string | null;
  providerChargeId: string | null;
  paidAt: Date | null;
}): boolean {
  return (
    charge.status === 'FAILED' &&
    charge.settleError === PAYMENT_ACCOUNT_MISMATCH_MARKER &&
    charge.providerChargeId == null &&
    charge.paidAt == null
  );
}

import {
  IntegrationAdapterError,
  type HttpResponse,
} from '../integrations/contracts/integration-adapter';

export const PAYMENT_METHOD_UNRESOLVED_MARKER =
  'MP_PAYMENT_METHOD_UNRESOLVED_2131';

export class PaymentMethodUnresolvedError extends IntegrationAdapterError {
  constructor() {
    super(
      'PAYMENT_METHOD_UNRESOLVED',
      'O provedor recusou a criação do pagamento porque não reconheceu o meio de pagamento do cartão.',
    );
    this.name = 'PaymentMethodUnresolvedError';
    this.providerCauses = ['2131'];
  }
}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/** A mixed 2131 response must not fall through to a different terminal cause. */
export function hasMercadoPagoPaymentMethodCause(body: unknown): boolean {
  const causes = record(body)?.cause;
  return (
    Array.isArray(causes) &&
    causes.some((item: unknown) => {
      const code = record(item)?.code;
      return code === 2131 || code === '2131';
    })
  );
}

/**
 * Only a complete, sole 2131 creation error proves refusal. Extra payment
 * identity, financial fields, mixed causes or malformed metadata stay unknown.
 * No provider descriptions cross this boundary or decide the classification.
 */
export function isMercadoPagoPaymentMethodUnresolved(
  response: HttpResponse,
): boolean {
  if (response.status !== 400) return false;
  const body = record(response.body);
  if (
    !body ||
    body.error !== 'bad_request' ||
    body.status !== 400 ||
    Object.keys(body).some(
      (key) => !['error', 'status', 'message', 'cause'].includes(key),
    ) ||
    (body.message !== undefined && typeof body.message !== 'string') ||
    !Array.isArray(body.cause) ||
    body.cause.length !== 1
  )
    return false;
  const cause = record(body.cause[0]);
  return Boolean(
    cause &&
    (cause.code === 2131 || cause.code === '2131') &&
    Object.keys(cause).every((key) =>
      ['code', 'description', 'data'].includes(key),
    ) &&
    (cause.description === undefined ||
      typeof cause.description === 'string') &&
    (cause.data === undefined ||
      typeof cause.data === 'string' ||
      (Array.isArray(cause.data) && cause.data.length === 0)),
  );
}

export function hasPaymentMethodUnresolved(charge: {
  rail: string;
  status: string;
  settleError: string | null;
  providerChargeId: string | null;
  paidAt: Date | null;
}): boolean {
  return (
    charge.rail === 'CARD' &&
    charge.status === 'FAILED' &&
    charge.settleError === PAYMENT_METHOD_UNRESOLVED_MARKER &&
    charge.providerChargeId == null &&
    charge.paidAt == null
  );
}

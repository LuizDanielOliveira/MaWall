import type { AdapterContext } from '../contracts/integration-adapter';

type Scalar = string | number | boolean | null;
type ObjectValue = Record<string, unknown>;

/** Exact cent conversion, with no silent rounding or missing-to-zero coercion. */
export function ifoodFiscalCents(value: unknown): number | null {
  if (typeof value !== 'number' && typeof value !== 'string') return null;
  const raw = String(value);
  if (!/^\d{1,13}(?:\.\d{1,2})?$/u.test(raw)) return null;
  const [whole, fraction = ''] = raw.split('.');
  const cents = Number(BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0')));
  return Number.isSafeInteger(cents) ? cents : null;
}

function object(value: unknown): ObjectValue {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as ObjectValue)
    : {};
}

function scalar(value: unknown): Scalar {
  return typeof value === 'string' ||
    typeof value === 'boolean' ||
    (typeof value === 'number' && Number.isFinite(value))
    ? value
    : null;
}

function fields(value: unknown, names: readonly string[]) {
  const source = object(value);
  return Object.fromEntries(names.map((name) => [name, scalar(source[name])]));
}

function list(
  value: unknown,
  limit: number,
  map: (row: ObjectValue) => unknown,
) {
  // A truncated list must never become an apparently complete fiscal sale.
  if (!Array.isArray(value) || value.length > limit) return null;
  return value.map((entry) => map(object(entry)));
}

/**
 * Whitelisted source evidence, not a tax interpretation or a provider dump.
 * Money keeps the exact JSON scalar; the fiscal reader rejects missing,
 * fractional-cent and malformed values instead of rounding them into evidence.
 * Scope comes from the authenticated integration runner, never the order body.
 * https://developer.ifood.com.br/en-US/docs/food/guides/modules/order/details
 */
export function captureIfoodFiscalSnapshot(
  order: ObjectValue,
  scope: Pick<AdapterContext, 'tenantId' | 'branchId' | 'connectionId'>,
) {
  const merchant = object(order.merchant);
  const delivery = object(order.delivery);
  const payments = object(order.payments);
  const customer = object(order.customer);
  return {
    version: 1,
    source: 'IFOOD_ORDER_V1',
    scope: {
      tenantId: scope.tenantId,
      branchId: scope.branchId,
      connectionId: scope.connectionId,
    },
    orderId: scalar(order.id),
    merchantId: scalar(merchant.id),
    orderType: scalar(order.orderType),
    salesChannel: scalar(order.salesChannel),
    isTest: scalar(order.isTest ?? order.test),
    customer: fields(customer, ['name', 'documentNumber']),
    delivery: {
      deliveredBy: scalar(delivery.deliveredBy),
      address: fields(delivery.deliveryAddress, [
        'streetName',
        'streetNumber',
        'complement',
        'neighborhood',
        'city',
        'state',
        'postalCode',
      ]),
    },
    total: fields(order.total, [
      'subTotal',
      'deliveryFee',
      'additionalFees',
      'benefits',
      'orderAmount',
    ]),
    items: list(order.items, 100, (item) =>
      fields(item, [
        'id',
        'uniqueId',
        'index',
        'externalCode',
        'name',
        'quantity',
        'unit',
        'unitPrice',
        'optionsPrice',
        'totalPrice',
      ]),
    ),
    benefits:
      order.benefits === undefined
        ? []
        : list(order.benefits, 100, (benefit) => ({
            ...fields(benefit, ['value', 'target', 'targetId']),
            sponsorshipValues: list(benefit.sponsorshipValues, 20, (sponsor) =>
              fields(sponsor, ['name', 'value']),
            ),
          })),
    additionalFees:
      order.additionalFees === undefined
        ? []
        : list(order.additionalFees, 100, (fee) => ({
            ...fields(fee, ['type', 'value']),
            liabilities: list(fee.liabilities, 20, (liability) =>
              fields(liability, ['name', 'percentage']),
            ),
          })),
    payments: {
      ...fields(payments, ['prepaid', 'pending']),
      methods: list(payments.methods, 20, (method) => ({
        ...fields(method, ['method', 'type', 'prepaid', 'value', 'currency']),
        card: fields(method.card, ['brand']),
        cash: fields(method.cash, ['changeFor']),
        wallet: fields(method.wallet, ['name']),
        transaction: fields(method.transaction, [
          'authorizationCode',
          'acquirerDocument',
        ]),
      })),
    },
  };
}

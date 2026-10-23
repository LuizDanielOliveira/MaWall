import type { Prisma } from '@prisma/client';
import { ifoodFiscalCents } from './adapters/ifood-fiscal-snapshot';

export type IfoodZeroConsumerSource = {
  connectionId: string;
  merchantRef: string;
  externalId: string;
  snapshot: unknown;
};

const row = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};

/**
 * An empty consumer receivable can still be a marketplace-funded sale. This
 * only permits a zero-balance Bill; fiscal eligibility remains the emission
 * parser's responsibility. It never books the subsidy as consumer cash.
 */
export function hasIfoodSubsidizedZeroConsumerTotal(
  source: IfoodZeroConsumerSource,
  scope: { tenantId: string; branchId: string },
  itemsCents: number,
): boolean {
  const snapshot = row(source.snapshot);
  const binding = row(snapshot.scope);
  if (
    snapshot.version !== 1 ||
    snapshot.source !== 'IFOOD_ORDER_V1' ||
    snapshot.salesChannel !== 'IFOOD' ||
    binding.tenantId !== scope.tenantId ||
    binding.branchId !== scope.branchId ||
    binding.connectionId !== source.connectionId ||
    snapshot.orderId !== source.externalId ||
    snapshot.merchantId !== source.merchantRef ||
    !source.connectionId ||
    !source.externalId ||
    !source.merchantRef ||
    !Number.isSafeInteger(itemsCents) ||
    itemsCents <= 0
  )
    return false;
  const total = row(snapshot.total);
  const amounts = ['subTotal', 'deliveryFee', 'additionalFees', 'benefits'].map(
    (name) => ifoodFiscalCents(total[name]),
  );
  if (amounts.some((value) => value === null)) return false;
  const [subtotal, delivery, fees, benefits] = amounts as number[];
  if (
    ifoodFiscalCents(total.orderAmount) !== 0 ||
    subtotal !== itemsCents ||
    !Number.isSafeInteger(subtotal + delivery + fees) ||
    subtotal + delivery + fees !== benefits
  )
    return false;
  const payments = row(snapshot.payments);
  if (
    ifoodFiscalCents(payments.prepaid) !== 0 ||
    ifoodFiscalCents(payments.pending) !== 0 ||
    !Array.isArray(payments.methods) ||
    payments.methods.some(
      (method) =>
        ifoodFiscalCents(row(method).value) !== 0 ||
        row(method).currency !== 'BRL',
    ) ||
    !Array.isArray(snapshot.benefits)
  )
    return false;
  let declaredBenefits = 0;
  let subsidy = 0;
  for (const rawBenefit of snapshot.benefits) {
    const benefit = row(rawBenefit);
    const value = ifoodFiscalCents(benefit.value);
    if (
      value === null ||
      !['ITEM', 'CART', 'DELIVERY_FEE'].includes(String(benefit.target)) ||
      !Array.isArray(benefit.sponsorshipValues)
    )
      return false;
    let sponsors = 0;
    for (const rawSponsor of benefit.sponsorshipValues) {
      const sponsor = row(rawSponsor);
      const sponsored = ifoodFiscalCents(sponsor.value);
      if (
        sponsored === null ||
        !['IFOOD', 'MERCHANT'].includes(String(sponsor.name))
      )
        return false;
      sponsors += sponsored;
      if (sponsor.name === 'IFOOD') subsidy += sponsored;
    }
    if (sponsors !== value) return false;
    declaredBenefits += value;
  }
  return declaredBenefits === benefits && subsidy > 0;
}

/** Used by later acceptance, where the committed materialization already exists. */
export async function loadIfoodZeroConsumerSource(
  tx: Prisma.TransactionClient,
  scope: { tenantId: string; branchId: string },
  orderId: string,
): Promise<IfoodZeroConsumerSource | null> {
  const link = await tx.channelOrderLink.findFirst({
    where: {
      tenantId: scope.tenantId,
      branchId: scope.branchId,
      orderId,
      connection: { provider: 'ifood' },
    },
    select: {
      connectionId: true,
      merchantRef: true,
      externalId: true,
      sourceChecksum: true,
    },
  });
  if (!link || !/^[a-f0-9]{64}$/u.test(link.sourceChecksum)) return null;
  const record = await tx.integrationExternalRecord.findFirst({
    where: {
      tenantId: scope.tenantId,
      branchId: scope.branchId,
      connectionId: link.connectionId,
      externalId: link.externalId,
      checksum: link.sourceChecksum,
      entityType: 'ORDER',
      operation: 'UPSERT',
      committedAt: { not: null },
    },
    select: { payload: true },
    orderBy: [{ committedAt: 'desc' }, { id: 'desc' }],
  });
  return record
    ? { ...link, snapshot: row(record.payload).fiscalContext ?? null }
    : null;
}

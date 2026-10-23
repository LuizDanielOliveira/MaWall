import type { Prisma } from '@prisma/client';
import type { PrismaService } from '../../database/prisma.service';
import { productNameKey } from '../../integrations/channel-order-materializer';
import { planChannelBill } from '../../integrations/channel-bill';
import { ifoodFiscalCents } from '../../integrations/adapters/ifood-fiscal-snapshot';
export { ifoodFiscalCents } from '../../integrations/adapters/ifood-fiscal-snapshot';
import {
  resolveKillSwitch,
  type KillSwitchInput,
} from '../../integrations/integration-kill-switch';
import type {
  FiscalBillFacts,
  FiscalSaleDecision,
  FiscalSaleEmitter,
  FiscalScope,
} from './fiscal-sale';
import type { NfceLine, NfcePayment, NfceProductLine } from './nfce-payload';
import {
  ifoodPaymentGroup,
  NfceIfoodPaymentError,
  type NfceIfoodPaymentEvidence,
} from './nfce-payment-group';

export const IFOOD_FISCAL_BLOCKERS = [
  'IFOOD_FISCAL_POLICY_NOT_GRANTED',
  'IFOOD_FISCAL_OWNERSHIP_CHANGED',
  'IFOOD_FISCAL_SNAPSHOT_MISSING',
  'IFOOD_FISCAL_IDENTITY_MISMATCH',
  'IFOOD_FISCAL_AMOUNTS_INVALID',
  'IFOOD_FISCAL_BENEFITS_UNSUPPORTED',
  'IFOOD_FISCAL_FEES_UNSUPPORTED',
  'IFOOD_FISCAL_PAYMENT_UNSUPPORTED',
  'IFOOD_FISCAL_PAYMENT_EVIDENCE_REQUIRED',
  'IFOOD_FISCAL_ITEMS_MISMATCH',
  'IFOOD_FISCAL_ADJUSTED_ORDER',
  'IFOOD_FISCAL_TEST_ORDER',
] as const;
export type IfoodFiscalBlocker = (typeof IFOOD_FISCAL_BLOCKERS)[number];

export type FiscalIfoodSource = {
  scope: FiscalScope & { connectionId: string };
  externalId: string;
  merchantRef: string;
  sourceChecksum: string;
  authority: KillSwitchInput;
  fiscalOwnershipDecidedAt: Date | null;
  materializedAt: Date | null;
  snapshot: unknown;
  productMappings: Array<{
    externalId: string;
    externalNameKey: string | null;
    localEntityId: string;
  }>;
  dispatchedAt: Date | null;
};

type Row = Record<string, unknown>;
const row = (value: unknown): Row =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Row)
    : {};
const text = (value: unknown): string | null =>
  typeof value === 'string' && value.trim() ? value.trim() : null;
const blocked = (reason: IfoodFiscalBlocker): FiscalSaleDecision => ({
  kind: 'BLOCKED',
  reason,
});

/** Stable largest-remainder allocation in cents, never floating-point shares. */
function allocate(total: number, weights: number[]): number[] | null {
  const sum = weights.reduce((a, b) => a + b, 0);
  if (!Number.isSafeInteger(sum) || total < 0 || total > sum) return null;
  if (!sum) return total === 0 ? weights.map(() => 0) : null;
  const parts = weights.map((weight, index) => {
    const product = BigInt(total) * BigInt(weight);
    return {
      index,
      value: Number(product / BigInt(sum)),
      remainder: product % BigInt(sum),
    };
  });
  let remaining = total - parts.reduce((a, b) => a + b.value, 0);
  for (const part of [...parts].sort((a, b) =>
    a.remainder === b.remainder
      ? a.index - b.index
      : a.remainder > b.remainder
        ? -1
        : 1,
  )) {
    if (remaining-- > 0) part.value += 1;
  }
  return parts.map((part) => part.value);
}

const IFOOD_INTERMEDIARY_CNPJ = '14380200000121';
// Commercial intermediary, NEVER a fallback acquiring institution:
// https://developer.ifood.com.br/pt-BR/terms-of-use/developer/

export function decideIfoodFiscalSale(
  facts: FiscalBillFacts,
  emitter: FiscalSaleEmitter,
  recipientTaxId: string | null,
  billLines: NfceLine[],
): FiscalSaleDecision {
  const source = facts.ifood;
  if (!source || !source.snapshot)
    return blocked('IFOOD_FISCAL_SNAPSHOT_MISSING');
  if (
    !source.authority ||
    !resolveKillSwitch(source.authority, 'FISCAL').allowed
  )
    return blocked('IFOOD_FISCAL_POLICY_NOT_GRANTED');
  const snapshot = row(source.snapshot);
  if (snapshot.version !== 1 || snapshot.source !== 'IFOOD_ORDER_V1')
    return blocked('IFOOD_FISCAL_SNAPSHOT_MISSING');
  const binding = row(snapshot.scope);
  if (
    binding.tenantId !== source.scope.tenantId ||
    binding.branchId !== source.scope.branchId ||
    binding.connectionId !== source.scope.connectionId ||
    snapshot.orderId !== source.externalId ||
    snapshot.merchantId !== source.merchantRef ||
    !source.merchantRef ||
    facts.order?.originRef !== source.externalId ||
    !/^[a-f0-9]{64}$/u.test(source.sourceChecksum) ||
    snapshot.salesChannel !== 'IFOOD'
  )
    return blocked('IFOOD_FISCAL_IDENTITY_MISMATCH');
  if (emitter.sefazEnvironment === 'PRODUCAO' && snapshot.isTest !== false)
    return blocked('IFOOD_FISCAL_TEST_ORDER');

  const delivery = row(snapshot.delivery);
  const isDelivery = snapshot.orderType === 'DELIVERY';
  if (
    (isDelivery && facts.bill.channel !== 'DELIVERY') ||
    (!isDelivery &&
      (snapshot.orderType !== 'TAKEOUT' || facts.bill.channel !== 'TAKEAWAY'))
  ) {
    return blocked('IFOOD_FISCAL_IDENTITY_MISMATCH');
  }
  const saleAt =
    facts.delivery?.dispatchedAt ?? source.dispatchedAt ?? facts.bill.closedAt;
  if (facts.bill.status !== 'CLOSED' && (!isDelivery || !saleAt))
    return {
      kind: 'NOT_DUE',
      reason: isDelivery ? 'NOT_DISPATCHED' : 'BILL_OPEN',
    };
  if (
    !saleAt ||
    !Number.isFinite(saleAt.getTime()) ||
    facts.delivery?.status === 'CANCELLED'
  )
    return blocked('IFOOD_FISCAL_ADJUSTED_ORDER');
  // A grant made after materialization cannot retroactively claim a sale
  // that another POS may already have invoiced. Any later policy edit also
  // blocks old retries conservatively; it never silently backfills ownership.
  const decidedAt = source.fiscalOwnershipDecidedAt?.getTime();
  const materializedAt = source.materializedAt?.getTime();
  if (
    decidedAt === undefined ||
    materializedAt === undefined ||
    !Number.isFinite(decidedAt) ||
    !Number.isFinite(materializedAt) ||
    decidedAt > materializedAt ||
    decidedAt > saleAt.getTime()
  )
    return blocked('IFOOD_FISCAL_OWNERSHIP_CHANGED');

  const totals = row(snapshot.total);
  const amounts = [
    'subTotal',
    'deliveryFee',
    'additionalFees',
    'benefits',
    'orderAmount',
  ].map((key) => ifoodFiscalCents(totals[key]));
  if (amounts.some((value) => value === null))
    return blocked('IFOOD_FISCAL_AMOUNTS_INVALID');
  const [subtotal, deliveryFee, additionalFees, benefitTotal, orderAmount] =
    amounts as number[];
  if (
    !Number.isSafeInteger(subtotal + deliveryFee + additionalFees) ||
    subtotal + deliveryFee + additionalFees - benefitTotal !== orderAmount
  )
    return blocked('IFOOD_FISCAL_AMOUNTS_INVALID');
  if (
    facts.bill.totalCents !== orderAmount ||
    facts.bill.serviceFeeCents !== 0 ||
    facts.payments.some((p) => p.reversedCents > 0)
  )
    return blocked('IFOOD_FISCAL_ADJUSTED_ORDER');
  if (
    deliveryFee > 0 &&
    (!isDelivery ||
      !['MERCHANT', 'IFOOD'].includes(String(delivery.deliveredBy)))
  )
    return blocked('IFOOD_FISCAL_FEES_UNSUPPORTED');
  const deliveryExcluded = delivery.deliveredBy === 'IFOOD';

  const rawItems = snapshot.items;
  if (
    !Array.isArray(rawItems) ||
    rawItems.length === 0 ||
    rawItems.length > 100
  )
    return blocked('IFOOD_FISCAL_ITEMS_MISMATCH');
  const mappings = new Map<string, string>();
  for (const mapping of source.productMappings)
    if (mapping.externalNameKey)
      mappings.set(mapping.externalNameKey, mapping.localEntityId);
  for (const mapping of source.productMappings)
    mappings.set(mapping.externalId, mapping.localEntityId);
  const products = billLines.filter(
    (line): line is NfceProductLine => line.kind === 'PRODUCT',
  );
  if (products.length !== rawItems.length)
    return blocked('IFOOD_FISCAL_ITEMS_MISMATCH');
  const unused = new Set(products.map((_, index) => index));
  const items: Array<{ source: Row; line: NfceProductLine }> = [];
  for (const value of rawItems) {
    const item = row(value);
    const totalCents = ifoodFiscalCents(item.totalPrice);
    const quantity = item.quantity;
    const ref = text(item.externalCode) ?? text(item.id);
    const name = text(item.name);
    const productId =
      (ref ? mappings.get(ref) : null) ??
      (name ? mappings.get(productNameKey(name)) : null);
    if (
      !productId ||
      totalCents === null ||
      typeof quantity !== 'number' ||
      !Number.isSafeInteger(quantity) ||
      quantity <= 0 ||
      !['UN', null].includes(item.unit as string | null)
    )
      return blocked('IFOOD_FISCAL_ITEMS_MISMATCH');
    const index = [...unused].find(
      (candidate) =>
        products[candidate].productId === productId &&
        products[candidate].quantity === quantity &&
        products[candidate].totalCents === totalCents,
    );
    if (index === undefined) return blocked('IFOOD_FISCAL_ITEMS_MISMATCH');
    unused.delete(index);
    items.push({
      source: item,
      line: { ...products[index], discountCents: 0 },
    });
  }
  if (items.reduce((sum, item) => sum + item.line.totalCents, 0) !== subtotal)
    return blocked('IFOOD_FISCAL_ITEMS_MISMATCH');
  const expectedBill = planChannelBill({
    items: items.map(({ line }, index) => ({
      orderItemId: String(index),
      nameSnapshot: line.description,
      quantity: line.quantity,
      unitPriceCents: line.totalCents / line.quantity,
    })),
    deliveryFeeCents: deliveryFee,
    orderTotalCents: orderAmount,
  });
  const feeLines = billLines.filter((line) => line.kind !== 'PRODUCT');
  const expectedFees = expectedBill.lines.filter(
    (line) => line.orderItemId === null,
  );
  if (
    facts.bill.discountCents !== expectedBill.discountCents ||
    feeLines.length !== expectedFees.length ||
    feeLines.some(
      (line) =>
        !expectedFees.some(
          (expected) =>
            expected.nameSnapshot === line.description &&
            expected.unitPriceCents === line.totalCents,
        ),
    )
  )
    return blocked('IFOOD_FISCAL_ADJUSTED_ORDER');

  // Only the documented iFood service fee with proven 100% iFood ownership.
  // Unknown fees and mixed liabilities require an explicit fiscal contract.
  const rawFees = snapshot.additionalFees;
  if (!Array.isArray(rawFees)) return blocked('IFOOD_FISCAL_FEES_UNSUPPORTED');
  let excludedFees = 0;
  for (const value of rawFees) {
    const fee = row(value);
    const cents = ifoodFiscalCents(fee.value);
    const liabilities = fee.liabilities;
    if (
      cents === null ||
      fee.type !== 'SMALL_ORDER_FEE' ||
      !Array.isArray(liabilities) ||
      liabilities.length !== 1 ||
      row(liabilities[0]).name !== 'IFOOD' ||
      row(liabilities[0]).percentage !== 100
    )
      return blocked('IFOOD_FISCAL_FEES_UNSUPPORTED');
    excludedFees += cents;
  }
  if (excludedFees !== additionalFees)
    return blocked('IFOOD_FISCAL_FEES_UNSUPPORTED');

  const rawBenefits = snapshot.benefits;
  if (!Array.isArray(rawBenefits))
    return blocked('IFOOD_FISCAL_BENEFITS_UNSUPPORTED');
  let verifiedBenefits = 0;
  let cartDiscount = 0;
  let deliveryDiscount = 0;
  let excludedBenefits = 0;
  let subsidy = 0;
  let deliveryBenefits = 0;
  let cartBenefits = 0;
  const itemBenefits = items.map(() => 0);
  for (const value of rawBenefits) {
    const benefit = row(value);
    const cents = ifoodFiscalCents(benefit.value);
    if (
      cents === null ||
      !Array.isArray(benefit.sponsorshipValues) ||
      !['CART', 'ITEM', 'DELIVERY_FEE'].includes(String(benefit.target))
    )
      return blocked('IFOOD_FISCAL_BENEFITS_UNSUPPORTED');
    const splits = benefit.sponsorshipValues.map((entry) => ({
      sponsor: row(entry).name,
      cents: ifoodFiscalCents(row(entry).value),
    }));
    if (
      !splits.length ||
      splits.some(
        (split) =>
          split.cents === null ||
          !['MERCHANT', 'IFOOD'].includes(String(split.sponsor)),
      ) ||
      splits.reduce((sum, split) => sum + split.cents!, 0) !== cents
    )
      return blocked('IFOOD_FISCAL_BENEFITS_UNSUPPORTED');
    const merchantDiscount = splits
      .filter((split) => split.sponsor === 'MERCHANT')
      .reduce((sum, split) => sum + split.cents!, 0);
    const ifoodSubsidy = cents - merchantDiscount;
    verifiedBenefits += cents;
    if (benefit.target === 'DELIVERY_FEE') {
      deliveryBenefits += cents;
      if (deliveryExcluded) excludedBenefits += cents;
      else {
        deliveryDiscount += merchantDiscount;
        subsidy += ifoodSubsidy;
      }
    } else if (benefit.target === 'CART') {
      cartDiscount += merchantDiscount;
      cartBenefits += cents;
      subsidy += ifoodSubsidy;
    } else {
      const target =
        text(benefit.targetId) ??
        (typeof benefit.targetId === 'number'
          ? String(benefit.targetId)
          : null);
      const candidates = items
        .map((item, index) => ({ item, index }))
        .filter(
          ({ item }) =>
            target !== null &&
            [item.source.index, item.source.id, item.source.uniqueId].some(
              (id) =>
                (typeof id === 'string' || typeof id === 'number') &&
                String(id) === target,
            ),
        );
      if (candidates.length !== 1)
        return blocked('IFOOD_FISCAL_BENEFITS_UNSUPPORTED');
      const { item, index } = candidates[0];
      item.line.discountCents! += merchantDiscount;
      itemBenefits[index] += cents;
      subsidy += ifoodSubsidy;
    }
  }
  if (
    verifiedBenefits !== benefitTotal ||
    deliveryBenefits > deliveryFee ||
    itemBenefits.some((cents, index) => cents > items[index].line.totalCents) ||
    cartBenefits > subtotal - itemBenefits.reduce((a, b) => a + b, 0)
  )
    return blocked('IFOOD_FISCAL_BENEFITS_UNSUPPORTED');
  const shares = allocate(
    cartDiscount,
    items.map(({ line }) => line.totalCents - line.discountCents!),
  );
  if (!shares) return blocked('IFOOD_FISCAL_BENEFITS_UNSUPPORTED');
  items.forEach(({ line }, index) => {
    line.discountCents! += shares[index];
  });

  const paymentSource = row(snapshot.payments);
  const prepaid = ifoodFiscalCents(paymentSource.prepaid);
  const pending = ifoodFiscalCents(paymentSource.pending);
  if (
    prepaid === null ||
    pending === null ||
    prepaid + pending !== orderAmount ||
    !Array.isArray(paymentSource.methods)
  )
    return blocked('IFOOD_FISCAL_AMOUNTS_INVALID');
  const payments: NfcePayment[] = [];
  for (const value of paymentSource.methods) {
    const method = row(value);
    const cents = ifoodFiscalCents(method.value);
    const type = method.type;
    if (
      cents === null ||
      method.currency !== 'BRL' ||
      (type !== 'ONLINE' && type !== 'OFFLINE') ||
      (method.prepaid !== null && method.prepaid !== (type === 'ONLINE'))
    )
      return blocked('IFOOD_FISCAL_PAYMENT_UNSUPPORTED');
    // A zero-value placeholder does not represent an acquired transaction.
    // Its value/type/currency still reconcile, but no card evidence is invented.
    if (cents === 0) continue;
    const evidence = {
      type,
      method: method.method,
      brand: text(row(method.card).brand),
      authorizationCode: text(row(method.transaction).authorizationCode),
      acquirerDocument: text(row(method.transaction).acquirerDocument),
      walletName: text(row(method.wallet).name),
    } as NfceIfoodPaymentEvidence;
    try {
      ifoodPaymentGroup(evidence);
    } catch (error) {
      return blocked(
        error instanceof NfceIfoodPaymentError &&
          error.reason === 'EVIDENCE_REQUIRED'
          ? 'IFOOD_FISCAL_PAYMENT_EVIDENCE_REQUIRED'
          : 'IFOOD_FISCAL_PAYMENT_UNSUPPORTED',
      );
    }
    const changeFor = row(method.cash).changeFor;
    const cashGiven = changeFor === null ? null : ifoodFiscalCents(changeFor);
    if (
      changeFor !== null &&
      (cashGiven === null ||
        evidence.method !== 'CASH' ||
        (cashGiven !== 0 && cashGiven < cents))
    )
      return blocked('IFOOD_FISCAL_PAYMENT_UNSUPPORTED');
    payments.push({
      method: 'IFOOD',
      amountCents: cents,
      ifood: evidence,
      ...(cashGiven && cashGiven > cents
        ? { changeCents: cashGiven - cents }
        : {}),
    });
  }
  const online = payments
    .filter((p) => p.ifood!.type === 'ONLINE')
    .reduce((sum, p) => sum + p.amountCents, 0);
  const offline = payments
    .filter((p) => p.ifood!.type === 'OFFLINE')
    .reduce((sum, p) => sum + p.amountCents, 0);
  if (online !== prepaid || offline !== pending)
    return blocked('IFOOD_FISCAL_AMOUNTS_INVALID');
  const recorded = facts.payments.filter((p) => p.method !== 'PENDING');
  const paid = recorded.reduce((sum, p) => sum + p.amountCents, 0);
  if (
    paid > orderAmount ||
    (facts.bill.status === 'CLOSED' && paid !== orderAmount) ||
    recorded.some((p) => p.method === 'COURTESY')
  )
    return blocked('IFOOD_FISCAL_ADJUSTED_ORDER');
  if (pending === 0 && recorded.some((p) => p.method !== 'CHANNEL_PREPAID'))
    return blocked('IFOOD_FISCAL_ADJUSTED_ORDER');
  if (
    facts.bill.status === 'CLOSED' &&
    pending > 0 &&
    !recordedPaymentsMatch(recorded, payments)
  )
    return blocked('IFOOD_FISCAL_ADJUSTED_ORDER');

  // Fees belong to the third party, even when cash was collected at the door.
  // Source payment amounts remain immutable in fiscalContext; allocate only
  // the fiscal portion across those same methods, then add iFood subsidies.
  const excludedNet =
    excludedFees + (deliveryExcluded ? deliveryFee : 0) - excludedBenefits;
  const cuts = allocate(
    excludedNet,
    payments.map((p) => p.amountCents),
  );
  if (!cuts) return blocked('IFOOD_FISCAL_AMOUNTS_INVALID');
  payments.forEach((payment, index) => {
    payment.amountCents -= cuts[index];
  });
  if (subsidy > 0)
    payments.push({
      method: 'IFOOD',
      amountCents: subsidy,
      ifood: {
        type: 'SUBSIDY',
        method: 'OTHER',
        brand: null,
        authorizationCode: null,
        acquirerDocument: null,
        walletName: null,
      },
    });
  const lines: NfceLine[] = items.map((item) => item.line);
  if (!deliveryExcluded && deliveryFee > 0)
    lines.push({
      kind: 'DELIVERY_FEE',
      description: 'Taxa de entrega',
      totalCents: deliveryFee,
      discountCents: deliveryDiscount,
    });
  const fiscalTotal = lines.reduce(
    (sum, line) => sum + line.totalCents - (line.discountCents ?? 0),
    0,
  );
  if (fiscalTotal !== payments.reduce((sum, p) => sum + p.amountCents, 0))
    return blocked('IFOOD_FISCAL_AMOUNTS_INVALID');
  if (fiscalTotal === 0) return { kind: 'NOTHING_TO_ISSUE' };
  const customer = row(snapshot.customer);
  const taxId = recipientTaxId ?? text(customer.documentNumber);
  if (isDelivery && !taxId)
    return { kind: 'NOT_DUE', reason: 'AWAITS_RECIPIENT' };
  const address = row(delivery.address);
  return {
    kind: 'DUE',
    saleAt,
    sale: {
      origin: 'IFOOD',
      channel: facts.bill.channel,
      emitter,
      marketplace: {
        provider: 'IFOOD',
        merchantId: source.merchantRef,
        orderId: source.externalId,
        intermediaryCnpj: IFOOD_INTERMEDIARY_CNPJ,
        sourceChecksum: source.sourceChecksum,
      },
      lines,
      serviceFeeCents: 0,
      discountCents: 0,
      payments,
      recipient: taxId
        ? {
            taxId,
            name: text(customer.name),
            address: isDelivery
              ? {
                  street: text(address.streetName),
                  number: text(address.streetNumber),
                  complement: text(address.complement),
                  district: text(address.neighborhood),
                  cityName: text(address.city),
                  state: text(address.state),
                  postalCode: text(address.postalCode),
                }
              : null,
          }
        : null,
    },
  };
}

function recordedPaymentsMatch(
  recorded: FiscalBillFacts['payments'],
  payments: NfcePayment[],
) {
  const groups = new Map<string, number>();
  for (const payment of payments) {
    const evidence = payment.ifood!;
    const method =
      evidence.type === 'ONLINE'
        ? 'CHANNEL_PREPAID'
        : (
            {
              CASH: 'CASH',
              CREDIT: 'CREDIT',
              DEBIT: 'DEBIT',
              PIX: 'PIX',
              MEAL_VOUCHER: 'VOUCHER',
              FOOD_VOUCHER: 'VOUCHER',
            } as Record<string, string>
          )[evidence.method];
    if (!method) return false;
    groups.set(method, (groups.get(method) ?? 0) + payment.amountCents);
  }
  for (const payment of recorded) {
    const method =
      payment.method === 'CREDIT_MACHINE' ||
      payment.method === 'CARD_TERMINAL_CREDIT'
        ? 'CREDIT'
        : payment.method === 'DEBIT_MACHINE' ||
            payment.method === 'CARD_TERMINAL_DEBIT'
          ? 'DEBIT'
          : payment.method === 'PIX_EXTERNAL' || payment.method === 'PIX_ONLINE'
            ? 'PIX'
            : payment.method;
    groups.set(method, (groups.get(method) ?? 0) - payment.amountCents);
  }
  return [...groups.values()].every((cents) => cents === 0);
}

/** Reads only the durable source tied to this materialized order and branch. */
export async function loadIfoodFiscalSource(
  db: PrismaService | Prisma.TransactionClient,
  scope: FiscalScope,
  orderId: string,
): Promise<FiscalIfoodSource | null> {
  const link = await db.channelOrderLink.findFirst({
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
      materializedAt: true,
      connection: {
        select: {
          status: true,
          authorityPolicies: {
            where: {
              tenantId: scope.tenantId,
              branchId: scope.branchId,
              entityType: 'ORDER',
            },
            take: 1,
          },
        },
      },
    },
  });
  if (!link) return null;
  const binding = { ...scope, connectionId: link.connectionId };
  const [record, mappings, dispatch] = await Promise.all([
    db.integrationExternalRecord.findFirst({
      where: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        connectionId: link.connectionId,
        entityType: 'ORDER',
        externalId: link.externalId,
        checksum: link.sourceChecksum,
        operation: 'UPSERT',
        committedAt: { not: null },
      },
      select: { payload: true },
      orderBy: [{ committedAt: 'desc' }, { id: 'desc' }],
    }),
    db.integrationMapping.findMany({
      where: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        connectionId: link.connectionId,
        externalEntityType: 'PRODUCT',
        localEntityType: 'Product',
        archivedAt: null,
      },
      select: { externalId: true, externalNameKey: true, localEntityId: true },
    }),
    db.providerCommandJournal.findFirst({
      where: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        connectionId: link.connectionId,
        merchantRef: link.merchantRef,
        externalId: link.externalId,
        type: 'DISPATCH_ORDER',
        status: 'SUCCEEDED',
        respondedAt: { not: null },
      },
      select: { respondedAt: true },
      orderBy: { respondedAt: 'asc' },
    }),
  ]);
  return {
    ...link,
    scope: binding,
    authority: {
      status: link.connection.status,
      policy: link.connection.authorityPolicies[0] ?? null,
    },
    fiscalOwnershipDecidedAt:
      link.connection.authorityPolicies[0]?.decidedAt ?? null,
    snapshot: row(record?.payload).fiscalContext ?? null,
    productMappings: mappings,
    dispatchedAt: dispatch?.respondedAt ?? null,
  };
}

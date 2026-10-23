import { ifoodOrderFixture as order } from './testing/ifood-order.fixture';
import { captureIfoodFiscalSnapshot } from '../../integrations/adapters/ifood-fiscal-snapshot';
import { planChannelBill } from '../../integrations/channel-bill';
import {
  decideFiscalSale,
  type FiscalBillFacts,
  type FiscalSaleEmitter,
} from './fiscal-sale';
import { ifoodFiscalCents, loadIfoodFiscalSource } from './ifood-fiscal-sale';
import type { PrismaService } from '../../database/prisma.service';

const scope = {
  tenantId: 'tenant-1',
  branchId: 'branch-1',
  connectionId: 'connection-1',
};
const date = new Date('2026-10-23T12:00:00Z');
const emitter: FiscalSaleEmitter = {
  cnpj: '11222333000181',
  taxRegime: 1,
  state: 'SP',
  sefazEnvironment: 'HOMOLOGACAO',
  serviceFeeMode: 'OTHER_EXPENSES',
  deliveryFeeMode: 'OTHER_EXPENSES',
  residualLineMode: 'OTHER_EXPENSES',
  nonProductLineCodes: null,
};
function facts(raw = order()): FiscalBillFacts {
  const plan = planChannelBill({
    items: raw.items.map((item, index) => ({
      orderItemId: `item-${index}`,
      nameSnapshot: 'Produto local',
      quantity: item.quantity,
      unitPriceCents: Math.round(item.totalPrice * 100) / item.quantity,
    })),
    deliveryFeeCents: Math.round(raw.total.deliveryFee * 100),
    orderTotalCents: Math.round(raw.total.orderAmount * 100),
  });
  return {
    bill: {
      id: 'bill-1',
      status: 'PAID',
      channel: raw.orderType === 'TAKEOUT' ? 'TAKEAWAY' : 'DELIVERY',
      serviceFeeCents: 0,
      discountCents: plan.discountCents,
      totalCents: plan.totalCents,
      closedAt: null,
    },
    order: { origin: 'IFOOD', originRef: raw.id },
    delivery: {
      status: 'OUT_FOR_DELIVERY',
      dispatchedAt: date,
      paymentMethod: null,
    },
    ticket: null,
    items: plan.lines.map((line) => ({
      orderItemId: line.orderItemId,
      productId: line.orderItemId ? `product-${line.orderItemId}` : null,
      name: line.nameSnapshot,
      quantity: line.quantity,
      totalCents: line.unitPriceCents * line.quantity,
    })),
    payments:
      raw.payments.pending === 0 && plan.totalCents > 0
        ? [
            {
              id: 'payment-1',
              method: 'CHANNEL_PREPAID',
              amountCents: plan.totalCents,
              changeCents: 0,
              reversedCents: 0,
              billSplitId: null,
              createdAt: date,
              receipt: null,
            },
          ]
        : [],
    charges: [],
    catalog: { taxRegime: 1, categories: [], products: [] },
    ifood: {
      scope,
      externalId: raw.id,
      merchantRef: raw.merchant.id,
      sourceChecksum: 'a'.repeat(64),
      materializedAt: new Date('2026-10-23T11:50:00Z'),
      fiscalOwnershipDecidedAt: new Date('2026-10-23T10:00:00Z'),
      authority: {
        status: 'ACTIVE',
        policy: {
          authorityMode: 'RESTAURANT_OS_SOR',
          ownsOrderLifecycle: true,
          ownsStockEffects: false,
          ownsKitchenTickets: false,
          ownsBilling: true,
          ownsFiscal: true,
        },
      },
      snapshot: captureIfoodFiscalSnapshot(raw, scope),
      productMappings: raw.items.map((item, index) => ({
        externalId: item.externalCode,
        externalNameKey: null,
        localEntityId: `product-item-${index}`,
      })),
      dispatchedAt: null,
    },
  };
}
function due(value: FiscalBillFacts) {
  const decision = decideFiscalSale(value, emitter, null);
  if (decision.kind !== 'DUE') throw new Error(JSON.stringify(decision));
  return decision.sale;
}

describe('iFood fiscal source and sale', () => {
  it.each([
    null,
    undefined,
    '',
    '1.001',
    -1,
    1.001,
    {},
    '1e2',
    Number.MAX_SAFE_INTEGER,
  ])('rejects absent or inexact money %p', (value) => {
    expect(ifoodFiscalCents(value)).toBeNull();
  });
  it('keeps exact cents and zero', () => {
    expect([0, '0.00', 1.01, '123456.99'].map(ifoodFiscalCents)).toEqual([
      0, 0, 101, 12345699,
    ]);
  });
  it('emits declared online card and merchant delivery; never the settlement estimate', () => {
    const value = facts();
    const sale = due(value);
    expect(sale.marketplace).toMatchObject({
      provider: 'IFOOD',
      merchantId: 'merchant-1',
      orderId: 'order-ifood-1',
      intermediaryCnpj: '14380200000121',
    });
    expect(sale.payments).toEqual([
      {
        method: 'IFOOD',
        amountCents: 3000,
        ifood: {
          type: 'ONLINE',
          method: 'CREDIT',
          brand: 'VISA',
          authorizationCode: 'AUTH-123',
          acquirerDocument: '10573521000191',
          walletName: null,
        },
      },
    ]);
    expect(
      sale.lines.map((line) => [
        line.kind,
        line.totalCents,
        line.discountCents,
      ]),
    ).toEqual([
      ['PRODUCT', 2500, 0],
      ['DELIVERY_FEE', 500, 0],
    ]);
    expect(sale.recipient?.taxId).toBe('12345678909');
    expect(sale.recipient?.address?.cityName).toBe('Sao Paulo');
    expect(due(value)).toEqual(sale);
  });
  it('treats merchant discount and iFood subsidy separately', () => {
    const raw = order();
    raw.total.benefits = 10;
    raw.total.orderAmount = 20;
    raw.benefits = [
      {
        value: 10,
        target: 'CART',
        sponsorshipValues: [
          { name: 'MERCHANT', value: 4 },
          { name: 'IFOOD', value: 6 },
        ],
      },
    ];
    raw.payments.prepaid = 20;
    raw.payments.methods[0].value = 20;
    const sale = due(facts(raw));
    expect(sale.lines[0].discountCents).toBe(400);
    expect(sale.discountCents).toBe(0);
    expect(sale.payments.map((p) => [p.amountCents, p.ifood?.type])).toEqual([
      [2000, 'ONLINE'],
      [600, 'SUBSIDY'],
    ]);
  });
  it('assigns an item discount only to its target and allocates cart cents deterministically', () => {
    const raw = order();
    raw.items[0].unitPrice = 10;
    raw.items[0].totalPrice = 10;
    raw.items.push({
      ...raw.items[0],
      id: 'external-product-2',
      uniqueId: 'unique-2',
      index: 2,
      externalCode: 'sku-2',
    });
    raw.total = {
      subTotal: 20,
      deliveryFee: 5,
      additionalFees: 0,
      benefits: 1.01,
      orderAmount: 23.99,
    };
    raw.benefits = [
      {
        value: 1,
        target: 'ITEM',
        targetId: '2',
        sponsorshipValues: [{ name: 'MERCHANT', value: 1 }],
      },
      {
        value: 0.01,
        target: 'CART',
        sponsorshipValues: [{ name: 'MERCHANT', value: 0.01 }],
      },
    ];
    raw.payments.prepaid = 23.99;
    raw.payments.methods[0].value = 23.99;
    expect(due(facts(raw)).lines.map((line) => line.discountCents)).toEqual([
      1, 100, 0,
    ]);
  });
  it('excludes only proven iFood delivery/service fees and adjusts the same payment method', () => {
    const raw = order();
    raw.delivery.deliveredBy = 'IFOOD';
    raw.total.additionalFees = 1;
    raw.total.orderAmount = 31;
    raw.additionalFees = [
      {
        type: 'SMALL_ORDER_FEE',
        value: 1,
        liabilities: [{ name: 'IFOOD', percentage: 100 }],
      },
    ];
    raw.payments.prepaid = 31;
    raw.payments.methods[0].value = 31;
    const value = facts(raw);
    const sourceBefore = JSON.stringify(value.ifood?.snapshot);
    const sale = due(value);
    expect(sale.lines).toHaveLength(1);
    expect(sale.payments[0].amountCents).toBe(2500);
    expect(JSON.stringify(value.ifood?.snapshot)).toBe(sourceBefore);
  });
  it('does not add a subsidy paid for excluded delivery to the restaurant sale', () => {
    const raw = order();
    raw.delivery.deliveredBy = 'IFOOD';
    raw.total.benefits = 5;
    raw.total.orderAmount = 25;
    raw.benefits = [
      {
        value: 5,
        target: 'DELIVERY_FEE',
        sponsorshipValues: [{ name: 'IFOOD', value: 5 }],
      },
    ];
    raw.payments.prepaid = 25;
    raw.payments.methods[0].value = 25;
    const sale = due(facts(raw));
    expect(sale.payments).toHaveLength(1);
    expect(sale.payments[0].amountCents).toBe(2500);
  });
  it('supports a fully iFood-funded sale with zero consumer payment', () => {
    const raw = order();
    raw.total.benefits = 30;
    raw.total.orderAmount = 0;
    raw.benefits = [
      {
        value: 25,
        target: 'CART',
        sponsorshipValues: [{ name: 'IFOOD', value: 25 }],
      },
      {
        value: 5,
        target: 'DELIVERY_FEE',
        sponsorshipValues: [{ name: 'IFOOD', value: 5 }],
      },
    ];
    raw.payments.prepaid = 0;
    raw.payments.methods = [];
    const sale = due(facts(raw));
    expect(sale.payments).toHaveLength(1);
    expect(sale.payments[0]).toMatchObject({
      amountCents: 3000,
      ifood: { type: 'SUBSIDY' },
    });
    raw.payments.methods = [
      {
        ...order().payments.methods[0],
        value: 0,
        transaction: { authorizationCode: '', acquirerDocument: '' },
      },
    ];
    expect(due(facts(raw)).payments).toEqual(sale.payments);
  });
  it('supports a mixed online and offline declaration at dispatch without double charging', () => {
    const raw = order();
    raw.payments.prepaid = 10;
    raw.payments.pending = 20;
    raw.payments.methods[0].value = 10;
    raw.payments.methods.push({
      ...raw.payments.methods[0],
      method: 'CASH',
      type: 'OFFLINE',
      prepaid: false,
      value: 20,
      cash: { changeFor: 50 },
    });
    const sale = due(facts(raw));
    expect(
      sale.payments.map((p) => [p.amountCents, p.ifood?.type, p.changeCents]),
    ).toEqual([
      [1000, 'ONLINE', undefined],
      [2000, 'OFFLINE', 3000],
    ]);
  });
  it('requires actual offline payments to agree after the bill closes', () => {
    const raw = order();
    raw.payments.prepaid = 0;
    raw.payments.pending = 30;
    Object.assign(raw.payments.methods[0], {
      method: 'CASH',
      type: 'OFFLINE',
      prepaid: false,
    });
    const value = facts(raw);
    value.bill.status = 'CLOSED';
    value.bill.closedAt = date;
    value.payments = [
      {
        id: 'p',
        method: 'CASH',
        amountCents: 3000,
        changeCents: 0,
        reversedCents: 0,
        billSplitId: null,
        createdAt: date,
        receipt: null,
      },
    ];
    expect(due(value).payments[0].ifood?.method).toBe('CASH');
    value.payments[0].method = 'VOUCHER';
    expect(decideFiscalSale(value, emitter, null)).toEqual({
      kind: 'BLOCKED',
      reason: 'IFOOD_FISCAL_ADJUSTED_ORDER',
    });
  });
  it('takes a proved partner dispatch when there is no local delivery route', () => {
    const value = facts();
    value.delivery = null;
    value.ifood!.dispatchedAt = date;
    expect(decideFiscalSale(value, emitter, null)).toMatchObject({
      kind: 'DUE',
      saleAt: date,
    });
    value.ifood!.dispatchedAt = null;
    expect(decideFiscalSale(value, emitter, null)).toEqual({
      kind: 'NOT_DUE',
      reason: 'NOT_DISPATCHED',
    });
  });
  it('waits for delivery recipient; an explicit valid operator entry takes precedence', () => {
    const raw = order();
    raw.customer.documentNumber = '';
    const value = facts(raw);
    expect(decideFiscalSale(value, emitter, null)).toEqual({
      kind: 'NOT_DUE',
      reason: 'AWAITS_RECIPIENT',
    });
    expect(decideFiscalSale(value, emitter, '12345678909')).toMatchObject({
      kind: 'DUE',
      sale: { recipient: { taxId: '12345678909' } },
    });
  });
  it.each([
    [
      'unknown sponsor',
      (raw: ReturnType<typeof order>) => {
        raw.total.benefits = 1;
        raw.total.orderAmount = 29;
        raw.payments.prepaid = 29;
        raw.payments.methods[0].value = 29;
        raw.benefits = [
          {
            value: 1,
            target: 'CART',
            sponsorshipValues: [{ name: 'EXTERNAL', value: 1 }],
          },
        ];
      },
      'IFOOD_FISCAL_BENEFITS_UNSUPPORTED',
    ],
    [
      'unknown fee liability',
      (raw: ReturnType<typeof order>) => {
        raw.total.additionalFees = 1;
        raw.total.orderAmount = 31;
        raw.additionalFees = [
          {
            type: 'SMALL_ORDER_FEE',
            value: 1,
            liabilities: [{ name: 'MERCHANT', percentage: 100 }],
          },
        ];
      },
      'IFOOD_FISCAL_FEES_UNSUPPORTED',
    ],
    [
      'missing authorization',
      (raw: ReturnType<typeof order>) => {
        raw.payments.methods[0].transaction.authorizationCode = '';
      },
      'IFOOD_FISCAL_PAYMENT_EVIDENCE_REQUIRED',
    ],
    [
      'different currency',
      (raw: ReturnType<typeof order>) => {
        raw.payments.methods[0].currency = 'USD';
      },
      'IFOOD_FISCAL_PAYMENT_UNSUPPORTED',
    ],
    [
      'unknown payment',
      (raw: ReturnType<typeof order>) => {
        raw.payments.methods[0].method = 'OTHER';
      },
      'IFOOD_FISCAL_PAYMENT_UNSUPPORTED',
    ],
  ])('blocks %s', (_name, change, reason) => {
    const raw = order();
    change(raw);
    expect(decideFiscalSale(facts(raw), emitter, null)).toEqual({
      kind: 'BLOCKED',
      reason,
    });
  });
  it('blocks wrong branch, merchant or external order; does not reuse another source', () => {
    for (const change of [
      (value: FiscalBillFacts) => {
        value.ifood!.scope = { ...scope, branchId: 'branch-2' };
      },
      (value: FiscalBillFacts) => {
        value.ifood!.merchantRef = 'merchant-2';
      },
      (value: FiscalBillFacts) => {
        value.order!.originRef = 'order-2';
      },
    ]) {
      const value = facts();
      change(value);
      expect(decideFiscalSale(value, emitter, null)).toEqual({
        kind: 'BLOCKED',
        reason: 'IFOOD_FISCAL_IDENTITY_MISMATCH',
      });
    }
  });
  it('blocks stale/adjusted items and reversals, and test orders in production', () => {
    const value = facts();
    value.items[0].productId = 'other-product';
    expect(decideFiscalSale(value, emitter, null)).toEqual({
      kind: 'BLOCKED',
      reason: 'IFOOD_FISCAL_ITEMS_MISMATCH',
    });
    const reversed = facts();
    reversed.payments[0].reversedCents = 1;
    expect(decideFiscalSale(reversed, emitter, null)).toEqual({
      kind: 'BLOCKED',
      reason: 'IFOOD_FISCAL_ADJUSTED_ORDER',
    });
    expect(
      decideFiscalSale(
        facts(),
        { ...emitter, sefazEnvironment: 'PRODUCAO' },
        null,
      ),
    ).toEqual({ kind: 'BLOCKED', reason: 'IFOOD_FISCAL_TEST_ORDER' });
  });
  it('does not fetch an uncommitted, unrelated or latest arbitrary snapshot', async () => {
    const value = facts();
    const db = {
      channelOrderLink: {
        findFirst: jest.fn().mockResolvedValue({
          connectionId: scope.connectionId,
          merchantRef: 'merchant-1',
          externalId: 'order-ifood-1',
          sourceChecksum: 'a'.repeat(64),
          materializedAt: value.ifood!.materializedAt,
          connection: {
            status: 'ACTIVE',
            authorityPolicies: [
              {
                ...value.ifood!.authority.policy,
                decidedAt: value.ifood!.fiscalOwnershipDecidedAt,
              },
            ],
          },
        }),
      },
      integrationExternalRecord: {
        findFirst: jest.fn().mockResolvedValue({
          payload: { fiscalContext: value.ifood!.snapshot },
        }),
      },
      integrationMapping: {
        findMany: jest.fn().mockResolvedValue(value.ifood!.productMappings),
      },
      providerCommandJournal: {
        findFirst: jest.fn().mockResolvedValue({ respondedAt: date }),
      },
    };
    const source = await loadIfoodFiscalSource(
      db as unknown as PrismaService,
      { tenantId: scope.tenantId, branchId: scope.branchId },
      'local-order',
    );
    expect(db.channelOrderLink.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          orderId: 'local-order',
          connection: { provider: 'ifood' },
        },
      }),
    );
    expect(db.integrationExternalRecord.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          ...scope,
          entityType: 'ORDER',
          externalId: 'order-ifood-1',
          checksum: 'a'.repeat(64),
          operation: 'UPSERT',
          committedAt: { not: null },
        },
      }),
    );
    expect(db.providerCommandJournal.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          ...scope,
          merchantRef: 'merchant-1',
          externalId: 'order-ifood-1',
          type: 'DISPATCH_ORDER',
          status: 'SUCCEEDED',
          respondedAt: { not: null },
        },
      }),
    );
    expect(source?.snapshot).toEqual(value.ifood!.snapshot);
    expect(source?.authority).toMatchObject(value.ifood!.authority);
    expect(source?.fiscalOwnershipDecidedAt).toEqual(
      value.ifood!.fiscalOwnershipDecidedAt,
    );
    expect(db.channelOrderLink.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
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
      }),
    );
  });
  it('requires fresh explicit fiscal ownership and a live connection', () => {
    const alternatives = [
      { status: 'ACTIVE', policy: null },
      { status: 'PAUSED' },
      { status: 'DISCONNECTED' },
      { authorityMode: 'CONTROL_PLANE_READ' },
      { authorityMode: 'ASSISTED_WRITE' },
      { ownsFiscal: false },
      { ownsOrderLifecycle: false },
    ];
    for (const alternative of alternatives) {
      const value = facts();
      const authority = value.ifood!.authority;
      if ('status' in alternative) {
        Object.assign(authority, alternative);
      } else {
        Object.assign(authority.policy!, alternative);
      }
      expect(decideFiscalSale(value, emitter, null)).toEqual({
        kind: 'BLOCKED',
        reason: 'IFOOD_FISCAL_POLICY_NOT_GRANTED',
      });
    }
  });
  it('does not retroactively claim orders after granting or editing fiscal ownership', () => {
    for (const decidedAt of [
      null,
      new Date('invalid'),
      new Date('2026-10-23T11:55:00Z'),
      new Date('2026-10-24T10:00:00Z'),
    ]) {
      const value = facts();
      value.ifood!.fiscalOwnershipDecidedAt = decidedAt;
      expect(decideFiscalSale(value, emitter, null)).toEqual({
        kind: 'BLOCKED',
        reason: 'IFOOD_FISCAL_OWNERSHIP_CHANGED',
      });
    }
    const missing = facts();
    missing.ifood!.materializedAt = null;
    expect(decideFiscalSale(missing, emitter, null)).toEqual({
      kind: 'BLOCKED',
      reason: 'IFOOD_FISCAL_OWNERSHIP_CHANGED',
    });
  });
});

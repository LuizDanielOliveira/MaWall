import { captureIfoodFiscalSnapshot } from './ifood-fiscal-snapshot';
import { IfoodAdapter } from './ifood.adapter';
import type { AdapterContext } from '../contracts/integration-adapter';

const context: AdapterContext = {
  tenantId: 'tenant-1',
  branchId: 'branch-1',
  connectionId: 'connection-1',
  secretRef: null,
  config: {},
};
const order = {
  id: 'external-1',
  merchant: { id: 'merchant-1' },
  orderType: 'DELIVERY',
  salesChannel: 'IFOOD',
  total: {
    subTotal: '10.01',
    deliveryFee: 5,
    additionalFees: 1,
    benefits: 2,
    orderAmount: 14.01,
  },
  customer: {
    name: 'Cliente teste',
    documentNumber: '12345678909',
    phone: { number: 'never-copy' },
  },
  items: [
    {
      id: 'item-1',
      index: 1,
      externalCode: 'sku',
      name: 'Produto',
      quantity: 1,
      unitPrice: 10.01,
      optionsPrice: 0,
      totalPrice: 10.01,
    },
  ],
  benefits: [
    {
      value: 2,
      target: 'ITEM',
      targetId: '1',
      sponsorshipValues: [
        { name: 'IFOOD', value: 1 },
        { name: 'MERCHANT', value: 1 },
      ],
    },
  ],
  additionalFees: [
    {
      type: 'SMALL_ORDER_FEE',
      value: 1,
      liabilities: [{ name: 'IFOOD', percentage: 100 }],
    },
  ],
  payments: {
    prepaid: 14.01,
    pending: 0,
    methods: [
      {
        value: 14.01,
        currency: 'BRL',
        method: 'CREDIT',
        type: 'ONLINE',
        transaction: {
          authorizationCode: 'auth-1',
          acquirerDocument: '10573521000191',
        },
        card: { brand: 'VISA', number: 'never-copy' },
      },
    ],
  },
};

describe('iFood fiscal snapshot ingestion', () => {
  it('captures original monetary scalars, sponsorship targets and transaction evidence with authoritative scope', () => {
    const snapshot = captureIfoodFiscalSnapshot(order, context);
    expect(snapshot).toMatchObject({
      version: 1,
      source: 'IFOOD_ORDER_V1',
      scope: {
        tenantId: context.tenantId,
        branchId: context.branchId,
        connectionId: context.connectionId,
      },
      merchantId: 'merchant-1',
      total: { subTotal: '10.01' },
      benefits: [
        {
          target: 'ITEM',
          targetId: '1',
          sponsorshipValues: [
            { name: 'IFOOD', value: 1 },
            { name: 'MERCHANT', value: 1 },
          ],
        },
      ],
      payments: {
        methods: [
          {
            value: 14.01,
            currency: 'BRL',
            transaction: {
              authorizationCode: 'auth-1',
              acquirerDocument: '10573521000191',
            },
          },
        ],
      },
    });
    expect(JSON.stringify(snapshot)).not.toContain('never-copy');
  });
  it('does not turn absent or oversized financial collections into complete evidence', () => {
    expect(
      captureIfoodFiscalSnapshot({ id: 'legacy' }, context).total.orderAmount,
    ).toBeNull();
    expect(
      captureIfoodFiscalSnapshot(
        { ...order, items: Array.from({ length: 101 }, () => order.items[0]) },
        context,
      ).items,
    ).toBeNull();
    expect(
      captureIfoodFiscalSnapshot({ ...order, benefits: 'invalid' }, context)
        .benefits,
    ).toBeNull();
  });
  it('adds the snapshot to the actual canonical record so existing journal persistence/checksum covers it', () => {
    const adapter = new IfoodAdapter(undefined, undefined);
    const record = adapter['toCanonical']('external-1', order, context, 'PLC');
    expect(record.payload.fiscalContext).toEqual(
      captureIfoodFiscalSnapshot(order, context),
    );
    expect(record.externalId).toBe('external-1');
  });
});

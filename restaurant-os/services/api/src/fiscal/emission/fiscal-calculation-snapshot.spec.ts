import { createHash } from 'node:crypto';
import {
  assertFiscalCalculationCurrent,
  assertFiscalDispatchFresh,
  canonicalFiscalJson,
  createFiscalCalculation,
  fiscalCommercialFactsHash,
  fiscalContentHash,
  isFiscalSnapshotRecalculable,
  materializeFiscalDispatch,
  readFiscalCalculation,
} from './fiscal-calculation-snapshot';
import { buildNfceBody, type NfceSale } from './nfce-payload';
import type { FiscalBillFacts } from './fiscal-sale';

const now = new Date('2026-10-23T23:00:00.000Z');
function sale(): NfceSale {
  return {
    ref: 'mw11111111aaaa4bbb8ccc000000000001',
    issuedAt: now,
    channel: 'COUNTER',
    origin: 'INTERNAL',
    emitter: {
      cnpj: '11222333000181',
      state: 'SP',
      taxRegime: 1,
      sefazEnvironment: 'HOMOLOGACAO',
      serviceFeeMode: 'OTHER_EXPENSES',
      deliveryFeeMode: 'OTHER_EXPENSES',
      residualLineMode: 'OTHER_EXPENSES',
      nonProductLineCodes: null,
    },
    lines: [
      {
        kind: 'PRODUCT',
        productId: 'product',
        sku: 'BURGER',
        description: 'Hamburguer',
        quantity: 1,
        totalCents: 2500,
        productCodes: null,
        categoryCodes: {
          ncm: '21069090',
          cfop: '5102',
          csosn: '102',
          origin: 0,
          unit: 'UN',
        },
      },
    ],
    serviceFeeCents: 0,
    discountCents: 0,
    payments: [{ method: 'CASH', amountCents: 2500 }],
    recipient: { taxId: '12345678909' },
  };
}
function calculation() {
  const input = sale();
  const { ref: _ref, issuedAt: _time, ...normalized } = input;
  void _ref;
  void _time;
  return createFiscalCalculation({
    sale: normalized,
    built: buildNfceBody(input),
    companyRef: '123456',
    factsHash: 'a'.repeat(64),
    now,
    configuration: {
      profileRevisionId: 'profile',
      categoryRevisionIds: { category: 'category-revision' },
      productRevisionIds: { product: 'product-revision' },
      configurationHash: 'b'.repeat(64),
    },
  });
}
function facts(): FiscalBillFacts {
  return {
    bill: {
      id: 'bill',
      status: 'CLOSED',
      channel: 'COUNTER',
      serviceFeeCents: 0,
      discountCents: 0,
      totalCents: 2500,
      closedAt: now,
    },
    order: { origin: 'INTERNAL' },
    delivery: null,
    ticket: null,
    items: [
      {
        orderItemId: 'item',
        productId: 'product',
        name: 'Hamburguer',
        quantity: 1,
        totalCents: 2500,
      },
    ],
    payments: [
      {
        id: 'payment',
        method: 'CASH',
        amountCents: 2500,
        changeCents: 0,
        reversedCents: 0,
        billSplitId: null,
        createdAt: now,
        receipt: null,
      },
    ],
    charges: [
      {
        id: 'charge',
        rail: 'PIX',
        status: 'PAID',
        provider: 'mercadopago',
        amountCents: 2500,
        billSplitId: null,
        terminalKind: null,
        cardBrand: null,
        cardPaymentType: null,
        authorizationCode: null,
        cardAcquirerReference: null,
        pixEndToEndId: 'E1823612020261016153012345abcdeF',
        createdAt: now,
      },
    ],
    catalog: { taxRegime: 1, state: 'SP', categories: [], products: [] },
  };
}

describe('immutable fiscal calculation and dispatch', () => {
  it.each([
    ['FISCAL_SNAPSHOT_SALE_CHANGED', true],
    ['FISCAL_SNAPSHOT_CONFIGURATION_UNAVAILABLE', true],
    ['FISCAL_SNAPSHOT_INVALID', false],
    ['FISCAL_SNAPSHOT_PERIOD_CHANGED', false],
    ['FISCAL_SNAPSHOT_ISSUER_CHANGED', false],
    ['FISCAL_SNAPSHOT_LEGACY_REVIEW', false],
    [null, false],
  ])(
    'limits explicit recalculation of %s to recoverable evidence',
    (code, allowed) => {
      expect(isFiscalSnapshotRecalculable(code)).toBe(allowed);
    },
  );
  it('canonicalizes object key order while preserving array order and zero', () => {
    expect(fiscalContentHash({ b: null, a: 0 })).toBe(
      fiscalContentHash({ a: 0, b: null }),
    );
    expect(fiscalContentHash([1, 2])).not.toBe(fiscalContentHash([2, 1]));
    expect(fiscalContentHash({ a: 0 })).not.toBe(
      fiscalContentHash({ a: null }),
    );
    expect(canonicalFiscalJson(JSON.parse('{"__proto__":{"value":1}}'))).toBe(
      '{"__proto__":{"value":1}}',
    );
  });
  it.each(['token', 'password', 'csc', 'a1', 'certificate'])(
    'never archives credential field %s',
    (key) => {
      expect(() =>
        canonicalFiscalJson({ nested: { [key]: 'private' } }),
      ).toThrow('FISCAL_SNAPSHOT_INVALID');
    },
  );
  it.each([NaN, Infinity, -Infinity])(
    'rejects non-finite input %s',
    (value) => {
      expect(() => canonicalFiscalJson({ value })).toThrow(
        'FISCAL_SNAPSHOT_INVALID',
      );
    },
  );
  it('freezes normalized input and payload without data_emissao', () => {
    const { content, contentHash } = calculation();
    expect(content.body).not.toHaveProperty('data_emissao');
    expect(content.sale).not.toHaveProperty('issuedAt');
    expect(content.sale).not.toHaveProperty('ref');
    expect(
      readFiscalCalculation(JSON.parse(JSON.stringify(content)), contentHash),
    ).toEqual(content);
  });
  it('records exact serialized request bytes for every send and changes only its real time', () => {
    const { content } = calculation();
    const first = materializeFiscalDispatch(content, now);
    const second = materializeFiscalDispatch(
      content,
      new Date(now.getTime() + 60_000),
    );
    expect(JSON.stringify(first.body)).toBe(first.requestBody);
    expect(first.payloadHash).toBe(
      createHash('sha256').update(first.requestBody).digest('hex'),
    );
    expect(first.payloadHash).not.toBe(second.payloadHash);
    const { data_emissao: firstTime, ...firstValues } = first.body;
    const { data_emissao: secondTime, ...secondValues } = second.body;
    expect(firstValues).toEqual(secondValues);
    expect(firstTime).not.toBe(secondTime);
    expect(content.body).not.toHaveProperty('data_emissao');
  });
  it('rejects a tampered hash or unsupported schema rather than reconstructing the body', () => {
    const { content, contentHash } = calculation();
    expect(() =>
      readFiscalCalculation({ ...content, totalCents: 1 }, contentHash),
    ).toThrow('FISCAL_SNAPSHOT_INVALID');
    const changed = { ...content, schemaVersion: 2 };
    expect(() =>
      readFiscalCalculation(changed, fiscalContentHash(changed)),
    ).toThrow('FISCAL_SNAPSHOT_INVALID');
  });
  it.each([
    { issuer: {} },
    { issuer: null },
    { configuration: [] },
    { sale: {} },
    { body: {} },
    { adjustments: null },
    { presenceIndicator: 99 },
    { recipientTaxId: 123 },
    { emissionDay: '2026-02-30' },
  ])(
    'rejects invalid structure even when its hash was recomputed: %j',
    (change) => {
      const invalid = { ...calculation().content, ...change };
      expect(() =>
        readFiscalCalculation(invalid, fiscalContentHash(invalid)),
      ).toThrow('FISCAL_SNAPSHOT_INVALID');
    },
  );
  it('binds the calculation manifest to the persisted profile revision', () => {
    const { content, contentHash } = calculation();
    expect(() =>
      readFiscalCalculation(content, contentHash, 'different-profile'),
    ).toThrow('FISCAL_SNAPSHOT_INVALID');
    expect(readFiscalCalculation(content, contentHash, 'profile')).toEqual(
      content,
    );
  });
  it('blocks the 2027 boundary and a different rule version', () => {
    const { content } = calculation();
    const context = {
      now,
      companyRef: '123456',
      cnpj: '11222333000181',
      state: 'SP',
      taxRegime: 1,
      environment: 'HOMOLOGACAO',
      factsHash: content.factsHash,
    };
    expect(() =>
      assertFiscalCalculationCurrent(content, context),
    ).not.toThrow();
    expect(() =>
      assertFiscalCalculationCurrent(content, {
        ...context,
        now: new Date('2027-01-01T03:00:00Z'),
      }),
    ).toThrow('FISCAL_SNAPSHOT_PERIOD_CHANGED');
    expect(() =>
      assertFiscalCalculationCurrent(
        { ...content, rulesVersion: 'old-rules' },
        context,
      ),
    ).toThrow('FISCAL_SNAPSHOT_PERIOD_CHANGED');
  });
  it.each([
    ['companyRef', 'changed'],
    ['cnpj', 'changed'],
    ['state', 'changed'],
    ['environment', 'changed'],
    ['taxRegime', 2],
  ] as const)('blocks changed issuer field %s', (field, changed) => {
    const { content } = calculation();
    const context = {
      now,
      companyRef: '123456',
      cnpj: '11222333000181',
      state: 'SP',
      taxRegime: 1,
      environment: 'HOMOLOGACAO',
      factsHash: content.factsHash,
    };
    expect(() =>
      assertFiscalCalculationCurrent(content, {
        ...context,
        [field]: changed,
      }),
    ).toThrow('FISCAL_SNAPSHOT_ISSUER_CHANGED');
  });
  it('does not reuse an old dispatch time or accept a backwards clock', () => {
    expect(() =>
      assertFiscalDispatchFresh(now, new Date(now.getTime() + 60_000)),
    ).not.toThrow();
    expect(() =>
      assertFiscalDispatchFresh(now, new Date(now.getTime() + 60_001)),
    ).toThrow('FISCAL_DISPATCH_EXPIRED');
    expect(() =>
      assertFiscalDispatchFresh(now, new Date(now.getTime() - 1)),
    ).toThrow('FISCAL_DISPATCH_EXPIRED');
  });
  it('ignores catalog edits and PAID to SETTLED progress, preserving payment proof', () => {
    const initial = facts();
    const hash = fiscalCommercialFactsHash(initial);
    initial.catalog.taxRegime = 3;
    initial.charges[0].status = 'SETTLED';
    expect(fiscalCommercialFactsHash(initial)).toBe(hash);
    initial.charges[0].pixEndToEndId = 'changed-proof';
    expect(fiscalCommercialFactsHash(initial)).not.toBe(hash);
  });
  it('normalizes order without collapsing duplicate lines or hiding amount changes', () => {
    const initial = facts();
    initial.items.push({
      ...initial.items[0],
      orderItemId: 'other',
      quantity: 2,
    });
    const hash = fiscalCommercialFactsHash(initial);
    initial.items.reverse();
    expect(fiscalCommercialFactsHash(initial)).toBe(hash);
    initial.items.push({ ...initial.items[0] });
    expect(fiscalCommercialFactsHash(initial)).not.toBe(hash);
    initial.items.pop();
    initial.items[0].totalCents += 1;
    expect(fiscalCommercialFactsHash(initial)).not.toBe(hash);
  });
  it('detects refunds and disputes even when the bill total has not changed', () => {
    const initial = facts();
    const hash = fiscalCommercialFactsHash(initial);
    initial.payments[0].reversedCents = 1;
    expect(fiscalCommercialFactsHash(initial)).not.toBe(hash);
    initial.payments[0].reversedCents = 0;
    initial.charges[0].status = 'DISPUTED';
    expect(fiscalCommercialFactsHash(initial)).not.toBe(hash);
  });
});

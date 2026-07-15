import {
  CanonicalContractError,
  parseCanonicalRecord,
} from './canonical-contract';

describe('canonical integration contract', () => {
  it('accepts an immutable schema v1 fiscal record', () => {
    expect(
      parseCanonicalRecord({
        entityType: 'FISCAL_DOCUMENT',
        externalId: 'nfce-1',
        operation: 'UPSERT',
        schemaVersion: 1,
        payload: {
          type: 'NFCE',
          status: 'AUTHORIZED',
          environment: 'sandbox',
          totalCents: 4590,
        },
      }).schemaVersion,
    ).toBe(1);
  });

  it('rejects floats for monetary cents', () => {
    expect(() =>
      parseCanonicalRecord({
        entityType: 'PAYMENT',
        externalId: 'pay-1',
        operation: 'UPSERT',
        schemaVersion: 1,
        payload: { method: 'PIX', status: 'PAID', amountCents: 10.5 },
      }),
    ).toThrow(CanonicalContractError);
  });
});

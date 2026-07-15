import {
  assertCommercialReplay,
  commercialOperationFingerprint,
} from './commercial-idempotency';

describe('commercial idempotency fingerprint', () => {
  it('is stable across property ordering', () => {
    expect(commercialOperationFingerprint({ plan: 'PRO', version: 2 })).toBe(
      commercialOperationFingerprint({ version: 2, plan: 'PRO' }),
    );
  });

  it('rejects replaying a key with another payload', () => {
    expect(() =>
      assertCommercialReplay(
        commercialOperationFingerprint({ plan: 'STARTER' }),
        commercialOperationFingerprint({ plan: 'PRO' }),
      ),
    ).toThrow('A chave idempotente foi reutilizada com outro payload.');
  });
});

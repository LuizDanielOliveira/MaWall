import {
  assertRegulatedRailReady,
  DisabledTefPaymentAdapter,
} from './regulated-payment-rail';

describe('regulated money rails', () => {
  it('never simulates TEF success when the adapter is disabled', async () => {
    const adapter = new DisabledTefPaymentAdapter();
    await expect(
      adapter.authorize({
        transactionId: 'tx-1',
        amountCents: 10_00,
        method: 'CREDIT',
        installments: 1,
      }),
    ).rejects.toMatchObject({ code: 'RAIL_DISABLED' });
  });

  it('requires production certification independently from credentials', () => {
    expect(() =>
      assertRegulatedRailReady({
        enabled: true,
        environment: 'production',
        certificationState: 'HOMOLOGATION_CERTIFIED',
      }),
    ).toThrow('Producao exige homologacao');
    expect(() =>
      assertRegulatedRailReady({
        enabled: true,
        environment: 'production',
        certificationState: 'PRODUCTION_CERTIFIED',
      }),
    ).not.toThrow();
  });
});

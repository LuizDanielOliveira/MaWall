import { DisabledFiscalEmitter } from './regulated-fiscal-emitter';

describe('regulated fiscal emitter', () => {
  it('fails closed instead of returning a fake NFC-e authorization', async () => {
    const emitter = new DisabledFiscalEmitter();
    await expect(
      emitter.issueNfce({
        reference: 'bill-1',
        idempotencyKey: 'nfce:bill-1',
        payload: {},
      }),
    ).rejects.toMatchObject({ code: 'RAIL_DISABLED' });
  });
});

import { NotFoundException } from '@nestjs/common';
import { PagSeguroWebhookController } from './pagseguro-webhook.controller';

describe('PagSeguroWebhookController security boundary', () => {
  it('is default-off and does not inspect a callback without provider credentials', async () => {
    const charges = {
      webhookEnabled: jest.fn().mockReturnValue(false),
      settleFromWebhook: jest.fn(),
    };
    const controller = new PagSeguroWebhookController(charges as never);

    await expect(
      controller.receive({ reference_id: 'forged-charge', status: 'PAID' }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(charges.settleFromWebhook).not.toHaveBeenCalled();
  });

  it('reduces the untrusted body to a reference for authenticated re-consult', async () => {
    const charges = {
      webhookEnabled: jest.fn().mockReturnValue(true),
      settleFromWebhook: jest.fn().mockResolvedValue(undefined),
    };
    const controller = new PagSeguroWebhookController(charges as never);

    await expect(
      controller.receive({
        reference_id: 'charge-1',
        status: 'PAID',
        amount: 999_999_999,
      }),
    ).resolves.toEqual({ ok: true });
    expect(charges.settleFromWebhook).toHaveBeenCalledWith('charge-1');
    expect(charges.settleFromWebhook).toHaveBeenCalledTimes(1);
  });

  it('does not call the provider for an unreadable body', async () => {
    const charges = {
      webhookEnabled: jest.fn().mockReturnValue(true),
      settleFromWebhook: jest.fn(),
    };
    const controller = new PagSeguroWebhookController(charges as never);

    await expect(controller.receive({ status: 'PAID' })).resolves.toEqual({
      ok: true,
    });
    expect(charges.settleFromWebhook).not.toHaveBeenCalled();
  });
});

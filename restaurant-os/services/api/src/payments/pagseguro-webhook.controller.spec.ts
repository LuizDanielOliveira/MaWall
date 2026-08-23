import {
  BadRequestException,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  pagseguroAuthenticityToken,
  PagSeguroWebhookAuthenticityPolicy,
} from './pagseguro-webhook-authenticity';
import { PagSeguroWebhookController } from './pagseguro-webhook.controller';

const TOKEN = 'token-fake-local-nunca-rede';

function policy(env: Record<string, unknown> = {}) {
  return new PagSeguroWebhookAuthenticityPolicy(
    new ConfigService({ PAGSEGURO_TOKEN: TOKEN, ...env }),
  );
}

/** Requisicao ASSINADA como o PagBank assina: sha256(`${token}-${corpo cru}`). */
function signed(body: unknown) {
  const rawBody = Buffer.from(JSON.stringify(body), 'utf8');
  return {
    request: { body, rawBody },
    header: pagseguroAuthenticityToken(TOKEN, rawBody),
  };
}

describe('PagSeguroWebhookController security boundary', () => {
  it('is default-off and does not inspect a callback without provider credentials', async () => {
    const charges = {
      webhookEnabled: jest.fn().mockReturnValue(false),
      settleFromWebhook: jest.fn(),
    };
    const controller = new PagSeguroWebhookController(
      charges as never,
      policy(),
    );
    const { request, header } = signed({
      reference_id: 'forged-charge',
      status: 'PAID',
    });

    await expect(controller.receive(request, header)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(charges.settleFromWebhook).not.toHaveBeenCalled();
  });

  it('reduces the untrusted body to a reference for authenticated re-consult', async () => {
    const charges = {
      webhookEnabled: jest.fn().mockReturnValue(true),
      settleFromWebhook: jest.fn().mockResolvedValue(undefined),
    };
    const controller = new PagSeguroWebhookController(
      charges as never,
      policy(),
    );
    const { request, header } = signed({
      reference_id: 'charge-1',
      status: 'PAID',
      amount: 999_999_999,
    });

    await expect(controller.receive(request, header)).resolves.toEqual({
      ok: true,
    });
    expect(charges.settleFromWebhook).toHaveBeenCalledWith('charge-1');
    expect(charges.settleFromWebhook).toHaveBeenCalledTimes(1);
  });

  it('does not call the provider for a body without reference', async () => {
    const charges = {
      webhookEnabled: jest.fn().mockReturnValue(true),
      settleFromWebhook: jest.fn(),
    };
    const controller = new PagSeguroWebhookController(
      charges as never,
      policy(),
    );
    const { request, header } = signed({ status: 'PAID' });

    await expect(controller.receive(request, header)).resolves.toEqual({
      ok: true,
    });
    expect(charges.settleFromWebhook).not.toHaveBeenCalled();
  });

  it('rejects an unauthenticated callback with 401 before any provider call', async () => {
    const charges = {
      webhookEnabled: jest.fn().mockReturnValue(true),
      settleFromWebhook: jest.fn(),
    };
    const controller = new PagSeguroWebhookController(
      charges as never,
      policy(),
    );
    const { request } = signed({ reference_id: 'charge-1', status: 'PAID' });

    await expect(controller.receive(request, undefined)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    await expect(
      controller.receive(request, 'deadbeef'.repeat(8)),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(charges.settleFromWebhook).not.toHaveBeenCalled();
  });

  it('rejects a malformed (non-object) body with 400 even when authenticated', async () => {
    const charges = {
      webhookEnabled: jest.fn().mockReturnValue(true),
      settleFromWebhook: jest.fn(),
    };
    const controller = new PagSeguroWebhookController(
      charges as never,
      policy(),
    );
    for (const body of ['"texto"', '[1,2]', 'null']) {
      const rawBody = Buffer.from(body, 'utf8');
      await expect(
        controller.receive(
          { body: JSON.parse(body), rawBody },
          pagseguroAuthenticityToken(TOKEN, rawBody),
        ),
      ).rejects.toBeInstanceOf(BadRequestException);
    }
    expect(charges.settleFromWebhook).not.toHaveBeenCalled();
  });
});

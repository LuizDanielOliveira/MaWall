import { ConflictException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MercadoPagoLinkController } from './mercadopago-oauth.controller';
import {
  MercadoPagoLinkError,
  MercadoPagoOAuthService,
} from './mercadopago-oauth.service';

/**
 * O painel da conta de recebimento dizia "o Pix credita a conta abaixo" a
 * partir de `linked` — que so responde "existe credencial ativa". Estes testes
 * fixam as tres correcoes de servidor: a regua da vitrine entra no status; uma
 * conta SUSPENSA recusa o vinculo antes de qualquer escrita; e desvincular uma
 * autorizacao que nunca terminou devolve a filial a "sem conta", nao a
 * "revogada".
 */
describe('MercadoPagoOAuthService: o que o painel afirma', () => {
  const input = { tenantId: 'tenant-1', branchId: 'branch-1' };

  function config(env: Record<string, string>) {
    return {
      get: (key: string, fallback?: string) => env[key] ?? fallback,
    } as unknown as ConfigService;
  }

  function service(
    prisma: Record<string, unknown>,
    env: Record<string, string> = {},
  ) {
    return new MercadoPagoOAuthService(
      prisma as never,
      config({
        MERCADOPAGO_CLIENT_ID: 'id',
        MERCADOPAGO_CLIENT_SECRET: 'segredo',
        MERCADOPAGO_REDIRECT_URI: 'https://exemplo.test/callback',
        ...env,
      }),
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
  }

  const contaAtiva = {
    publicId: 'pub-1',
    status: 'ACTIVE',
    externalAccountRef: '1234567890',
    environment: 'production',
    displayName: null,
    authorizedAt: new Date('2026-08-01T12:00:00Z'),
    credentialExpiresAt: new Date(Date.now() + 90 * 24 * 60 * 60 * 1000),
    revokedAt: null,
    lastErrorCode: null,
    publicKey: 'APP_USR-chave',
  };

  it('storefront diz o que a loja oferece: conta vinculada com Pix desligado na filial e disabled', async () => {
    const prisma = {
      paymentProviderAccount: {
        findFirst: jest.fn().mockResolvedValue(contaAtiva),
      },
      branchSettings: {
        findFirst: jest.fn().mockResolvedValue({
          publicOrderOnlinePixMode: 'DISABLED',
          publicOrderAcceptsOnlineCard: true,
          publicOrderCardMaxInstallments: 3,
          publicOrderCardMinInstallmentCents: 500,
        }),
      },
    };
    const status = await service(prisma, {
      PUBLIC_PIX_ONLINE: 'true',
      PUBLIC_CARD_ONLINE: 'true',
    }).status(input);

    expect(status.linked).toBe(true);
    expect(status.storefront).toEqual({
      pixMode: 'disabled',
      cardOffered: true,
    });
    // Escopo de tenant e filial na leitura das settings.
    expect(prisma.branchSettings.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { tenantId: 'tenant-1', branchId: 'branch-1' },
      }),
    );
  });

  it('storefront: Pix ligado na filial e capability aberta com conta pronta e offered; cartao sem chave publica nao e oferecido', async () => {
    const prisma = {
      paymentProviderAccount: {
        findFirst: jest
          .fn()
          .mockResolvedValue({ ...contaAtiva, publicKey: null }),
      },
      branchSettings: {
        findFirst: jest.fn().mockResolvedValue({
          publicOrderOnlinePixMode: 'OFFERED',
          publicOrderAcceptsOnlineCard: true,
          publicOrderCardMaxInstallments: 3,
          publicOrderCardMinInstallmentCents: 500,
        }),
      },
    };
    const status = await service(prisma, {
      PUBLIC_PIX_ONLINE: 'true',
      PUBLIC_CARD_ONLINE: 'true',
    }).status(input);
    expect(status.cardReady).toBe(false);
    expect(status.storefront).toEqual({
      pixMode: 'offered',
      cardOffered: false,
    });
  });

  it('sem conta, o storefront e fechado dos dois lados — nunca "oferece e da erro depois"', async () => {
    const prisma = {
      paymentProviderAccount: { findFirst: jest.fn().mockResolvedValue(null) },
      branchSettings: {
        findFirst: jest.fn().mockResolvedValue({
          publicOrderOnlinePixMode: 'REQUIRED',
          publicOrderAcceptsOnlineCard: true,
          publicOrderCardMaxInstallments: 3,
          publicOrderCardMinInstallmentCents: 500,
        }),
      },
    };
    const status = await service(prisma, {
      PUBLIC_PIX_ONLINE: 'true',
      PUBLIC_CARD_ONLINE: 'true',
    }).status(input);
    expect(status.state).toBe('NEVER_LINKED');
    expect(status.storefront).toEqual({
      pixMode: 'disabled',
      cardOffered: false,
    });
  });

  it('conta SUSPENSA recusa o vinculo antes de qualquer escrita, com codigo proprio', async () => {
    const upsert = jest.fn();
    const prisma = {
      paymentProviderAccount: {
        findFirst: jest.fn().mockResolvedValue({ status: 'SUSPENDED' }),
        upsert,
      },
    };
    await expect(
      service(prisma).beginLink({ ...input, userId: 'user-1' }),
    ).rejects.toMatchObject({
      name: 'MercadoPagoLinkError',
      reason: 'ACCOUNT_SUSPENDED',
    } satisfies Partial<MercadoPagoLinkError>);
    expect(upsert).not.toHaveBeenCalled();
  });

  it('desvincular uma autorizacao que nunca terminou apaga a linha pendente em vez de gravar REVOKED', async () => {
    const deleteMany = jest.fn().mockResolvedValue({ count: 1 });
    const updateMany = jest.fn();
    await service({
      paymentProviderAccount: { deleteMany, updateMany },
    }).revoke({ ...input, reason: 'OPERATOR:teste' });

    expect(deleteMany).toHaveBeenCalledWith({
      where: {
        tenantId: 'tenant-1',
        branchId: 'branch-1',
        provider: 'mercadopago',
        status: 'PENDING_AUTHORIZATION',
        authorizedAt: null,
        externalAccountRef: null,
      },
    });
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('desvincular uma conta ativa grava REVOKED com o motivo, como antes', async () => {
    const deleteMany = jest.fn().mockResolvedValue({ count: 0 });
    const updateMany = jest.fn().mockResolvedValue({ count: 1 });
    await service({
      paymentProviderAccount: { deleteMany, updateMany },
    }).revoke({ ...input, reason: 'OPERATOR:conta pessoal' });

    expect(updateMany).toHaveBeenCalledTimes(1);
    expect(updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: 'REVOKED',
          credentialRef: null,
          lastErrorCode: 'OPERATOR:conta pessoal',
        }),
      }),
    );
  });
});

/**
 * A recusa da conta suspensa so e traduzida na tela se chegar com o CODIGO
 * (`MERCADOPAGO_ACCOUNT_SUSPENDED`); antes isso era afirmado lendo o texto do
 * controller (payment-account-panel-contract).
 */
describe('MercadoPagoLinkController: a recusa da conta suspensa chega com codigo', () => {
  it('ACCOUNT_SUSPENDED vira 409 MERCADOPAGO_ACCOUNT_SUSPENDED, depois do segundo fator', async () => {
    const oauth = {
      beginLink: jest
        .fn()
        .mockRejectedValue(
          new MercadoPagoLinkError('ACCOUNT_SUSPENDED', 'Vinculo suspenso.'),
        ),
    };
    const stepUp = { require: jest.fn().mockResolvedValue(undefined) };
    const controller = new MercadoPagoLinkController(
      oauth as never,
      stepUp as never,
    );

    const recusa = await controller
      .link(
        { sub: 'user-1', tenantId: 'tenant-1', branchId: 'branch-1' } as never,
        {},
      )
      .catch((error: unknown) => error);

    expect(recusa).toBeInstanceOf(ConflictException);
    expect((recusa as ConflictException).getResponse()).toMatchObject({
      code: 'MERCADOPAGO_ACCOUNT_SUSPENDED',
    });
    expect(stepUp.require).toHaveBeenCalledWith(
      expect.objectContaining({ sub: 'user-1' }),
      'payment.account.link',
    );
  });
});

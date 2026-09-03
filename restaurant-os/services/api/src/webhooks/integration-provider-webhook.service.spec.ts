import { NotFoundException, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { JwtPayload } from '../auth/auth.types';
import { IntegrationAdapterError } from '../integrations/contracts/integration-adapter';
import { signProviderWebhookPayload } from '../partner-api/partner-api.crypto';
import { SecretResolverService } from '../secrets/secret-resolver.service';
import { IntegrationProviderWebhookService } from './integration-provider-webhook.service';

describe('IntegrationProviderWebhookService secret scope', () => {
  const owner = {
    tenantId: 'tenant-a',
    branchId: 'branch-a',
    provider: 'provider-a',
  };
  const revision = {
    adapterVersion: 1,
    executionRevision: 4,
    webhookSignatureVersion: 1,
    webhookSecretRevision: 3,
  };
  const config = new ConfigService({
    NODE_ENV: 'test',
    WEBHOOKS_ENABLED: 'true',
    INTEGRATION_WRITES_ENABLED: 'true',
    INTEGRATION_SYNC_ENABLED: 'true',
    WEBHOOK_SIGNING_TOLERANCE_SECONDS: 300,
    SECRETS_MASTER_KEY: '11'.repeat(32),
    SECRETS_MASTER_KEY_VERSION: 1,
  });
  let secrets: SecretResolverService;

  beforeEach(() => {
    secrets = new SecretResolverService(config);
  });

  /**
   * INT-01 liberado por DECISAO DO DONO em 16/08/2026, SEM certificacao
   * (docs/releases/int01-owner-release-2026-08-16.md): em producao a env passa
   * a decidir. O que continua valendo — e e o que este teste guarda — e que a
   * capacidade DESLIGADA fecha a porta ANTES de qualquer consulta ao banco:
   * uma rota morta nao pode virar sonda de existencia de conexao.
   */
  it.each([
    ['INTEGRATION_WRITES_ENABLED', { INTEGRATION_WRITES_ENABLED: 'false' }],
    ['INTEGRATION_SYNC_ENABLED', { INTEGRATION_SYNC_ENABLED: 'false' }],
    ['WEBHOOKS_ENABLED', { WEBHOOKS_ENABLED: 'false' }],
  ])(
    'some em producao antes de consultar conexao quando falta %s',
    async (_nome, overrides) => {
      const findFirst = jest.fn();
      const productionConfig = new ConfigService({
        NODE_ENV: 'production',
        WEBHOOKS_ENABLED: 'true',
        INTEGRATION_WRITES_ENABLED: 'true',
        INTEGRATION_SYNC_ENABLED: 'true',
        ...overrides,
      });
      const service = new IntegrationProviderWebhookService(
        { integrationConnection: { findFirst } } as never,
        productionConfig,
        {} as never,
        { receiveWebhook: jest.fn() } as never,
        {} as never,
      );

      await expect(service.receive(unsignedRequest())).rejects.toBeInstanceOf(
        NotFoundException,
      );
      expect(findFirst).not.toHaveBeenCalled();
    },
  );

  it('em producao com opt-in cru a rota continua 404 ate INT-01', async () => {
    const findFirst = jest.fn().mockResolvedValue(null);
    const productionConfig = new ConfigService({
      NODE_ENV: 'production',
      WEBHOOKS_ENABLED: 'true',
      INTEGRATION_WRITES_ENABLED: 'true',
      INTEGRATION_SYNC_ENABLED: 'true',
    });
    const service = new IntegrationProviderWebhookService(
      { integrationConnection: { findFirst } } as never,
      productionConfig,
      {} as never,
      { receiveWebhook: jest.fn() } as never,
      {} as never,
    );

    await expect(service.receive(unsignedRequest())).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(findFirst).not.toHaveBeenCalled();
  });

  it('responde 503 quando o banco falha antes de criar qualquer receipt', async () => {
    const findFirst = jest.fn().mockRejectedValue(
      Object.assign(new Error('pool timeout'), {
        code: 'P2024',
      }),
    );
    const service = new IntegrationProviderWebhookService(
      { integrationConnection: { findFirst } } as never,
      config,
      secrets,
      { receiveWebhook: jest.fn() } as never,
      {} as never,
    );

    await expect(service.receive(unsignedRequest())).rejects.toMatchObject({
      status: 503,
    });
  });

  it('accepts a provider secret only in its tenant, branch, provider and revision scope', async () => {
    const secret = 'provider-webhook-secret';
    const secretRef = secrets.sealScoped(secret, owner);
    const rawBody = Buffer.from('{"event":"product.updated"}', 'utf8');
    const timestampSeconds = Math.floor(Date.now() / 1_000);
    const receiveWebhook = jest.fn().mockResolvedValue({ accepted: true });
    const service = serviceWithConnection(
      { ...owner, ...revision, webhookSecretRef: secretRef },
      receiveWebhook,
    );

    await expect(
      service.receive({
        provider: owner.provider,
        publicId: 'connection-public-a',
        providerEventId: 'event-a',
        timestamp: String(timestampSeconds),
        signature: `v1=${signProviderWebhookPayload({
          timestampSeconds,
          provider: owner.provider,
          publicId: 'connection-public-a',
          providerEventId: 'event-a',
          rawBody,
          secret,
        })}`,
        headers: {},
        rawBody,
        body: { event: 'product.updated' },
      }),
    ).resolves.toEqual({ accepted: true });
    expect(receiveWebhook).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: owner.tenantId,
        branchId: owner.branchId,
        verifiedAdapterVersion: revision.adapterVersion,
        verifiedExecutionRevision: revision.executionRevision,
        verifiedWebhookSecretRevision: revision.webhookSecretRevision,
      }),
    );
  });

  it('responde 503 para replay cujo receipt ainda esta em voo', async () => {
    const secret = 'provider-webhook-secret';
    const receiveWebhook = jest.fn().mockResolvedValue({
      duplicate: true,
      inFlight: true,
      receiptId: 'receipt-processing',
    });
    const service = serviceWithConnection(
      {
        ...owner,
        ...revision,
        webhookSecretRef: secrets.sealScoped(secret, owner),
      },
      receiveWebhook,
    );

    await expect(service.receive(signedRequest(secret))).rejects.toMatchObject({
      status: 503,
    });
  });

  it('aceita replay somente quando o receipt anterior esta processado', async () => {
    const secret = 'provider-webhook-secret';
    const processed = {
      duplicate: true,
      inFlight: false,
      receiptId: 'receipt-processed',
    };
    const service = serviceWithConnection(
      {
        ...owner,
        ...revision,
        webhookSecretRef: secrets.sealScoped(secret, owner),
      },
      jest.fn().mockResolvedValue(processed),
    );

    await expect(service.receive(signedRequest(secret))).resolves.toEqual(
      processed,
    );
  });

  it('normaliza timeout de banco da ingestao como 503 para redelivery', async () => {
    const secret = 'provider-webhook-secret';
    const service = serviceWithConnection(
      {
        ...owner,
        ...revision,
        webhookSecretRef: secrets.sealScoped(secret, owner),
      },
      jest
        .fn()
        .mockRejectedValue(
          Object.assign(new Error('transaction timeout'), { code: 'P2024' }),
        ),
    );

    await expect(service.receive(signedRequest(secret))).rejects.toMatchObject({
      status: 503,
    });
  });

  it('rejects a foreign scoped reference before invoking the sync parser', async () => {
    const secretRef = secrets.sealScoped('provider-webhook-secret', owner);
    const receiveWebhook = jest.fn();
    const service = serviceWithConnection(
      {
        ...owner,
        ...revision,
        tenantId: 'tenant-b',
        webhookSecretRef: secretRef,
      },
      receiveWebhook,
    );

    await expect(service.receive(unsignedRequest())).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    expect(receiveWebhook).not.toHaveBeenCalled();
  });

  it('fails closed for legacy unscoped references until explicit rotation', async () => {
    const receiveWebhook = jest.fn();
    const service = serviceWithConnection(
      {
        ...owner,
        ...revision,
        webhookSecretRef: secrets.seal('legacy-secret'),
      },
      receiveWebhook,
    );

    await expect(service.receive(unsignedRequest())).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    expect(receiveWebhook).not.toHaveBeenCalled();
  });

  it('masks a revision race as an invalid signature', async () => {
    const secret = 'provider-webhook-secret';
    const rawBody = Buffer.from('{}', 'utf8');
    const timestampSeconds = Math.floor(Date.now() / 1_000);
    const receiveWebhook = jest
      .fn()
      .mockRejectedValue(
        new IntegrationAdapterError(
          'INTEGRATION_WEBHOOK_REVISION_MISMATCH',
          'rotated',
        ),
      );
    const service = serviceWithConnection(
      {
        ...owner,
        ...revision,
        webhookSecretRef: secrets.sealScoped(secret, owner),
      },
      receiveWebhook,
    );

    await expect(
      service.receive({
        ...unsignedRequest(),
        timestamp: String(timestampSeconds),
        rawBody,
        signature: signProviderWebhookPayload({
          timestampSeconds,
          provider: owner.provider,
          publicId: 'connection-public-a',
          providerEventId: 'event-a',
          rawBody,
          secret,
        }),
      }),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('rotates only the scoped HMAC reference and its own revision', async () => {
    const updatedAt = new Date('2026-07-14T12:00:00.000Z');
    type UpdateInput = {
      where: Record<string, unknown>;
      data: {
        webhookSecretRef: string;
        webhookSignatureVersion: number;
      };
    };
    let recordedUpdate: UpdateInput | undefined;
    const updateMany = jest.fn((input: UpdateInput) => {
      recordedUpdate = input;
      return Promise.resolve({ count: 1 });
    });
    const tx = { integrationConnection: { updateMany } };
    const prisma = {
      integrationConnection: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'connection-a',
          provider: owner.provider,
          updatedAt,
          webhookSecretRevision: 7,
        }),
      },
      $transaction: jest.fn(
        async (operation: (client: typeof tx) => Promise<unknown>) =>
          operation(tx),
      ),
    };
    const audit = { createWithin: jest.fn().mockResolvedValue(undefined) };
    const service = new IntegrationProviderWebhookService(
      prisma as never,
      config,
      secrets,
      {} as never,
      audit as never,
    );
    const user: JwtPayload = {
      sub: 'user-a',
      tenantId: owner.tenantId,
      branchId: owner.branchId,
      email: 'admin@example.com',
    };

    const result = await service.rotateSecret(user, 'connection-public-a');
    const update = recordedUpdate;
    if (!update) throw new Error('integration update was not recorded');

    expect(typeof update.data.webhookSecretRef).toBe('string');
    expect(update.data).toMatchObject({
      webhookSignatureVersion: 1,
    });
    expect(update.where).toMatchObject({ webhookSecretRevision: 7 });
    expect(secrets.isScopedFor(update.data.webhookSecretRef, owner)).toBe(true);
    await expect(
      secrets.resolve(update.data.webhookSecretRef, owner),
    ).resolves.toBe(result.secret);
    expect(result.webhookSecretRevision).toBe(8);
    const [, auditInput] = audit.createWithin.mock.calls[0] as unknown as [
      typeof tx,
      {
        before: { webhookSecretRevision: number };
        after: { webhookSecretRevision: number };
      },
    ];
    expect(auditInput).toMatchObject({
      before: { webhookSecretRevision: 7 },
      after: { webhookSecretRevision: 8 },
    });
  });

  function serviceWithConnection(
    connection: {
      tenantId: string;
      branchId: string;
      provider: string;
      adapterVersion: number;
      executionRevision: number;
      webhookSecretRef: string;
      webhookSignatureVersion: number;
      webhookSecretRevision: number;
    },
    receiveWebhook: jest.Mock,
  ) {
    return new IntegrationProviderWebhookService(
      {
        integrationConnection: {
          findFirst: jest.fn().mockResolvedValue(connection),
        },
      } as never,
      config,
      secrets,
      { receiveWebhook } as never,
      {} as never,
    );
  }

  function signedRequest(secret: string) {
    const rawBody = Buffer.from('{"event":"product.updated"}', 'utf8');
    const timestampSeconds = Math.floor(Date.now() / 1_000);
    return {
      provider: owner.provider,
      publicId: 'connection-public-a',
      providerEventId: 'event-a',
      timestamp: String(timestampSeconds),
      signature: `v1=${signProviderWebhookPayload({
        timestampSeconds,
        provider: owner.provider,
        publicId: 'connection-public-a',
        providerEventId: 'event-a',
        rawBody,
        secret,
      })}`,
      headers: {},
      rawBody,
      body: { event: 'product.updated' },
    };
  }

  function unsignedRequest() {
    return {
      provider: owner.provider,
      publicId: 'connection-public-a',
      providerEventId: 'event-a',
      timestamp: String(Math.floor(Date.now() / 1_000)),
      signature: '0'.repeat(64),
      headers: {},
      rawBody: Buffer.from('{}', 'utf8'),
      body: {},
    };
  }
});

/**
 * INT-IFOOD-001 — a URL UNICA por app resolve a conexao dona pelo
 * `config.merchantId`, e ate 02/09/2026 duas conexoes vivas reivindicando o
 * mesmo merchant eram DESEMPATADAS por `updatedAt desc`. Como o clientSecret
 * do app e o mesmo para todas as lojas dele, a assinatura fechava na primeira
 * candidata e os pedidos de uma loja iam para o tenant que editou por ultimo.
 */
describe('IntegrationProviderWebhookService resolveConnectionsForMerchant', () => {
  const config = new ConfigService({
    NODE_ENV: 'test',
    WEBHOOKS_ENABLED: 'true',
    INTEGRATION_WRITES_ENABLED: 'true',
    INTEGRATION_SYNC_ENABLED: 'true',
  });

  function build(rows: Array<Record<string, unknown>>) {
    const findMany = jest.fn().mockResolvedValue(rows);
    const service = new IntegrationProviderWebhookService(
      { integrationConnection: { findMany } } as never,
      config,
      {} as never,
      { receiveWebhook: jest.fn() } as never,
      {} as never,
    );
    return { service, findMany };
  }

  function connectionRow(overrides: Record<string, unknown> = {}) {
    return {
      id: 'conn-1',
      publicId: 'public-1',
      tenantId: 'tenant-a',
      branchId: 'branch-a',
      provider: 'ifood',
      mode: 'READ_ONLY',
      adapterVersion: 1,
      executionRevision: 1,
      secretRef: 'sealed:1',
      config: { merchantId: 'merchant-x' },
      webhookSecretRef: null,
      webhookSignatureVersion: 1,
      webhookSecretRevision: 0,
      ...overrides,
    };
  }

  it('devolve a unica conexao viva que reivindica o merchant', async () => {
    const { service } = build([connectionRow()]);

    await expect(
      service.resolveConnectionsForMerchant('ifood', 'merchant-x'),
    ).resolves.toHaveLength(1);
  });

  it('RECUSA o evento quando duas conexoes vivas reivindicam o mesmo merchant', async () => {
    // Duas linhas = cadastro quebrado, nao empate: escolher a mais recente
    // entrega os pedidos (nome, telefone e endereco do consumidor) a quem
    // editou por ultimo. A recusa vira 503 no chamador, e 503 preserva o
    // evento porque o iFood reentrega.
    const { service } = build([
      connectionRow({ id: 'conn-1', publicId: 'public-1' }),
      connectionRow({
        id: 'conn-2',
        publicId: 'public-2',
        tenantId: 'tenant-b',
        branchId: 'branch-b',
      }),
    ]);

    await expect(
      service.resolveConnectionsForMerchant('ifood', 'merchant-x'),
    ).rejects.toMatchObject({
      response: { code: 'INTEGRATION_MERCHANT_AMBIGUOUS' },
    });
  });

  it('lista vazia continua sendo lista vazia (merchant sem conexao aqui)', async () => {
    const { service } = build([]);

    await expect(
      service.resolveConnectionsForMerchant('ifood', 'merchant-x'),
    ).resolves.toEqual([]);
  });
});

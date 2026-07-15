import { UnauthorizedException } from '@nestjs/common';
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
    WEBHOOKS_ENABLED: 'true',
    WEBHOOK_SIGNING_TOLERANCE_SECONDS: 300,
    SECRETS_MASTER_KEY: '11'.repeat(32),
    SECRETS_MASTER_KEY_VERSION: 1,
  });
  let secrets: SecretResolverService;

  beforeEach(() => {
    secrets = new SecretResolverService(config);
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

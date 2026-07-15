import { randomBytes } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { JwtPayload } from '../auth/auth.types';
import { AuditLogService } from '../audit/audit.service';
import { PrismaService } from '../database/prisma.service';
import { IntegrationSyncService } from '../integrations/integration-sync.service';
import { verifyProviderWebhookPayloadSignature } from '../partner-api/partner-api.crypto';
import { SecretResolverService } from '../secrets/secret-resolver.service';

@Injectable()
export class IntegrationProviderWebhookService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly secrets: SecretResolverService,
    private readonly sync: IntegrationSyncService,
    private readonly audit: AuditLogService,
  ) {}

  async receive(input: {
    provider: string;
    publicId: string;
    providerEventId: string;
    timestamp: string;
    signature: string;
    headers: Record<string, string>;
    rawBody: Buffer;
    body: unknown;
  }) {
    this.assertEnabled();
    const connection = await this.prisma.integrationConnection.findFirst({
      where: {
        publicId: input.publicId,
        provider: input.provider,
        status: { in: ['ACTIVE', 'DEGRADED'] },
      },
      select: {
        tenantId: true,
        branchId: true,
        provider: true,
        adapterVersion: true,
        executionRevision: true,
        webhookSecretRef: true,
        webhookSignatureVersion: true,
        webhookSecretRevision: true,
      },
    });
    // A mesma resposta cobre conexão inexistente, versão obsoleta e assinatura inválida.
    if (
      !connection ||
      !connection.webhookSecretRef ||
      connection.webhookSignatureVersion !== 1
    ) {
      throw invalidSignature();
    }
    const timestampSeconds = Number(input.timestamp);
    const signature = input.signature.startsWith('v1=')
      ? input.signature.slice(3)
      : input.signature;
    let secret: string;
    try {
      secret = await this.secrets.resolve(connection.webhookSecretRef, {
        tenantId: connection.tenantId,
        branchId: connection.branchId,
        provider: connection.provider,
      });
    } catch {
      throw invalidSignature();
    }
    const valid = verifyProviderWebhookPayloadSignature({
      nowSeconds: Math.floor(Date.now() / 1_000),
      timestampSeconds,
      provider: input.provider,
      publicId: input.publicId,
      providerEventId: input.providerEventId,
      rawBody: input.rawBody,
      secret,
      signature,
      toleranceSeconds: this.config.get<number>(
        'WEBHOOK_SIGNING_TOLERANCE_SECONDS',
        300,
      ),
    });
    if (!valid) throw invalidSignature();

    try {
      return await this.sync.receiveWebhook({
        tenantId: connection.tenantId,
        branchId: connection.branchId,
        publicId: input.publicId,
        providerEventId: input.providerEventId,
        headers: input.headers,
        body: input.body,
        verifiedAdapterVersion: connection.adapterVersion,
        verifiedExecutionRevision: connection.executionRevision,
        verifiedWebhookSecretRevision: connection.webhookSecretRevision,
      });
    } catch (error) {
      if (isRevisionFence(error)) throw invalidSignature();
      throw error;
    }
  }

  async rotateSecret(user: JwtPayload, publicId: string) {
    this.assertEnabled();
    const branchId = user.branchId;
    if (!branchId) throw new BadRequestException('Usuário sem filial ativa');
    const connection = await this.prisma.integrationConnection.findFirst({
      where: {
        publicId,
        tenantId: user.tenantId,
        branchId,
      },
      select: {
        id: true,
        provider: true,
        updatedAt: true,
        webhookSecretRevision: true,
      },
    });
    if (!connection) throw new BadRequestException('Integração não encontrada');
    const secret = randomBytes(32).toString('base64url');
    const webhookSecretRef = this.secrets.sealScoped(secret, {
      tenantId: user.tenantId,
      branchId,
      provider: connection.provider,
    });
    const nextRevision = connection.webhookSecretRevision + 1;
    await this.prisma.$transaction(async (tx) => {
      const updated = await tx.integrationConnection.updateMany({
        where: {
          id: connection.id,
          updatedAt: connection.updatedAt,
          webhookSecretRevision: connection.webhookSecretRevision,
        },
        data: { webhookSecretRef, webhookSignatureVersion: 1 },
      });
      if (updated.count !== 1) {
        throw new ConflictException('Integration changed concurrently');
      }
      await this.audit.createWithin(tx, {
        tenantId: user.tenantId,
        branchId,
        userId: user.sub,
        action: 'integration.webhook_secret_rotated',
        entity: 'IntegrationConnection',
        entityId: connection.id,
        before: { webhookSecretRevision: connection.webhookSecretRevision },
        after: {
          provider: connection.provider,
          signatureVersion: 1,
          webhookSecretRevision: nextRevision,
        },
      });
    });
    return {
      publicId,
      secret,
      signatureVersion: 1,
      webhookSecretRevision: nextRevision,
      displayedOnce: true,
    };
  }

  private assertEnabled() {
    if (this.config.get<string>('WEBHOOKS_ENABLED', 'false') !== 'true') {
      throw new ServiceUnavailableException('Webhooks não habilitados');
    }
  }
}

function isRevisionFence(error: unknown) {
  return (
    error instanceof Error &&
    'code' in error &&
    (error as Error & { code?: string }).code ===
      'INTEGRATION_WEBHOOK_REVISION_MISMATCH'
  );
}

function invalidSignature() {
  return new UnauthorizedException('Assinatura de webhook inválida');
}

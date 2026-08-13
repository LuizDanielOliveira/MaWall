import { randomBytes } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  HttpException,
  Injectable,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { JwtPayload } from '../auth/auth.types';
import { AuditLogService } from '../audit/audit.service';
import { PrismaService } from '../database/prisma.service';
import { LIVE_CONNECTION_STATUSES } from '../integrations/integration-kill-switch';
import { IntegrationSyncService } from '../integrations/integration-sync.service';
import { verifyProviderWebhookPayloadSignature } from '../partner-api/partner-api.crypto';
import { SecretResolverService } from '../secrets/secret-resolver.service';
import { resolveReleaseCapabilitiesFrom } from '../config/release-capabilities';
import { TenantContextService } from '../database/tenant-context.service';

@Injectable()
export class IntegrationProviderWebhookService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly secrets: SecretResolverService,
    private readonly sync: IntegrationSyncService,
    private readonly audit: AuditLogService,
    @Optional()
    private readonly tenantContext: TenantContextService = new TenantContextService(),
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
    let connection: Awaited<
      ReturnType<
        IntegrationProviderWebhookService['resolveConnectionForSignature']
      >
    >;
    try {
      connection = await this.resolveConnectionForSignature(
        input.provider,
        input.publicId,
      );
    } catch {
      // Sem conseguir consultar a conexao, nenhum receipt foi provado. O
      // provedor precisa reenviar; 202/201 ou 401 esconderiam a indisponibilidade.
      throw ingestionUnavailable();
    }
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
      const result = await this.tenantContext.runWithTenantScope(
        {
          tenantId: connection.tenantId,
          branchId: connection.branchId,
          source: 'provider-webhook',
        },
        () =>
          this.sync.receiveWebhook({
            tenantId: connection.tenantId,
            branchId: connection.branchId,
            publicId: input.publicId,
            providerEventId: input.providerEventId,
            headers: input.headers,
            body: input.body,
            verifiedAdapterVersion: connection.adapterVersion,
            verifiedExecutionRevision: connection.executionRevision,
            verifiedWebhookSecretRevision: connection.webhookSecretRevision,
          }),
      );
      // Um receipt PROCESSING tem apenas hash+lease, nao o payload necessario
      // para recuperar de um crash. A redelivery aguarda o owner concluir ou o
      // lease expirar; somente PROCESSED pode receber o ACK definitivo.
      if (isReceiptInFlight(result)) throw ingestionUnavailable();
      return result;
    } catch (error) {
      if (isRevisionFence(error)) throw invalidSignature();
      if (error instanceof HttpException && error.getStatus() < 500) {
        throw error;
      }
      // Timeout/erro de banco ou falha interna antes do commit precisam ser
      // retryable para o provedor. Nao expomos o erro cru na porta publica.
      throw ingestionUnavailable();
    }
  }

  /**
   * Descobre de QUEM e o webhook a partir do `publicId` da URL.
   *
   * E a unica consulta de conexao do sistema que nasce sem `tenantId`, e nao
   * por descuido: webhook de parceiro chega sem sessao, e esta linha e
   * justamente o que resolve o tenant que todo o resto do fluxo passa a usar
   * literalmente. Por isso ela e UMA so, compartilhada com o webhook do iFood
   * (`ifood-partner-webhook.service.ts`) em vez de copiada: uma segunda copia
   * seria uma segunda porta com o mesmo poder, custando a mesma auditoria e
   * abrindo a baseline do gate de escopo de tenant.
   *
   * `status` limitado a ACTIVE/DEGRADED de proposito: conexao em DRAFT ou
   * DISABLED responde igual a conexao inexistente, sem contar ao chamador
   * qual dos dois e.
   */
  resolveConnectionForSignature(provider: string, publicId: string) {
    return this.tenantContext.runWithSystemScope(
      {
        name: 'integration-webhook-lookup',
        owner:
          'IntegrationProviderWebhookService.resolveConnectionForSignature',
        reason: 'Resolver somente o tenant dono do callback de integracao',
      },
      () =>
        this.prisma.integrationConnection.findFirst({
          where: {
            publicId,
            provider,
            // A definicao de "viva" e a do kill switch — a MESMA que o drain e a
            // materializacao consultam. Um webhook aceito aqui com um status que o
            // resto do kernel considera morto seria uma porta com regra propria.
            status: { in: [...LIVE_CONNECTION_STATUSES] },
          },
          select: {
            id: true,
            tenantId: true,
            branchId: true,
            provider: true,
            mode: true,
            adapterVersion: true,
            executionRevision: true,
            secretRef: true,
            config: true,
            webhookSecretRef: true,
            webhookSignatureVersion: true,
            webhookSecretRevision: true,
          },
        }),
    );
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
    const release = resolveReleaseCapabilitiesFrom((key) =>
      this.config.get(key),
    );
    if (
      !release.INTEGRATION_WRITES_ENABLED ||
      this.config.get<string>('WEBHOOKS_ENABLED', 'false') !== 'true'
    ) {
      // Webhook condicional desligado nao confirma que a superficie existe.
      // A recusa acontece antes de resolver conexao, segredo ou parser.
      throw new NotFoundException('Recurso indisponivel');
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

function isReceiptInFlight(value: unknown): boolean {
  return Boolean(
    value &&
    typeof value === 'object' &&
    'inFlight' in value &&
    (value as { inFlight?: unknown }).inFlight === true,
  );
}

function ingestionUnavailable() {
  return new ServiceUnavailableException(
    'Evento nao pode ser confirmado de forma duravel agora.',
  );
}

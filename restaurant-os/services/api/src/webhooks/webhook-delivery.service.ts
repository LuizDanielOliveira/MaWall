import { createHash, randomBytes, randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import type { JwtPayload } from '../auth/auth.types';
import { AuditLogService } from '../audit/audit.service';
import { EntitlementsService } from '../commercial/entitlements.service';
import {
  QuotaExceededException,
  UsageReservationsService,
} from '../commercial/usage-reservations.service';
import { PrismaService } from '../database/prisma.service';
import {
  descendingDateIdWhere,
  type PreparedCursorRequest,
} from '../common/pagination/cursor-page';
import { signPartnerPayload } from '../partner-api/partner-api.crypto';
import { SecretResolverService } from '../secrets/secret-resolver.service';
import type {
  CreateWebhookEndpointDto,
  EnqueueWebhookEventDto,
  ListWebhookDeliveriesQueryDto,
  UpdateWebhookEndpointDto,
} from './dto/webhook-endpoint.dto';
import { WebhookHttpClient } from './webhook-http.client';
import { parseWebhookUrl } from './webhook-url.policy';
import { isPublicWebhookEventType } from './public-webhook-events';
import { resolveReleaseCapabilitiesFrom } from '../config/release-capabilities';

const LOCK_TIMEOUT_MS = 2 * 60_000;

type WebhookSigningState = {
  id: string;
  tenantId: string;
  branchId: string | null;
  secretRef: string;
  signingKeyId: string;
  nextSecretRef: string | null;
  nextSigningKeyId: string | null;
  nextActivatesAt: Date | null;
};

@Injectable()
export class WebhookDeliveryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly secrets: SecretResolverService,
    private readonly http: WebhookHttpClient,
    private readonly audit: AuditLogService,
    private readonly usage: UsageReservationsService,
    private readonly entitlements: EntitlementsService,
  ) {}

  list(user: JwtPayload) {
    return this.prisma.webhookEndpoint.findMany({
      where: {
        tenantId: user.tenantId,
        ...(user.branchId ? { branchId: user.branchId } : {}),
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: {
        id: true,
        applicationId: true,
        branchId: true,
        url: true,
        description: true,
        status: true,
        signingKeyId: true,
        consecutiveFailures: true,
        disabledAt: true,
        createdAt: true,
        updatedAt: true,
        subscriptions: {
          orderBy: { eventType: 'asc' },
          select: {
            id: true,
            eventType: true,
            eventVersion: true,
            isActive: true,
          },
        },
        _count: { select: { deliveries: true } },
      },
    });
  }

  async create(user: JwtPayload, dto: CreateWebhookEndpointDto) {
    this.assertEnabled();
    const unsupported = dto.eventTypes.filter(
      (eventType) => !isPublicWebhookEventType(eventType),
    );
    if (unsupported.length > 0) {
      throw new BadRequestException({
        code: 'WEBHOOK_EVENT_NOT_PUBLIC',
        message: 'A assinatura contém evento interno ou não versionado.',
        unsupported,
      });
    }
    const url = parseWebhookUrl(dto.url).toString();
    const secret = randomBytes(32).toString('base64url');
    const signingKeyId = randomBytes(8).toString('hex');
    const endpointId = randomUUID();
    const endpoint = await this.prisma.$transaction(async (tx) => {
      // Endpoint creation must observe the same locked application state as
      // its insert. Otherwise a concurrent suspension can leave a newly
      // issued signing secret attached to an inactive Partner App.
      const application = await lockActiveWebhookApplication(
        tx,
        user,
        dto.applicationId,
      );
      await this.assertEndpointQuota(tx, user.tenantId);
      const secretRef = this.secrets.sealScoped(
        secret,
        webhookSecretScope({
          tenantId: application.tenantId,
          branchId: application.branchId,
          endpointId,
        }),
      );
      await tx.webhookEndpoint.create({
        data: {
          id: endpointId,
          tenantId: application.tenantId,
          branchId: application.branchId,
          applicationId: application.id,
          url,
          description: dto.description?.trim() || null,
          secretRef,
          signingKeyId,
          createdBy: user.sub,
        },
        select: { id: true },
      });
      await tx.webhookSubscription.createMany({
        data: [...new Set(dto.eventTypes)].map((eventType) => ({
          tenantId: application.tenantId,
          endpointId,
          eventType,
        })),
      });
      const created = await tx.webhookEndpoint.findUniqueOrThrow({
        where: { id: endpointId },
        select: {
          id: true,
          applicationId: true,
          branchId: true,
          url: true,
          status: true,
          signingKeyId: true,
          createdAt: true,
          subscriptions: {
            select: { eventType: true, eventVersion: true },
          },
        },
      });
      await this.audit.createWithin(tx, {
        tenantId: user.tenantId,
        branchId: application.branchId,
        userId: user.sub,
        action: 'webhook_endpoint.created',
        entity: 'WebhookEndpoint',
        entityId: created.id,
        after: {
          ...auditSafeUrl(created.url),
          signingKeyId,
          eventTypes: dto.eventTypes,
        },
      });
      return created;
    });
    return { ...endpoint, secret, displayedOnce: true };
  }

  async listDeliveries(
    user: JwtPayload,
    endpointId: string,
    query: ListWebhookDeliveriesQueryDto,
  ) {
    await this.requireScopedEndpoint(user, endpointId);
    return this.prisma.webhookDelivery.findMany({
      where: {
        tenantId: user.tenantId,
        endpointId,
        ...(user.branchId ? { branchId: user.branchId } : {}),
        ...(query.status ? { status: query.status } : {}),
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: Math.min(Math.max(query.limit ?? 50, 1), 100),
      select: {
        id: true,
        branchId: true,
        eventId: true,
        eventType: true,
        eventVersion: true,
        status: true,
        attempts: true,
        availableAt: true,
        responseStatus: true,
        lastErrorCode: true,
        deliveredAt: true,
        createdAt: true,
        updatedAt: true,
      },
    });
  }

  async listDeliveriesPage(
    user: JwtPayload,
    endpointId: string,
    query: ListWebhookDeliveriesQueryDto,
    request: PreparedCursorRequest,
  ) {
    await this.requireScopedEndpoint(user, endpointId);
    return this.prisma.webhookDelivery.findMany({
      where: {
        tenantId: user.tenantId,
        endpointId,
        ...(user.branchId ? { branchId: user.branchId } : {}),
        ...(query.status ? { status: query.status } : {}),
        ...descendingDateIdWhere('createdAt', request),
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: request.limit + 1,
      select: {
        id: true,
        branchId: true,
        eventId: true,
        eventType: true,
        eventVersion: true,
        status: true,
        attempts: true,
        availableAt: true,
        responseStatus: true,
        lastErrorCode: true,
        deliveredAt: true,
        createdAt: true,
        updatedAt: true,
      },
    });
  }

  async update(
    user: JwtPayload,
    endpointId: string,
    dto: UpdateWebhookEndpointDto,
  ) {
    this.assertEnabled();
    if (dto.status === undefined && dto.description === undefined) {
      throw new BadRequestException('Nenhuma alteracao foi informada.');
    }
    return this.prisma.$transaction(async (tx) => {
      const current = await tx.webhookEndpoint.findFirst({
        where: this.endpointScope(user, endpointId),
        select: {
          id: true,
          status: true,
          description: true,
          disabledAt: true,
          updatedAt: true,
        },
      });
      if (!current) throw new NotFoundException('Endpoint nao encontrado');

      if (
        current.status === 'DISABLED' &&
        dto.status !== undefined &&
        dto.status !== 'DISABLED'
      ) {
        await this.assertEndpointQuota(tx, user.tenantId, current.id);
      }

      const changed = await tx.webhookEndpoint.updateMany({
        where: {
          id: current.id,
          tenantId: user.tenantId,
          updatedAt: current.updatedAt,
        },
        data: {
          ...(dto.status
            ? {
                status: dto.status,
                disabledAt: dto.status === 'ACTIVE' ? null : new Date(),
              }
            : {}),
          ...(dto.description !== undefined
            ? { description: dto.description.trim() || null }
            : {}),
        },
      });
      if (changed.count !== 1) {
        throw new ConflictException({
          code: 'WEBHOOK_ENDPOINT_UPDATE_CONFLICT',
          message: 'O endpoint mudou durante a alteracao. Tente novamente.',
        });
      }
      const next = await tx.webhookEndpoint.findUniqueOrThrow({
        where: { id: current.id },
        select: {
          id: true,
          applicationId: true,
          branchId: true,
          url: true,
          description: true,
          status: true,
          signingKeyId: true,
          consecutiveFailures: true,
          disabledAt: true,
          createdAt: true,
          updatedAt: true,
        },
      });
      await this.audit.createWithin(tx, {
        tenantId: user.tenantId,
        branchId: next.branchId,
        userId: user.sub,
        action: 'webhook_endpoint.updated',
        entity: 'WebhookEndpoint',
        entityId: next.id,
        before: {
          status: current.status,
          description: current.description,
          disabledAt: current.disabledAt?.toISOString() ?? null,
        },
        after: {
          status: next.status,
          description: next.description,
          disabledAt: next.disabledAt?.toISOString() ?? null,
        },
      });
      return next;
    });
  }

  async rotateSigningSecret(user: JwtPayload, endpointId: string) {
    this.assertEnabled();
    const secret = randomBytes(32).toString('base64url');
    const signingKeyId = randomBytes(8).toString('hex');
    const rotatedAt = new Date();
    const nextActivatesAt = new Date(
      rotatedAt.getTime() +
        this.config.get<number>('WEBHOOK_KEY_ROTATION_GRACE_SECONDS', 600) *
          1_000,
    );
    const result = await this.prisma.$transaction(async (tx) => {
      const locked = await this.lockSigningState(tx, {
        tenantId: user.tenantId,
        branchId: user.branchId,
        endpointId,
      });
      if (!locked) throw new NotFoundException('Endpoint nao encontrado');

      const current = await this.promoteSigningStateWithin(
        tx,
        locked,
        rotatedAt,
        user.sub,
      );
      const pending = pendingSigningMaterial(current);
      if (pending) {
        throw new ConflictException({
          code: 'WEBHOOK_SECRET_ROTATION_PENDING',
          message:
            'Ja existe uma rotacao de segredo pendente para este endpoint.',
          signingKeyId: pending.signingKeyId,
          activatesAt: pending.activatesAt,
        });
      }

      await tx.webhookEndpoint.update({
        where: { id: current.id },
        data: {
          nextSecretRef: this.secrets.sealScoped(
            secret,
            webhookSecretScope({
              tenantId: current.tenantId,
              branchId: current.branchId,
              endpointId: current.id,
            }),
          ),
          nextSigningKeyId: signingKeyId,
          nextActivatesAt,
        },
      });
      await this.audit.createWithin(tx, {
        tenantId: user.tenantId,
        branchId: current.branchId,
        userId: user.sub,
        action: 'webhook_endpoint.signing_secret_rotated',
        entity: 'WebhookEndpoint',
        entityId: current.id,
        before: { signingKeyId: current.signingKeyId },
        after: {
          signingKeyId,
          activatesAt: nextActivatesAt.toISOString(),
        },
      });
      return {
        id: current.id,
        signingKeyId,
        previousSigningKeyId: current.signingKeyId,
        previousKeyValidUntil: nextActivatesAt,
      };
    });
    return { ...result, secret, displayedOnce: true };
  }

  async enqueue(input: EnqueueWebhookEventDto) {
    if (!this.enabled()) return { scheduled: 0, disabled: true };
    const subscriptions = await this.prisma.webhookSubscription.findMany({
      where: {
        tenantId: input.tenantId,
        eventType: input.eventType,
        eventVersion: input.eventVersion,
        isActive: true,
        endpoint: {
          status: 'ACTIVE',
          application: { status: 'ACTIVE' },
          OR: [
            { branchId: null },
            ...(input.branchId ? [{ branchId: input.branchId }] : []),
          ],
        },
      },
      select: {
        id: true,
        endpointId: true,
        endpoint: { select: { branchId: true } },
      },
      orderBy: [{ endpointId: 'asc' }, { id: 'asc' }],
    });
    const metric = 'webhooks.deliveries.monthly';
    const reservationKey = `webhook-event:${input.eventId}`;
    const existingBefore = await this.prisma.webhookDelivery.count({
      where: { tenantId: input.tenantId, eventId: input.eventId },
    });
    // Em replay, a quantidade já materializada é a verdade. Assinaturas podem
    // ter mudado desde a primeira tentativa e não podem alterar a cobrança do
    // mesmo eventId.
    const intendedQuantity =
      existingBefore > 0 ? existingBefore : subscriptions.length;
    if (intendedQuantity === 0) return { scheduled: 0 };

    let durableCount = 0;
    try {
      await this.usage.reserveForCurrentPeriod({
        tenantId: input.tenantId,
        branchId: input.branchId,
        metric,
        reservationKey,
        quantity: intendedQuantity,
        expiresAt: new Date(Date.now() + 5 * 60_000),
      });
      const outcome = await this.prisma.$transaction(async (tx) => {
        await tx.$queryRaw`
          SELECT pg_advisory_xact_lock(
            hashtextextended(${`webhook-fanout:${input.tenantId}:${input.eventId}`}, 0)
          ) IS NULL AS "locked"
        `;
        const existing = await tx.webhookDelivery.count({
          where: { tenantId: input.tenantId, eventId: input.eventId },
        });
        if (existing > 0) return { created: 0, total: existing };
        if (subscriptions.length === 0) return { created: 0, total: 0 };

        const created = await tx.webhookDelivery.createMany({
          data: subscriptions.map((subscription) => ({
            tenantId: input.tenantId,
            branchId: subscription.endpoint.branchId ?? input.branchId ?? null,
            endpointId: subscription.endpointId,
            subscriptionId: subscription.id,
            eventId: input.eventId,
            eventType: input.eventType,
            eventVersion: input.eventVersion,
            payload: toJson(input.payload),
          })),
          skipDuplicates: true,
        });
        const total = await tx.webhookDelivery.count({
          where: { tenantId: input.tenantId, eventId: input.eventId },
        });
        return { created: created.count, total };
      });
      durableCount = outcome.total;
      if (outcome.total === 0) {
        await this.usage.release(input.tenantId, metric, reservationKey);
        return { scheduled: 0 };
      }
      await this.usage.finalize(
        input.tenantId,
        metric,
        reservationKey,
        outcome.total,
      );
      return {
        scheduled: outcome.created,
        ...(outcome.created === 0 ? { duplicate: true } : {}),
      };
    } catch (error) {
      if (error instanceof QuotaExceededException) {
        // O evento operacional permanece no outbox/event store. A supressao
        // comercial precisa ser duravel e pesquisavel, sem persistir payload.
        await this.recordQuotaSuppression(
          input,
          metric,
          intendedQuantity,
          error,
        );
        return { scheduled: 0, quotaExceeded: true };
      }
      // Se as entregas já foram confirmadas, a reserva deve permanecer ativa
      // para que o replay finalize a cobrança. Liberá-la aqui criaria uma
      // janela de subcontagem após crash entre createMany e finalize.
      if (durableCount === 0) {
        await this.usage.release(input.tenantId, metric, reservationKey);
      }
      throw error;
    }
  }

  async processDue(
    workerId = `webhook-${process.pid}-${randomUUID()}`,
    limit = 25,
  ) {
    if (!this.enabled()) return { claimed: 0, delivered: 0, failed: 0 };
    const safeLimit = Math.min(Math.max(limit, 1), 100);
    const candidateLimit = Math.min(safeLimit * 4, 400);
    const staleBefore = new Date(Date.now() - LOCK_TIMEOUT_MS);
    const ids = await this.prisma.$transaction(async (tx) => {
      const statementTimeoutMs = this.config.get<number>(
        'WEBHOOK_CLAIM_STATEMENT_TIMEOUT_MS',
        2_000,
      );
      await tx.$queryRaw`
        SELECT set_config('statement_timeout', ${String(statementTimeoutMs)}, true)
      `;
      const rows = await tx.$queryRaw<Array<{ id: string }>>`
        WITH active_tenants AS MATERIALIZED (
          SELECT DISTINCT endpoint."tenantId"
          FROM "WebhookEndpoint" AS endpoint
          INNER JOIN "PartnerApplication" AS application
            ON application."id" = endpoint."applicationId"
           AND application."tenantId" = endpoint."tenantId"
          WHERE endpoint."status" = 'ACTIVE'
            AND application."status" = 'ACTIVE'
        ),
        bounded_candidates AS MATERIALIZED (
          SELECT candidate.*
          FROM active_tenants AS tenant
          CROSS JOIN LATERAL (
            SELECT
              delivery."id",
              delivery."tenantId",
              delivery."availableAt",
              delivery."createdAt"
            FROM "WebhookDelivery" AS delivery
            INNER JOIN "WebhookEndpoint" AS endpoint
              ON endpoint."id" = delivery."endpointId"
             AND endpoint."tenantId" = delivery."tenantId"
            INNER JOIN "PartnerApplication" AS application
              ON application."id" = endpoint."applicationId"
             AND application."tenantId" = endpoint."tenantId"
            WHERE delivery."tenantId" = tenant."tenantId"
              AND (
                (delivery."status" IN ('PENDING', 'FAILED') AND delivery."availableAt" <= NOW())
                OR (delivery."status" = 'PROCESSING' AND delivery."lockedAt" < ${staleBefore})
              )
              AND endpoint."status" = 'ACTIVE'
              AND application."status" = 'ACTIVE'
            ORDER BY delivery."availableAt" ASC, delivery."createdAt" ASC,
                     delivery."id" ASC
            LIMIT ${candidateLimit}
          ) AS candidate
        ),
        ranked AS (
          SELECT
            candidate."id",
            candidate."availableAt",
            candidate."createdAt",
            ROW_NUMBER() OVER (
              PARTITION BY candidate."tenantId"
              ORDER BY candidate."availableAt" ASC, candidate."createdAt" ASC,
                       candidate."id" ASC
            ) AS "tenantRank"
          FROM bounded_candidates AS candidate
        )
        SELECT delivery."id"
        FROM ranked
        INNER JOIN "WebhookDelivery" AS delivery ON delivery."id" = ranked."id"
        ORDER BY ranked."tenantRank" ASC, ranked."availableAt" ASC,
                 ranked."createdAt" ASC, ranked."id" ASC
        LIMIT ${safeLimit}
        FOR UPDATE OF delivery SKIP LOCKED
      `;
      if (!rows.length) return [];
      const claimedIds = rows.map((row) => row.id);
      await tx.webhookDelivery.updateMany({
        where: { id: { in: claimedIds } },
        data: {
          status: 'PROCESSING',
          lockedAt: new Date(),
          lockedBy: workerId,
          attempts: { increment: 1 },
        },
      });
      return claimedIds;
    });
    if (!ids.length) return { claimed: 0, delivered: 0, failed: 0 };

    const deliveries = await this.prisma.webhookDelivery.findMany({
      where: { id: { in: ids }, lockedBy: workerId, status: 'PROCESSING' },
      include: { endpoint: true },
      orderBy: [{ availableAt: 'asc' }, { id: 'asc' }],
    });
    const results = await Promise.allSettled(
      deliveries.map((delivery) => this.deliver(workerId, delivery)),
    );
    const delivered = results.filter(
      (result) => result.status === 'fulfilled' && result.value,
    ).length;
    return {
      claimed: deliveries.length,
      delivered,
      failed: deliveries.length - delivered,
    };
  }

  async replay(user: JwtPayload, deliveryId: string) {
    this.assertEnabled();
    return this.prisma.$transaction(async (tx) => {
      const delivery = await tx.webhookDelivery.findFirst({
        where: {
          id: deliveryId,
          tenantId: user.tenantId,
          ...(user.branchId ? { branchId: user.branchId } : {}),
        },
        select: {
          id: true,
          branchId: true,
          endpointId: true,
          status: true,
          endpoint: {
            select: {
              status: true,
              application: { select: { status: true } },
            },
          },
        },
      });
      if (!delivery) throw new NotFoundException('Entrega não encontrada');
      if (
        delivery.endpoint.status !== 'ACTIVE' ||
        delivery.endpoint.application.status !== 'ACTIVE'
      ) {
        throw new ConflictException({
          code: 'WEBHOOK_ENDPOINT_NOT_ACTIVE',
          message:
            'Reative o endpoint e a aplicacao antes de reenviar a entrega.',
        });
      }
      if (delivery.status === 'PROCESSING') {
        throw new ConflictException({
          code: 'WEBHOOK_DELIVERY_IN_PROGRESS',
          message: 'A entrega ainda está em processamento.',
        });
      }
      const replayed = await tx.webhookDelivery.updateMany({
        where: { id: delivery.id, status: delivery.status },
        data: {
          status: 'PENDING',
          attempts: 0,
          availableAt: new Date(),
          lockedAt: null,
          lockedBy: null,
          responseStatus: null,
          lastErrorCode: null,
          deliveredAt: null,
        },
      });
      if (replayed.count !== 1) {
        throw new ConflictException({
          code: 'WEBHOOK_REPLAY_CONFLICT',
          message: 'A entrega mudou durante o replay. Tente novamente.',
        });
      }
      await this.audit.createWithin(tx, {
        tenantId: user.tenantId,
        branchId: delivery.branchId,
        userId: user.sub,
        action: 'webhook_delivery.replayed',
        entity: 'WebhookDelivery',
        entityId: delivery.id,
        before: { status: delivery.status },
        after: { status: 'PENDING' },
      });
      return { id: delivery.id, status: 'PENDING' as const };
    });
  }

  private async deliver(
    workerId: string,
    delivery: Prisma.WebhookDeliveryGetPayload<{ include: { endpoint: true } }>,
  ) {
    const endpointActive = await this.prisma.webhookEndpoint.count({
      where: {
        id: delivery.endpointId,
        tenantId: delivery.tenantId,
        status: 'ACTIVE',
        application: { status: 'ACTIVE' },
      },
    });
    if (endpointActive !== 1) {
      await this.prisma.webhookDelivery.updateMany({
        where: { id: delivery.id, lockedBy: workerId, status: 'PROCESSING' },
        data: {
          status: 'PENDING',
          attempts: { decrement: 1 },
          availableAt: new Date(Date.now() + 5 * 60_000),
          lockedAt: null,
          lockedBy: null,
          lastErrorCode: 'ENDPOINT_NOT_ACTIVE',
        },
      });
      return false;
    }
    const envelope = {
      id: delivery.eventId,
      type: delivery.eventType,
      version: delivery.eventVersion,
      occurredAt: delivery.createdAt.toISOString(),
      data: delivery.payload,
    };
    const body = JSON.stringify(envelope);
    const timestamp = Math.floor(Date.now() / 1_000);
    try {
      const signing = await this.signingMaterialForDelivery(delivery);
      const secret = await this.secrets.resolve(
        signing.secretRef,
        webhookSecretScope({
          tenantId: delivery.endpoint.tenantId,
          branchId: delivery.endpoint.branchId,
          endpointId: delivery.endpoint.id,
        }),
      );
      const signature = signPartnerPayload(timestamp, body, secret);
      const responseStatus = await this.http.post({
        tenantId: delivery.tenantId,
        url: delivery.endpoint.url,
        body,
        headers: {
          'x-restaurant-os-delivery-id': delivery.id,
          'x-restaurant-os-event': delivery.eventType,
          'x-restaurant-os-key-id': signing.signingKeyId,
          'x-restaurant-os-timestamp': String(timestamp),
          'x-restaurant-os-signature': `v1=${signature}`,
        },
      });
      if (responseStatus < 200 || responseStatus >= 300) {
        throw new WebhookHttpStatusError(responseStatus);
      }
      await this.prisma.$transaction(async (tx) => {
        const updated = await tx.webhookDelivery.updateMany({
          where: { id: delivery.id, lockedBy: workerId, status: 'PROCESSING' },
          data: {
            status: 'DELIVERED',
            responseStatus,
            deliveredAt: new Date(),
            lockedAt: null,
            lockedBy: null,
            lastErrorCode: null,
          },
        });
        if (updated.count === 1) {
          await tx.webhookEndpoint.update({
            where: { id: delivery.endpointId },
            data: { consecutiveFailures: 0 },
          });
        }
      });
      return true;
    } catch (error) {
      const maxAttempts = this.config.get<number>('WEBHOOK_MAX_ATTEMPTS', 8);
      const terminal = delivery.attempts >= maxAttempts;
      const responseStatus =
        error instanceof WebhookHttpStatusError ? error.status : null;
      await this.prisma.$transaction(async (tx) => {
        const updated = await tx.webhookDelivery.updateMany({
          where: { id: delivery.id, lockedBy: workerId, status: 'PROCESSING' },
          data: {
            status: terminal ? 'DEAD_LETTER' : 'FAILED',
            responseStatus,
            lastErrorCode: errorCode(error),
            availableAt: terminal
              ? delivery.availableAt
              : new Date(
                  Date.now() + retryDelayMs(delivery.id, delivery.attempts),
                ),
            lockedAt: null,
            lockedBy: null,
          },
        });
        if (updated.count !== 1) return;
        const endpoint = await tx.webhookEndpoint.update({
          where: { id: delivery.endpointId },
          data: { consecutiveFailures: { increment: 1 } },
          select: { consecutiveFailures: true, status: true },
        });
        if (
          terminal &&
          endpoint.consecutiveFailures >= 20 &&
          endpoint.status === 'ACTIVE'
        ) {
          await tx.webhookEndpoint.updateMany({
            where: { id: delivery.endpointId, status: 'ACTIVE' },
            data: { status: 'PAUSED', disabledAt: new Date() },
          });
        }
      });
      return false;
    }
  }

  private async signingMaterialForDelivery(
    delivery: Prisma.WebhookDeliveryGetPayload<{
      include: { endpoint: true };
    }>,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const locked = await this.lockSigningState(tx, {
        tenantId: delivery.tenantId,
        endpointId: delivery.endpointId,
      });
      if (!locked) throw new Error('WEBHOOK_ENDPOINT_NOT_FOUND');
      const current = await this.promoteSigningStateWithin(
        tx,
        locked,
        new Date(),
      );
      return {
        secretRef: current.secretRef,
        signingKeyId: current.signingKeyId,
      };
    });
  }

  private async lockSigningState(
    tx: Prisma.TransactionClient,
    input: {
      tenantId: string;
      branchId?: string | null;
      endpointId: string;
    },
  ): Promise<WebhookSigningState | null> {
    const branchScope = input.branchId
      ? Prisma.sql`AND endpoint."branchId" = ${input.branchId}`
      : Prisma.sql``;
    const rows = await tx.$queryRaw<WebhookSigningState[]>(Prisma.sql`
      SELECT endpoint."id",
             endpoint."tenantId",
             endpoint."branchId",
             endpoint."secretRef",
             endpoint."signingKeyId",
             endpoint."nextSecretRef",
             endpoint."nextSigningKeyId",
             endpoint."nextActivatesAt"
      FROM "WebhookEndpoint" AS endpoint
      WHERE endpoint."id" = ${input.endpointId}
        AND endpoint."tenantId" = ${input.tenantId}
        ${branchScope}
      FOR UPDATE
    `);
    return rows[0] ?? null;
  }

  private async promoteSigningStateWithin(
    tx: Prisma.TransactionClient,
    state: WebhookSigningState,
    now: Date,
    userId?: string,
  ): Promise<WebhookSigningState> {
    const pending = pendingSigningMaterial(state);
    if (!pending || pending.activatesAt.getTime() > now.getTime()) return state;

    await tx.webhookEndpoint.update({
      where: { id: state.id },
      data: {
        secretRef: pending.secretRef,
        signingKeyId: pending.signingKeyId,
        nextSecretRef: null,
        nextSigningKeyId: null,
        nextActivatesAt: null,
      },
    });
    await this.audit.createWithin(tx, {
      tenantId: state.tenantId,
      branchId: state.branchId,
      userId,
      action: 'webhook_endpoint.signing_secret_activated',
      entity: 'WebhookEndpoint',
      entityId: state.id,
      before: { signingKeyId: state.signingKeyId },
      after: {
        signingKeyId: pending.signingKeyId,
        scheduledAt: pending.activatesAt.toISOString(),
        activatedAt: now.toISOString(),
      },
    });
    return {
      ...state,
      secretRef: pending.secretRef,
      signingKeyId: pending.signingKeyId,
      nextSecretRef: null,
      nextSigningKeyId: null,
      nextActivatesAt: null,
    };
  }

  private enabled() {
    return (
      resolveReleaseCapabilitiesFrom((key) => this.config.get(key))
        .INTEGRATION_WRITES_ENABLED &&
      this.config.get<string>('WEBHOOKS_ENABLED', 'false') === 'true'
    );
  }

  private assertEnabled() {
    if (!this.enabled()) {
      throw new ServiceUnavailableException('Webhooks não habilitados');
    }
  }

  private endpointScope(user: JwtPayload, endpointId: string) {
    return {
      id: endpointId,
      tenantId: user.tenantId,
      ...(user.branchId ? { branchId: user.branchId } : {}),
    };
  }

  private async requireScopedEndpoint(user: JwtPayload, endpointId: string) {
    const endpoint = await this.prisma.webhookEndpoint.findFirst({
      where: this.endpointScope(user, endpointId),
      select: { id: true },
    });
    if (!endpoint) throw new NotFoundException('Endpoint não encontrado');
    return endpoint;
  }

  private async assertEndpointQuota(
    tx: Prisma.TransactionClient,
    tenantId: string,
    excludeId?: string,
  ) {
    await tx.$queryRaw`
      SELECT pg_advisory_xact_lock(
        hashtextextended(${`commercial:${tenantId}:webhook-endpoints`}, 0)
      ) IS NULL AS "locked"
    `;
    const capability = await this.entitlements.assertEnabledWithin(
      tx,
      tenantId,
      'webhooks.endpoints.max',
    );
    const consumed = await tx.webhookEndpoint.count({
      where: {
        tenantId,
        status: { not: 'DISABLED' },
        ...(excludeId ? { id: { not: excludeId } } : {}),
      },
    });
    if (capability.limit !== null && consumed >= capability.limit) {
      throw new ConflictException({
        code: 'WEBHOOK_ENDPOINT_QUOTA_EXCEEDED',
        message: 'A cota de endpoints de webhook foi atingida.',
        limit: capability.limit,
        consumed,
      });
    }
  }

  private async recordQuotaSuppression(
    input: EnqueueWebhookEventDto,
    metric: string,
    intendedQuantity: number,
    error: QuotaExceededException,
  ) {
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`
        SELECT pg_advisory_xact_lock(
          hashtextextended(${`webhook-quota:${input.tenantId}:${input.eventId}`}, 0)
        ) IS NULL AS "locked"
      `;
      const existing = await tx.auditLog.findFirst({
        where: {
          tenantId: input.tenantId,
          action: 'webhook_delivery.quota_suppressed',
          entity: 'DomainEvent',
          entityId: input.eventId,
        },
        select: { id: true },
      });
      if (existing) return;
      await this.audit.createWithin(tx, {
        tenantId: input.tenantId,
        branchId: input.branchId,
        action: 'webhook_delivery.quota_suppressed',
        entity: 'DomainEvent',
        entityId: input.eventId,
        metadata: {
          metric,
          eventType: input.eventType,
          eventVersion: input.eventVersion,
          intendedQuantity,
          limit: error.decision.limit,
          consumed: error.decision.consumed,
          reserved: error.decision.reserved,
        },
      });
    });
  }
}

async function lockActiveWebhookApplication(
  tx: Prisma.TransactionClient,
  user: Pick<JwtPayload, 'tenantId' | 'branchId'>,
  applicationId: string,
) {
  const rows = await tx.$queryRaw<
    Array<{ id: string; tenantId: string; branchId: string | null }>
  >(Prisma.sql`
    SELECT application."id", application."tenantId", application."branchId"
    FROM "PartnerApplication" AS application
    WHERE application."id" = ${applicationId}
      AND application."tenantId" = ${user.tenantId}
      AND application."status" = 'ACTIVE'
    FOR UPDATE
  `);
  const application = rows[0];
  if (
    !application ||
    (user.branchId && application.branchId !== user.branchId)
  ) {
    throw new BadRequestException('Aplicacao invalida');
  }
  return application;
}

export function webhookSecretScope(input: {
  tenantId: string;
  branchId: string | null;
  endpointId: string;
}) {
  return {
    tenantId: input.tenantId,
    branchId: input.branchId ?? 'tenant-wide',
    provider: `partner-webhook:${input.endpointId}`,
  };
}

function pendingSigningMaterial(state: WebhookSigningState) {
  const values = [
    state.nextSecretRef,
    state.nextSigningKeyId,
    state.nextActivatesAt,
  ];
  const present = values.filter((value) => value !== null).length;
  if (present === 0) return null;
  if (
    present !== values.length ||
    !state.nextSecretRef ||
    !state.nextSigningKeyId ||
    !state.nextActivatesAt
  ) {
    throw new Error('WEBHOOK_SIGNING_STATE_INVALID');
  }
  return {
    secretRef: state.nextSecretRef,
    signingKeyId: state.nextSigningKeyId,
    activatesAt: state.nextActivatesAt,
  };
}

class WebhookHttpStatusError extends Error {
  constructor(readonly status: number) {
    super(`WEBHOOK_HTTP_${status}`);
  }
}

function retryDelayMs(id: string, attempts: number) {
  const base = Math.min(
    24 * 60 * 60_000,
    30_000 * 2 ** Math.min(attempts - 1, 11),
  );
  const jitter =
    [...id].reduce((sum, character) => sum + character.charCodeAt(0), 0) %
    10_000;
  return base + jitter;
}

function errorCode(error: unknown) {
  if (error instanceof WebhookHttpStatusError) return `HTTP_${error.status}`;
  if (error instanceof Error && /^WEBHOOK_[A-Z0-9_]+$/.test(error.message)) {
    return error.message.slice(0, 120);
  }
  return 'DELIVERY_FAILED';
}

function toJson(value: unknown): Prisma.InputJsonValue {
  return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
}

export function auditSafeUrl(value: string) {
  const url = new URL(value);
  return {
    urlOrigin: url.origin,
    // Webhook vendors commonly encode an authentication token in the path.
    // Keep only structural metadata plus a fingerprint in the immutable audit
    // trail; the operational endpoint remains available in its scoped table.
    urlPathSegments: url.pathname.split('/').filter(Boolean).length,
    urlHasQuery: url.search.length > 0,
    urlFingerprint: createHash('sha256')
      .update(value, 'utf8')
      .digest('hex')
      .slice(0, 16),
  };
}

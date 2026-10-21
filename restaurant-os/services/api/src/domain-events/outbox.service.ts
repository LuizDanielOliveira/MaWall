import {
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { OutboxEventStatus, Prisma } from '@prisma/client';
import { createHash, randomUUID } from 'node:crypto';
import { shouldRunOutboxRelay, shouldUseKafka } from '../config/runtime-flags';
import { PrismaService } from '../database/prisma.service';
import type { PublishableOutboxEvent } from './domain-events.types';
import {
  INTEGRATION_EVENT_PUBLISHER,
  type IntegrationEventPublisher,
} from './integration-event-publisher';
import { executeOutboxDatabaseTransaction } from './outbox-database-execution';
import { IntegrationEventEffectsRegistry } from './integration-event-effects.registry';
import {
  OutboxPublishedObserver,
  type PublishedDomainEvent,
} from './outbox-published.observer';

@Injectable()
export class OutboxService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(OutboxService.name);
  private readonly workerId = `relay-${randomUUID()}`;
  private timer: NodeJS.Timeout | null = null;
  private quarantineHeartbeatTimer: NodeJS.Timeout | null = null;
  private quarantineHeartbeatInFlight: Promise<void> | null = null;
  private running = false;
  private publisherQuarantined = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly configService: ConfigService,
    @Inject(INTEGRATION_EVENT_PUBLISHER)
    private readonly publisher: IntegrationEventPublisher,
    @Optional()
    private readonly effects?: IntegrationEventEffectsRegistry,
    @Optional()
    private readonly publishedObserver?: OutboxPublishedObserver,
  ) {}

  onModuleInit() {
    const enabled = shouldRunOutboxRelay(this.configService);

    if (!enabled) {
      if (
        this.configService.get<string>('OUTBOX_RELAY_ENABLED', 'auto') ===
          'true' &&
        !shouldUseKafka(this.configService)
      ) {
        this.logger.warn(
          'Outbox relay requested, but Kafka is not configured. Events will remain pending in the database.',
        );
      }
      return;
    }

    const intervalMs = this.configService.get<number>(
      'OUTBOX_RELAY_INTERVAL_MS',
      1000,
    );

    this.timer = setInterval(() => {
      void this.flushPending().catch((error) => {
        this.logger.error(
          `outbox_relay_failed ${outboxErrorDescriptor(error)}`,
        );
      });
    }, intervalMs);
    this.timer.unref?.();

    this.logger.log(`Outbox relay enabled worker=${this.workerId}`);
  }

  async onModuleDestroy() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    if (this.quarantineHeartbeatTimer) {
      clearInterval(this.quarantineHeartbeatTimer);
      this.quarantineHeartbeatTimer = null;
    }
    if (this.quarantineHeartbeatInFlight) {
      await this.quarantineHeartbeatInFlight;
    }
  }

  async flushPending(limit = 100): Promise<OutboxFlushResult> {
    if (this.publisherQuarantined) {
      await this.persistPublisherQuarantineSafely();
      return publisherQuarantinedResult();
    }
    if (await this.hasActivePublisherQuarantine()) {
      return publisherQuarantinedResult();
    }
    if (this.running) {
      return { claimed: 0, published: 0, failed: 0, ownershipLost: 0 };
    }

    this.running = true;

    try {
      const claimLimit = normalizeClaimLimit(limit);
      let claimed = 0;
      let published = 0;
      let failed = 0;
      let ownershipLost = 0;
      const publishedEvents: PublishedDomainEvent[] = [];

      // Reivindica somente o proximo evento quando o anterior ja terminou.
      // Assim nenhum item fica aguardando em PROCESSING enquanto dezenas de
      // publishes anteriores consomem o lease.
      while (claimed < claimLimit) {
        const [event] = await this.claimPending(1);
        if (!event) break;
        claimed += 1;

        const lease = this.startLeaseHeartbeat(event.id);
        const outcome = await this.publishWithDeadline(
          this.toPublishable(event),
        );

        if (outcome.status === 'timed_out') {
          // KafkaJS nao oferece cancelamento deste send. Quarentenar impede
          // novos ciclos observados pelas replicas. Sends ja em voo continuam
          // at-least-once e dependem da Inbox do consumidor.
          this.publisherQuarantined = true;
          let marked = false;
          try {
            marked = await this.quarantineAndMarkFailed(
              event.id,
              event.attempts,
            );
          } finally {
            await lease.stop();
            this.startPublisherQuarantineHeartbeat();
          }
          if (marked) failed += 1;
          else ownershipLost += 1;
          this.logger.error(
            JSON.stringify({
              event: 'outbox_publish_wait_expired',
              eventRef: createHash('sha256')
                .update(event.id)
                .digest('hex')
                .slice(0, 24),
            }),
          );
          break;
        }
        const leaseOwned = await lease.stop();
        if (!leaseOwned) {
          ownershipLost += 1;
          continue;
        }

        if (outcome.status === 'failed') {
          const marked = await this.markFailed(
            event.id,
            event.attempts,
            outcome.error,
          );
          if (marked) failed += 1;
          else ownershipLost += 1;
          continue;
        }

        const marked = await this.markPublished(event.id);
        if (marked) {
          published += 1;
          publishedEvents.push({
            tenantId: event.tenantId,
            branchId: event.branchId,
            aggregateType: event.aggregateType,
            eventType: event.eventType,
          });
        } else {
          ownershipLost += 1;
        }
      }

      // Pos-commit por construcao: a linha de outbox so existe para este
      // worker depois que a transacao de dominio commitou e o publish acima
      // confirmou. O observer isola erros de listener.
      this.publishedObserver?.notify(publishedEvents);

      return {
        claimed,
        published,
        failed,
        ownershipLost,
      };
    } finally {
      this.running = false;
    }
  }

  async listDeadLetters(limit = 50) {
    const take = Math.min(Math.max(Math.trunc(limit), 1), 100);
    const events = await executeOutboxDatabaseTransaction(
      this.prisma,
      this.configService,
      (tx) =>
        tx.outboxEvent.findMany({
          where: { status: OutboxEventStatus.DEAD_LETTER },
          select: {
            id: true,
            tenantId: true,
            branchId: true,
            eventType: true,
            aggregateType: true,
            attempts: true,
            lastError: true,
            createdAt: true,
            updatedAt: true,
          },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          take,
        }),
    );
    return events.map((event) => ({
      ...event,
      lastError: sanitizeStoredOutboxErrorDescriptor(event.lastError),
    }));
  }

  async redriveDeadLetter(input: OutboxRedriveInput) {
    if (
      this.configService.get<string>('OUTBOX_REDRIVE_ENABLED', 'false') !==
      'true'
    ) {
      throw new ForbiddenException('Redrive manual do outbox desabilitado');
    }

    const eventId = input.eventId.trim().toLowerCase();
    const tenantId = input.tenantId.trim().toLowerCase();
    if (!isUuid(eventId) || !isUuid(tenantId)) {
      throw new NotFoundException('Dead letter do outbox nao encontrada');
    }
    if (input.confirmation !== `REDRIVE:OUTBOX:${tenantId}:${eventId}`) {
      throw new ForbiddenException('Confirmacao de redrive invalida');
    }
    const reason = input.reason.trim();
    if (reason.length < 8 || reason.length > 200) {
      throw new ForbiddenException('Motivo de redrive invalido');
    }

    const now = new Date();
    const result = await executeOutboxDatabaseTransaction(
      this.prisma,
      this.configService,
      async (tx) => {
        await tx.$queryRaw(Prisma.sql`
          SELECT pg_advisory_xact_lock(
            hashtextextended(${`outbox-redrive:${tenantId}:${eventId}`}, 0)
          ) IS NULL AS "locked"
        `);

        const event = await tx.outboxEvent.findFirst({
          where: {
            id: eventId,
            tenantId,
            status: OutboxEventStatus.DEAD_LETTER,
          },
          select: {
            id: true,
            tenantId: true,
            branchId: true,
            eventType: true,
            aggregateType: true,
            attempts: true,
            lastError: true,
          },
        });
        if (!event) {
          throw new NotFoundException('Dead letter do outbox nao encontrada');
        }

        await tx.auditLog.create({
          data: {
            tenantId: event.tenantId,
            branchId: event.branchId,
            userId: input.actorUserId,
            action: 'outbox.dead_letter_redriven',
            entity: 'OutboxEvent',
            entityId: event.id,
            before: {
              status: OutboxEventStatus.DEAD_LETTER,
              attempts: event.attempts,
              lastError: sanitizeStoredOutboxErrorDescriptor(event.lastError),
            },
            after: {
              status: OutboxEventStatus.FAILED,
              attempts: 0,
              availableAt: now.toISOString(),
            },
            metadata: {
              reason,
              eventType: event.eventType,
              aggregateType: event.aggregateType,
            },
          },
        });

        const updated = await tx.outboxEvent.updateMany({
          where: {
            id: event.id,
            tenantId: event.tenantId,
            status: OutboxEventStatus.DEAD_LETTER,
          },
          data: {
            status: OutboxEventStatus.FAILED,
            attempts: 0,
            availableAt: now,
            lockedAt: null,
            lockedBy: null,
            publishedAt: null,
            lastError: null,
          },
        });
        if (updated.count !== 1) {
          throw new ConflictException('Dead letter do outbox mudou de estado');
        }

        return {
          redriven: true,
          eventId: event.id,
          tenantId: event.tenantId,
          availableAt: now.toISOString(),
        };
      },
    );

    this.logger.warn(
      JSON.stringify({
        event: 'outbox_dead_letter_redriven',
        eventRef: createHash('sha256')
          .update(eventId)
          .digest('hex')
          .slice(0, 24),
      }),
    );
    return result;
  }

  private async claimPending(limit: number) {
    const lockTimeoutMs = this.configService.get<number>(
      'OUTBOX_LOCK_TIMEOUT_MS',
      120_000,
    );
    const boundedLimit = normalizeClaimLimit(limit);

    return executeOutboxDatabaseTransaction(
      this.prisma,
      this.configService,
      (tx) =>
        tx.$queryRaw<ClaimedOutboxEvent[]>(Prisma.sql`
        WITH candidates AS (
          SELECT candidate."id"
          FROM "OutboxEvent" AS candidate
          WHERE candidate."availableAt" <= CURRENT_TIMESTAMP
            AND (
              (
                candidate."status" IN ('PENDING', 'FAILED')
                AND (
                  candidate."lockedAt" IS NULL
                  OR candidate."lockedAt" < CURRENT_TIMESTAMP - (${lockTimeoutMs} * INTERVAL '1 millisecond')
                  OR candidate."lockedBy" = ${this.workerId}
                )
              )
              OR (
                candidate."status" = 'PROCESSING'
                AND candidate."lockedAt" < CURRENT_TIMESTAMP - (${lockTimeoutMs} * INTERVAL '1 millisecond')
              )
            )
            AND NOT EXISTS (
              SELECT 1
              FROM "OutboxPublisherQuarantine" AS quarantine
              WHERE quarantine."expiresAt" > CURRENT_TIMESTAMP
            )
            AND NOT EXISTS (
              SELECT 1
              FROM "OutboxEvent" AS predecessor
              WHERE predecessor."tenantId" = candidate."tenantId"
                AND predecessor."partitionKey" = candidate."partitionKey"
                AND predecessor."status" NOT IN ('PUBLISHED', 'SUPERSEDED_NOTIFICATION')
                AND (predecessor."createdAt", predecessor."id")
                  < (candidate."createdAt", candidate."id")
            )
          ORDER BY candidate."createdAt" ASC, candidate."id" ASC
          LIMIT ${boundedLimit}
          FOR UPDATE SKIP LOCKED
        ), claimed AS (
          UPDATE "OutboxEvent" AS event
          SET
            "status" = 'PROCESSING',
            "lockedAt" = CURRENT_TIMESTAMP,
            "lockedBy" = ${this.workerId},
            "attempts" = event."attempts" + 1,
            "updatedAt" = CURRENT_TIMESTAMP
          FROM candidates
          WHERE event."id" = candidates."id"
          RETURNING event.*
        )
        SELECT *
        FROM claimed
        ORDER BY "createdAt" ASC, "id" ASC
        `),
    );
  }

  private async markPublished(id: string) {
    return executeOutboxDatabaseTransaction(
      this.prisma,
      this.configService,
      async (tx) => {
        const result = await tx.outboxEvent.updateMany({
          where: {
            id,
            status: OutboxEventStatus.PROCESSING,
            lockedBy: this.workerId,
          },
          data: {
            status: OutboxEventStatus.PUBLISHED,
            publishedAt: new Date(),
            lockedAt: null,
            lockedBy: null,
            lastError: null,
          },
        });
        return result.count === 1;
      },
    );
  }

  private startLeaseHeartbeat(id: string) {
    const intervalMs = this.configService.get<number>(
      'OUTBOX_LOCK_HEARTBEAT_MS',
      20_000,
    );
    let stopped = false;
    let leaseOwned = true;
    let inFlight: Promise<void> | null = null;

    const timer = setInterval(() => {
      if (stopped || !leaseOwned || inFlight) return;
      inFlight = this.renewLease(id)
        .then((renewed) => {
          if (!renewed) {
            leaseOwned = false;
            clearInterval(timer);
          }
        })
        .catch((error: unknown) => {
          // A falha transitoria nao prova perda de ownership. O CAS final ainda
          // impede que este relay sobrescreva um lease recuperado por outro.
          this.logger.error(
            `outbox_lease_heartbeat_failed ${outboxErrorDescriptor(error)}`,
          );
        })
        .finally(() => {
          inFlight = null;
        });
    }, intervalMs);
    timer.unref?.();

    return {
      stop: async () => {
        stopped = true;
        clearInterval(timer);
        if (inFlight) await inFlight;
        return leaseOwned;
      },
    };
  }

  private async renewLease(id: string) {
    return executeOutboxDatabaseTransaction(
      this.prisma,
      this.configService,
      async (tx) => {
        const updated = await tx.$executeRaw(Prisma.sql`
          UPDATE "OutboxEvent"
          SET
            "lockedAt" = CURRENT_TIMESTAMP,
            "updatedAt" = CURRENT_TIMESTAMP
          WHERE "id" = ${id}
            AND "status" = 'PROCESSING'
            AND "lockedBy" = ${this.workerId}
        `);
        return updated === 1;
      },
    );
  }

  private async hasActivePublisherQuarantine() {
    return executeOutboxDatabaseTransaction(
      this.prisma,
      this.configService,
      async (tx) => {
        const [state] = await tx.$queryRaw<Array<{ active: boolean }>>(
          Prisma.sql`
            SELECT EXISTS (
              SELECT 1
              FROM "OutboxPublisherQuarantine"
              WHERE "expiresAt" > CURRENT_TIMESTAMP
            ) AS "active"
          `,
        );
        return state?.active === true;
      },
    );
  }

  private startPublisherQuarantineHeartbeat() {
    if (this.quarantineHeartbeatTimer) return;
    const intervalMs = this.configService.get<number>(
      'OUTBOX_QUARANTINE_HEARTBEAT_MS',
      20_000,
    );
    this.quarantineHeartbeatTimer = setInterval(() => {
      void this.persistPublisherQuarantineSafely();
    }, intervalMs);
    this.quarantineHeartbeatTimer.unref?.();
  }

  private persistPublisherQuarantineSafely(): Promise<void> {
    if (this.quarantineHeartbeatInFlight) {
      return this.quarantineHeartbeatInFlight;
    }
    const operation = executeOutboxDatabaseTransaction(
      this.prisma,
      this.configService,
      (tx) => this.persistPublisherQuarantine(tx),
    )
      .catch((error: unknown) => {
        // A falha de heartbeat nunca reabre o circuito local.
        this.logger.error(
          `outbox_quarantine_heartbeat_failed ${outboxErrorDescriptor(error)}`,
        );
      })
      .finally(() => {
        if (this.quarantineHeartbeatInFlight === operation) {
          this.quarantineHeartbeatInFlight = null;
        }
      });
    this.quarantineHeartbeatInFlight = operation;
    return operation;
  }

  private async persistPublisherQuarantine(
    client: Pick<Prisma.TransactionClient, '$executeRaw'>,
  ) {
    const ttlMs = this.configService.get<number>(
      'OUTBOX_QUARANTINE_TTL_MS',
      120_000,
    );
    const reason = outboxErrorDescriptor(new OutboxPublishDeadlineExceeded());
    await client.$executeRaw(Prisma.sql`
      INSERT INTO "OutboxPublisherQuarantine" (
        "workerId",
        "reason",
        "quarantinedAt",
        "heartbeatAt",
        "expiresAt",
        "updatedAt"
      )
      VALUES (
        ${this.workerId},
        ${reason},
        CURRENT_TIMESTAMP,
        CURRENT_TIMESTAMP,
        CURRENT_TIMESTAMP + (${ttlMs} * INTERVAL '1 millisecond'),
        CURRENT_TIMESTAMP
      )
      ON CONFLICT ("workerId") DO UPDATE
      SET
        "reason" = EXCLUDED."reason",
        "heartbeatAt" = CURRENT_TIMESTAMP,
        "expiresAt" = CURRENT_TIMESTAMP + (${ttlMs} * INTERVAL '1 millisecond'),
        "updatedAt" = CURRENT_TIMESTAMP
    `);
  }

  private async quarantineAndMarkFailed(id: string, attempts: number) {
    return executeOutboxDatabaseTransaction(
      this.prisma,
      this.configService,
      async (tx) => {
        await this.persistPublisherQuarantine(tx);
        return this.markFailedWithin(
          tx,
          id,
          attempts,
          new OutboxPublishDeadlineExceeded(),
        );
      },
    );
  }

  private async publishWithDeadline(
    event: PublishableOutboxEvent,
  ): Promise<OutboxPublishOutcome> {
    const maxWaitMs = this.configService.get<number>(
      'OUTBOX_PUBLISH_MAX_WAIT_MS',
      5 * 60_000,
    );
    let timer: NodeJS.Timeout | undefined;
    const deadline = new Promise<OutboxPublishOutcome>((resolve) => {
      timer = setTimeout(() => resolve({ status: 'timed_out' }), maxWaitMs);
      timer.unref?.();
    });
    const publish = (async (): Promise<OutboxPublishOutcome> => {
      try {
        await this.publisher.publish(event);
        await this.effects?.run(event);
        return { status: 'published' };
      } catch (error) {
        return { status: 'failed', error };
      }
    })();

    try {
      return await Promise.race([publish, deadline]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  private async markFailed(id: string, attempts: number, error: unknown) {
    return executeOutboxDatabaseTransaction(
      this.prisma,
      this.configService,
      (tx) => this.markFailedWithin(tx, id, attempts, error),
    );
  }

  private async markFailedWithin(
    client: Pick<Prisma.TransactionClient, 'outboxEvent'>,
    id: string,
    attempts: number,
    error: unknown,
  ) {
    const maxAttempts = this.configService.get<number>(
      'OUTBOX_MAX_ATTEMPTS',
      10,
    );
    const retryBaseMs = this.configService.get<number>(
      'OUTBOX_RETRY_BASE_MS',
      1_000,
    );
    const retryMaxMs = this.configService.get<number>(
      'OUTBOX_RETRY_MAX_MS',
      60_000,
    );
    const deadLetter = attempts >= maxAttempts;
    const retryDelayMs = Math.min(
      retryMaxMs,
      retryBaseMs * 2 ** Math.min(30, Math.max(attempts - 1, 0)),
    );

    const result = await client.outboxEvent.updateMany({
      where: {
        id,
        status: OutboxEventStatus.PROCESSING,
        lockedBy: this.workerId,
      },
      data: {
        status: deadLetter
          ? OutboxEventStatus.DEAD_LETTER
          : OutboxEventStatus.FAILED,
        availableAt: new Date(Date.now() + retryDelayMs),
        lockedAt: null,
        lockedBy: null,
        lastError: outboxErrorDescriptor(error),
      },
    });
    return result.count === 1;
  }

  private toPublishable(event: {
    id: string;
    tenantId: string;
    branchId: string | null;
    topic: string;
    partitionKey: string;
    eventType: string;
    eventVersion: number;
    aggregateType: string;
    aggregateId: string;
    payload: Prisma.JsonValue;
    metadata: Prisma.JsonValue | null;
    createdAt: Date;
  }): PublishableOutboxEvent {
    return event;
  }
}

type ClaimedOutboxEvent = PublishableOutboxEvent & {
  attempts: number;
};

type OutboxPublishOutcome =
  | { status: 'published' }
  | { status: 'failed'; error: unknown }
  | { status: 'timed_out' };

export type OutboxFlushResult = {
  claimed: number;
  published: number;
  failed: number;
  ownershipLost: number;
  paused?: 'publisher_quarantined';
};

function publisherQuarantinedResult(): OutboxFlushResult {
  return {
    claimed: 0,
    published: 0,
    failed: 0,
    ownershipLost: 0,
    paused: 'publisher_quarantined',
  };
}

class OutboxPublishDeadlineExceeded extends Error {
  override readonly name = 'OutboxPublishDeadlineExceeded';

  constructor() {
    super('Outbox publish exceeded its absolute wait limit');
  }
}

export type OutboxRedriveInput = {
  eventId: string;
  tenantId: string;
  confirmation: string;
  reason: string;
  actorUserId: string;
};

export function outboxErrorDescriptor(error: unknown): string {
  const candidate = error instanceof Error ? error : new Error('UnknownError');
  const errorClass = /^[a-zA-Z][a-zA-Z0-9_.-]{0,63}$/.test(candidate.name)
    ? candidate.name
    : 'Error';
  const fingerprint = createHash('sha256')
    .update(`${candidate.name}\u0000${candidate.message}`)
    .digest('hex')
    .slice(0, 16);
  return `class=${errorClass} fingerprint=${fingerprint}`;
}

export function sanitizeStoredOutboxErrorDescriptor(
  descriptor: string | null,
): string | null {
  if (descriptor === null) return null;
  if (
    /^class=[a-zA-Z][a-zA-Z0-9_.-]{0,63} fingerprint=[a-f0-9]{16}$/.test(
      descriptor,
    )
  ) {
    return descriptor;
  }
  return 'class=LegacyRedacted fingerprint=0000000000000000';
}

function normalizeClaimLimit(limit: number) {
  const finiteLimit = Number.isFinite(limit) ? Math.trunc(limit) : 100;
  return Math.max(1, Math.min(500, finiteLimit));
}

function isUuid(value: string) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
    value,
  );
}

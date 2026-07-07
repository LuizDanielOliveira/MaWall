import {
  Inject,
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { OutboxEventStatus, Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { shouldRunOutboxRelay, shouldUseKafka } from '../config/runtime-flags';
import { PrismaService } from '../database/prisma.service';
import type { PublishableOutboxEvent } from './domain-events.types';
import {
  INTEGRATION_EVENT_PUBLISHER,
  type IntegrationEventPublisher,
} from './integration-event-publisher';

@Injectable()
export class OutboxService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(OutboxService.name);
  private readonly workerId = `api-${randomUUID()}`;
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly configService: ConfigService,
    @Inject(INTEGRATION_EVENT_PUBLISHER)
    private readonly publisher: IntegrationEventPublisher,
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
        const message = error instanceof Error ? error.message : String(error);
        this.logger.error(`Outbox relay failed: ${message}`);
      });
    }, intervalMs);
    this.timer.unref?.();

    this.logger.log(`Outbox relay enabled worker=${this.workerId}`);
  }

  onModuleDestroy() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  async flushPending(limit = 100) {
    if (this.running) {
      return { claimed: 0, published: 0, failed: 0 };
    }

    this.running = true;

    try {
      const events = await this.claimPending(limit);
      let published = 0;
      let failed = 0;

      for (const event of events) {
        try {
          await this.publisher.publish(this.toPublishable(event));
          await this.markPublished(event.id);
          published += 1;
        } catch (error) {
          await this.markFailed(event.id, error);
          failed += 1;
        }
      }

      return {
        claimed: events.length,
        published,
        failed,
      };
    } finally {
      this.running = false;
    }
  }

  private async claimPending(limit: number) {
    const now = new Date();
    const staleLock = new Date(now.getTime() - 60_000);

    return this.prisma.$transaction(async (tx) => {
      const lockedRows = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT "id"
        FROM "OutboxEvent"
        WHERE "status" IN ('PENDING', 'FAILED')
          AND "availableAt" <= ${now}
          AND (
            "lockedAt" IS NULL
            OR "lockedAt" < ${staleLock}
            OR "lockedBy" = ${this.workerId}
          )
        ORDER BY "createdAt" ASC
        LIMIT ${limit}
        FOR UPDATE SKIP LOCKED
      `;

      if (lockedRows.length === 0) {
        return [];
      }

      const ids = lockedRows.map((event) => event.id);

      await tx.outboxEvent.updateMany({
        where: {
          id: { in: ids },
        },
        data: {
          status: OutboxEventStatus.PROCESSING,
          lockedAt: now,
          lockedBy: this.workerId,
          attempts: {
            increment: 1,
          },
        },
      });

      return tx.outboxEvent.findMany({
        where: {
          id: { in: ids },
          lockedBy: this.workerId,
          status: OutboxEventStatus.PROCESSING,
        },
        orderBy: {
          createdAt: 'asc',
        },
      });
    });
  }

  private markPublished(id: string) {
    return this.prisma.outboxEvent.update({
      where: { id },
      data: {
        status: OutboxEventStatus.PUBLISHED,
        publishedAt: new Date(),
        lockedAt: null,
        lockedBy: null,
        lastError: null,
      },
    });
  }

  private async markFailed(id: string, error: unknown) {
    const event = await this.prisma.outboxEvent.findUnique({
      where: { id },
      select: {
        attempts: true,
      },
    });

    const attempts = event?.attempts ?? 1;
    const deadLetter = attempts >= 10;
    const retryDelayMs = Math.min(
      60_000,
      1000 * 2 ** Math.max(attempts - 1, 0),
    );
    const message = error instanceof Error ? error.message : String(error);

    await this.prisma.outboxEvent.update({
      where: { id },
      data: {
        status: deadLetter
          ? OutboxEventStatus.DEAD_LETTER
          : OutboxEventStatus.FAILED,
        availableAt: new Date(Date.now() + retryDelayMs),
        lockedAt: null,
        lockedBy: null,
        lastError: message.slice(0, 2000),
      },
    });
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

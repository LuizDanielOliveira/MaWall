import { createHash } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  Injectable,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { OutboxEventStatus, Prisma, type OutboxEvent } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { TenantContextService } from '../database/tenant-context.service';
import { IdempotencyService } from './idempotency.service';
import { MONEY_COMMAND_SCOPES } from './money-command-scopes';
import { fingerprintInboxDelivery } from './inbox.service';
import { integrationEventIdentity } from './kafka-integration-event-publisher';
import { partitionKeyForEvent } from './event-topics';
import type {
  DisposeOutboxNotificationsDto,
  PreviewOutboxNotificationsDto,
} from './dto/dispose-outbox-notifications.dto';

const CLASSIFICATION = 'SUPERSEDED_NOTIFICATION' as const;
const LEGACY_TOPIC = 'restaurant.payments.v1';
const REQUESTED = 'payment.refund.requested';
const DEAD_LETTERED = 'payment.refund.dead_lettered';
const CLOSURES = [
  'payment.refund.dead_letter_closed',
  'payment.refund.dead_letter_owner_attested',
];
const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

type Scope = { tenantId: string; branchId: string; eventIds: string[] };
type Proof = Prisma.InputJsonObject & {
  refundIntentId: string;
  requestedEventId: string;
  deadLetterEventId: string;
  closureEventId: string;
  closureAuditId: string;
  inboxReceiptId: string;
  evidenceKind: 'OPERATOR_NO_CAPTURE' | 'OWNER_ATTESTATION';
};

/** Only changes notification lifecycle. No provider/publisher dependency exists. */
@Injectable()
export class OutboxNotificationDispositionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly idempotency: IdempotencyService,
    private readonly tenantContext: TenantContextService,
    private readonly config: ConfigService,
  ) {}

  preview(input: PreviewOutboxNotificationsDto) {
    const scope = normalizeScope(input);
    return this.scoped(scope, () =>
      this.prisma.$transaction(
        async (tx) => {
          await tx.$executeRaw`SET TRANSACTION READ ONLY`;
          await budgets(tx);
          return this.inspect(tx, scope, false);
        },
        {
          isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
          maxWait: 2_000,
          timeout: 12_000,
        },
      ),
    );
  }

  apply(
    input: DisposeOutboxNotificationsDto,
    actorUserId: string,
    idempotencyKey: string,
  ) {
    const scope = normalizeScope(input);
    const reason = input.reason?.trim();
    const changeRecordId = input.changeRecordId?.trim();
    if (
      !actorUserId?.trim() ||
      !reason ||
      reason.length < 8 ||
      reason.length > 400 ||
      !changeRecordId ||
      changeRecordId.length < 8 ||
      changeRecordId.length > 120 ||
      !/^[a-f0-9]{64}$/.test(input.changeRecordSha256 ?? '') ||
      !/^[a-f0-9]{64}$/.test(input.batchDigest ?? '') ||
      input.confirmation !== confirmation(scope, input.batchDigest)
    ) {
      throw new BadRequestException({
        code: 'OUTBOX_DISPOSITION_CONFIRMATION_INVALID',
        message: 'Confirme o lote exato, o motivo e o change record aprovado.',
      });
    }
    return this.scoped(scope, () =>
      this.idempotency.runTransactional({
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        actorId: actorUserId,
        scope: 'outbox.notification-disposition',
        key: idempotencyKey,
        request: {
          ...scope,
          batchDigest: input.batchDigest,
          changeRecordId,
          changeRecordSha256: input.changeRecordSha256,
          reason,
          confirmation: input.confirmation,
        },
        resourceType: 'OutboxNotificationDisposition',
        transactionTimeoutMs: 15_000,
        expiresAt: new Date('9999-12-31T23:59:59.999Z'),
        handler: async ({ tx, id: commandId }) => {
          await budgets(tx);
          const preview = await this.inspect(tx, scope, true);
          if (preview.batchDigest !== input.batchDigest)
            fail('OUTBOX_DISPOSITION_PREVIEW_STALE');
          for (const event of preview.events) {
            const proof = preview.pairs.find(
              (pair) =>
                pair.requestedEventId === event.id ||
                pair.deadLetterEventId === event.id,
            );
            if (!proof) fail('OUTBOX_DISPOSITION_PROOF_MISSING');
            await tx.outboxNotificationDisposition.create({
              data: {
                tenantId: scope.tenantId,
                branchId: scope.branchId,
                eventId: event.id,
                closureEventId: proof.closureEventId,
                commandId,
                batchDigest: preview.batchDigest,
                changeRecordId,
                changeRecordSha256: input.changeRecordSha256,
                actorUserId,
                reason,
                before: event,
                closureProof: proof,
              },
            });
            const updated = await tx.outboxEvent.updateMany({
              where: {
                id: event.id,
                tenantId: scope.tenantId,
                branchId: scope.branchId,
                status: event.status,
                attempts: event.attempts,
                updatedAt: new Date(event.updatedAt),
                publishedAt: null,
                lockedAt: null,
                lockedBy: null,
              },
              data: { status: OutboxEventStatus.SUPERSEDED_NOTIFICATION },
            });
            if (updated.count !== 1) fail('OUTBOX_DISPOSITION_STATE_CHANGED');
          }
          await tx.auditLog.create({
            data: {
              tenantId: scope.tenantId,
              branchId: scope.branchId,
              userId: actorUserId,
              action: 'outbox.notifications_superseded',
              entity: 'OutboxNotificationDisposition',
              entityId: commandId,
              before: {
                eventIds: scope.eventIds,
                batchDigest: preview.batchDigest,
              },
              after: {
                classification: CLASSIFICATION,
                count: scope.eventIds.length,
              },
              metadata: {
                reason,
                changeRecordId,
                changeRecordSha256: input.changeRecordSha256,
                providerMoneyMovement: false,
                brokerPublishes: 0,
                financialRecordsChanged: false,
              },
            },
          });
          return {
            classification: CLASSIFICATION,
            commandId,
            batchDigest: preview.batchDigest,
            eventIds: scope.eventIds,
            disposed: scope.eventIds.length,
            providerMoneyMovement: false,
            brokerPublishes: 0,
            financialRecordsChanged: false,
          };
        },
      }),
    );
  }

  private scoped<T>(scope: Scope, callback: () => T): T {
    return this.tenantContext.runWithTenantScope(
      {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        source: 'internal',
      },
      callback,
    );
  }

  private async inspect(
    tx: Prisma.TransactionClient,
    scope: Scope,
    lock: boolean,
  ) {
    let events = await tx.outboxEvent.findMany({
      where: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        id: { in: scope.eventIds },
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    if (events.length !== scope.eventIds.length)
      fail('OUTBOX_DISPOSITION_SCOPE_MISMATCH');
    const intentIds = [
      ...new Set(events.map((event) => event.aggregateId)),
    ].sort();
    if (lock) {
      // Same intent -> charge order as refund closure; relay locks only outbox.
      await tx.$queryRaw(Prisma.sql`SELECT "id" FROM "RefundIntent" WHERE "tenantId" = ${scope.tenantId}
        AND "branchId" = ${scope.branchId} AND "id" IN (${Prisma.join(intentIds)}) ORDER BY "id" FOR UPDATE`);
      await tx.$queryRaw(Prisma.sql`SELECT c."id" FROM "PaymentCharge" c JOIN "RefundIntent" i ON i."paymentChargeId" = c."id"
        AND i."tenantId" = c."tenantId" AND i."branchId" = c."branchId"
        WHERE i."tenantId" = ${scope.tenantId} AND i."branchId" = ${scope.branchId}
        AND i."id" IN (${Prisma.join(intentIds)}) ORDER BY c."id" FOR UPDATE OF c`);
      await tx.$queryRaw(Prisma.sql`SELECT "id" FROM "OutboxEvent" WHERE "tenantId" = ${scope.tenantId}
        AND "branchId" = ${scope.branchId} AND "id" IN (${Prisma.join(scope.eventIds)}) ORDER BY "id" FOR UPDATE`);
      events = await tx.outboxEvent.findMany({
        where: {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          id: { in: scope.eventIds },
        },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      });
    }
    if (
      events.some(
        (event) =>
          event.aggregateType !== 'RefundIntent' ||
          event.topic !== LEGACY_TOPIC ||
          ![REQUESTED, DEAD_LETTERED].includes(event.eventType) ||
          integrationEventIdentity(event).eventId !== event.id ||
          event.publishedAt ||
          event.lockedAt ||
          event.lockedBy ||
          (event.eventType === REQUESTED
            ? event.status !== OutboxEventStatus.DEAD_LETTER ||
              event.attempts !== 10
            : event.status !== OutboxEventStatus.PENDING ||
              event.attempts !== 0),
      )
    )
      fail('OUTBOX_DISPOSITION_EVENT_NOT_ELIGIBLE');
    // Complete pairs only: an operator cannot accidentally release just one half.
    const legacyRows = await tx.outboxEvent.findMany({
      where: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        aggregateType: 'RefundIntent',
        aggregateId: { in: intentIds },
        topic: LEGACY_TOPIC,
      },
      select: { id: true },
    });
    if (
      legacyRows.length !== events.length ||
      legacyRows.some((row) => !scope.eventIds.includes(row.id))
    )
      fail('OUTBOX_DISPOSITION_INCOMPLETE_PAIR');
    const originalIdentities = events.flatMap((event) => [
      event.id,
      integrationEventIdentity(event).eventId,
    ]);
    if (
      await tx.inboxMessage.count({
        where: {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          eventId: { in: originalIdentities },
        },
      })
    )
      fail('OUTBOX_DISPOSITION_ALREADY_CONSUMED');

    const pairs: Proof[] = [];
    for (const intentId of intentIds) {
      const pair = events.filter((event) => event.aggregateId === intentId);
      const requested = pair.find((event) => event.eventType === REQUESTED);
      const deadLetter = pair.find(
        (event) => event.eventType === DEAD_LETTERED,
      );
      if (
        pair.length !== 2 ||
        !requested ||
        !deadLetter ||
        requested.partitionKey !== deadLetter.partitionKey ||
        !comesBefore(requested, deadLetter)
      )
        fail('OUTBOX_DISPOSITION_INCOMPLETE_PAIR');
      const intent = await tx.refundIntent.findFirst({
        where: {
          id: intentId,
          tenantId: scope.tenantId,
          branchId: scope.branchId,
        },
      });
      if (
        !intent ||
        intent.status !== 'SUCCEEDED' ||
        intent.outcome !== 'NOT_CAPTURED' ||
        intent.providerRefundedCents !== 0 ||
        !intent.completedAt ||
        intent.lockedAt ||
        intent.lockedBy
      )
        fail('OUTBOX_DISPOSITION_REFUND_NOT_CLOSED');
      const charge = await tx.paymentCharge.findFirst({
        where: {
          id: intent.paymentChargeId,
          tenantId: scope.tenantId,
          branchId: scope.branchId,
        },
      });
      if (
        !charge ||
        !['EXPIRED', 'FAILED', 'CANCELLED'].includes(charge.status) ||
        charge.paidAt ||
        charge.settledAt ||
        charge.provider !== intent.provider ||
        charge.amountCents !== intent.amountCents
      )
        fail('OUTBOX_DISPOSITION_CAPTURE_CONFLICT');
      const journal = await tx.idempotencyKey.findFirst({
        where: {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          scope: MONEY_COMMAND_SCOPES.legacyRegisterPayment,
          key: `payment-charge:${charge.id}`,
        },
        select: { id: true },
      });
      if (
        journal &&
        (await tx.externalPaymentRecord.count({
          where: {
            tenantId: scope.tenantId,
            branchId: scope.branchId,
            idempotencyKeyId: journal.id,
          },
        }))
      )
        fail('OUTBOX_DISPOSITION_CAPTURE_CONFLICT');
      if (lock)
        await tx.$queryRaw(Prisma.sql`SELECT "id" FROM "AuditLog" WHERE "tenantId" = ${scope.tenantId} AND "branchId" = ${scope.branchId}
        AND "entity" = 'RefundIntent' AND "entityId" = ${intentId} AND "action" IN (${Prisma.join(CLOSURES)}) ORDER BY "id" FOR SHARE`);
      const audits = await tx.auditLog.findMany({
        where: {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          entity: 'RefundIntent',
          entityId: intentId,
          action: { in: CLOSURES },
        },
      });
      if (audits.length !== 1) fail('OUTBOX_DISPOSITION_CLOSURE_AUDIT_MISSING');
      const audit = audits[0];
      const after = object(audit.after);
      const metadata = object(audit.metadata);
      if (
        !audit.userId ||
        typeof metadata.reason !== 'string' ||
        metadata.reason.trim().length < 8 ||
        after.status !== 'SUCCEEDED' ||
        after.outcome !== 'NOT_CAPTURED' ||
        after.completedAt !== intent.completedAt.toISOString()
      )
        fail('OUTBOX_DISPOSITION_CLOSURE_AUDIT_INVALID');
      const ownerAttestation = audit.action === CLOSURES[1];
      if (
        ownerAttestation &&
        (metadata.providerRead !== false ||
          metadata.providerMoneyMovement !== false ||
          typeof metadata.ownerStatementSha256 !== 'string' ||
          !/^[a-f0-9]{64}$/.test(metadata.ownerStatementSha256) ||
          typeof metadata.operator !== 'string' ||
          !metadata.operator.trim())
      )
        fail('OUTBOX_DISPOSITION_CLOSURE_AUDIT_INVALID');
      if (lock)
        await tx.$queryRaw(Prisma.sql`SELECT "id" FROM "OutboxEvent" WHERE "tenantId" = ${scope.tenantId} AND "branchId" = ${scope.branchId}
        AND "aggregateType" = 'RefundIntent' AND "aggregateId" = ${intentId} AND "eventType" = ${audit.action} ORDER BY "id" FOR SHARE`);
      const closures = await tx.outboxEvent.findMany({
        where: {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          aggregateType: 'RefundIntent',
          aggregateId: intentId,
          eventType: audit.action,
        },
      });
      if (closures.length !== 1)
        fail('OUTBOX_DISPOSITION_CLOSURE_DELIVERY_MISSING');
      const closure = closures[0];
      const payload = object(closure.payload);
      if (
        closure.status !== 'PUBLISHED' ||
        !closure.publishedAt ||
        closure.topic !== 'billing.v1' ||
        closure.partitionKey !==
          partitionKeyForEvent({
            ...scope,
            aggregateType: 'RefundIntent',
            aggregateId: intentId,
          }) ||
        payload.refundIntentId !== intentId ||
        payload.paymentChargeId !== charge.id ||
        payload.status !== 'SUCCEEDED' ||
        payload.outcome !== 'NOT_CAPTURED' ||
        !comesBefore(deadLetter, closure)
      )
        fail('OUTBOX_DISPOSITION_CLOSURE_DELIVERY_INVALID');
      const identity = integrationEventIdentity(closure);
      const consumer = this.config
        .get<string>('KAFKA_CONSUMER_GROUP_ID', 'restaurant-os.realtime-v1')
        .trim()
        .toLowerCase();
      if (lock)
        await tx.$queryRaw(Prisma.sql`SELECT "id" FROM "InboxMessage" WHERE "tenantId" = ${scope.tenantId} AND "branchId" = ${scope.branchId}
        AND "eventId" = ${identity.eventId} AND "consumer" = ${consumer} FOR SHARE`);
      const receipt = await tx.inboxMessage.findFirst({
        where: {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          eventId: identity.eventId,
          consumer,
        },
      });
      if (
        !receipt ||
        !closureHashes(closure, consumer).includes(receipt.envelopeHash)
      )
        fail('OUTBOX_DISPOSITION_INBOX_PROOF_MISSING');
      pairs.push({
        refundIntentId: intentId,
        requestedEventId: requested.id,
        deadLetterEventId: deadLetter.id,
        closureEventId: closure.id,
        closureAuditId: audit.id,
        inboxReceiptId: receipt.id,
        evidenceKind: ownerAttestation
          ? 'OWNER_ATTESTATION'
          : 'OPERATOR_NO_CAPTURE',
        refund: {
          status: intent.status,
          outcome: intent.outcome,
          completedAt: intent.completedAt.toISOString(),
          providerRefundedCents: 0,
          updatedAt: intent.updatedAt.toISOString(),
        },
        charge: {
          id: charge.id,
          status: charge.status,
          paidAt: null,
          settledAt: null,
          updatedAt: charge.updatedAt.toISOString(),
        },
        audit: {
          action: audit.action,
          actor: audit.userId,
          createdAt: audit.createdAt.toISOString(),
          sha256: digest(audit),
        },
        closure: {
          publishedAt: closure.publishedAt.toISOString(),
          sha256: digest(closure),
        },
        inbox: {
          consumer,
          eventId: receipt.eventId,
          envelopeHash: receipt.envelopeHash,
          processedAt: receipt.processedAt.toISOString(),
        },
        ...(ownerAttestation
          ? {
              ownerStatementSha256: metadata.ownerStatementSha256,
              providerRead: false,
            }
          : {}),
      });
    }
    const snapshots = events.map((event) => ({
      id: event.id,
      eventType: event.eventType,
      status: event.status,
      attempts: event.attempts,
      createdAt: event.createdAt.toISOString(),
      updatedAt: event.updatedAt.toISOString(),
      lastError: event.lastError,
      availableAt: event.availableAt.toISOString(),
      envelopeSha256: digest(event),
    }));
    const batchDigest = digest({
      schema: 1,
      ...scope,
      events: snapshots,
      pairs,
    });
    return {
      schema: 'mawall-outbox-notification-disposition/1',
      ...scope,
      classification: CLASSIFICATION,
      batchDigest,
      confirmation: confirmation(scope, batchDigest),
      events: snapshots,
      pairs,
      providerMoneyMovement: false,
      brokerPublishes: 0,
      financialRecordsChanged: false,
    };
  }
}

function normalizeScope(input: PreviewOutboxNotificationsDto): Scope {
  if (
    !UUID.test(input.tenantId ?? '') ||
    !UUID.test(input.branchId ?? '') ||
    !Array.isArray(input.eventIds) ||
    input.eventIds.length < 2 ||
    input.eventIds.length > 16 ||
    input.eventIds.length % 2 !== 0 ||
    input.eventIds.some((id) => typeof id !== 'string' || !UUID.test(id)) ||
    new Set(input.eventIds).size !== input.eventIds.length
  ) {
    throw new BadRequestException({
      code: 'OUTBOX_DISPOSITION_BATCH_INVALID',
      message:
        'Informe tenant, filial e de 1 a 8 pares completos de IDs exatos.',
    });
  }
  return {
    tenantId: input.tenantId,
    branchId: input.branchId,
    eventIds: [...input.eventIds].sort(),
  };
}

function confirmation(scope: Scope, batchDigest: string) {
  return `SUPERSEDE:OUTBOX:${scope.tenantId}:${scope.branchId}:${batchDigest}`;
}

async function budgets(tx: Prisma.TransactionClient) {
  await tx.$executeRaw`SET LOCAL lock_timeout = '1000ms'`;
  await tx.$executeRaw`SET LOCAL statement_timeout = '5000ms'`;
}

function object(value: Prisma.JsonValue | null): Prisma.JsonObject {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value
    : {};
}

function comesBefore(a: OutboxEvent, b: OutboxEvent) {
  return (
    a.createdAt < b.createdAt || (+a.createdAt === +b.createdAt && a.id < b.id)
  );
}

function digest(value: unknown): string {
  const canonical = (item: unknown): unknown => {
    if (item instanceof Date) return item.toISOString();
    if (Array.isArray(item)) return item.map(canonical);
    if (item && typeof item === 'object')
      return Object.fromEntries(
        Object.entries(item)
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([key, child]) => [key, canonical(child)]),
      );
    return item;
  };
  return createHash('sha256')
    .update(JSON.stringify(canonical(value)))
    .digest('hex');
}

function closureHashes(event: OutboxEvent, consumer: string) {
  const identity = integrationEventIdentity(event);
  const envelope = {
    id: identity.eventId,
    tenantId: event.tenantId,
    branchId: event.branchId,
    eventType: event.eventType,
    eventVersion: event.eventVersion,
    aggregateType: event.aggregateType,
    aggregateId: event.aggregateId,
    payload: event.payload,
    metadata: event.metadata,
    createdAt: event.createdAt.toISOString(),
  };
  return [
    fingerprintInboxDelivery({
      consumer,
      topic: event.topic,
      partitionKey: event.partitionKey,
      event: envelope,
    }),
    fingerprintInboxDelivery({
      consumer,
      topic: event.topic,
      partitionKey: event.partitionKey,
      event: {
        ...envelope,
        envelopeVersion: 2,
        deliveryId: event.id,
        identityVersion: identity.identityVersion,
      },
    }),
  ];
}

function fail(code: string): never {
  throw new ConflictException({
    code,
    message:
      'O lote nao satisfaz a prova de superacao. Refaça o preview e confira o change record; nenhum aviso foi disposto.',
  });
}

import { randomUUID } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import { Prisma, type OutboxEvent } from '@prisma/client';
import type { PublishableOutboxEvent } from './domain-events.types';
import { PrismaService } from '../database/prisma.service';
import { TenantIntegrationHarness } from '../testing/tenant-integration-harness';
import { IdempotencyService } from './idempotency.service';
import { fingerprintInboxDelivery, InboxService } from './inbox.service';
import { OutboxNotificationDispositionService } from './outbox-notification-disposition.service';
import { OutboxService } from './outbox.service';
import { OutboxObservabilityService } from './outbox-observability.service';
import { MetricsService } from '../observability/metrics.service';
import { RETENTION_RESOURCES } from '../data-retention/retention-policy';
import {
  RetentionService,
  retentionPurgeConfirmation,
} from '../data-retention/retention.service';
import { RETENTION_SCHEDULER_SYSTEM_SCOPE } from '../data-retention/retention.monitor';
import { partitionKeyForEvent } from './event-topics';
import type { DisposeOutboxNotificationsDto } from './dto/dispose-outbox-notifications.dto';

jest.setTimeout(60_000);
const harness = new TenantIntegrationHarness();
const CONSUMER = 'restaurant-os.realtime-v1';

describe('Outbox notification disposition against disposable PostgreSQL', () => {
  let prisma: PrismaService;
  let control: PrismaService;
  let service: OutboxNotificationDispositionService;
  let other: OutboxNotificationDispositionService;
  let world: Awaited<ReturnType<typeof seedWorld>>;

  beforeAll(async () => {
    if (
      !process.env.TEST_DATABASE_NAME?.startsWith('mawall_test_') ||
      !process.env.DATABASE_URL
    )
      throw new Error('Disposable database required');
    const config = configuration();
    prisma = harness.createPrisma(config);
    control = harness.createPrisma(config);
    await Promise.all([prisma.onModuleInit(), control.onModuleInit()]);
    service = new OutboxNotificationDispositionService(
      prisma,
      new IdempotencyService(prisma),
      harness.tenantContext,
      config,
    );
    other = new OutboxNotificationDispositionService(
      control,
      new IdempotencyService(control),
      harness.tenantContext,
      config,
    );
  });
  beforeEach(async () => {
    world = await seedWorld(prisma);
  });
  afterEach(async () => {
    // Keep immutable evidence, but no runnable synthetic queue may leak into
    // other integration suites sharing this disposable database.
    await harness.runInTenant(world.tenantId, () =>
      control.outboxEvent.deleteMany({
        where: {
          tenantId: world.tenantId,
          status: { not: 'SUPERSEDED_NOTIFICATION' },
          closureDispositions: { none: {} },
        },
      }),
    );
  });
  // Receipts/envelopes are intentionally append-only. The harness drops the
  // whole disposable database after this suite; tests must not disable guards.
  afterAll(async () => {
    await Promise.all([prisma.onModuleDestroy(), control.onModuleDestroy()]);
  });
  const scoped = <T>(operation: () => T) =>
    harness.runInTenant(world.tenantId, operation);

  it('preview writes nothing; applies exact pairs with durable receipts and no financial change, replay is identical', async () => {
    const before = await scoped(() => snapshot(prisma, world.tenantId));
    const preview = await service.preview(world.scope);
    expect(await scoped(() => snapshot(prisma, world.tenantId))).toEqual(
      before,
    );
    expect(preview.pairs[0].evidenceKind).toBe('OWNER_ATTESTATION');
    const input = applyInput(preview);
    const key = randomUUID();
    const result = await service.apply(input, 'operator-fixture', key);
    expect(result.disposed).toBe(2);
    expect(await other.apply(input, 'operator-fixture', key)).toEqual(result);
    const after = await scoped(() => snapshot(prisma, world.tenantId));
    expect(after.refunds).toEqual(before.refunds);
    expect(after.charges).toEqual(before.charges);
    expect(after.inbox).toEqual(before.inbox);
    expect(after.receipts).toHaveLength(2);
    expect(after.audits).toHaveLength(before.audits.length + 1);
    for (const original of before.events.filter((e) =>
      world.scope.eventIds.includes(e.id),
    )) {
      const changed = after.events.find((e) => e.id === original.id)!;
      expect(changed).toEqual({
        ...original,
        status: 'SUPERSEDED_NOTIFICATION',
        updatedAt: changed.updatedAt,
      });
      expect(changed.publishedAt).toBeNull();
    }
    await expect(
      service.apply(
        { ...input, reason: 'Different approved reason' },
        'operator-fixture',
        key,
      ),
    ).rejects.toBeDefined();
  });

  it('serializes two administrators: one command wins and the second cannot duplicate receipts', async () => {
    const input = applyInput(await service.preview(world.scope));
    const results = await Promise.allSettled([
      service.apply(input, 'operator-a', randomUUID()),
      other.apply(input, 'operator-b', randomUUID()),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(
      await scoped(() =>
        prisma.outboxNotificationDisposition.count({
          where: { tenantId: world.tenantId },
        }),
      ),
    ).toBe(2);
  });

  it('rejects incomplete/foreign/changed proof and rolls back an entire multi-pair batch', async () => {
    const second = await scoped(() =>
      seedPair(prisma, world.tenantId, world.branchId, false),
    );
    const scope = {
      ...world.scope,
      eventIds: [...world.scope.eventIds, ...second.eventIds],
    };
    const input = applyInput(await service.preview(scope));
    await scoped(() =>
      prisma.auditLog.updateMany({
        where: { tenantId: world.tenantId, id: second.auditId },
        data: { after: { status: 'SUCCEEDED', outcome: 'REFUNDED' } },
      }),
    );
    await expect(
      service.apply(input, 'operator-fixture', randomUUID()),
    ).rejects.toMatchObject({
      response: { code: 'OUTBOX_DISPOSITION_CLOSURE_AUDIT_INVALID' },
    });
    expect(
      await scoped(() =>
        prisma.outboxNotificationDisposition.count({
          where: { tenantId: world.tenantId },
        }),
      ),
    ).toBe(0);
    expect(
      await scoped(() =>
        prisma.outboxEvent.count({
          where: { tenantId: world.tenantId, status: 'DEAD_LETTER' },
        }),
      ),
    ).toBe(2);
    await expect(
      service.preview({
        ...scope,
        eventIds: [world.scope.eventIds[0], second.eventIds[1]],
      }),
    ).rejects.toMatchObject({
      response: { code: 'OUTBOX_DISPOSITION_INCOMPLETE_PAIR' },
    });
    await expect(
      service.preview({ ...world.scope, branchId: randomUUID() }),
    ).rejects.toMatchObject({
      response: { code: 'OUTBOX_DISPOSITION_SCOPE_MISMATCH' },
    });
  });

  it('stale preview is rejected even for a still eligible notification', async () => {
    const input = applyInput(await service.preview(world.scope));
    await scoped(() =>
      prisma.outboxEvent.updateMany({
        where: { tenantId: world.tenantId, id: world.scope.eventIds[0] },
        data: {
          lastError: 'class=ChangedEvidence fingerprint=abcdef0123456789',
        },
      }),
    );
    await expect(
      service.apply(input, 'operator-fixture', randomUUID()),
    ).rejects.toMatchObject({
      response: { code: 'OUTBOX_DISPOSITION_PREVIEW_STALE' },
    });
    expect(
      await scoped(() =>
        prisma.outboxNotificationDisposition.count({
          where: { tenantId: world.tenantId },
        }),
      ),
    ).toBe(0);
  });

  it.each(['PROCESSING', 'PUBLISHED', 'FAILED'] as const)(
    'rejects original notification in %s state',
    async (status) => {
      await scoped(() =>
        prisma.outboxEvent.updateMany({
          where: { tenantId: world.tenantId, id: world.scope.eventIds[0] },
          data: {
            status,
            ...(status === 'PROCESSING'
              ? { lockedAt: new Date(), lockedBy: 'concurrent-relay' }
              : {}),
            ...(status === 'PUBLISHED'
              ? { publishedAt: new Date(), lastError: null }
              : {}),
          },
        }),
      );
      await expect(service.preview(world.scope)).rejects.toMatchObject({
        response: { code: 'OUTBOX_DISPOSITION_EVENT_NOT_ELIGIBLE' },
      });
    },
  );

  it('rejects captured payment, tampered Inbox proof and already consumed legacy notification', async () => {
    await scoped(() =>
      prisma.paymentCharge.updateMany({
        where: { tenantId: world.tenantId, id: world.chargeId },
        data: { paidAt: new Date() },
      }),
    );
    await expect(service.preview(world.scope)).rejects.toMatchObject({
      response: { code: 'OUTBOX_DISPOSITION_CAPTURE_CONFLICT' },
    });
    await scoped(() =>
      prisma.paymentCharge.updateMany({
        where: { tenantId: world.tenantId, id: world.chargeId },
        data: { paidAt: null },
      }),
    );
    await scoped(() =>
      prisma.inboxMessage.updateMany({
        where: { tenantId: world.tenantId, id: world.inboxId },
        data: { envelopeHash: 'f'.repeat(64) },
      }),
    );
    await expect(service.preview(world.scope)).rejects.toMatchObject({
      response: { code: 'OUTBOX_DISPOSITION_INBOX_PROOF_MISSING' },
    });
    await scoped(() =>
      prisma.inboxMessage.create({
        data: {
          tenantId: world.tenantId,
          branchId: world.branchId,
          consumer: CONSUMER,
          eventId: world.scope.eventIds[0],
          envelopeHash: 'a'.repeat(64),
        },
      }),
    );
    await expect(service.preview(world.scope)).rejects.toMatchObject({
      response: { code: 'OUTBOX_DISPOSITION_ALREADY_CONSUMED' },
    });
  });

  it('late real Inbox processing cannot produce any effect after disposition', async () => {
    const original = await scoped(() =>
      prisma.outboxEvent.findFirstOrThrow({
        where: { tenantId: world.tenantId, id: world.scope.eventIds[0] },
      }),
    );
    await service.apply(
      applyInput(await service.preview(world.scope)),
      'operator-fixture',
      randomUUID(),
    );
    const handler = jest.fn();
    const inbox = new InboxService(control, new MetricsService());
    await expect(
      scoped(() => inbox.process(delivery(original), handler)),
    ).rejects.toBeDefined();
    expect(handler).not.toHaveBeenCalled();
  });

  it('concurrent Inbox delivery commits first, disposition revalidates and refuses the batch', async () => {
    const input = applyInput(await service.preview(world.scope));
    let release!: () => void;
    let inserted!: () => void;
    const ready = new Promise<void>((resolve) => {
      inserted = resolve;
    });
    const unblock = new Promise<void>((resolve) => {
      release = resolve;
    });
    const receipt = scoped(() =>
      control.$transaction(async (tx) => {
        await tx.inboxMessage.create({
          data: {
            tenantId: world.tenantId,
            branchId: world.branchId,
            consumer: CONSUMER,
            eventId: world.scope.eventIds[0],
            envelopeHash: 'a'.repeat(64),
          },
        });
        inserted();
        await unblock;
      }),
    );
    await ready;
    const apply = service.apply(input, 'operator-fixture', randomUUID());
    // Allow the apply to reach its row lock; releasing is deterministic even
    // when it has not yet queued, because it then observes the committed Inbox.
    release();
    await receipt;
    await expect(apply).rejects.toMatchObject({
      response: { code: 'OUTBOX_DISPOSITION_ALREADY_CONSUMED' },
    });
  });

  it('relay skips disposed predecessors, only publishes the new successor; metrics keep a separate terminal count', async () => {
    const input = applyInput(await service.preview(world.scope));
    const publisher = {
      publish: jest
        .fn<Promise<void>, [PublishableOutboxEvent]>()
        .mockResolvedValue(undefined),
    };
    const relay = new OutboxService(control, configuration(), publisher);
    const successor = await scoped(() =>
      prisma.outboxEvent.create({
        data: {
          tenantId: world.tenantId,
          branchId: world.branchId,
          aggregateType: 'RefundIntent',
          aggregateId: world.intentId,
          eventType: 'payment.refund.completed',
          topic: 'billing.v1',
          partitionKey: `${world.tenantId}:${world.branchId}:${world.intentId}`,
          payload: { proof: 'new-successor' },
          availableAt: new Date('1990-01-01'),
          createdAt: new Date('1990-01-01T00:00:03Z'),
        },
      }),
    );
    await globalRelay(() => relay.flushPending(1));
    expect(publisher).toBeDefined();
    expect(
      publisher.publish.mock.calls.some(([event]) => event.id === successor.id),
    ).toBe(false);
    await service.apply(input, 'operator-fixture', randomUUID());
    publisher.publish.mockClear();
    await globalRelay(() => relay.flushPending(100));
    const ids = publisher.publish.mock.calls.map(([event]) => event.id);
    expect(ids).toContain(successor.id);
    expect(ids.some((id) => world.scope.eventIds.includes(id))).toBe(false);
    const metrics = new MetricsService();
    const observe = jest.spyOn(metrics, 'observeOutbox');
    const observability = new OutboxObservabilityService(
      control,
      configuration(),
      metrics,
      harness.tenantContext,
    );
    observability.onModuleInit();
    try {
      await observability.refreshNow();
      expect(
        observe.mock.calls.at(-1)?.[0].events.SUPERSEDED_NOTIFICATION,
      ).toBeGreaterThanOrEqual(2);
    } finally {
      await observability.onModuleDestroy();
      await relay.onModuleDestroy();
    }
  });

  it('retention excludes original envelopes and supporting closure; database rejects all receipt/terminal rewrites', async () => {
    await service.apply(
      applyInput(await service.preview(world.scope)),
      'operator-fixture',
      randomUUID(),
    );
    expect(
      (await purgePublished(prisma, world)).deletedByResource[
        'outbox-published'
      ],
    ).toBe(0);
    expect(
      RETENTION_RESOURCES.find(
        (r) => r.model === 'OutboxNotificationDisposition',
      )?.disposition,
    ).toBe('ARCHIVE_ONLY');
    await expect(
      scoped(() =>
        prisma.outboxNotificationDisposition.deleteMany({
          where: { tenantId: world.tenantId },
        }),
      ),
    ).rejects.toBeDefined();
    await expect(
      scoped(() =>
        prisma.outboxNotificationDisposition.updateMany({
          where: { tenantId: world.tenantId },
          data: { reason: 'tamper with audit' },
        }),
      ),
    ).rejects.toBeDefined();
    await expect(
      scoped(() =>
        prisma.outboxEvent.updateMany({
          where: { tenantId: world.tenantId, id: world.scope.eventIds[0] },
          data: { status: 'PUBLISHED' },
        }),
      ),
    ).rejects.toBeDefined();
    await expect(
      scoped(() =>
        prisma.outboxEvent.deleteMany({ where: { tenantId: world.tenantId } }),
      ),
    ).rejects.toBeDefined();
  });

  it('real retention preserves both closure kinds before preview/apply while deleting unrelated published events', async () => {
    const operatorClosed = await scoped(() =>
      seedPair(prisma, world.tenantId, world.branchId, false),
    );
    const unrelated = await scoped(() =>
      seedPublished(prisma, world, {
        eventType: 'payment.refund.completed',
      }),
    );
    const result = await purgePublished(prisma, world);
    expect(result.deletedByResource['outbox-published']).toBe(1);
    expect(
      await scoped(() =>
        prisma.outboxEvent.count({
          where: { tenantId: world.tenantId, id: unrelated.id },
        }),
      ),
    ).toBe(0);
    const preview = await service.preview({
      ...world.scope,
      eventIds: [...world.scope.eventIds, ...operatorClosed.eventIds],
    });
    expect(preview.pairs.map((pair) => pair.evidenceKind).sort()).toEqual([
      'OPERATOR_NO_CAPTURE',
      'OWNER_ATTESTATION',
    ]);
    expect(
      (
        await service.apply(
          applyInput(preview),
          'operator-fixture',
          randomUUID(),
        )
      ).disposed,
    ).toBe(4);
    expect(
      (await purgePublished(prisma, world)).deletedByResource[
        'outbox-published'
      ],
    ).toBe(0);
  });

  it.each(['PENDING', 'PROCESSING', 'FAILED', 'DEAD_LETTER'] as const)(
    'preserves closure while even one legacy half is unresolved (%s), without granting preview eligibility',
    async (status) => {
      await scoped(async () => {
        await prisma.outboxEvent.deleteMany({
          where: { tenantId: world.tenantId, id: world.scope.eventIds[1] },
        });
        await prisma.outboxEvent.updateMany({
          where: { tenantId: world.tenantId, id: world.scope.eventIds[0] },
          data: {
            status,
            lockedAt: status === 'PROCESSING' ? new Date() : null,
            lockedBy: status === 'PROCESSING' ? 'fixture-relay' : null,
          },
        });
      });
      expect(
        (await purgePublished(prisma, world)).deletedByResource[
          'outbox-published'
        ],
      ).toBe(0);
      expect(
        await scoped(() =>
          prisma.outboxEvent.count({
            where: { tenantId: world.tenantId, id: world.closureId },
          }),
        ),
      ).toBe(1);
      await expect(service.preview(world.scope)).rejects.toMatchObject({
        response: { code: 'OUTBOX_DISPOSITION_SCOPE_MISMATCH' },
      });
    },
  );

  it('does not retain closures for another aggregate, branch, kind or topic; cleanup remains scoped', async () => {
    const branch = await scoped(() =>
      prisma.branch.create({
        data: {
          tenantId: world.tenantId,
          name: 'Other fixture branch',
          slug: `branch-${randomUUID()}`,
        },
      }),
    );
    const disposable = await scoped(() =>
      Promise.all([
        seedPublished(prisma, world, { aggregateId: randomUUID() }),
        seedPublished(prisma, { ...world, branchId: branch.id }),
        seedPublished(prisma, world, { aggregateType: 'UnrelatedAggregate' }),
        seedPublished(prisma, world, { topic: 'unrelated.v1' }),
      ]),
    );
    expect(
      (await purgePublished(prisma, world)).deletedByResource[
        'outbox-published'
      ],
    ).toBe(3);
    expect(
      await scoped(() =>
        prisma.outboxEvent.count({
          where: {
            tenantId: world.tenantId,
            branchId: branch.id,
            id: disposable[1].id,
          },
        }),
      ),
    ).toBe(1);
    expect(
      (await purgePublished(prisma, { ...world, branchId: branch.id }))
        .deletedByResource['outbox-published'],
    ).toBe(1);
    expect((await service.preview(world.scope)).pairs).toHaveLength(1);
  });

  it('a pending notification in another tenant does not retain an otherwise disposable closure', async () => {
    const foreign = await seedWorld(prisma);
    try {
      const disposable = await harness.runInTenant(foreign.tenantId, () =>
        seedPublished(prisma, { ...foreign, intentId: world.intentId }),
      );
      expect(
        (await purgePublished(prisma, foreign)).deletedByResource[
          'outbox-published'
        ],
      ).toBe(1);
      expect(
        await harness.runInTenant(foreign.tenantId, () =>
          prisma.outboxEvent.count({
            where: { tenantId: foreign.tenantId, id: disposable.id },
          }),
        ),
      ).toBe(0);
      expect((await service.preview(foreign.scope)).pairs).toHaveLength(1);
      expect((await service.preview(world.scope)).pairs).toHaveLength(1);
    } finally {
      await harness.runInTenant(foreign.tenantId, () =>
        prisma.outboxEvent.deleteMany({
          where: { tenantId: foreign.tenantId },
        }),
      );
    }
  });

  it('an old closure without unresolved legacy notifications remains deletable', async () => {
    await scoped(() =>
      prisma.outboxEvent.updateMany({
        where: { tenantId: world.tenantId, id: { in: world.scope.eventIds } },
        data: { status: 'PUBLISHED', publishedAt: new Date('1990-01-02') },
      }),
    );
    expect(
      (await purgePublished(prisma, world)).deletedByResource[
        'outbox-published'
      ],
    ).toBe(3);
    expect(
      await scoped(() =>
        prisma.outboxEvent.count({ where: { tenantId: world.tenantId } }),
      ),
    ).toBe(0);
    expect(
      await scoped(() =>
        prisma.inboxMessage.count({
          where: { tenantId: world.tenantId, id: world.inboxId },
        }),
      ),
    ).toBe(1);
  });

  it('preserves a matching null-branch proof for investigation without retaining a concrete branch lookalike', async () => {
    const unscoped = {
      tenantId: world.tenantId,
      branchId: null,
      intentId: randomUUID(),
    };
    const closure = await scoped(() => seedPublished(prisma, unscoped));
    const pending = await scoped(() =>
      prisma.outboxEvent.create({
        data: {
          tenantId: world.tenantId,
          branchId: null,
          aggregateType: 'RefundIntent',
          aggregateId: unscoped.intentId,
          eventType: 'payment.refund.requested',
          topic: 'restaurant.payments.v1',
          partitionKey: 'legacy-unscoped-fixture',
          payload: {},
          status: 'PENDING',
        },
      }),
    );
    await scoped(() =>
      seedPublished(prisma, { ...unscoped, branchId: world.branchId }),
    );
    expect(
      (await purgePublished(prisma, { ...world, branchId: null }))
        .deletedByResource['outbox-published'],
    ).toBe(1);
    expect(
      await scoped(() =>
        prisma.outboxEvent.count({
          where: { tenantId: world.tenantId, id: closure.id },
        }),
      ),
    ).toBe(1);
    await scoped(() =>
      prisma.outboxEvent.deleteMany({
        where: { tenantId: world.tenantId, id: pending.id },
      }),
    );
    expect(
      (await purgePublished(prisma, { ...world, branchId: null }))
        .deletedByResource['outbox-published'],
    ).toBe(1);
  });

  it('concurrent retention and disposition cannot remove the closure between pending and durable proof', async () => {
    const input = applyInput(await service.preview(world.scope));
    let release!: () => void;
    let locked!: () => void;
    const ready = new Promise<void>((resolve) => {
      locked = resolve;
    });
    const unblock = new Promise<void>((resolve) => {
      release = resolve;
    });
    const blocker = scoped(() =>
      control.$transaction(async (tx) => {
        await tx.$queryRaw(
          Prisma.sql`SELECT "id" FROM "RefundIntent" WHERE "tenantId" = ${world.tenantId} AND "branchId" = ${world.branchId} AND "id" = ${world.intentId} FOR UPDATE`,
        );
        locked();
        await unblock;
      }),
    );
    await ready;
    const apply = service.apply(input, 'operator-fixture', randomUUID());
    // Apply is held at its first row lock. Purge must preserve the supporting
    // envelope on the pending side; after commit the durable receipt takes over.
    let purged: Awaited<ReturnType<typeof purgePublished>>;
    try {
      purged = await purgePublished(control, world);
    } finally {
      release();
      await blocker;
    }
    expect(purged.deletedByResource['outbox-published']).toBe(0);
    expect((await apply).disposed).toBe(2);
    expect(
      (await purgePublished(control, world)).deletedByResource[
        'outbox-published'
      ],
    ).toBe(0);
    expect(
      await scoped(() =>
        prisma.outboxEvent.count({
          where: { tenantId: world.tenantId, id: world.closureId },
        }),
      ),
    ).toBe(1);
  });
});

async function seedWorld(prisma: PrismaService) {
  const tenantId = randomUUID();
  const branchId = randomUUID();
  await harness.createTenant(prisma, {
    data: {
      id: tenantId,
      name: 'Outbox disposition fixture',
      slug: `outbox-disposition-${randomUUID()}`,
    },
  });
  return harness.runInTenant(tenantId, async () => {
    await prisma.branch.create({
      data: {
        id: branchId,
        tenantId,
        name: 'Fixture',
        slug: `branch-${randomUUID()}`,
      },
    });
    const pair = await seedPair(prisma, tenantId, branchId, true);
    return {
      ...pair,
      tenantId,
      branchId,
      scope: { tenantId, branchId, eventIds: pair.eventIds },
    };
  });
}

async function seedPair(
  prisma: PrismaService,
  tenantId: string,
  branchId: string,
  ownerAttested: boolean,
) {
  const ticket = await prisma.publicOrderTicket.create({
    data: {
      tenantId,
      branchId,
      clientRequestId: randomUUID(),
      trackingTokenHash: randomUUID().replaceAll('-', ''),
      status: 'EXPIRED',
      channel: 'DELIVERY',
      customerName: 'Synthetic fixture',
      customerPhone: '+5511999999999',
      paymentIntent: 'PIX_ONLINE',
      itemsSnapshot: [],
      subtotalCents: 1000,
      totalCents: 1000,
      menuEtag: randomUUID(),
      expiresAt: new Date('2000-01-01'),
      sourceIpHash: randomUUID().replaceAll('-', ''),
    },
  });
  const charge = await prisma.paymentCharge.create({
    data: {
      tenantId,
      branchId,
      publicOrderTicketId: ticket.id,
      provider: 'mercadopago',
      environment: 'sandbox',
      rail: 'PIX',
      amountCents: 1000,
      status: 'EXPIRED',
      createdBy: 'fixture',
    },
  });
  const completedAt = new Date('1990-01-01T00:00:02Z');
  const intent = await prisma.refundIntent.create({
    data: {
      tenantId,
      branchId,
      paymentChargeId: charge.id,
      publicOrderTicketId: ticket.id,
      commandId: randomUUID(),
      reason: 'Fixture expired order',
      amountCents: 1000,
      provider: 'mercadopago',
      status: 'SUCCEEDED',
      outcome: 'NOT_CAPTURED',
      providerRefundedCents: 0,
      completedAt,
      createdBy: 'fixture',
    },
  });
  const action = ownerAttested
    ? 'payment.refund.dead_letter_owner_attested'
    : 'payment.refund.dead_letter_closed';
  const audit = await prisma.auditLog.create({
    data: {
      tenantId,
      branchId,
      userId: 'closure-operator',
      action,
      entity: 'RefundIntent',
      entityId: intent.id,
      after: {
        status: 'SUCCEEDED',
        outcome: 'NOT_CAPTURED',
        completedAt: completedAt.toISOString(),
      },
      metadata: {
        reason: 'Reviewed synthetic proof',
        ...(ownerAttested
          ? {
              operator: 'Fixture owner',
              ownerStatementSha256: 'a'.repeat(64),
              providerRead: false,
              providerMoneyMovement: false,
            }
          : {}),
      },
    },
  });
  const base = {
    tenantId,
    branchId,
    aggregateType: 'RefundIntent',
    aggregateId: intent.id,
    topic: 'restaurant.payments.v1',
    partitionKey: `${tenantId}:${branchId}:${intent.id}`,
    payload: { refundIntentId: intent.id },
    availableAt: new Date('1990-01-01'),
  };
  const requested = await prisma.outboxEvent.create({
    data: {
      ...base,
      eventType: 'payment.refund.requested',
      status: 'DEAD_LETTER',
      attempts: 10,
      lastError: 'class=KafkaError fingerprint=0123456789abcdef',
      createdAt: new Date('1990-01-01'),
    },
  });
  const deadLetter = await prisma.outboxEvent.create({
    data: {
      ...base,
      eventType: 'payment.refund.dead_lettered',
      status: 'PENDING',
      attempts: 0,
      createdAt: new Date('1990-01-01T00:00:01Z'),
    },
  });
  const closure = await prisma.outboxEvent.create({
    data: {
      ...base,
      eventType: action,
      status: 'PUBLISHED',
      publishedAt: completedAt,
      topic: 'billing.v1',
      partitionKey: partitionKeyForEvent({
        tenantId,
        branchId,
        aggregateType: 'RefundIntent',
        aggregateId: intent.id,
      }),
      payload: {
        refundIntentId: intent.id,
        paymentChargeId: charge.id,
        status: 'SUCCEEDED',
        outcome: 'NOT_CAPTURED',
      },
      createdAt: completedAt,
    },
  });
  const inbox = await prisma.inboxMessage.create({
    data: {
      tenantId,
      branchId,
      consumer: CONSUMER,
      eventId: closure.id,
      envelopeHash: fingerprintInboxDelivery(delivery(closure)),
    },
  });
  return {
    eventIds: [requested.id, deadLetter.id],
    intentId: intent.id,
    chargeId: charge.id,
    auditId: audit.id,
    inboxId: inbox.id,
    closureId: closure.id,
  };
}

function seedPublished(
  prisma: PrismaService,
  scope: { tenantId: string; branchId: string | null; intentId: string },
  overrides: Partial<
    Pick<
      Prisma.OutboxEventUncheckedCreateInput,
      'aggregateId' | 'aggregateType' | 'topic' | 'eventType'
    >
  > = {},
) {
  return prisma.outboxEvent.create({
    data: {
      tenantId: scope.tenantId,
      branchId: scope.branchId,
      aggregateType: 'RefundIntent',
      aggregateId: scope.intentId,
      eventType: 'payment.refund.dead_letter_closed',
      topic: 'billing.v1',
      partitionKey: partitionKeyForEvent({
        ...scope,
        aggregateType: 'RefundIntent',
        aggregateId: scope.intentId,
      }),
      payload: {},
      status: 'PUBLISHED',
      publishedAt: new Date('1990-01-01'),
      ...overrides,
    },
  });
}

function purgePublished(
  prisma: PrismaService,
  scope: { tenantId: string; branchId: string | null },
) {
  const retention = new RetentionService(
    prisma,
    () => new Date('2026-10-24T02:00:00Z'),
  );
  return harness.tenantContext.runWithSystemScope(
    RETENTION_SCHEDULER_SYSTEM_SCOPE,
    () =>
      retention.purge({
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        requestedBy: 'outbox-retention-test',
        dataClass: 'TECHNICAL_TRANSIENT',
        batchSize: 100,
        purgeEnabled: true,
        confirmation: retentionPurgeConfirmation(scope, 'TECHNICAL_TRANSIENT'),
      }),
  );
}

function delivery(event: OutboxEvent) {
  return {
    consumer: CONSUMER,
    topic: event.topic,
    partitionKey: event.partitionKey,
    event: {
      id: event.id,
      tenantId: event.tenantId,
      branchId: event.branchId,
      eventType: event.eventType,
      eventVersion: event.eventVersion,
      aggregateType: event.aggregateType,
      aggregateId: event.aggregateId,
      payload: event.payload,
      metadata: event.metadata,
      createdAt: event.createdAt.toISOString(),
    },
  };
}

function applyInput(
  preview: Awaited<ReturnType<OutboxNotificationDispositionService['preview']>>,
): DisposeOutboxNotificationsDto {
  return {
    tenantId: preview.tenantId,
    branchId: preview.branchId,
    eventIds: preview.eventIds,
    batchDigest: preview.batchDigest,
    confirmation: preview.confirmation,
    changeRecordId: 'CHG-fixture-approved',
    changeRecordSha256: 'b'.repeat(64),
    reason: 'Approved legacy notification disposition fixture',
  };
}

async function snapshot(prisma: PrismaService, tenantId: string) {
  const [events, refunds, charges, inbox, receipts, audits] = await Promise.all(
    [
      prisma.outboxEvent.findMany({
        where: { tenantId },
        orderBy: { id: 'asc' },
      }),
      prisma.refundIntent.findMany({
        where: { tenantId },
        orderBy: { id: 'asc' },
      }),
      prisma.paymentCharge.findMany({
        where: { tenantId },
        orderBy: { id: 'asc' },
      }),
      prisma.inboxMessage.findMany({
        where: { tenantId },
        orderBy: { id: 'asc' },
      }),
      prisma.outboxNotificationDisposition.findMany({
        where: { tenantId },
        orderBy: { id: 'asc' },
      }),
      prisma.auditLog.findMany({ where: { tenantId }, orderBy: { id: 'asc' } }),
    ],
  );
  return { events, refunds, charges, inbox, receipts, audits };
}

function globalRelay<T>(callback: () => T): T {
  return harness.tenantContext.runWithSystemScope(
    {
      name: 'background-job-execution',
      owner: 'BackgroundJobProcessor.process',
      subject: 'outbox.relay',
      reason: 'Isolated outbox disposal relay proof',
    },
    callback,
  );
}

function configuration(): ConfigService {
  const values: Record<string, unknown> = {
    DATABASE_URL: process.env.DATABASE_URL,
    DATABASE_POOL_SIZE: 5,
    NODE_ENV: 'test',
    TENANT_GUARD_MODE: 'enforce',
    KAFKA_ENABLED: 'true',
    KAFKA_CONSUMER_GROUP_ID: CONSUMER,
    OUTBOX_OBSERVABILITY_INTERVAL_MS: 600_000,
  };
  return {
    get: (key: string, fallback?: unknown) => values[key] ?? fallback,
    getOrThrow: (key: string) => {
      if (!(key in values)) throw new Error('Missing test config');
      return values[key];
    },
  } as ConfigService;
}

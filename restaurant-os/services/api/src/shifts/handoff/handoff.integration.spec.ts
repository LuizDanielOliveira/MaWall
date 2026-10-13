import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import { AuditLogService } from '../../audit/audit.service';
import { PrismaService } from '../../database/prisma.service';
import { TenantContextService } from '../../database/tenant-context.service';
import { IdempotencyService } from '../../domain-events/idempotency.service';
import { HandoffService, type HandoffActor } from './handoff.service';
import { HANDOFF_PERMISSIONS } from './handoff.types';

jest.setTimeout(60_000);

describe('Shift handoff PostgreSQL receipt boundary', () => {
  let prisma: PrismaService;
  let peer: PrismaService;
  let context: TenantContextService;
  let service: HandoffService;
  let peerService: HandoffService;
  let audit: AuditLogService;
  const tenantIds: string[] = [];
  const system = <T>(fn: () => T) =>
    context.runWithSystemScope(
      {
        name: 'test-fixture',
        owner: 'TenantIsolationTestHarness',
        reason: 'Isolated handoff fixtures and lock proof',
      },
      fn,
    );
  const scoped = <T>(actor: HandoffActor, fn: () => T) =>
    context.runWithTenant(actor.user.tenantId, fn);

  beforeAll(async () => {
    const databaseUrl = process.env.DATABASE_URL;
    if (
      !databaseUrl ||
      !/^mawall_test_[a-z0-9_]+$/i.test(process.env.TEST_DATABASE_NAME ?? '')
    )
      throw new Error('Disposable test database context is required');
    const config = {
      get: (key: string, fallback?: unknown) =>
        key === 'DATABASE_URL'
          ? databaseUrl
          : key === 'NODE_ENV'
            ? 'test'
            : key === 'DATABASE_POOL_SIZE'
              ? 4
              : key === 'TENANT_GUARD_MODE'
                ? 'enforce'
                : fallback,
      getOrThrow: () => databaseUrl,
    } as unknown as ConfigService;
    context = new TenantContextService(config);
    prisma = new PrismaService(config, context);
    peer = new PrismaService(config, context);
    await Promise.all([prisma.onModuleInit(), peer.onModuleInit()]);
    audit = new AuditLogService(prisma);
    service = new HandoffService(prisma, audit, new IdempotencyService(prisma));
    peerService = new HandoffService(
      peer,
      new AuditLogService(peer),
      new IdempotencyService(peer),
    );
  });
  afterEach(() => jest.restoreAllMocks());
  afterAll(async () => {
    if (prisma) {
      await system(async () => {
        await prisma.shiftHandoff.deleteMany({
          where: { tenantId: { in: tenantIds } },
        });
        await prisma.idempotencyKey.deleteMany({
          where: { tenantId: { in: tenantIds } },
        });
        await prisma.deliveryIncident.deleteMany({
          where: { tenantId: { in: tenantIds } },
        });
        await prisma.kitchenTicket.deleteMany({
          where: { tenantId: { in: tenantIds } },
        });
        await prisma.tenant.deleteMany({ where: { id: { in: tenantIds } } });
      });
      await Promise.all([prisma.onModuleDestroy(), peer.onModuleDestroy()]);
    }
  });

  async function fixture(): Promise<HandoffActor> {
    return system(async () => {
      const tenant = await prisma.tenant.create({
        data: { name: 'Handoff test', slug: randomUUID() },
      });
      tenantIds.push(tenant.id);
      const branch = await prisma.branch.create({
        data: { tenantId: tenant.id, name: 'Branch', slug: randomUUID() },
      });
      const user = await prisma.user.create({
        data: {
          tenantId: tenant.id,
          branchId: branch.id,
          name: 'Operator',
          email: `${randomUUID()}@mawall.invalid`,
          passwordHash: 'integration-test-hash',
        },
      });
      return {
        user: {
          tenantId: tenant.id,
          branchId: branch.id,
          sub: user.id,
          email: user.email,
        },
        permissions: [...HANDOFF_PERMISSIONS],
      };
    });
  }
  async function bill(actor: HandoffActor) {
    const order = await prisma.order.create({
      data: {
        tenantId: actor.user.tenantId,
        branchId: actor.user.branchId!,
        createdBy: actor.user.sub,
        channel: 'TAKEAWAY',
      },
    });
    return prisma.bill.create({
      data: {
        tenantId: actor.user.tenantId,
        branchId: actor.user.branchId!,
        totalCents: 2500,
        orderId: order.id,
        channel: 'TAKEAWAY',
      },
    });
  }
  async function dto(actor: HandoffActor) {
    return {
      snapshotVersion: (await service.context(actor)).snapshot.version,
      notes: [],
    };
  }
  function deferred() {
    let resolve!: () => void;
    const promise = new Promise<void>((done) => {
      resolve = done;
    });
    return { promise, resolve };
  }

  it('creates and receives one receipt concurrently without changing canonical bills', async () => {
    const actor = await fixture();
    await scoped(actor, async () => {
      const before = await bill(actor);
      const input = {
        ...(await dto(actor)),
        notes: [
          {
            domain: 'money' as const,
            text: 'Conferir conta ao assumir o caixa',
            sourceRef: `bill:${before.id}`,
          },
        ],
      };
      const key = randomUUID();
      const receipts = await Promise.all([
        service.create(actor, key, input),
        peerService.create(actor, key, input),
      ]);
      expect(receipts[0].id).toBe(receipts[1].id);
      const ackKey = randomUUID();
      const acks = await Promise.all([
        service.acknowledge(actor, ackKey, receipts[0].id),
        peerService.acknowledge(actor, ackKey, receipts[0].id),
      ]);
      expect(acks.every((row) => row.receivedBy === actor.user.sub)).toBe(true);
      expect(
        await prisma.bill.findFirst({
          where: { tenantId: actor.user.tenantId, id: before.id },
        }),
      ).toEqual(before);
      expect(
        await prisma.shiftHandoff.count({
          where: { tenantId: actor.user.tenantId },
        }),
      ).toBe(1);
      expect(
        await prisma.auditLog.count({
          where: {
            tenantId: actor.user.tenantId,
            action: 'shift.handoff.received',
          },
        }),
      ).toBe(1);
      const anotherKey = await service.acknowledge(
        actor,
        randomUUID(),
        receipts[0].id,
      );
      expect(anotherKey.receivedAt).toBe(acks[0].receivedAt);
    });
  });

  it('isolates tenants and branches for history, receipt and acknowledgement', async () => {
    const actor = await fixture();
    const foreign = await fixture();
    const receipt = await scoped(actor, async () =>
      service.create(actor, randomUUID(), await dto(actor)),
    );
    const branch = await scoped(actor, () =>
      prisma.branch.create({
        data: {
          tenantId: actor.user.tenantId,
          name: 'Other branch',
          slug: randomUUID(),
        },
      }),
    );
    for (const other of [
      foreign,
      { ...actor, user: { ...actor.user, branchId: branch.id } },
    ]) {
      await scoped(other, async () => {
        expect((await service.context(other)).recentReceipts).toEqual([]);
        await expect(service.get(other, receipt.id)).rejects.toBeInstanceOf(
          NotFoundException,
        );
        await expect(
          service.acknowledge(other, randomUUID(), receipt.id),
        ).rejects.toBeInstanceOf(NotFoundException);
      });
    }
  });

  it('requires every permission again before the same idempotency key can replay', async () => {
    const actor = await fixture();
    await scoped(actor, async () => {
      const input = await dto(actor);
      const key = randomUUID();
      const receipt = await service.create(actor, key, input);
      const ackKey = randomUUID();
      await service.acknowledge(actor, ackKey, receipt.id);
      for (const permission of HANDOFF_PERMISSIONS) {
        const denied = {
          ...actor,
          permissions: actor.permissions.filter(
            (value) => value !== permission,
          ),
        };
        await expect(service.create(denied, key, input)).rejects.toBeInstanceOf(
          ForbiddenException,
        );
        await expect(
          service.acknowledge(denied, ackKey, receipt.id),
        ).rejects.toBeInstanceOf(ForbiddenException);
        await expect(service.context(denied)).rejects.toBeInstanceOf(
          ForbiddenException,
        );
      }
      await expect(
        service.create(actor, key, {
          ...input,
          notes: [{ domain: 'money', text: 'Outro conteúdo' }],
        }),
      ).rejects.toBeInstanceOf(ConflictException);
    });
  });

  it('shows changed evidence and rejects creation/acknowledgement after a bill changes', async () => {
    const actor = await fixture();
    await scoped(actor, async () => {
      const source = await bill(actor);
      const input = await dto(actor);
      const receipt = await service.create(actor, randomUUID(), input);
      await prisma.bill.updateMany({
        where: { tenantId: actor.user.tenantId, id: source.id },
        data: { paidCents: 500, status: 'PARTIALLY_PAID' },
      });
      expect((await service.get(actor, receipt.id)).changedSinceSnapshot).toBe(
        true,
      );
      await expect(
        service.create(actor, randomUUID(), input),
      ).rejects.toMatchObject({ response: { code: 'HANDOFF_SOURCE_CHANGED' } });
      await expect(
        service.acknowledge(actor, randomUUID(), receipt.id),
      ).rejects.toMatchObject({ response: { code: 'HANDOFF_SOURCE_CHANGED' } });
      expect((await service.get(actor, receipt.id)).receivedBy).toBeNull();
    });
  });

  it('rejects a stale snapshot even if the source did not change', async () => {
    const actor = await fixture();
    await scoped(actor, async () => {
      const receipt = await service.create(
        actor,
        randomUUID(),
        await dto(actor),
      );
      const snapshot = {
        ...receipt.snapshot,
        freshUntil: new Date(Date.now() - 1_000).toISOString(),
      };
      await prisma.shiftHandoff.updateMany({
        where: { tenantId: actor.user.tenantId, id: receipt.id },
        data: { snapshot },
      });
      await expect(
        service.acknowledge(actor, randomUUID(), receipt.id),
      ).rejects.toMatchObject({ response: { code: 'HANDOFF_STALE' } });
      expect((await service.get(actor, receipt.id)).snapshotFresh).toBe(false);
    });
  });

  it('marks a source beyond the bound unknown, never an empty or complete snapshot', async () => {
    const actor = await fixture();
    await scoped(actor, async () => {
      for (let index = 0; index < 51; index += 1) await bill(actor);
      const result = await service.context(actor);
      expect(result.snapshot.domains[0]).toMatchObject({
        key: 'money',
        status: 'unknown',
        reason: 'limit',
      });
      expect(result.snapshot.domains[0].items).toHaveLength(50);
      await expect(
        service.create(actor, randomUUID(), {
          snapshotVersion: result.snapshot.version,
          notes: [],
        }),
      ).rejects.toMatchObject({ response: { code: 'HANDOFF_SOURCE_UNKNOWN' } });
    });
  });

  it('includes open delivery incidents without copying free-text evidence or inventing an entity', async () => {
    const actor = await fixture();
    await scoped(actor, async () => {
      const incident = await prisma.deliveryIncident.create({
        data: {
          tenantId: actor.user.tenantId,
          branchId: actor.user.branchId!,
          attemptNo: 1,
          kind: 'COURIER_UNABLE',
          runId: randomUUID(),
          source: 'OPERATOR',
          reportedBy: actor.user.sub,
          status: 'OPEN',
          severity: 'CRITICAL',
          note: 'Private incident text',
          instruction: 'Private instruction',
          instructionSeq: 1,
          instructionAt: new Date(),
          instructionBy: actor.user.sub,
        },
      });
      const result = await service.context(actor);
      expect(result.snapshot.domains[1].items).toContainEqual(
        expect.objectContaining({
          sourceRef: `delivery-incident:${incident.id}`,
          destination: {
            section: 'delivery',
            entity: 'incident',
            entityId: incident.id,
          },
        }),
      );
      expect(JSON.stringify(result)).not.toContain('Private');
    });
  });

  it('keeps a failed read unknown instead of publishing zero pendencies', async () => {
    const actor = await fixture();
    await scoped(actor, async () => {
      const unavailable = new HandoffService(
        {
          $transaction: () => Promise.reject(new Error('test unavailable')),
          shiftHandoff: prisma.shiftHandoff,
        } as unknown as PrismaService,
        audit,
        new IdempotencyService(prisma),
      );
      const result = await unavailable.context(actor);
      expect(
        result.snapshot.domains.every(
          (domain) =>
            domain.status === 'unknown' && domain.reason === 'unavailable',
        ),
      ).toBe(true);
    });
  });

  it('minimizes production and delivery records while tracking canonical state changes', async () => {
    const actor = await fixture();
    await scoped(actor, async () => {
      const orderBill = await bill(actor);
      const station = await prisma.kitchenStation.create({
        data: {
          tenantId: actor.user.tenantId,
          branchId: actor.user.branchId!,
          name: 'Private station label',
        },
      });
      const ticket = await prisma.kitchenTicket.create({
        data: {
          tenantId: actor.user.tenantId,
          branchId: actor.user.branchId!,
          orderId: orderBill.orderId!,
          kitchenStationId: station.id,
        },
      });
      const delivery = await prisma.deliveryOrder.create({
        data: {
          tenantId: actor.user.tenantId,
          branchId: actor.user.branchId!,
          code: 'D-TEST',
          customerName: 'Private customer',
          addressLine: 'Private address',
          latitude: 0,
          longitude: 0,
        },
      });
      const before = await service.context(actor);
      expect(before.snapshot.domains[1].items).toContainEqual(
        expect.objectContaining({
          sourceRef: `delivery:${delivery.id}`,
          destination: {
            section: 'delivery',
            entity: 'delivery',
            entityId: delivery.id,
          },
        }),
      );
      expect(before.snapshot.domains[2].items).toContainEqual(
        expect.objectContaining({
          sourceRef: `kitchen-ticket:${ticket.id}`,
          responsible: { kind: 'station', ref: station.id },
        }),
      );
      expect(JSON.stringify(before)).not.toContain('Private');
      const receipt = await service.create(actor, randomUUID(), {
        snapshotVersion: before.snapshot.version,
        notes: [],
      });
      await prisma.kitchenTicket.updateMany({
        where: { tenantId: actor.user.tenantId, id: ticket.id },
        data: { status: 'IN_PREPARATION', startedAt: new Date() },
      });
      await expect(
        service.acknowledge(actor, randomUUID(), receipt.id),
      ).rejects.toMatchObject({ response: { code: 'HANDOFF_SOURCE_CHANGED' } });
      expect(
        (
          await prisma.deliveryOrder.findFirst({
            where: { tenantId: actor.user.tenantId, id: delivery.id },
          })
        )?.status,
      ).toBe('PENDING');
    });
  });

  it('validates note scope, length, controls and recognized personal data', async () => {
    const actor = await fixture();
    await scoped(actor, async () => {
      const input = await dto(actor);
      for (const text of [
        'x'.repeat(501),
        'linha\nnova',
        'contato pessoa@example.com',
        '',
      ]) {
        await expect(
          service.create(actor, randomUUID(), {
            ...input,
            notes: [{ domain: 'money', text }],
          }),
        ).rejects.toBeInstanceOf(BadRequestException);
      }
      await expect(
        service.create(actor, randomUUID(), {
          ...input,
          notes: [
            {
              domain: 'money',
              text: 'Conferir',
              sourceRef: `bill:${randomUUID()}`,
            },
          ],
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(
        await prisma.shiftHandoff.count({
          where: { tenantId: actor.user.tenantId },
        }),
      ).toBe(0);
    });
  });

  it('keeps raw notes out of audit and replay journals and expires access after retention', async () => {
    const actor = await fixture();
    await scoped(actor, async () => {
      const input = {
        ...(await dto(actor)),
        notes: [
          {
            domain: 'production' as const,
            text: 'Conferir bancada antes da abertura',
          },
        ],
      };
      const key = randomUUID();
      const receipt = await service.create(actor, key, input);
      const persisted = await prisma.idempotencyKey.findMany({
        where: { tenantId: actor.user.tenantId },
      });
      const logs = await prisma.auditLog.findMany({
        where: { tenantId: actor.user.tenantId },
      });
      expect(JSON.stringify(persisted)).not.toContain(input.notes[0].text);
      expect(JSON.stringify(logs)).not.toContain(input.notes[0].text);
      await prisma.shiftHandoff.updateMany({
        where: { tenantId: actor.user.tenantId, id: receipt.id },
        data: { createdAt: new Date(Date.now() - 31 * 86_400_000) },
      });
      await expect(service.get(actor, receipt.id)).rejects.toBeInstanceOf(
        NotFoundException,
      );
      await expect(service.create(actor, key, input)).rejects.toBeInstanceOf(
        NotFoundException,
      );
      expect((await service.context(actor)).recentReceipts).toEqual([]);
    });
  });

  it('allows only one responsible actor to receive competing requests', async () => {
    const actor = await fixture();
    await scoped(actor, async () => {
      const user = await prisma.user.create({
        data: {
          tenantId: actor.user.tenantId,
          branchId: actor.user.branchId,
          name: 'Second operator',
          email: `${randomUUID()}@mawall.invalid`,
          passwordHash: 'test-hash',
        },
      });
      const other = {
        ...actor,
        user: { ...actor.user, sub: user.id, email: user.email },
      };
      const receipt = await service.create(
        actor,
        randomUUID(),
        await dto(actor),
      );
      const results = await Promise.allSettled([
        service.acknowledge(actor, randomUUID(), receipt.id),
        peerService.acknowledge(other, randomUUID(), receipt.id),
      ]);
      expect(
        results.filter((result) => result.status === 'fulfilled'),
      ).toHaveLength(1);
      expect(
        results.filter((result) => result.status === 'rejected'),
      ).toHaveLength(1);
      expect(
        await prisma.auditLog.count({
          where: {
            tenantId: actor.user.tenantId,
            action: 'shift.handoff.received',
          },
        }),
      ).toBe(1);
    });
  });

  it('drains an admitted create before a lifecycle writer can update/purge', async () => {
    const actor = await fixture();
    await scoped(actor, async () => {
      const input = await dto(actor);
      const admitted = deferred();
      const resume = deferred();
      const original = audit.createWithin.bind(audit);
      jest
        .spyOn(audit, 'createWithin')
        .mockImplementation(async (tx, entry) => {
          const row = await original(tx, entry);
          if (entry.action === 'shift.handoff.created') {
            admitted.resolve();
            await resume.promise;
          }
          return row;
        });
      const pending = service.create(actor, randomUUID(), input);
      try {
        await Promise.race([
          admitted.promise,
          pending.then(() => {
            throw new Error('Missing audit barrier');
          }),
        ]);
        await expect(
          system(() =>
            peer.$transaction(async (tx) => {
              await tx.$executeRaw`SET LOCAL lock_timeout = '100ms'`;
              await tx.tenant.updateMany({
                where: { id: actor.user.tenantId },
                data: { lifecycleStatus: 'INACTIVE' },
              });
            }),
          ),
        ).rejects.toThrow(/lock timeout/i);
      } finally {
        resume.resolve();
      }
      const receipt = await pending;
      await system(() =>
        peer.$transaction(async (tx) => {
          await tx.$queryRaw`SELECT "id" FROM "Tenant" WHERE "id" = ${actor.user.tenantId} FOR UPDATE`;
          await tx.tenant.updateMany({
            where: { id: actor.user.tenantId },
            data: { lifecycleStatus: 'INACTIVE' },
          });
          await tx.shiftHandoff.deleteMany({
            where: { tenantId: actor.user.tenantId },
          });
        }),
      );
      await expect(service.get(actor, receipt.id)).rejects.toBeInstanceOf(
        NotFoundException,
      );
      await expect(
        service.create(actor, randomUUID(), input),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(
        await prisma.shiftHandoff.count({
          where: { tenantId: actor.user.tenantId },
        }),
      ).toBe(0);
    });
  });

  it('waits behind a lifecycle update and rejects after the new state commits', async () => {
    const actor = await fixture();
    await scoped(actor, async () => {
      const input = await dto(actor);
      const changed = deferred();
      const release = deferred();
      const transition = peer.$transaction(async (tx) => {
        await tx.tenant.updateMany({
          where: { id: actor.user.tenantId },
          data: { lifecycleStatus: 'SUSPENDED' },
        });
        changed.resolve();
        await release.promise;
      });
      await changed.promise;
      const pending = service.create(actor, randomUUID(), input).then(
        () => null,
        (error: unknown) => error,
      );
      try {
        const deadline = Date.now() + 5_000;
        let blocked = false;
        while (Date.now() < deadline) {
          const rows = await system(
            () =>
              peer.$queryRaw<
                { n: number }[]
              >`SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock' AND query LIKE '%Tenant%FOR SHARE%'`,
          );
          if (rows[0].n > 0) {
            blocked = true;
            break;
          }
          await new Promise((done) => setTimeout(done, 20));
        }
        expect(blocked).toBe(true);
      } finally {
        release.resolve();
      }
      await transition;
      expect(await pending).toBeInstanceOf(ForbiddenException);
      expect(
        await prisma.shiftHandoff.count({
          where: { tenantId: actor.user.tenantId },
        }),
      ).toBe(0);
    });
  });

  it('enforces tenant/branch and author ownership with PostgreSQL constraints', async () => {
    const actor = await fixture();
    const foreign = await fixture();
    const receipt = await scoped(actor, async () =>
      service.create(actor, randomUUID(), await dto(actor)),
    );
    await system(async () => {
      const base = {
        tenantId: actor.user.tenantId,
        branchId: actor.user.branchId!,
        createdBy: actor.user.sub,
        snapshot: receipt.snapshot as unknown as Prisma.InputJsonValue,
        snapshotHash: receipt.snapshot.version,
        notes: [],
        expiresAt: new Date(Date.now() + 60_000),
      };
      await expect(
        prisma.shiftHandoff.create({
          data: { ...base, branchId: foreign.user.branchId! },
        }),
      ).rejects.toThrow(/foreign key/i);
      await expect(
        prisma.shiftHandoff.create({
          data: { ...base, createdBy: foreign.user.sub },
        }),
      ).rejects.toThrow(/foreign key/i);
    });
  });
});

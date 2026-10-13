import { randomUUID } from 'node:crypto';
import { ConflictException, NotFoundException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { AuditLogService } from '../../audit/audit.service';
import { PrismaService } from '../../database/prisma.service';
import { TenantContextService } from '../../database/tenant-context.service';
import { IdempotencyService } from '../../domain-events/idempotency.service';
import { RestaurantMemoryService } from './restaurant-memory.service';

jest.setTimeout(60_000);

describe('Restaurant memory PostgreSQL boundary', () => {
  let prisma: PrismaService;
  let tenantContext: TenantContextService;
  let service: RestaurantMemoryService;
  const tenantIds: string[] = [];
  let owner: {
    tenantId: string;
    branchId: string;
    subjectId: string;
    permissions: string[];
  };
  let secondBranch: string;
  let foreign: typeof owner;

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
    tenantContext = new TenantContextService(config);
    prisma = new PrismaService(config, tenantContext);
    await prisma.onModuleInit();
    service = new RestaurantMemoryService(
      prisma,
      new AuditLogService(prisma),
      config,
      new IdempotencyService(prisma),
    );
    owner = await fixture();
    foreign = await fixture();
    secondBranch = (
      await tenantContext.runWithTenant(owner.tenantId, () =>
        prisma.branch.create({
          data: {
            tenantId: owner.tenantId,
            name: 'Second branch',
            slug: randomUUID(),
          },
        }),
      )
    ).id;
  });

  afterAll(async () => {
    if (prisma) {
      await tenantContext.runWithSystemScope(
        {
          name: 'test-fixture',
          owner: 'TenantIsolationTestHarness',
          reason: 'Cleanup isolated memory test fixtures',
        },
        async () => {
          await prisma.idempotencyKey.deleteMany({
            where: { tenantId: { in: tenantIds } },
          });
          await prisma.tenant.deleteMany({ where: { id: { in: tenantIds } } });
        },
      );
      await prisma.onModuleDestroy();
    }
  });

  it('enforces branch visibility and tenant boundaries for list and delete', async () => {
    const note = await tenantContext.runWithTenant(owner.tenantId, () =>
      service.create(
        { ...owner, idempotencyKey: randomUUID() },
        { texto: 'Meta de CMV: 30%', kind: 'META' },
      ),
    );
    await tenantContext.runWithTenant(owner.tenantId, async () => {
      expect(
        (await service.list({ ...owner, branchId: secondBranch })).notes,
      ).toEqual([]);
      await expect(
        service.remove(
          { ...owner, branchId: secondBranch, idempotencyKey: randomUUID() },
          note.id,
        ),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
    await tenantContext.runWithTenant(foreign.tenantId, async () => {
      expect((await service.list(foreign)).notes).toEqual([]);
      await expect(
        service.remove({ ...foreign, idempotencyKey: randomUUID() }, note.id),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  it('saves tenant notes shared between branches but never between tenants', async () => {
    const note = await tenantContext.runWithTenant(owner.tenantId, () =>
      service.create(
        { ...owner, idempotencyKey: randomUUID() },
        { texto: 'Priorizar fornecedores locais', scope: 'TENANT' },
      ),
    );
    await tenantContext.runWithTenant(owner.tenantId, async () => {
      expect(
        (await service.list({ ...owner, branchId: secondBranch })).notes.map(
          (item) => item.id,
        ),
      ).toContain(note.id);
    });
    await tenantContext.runWithTenant(foreign.tenantId, async () => {
      expect(
        (await service.list(foreign)).notes.map((item) => item.id),
      ).not.toContain(note.id);
    });
  });

  it('one idempotent save, hard delete, and no note text in the journal or audit', async () => {
    await tenantContext.runWithTenant(owner.tenantId, async () => {
      const key = randomUUID();
      const texto = 'Preferir embalagem retornavel';
      const first = await service.create(
        { ...owner, idempotencyKey: key },
        { texto },
      );
      const repeated = await service.create(
        { ...owner, idempotencyKey: key },
        { texto },
      );
      expect(first).toEqual(repeated);
      expect(
        await prisma.aiRestaurantMemory.count({
          where: { tenantId: owner.tenantId, texto },
        }),
      ).toBe(1);
      const deletionKey = randomUUID();
      await service.remove({ ...owner, idempotencyKey: deletionKey }, first.id);
      await expect(
        service.remove({ ...owner, idempotencyKey: deletionKey }, first.id),
      ).resolves.toEqual({ deleted: true });
      expect(
        await prisma.aiRestaurantMemory.count({
          where: { tenantId: owner.tenantId, id: first.id },
        }),
      ).toBe(0);
      await expect(
        service.create({ ...owner, idempotencyKey: key }, { texto }),
      ).rejects.toBeInstanceOf(NotFoundException);
      const audits = await prisma.auditLog.findMany({
        where: { tenantId: owner.tenantId, entityId: first.id },
      });
      expect(audits.map((entry) => entry.action).sort()).toEqual([
        'assistant.memory.created',
        'assistant.memory.deleted',
      ]);
      expect(JSON.stringify(audits)).not.toContain(texto);
      const journals = await prisma.idempotencyKey.findMany({
        where: { tenantId: owner.tenantId, key: { in: [key, deletionKey] } },
      });
      expect(journals).toHaveLength(2);
      expect(JSON.stringify(journals)).not.toContain(texto);
    });
  });

  it('concurrent saves cannot exceed the per-branch 40-note limit', async () => {
    await tenantContext.runWithTenant(foreign.tenantId, async () => {
      await prisma.aiRestaurantMemory.createMany({
        data: Array.from({ length: 39 }, (_, index) => ({
          tenantId: foreign.tenantId,
          branchId: foreign.branchId,
          scope: 'BRANCH',
          kind: 'META',
          texto: `Meta operacional ${index}`,
          createdByUserId: foreign.subjectId,
        })),
      });
      const results = await Promise.allSettled([
        service.create(
          { ...foreign, idempotencyKey: randomUUID() },
          { texto: 'Priorizar compras locais' },
        ),
        service.create(
          { ...foreign, idempotencyKey: randomUUID() },
          { texto: 'Reduzir desperdicio' },
        ),
      ]);
      expect(
        results.filter((result) => result.status === 'fulfilled'),
      ).toHaveLength(1);
      expect(
        results
          .filter((result) => result.status === 'rejected')
          .map((result) => result.reason as unknown)[0],
      ).toBeInstanceOf(ConflictException);
      expect(
        await prisma.aiRestaurantMemory.count({
          where: { tenantId: foreign.tenantId, branchId: foreign.branchId },
        }),
      ).toBe(40);
    });
  });

  it('inherits source permissions, invalidates changed/deleted sources and excludes expired notes', async () => {
    const scoped = await fixture();
    await tenantContext.runWithTenant(scoped.tenantId, async () => {
      const conversation = await prisma.aiChatConversation.create({
        data: {
          tenantId: scoped.tenantId,
          branchId: scoped.branchId,
          createdByUserId: scoped.subjectId,
          title: 'Approved source',
          initialRequestId: randomUUID(),
          requiredPermissions: ['report.view', 'settings.manage'],
        },
      });
      const note = await service.create(
        { ...scoped, idempotencyKey: randomUUID() },
        {
          texto: 'Preferir entregas agendadas',
          sourceConversationId: conversation.id,
        },
      );
      expect(
        (await service.context(scoped))?.notes.map((row) => row.id),
      ).toContain(note.id);
      expect(
        await service.context({ ...scoped, permissions: ['report.view'] }),
      ).toBeNull();
      await prisma.aiChatConversation.updateMany({
        where: { tenantId: scoped.tenantId, id: conversation.id },
        data: { updatedAt: new Date(conversation.updatedAt.getTime() + 1_000) },
      });
      expect(await service.context(scoped)).toBeNull();
      expect((await service.list(scoped)).notes[0].validity).toBe(
        'source_changed',
      );
      await prisma.aiChatConversation.deleteMany({
        where: { tenantId: scoped.tenantId, id: conversation.id },
      });
      expect((await service.list(scoped)).notes[0].validity).toBe(
        'source_missing',
      );
      const manual = await service.create(
        { ...scoped, idempotencyKey: randomUUID() },
        { texto: 'Priorizar fornecedores locais' },
      );
      await prisma.aiRestaurantMemory.updateMany({
        where: { tenantId: scoped.tenantId, id: manual.id },
        data: {
          createdAt: new Date(Date.now() - 10_000),
          validUntil: new Date(Date.now() - 1_000),
        },
      });
      expect(await service.context(scoped)).toBeNull();
      expect(
        (await service.list(scoped)).notes.find((row) => row.id === manual.id)
          ?.validity,
      ).toBe('expired');
      await service.remove(
        { ...scoped, idempotencyKey: randomUUID() },
        note.id,
      );
      expect(
        (await service.list(scoped)).notes.map((row) => row.id),
      ).not.toContain(note.id);
    });
  });

  async function fixture() {
    return tenantContext.runWithSystemScope(
      {
        name: 'test-fixture',
        owner: 'TenantIsolationTestHarness',
        reason: 'Seed isolated memory test fixtures',
      },
      async () => {
        const tenant = await prisma.tenant.create({
          data: { name: 'Memory test', slug: randomUUID() },
        });
        tenantIds.push(tenant.id);
        const branch = await prisma.branch.create({
          data: { tenantId: tenant.id, name: 'Branch', slug: randomUUID() },
        });
        const user = await prisma.user.create({
          data: {
            tenantId: tenant.id,
            branchId: branch.id,
            name: 'Test owner',
            email: `${randomUUID()}@mawall.invalid`,
            passwordHash: 'integration-test-hash',
          },
        });
        return {
          tenantId: tenant.id,
          branchId: branch.id,
          subjectId: user.id,
          permissions: ['report.view', 'settings.manage'],
        };
      },
    );
  }

  it('keeps an approved message valid across new turns but invalidates changes to that origin', async () => {
    const scoped = await fixture();
    await tenantContext.runWithTenant(scoped.tenantId, async () => {
      const conversation = await prisma.aiChatConversation.create({
        data: {
          tenantId: scoped.tenantId,
          branchId: scoped.branchId,
          createdByUserId: scoped.subjectId,
          title: 'Source',
          initialRequestId: randomUUID(),
        },
      });
      const base = {
        tenantId: scoped.tenantId,
        branchId: scoped.branchId,
        conversationId: conversation.id,
        createdByUserId: scoped.subjectId,
      };
      const question = await prisma.aiChatMessage.create({
        data: {
          ...base,
          role: 'USER',
          content: 'Preferências',
          clientRequestId: randomUUID(),
          requestStatus: 'COMPLETED',
        },
      });
      const response = await prisma.aiChatMessage.create({
        data: {
          ...base,
          role: 'ASSISTANT',
          source: 'llm',
          content: 'Preferir fornecedores locais',
          replyToMessageId: question.id,
        },
      });
      const note = await service.create(
        { ...scoped, idempotencyKey: randomUUID() },
        {
          texto: 'Preferir fornecedores locais',
          sourceConversationId: conversation.id,
        },
      );
      const saved = await prisma.aiRestaurantMemory.findFirstOrThrow({
        where: { tenantId: scoped.tenantId, id: note.id },
      });
      expect(saved.sourceMessageId).toBe(response.id);
      await prisma.aiChatConversation.updateMany({
        where: { tenantId: scoped.tenantId, id: conversation.id },
        data: {
          title: 'Another turn',
          updatedAt: new Date(conversation.updatedAt.getTime() + 1_000),
        },
      });
      const context = await service.context(scoped);
      expect(context?.notes.map((item) => item.id)).toContain(note.id);
      await service.assertCurrent(scoped, context!.notes);
      await prisma.aiChatMessage.updateMany({
        where: { tenantId: scoped.tenantId, id: response.id },
        data: {
          content: 'Origem corrigida',
          updatedAt: new Date(response.updatedAt.getTime() + 1_000),
        },
      });
      expect(await service.context(scoped)).toBeNull();
      await expect(
        service.assertCurrent(scoped, context!.notes),
      ).rejects.toMatchObject({
        response: { code: 'AI_MEMORY_CONTEXT_CHANGED' },
      });
    });
  });
});

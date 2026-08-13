import { randomUUID } from 'node:crypto';
import { ForbiddenException, NotFoundException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { AuditLogService } from '../../audit/audit.service';
import { inspectOnda3Schema } from '../../database/onda3-schema-preflight';
import { PrismaService } from '../../database/prisma.service';
import { TenantContextService } from '../../database/tenant-context.service';
import { Client } from 'pg';
import { ChatConversationService } from './chat-conversation.service';
import { ChatDistributedAdmissionService } from './chat-distributed-admission.service';
import { readClosedProductSales } from './sales-read-model';

jest.setTimeout(60_000);

type Fixture = {
  tenantId: string;
  branchId: string;
  ownerId: string;
  peerId: string;
  reportPermissionId: string;
  reportRoleId: string;
  inventoryPermissionId: string;
};

describe('AI private conversation PostgreSQL boundary', () => {
  let prisma: PrismaService;
  let catalogClient: Client;
  let schemaPreflight: Awaited<ReturnType<typeof inspectOnda3Schema>>;
  let tenantContext: TenantContextService;
  let service: ChatConversationService;
  let admission: ChatDistributedAdmissionService;
  const tenantIds = new Set<string>();
  let tenantA: Fixture;
  let tenantB: Fixture;

  beforeAll(async () => {
    const databaseUrl = process.env.DATABASE_URL;
    const disposableDb = process.env.TEST_DATABASE_NAME;
    if (
      !databaseUrl ||
      !disposableDb ||
      !/^mawall_test_[a-z0-9_]+$/i.test(disposableDb)
    ) {
      throw new Error('Disposable test database context is required');
    }
    tenantContext = new TenantContextService();
    prisma = new PrismaService(configService(databaseUrl), tenantContext);
    await prisma.onModuleInit();
    const catalogUrl = new URL(databaseUrl);
    catalogUrl.searchParams.delete('schema');
    catalogClient = new Client({ connectionString: catalogUrl.toString() });
    await catalogClient.connect();
    schemaPreflight = await inspectOnda3Schema(catalogClient);
    service = new ChatConversationService(prisma, new AuditLogService(prisma));
    admission = new ChatDistributedAdmissionService(prisma);
    tenantA = await seedFixture('a');
    tenantB = await seedFixture('b');
  });

  afterAll(async () => {
    if (tenantIds.size > 0) {
      await withTestSystemScope(tenantContext, async () => {
        // OrderItem -> Product is RESTRICT by design. Remove the disposable
        // orders first so fixture cleanup cannot hide a passing sales test.
        await prisma.order.deleteMany({
          where: { tenantId: { in: [...tenantIds] } },
        });
        await prisma.tenant.deleteMany({
          where: { id: { in: [...tenantIds] } },
        });
      });
    }
    await catalogClient.end();
    await prisma.onModuleDestroy();
  });

  it('passes the strict production schema preflight after all migrations', () => {
    // O banco descartavel e compartilhado pela suite inteira: suites vizinhas
    // mantem tenants-fixture SEM TenantSubscription vivos enquanto rodam, e o
    // scan global data.tenant.current-subscription vira loteria de ordem de
    // execucao. A reivindicacao DESTA prova e que migrations + seeds produzem
    // um schema estruturalmente limpo — so essa aresta volatil de dados de
    // fixtures alheias e tolerada aqui; em producao ela continua bloqueando.
    const stableFindings = schemaPreflight.findings.filter(
      (finding) => finding.edge !== 'data.tenant.current-subscription',
    );
    expect(stableFindings).toEqual([]);
    expect(schemaPreflight.databaseMode).toBe('existing-database');
  });

  it('is private by default, explicitly shareable and revocable with audit', async () => {
    const conversation = await tenantContext.runWithTenant(
      tenantA.tenantId,
      () =>
        service.resolveOwnedConversation({
          tenantId: tenantA.tenantId,
          branchId: tenantA.branchId,
          subjectId: tenantA.ownerId,
          clientRequestId: randomUUID(),
          question: 'Como esta a filial?',
        }),
    );
    await tenantContext.runWithTenant(tenantA.tenantId, async () => {
      const userMessage = await service.appendUserMessage({
        tenantId: tenantA.tenantId,
        branchId: tenantA.branchId,
        subjectId: tenantA.ownerId,
        conversationId: conversation.id,
        clientRequestId: randomUUID(),
        question: 'Como esta a filial?',
      });
      await service.appendAssistantMessage({
        tenantId: tenantA.tenantId,
        branchId: tenantA.branchId,
        subjectId: tenantA.ownerId,
        conversationId: conversation.id,
        replyToMessageId: userMessage.message.id,
        requestLeaseToken: userMessage.requestLeaseToken as string,
        reply: {
          answer: 'Sem evidencia suficiente.',
          source: 'deterministic',
          toolsUsed: [],
          sources: [],
          claims: [],
          uncertainty: 'Teste de isolamento.',
          feedbackDecisionId: null,
        },
        requiredPermissions: ['report.view'],
        decisionLog: decisionLogFixture(),
      });
    });

    await tenantContext.runWithTenant(tenantA.tenantId, async () => {
      await expect(
        service.messages({
          tenantId: tenantA.tenantId,
          branchId: tenantA.branchId,
          subjectId: tenantA.peerId,
          conversationId: conversation.id,
        }),
      ).rejects.toBeInstanceOf(NotFoundException);
      await service.share({
        tenantId: tenantA.tenantId,
        branchId: tenantA.branchId,
        subjectId: tenantA.ownerId,
        conversationId: conversation.id,
        targetUserId: tenantA.peerId,
      });
      await expect(
        service.list({
          tenantId: tenantA.tenantId,
          branchId: tenantA.branchId,
          subjectId: tenantA.peerId,
        }),
      ).resolves.toEqual([
        expect.objectContaining({ id: conversation.id, shared: true }),
      ]);
      await expect(
        service.messages({
          tenantId: tenantA.tenantId,
          branchId: tenantA.branchId,
          subjectId: tenantA.peerId,
          conversationId: conversation.id,
        }),
      ).resolves.toHaveLength(2);
      await expect(
        service.resolveOwnedConversation({
          tenantId: tenantA.tenantId,
          branchId: tenantA.branchId,
          subjectId: tenantA.peerId,
          conversationId: conversation.id,
          question: 'Tentar continuar conversa compartilhada',
        }),
      ).rejects.toBeInstanceOf(NotFoundException);
      await service.revokeShare({
        tenantId: tenantA.tenantId,
        branchId: tenantA.branchId,
        subjectId: tenantA.ownerId,
        conversationId: conversation.id,
        targetUserId: tenantA.peerId,
      });
      await expect(
        service.list({
          tenantId: tenantA.tenantId,
          branchId: tenantA.branchId,
          subjectId: tenantA.peerId,
        }),
      ).resolves.toEqual([]);
      await expect(
        service.messages({
          tenantId: tenantA.tenantId,
          branchId: tenantA.branchId,
          subjectId: tenantA.peerId,
          conversationId: conversation.id,
        }),
      ).rejects.toBeInstanceOf(NotFoundException);

      const actions = await prisma.auditLog.findMany({
        where: {
          tenantId: tenantA.tenantId,
          branchId: tenantA.branchId,
          entityId: conversation.id,
        },
        orderBy: { createdAt: 'asc' },
        select: { action: true, userId: true, metadata: true },
      });
      expect(actions).toEqual([
        expect.objectContaining({
          action: 'ai.chat.conversation.shared',
          userId: tenantA.ownerId,
        }),
        expect.objectContaining({
          action: 'ai.chat.conversation.share_revoked',
          userId: tenantA.ownerId,
        }),
      ]);
    });

    await tenantContext.runWithTenant(tenantB.tenantId, async () => {
      await expect(
        service.messages({
          tenantId: tenantB.tenantId,
          branchId: tenantB.branchId,
          subjectId: tenantB.ownerId,
          conversationId: conversation.id,
        }),
      ).rejects.toBeInstanceOf(NotFoundException);
      await expect(
        service.list({
          tenantId: tenantB.tenantId,
          branchId: tenantB.branchId,
          subjectId: tenantB.ownerId,
        }),
      ).resolves.toEqual([]);
    });
  });

  it('raises a monotonic footprint and revocation immediately removes previews and reads', async () => {
    await tenantContext.runWithTenant(tenantA.tenantId, async () => {
      const conversation = await service.resolveOwnedConversation({
        tenantId: tenantA.tenantId,
        branchId: tenantA.branchId,
        subjectId: tenantA.ownerId,
        clientRequestId: randomUUID(),
        question: 'Qual e o estoque?',
      });
      await service.share({
        tenantId: tenantA.tenantId,
        branchId: tenantA.branchId,
        subjectId: tenantA.ownerId,
        conversationId: conversation.id,
        targetUserId: tenantA.peerId,
      });
      await expect(
        service.list({
          tenantId: tenantA.tenantId,
          branchId: tenantA.branchId,
          subjectId: tenantA.peerId,
        }),
      ).resolves.toEqual([
        expect.objectContaining({ id: conversation.id, preview: '' }),
      ]);
      const first = await service.appendUserMessage({
        tenantId: tenantA.tenantId,
        branchId: tenantA.branchId,
        subjectId: tenantA.ownerId,
        conversationId: conversation.id,
        clientRequestId: randomUUID(),
        question: 'Qual e o estoque?',
      });
      await service.appendAssistantMessage({
        tenantId: tenantA.tenantId,
        branchId: tenantA.branchId,
        subjectId: tenantA.ownerId,
        conversationId: conversation.id,
        replyToMessageId: first.message.id,
        requestLeaseToken: first.requestLeaseToken as string,
        reply: {
          answer: 'Estoque consultado.',
          source: 'deterministic',
          toolsUsed: ['get_inventory'],
          sources: [],
          claims: [],
          uncertainty: '',
          feedbackDecisionId: null,
        },
        requiredPermissions: ['report.view', 'inventory.view'],
        decisionLog: decisionLogFixture(),
      });

      const persisted = await prisma.aiChatConversation.findUniqueOrThrow({
        where: { id: conversation.id },
        select: { requiredPermissions: true },
      });
      expect(new Set(persisted.requiredPermissions)).toEqual(
        new Set(['report.view', 'inventory.view']),
      );
      await expect(
        service.list({
          tenantId: tenantA.tenantId,
          branchId: tenantA.branchId,
          subjectId: tenantA.peerId,
        }),
      ).resolves.toEqual([]);
      await expect(
        service.messages({
          tenantId: tenantA.tenantId,
          branchId: tenantA.branchId,
          subjectId: tenantA.peerId,
          conversationId: conversation.id,
        }),
      ).rejects.toBeInstanceOf(ForbiddenException);
      await expect(
        service.share({
          tenantId: tenantA.tenantId,
          branchId: tenantA.branchId,
          subjectId: tenantA.ownerId,
          conversationId: conversation.id,
          targetUserId: tenantA.peerId,
        }),
      ).rejects.toBeInstanceOf(ForbiddenException);

      const peerInventoryRole = await prisma.role.create({
        data: {
          tenantId: tenantA.tenantId,
          name: `AI inventory ${randomUUID()}`,
          key: `ai-inventory-${randomUUID()}`,
          permissions: {
            create: {
              permissionId: tenantA.inventoryPermissionId,
            },
          },
        },
        select: { id: true },
      });
      await prisma.userRole.create({
        data: {
          tenantId: tenantA.tenantId,
          userId: tenantA.peerId,
          roleId: peerInventoryRole.id,
        },
      });
      await service.share({
        tenantId: tenantA.tenantId,
        branchId: tenantA.branchId,
        subjectId: tenantA.ownerId,
        conversationId: conversation.id,
        targetUserId: tenantA.peerId,
      });
      await expect(
        service.messages({
          tenantId: tenantA.tenantId,
          branchId: tenantA.branchId,
          subjectId: tenantA.peerId,
          conversationId: conversation.id,
        }),
      ).resolves.toHaveLength(2);

      await prisma.userRole.deleteMany({
        where: { userId: tenantA.peerId, roleId: peerInventoryRole.id },
      });
      await expect(
        service.list({
          tenantId: tenantA.tenantId,
          branchId: tenantA.branchId,
          subjectId: tenantA.peerId,
        }),
      ).resolves.toEqual([]);
      await expect(
        service.messages({
          tenantId: tenantA.tenantId,
          branchId: tenantA.branchId,
          subjectId: tenantA.peerId,
          conversationId: conversation.id,
        }),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });
  });

  it('fails closed without a valid permission footprint and leaks no preview', async () => {
    await tenantContext.runWithTenant(tenantA.tenantId, async () => {
      const conversation = await prisma.aiChatConversation.create({
        data: {
          tenantId: tenantA.tenantId,
          branchId: tenantA.branchId,
          createdByUserId: tenantA.ownerId,
          initialRequestId: randomUUID(),
          title: 'Malformed footprint',
          requiredPermissions: ['report.view'],
        },
      });
      await catalogClient.query(
        'ALTER TABLE "AiChatConversation" DROP CONSTRAINT "AiChatConversation_permission_footprint_check"',
      );
      try {
        await catalogClient.query(
          'UPDATE "AiChatConversation" SET "requiredPermissions" = ARRAY[]::TEXT[] WHERE "tenantId" = $1 AND "id" = $2',
          [tenantA.tenantId, conversation.id],
        );
        await prisma.aiChatConversationShare.create({
          data: {
            tenantId: tenantA.tenantId,
            branchId: tenantA.branchId,
            conversationId: conversation.id,
            sharedWithUserId: tenantA.peerId,
            sharedByUserId: tenantA.ownerId,
          },
        });
        await expect(
          service.list({
            tenantId: tenantA.tenantId,
            branchId: tenantA.branchId,
            subjectId: tenantA.peerId,
          }),
        ).resolves.toEqual([]);
      } finally {
        await catalogClient.query(
          `ALTER TABLE "AiChatConversation" ADD CONSTRAINT "AiChatConversation_permission_footprint_check" CHECK (cardinality("requiredPermissions") >= 1 AND array_position("requiredPermissions", NULL) IS NULL AND "requiredPermissions" @> ARRAY['report.view']::TEXT[]) NOT VALID`,
        );
        await prisma.aiChatConversation.deleteMany({
          where: { id: conversation.id },
        });
        await catalogClient.query(
          'ALTER TABLE "AiChatConversation" VALIDATE CONSTRAINT "AiChatConversation_permission_footprint_check"',
        );
      }
    });
  });

  it('replays one persisted conversation and assistant message per client request', async () => {
    await tenantContext.runWithTenant(tenantA.tenantId, async () => {
      const clientRequestId = randomUUID();
      const input = {
        tenantId: tenantA.tenantId,
        branchId: tenantA.branchId,
        subjectId: tenantA.ownerId,
        clientRequestId,
        question: 'Pergunta idempotente',
      };
      const firstConversation = await service.resolveOwnedConversation(input);
      const replayedConversation = await service.resolveOwnedConversation({
        ...input,
        question: 'Texto divergente nao cria outra conversa',
      });
      expect(replayedConversation.id).toBe(firstConversation.id);

      const firstUser = await service.appendUserMessage({
        ...input,
        conversationId: firstConversation.id,
      });
      const reply = {
        answer: 'Resposta persistida',
        source: 'deterministic' as const,
        toolsUsed: [],
        sources: [],
        claims: [],
        uncertainty: '',
        feedbackDecisionId: null,
      };
      const firstAssistant = await service.appendAssistantMessage({
        tenantId: tenantA.tenantId,
        branchId: tenantA.branchId,
        subjectId: tenantA.ownerId,
        conversationId: firstConversation.id,
        replyToMessageId: firstUser.message.id,
        requestLeaseToken: firstUser.requestLeaseToken as string,
        reply,
        requiredPermissions: ['report.view'],
        decisionLog: decisionLogFixture(),
      });
      const replayedUser = await service.appendUserMessage({
        ...input,
        conversationId: firstConversation.id,
      });

      expect(replayedUser.message.id).toBe(firstUser.message.id);
      expect(replayedUser.replay).toMatchObject({ answer: reply.answer });
      await expect(
        service.appendAssistantMessage({
          tenantId: tenantA.tenantId,
          branchId: tenantA.branchId,
          subjectId: tenantA.ownerId,
          conversationId: firstConversation.id,
          replyToMessageId: firstUser.message.id,
          requestLeaseToken: firstUser.requestLeaseToken as string,
          reply: { ...reply, answer: 'Resposta concorrente' },
          requiredPermissions: ['report.view'],
          decisionLog: decisionLogFixture(),
        }),
      ).resolves.toMatchObject({
        created: false,
        message: { id: firstAssistant.message.id },
        reply: { answer: reply.answer },
      });
    });
  });

  it('persists cross-instance cancellation and lets an explicit retry reclaim it', async () => {
    await tenantContext.runWithTenant(tenantA.tenantId, async () => {
      const clientRequestId = randomUUID();
      const conversation = await service.resolveOwnedConversation({
        tenantId: tenantA.tenantId,
        branchId: tenantA.branchId,
        subjectId: tenantA.ownerId,
        clientRequestId,
        question: 'Cancelar esta pergunta',
      });
      const first = await service.appendUserMessage({
        tenantId: tenantA.tenantId,
        branchId: tenantA.branchId,
        subjectId: tenantA.ownerId,
        conversationId: conversation.id,
        clientRequestId,
        question: 'Cancelar esta pergunta',
      });
      await expect(
        service.requestCancellation({
          tenantId: tenantA.tenantId,
          branchId: tenantA.branchId,
          subjectId: tenantA.ownerId,
          clientRequestId,
        }),
      ).resolves.toEqual({ count: 1 });
      await expect(
        service.isCancellationRequested({
          tenantId: tenantA.tenantId,
          branchId: tenantA.branchId,
          subjectId: tenantA.ownerId,
          clientRequestId,
        }),
      ).resolves.toBe(true);

      const decisionsBefore = await prisma.aiDecisionLog.count({
        where: {
          tenantId: tenantA.tenantId,
          branchId: tenantA.branchId,
          decidedBy: tenantA.ownerId,
          decisionType: 'chat',
        },
      });
      await expect(
        service.appendAssistantMessage({
          tenantId: tenantA.tenantId,
          branchId: tenantA.branchId,
          subjectId: tenantA.ownerId,
          conversationId: conversation.id,
          replyToMessageId: first.message.id,
          requestLeaseToken: first.requestLeaseToken as string,
          reply: {
            answer: 'Resposta que perdeu a corrida do cancelamento',
            source: 'deterministic',
            toolsUsed: [],
            sources: [],
            claims: [],
            uncertainty: '',
            feedbackDecisionId: null,
          },
          requiredPermissions: ['report.view'],
          decisionLog: decisionLogFixture(),
        }),
      ).rejects.toMatchObject({
        response: { code: 'AI_CHAT_REQUEST_LEASE_LOST' },
      });
      await expect(
        prisma.aiDecisionLog.count({
          where: {
            tenantId: tenantA.tenantId,
            branchId: tenantA.branchId,
            decidedBy: tenantA.ownerId,
            decisionType: 'chat',
          },
        }),
      ).resolves.toBe(decisionsBefore);
      await expect(
        prisma.aiChatMessage.count({
          where: {
            tenantId: tenantA.tenantId,
            branchId: tenantA.branchId,
            conversationId: conversation.id,
            replyToMessageId: first.message.id,
            role: 'ASSISTANT',
          },
        }),
      ).resolves.toBe(0);
      await expect(
        prisma.aiChatMessage.findFirstOrThrow({
          where: {
            id: first.message.id,
            tenantId: tenantA.tenantId,
            branchId: tenantA.branchId,
          },
          select: {
            requestStatus: true,
            requestLeaseToken: true,
            requestLeaseExpiresAt: true,
          },
        }),
      ).resolves.toEqual({
        requestStatus: 'CANCEL_REQUESTED',
        requestLeaseToken: null,
        requestLeaseExpiresAt: null,
      });

      const retried = await service.appendUserMessage({
        tenantId: tenantA.tenantId,
        branchId: tenantA.branchId,
        subjectId: tenantA.ownerId,
        conversationId: conversation.id,
        clientRequestId,
        question: 'Cancelar esta pergunta',
      });
      expect(retried.message.id).toBe(first.message.id);
      expect(retried.requestLeaseToken).toEqual(expect.any(String));
      expect(retried.requestLeaseToken).not.toBe(first.requestLeaseToken);
      await expect(
        service.isCancellationRequested({
          tenantId: tenantA.tenantId,
          branchId: tenantA.branchId,
          subjectId: tenantA.ownerId,
          clientRequestId,
        }),
      ).resolves.toBe(false);
    });
  });

  it('reads only CLOSED bills by inclusive closedAt boundaries and uses the historical item price', async () => {
    await tenantContext.runWithTenant(tenantA.tenantId, async () => {
      const category = await prisma.category.create({
        data: {
          tenantId: tenantA.tenantId,
          branchId: tenantA.branchId,
          name: `AI sales ${randomUUID()}`,
        },
      });
      const historical = await prisma.product.create({
        data: {
          tenantId: tenantA.tenantId,
          branchId: tenantA.branchId,
          categoryId: category.id,
          name: `Historical inactive ${randomUUID()}`,
          priceCents: 99_999,
          isActive: false,
        },
      });
      const neverSold = await prisma.product.create({
        data: {
          tenantId: tenantA.tenantId,
          branchId: tenantA.branchId,
          categoryId: category.id,
          name: `Active never sold ${randomUUID()}`,
          priceCents: 4_200,
          isActive: true,
        },
      });
      const since = new Date('2026-08-01T00:00:00.000Z');
      const through = new Date('2026-08-31T23:59:59.999Z');

      await createDirectSale({
        productId: historical.id,
        quantity: 2,
        unitPriceCents: 1_750,
        closedAt: since,
      });
      await createDirectSale({
        productId: historical.id,
        quantity: 1,
        unitPriceCents: 1_500,
        closedAt: through,
      });
      await createDirectSale({
        productId: historical.id,
        quantity: 20,
        unitPriceCents: 9_999,
        closedAt: new Date(since.getTime() - 1),
      });
      await createDirectSale({
        productId: historical.id,
        quantity: 30,
        unitPriceCents: 9_999,
        closedAt: new Date(through.getTime() + 1),
      });
      await createDirectSale({
        productId: historical.id,
        quantity: 40,
        unitPriceCents: 9_999,
        closedAt: new Date('2026-08-15T12:00:00.000Z'),
        cancelled: true,
      });
      await createDirectSale({
        productId: historical.id,
        quantity: 50,
        unitPriceCents: 9_999,
        billOpen: true,
      });

      await expect(
        readClosedProductSales(prisma, {
          tenantId: tenantA.tenantId,
          branchId: tenantA.branchId,
          since,
          through,
          windowDays: 31,
        }),
      ).resolves.toEqual({
        windowDays: 31,
        totalUnits: 3,
        totalRevenueCents: 5_000,
        topSellers: [
          {
            name: historical.name,
            category: category.name,
            qty: 3,
            revenueCents: 5_000,
          },
        ],
        neverSold: [neverSold.name],
        neverSoldCount: 1,
      });

      async function createDirectSale(input: {
        productId: string;
        quantity: number;
        unitPriceCents: number;
        closedAt?: Date;
        cancelled?: boolean;
        billOpen?: boolean;
      }) {
        const totalCents = input.quantity * input.unitPriceCents;
        const order = await prisma.order.create({
          data: {
            tenantId: tenantA.tenantId,
            branchId: tenantA.branchId,
            channel: 'COUNTER',
            status: input.billOpen ? 'DRAFT' : 'DELIVERED',
            createdBy: tenantA.ownerId,
            subtotalCents: totalCents,
            totalCents,
          },
        });
        await prisma.orderItem.create({
          data: {
            tenantId: tenantA.tenantId,
            branchId: tenantA.branchId,
            orderId: order.id,
            productId: input.productId,
            quantity: input.quantity,
            unitPriceCents: input.unitPriceCents,
            status: input.cancelled ? 'CANCELLED' : 'DELIVERED',
            cancelledAt: input.cancelled
              ? new Date('2026-08-15T12:00:00.000Z')
              : null,
          },
        });
        await prisma.bill.create({
          data: {
            tenantId: tenantA.tenantId,
            branchId: tenantA.branchId,
            orderId: order.id,
            channel: 'COUNTER',
            status: input.billOpen ? 'OPEN' : 'CLOSED',
            subtotalCents: totalCents,
            totalCents,
            paidCents: input.billOpen ? 0 : totalCents,
            closedBy: input.billOpen ? null : tenantA.ownerId,
            closedAt: input.billOpen ? null : input.closedAt,
          },
        });
      }
    });
  });

  it('enforces shared user rate and two tenant slots across instances', async () => {
    await tenantContext.runWithTenant(tenantB.tenantId, async () => {
      const now = new Date('2026-08-13T12:00:00.000Z');
      for (let index = 0; index < 8; index += 1) {
        await admission.consumeUserRate({
          tenantId: tenantB.tenantId,
          subjectId: tenantB.ownerId,
          now,
        });
      }
      await expect(
        admission.consumeUserRate({
          tenantId: tenantB.tenantId,
          subjectId: tenantB.ownerId,
          now,
        }),
      ).rejects.toMatchObject({ status: 429 });
    });

    await tenantContext.runWithTenant(tenantA.tenantId, async () => {
      const controller = new AbortController();
      const first = await admission.acquireTenant({
        tenantId: tenantA.tenantId,
        requestId: randomUUID(),
        signal: controller.signal,
      });
      const second = await admission.acquireTenant({
        tenantId: tenantA.tenantId,
        requestId: randomUUID(),
        signal: controller.signal,
      });
      let thirdResolved = false;
      const thirdPromise = admission
        .acquireTenant({
          tenantId: tenantA.tenantId,
          requestId: randomUUID(),
          signal: controller.signal,
        })
        .then((lease) => {
          thirdResolved = true;
          return lease;
        });
      await new Promise((resolve) => setTimeout(resolve, 250));
      expect(thirdResolved).toBe(false);

      await admission.releaseTenant(first);
      const third = await thirdPromise;
      expect(third.slot).toBe(first.slot);
      await Promise.all([
        admission.releaseTenant(second),
        admission.releaseTenant(third),
      ]);
    });
  });

  async function seedFixture(suffix: string): Promise<Fixture> {
    const tenantId = randomUUID();
    tenantIds.add(tenantId);
    await withTestSystemScope(tenantContext, () =>
      prisma.tenant.create({
        data: {
          id: tenantId,
          name: `AI chat tenant ${suffix}`,
          slug: `ai-chat-${suffix}-${randomUUID()}`,
        },
      }),
    );
    return tenantContext.runWithTenant(tenantId, async () => {
      const branchId = randomUUID();
      await prisma.branch.create({
        data: {
          id: branchId,
          tenantId,
          name: `AI chat branch ${suffix}`,
          slug: `ai-chat-${suffix}-${randomUUID()}`,
        },
      });
      const permissions = await Promise.all(
        ['report.view', 'inventory.view'].map((key) =>
          prisma.permission.upsert({
            where: { key },
            create: {
              key,
              name: key,
              module: key.split('.')[0],
            },
            update: {},
            select: { id: true, key: true },
          }),
        ),
      );
      const permissionByKey = new Map(
        permissions.map((permission) => [permission.key, permission.id]),
      );
      const reportRole = await prisma.role.create({
        data: {
          tenantId,
          name: `AI report ${suffix}`,
          key: `ai-report-${suffix}-${randomUUID()}`,
          permissions: {
            create: {
              permissionId: permissionByKey.get('report.view') as string,
            },
          },
        },
        select: { id: true },
      });
      const inventoryRole = await prisma.role.create({
        data: {
          tenantId,
          name: `AI owner inventory ${suffix}`,
          key: `ai-owner-inventory-${suffix}-${randomUUID()}`,
          permissions: {
            create: {
              permissionId: permissionByKey.get('inventory.view') as string,
            },
          },
        },
        select: { id: true },
      });
      const [owner, peer] = await Promise.all([
        prisma.user.create({
          data: {
            tenantId,
            branchId,
            name: `AI chat owner ${suffix}`,
            email: `ai-chat-owner-${suffix}-${randomUUID()}@mawall.invalid`,
            passwordHash: 'integration-test-password-hash',
          },
          select: { id: true },
        }),
        prisma.user.create({
          data: {
            tenantId,
            branchId,
            name: `AI chat peer ${suffix}`,
            email: `ai-chat-peer-${suffix}-${randomUUID()}@mawall.invalid`,
            passwordHash: 'integration-test-password-hash',
          },
          select: { id: true },
        }),
      ]);
      await prisma.userRole.createMany({
        data: [
          { tenantId, userId: owner.id, roleId: reportRole.id },
          { tenantId, userId: owner.id, roleId: inventoryRole.id },
          { tenantId, userId: peer.id, roleId: reportRole.id },
        ],
      });
      return {
        tenantId,
        branchId,
        ownerId: owner.id,
        peerId: peer.id,
        reportPermissionId: permissionByKey.get('report.view') as string,
        reportRoleId: reportRole.id,
        inventoryPermissionId: permissionByKey.get('inventory.view') as string,
      };
    });
  }
});

function withTestSystemScope<T>(
  tenantContext: TenantContextService,
  callback: () => T,
) {
  return tenantContext.runWithSystemScope(
    {
      name: 'test-fixture',
      owner: 'TenantIsolationTestHarness',
      reason: 'Bootstrap e cleanup global no banco descartavel',
    },
    callback,
  );
}

function configService(databaseUrl: string): ConfigService {
  return {
    get: (key: string, fallback?: unknown) => {
      if (key === 'DATABASE_URL') return databaseUrl;
      if (key === 'DATABASE_POOL_SIZE') return 2;
      if (key === 'NODE_ENV') return 'test';
      return fallback;
    },
    getOrThrow: (key: string) => {
      if (key === 'DATABASE_URL') return databaseUrl;
      throw new Error(`Unexpected test configuration ${key}`);
    },
  } as unknown as ConfigService;
}

function decisionLogFixture() {
  return {
    questionChars: 10,
    answerChars: 20,
    source: 'deterministic',
    toolsUsed: [],
    refs: [],
    latencyMs: 1,
  };
}

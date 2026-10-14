import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ChatSummaryService } from './chat-summary.service';
import { AuditLogService } from '../../audit/audit.service';
import { PrismaService } from '../../database/prisma.service';
import { TenantContextService } from '../../database/tenant-context.service';
import { onda3PreflightSnapshot } from '../../testing/onda3-preflight-snapshot';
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
    // Ate 15/08/2026 esta prova media o preflight aqui dentro, no meio da suite,
    // e por isso TOLERAVA a aresta `data.tenant.current-subscription`: fixtures
    // de suites vizinhas deixam tenants sem assinatura vivos, e o scan global
    // virava loteria de ordem de execucao. A tolerancia sumiu porque a medicao
    // mudou de lugar: o globalSetup fotografa o banco recem-migrado, antes de
    // qualquer fixture, entao a aresta de DADO volta a ser exigida aqui — o
    // mesmo que producao exige em `db:preflight:onda3:strict`.
    expect(onda3PreflightSnapshot()).toEqual({
      ready: true,
      databaseMode: 'existing-database',
      findings: [],
    });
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

  it('persists one summary across replica races and keeps the last eight turns literal', async () => {
    await tenantContext.runWithTenant(tenantA.tenantId, async () => {
      const scope = {
        tenantId: tenantA.tenantId,
        branchId: tenantA.branchId,
        subjectId: tenantA.ownerId,
      };
      const conversation = await service.resolveOwnedConversation({
        ...scope,
        clientRequestId: randomUUID(),
        question: 'Resumo da conversa longa',
      });
      const messages = Array.from({ length: 30 }, (_, index) => [
        {
          id: randomUUID(),
          tenantId: tenantA.tenantId,
          branchId: tenantA.branchId,
          conversationId: conversation.id,
          createdByUserId: tenantA.ownerId,
          role: 'USER' as const,
          content: `Pergunta ${index + 1}\n  literal  `,
          createdAt: new Date(Date.UTC(2026, 0, 1, 0, index, 0)),
        },
        {
          id: randomUUID(),
          tenantId: tenantA.tenantId,
          branchId: tenantA.branchId,
          conversationId: conversation.id,
          createdByUserId: tenantA.ownerId,
          role: 'ASSISTANT' as const,
          content: `Resposta ${index + 1}`,
          metadata: { promptTokens: 45_000 },
          createdAt: new Date(Date.UTC(2026, 0, 1, 0, index, 1)),
        },
      ]).flat();
      await prisma.aiChatMessage.createMany({
        data: messages.map((row, index) => ({
          ...row,
          tenantId: tenantA.tenantId,
          ...(row.role === 'USER'
            ? {
                clientRequestId: randomUUID(),
                requestStatus: 'COMPLETED' as const,
              }
            : { replyToMessageId: messages[index - 1].id, source: 'llm' }),
        })),
      });
      const summary = {
        decisoes: ['Nova esfiha'],
        metas: ['CMV 30%'],
        perguntasAbertas: [],
        numerosCitados: [],
        preferencias: [],
      };
      let release!: () => void;
      const bothStarted = new Promise<void>((resolve) => {
        release = resolve;
      });
      let calls = 0;
      const run = jest.fn(async () => {
        calls += 1;
        if (calls === 2) release();
        await bothStarted;
        return { text: JSON.stringify(summary) };
      });
      const config = new ConfigService({ AI_CHAT_HISTORY_TOKENS: 40_000 });
      const firstReplica = new ChatSummaryService(
        prisma,
        { run } as never,
        config,
      );
      const secondReplica = new ChatSummaryService(
        prisma,
        { run } as never,
        config,
      );
      const input = {
        ...scope,
        conversationId: conversation.id,
        committedMessageId: messages[messages.length - 1].id,
      };
      const results = await Promise.all([
        firstReplica.summarizeAfterCommit(input),
        secondReplica.summarizeAfterCommit(input),
      ]);
      expect(results.sort()).toEqual([false, true]);
      const stored = await service.readSummary({
        ...scope,
        conversationId: conversation.id,
      });
      expect(stored.summary).toEqual(summary);
      expect(stored.throughMessageId).toBe(messages[43].id);
      expect(stored.updatedAt).not.toBeNull();
      const context = await service.context({
        ...scope,
        conversationId: conversation.id,
      });
      expect(context).toHaveLength(17);
      expect(context[0].content).toContain('Nova esfiha');
      expect(context[1].content).toBe(messages[44].content);
      await expect(
        firstReplica.summarizeAfterCommit({
          ...input,
          committedMessageId: messages[57].id,
        }),
      ).resolves.toBe(false);
      expect(run).toHaveBeenCalledTimes(2);
      expect(
        (
          await service.readSummary({
            ...scope,
            conversationId: conversation.id,
          })
        ).throughMessageId,
      ).toBe(messages[43].id);
    });
  });

  it('repairs historic document permissions, revoking weak shares without deleting history', async () => {
    const fixture = await seedFixture('document-repair');
    await tenantContext.runWithTenant(fixture.tenantId, async () => {
      const scope = {
        tenantId: fixture.tenantId,
        branchId: fixture.branchId,
        subjectId: fixture.ownerId,
      };
      const conversation = await service.resolveOwnedConversation({
        ...scope,
        clientRequestId: randomUUID(),
        question: 'Documento antigo',
      });
      await prisma.aiChatConversation.updateMany({
        where: { tenantId: fixture.tenantId, id: conversation.id },
        data: { attachmentSequence: 1 },
      });
      await service.appendUserMessage({
        ...scope,
        conversationId: conversation.id,
        clientRequestId: randomUUID(),
        question: 'Documento antigo',
        attachmentDigest: 'old-digest',
      });
      await service.share({
        ...scope,
        conversationId: conversation.id,
        targetUserId: fixture.peerId,
      });
      expect(
        await service.messages({
          ...scope,
          subjectId: fixture.peerId,
          conversationId: conversation.id,
        }),
      ).toHaveLength(1);
      const migration = readFileSync(
        resolve(
          __dirname,
          '../../../prisma/migrations/20261013210000_chat_attachment_permission_repair/migration.sql',
        ),
        'utf8',
      );
      // The trigger is already installed by the disposable runner. Re-run only
      // the historical repair statement against the deliberately old fixture.
      const repair = migration.slice(
        migration.indexOf('UPDATE "AiChatConversation" c'),
      );
      await catalogClient.query(repair);
      await catalogClient.query(repair); // Idempotent repair, no permission duplication.
      const saved = await prisma.aiChatConversation.findFirstOrThrow({
        where: { tenantId: fixture.tenantId, id: conversation.id },
      });
      expect(saved.requiredPermissions).toEqual([
        'report.view',
        'settings.manage',
      ]);
      await expect(
        service.messages({
          ...scope,
          subjectId: fixture.peerId,
          conversationId: conversation.id,
        }),
      ).rejects.toBeInstanceOf(ForbiddenException);
      await expect(
        service.share({
          ...scope,
          conversationId: conversation.id,
          targetUserId: fixture.peerId,
        }),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(
        await prisma.aiChatMessage.count({
          where: {
            tenantId: fixture.tenantId,
            conversationId: conversation.id,
          },
        }),
      ).toBe(1);
    });
  });

  it('an expired or displaced lease cannot be renewed or release its replacement on a second connection', async () => {
    const fixture = await seedFixture('lease-expiry');
    const secondPrisma = new PrismaService(
      configService(process.env.DATABASE_URL!),
      tenantContext,
    );
    await secondPrisma.onModuleInit();
    try {
      const replica = new ChatDistributedAdmissionService(secondPrisma);
      await tenantContext.runWithTenant(fixture.tenantId, async () => {
        const input = {
          tenantId: fixture.tenantId,
          requestId: randomUUID(),
          signal: new AbortController().signal,
        };
        const old = await admission.acquireTenant(input);
        await secondPrisma.aiChatTenantSlot.updateMany({
          where: {
            tenantId: fixture.tenantId,
            slot: old.slot,
            leaseToken: old.leaseToken,
          },
          data: { leaseExpiresAt: new Date(Date.now() - 1_000) },
        });
        expect(await admission.renewTenant(old)).toBe(false);
        const replacement = await replica.acquireTenant({
          ...input,
          requestId: randomUUID(),
        });
        expect(replacement.slot).toBe(old.slot);
        expect(replacement.leaseToken).not.toBe(old.leaseToken);
        expect(await admission.renewTenant(old)).toBe(false);
        await admission.releaseTenant(old);
        expect(await replica.renewTenant(replacement)).toBe(true);
        await replica.releaseTenant(replacement);
      });
    } finally {
      await secondPrisma.onModuleDestroy();
    }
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

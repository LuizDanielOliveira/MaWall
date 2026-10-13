import { randomUUID } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../database/prisma.service';
import { TenantIntegrationHarness } from '../../testing/tenant-integration-harness';
import { AiProviderGateway } from '../providers/ai-provider.gateway';
import {
  ChatAttachmentsService,
  type ChatAttachmentActor,
} from './chat-attachments.service';
import { unreadAttachment } from './chat-attachment-extraction';

jest.setTimeout(60_000);

describe('chat attachments PostgreSQL boundaries', () => {
  const harness = new TenantIntegrationHarness();
  let prisma: PrismaService;
  let service: ChatAttachmentsService;
  const tenants: string[] = [];
  const png = { buffer: Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0]) };
  let first: { actor: ChatAttachmentActor; conversationId: string };
  let other: { actor: ChatAttachmentActor; conversationId: string };
  const provider = {
    run: jest.fn(() =>
      Promise.resolve({
        text: JSON.stringify({ ...unreadAttachment(), legivel: true }),
      }),
    ),
  };

  beforeAll(async () => {
    const databaseUrl = process.env.DATABASE_URL;
    if (
      !databaseUrl ||
      !/^mawall_test_[a-z0-9_]+$/i.test(process.env.TEST_DATABASE_NAME ?? '')
    )
      throw new Error('Disposable test database context is required');
    const config = new ConfigService({
      DATABASE_URL: databaseUrl,
      DATABASE_POOL_SIZE: 4,
      NODE_ENV: 'test',
      AI_CHAT_ATTACHMENTS: 'on',
      AI_CHAT_ATTACHMENTS_DAILY_LIMIT: 1,
    });
    prisma = harness.createPrisma(config);
    await prisma.onModuleInit();
    service = new ChatAttachmentsService(
      prisma,
      provider as unknown as AiProviderGateway,
      config,
    );
    first = await fixture();
    other = await fixture();
  });
  afterAll(async () => {
    for (const tenantId of tenants)
      await harness.runInTenant(tenantId, () =>
        prisma.aiChatConversation.deleteMany({ where: { tenantId } }),
      );
    await prisma?.onModuleDestroy();
  });
  async function fixture() {
    const tenantId = randomUUID();
    tenants.push(tenantId);
    await harness.createTenant(prisma, {
      data: {
        id: tenantId,
        name: 'Attachment test',
        slug: `attachments-${tenantId}`,
      },
    });
    return harness.runInTenant(tenantId, async () => {
      const branch = await prisma.branch.create({
        data: { tenantId, name: 'Test', slug: `branch-${randomUUID()}` },
      });
      const owner = await prisma.user.create({
        data: {
          tenantId,
          branchId: branch.id,
          name: 'Owner',
          email: `attachment-${randomUUID()}@example.invalid`,
          passwordHash: 'test-placeholder',
        },
      });
      const conversation = await prisma.aiChatConversation.create({
        data: {
          tenantId,
          branchId: branch.id,
          createdByUserId: owner.id,
          initialRequestId: randomUUID(),
          title: 'Attachments',
        },
      });
      return {
        actor: {
          tenantId,
          branchId: branch.id,
          subjectId: owner.id,
          permissions: ['report.view', 'settings.manage'],
        },
        conversationId: conversation.id,
      };
    });
  }
  it('serializes concurrent daily reservations and persists extraction only', async () => {
    const media = await service.validateUploads(first.actor, [png]);
    const results = await Promise.allSettled(
      [1, 2].map(() =>
        harness.runInTenant(first.actor.tenantId, () =>
          service.prepare(first.actor, media, {
            conversationId: first.conversationId,
            requestId: randomUUID(),
          }),
        ),
      ),
    );
    expect(
      results.filter((result) => result.status === 'fulfilled'),
    ).toHaveLength(1);
    expect(
      results.filter((result) => result.status === 'rejected'),
    ).toHaveLength(1);
    await harness.runInTenant(first.actor.tenantId, async () => {
      const rows = await prisma.aiChatAttachment.findMany({
        where: { tenantId: first.actor.tenantId },
      });
      expect(rows).toHaveLength(1);
      expect(rows[0].ref).toBe('doc:1');
      expect(JSON.stringify(rows)).not.toContain(png.buffer.toString('base64'));
      expect(rows[0]).not.toHaveProperty('filename');
      const conversation = await prisma.aiChatConversation.findFirstOrThrow({
        where: { tenantId: first.actor.tenantId, id: first.conversationId },
      });
      expect(conversation.requiredPermissions).toEqual([
        'report.view',
        'settings.manage',
      ]);
    });
  });
  it('never resolves a document from a different tenant, branch or owner', async () => {
    await harness.runInTenant(other.actor.tenantId, async () => {
      await expect(
        service.getAttachment(other.actor, first.conversationId, 'doc:1'),
      ).rejects.toThrow();
    });
    await harness.runInTenant(first.actor.tenantId, async () => {
      await expect(
        service.getAttachment(
          { ...first.actor, subjectId: other.actor.subjectId },
          first.conversationId,
          'doc:1',
        ),
      ).rejects.toThrow();
      await expect(
        service.getAttachment(
          { ...first.actor, branchId: other.actor.branchId },
          first.conversationId,
          'doc:1',
        ),
      ).rejects.toThrow();
      await expect(
        service.getAttachment(first.actor, first.conversationId, 'doc:1'),
      ).resolves.toMatchObject({ ref: 'doc:1' });
    });
  });

  it('protects conversation permissions for an old replica inserting an attachment directly', async () => {
    const legacy = await fixture();
    await harness.runInTenant(legacy.actor.tenantId, async () => {
      await prisma.aiChatAttachment.create({
        data: {
          tenantId: legacy.actor.tenantId,
          branchId: legacy.actor.branchId,
          conversationId: legacy.conversationId,
          createdByUserId: legacy.actor.subjectId,
          requestId: randomUUID(),
          ordinal: 0,
          ref: 'doc:1',
          extraction: unreadAttachment(),
        },
      });
      const saved = await prisma.aiChatConversation.findFirstOrThrow({
        where: { tenantId: legacy.actor.tenantId, id: legacy.conversationId },
      });
      expect(saved.requiredPermissions).toEqual([
        'report.view',
        'settings.manage',
      ]);
    });
  });
  it('composite database constraints reject a document associated with another tenant conversation', async () => {
    await harness.runInTenant(other.actor.tenantId, async () => {
      await expect(
        prisma.aiChatAttachment.create({
          data: {
            tenantId: other.actor.tenantId,
            branchId: other.actor.branchId,
            createdByUserId: other.actor.subjectId,
            conversationId: first.conversationId,
            requestId: randomUUID(),
            ordinal: 0,
            ref: 'doc:1',
            extraction: unreadAttachment(),
          },
        }),
      ).rejects.toThrow();
    });
  });
  it('never reuses a document reference after retained extraction is deleted', async () => {
    const isolated = await fixture();
    await harness.runInTenant(isolated.actor.tenantId, async () => {
      const media = await service.validateUploads(isolated.actor, [png]);
      const firstDocument = await service.prepare(isolated.actor, media, {
        conversationId: isolated.conversationId,
        requestId: randomUUID(),
      });
      expect(firstDocument.extractions[0].ref).toBe('doc:1');
      await prisma.aiChatAttachment.deleteMany({
        where: {
          tenantId: isolated.actor.tenantId,
          branchId: isolated.actor.branchId,
          conversationId: isolated.conversationId,
        },
      });
      const nextDocument = await service.prepare(isolated.actor, media, {
        conversationId: isolated.conversationId,
        requestId: randomUUID(),
      });
      expect(nextDocument.extractions[0].ref).toBe('doc:2');
      await expect(
        service.getAttachment(isolated.actor, isolated.conversationId, 'doc:1'),
      ).rejects.toThrow();
    });
  });
});

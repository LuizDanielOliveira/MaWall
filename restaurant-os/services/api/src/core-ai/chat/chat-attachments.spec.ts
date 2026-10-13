import { ConfigService } from '@nestjs/config';
import { PDFDocument } from 'pdf-lib';
import { PrismaService } from '../../database/prisma.service';
import { AiProviderGateway } from '../providers/ai-provider.gateway';
import {
  ChatAttachmentsService,
  chatAttachmentDigest,
  CHAT_ATTACHMENT_MAX_BYTES,
} from './chat-attachments.service';
import {
  CHAT_ATTACHMENT_OUTPUT,
  readAttachmentExtraction,
  unreadAttachment,
} from './chat-attachment-extraction';

const actor = {
  tenantId: 'tenant-1',
  branchId: 'branch-1',
  subjectId: 'owner',
  permissions: ['settings.manage', 'report.view'],
};
const input = {
  conversationId: 'conversation-1',
  requestId: '00000000-0000-4000-8000-000000000001',
};
const png = { buffer: Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0]) };
function harness(enabled = true) {
  const stored: Record<string, unknown>[] = [];
  const db = {
    $queryRaw: jest.fn().mockResolvedValue([]),
    aiChatConversation: {
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      findFirst: jest.fn().mockResolvedValue({
        id: input.conversationId,
        requiredPermissions: ['report.view'],
        attachmentSequence: 0,
      }),
    },
    aiChatAttachment: {
      findMany: jest.fn().mockResolvedValue([]),
      count: jest.fn().mockResolvedValue(0),
      create: jest
        .fn()
        .mockImplementation(({ data }: { data: Record<string, unknown> }) => {
          stored.push(data);
          return Promise.resolve({ id: `id-${stored.length}`, ...data });
        }),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      findFirst: jest.fn().mockResolvedValue(null),
    },
    $transaction: jest.fn(),
  };
  db.$transaction.mockImplementation((fn: (tx: typeof db) => unknown) =>
    fn(db),
  );
  const provider = {
    run: jest.fn().mockResolvedValue({
      text: JSON.stringify({
        ...unreadAttachment(),
        legivel: true,
        tipo: 'nota fiscal',
        fornecedor: 'Fornecedor',
        itens: [
          {
            descricao: 'Farinha',
            quantidade: 2,
            unidade: 'kg',
            precoUnitarioCents: 500,
            totalCents: 1000,
            pagina: 1,
            trecho: 'Farinha 2 kg',
          },
        ],
        totalCents: 1000,
        naoLidos: [],
        observacoes: [
          'Contato: Maria Silva; telefone 11999999999; email pessoa@example.com',
        ],
      }),
    }),
  };
  const service = new ChatAttachmentsService(
    db as unknown as PrismaService,
    provider as unknown as AiProviderGateway,
    new ConfigService({
      AI_CHAT_ATTACHMENTS: enabled ? 'on' : 'off',
      AI_CHAT_ATTACHMENTS_DAILY_LIMIT: 30,
    }),
  );
  return { service, db, provider, stored };
}

describe('chat attachments', () => {
  it('flag off leaves ordinary questions unchanged and rejects uploads before provider work', async () => {
    const { service, provider, db } = harness(false);
    expect(await service.validateUploads(actor, [])).toEqual([]);
    expect(await service.prepare(actor, [], input)).toEqual({
      media: [],
      context: [],
      extractions: [],
    });
    await expect(service.validateUploads(actor, [png])).rejects.toThrow();
    expect(provider.run).not.toHaveBeenCalled();
    expect(db.$transaction).not.toHaveBeenCalled();
  });
  it('requires settings.manage even if the feature is enabled', async () => {
    await expect(
      harness().service.validateUploads(
        { ...actor, permissions: ['report.view'] },
        [png],
      ),
    ).rejects.toThrow();
  });
  it('sniffed types and limits only', async () => {
    const { service } = harness();
    const disguised = {
      ...png,
      mimetype: 'text/plain',
      originalname: 'secret.txt',
    };
    expect(
      (await service.validateUploads(actor, [disguised]))[0].media.mediaType,
    ).toBe('image/png');
    await expect(
      service.validateUploads(actor, [{ buffer: Buffer.from('<svg>') }]),
    ).rejects.toThrow();
    await expect(
      service.validateUploads(actor, [
        { buffer: Buffer.alloc(CHAT_ATTACHMENT_MAX_BYTES + 1) },
      ]),
    ).rejects.toThrow();
    await expect(
      service.validateUploads(actor, [png, png, png, png]),
    ).rejects.toThrow();
  });
  it('counts actual compressed PDF pages and rejects malformed or over-limit documents', async () => {
    const { service } = harness();
    const pdf = await PDFDocument.create();
    pdf.addPage();
    const valid = await service.validateUploads(actor, [
      { buffer: Buffer.from(await pdf.save()) },
    ]);
    expect(valid[0].media).toMatchObject({ kind: 'pdf', pageCount: 1 });
    for (let index = 0; index < 30; index++) pdf.addPage();
    await expect(
      service.validateUploads(actor, [
        { buffer: Buffer.from(await pdf.save()) },
      ]),
    ).rejects.toThrow('30');
    await expect(
      service.validateUploads(actor, [
        { buffer: Buffer.from('%PDF-1.7\n/Type /Page /Count 1') },
      ]),
    ).rejects.toThrow();
  });
  it('never persists bytes or filenames and sanitizes extraction before the loop', async () => {
    const { service, db, stored } = harness();
    const media = await service.validateUploads(actor, [
      { ...png, originalname: 'secret-name.png' } as typeof png,
    ]);
    const result = await service.prepare(actor, media, input);
    expect(result.extractions[0].ref).toBe('doc:1');
    expect(result.context[0]).toContain('[pessoa removida]');
    expect(result.context[0]).not.toContain('pessoa@example.com');
    expect(result.context[0]).not.toContain('11999999999');
    expect(result.context[0]).toContain('1000');
    const persisted = JSON.stringify([
      stored,
      db.aiChatAttachment.updateMany.mock.calls,
    ]);
    expect(persisted).not.toContain(png.buffer.toString('base64'));
    expect(persisted).not.toContain('secret-name');
    expect(persisted).not.toContain('originalname');
  });
  it('reserves daily slots inside the tenant database lock before extraction', async () => {
    const { service, db, provider } = harness();
    db.aiChatAttachment.count.mockResolvedValue(30);
    const media = await service.validateUploads(actor, [png]);
    await expect(service.prepare(actor, media, input)).rejects.toThrow(
      'Limite',
    );
    expect(db.$queryRaw).toHaveBeenCalled();
    expect(provider.run).not.toHaveBeenCalled();
  });
  it('only the owner in this tenant and branch reads the extraction', async () => {
    const { service, db } = harness();
    await expect(
      service.getAttachment(actor, input.conversationId, 'doc:1'),
    ).rejects.toThrow();
    expect(db.aiChatAttachment.findFirst).toHaveBeenCalledWith({
      where: {
        tenantId: actor.tenantId,
        branchId: actor.branchId,
        conversationId: input.conversationId,
        createdByUserId: actor.subjectId,
        ref: 'doc:1',
      },
    });
  });
  it('revoked conversation permissions prevent reading prior attachment evidence', async () => {
    const { service, db } = harness();
    db.aiChatConversation.findFirst.mockResolvedValue({
      id: input.conversationId,
      requiredPermissions: ['inventory.manage'],
    });
    await expect(
      service.getAttachment(actor, input.conversationId, 'doc:1'),
    ).rejects.toThrow();
    expect(db.aiChatAttachment.findFirst).not.toHaveBeenCalled();
  });
  it('invalid extraction is unread evidence, never trusted values', async () => {
    const { service, provider } = harness();
    provider.run.mockResolvedValue({ text: '{"totalCents":99}' });
    const result = await service.prepare(
      actor,
      await service.validateUploads(actor, [png]),
      input,
    );
    expect(result.extractions[0]).toMatchObject({
      legivel: false,
      itens: [],
      naoLidos: ['/'],
    });
  });
  it('a retried request uses its existing redacted extraction without billing again', async () => {
    const { service, db, provider } = harness();
    db.aiChatAttachment.findMany.mockResolvedValueOnce([
      { id: 'saved', ref: 'doc:4', extraction: unreadAttachment() },
    ]);
    const result = await service.prepare(
      actor,
      await service.validateUploads(actor, [png]),
      input,
    );
    expect(result.extractions[0].ref).toBe('doc:4');
    expect(provider.run).not.toHaveBeenCalled();
    expect(db.aiChatAttachment.create).not.toHaveBeenCalled();
  });
  it('does not retain claims from a document declared unreadable', () => {
    const value = readAttachmentExtraction({
      ...unreadAttachment(),
      fornecedor: 'Untrusted supplier',
      totalCents: 900,
    });
    expect(value.fornecedor).toBe('');
    expect(value.totalCents).toBe(0);
    expect(value.naoLidos).toEqual(['/']);
  });
  it('rejects malformed or nonexistent unread pointers instead of trusting placeholder zeroes', () => {
    for (const path of ['itens[0]', '/itens/99/totalCents', '/supplier~2']) {
      expect(() =>
        readAttachmentExtraction({
          ...unreadAttachment(),
          legivel: true,
          naoLidos: [path],
        }),
      ).toThrow('INVALID_UNREAD_PATH');
    }
  });
  it('structured extraction has no nullable unions or optional fields', () => {
    const check = (schema: typeof CHAT_ATTACHMENT_OUTPUT.schema) => {
      expect(Array.isArray(schema.type)).toBe(false);
      expect(schema).not.toHaveProperty('anyOf');
      expect(schema).not.toHaveProperty('oneOf');
      if (schema.properties) {
        expect([...(schema.required ?? [])].sort()).toEqual(
          Object.keys(schema.properties).sort(),
        );
        Object.values(schema.properties).forEach(check);
      }
      if (schema.items) check(schema.items);
    };
    check(CHAT_ATTACHMENT_OUTPUT.schema);
  });
  it('content digest detects changed bytes without depending on filenames', () => {
    expect(chatAttachmentDigest([png])).toBe(
      chatAttachmentDigest([
        { ...png, originalname: 'another.png' } as typeof png,
      ]),
    );
    expect(chatAttachmentDigest([png])).not.toBe(
      chatAttachmentDigest([{ buffer: Buffer.from([1, 2, 3]) }]),
    );
    expect(
      chatAttachmentDigest([
        { buffer: Buffer.from('a') },
        { buffer: Buffer.from('bc') },
      ]),
    ).not.toBe(
      chatAttachmentDigest([
        { buffer: Buffer.from('ab') },
        { buffer: Buffer.from('c') },
      ]),
    );
  });
});

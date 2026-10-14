import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { RETENTION_RESOURCES } from '../../data-retention/retention-policy';
import {
  RestaurantMemoryService,
  validateRestaurantMemoryText,
} from './restaurant-memory.service';

const input = {
  tenantId: 'tenant-1',
  branchId: 'branch-1',
  subjectId: 'user-1',
  permissions: ['report.view', 'settings.manage'],
  idempotencyKey: '11111111-1111-4111-8111-111111111111',
};
const row = {
  id: '22222222-2222-4222-8222-222222222222',
  tenantId: 'tenant-1',
  branchId: 'branch-1',
  scope: 'BRANCH',
  kind: 'META',
  texto: 'Meta de CMV: 30%',
  createdByUserId: 'user-1',
  sourceConversationId: null,
  sourceMessageId: null,
  sourceUpdatedAt: null,
  validUntil: new Date(Date.now() + 90 * 86_400_000),
  requiredPermissions: ['report.view'],
  createdAt: new Date('2026-10-12T12:00:00Z'),
  updatedAt: new Date('2026-10-12T12:00:00Z'),
};

function harness(enabled = 'on') {
  const db = {
    aiChatMessage: {
      findFirst: jest.fn().mockResolvedValue(null),
      findMany: jest.fn().mockResolvedValue([]),
    },
    tenant: { findFirst: jest.fn().mockResolvedValue({ id: input.tenantId }) },
    aiRestaurantMemory: {
      findMany: jest.fn().mockResolvedValue([row]),
      findFirst: jest.fn().mockResolvedValue(row),
      create: jest.fn().mockResolvedValue(row),
      deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
      groupBy: jest.fn().mockResolvedValue([]),
    },
    aiChatConversation: {
      findMany: jest.fn().mockResolvedValue([]),
      findFirst: jest.fn().mockResolvedValue({
        id: 'conversation-1',
        requiredPermissions: ['report.view'],
      }),
    },
    $queryRaw: jest.fn().mockResolvedValue([{ id: input.tenantId }]),
  };
  const audit = { createWithin: jest.fn().mockResolvedValue({}) };
  const receipts: unknown[] = [];
  const journal = new Map<string, unknown>();
  const idempotency = {
    runTransactional: jest.fn(
      async (options: {
        scope: string;
        key: string;
        handler: (command: {
          tx: Prisma.TransactionClient;
        }) => Promise<unknown>;
      }) => {
        const key = `${options.scope}:${options.key}`;
        if (journal.has(key)) return journal.get(key);
        const receipt = await options.handler({
          tx: db as unknown as Prisma.TransactionClient,
        });
        receipts.push(receipt);
        journal.set(key, receipt);
        return receipt;
      },
    ),
  };
  const config = { get: jest.fn().mockReturnValue(enabled) };
  return {
    db,
    audit,
    idempotency,
    receipts,
    service: new RestaurantMemoryService(
      db as never,
      audit as never,
      config as never,
      idempotency as never,
    ),
  };
}

describe('RestaurantMemoryService privacy and scope', () => {
  it.each([
    'Telefone: (11) 99999-8888',
    'CPF 123.456.789-01',
    'Falar com ana@example.com',
    'A entrega sai da Rua das Flores, 42',
    'A gerente Ana Silva prefere o turno da noite',
    'Ana Silva, gerente, prefere a noite',
    'Contato: ana',
    'Endereço: perto do hospital',
    'Nome: Maria',
    'Gerente: Ana Silva',
    'Cliente [pessoa removida]',
  ])('rejects personal data: %s', (texto) => {
    const { service, db } = harness();
    expect(() => service.propose({ texto, escopo: 'BRANCH' })).toThrow(
      BadRequestException,
    );
    expect(db.aiRestaurantMemory.create).not.toHaveBeenCalled();
  });

  it.each(['', '   ', 'x'.repeat(281), 'Meta\nde CMV', 'Meta\u0000'])(
    'rejects invalid text',
    (texto) => {
      expect(() => validateRestaurantMemoryText(texto)).toThrow(
        BadRequestException,
      );
    },
  );

  it('accepts operational preferences and returns only a proposal, without persisting', () => {
    const { service, db } = harness();
    expect(
      service.propose({
        texto: '  Priorizar fornecedores locais  ',
        escopo: 'BRANCH',
      }),
    ).toEqual({
      type: 'memory',
      texto: 'Priorizar fornecedores locais',
      scope: 'BRANCH',
      kind: 'PREFERENCIA',
    });
    expect(db.aiRestaurantMemory.create).not.toHaveBeenCalled();
  });

  it('lists only this branch and shared tenant notes, in stable order', async () => {
    const { service, db } = harness();
    expect((await service.list(input)).notes[0].texto).toBe(row.texto);
    expect(db.aiRestaurantMemory.findMany).toHaveBeenCalledWith({
      where: {
        tenantId: input.tenantId,
        OR: [
          { scope: 'BRANCH', branchId: input.branchId },
          { scope: 'TENANT', branchId: null },
        ],
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: 40,
    });
  });

  it('requires report.view for listing', async () => {
    const { service, db } = harness();
    await expect(
      service.list({ ...input, permissions: [] }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(db.aiRestaurantMemory.findMany).not.toHaveBeenCalled();
  });

  it('does not recreate memory after tenant offboarding', async () => {
    const { service, db } = harness();
    db.tenant.findFirst.mockResolvedValue(null);
    await expect(
      service.create(input, { texto: row.texto }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(db.aiRestaurantMemory.create).not.toHaveBeenCalled();
  });

  it('only settings.manage saves or deletes, even outside the controller', async () => {
    const { service, idempotency } = harness();
    const waiter = { ...input, permissions: ['report.view'] };
    await expect(
      service.create(waiter, { texto: row.texto }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.remove(waiter, row.id)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(idempotency.runTransactional).not.toHaveBeenCalled();
  });

  it.each(['BRANCH', 'TENANT'] as const)(
    'saves the requested %s scope and preserves tenant ownership',
    async (scope) => {
      const { service, db, audit, receipts } = harness();
      await service.create(input, { texto: row.texto, scope, kind: 'META' });
      expect(db.aiRestaurantMemory.create).toHaveBeenCalledWith({
        data: {
          tenantId: input.tenantId,
          branchId: scope === 'BRANCH' ? input.branchId : null,
          scope,
          kind: 'META',
          texto: row.texto,
          sourceConversationId: null,
          sourceUpdatedAt: null,
          sourceMessageId: null,
          validUntil: expect.any(Date) as unknown,
          requiredPermissions: ['report.view'],
          createdByUserId: input.subjectId,
        },
      });
      expect(db.$queryRaw).toHaveBeenCalled();
      expect(receipts).toEqual([{ id: row.id }]);
      expect(
        JSON.stringify((audit.createWithin.mock.calls as unknown[][])[0][1]),
      ).not.toContain(row.texto);
    },
  );

  it('replaying the same key writes once, and never retains the note in the receipt', async () => {
    const { service, db, receipts } = harness();
    await service.create(input, { texto: row.texto });
    await service.create(input, { texto: row.texto });
    expect(db.aiRestaurantMemory.create).toHaveBeenCalledTimes(1);
    expect(receipts).toEqual([{ id: row.id }]);
    db.aiRestaurantMemory.findFirst.mockResolvedValue(null);
    await expect(
      service.create(input, { texto: row.texto }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(db.aiRestaurantMemory.create).toHaveBeenCalledTimes(1);
  });

  it('checks the source conversation owner, tenant, branch and permission footprint', async () => {
    const { service, db } = harness();
    db.aiChatConversation.findFirst.mockResolvedValue({
      id: 'conversation-1',
      requiredPermissions: ['stock.view'],
    });
    await expect(
      service.create(input, {
        texto: row.texto,
        sourceConversationId: 'conversation-1',
      }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(db.aiChatConversation.findFirst).toHaveBeenCalledWith({
      where: {
        tenantId: input.tenantId,
        branchId: input.branchId,
        id: 'conversation-1',
        createdByUserId: input.subjectId,
      },
      select: { id: true, requiredPermissions: true, updatedAt: true },
    });
    expect(db.aiRestaurantMemory.create).not.toHaveBeenCalled();
  });

  it.each(['BRANCH', 'TENANT'] as const)(
    'counts shared notes against the 40-note cap for %s',
    async (scope) => {
      const { service, db } = harness();
      db.aiRestaurantMemory.groupBy.mockResolvedValue([
        { branchId: null, _count: { _all: 5 } },
        { branchId: input.branchId, _count: { _all: 35 } },
      ]);
      await expect(
        service.create(input, { texto: row.texto, scope }),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(db.aiRestaurantMemory.create).not.toHaveBeenCalled();
    },
  );

  it('a tenant-wide note cannot overflow a different branch', async () => {
    const { service, db } = harness();
    db.aiRestaurantMemory.groupBy.mockResolvedValue([
      { branchId: 'branch-2', _count: { _all: 40 } },
    ]);
    await expect(
      service.create(input, { texto: row.texto, scope: 'TENANT' }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(db.aiRestaurantMemory.groupBy).toHaveBeenCalledWith({
      by: ['branchId'],
      where: { tenantId: input.tenantId },
      _count: { _all: true },
    });
  });

  it('hard deletes with an audit record containing no text, atomically', async () => {
    const { service, db, audit, receipts } = harness();
    await expect(service.remove(input, row.id)).resolves.toEqual({
      deleted: true,
    });
    expect(db.aiRestaurantMemory.findFirst).toHaveBeenCalledWith({
      where: {
        tenantId: input.tenantId,
        id: row.id,
        OR: [
          { scope: 'BRANCH', branchId: input.branchId },
          { scope: 'TENANT', branchId: null },
        ],
      },
      select: { id: true, branchId: true, scope: true, kind: true },
    });
    expect(db.aiRestaurantMemory.deleteMany).toHaveBeenCalledWith({
      where: { tenantId: input.tenantId, branchId: input.branchId, id: row.id },
    });
    expect(audit.createWithin).toHaveBeenCalledWith(db, {
      tenantId: input.tenantId,
      branchId: input.branchId,
      userId: input.subjectId,
      action: 'assistant.memory.deleted',
      entity: 'AiRestaurantMemory',
      entityId: row.id,
      metadata: { scope: 'BRANCH', kind: 'META' },
    });
    expect(receipts).toEqual([{ deleted: true }]);
  });

  it('does not delete a note outside the visible tenant/branch scope', async () => {
    const { service, db, audit } = harness();
    db.aiRestaurantMemory.findFirst.mockResolvedValue(null);
    await expect(service.remove(input, row.id)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(db.aiRestaurantMemory.deleteMany).not.toHaveBeenCalled();
    expect(audit.createWithin).not.toHaveBeenCalled();
  });

  it('injects stable memory references without creator identifiers or private data', async () => {
    const { service, db } = harness();
    db.aiRestaurantMemory.findMany.mockResolvedValue([
      row,
      { ...row, id: 'private', texto: 'Gerente: Ana Silva' },
    ]);
    const first = await service.context(input);
    const second = await service.context(input);
    expect(first?.line).toBe(second?.line);
    expect(JSON.parse(first!.line)).toEqual({
      ref: 'memory:notas',
      natureza: expect.stringContaining(
        'não são observações atuais',
      ) as unknown,
      notas: [
        {
          ref: `memory:${row.id}`,
          texto: row.texto,
          aprovadaEm: row.createdAt.toISOString(),
          validaAte: row.validUntil.toISOString(),
          origem: 'nota_manual',
        },
      ],
    });
    expect(first?.line).not.toContain(input.subjectId);
  });

  it('a memory outage never prevents answering', async () => {
    const { service, db } = harness();
    db.aiRestaurantMemory.findMany.mockRejectedValue(
      new Error('database unavailable'),
    );
    await expect(service.context(input)).resolves.toBeNull();
  });

  it('revalidates memory removal before committing a reply', async () => {
    const { service, db } = harness();
    const context = await service.context(input);
    db.aiRestaurantMemory.findMany.mockResolvedValue([]);
    await expect(
      service.assertCurrent(input, context!.notes),
    ).rejects.toMatchObject({
      response: { code: 'AI_MEMORY_CONTEXT_CHANGED' },
    });
  });

  it('excludes expired notes from context but preserves them for human review', async () => {
    const { service, db } = harness();
    db.aiRestaurantMemory.findMany.mockResolvedValue([
      { ...row, validUntil: new Date(0) },
    ]);
    expect((await service.list(input)).notes[0].validity).toBe('expired');
    expect(await service.context(input)).toBeNull();
  });

  it.each(['missing', 'changed', 'revoked'])(
    'invalidates dependent memory when source is %s',
    async (mode) => {
      const { service, db } = harness();
      db.aiRestaurantMemory.findMany.mockResolvedValue([
        {
          ...row,
          sourceConversationId: 'source',
          sourceUpdatedAt: row.updatedAt,
        },
      ]);
      db.aiChatConversation.findMany.mockResolvedValue(
        mode === 'missing'
          ? []
          : [
              {
                id: 'source',
                updatedAt:
                  mode === 'changed'
                    ? new Date(row.updatedAt.getTime() + 1)
                    : row.updatedAt,
                requiredPermissions:
                  mode === 'revoked' ? ['delivery.view'] : ['report.view'],
              },
            ],
      );
      expect(await service.context(input)).toBeNull();
      const notes = (await service.list(input)).notes;
      if (mode === 'revoked') expect(notes).toHaveLength(0);
      else expect(notes[0].validity).toBe(`source_${mode}`);
    },
  );

  it('inherits origin permissions and rejects cross-branch promotion', async () => {
    const { service, db } = harness();
    db.aiChatConversation.findFirst.mockResolvedValue({
      id: 'source',
      updatedAt: row.updatedAt,
      requiredPermissions: ['report.view', 'settings.manage'],
    });
    await service.create(input, {
      texto: row.texto,
      sourceConversationId: 'source',
    });
    expect(db.aiRestaurantMemory.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        sourceUpdatedAt: row.updatedAt,
        requiredPermissions: ['report.view', 'settings.manage'],
      }) as unknown,
    });
    await expect(
      service.create(input, {
        texto: row.texto,
        sourceConversationId: 'source',
        scope: 'TENANT',
      }),
    ).rejects.toThrow('filial');
    db.aiRestaurantMemory.findMany.mockResolvedValue([
      { ...row, requiredPermissions: ['report.view', 'settings.manage'] },
    ]);
    expect(
      (await service.list({ ...input, permissions: ['report.view'] })).notes,
    ).toHaveLength(0);
  });

  it('the off switch preserves a memory-free context and rejects writes', async () => {
    const { service, db } = harness('off');
    await expect(service.context(input)).resolves.toBeNull();
    await expect(service.list(input)).resolves.toEqual({
      enabled: false,
      limit: 40,
      notes: [],
    });
    await expect(
      service.create(input, { texto: row.texto }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(() => service.propose({ texto: row.texto })).toThrow(
      NotFoundException,
    );
    expect(db.aiRestaurantMemory.findMany).not.toHaveBeenCalled();
  });

  it('retains approved human text until explicit deletion, with no automatic purge', () => {
    expect(
      RETENTION_RESOURCES.find(
        (policy) => policy.model === 'AiRestaurantMemory',
      ),
    ).toEqual(
      expect.objectContaining({
        dataClass: 'AI_RAW',
        retentionDays: null,
        disposition: 'ARCHIVE_ONLY',
        containsPotentialPersonalData: true,
      }),
    );
  });
});

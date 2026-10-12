import { ChatConversationService } from './chat-conversation.service';

function harness() {
  const conversationUpsert = jest
    .fn<Promise<unknown>, [unknown]>()
    .mockResolvedValue({ id: 'conversation-new' });
  const conversationUpdateMany = jest
    .fn<Promise<{ count: number }>, [unknown]>()
    .mockResolvedValue({ count: 1 });
  const shareUpdateMany = jest
    .fn<Promise<{ count: number }>, [unknown]>()
    .mockResolvedValue({ count: 1 });
  const conversationFindFirst = jest.fn();
  const conversationFindMany = jest.fn().mockResolvedValue([]);
  const messageFindFirst = jest.fn();
  const messageFindMany = jest.fn().mockResolvedValue([]);
  const userFindFirst = jest.fn().mockResolvedValue({
    id: 'user-2',
    roles: [
      {
        role: {
          permissions: [{ permission: { key: 'report.view' } }],
        },
      },
    ],
  });
  const tx = {
    aiChatConversation: {
      findFirst: conversationFindFirst,
      updateMany: conversationUpdateMany,
    },
    aiChatMessage: {
      create: jest.fn(),
      findFirst: messageFindFirst,
      findMany: messageFindMany,
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    aiDecisionLog: {
      create: jest.fn().mockResolvedValue({ id: 'decision-1' }),
    },
    aiChatConversationShare: {
      upsert: jest.fn().mockResolvedValue({ id: 'share-1' }),
      updateMany: shareUpdateMany,
    },
    user: { findFirst: userFindFirst },
  };
  const prisma = {
    aiChatConversation: {
      upsert: conversationUpsert,
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      findFirst: conversationFindFirst,
      findMany: conversationFindMany,
    },
    aiChatMessage: {
      create: jest.fn(),
      findFirst: messageFindFirst,
      findMany: messageFindMany,
      updateMany: jest.fn().mockResolvedValue({ count: 0 }),
    },
    user: { findFirst: userFindFirst },
    $transaction: jest.fn(
      (operation: (client: typeof tx) => Promise<unknown>) => operation(tx),
    ),
  };
  const audit = {
    createWithin: jest.fn().mockResolvedValue({ id: 'audit-1' }),
  };
  return {
    service: new ChatConversationService(prisma as never, audit as never),
    prisma,
    tx,
    audit,
  };
}

describe('private AI conversations', () => {
  it('deduplicates creation with the server-scoped owner and client request', async () => {
    const h = harness();

    await h.service.resolveOwnedConversation({
      tenantId: 'tenant-a',
      branchId: 'branch-a',
      subjectId: 'user-a',
      clientRequestId: 'request-a',
      question: 'Como esta a operacao?',
    });

    const upsertArgument: unknown =
      h.prisma.aiChatConversation.upsert.mock.calls[0]?.[0];
    expect(upsertArgument).toMatchObject({
      where: {
        tenantId_branchId_createdByUserId_initialRequestId: {
          tenantId: 'tenant-a',
          branchId: 'branch-a',
          createdByUserId: 'user-a',
          initialRequestId: 'request-a',
        },
      },
      create: {
        tenantId: 'tenant-a',
        branchId: 'branch-a',
        createdByUserId: 'user-a',
        initialRequestId: 'request-a',
      },
      update: {},
    });
  });

  it('requires tenant, branch and owner to continue a conversation', async () => {
    const h = harness();
    h.prisma.aiChatConversation.findFirst.mockResolvedValue(null);

    await expect(
      h.service.resolveOwnedConversation({
        tenantId: 'tenant-a',
        branchId: 'branch-a',
        subjectId: 'user-a',
        conversationId: 'conversation-b',
        question: 'continue',
      }),
    ).rejects.toMatchObject({ status: 404 });

    expect(h.prisma.aiChatConversation.findFirst).toHaveBeenCalledWith({
      where: {
        id: 'conversation-b',
        tenantId: 'tenant-a',
        branchId: 'branch-a',
        createdByUserId: 'user-a',
      },
    });
  });

  it('lists only own or explicitly shared conversations in the same scope', async () => {
    const h = harness();
    await h.service.list({
      tenantId: 'tenant-a',
      branchId: 'branch-a',
      subjectId: 'user-a',
    });

    expect(h.prisma.aiChatConversation.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          tenantId: 'tenant-a',
          branchId: 'branch-a',
          OR: [
            { createdByUserId: 'user-a' },
            {
              shares: {
                some: { sharedWithUserId: 'user-a', revokedAt: null },
              },
            },
          ],
        },
      }),
    );
  });

  it('does not fetch a preview for a conversation outside the current DB permission footprint', async () => {
    const h = harness();
    h.prisma.aiChatConversation.findMany.mockResolvedValueOnce([
      {
        id: 'conversation-sensitive',
        tenantId: 'tenant-a',
        branchId: 'branch-a',
        createdByUserId: 'other-user',
        title: 'Sensitive',
        requiredPermissions: ['report.view', 'inventory.view'],
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    ]);

    await expect(
      h.service.list({
        tenantId: 'tenant-a',
        branchId: 'branch-a',
        subjectId: 'user-a',
      }),
    ).resolves.toEqual([]);
    expect(h.prisma.aiChatMessage.findFirst).not.toHaveBeenCalled();
  });

  it('refuses to share with an active user whose current DB roles miss the footprint', async () => {
    const h = harness();
    h.prisma.aiChatConversation.findFirst.mockResolvedValue({
      id: 'conversation-1',
      tenantId: 'tenant-a',
      branchId: 'branch-a',
      createdByUserId: 'user-a',
      title: 'Inventory',
      requiredPermissions: ['report.view', 'inventory.view'],
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    h.prisma.user.findFirst
      .mockResolvedValueOnce({
        id: 'user-a',
        roles: [
          {
            role: {
              permissions: [
                { permission: { key: 'report.view' } },
                { permission: { key: 'inventory.view' } },
              ],
            },
          },
        ],
      })
      .mockResolvedValueOnce({
        id: 'user-a',
        roles: [
          {
            role: {
              permissions: [
                { permission: { key: 'report.view' } },
                { permission: { key: 'inventory.view' } },
              ],
            },
          },
        ],
      })
      .mockResolvedValueOnce({
        id: 'user-b',
        roles: [
          {
            role: {
              permissions: [{ permission: { key: 'report.view' } }],
            },
          },
        ],
      });

    await expect(
      h.service.share({
        tenantId: 'tenant-a',
        branchId: 'branch-a',
        subjectId: 'user-a',
        conversationId: 'conversation-1',
        targetUserId: 'user-b',
      }),
    ).rejects.toMatchObject({
      response: { code: 'AI_CHAT_PERMISSION_FOOTPRINT_MISMATCH' },
    });
    expect(h.tx.aiChatConversationShare.upsert).not.toHaveBeenCalled();
  });

  it('reopens an answer with the same sources, citations and follow-ups it was shown with', async () => {
    const h = harness();
    h.prisma.aiChatConversation.findFirst.mockResolvedValue({
      id: 'conversation-1',
      tenantId: 'tenant-a',
      branchId: 'branch-a',
      createdByUserId: 'user-2',
      title: 'Private',
      requiredPermissions: ['report.view'],
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    const at = new Date('2026-10-11T21:14:00.000Z');
    h.prisma.aiChatMessage.findMany.mockResolvedValueOnce([
      {
        id: 'question-1',
        conversationId: 'conversation-1',
        createdByUserId: 'user-2',
        role: 'USER',
        content: 'Quanto custa o shitake?',
        source: null,
        metadata: null,
        createdAt: at,
      },
      {
        id: 'answer-1',
        conversationId: 'conversation-1',
        createdByUserId: 'user-2',
        role: 'ASSISTANT',
        content: 'O shitake sai a R$ 60/kg.',
        source: 'llm',
        metadata: {
          sources: [
            {
              ref: 'web:1',
              label: 'exemplo.com.br · Atacado',
              url: 'https://exemplo.com.br/a',
            },
          ],
          claims: [],
          followUps: ['Quanto eu ganharia por mes?'],
          feedbackDecisionId: 'decision-9',
        },
        createdAt: at,
      },
    ]);

    const messages = await h.service.messages({
      tenantId: 'tenant-a',
      branchId: 'branch-a',
      subjectId: 'user-2',
      conversationId: 'conversation-1',
    });

    expect(messages[0]).toEqual({
      id: 'question-1',
      role: 'user',
      content: 'Quanto custa o shitake?',
      createdAt: at.toISOString(),
    });
    expect(messages[1]).toEqual({
      id: 'answer-1',
      role: 'assistant',
      content: 'O shitake sai a R$ 60/kg.',
      createdAt: at.toISOString(),
      source: 'llm',
      sources: [
        {
          ref: 'web:1',
          label: 'exemplo.com.br · Atacado',
          url: 'https://exemplo.com.br/a',
        },
      ],
      claims: [],
      followUps: ['Quanto eu ganharia por mes?'],
      feedbackDecisionId: 'decision-9',
    });
  });

  it('reopens an answer with the chart it showed, and drops a malformed one', async () => {
    const h = harness();
    h.prisma.aiChatConversation.findFirst.mockResolvedValue({
      id: 'conversation-1',
      tenantId: 'tenant-a',
      branchId: 'branch-a',
      createdByUserId: 'user-2',
      title: 'Private',
      requiredPermissions: ['report.view'],
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    const chart = {
      id: '6f1c0d5e-0000-4000-8000-000000000001',
      kind: 'line',
      title: 'Faturamento por mês',
      unit: 'currency_minor',
      currency: 'BRL',
      points: [
        { label: 'ago/26', value: 9_800_000 },
        { label: 'set/26', value: 8_100_000 },
      ],
      ref: 'chart:faturamento:mes:2026-08-01:2026-10-11',
      note: 'outubro ainda em andamento',
      period: { from: '2026-08-01', to: '2026-10-11' },
    };
    const at = new Date('2026-10-11T21:14:00.000Z');
    h.prisma.aiChatMessage.findMany.mockResolvedValueOnce([
      {
        id: 'answer-1',
        conversationId: 'conversation-1',
        createdByUserId: 'user-2',
        role: 'ASSISTANT',
        content: 'Agosto foi o seu melhor mês.',
        source: 'llm',
        metadata: {
          sources: [],
          claims: [],
          followUps: [],
          charts: [chart, { id: 'x', kind: 'pie', points: 'nada' }],
        },
        createdAt: at,
      },
      {
        id: 'answer-0',
        conversationId: 'conversation-1',
        createdByUserId: 'user-2',
        role: 'ASSISTANT',
        content: 'Resposta antiga, de antes dos graficos.',
        source: 'llm',
        metadata: { sources: [], claims: [] },
        createdAt: at,
      },
    ]);

    const messages = await h.service.messages({
      tenantId: 'tenant-a',
      branchId: 'branch-a',
      subjectId: 'user-2',
      conversationId: 'conversation-1',
    });

    expect(messages[0].charts).toEqual([chart]);
    expect(messages[1]).not.toHaveProperty('charts');
  });

  it('reopens a dish preview as it was saved, next to the live state of a prepared action', async () => {
    const h = harness();
    h.prisma.aiChatConversation.findFirst.mockResolvedValue({
      id: 'conversation-1',
      tenantId: 'tenant-a',
      branchId: 'branch-a',
      createdByUserId: 'user-2',
      title: 'Private',
      requiredPermissions: ['report.view'],
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    const preview = {
      id: 'preview:6f1c0d5e-0000-4000-8000-000000000003',
      actionKey: 'menu.create_dish',
      status: 'PREVIEW',
      titulo: 'Prévia do prato "Lasanha bolonhesa"',
      linhas: ['Preço: R$ 54,90'],
      avisos: [],
      expiresAt: '2026-10-11T21:14:00.000Z',
      resultado: null,
      link: '/app/menu',
      detalhe: null,
    };
    const liveId = '0b5a6c1e-1111-4111-8111-111111111111';
    const findActions = jest.fn().mockResolvedValue([
      {
        id: liveId,
        actionKey: 'settings.update',
        status: 'EXECUTED',
        preview: { titulo: 'Mudar a taxa', linhas: [], avisos: [] },
        expiresAt: new Date('2026-10-11T22:14:00.000Z'),
        result: {
          mensagem: 'Configurações atualizadas.',
          link: '/app/settings',
        },
      },
    ]);
    Object.assign(h.prisma, { aiChatAction: { findMany: findActions } });
    const at = new Date('2026-10-11T21:14:00.000Z');
    h.prisma.aiChatMessage.findMany.mockResolvedValueOnce([
      {
        id: 'answer-1',
        conversationId: 'conversation-1',
        createdByUserId: 'user-2',
        role: 'ASSISTANT',
        content: 'Montei a prévia.',
        source: 'llm',
        metadata: {
          sources: [],
          claims: [],
          actions: [{ id: liveId, status: 'PROPOSED' }, preview],
        },
        createdAt: at,
      },
    ]);

    const messages = await h.service.messages({
      tenantId: 'tenant-a',
      branchId: 'branch-a',
      subjectId: 'user-2',
      conversationId: 'conversation-1',
    });

    expect(messages[0].actions).toEqual([
      expect.objectContaining({ id: liveId, status: 'EXECUTED' }),
      preview,
    ]);
    // A previa nao tem linha no banco: so a acao de verdade e buscada.
    expect(findActions).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ id: { in: [liveId] } }) as unknown,
      }),
    );
  });

  it('rechecks the footprint after reading messages so a future answer cannot race into the response', async () => {
    const h = harness();
    const base = {
      id: 'conversation-1',
      tenantId: 'tenant-a',
      branchId: 'branch-a',
      createdByUserId: 'user-a',
      title: 'Private',
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    h.prisma.aiChatConversation.findFirst
      .mockResolvedValueOnce({
        ...base,
        requiredPermissions: ['report.view'],
      })
      .mockResolvedValueOnce({
        ...base,
        requiredPermissions: ['report.view', 'inventory.view'],
      });
    h.prisma.aiChatMessage.findMany.mockResolvedValueOnce([
      {
        id: 'late-sensitive-answer',
        conversationId: 'conversation-1',
        createdByUserId: 'user-a',
        role: 'ASSISTANT',
        content: 'estoque sensivel',
        source: 'deterministic',
        metadata: null,
        createdAt: new Date(),
      },
    ]);

    await expect(
      h.service.messages({
        tenantId: 'tenant-a',
        branchId: 'branch-a',
        subjectId: 'user-a',
        conversationId: 'conversation-1',
      }),
    ).rejects.toMatchObject({
      response: { code: 'AI_CHAT_PERMISSION_FOOTPRINT_MISMATCH' },
    });
  });

  it('appends only the permission delta while preserving the existing footprint transactionally', async () => {
    const h = harness();
    h.prisma.aiChatMessage.findFirst.mockResolvedValueOnce(null);
    h.prisma.aiChatConversation.findFirst.mockResolvedValueOnce({
      id: 'conversation-1',
      tenantId: 'tenant-a',
      branchId: 'branch-a',
      createdByUserId: 'user-a',
      title: 'Private',
      requiredPermissions: ['report.view'],
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    h.prisma.user.findFirst.mockResolvedValueOnce({
      id: 'user-a',
      roles: [
        {
          role: {
            permissions: [
              { permission: { key: 'report.view' } },
              { permission: { key: 'inventory.view' } },
            ],
          },
        },
      ],
    });
    h.tx.aiChatMessage.create.mockResolvedValueOnce({
      id: 'answer-1',
      conversationId: 'conversation-1',
      createdByUserId: 'user-a',
      role: 'ASSISTANT',
      content: 'Resposta',
      source: 'deterministic',
      metadata: null,
      createdAt: new Date(),
    });

    await expect(
      h.service.appendAssistantMessage({
        tenantId: 'tenant-a',
        branchId: 'branch-a',
        subjectId: 'user-a',
        conversationId: 'conversation-1',
        replyToMessageId: 'question-1',
        requestLeaseToken: 'lease-1',
        reply: {
          answer: 'Resposta',
          source: 'deterministic',
          toolsUsed: ['get_inventory_alerts'],
          sources: [],
          claims: [],
          uncertainty: '',
          feedbackDecisionId: null,
        },
        requiredPermissions: ['inventory.view'],
        decisionLog: {
          questionChars: 8,
          answerChars: 8,
          source: 'deterministic',
          toolsUsed: ['get_inventory_alerts'],
          refs: [],
          latencyMs: 1,
        },
      }),
    ).resolves.toMatchObject({ created: true });
    const updateArgument: unknown =
      h.tx.aiChatConversation.updateMany.mock.calls[0]?.[0];
    expect(updateArgument).toMatchObject({
      data: { requiredPermissions: { push: ['inventory.view'] } },
    });
  });

  it('grava os graficos da resposta junto dela, para o historico mostrar', async () => {
    const h = harness();
    h.prisma.aiChatMessage.findFirst.mockResolvedValueOnce(null);
    h.prisma.aiChatConversation.findFirst.mockResolvedValueOnce({
      id: 'conversation-1',
      tenantId: 'tenant-a',
      branchId: 'branch-a',
      createdByUserId: 'user-a',
      title: 'Private',
      requiredPermissions: ['report.view'],
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    h.prisma.user.findFirst.mockResolvedValueOnce({
      id: 'user-a',
      roles: [
        { role: { permissions: [{ permission: { key: 'report.view' } }] } },
      ],
    });
    h.tx.aiChatMessage.create.mockResolvedValueOnce({
      id: 'answer-1',
      conversationId: 'conversation-1',
      createdByUserId: 'user-a',
      role: 'ASSISTANT',
      content: 'Resposta',
      source: 'llm',
      metadata: null,
      createdAt: new Date(),
    });
    const chart = {
      id: '6f1c0d5e-0000-4000-8000-000000000002',
      kind: 'bar' as const,
      title: 'Contas fechadas por canal',
      unit: 'count' as const,
      currency: null,
      points: [{ label: 'Salão', value: 20 }],
      ref: 'chart:contas:canal:2026-09-12:2026-10-11',
      note: null,
      period: { from: '2026-09-12', to: '2026-10-11' },
    };

    await h.service.appendAssistantMessage({
      tenantId: 'tenant-a',
      branchId: 'branch-a',
      subjectId: 'user-a',
      conversationId: 'conversation-1',
      replyToMessageId: 'question-1',
      requestLeaseToken: 'lease-1',
      reply: {
        answer: 'Resposta',
        source: 'llm',
        toolsUsed: ['get_chart_data'],
        sources: [],
        claims: [],
        uncertainty: '',
        feedbackDecisionId: null,
        charts: [chart],
      },
      requiredPermissions: ['report.view'],
      decisionLog: {
        questionChars: 8,
        answerChars: 8,
        source: 'llm',
        toolsUsed: ['get_chart_data'],
        refs: [],
        latencyMs: 1,
      },
    });

    expect(h.tx.aiChatMessage.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          metadata: expect.objectContaining({ charts: [chart] }) as unknown,
        }) as unknown,
      }),
    );
  });

  it('preserves a bounded answer longer than eight thousand characters in storage, replay, history and context', async () => {
    const h = harness();
    const scope = {
      tenantId: 'tenant-a',
      branchId: 'branch-a',
      subjectId: 'user-a',
      conversationId: 'conversation-1',
    };
    h.prisma.aiChatConversation.findFirst.mockResolvedValue({
      id: scope.conversationId,
      tenantId: scope.tenantId,
      branchId: scope.branchId,
      createdByUserId: scope.subjectId,
      title: 'Long answer',
      requiredPermissions: ['report.view'],
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    const claims = Array.from({ length: 12 }, (_, index) => ({
      kind: 'fact' as const,
      text: `${'A operação segue estável. '.repeat(150)}Fim ${String.fromCharCode(65 + index)}.`,
      refs: [],
      figures: [],
      entities: [],
      proposedFigures: [],
    }));
    const answer = claims.map((claim) => claim.text).join('\n\n');
    expect(answer.length).toBeGreaterThan(8_000);
    expect(claims.every((claim) => claim.text.length <= 4_000)).toBe(true);
    const input: Parameters<
      ChatConversationService['appendAssistantMessage']
    >[0] = {
      ...scope,
      replyToMessageId: 'question-1',
      requestLeaseToken: 'lease-1',
      reply: {
        answer,
        source: 'llm',
        toolsUsed: [],
        sources: [],
        claims,
        uncertainty: '',
        feedbackDecisionId: null,
      },
      requiredPermissions: ['report.view'],
      decisionLog: {
        questionChars: 8,
        answerChars: answer.length,
        source: 'llm',
        toolsUsed: [],
        refs: [],
        latencyMs: 1,
      },
    };
    h.tx.aiChatMessage.create.mockImplementation(
      ({ data }: { data: Record<string, unknown> }) => ({
        id: 'answer-long',
        createdAt: new Date(),
        ...data,
      }),
    );

    const saved = await h.service.appendAssistantMessage(input);
    expect(saved.message.content).toBe(answer);
    expect(saved.reply.answer).toBe(answer);

    h.prisma.aiChatMessage.findFirst.mockResolvedValue(saved.message);
    const replay = await h.service.appendAssistantMessage(input);
    expect(replay.created).toBe(false);
    expect(replay.reply.answer).toBe(answer);
    expect(replay.reply.claims).toEqual(claims);
    expect(h.tx.aiChatMessage.create).toHaveBeenCalledTimes(1);

    h.prisma.aiChatMessage.findMany.mockResolvedValue([saved.message]);
    const history = await h.service.messages(scope);
    expect(history).toHaveLength(1);
    expect(history[0]?.content).toBe(answer);
    expect(await h.service.context(scope)).toEqual([
      { role: 'assistant', content: answer },
    ]);
  });

  it('shares only with an active user in the same tenant and branch and audits it', async () => {
    const h = harness();
    h.prisma.aiChatConversation.findFirst.mockResolvedValue({
      id: 'conversation-1',
      tenantId: 'tenant-a',
      branchId: 'branch-a',
      createdByUserId: 'user-a',
      title: 'Private',
      requiredPermissions: ['report.view'],
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    await expect(
      h.service.share({
        tenantId: 'tenant-a',
        branchId: 'branch-a',
        subjectId: 'user-a',
        conversationId: 'conversation-1',
        targetUserId: 'user-b',
      }),
    ).resolves.toEqual({ id: 'share-1', shared: true });

    expect(h.prisma.user.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: 'user-b',
          tenantId: 'tenant-a',
          branchId: 'branch-a',
          status: 'ACTIVE',
        },
      }),
    );
    expect(h.audit.createWithin).toHaveBeenCalledWith(
      h.tx,
      expect.objectContaining({
        action: 'ai.chat.conversation.shared',
        userId: 'user-a',
        metadata: { targetUserId: 'user-b' },
      }),
    );
  });

  it('revokes only an owned share and audits the transition', async () => {
    const h = harness();
    h.prisma.aiChatConversation.findFirst.mockResolvedValue({
      id: 'conversation-1',
      tenantId: 'tenant-a',
      branchId: 'branch-a',
      createdByUserId: 'user-a',
      title: 'Private',
      requiredPermissions: ['report.view'],
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    await expect(
      h.service.revokeShare({
        tenantId: 'tenant-a',
        branchId: 'branch-a',
        subjectId: 'user-a',
        conversationId: 'conversation-1',
        targetUserId: 'user-b',
      }),
    ).resolves.toEqual({ revoked: true });

    const revokeArgument = h.tx.aiChatConversationShare.updateMany.mock
      .calls[0]?.[0] as
      { where?: unknown; data?: { revokedAt?: unknown } } | undefined;
    expect(revokeArgument).toMatchObject({
      where: {
        tenantId: 'tenant-a',
        branchId: 'branch-a',
        conversationId: 'conversation-1',
        sharedWithUserId: 'user-b',
        revokedAt: null,
      },
      data: {},
    });
    expect(revokeArgument?.data?.revokedAt).toBeInstanceOf(Date);
    expect(h.audit.createWithin).toHaveBeenCalledWith(
      h.tx,
      expect.objectContaining({
        action: 'ai.chat.conversation.share_revoked',
        userId: 'user-a',
      }),
    );
  });

  it('replays the persisted assistant result after a cross-process unique race', async () => {
    const h = harness();
    h.prisma.aiChatConversation.findFirst.mockResolvedValue({
      id: 'conversation-1',
      tenantId: 'tenant-a',
      branchId: 'branch-a',
      createdByUserId: 'user-a',
      requiredPermissions: ['report.view'],
    });
    h.prisma.aiChatMessage.create.mockRejectedValue({ code: 'P2002' });
    h.prisma.aiChatMessage.findFirst.mockResolvedValue({
      id: 'message-existing',
      conversationId: 'conversation-1',
      createdByUserId: 'user-a',
      role: 'ASSISTANT',
      content: 'Resposta persistida',
      source: 'deterministic',
      metadata: {
        toolsUsed: ['get_current_situation'],
        sources: [],
        claims: [],
        uncertainty: 'fallback',
        feedbackDecisionId: null,
      },
      createdAt: new Date(),
    });

    await expect(
      h.service.appendAssistantMessage({
        tenantId: 'tenant-a',
        branchId: 'branch-a',
        subjectId: 'user-a',
        conversationId: 'conversation-1',
        replyToMessageId: 'message-user',
        requestLeaseToken: 'lease-1',
        reply: {
          answer: 'Resposta concorrente',
          source: 'llm',
          toolsUsed: [],
          sources: [],
          claims: [],
          uncertainty: '',
          feedbackDecisionId: null,
        },
        requiredPermissions: ['report.view'],
        decisionLog: {
          questionChars: 8,
          answerChars: 20,
          source: 'llm',
          toolsUsed: [],
          refs: [],
          latencyMs: 1,
        },
      }),
    ).resolves.toMatchObject({
      created: false,
      message: { id: 'message-existing' },
      reply: { answer: 'Resposta persistida', source: 'deterministic' },
    });
  });

  it('rechecks the current permission footprint before replaying a completed user request', async () => {
    const h = harness();
    h.prisma.aiChatConversation.findFirst.mockResolvedValue({
      id: 'conversation-1',
      tenantId: 'tenant-a',
      branchId: 'branch-a',
      createdByUserId: 'user-a',
      requiredPermissions: ['report.view', 'inventory.view'],
    });
    h.prisma.aiChatMessage.create.mockRejectedValue({ code: 'P2002' });
    h.prisma.aiChatMessage.findFirst
      .mockResolvedValueOnce({
        id: 'question-1',
        content: 'Pergunta',
        metadata: null,
      })
      .mockResolvedValueOnce({
        id: 'answer-1',
        role: 'ASSISTANT',
        content: 'Estoque reservado',
        source: 'llm',
        metadata: null,
      });

    await expect(
      h.service.appendUserMessage({
        tenantId: 'tenant-a',
        branchId: 'branch-a',
        subjectId: 'user-a',
        conversationId: 'conversation-1',
        clientRequestId: 'request-1',
        question: 'Pergunta',
      }),
    ).rejects.toMatchObject({
      response: { code: 'AI_CHAT_PERMISSION_FOOTPRINT_MISMATCH' },
    });
    expect(h.prisma.aiChatMessage.findFirst).toHaveBeenCalledTimes(2);
    expect(h.prisma.aiChatMessage.updateMany).not.toHaveBeenCalled();
  });

  it('does not repeat provider work while another process owns a live request lease', async () => {
    const h = harness();
    h.prisma.aiChatMessage.create.mockRejectedValue({ code: 'P2002' });
    h.prisma.aiChatMessage.findFirst
      .mockResolvedValueOnce({
        id: 'message-user',
        conversationId: 'conversation-1',
        createdByUserId: 'user-a',
        role: 'USER',
        content: 'Pergunta',
        source: null,
        metadata: null,
        requestStatus: 'CLAIMED',
        requestLeaseToken: 'other-process',
        requestLeaseExpiresAt: new Date(Date.now() + 30_000),
        createdAt: new Date(),
      })
      .mockResolvedValueOnce(null);

    await expect(
      h.service.appendUserMessage({
        tenantId: 'tenant-a',
        branchId: 'branch-a',
        subjectId: 'user-a',
        conversationId: 'conversation-1',
        clientRequestId: 'request-1',
        question: 'Pergunta',
      }),
    ).rejects.toMatchObject({
      response: { code: 'AI_CHAT_REQUEST_IN_PROGRESS' },
    });
    expect(h.prisma.aiChatMessage.updateMany).toHaveBeenCalledTimes(1);
  });

  it('reclaims an expired request lease after a crashed process', async () => {
    const h = harness();
    h.prisma.aiChatMessage.create.mockRejectedValue({ code: 'P2002' });
    h.prisma.aiChatMessage.findFirst
      .mockResolvedValueOnce({
        id: 'message-user',
        conversationId: 'conversation-1',
        createdByUserId: 'user-a',
        role: 'USER',
        content: 'Pergunta',
        source: null,
        metadata: null,
        requestStatus: 'CLAIMED',
        requestLeaseToken: 'crashed-process',
        requestLeaseExpiresAt: new Date(0),
        createdAt: new Date(0),
      })
      .mockResolvedValueOnce(null);
    h.prisma.aiChatMessage.updateMany.mockResolvedValueOnce({ count: 1 });

    const reclaimed = await h.service.appendUserMessage({
      tenantId: 'tenant-a',
      branchId: 'branch-a',
      subjectId: 'user-a',
      conversationId: 'conversation-1',
      clientRequestId: 'request-1',
      question: 'Pergunta',
    });
    expect(reclaimed).toMatchObject({
      message: { id: 'message-user' },
      replay: null,
    });
    expect(typeof reclaimed.requestLeaseToken).toBe('string');
  });

  it('persists cancellation only for the same tenant, branch and owner', async () => {
    const h = harness();
    h.prisma.aiChatMessage.updateMany.mockResolvedValueOnce({ count: 1 });

    await expect(
      h.service.requestCancellation({
        tenantId: 'tenant-a',
        branchId: 'branch-a',
        subjectId: 'user-a',
        clientRequestId: 'request-a',
      }),
    ).resolves.toEqual({ count: 1 });

    expect(h.prisma.aiChatMessage.updateMany).toHaveBeenCalledWith({
      where: {
        tenantId: 'tenant-a',
        branchId: 'branch-a',
        createdByUserId: 'user-a',
        clientRequestId: 'request-a',
        role: 'USER',
        requestStatus: 'CLAIMED',
      },
      data: {
        requestStatus: 'CANCEL_REQUESTED',
        requestLeaseToken: null,
        requestLeaseExpiresAt: null,
      },
    });
  });

  it('terminalizes a timed-out claim without touching another lease owner', async () => {
    const h = harness();
    h.prisma.aiChatMessage.updateMany.mockResolvedValueOnce({ count: 1 });

    await expect(
      h.service.abortRequest({
        tenantId: 'tenant-a',
        branchId: 'branch-a',
        subjectId: 'user-a',
        clientRequestId: 'request-a',
        requestLeaseToken: 'lease-a',
      }),
    ).resolves.toEqual({ count: 1 });
    expect(h.prisma.aiChatMessage.updateMany).toHaveBeenCalledWith({
      where: {
        tenantId: 'tenant-a',
        branchId: 'branch-a',
        createdByUserId: 'user-a',
        clientRequestId: 'request-a',
        role: 'USER',
        requestStatus: 'CLAIMED',
        requestLeaseToken: 'lease-a',
      },
      data: {
        requestStatus: 'ABORTED',
        requestLeaseToken: null,
        requestLeaseExpiresAt: null,
      },
    });
  });
});

describe('long conversation context', () => {
  const scope = {
    tenantId: 'tenant-a',
    branchId: 'branch-a',
    subjectId: 'user-a',
    conversationId: 'conversation-1',
  };
  const conversation = {
    id: scope.conversationId,
    tenantId: scope.tenantId,
    branchId: scope.branchId,
    createdByUserId: scope.subjectId,
    title: 'Cardápio',
    requiredPermissions: ['report.view'],
    createdAt: new Date('2026-01-01T00:00:00Z'),
    updatedAt: new Date('2026-01-01T00:00:00Z'),
  };
  const rows = Array.from({ length: 30 }, (_, index) => [
    {
      id: `${index + 1}-user`,
      role: 'USER',
      content: `Pergunta ${index + 1}\n  texto literal  `,
      metadata: null,
      createdAt: new Date(Date.UTC(2026, 0, 1, 0, index, 0)),
    },
    {
      id: `${index + 1}-assistant`,
      role: 'ASSISTANT',
      content: `Resposta ${index + 1}`,
      metadata: { promptTokens: 18_000 },
      createdAt: new Date(Date.UTC(2026, 0, 1, 0, index, 1)),
    },
  ]).flat();

  it('same rows render identical bytes regardless of returned row order', async () => {
    const h = harness();
    h.prisma.aiChatConversation.findFirst.mockResolvedValue(conversation);
    h.prisma.aiChatMessage.findMany
      .mockResolvedValueOnce(rows)
      .mockResolvedValueOnce([...rows].reverse());
    const first = await h.service.context(scope);
    expect(JSON.stringify(await h.service.context(scope))).toBe(
      JSON.stringify(first),
    );
    expect(first[0].content).toBe(rows[0].content);
  });

  it('keeps the first turns of a 30-turn conversation within budget', async () => {
    const h = harness();
    h.prisma.aiChatConversation.findFirst.mockResolvedValue(conversation);
    h.prisma.aiChatMessage.findMany.mockResolvedValue(rows);
    const context = await h.service.context(scope);
    expect(context).toHaveLength(60);
    expect(context[0]).toEqual({ role: 'user', content: rows[0].content });
    expect(context.at(-1)).toEqual({
      role: 'assistant',
      content: 'Resposta 30',
    });
  });

  it('uses summary plus every literal recent turn after the committed cursor when over budget', async () => {
    const h = harness();
    h.prisma.aiChatConversation.findFirst.mockResolvedValue({
      ...conversation,
      summary: {
        decisoes: ['Nova esfiha'],
        metas: ['CMV 30%'],
        perguntasAbertas: [],
        numerosCitados: [],
        preferencias: [],
      },
      summaryThroughMessageId: '22-assistant',
    });
    h.prisma.aiChatMessage.findMany.mockResolvedValue(rows);
    const context = await h.service.context(scope);
    expect(context).toHaveLength(17);
    expect(context[0].content).toContain('Nova esfiha');
    expect(context[1].content).toBe(rows[44].content);
    expect(context.at(-1)!.content).toBe('Resposta 30');
  });

  it('retains the literal window when a summary is invalid or its cursor disappeared', async () => {
    const h = harness();
    h.prisma.aiChatConversation.findFirst.mockResolvedValue({
      ...conversation,
      summary: { metas: ['Contato João Silva'] },
      summaryThroughMessageId: '22-assistant',
    });
    h.prisma.aiChatMessage.findMany.mockResolvedValue(rows);
    expect(await h.service.context(scope)).toHaveLength(60);
    h.prisma.aiChatConversation.findFirst.mockResolvedValue({
      ...conversation,
      summary: {
        decisoes: [],
        metas: [],
        perguntasAbertas: [],
        numerosCitados: [],
        preferencias: [],
      },
      summaryThroughMessageId: 'deleted',
    });
    expect(await h.service.context(scope)).toHaveLength(60);
  });

  it('rejects reused request IDs for different question or attachment bytes before replay', async () => {
    const h = harness();
    h.prisma.aiChatMessage.create.mockRejectedValue({ code: 'P2002' });
    h.prisma.aiChatMessage.findFirst.mockResolvedValue({
      id: 'saved-user',
      content: 'Pergunta',
      metadata: { attachmentDigest: 'original-sha' },
    });
    await expect(
      h.service.appendUserMessage({
        ...scope,
        clientRequestId: 'request-1',
        question: 'Pergunta',
        attachmentDigest: 'different-sha',
      }),
    ).rejects.toMatchObject({
      response: { code: 'AI_CHAT_REQUEST_PAYLOAD_MISMATCH' },
    });
    expect(h.prisma.aiChatMessage.findFirst).toHaveBeenCalledTimes(1);
    expect(h.prisma.aiChatMessage.updateMany).not.toHaveBeenCalled();
  });

  it('gives deep questions their complete request lease and preserves exact saved question bytes', async () => {
    const h = harness();
    const createdAt = new Date();
    const deadlineAt = new Date(createdAt.getTime() + 115_000);
    h.prisma.aiChatMessage.create.mockResolvedValue({ id: 'message-new' });
    await h.service.appendUserMessage({
      ...scope,
      clientRequestId: 'request-2',
      question: '  Minha pergunta\ncontinua  ',
      deadlineAt,
    });
    const creationCall = h.prisma.aiChatMessage.create.mock.calls[0] as
      unknown[] | undefined;
    const creation: unknown = creationCall?.[0];
    expect(creation).toMatchObject({
      data: {
        content: '  Minha pergunta\ncontinua  ',
        requestLeaseExpiresAt: deadlineAt,
      },
    });
  });

  it('retains the attachment fingerprint while publishing progress', async () => {
    const h = harness();
    h.prisma.aiChatMessage.findFirst.mockResolvedValue({
      metadata: { attachmentDigest: 'sha256-original' },
    });
    await h.service.recordProgress({
      tenantId: scope.tenantId,
      branchId: scope.branchId,
      subjectId: scope.subjectId,
      clientRequestId: 'request-1',
      requestLeaseToken: 'lease-1',
      progress: { version: 1, steps: [] },
    });
    const updateCall = h.prisma.aiChatMessage.updateMany.mock.calls[0] as
      unknown[] | undefined;
    const update: unknown = updateCall?.[0];
    expect(update).toMatchObject({
      data: {
        metadata: {
          attachmentDigest: 'sha256-original',
          progress: { version: 1, steps: [] },
        },
      },
    });
  });

  it('returns the prior provider ID only after scoped permission checks', async () => {
    const h = harness();
    h.prisma.aiChatConversation.findFirst.mockResolvedValue(conversation);
    h.prisma.aiChatMessage.findFirst.mockResolvedValue({
      metadata: { providerResponseId: 'msg_123' },
    });
    await expect(h.service.previousProviderResponseId(scope)).resolves.toBe(
      'msg_123',
    );
    expect(h.prisma.aiChatConversation.findFirst).toHaveBeenCalledTimes(2);
    expect(h.prisma.aiChatMessage.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          conversationId: scope.conversationId,
          role: 'ASSISTANT',
        },
      }),
    );
  });
});

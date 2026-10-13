import { ConfigService } from '@nestjs/config';
import { ChatSummaryService } from './chat-summary.service';
import {
  orderedContextRows,
  parseConversationMemory,
  renderConversationMemory,
  rowsAfterSummary,
  summaryCandidateRows,
} from './chat-conversation-summary';

const scope = {
  tenantId: 'tenant-a',
  branchId: 'branch-a',
  subjectId: 'owner-a',
  conversationId: 'conversation-a',
  committedMessageId: '30-assistant',
};
const summary = {
  decisoes: ['Preparar nova esfiha'],
  metas: ['CMV de 30%'],
  perguntasAbertas: ['Escolher fornecedor'],
  numerosCitados: [
    { texto: 'R$ 25/kg de frango', periodo: 'Informado neste turno' },
  ],
  preferencias: ['Priorizar entrega'],
};

function fixture() {
  const rows = Array.from({ length: 30 }, (_, index) => [
    {
      id: `${index + 1}-user`,
      role: 'USER',
      content: `Pergunta ${index + 1}`,
      metadata: null,
      createdAt: new Date(Date.UTC(2026, 0, 1, 0, index, 0)),
    },
    {
      id: `${index + 1}-assistant`,
      role: 'ASSISTANT',
      content: `Resposta ${index + 1}`,
      metadata: { promptTokens: 45_000 },
      createdAt: new Date(Date.UTC(2026, 0, 1, 0, index, 1)),
    },
  ]).flat();
  let conversation = {
    id: scope.conversationId,
    summary: null as unknown,
    summaryThroughMessageId: null as string | null,
    requiredPermissions: ['report.view'],
  };
  const updateMany = jest.fn(
    (input: {
      where: { summaryThroughMessageId: string | null };
      data: { summary: unknown; summaryThroughMessageId: string };
    }) => {
      if (
        input.where.summaryThroughMessageId !==
        conversation.summaryThroughMessageId
      )
        return Promise.resolve({ count: 0 });
      conversation = { ...conversation, ...input.data };
      return Promise.resolve({ count: 1 });
    },
  );
  const prisma = {
    aiChatConversation: {
      findFirst: jest
        .fn()
        .mockImplementation(() => Promise.resolve({ ...conversation })),
      updateMany,
    },
    aiChatMessage: { findMany: jest.fn().mockResolvedValue(rows) },
    user: {
      findFirst: jest.fn().mockResolvedValue({
        roles: [
          { role: { permissions: [{ permission: { key: 'report.view' } }] } },
        ],
      }),
    },
  };
  const run = jest
    .fn<
      Promise<{ text: string }>,
      [
        unknown,
        {
          modelClass: string;
          tools: unknown[];
          input: Array<{ content: string }>;
        },
        unknown,
      ]
    >()
    .mockResolvedValue({ text: JSON.stringify(summary) });
  const service = new ChatSummaryService(
    prisma as never,
    { run } as never,
    new ConfigService({ AI_CHAT_HISTORY_TOKENS: 40_000 }),
  );
  return { service, prisma, run, rows, current: () => conversation };
}

describe('background conversation summaries', () => {
  it('keeps causal pairs when UUID order and completion time disagree, before protecting the last eight turns', () => {
    const at = new Date('2026-10-12T12:00:00.000Z');
    const questions = Array.from({ length: 10 }, (_, index) => ({
      id: `z-question-${String(index).padStart(2, '0')}`,
      role: 'USER',
      content: `Pergunta ${index}`,
      metadata: null,
      createdAt: at,
    }));
    const answers = questions.map((question, index) => ({
      id: `a-answer-${String(9 - index).padStart(2, '0')}`,
      role: 'ASSISTANT',
      content: `Resposta ${index}`,
      replyToMessageId: question.id,
      metadata: null,
      createdAt: at,
    }));
    const expected = questions.flatMap((question, index) => [
      question,
      answers[index],
    ]);
    // An older question can also finish after the next question's answer.
    answers[0].createdAt = new Date(at.getTime() + 1_000);
    const ordered = orderedContextRows([...answers, ...questions]);
    expect(ordered).toEqual(expected);
    const candidates = summaryCandidateRows(ordered);
    expect(candidates).toEqual(expected.slice(0, 4));
    expect(rowsAfterSummary(ordered, candidates.at(-1)!.id)).toEqual(
      expected.slice(4),
    );
    expect(summaryCandidateRows(ordered, candidates.at(-1)!.id)).toEqual([]);
  });

  it('runs after commit and advances the cursor only through complete turns before the last eight', async () => {
    const h = fixture();
    await expect(h.service.summarizeAfterCommit(scope)).resolves.toBe(true);
    expect(h.current().summaryThroughMessageId).toBe('22-assistant');
    expect(
      h.prisma.aiChatConversation.updateMany.mock.calls[0]?.[0],
    ).toMatchObject({
      where: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        createdByUserId: scope.subjectId,
        summaryThroughMessageId: null,
      },
    });
    const request = h.run.mock.calls[0][1];
    expect(request.modelClass).toBe('summary');
    expect(request.tools).toEqual([]);
    expect(request.input[0].content).toContain('Pergunta 1');
    expect(request.input[0].content).not.toContain('Pergunta 23');
  });

  it('does not call a provider until the referenced assistant answer exists', async () => {
    const h = fixture();
    await expect(
      h.service.summarizeAfterCommit({
        ...scope,
        committedMessageId: 'not-committed',
      }),
    ).resolves.toBe(false);
    expect(h.run).not.toHaveBeenCalled();
  });

  it('uses actual recorded prompt usage including cache instead of counting text bytes', async () => {
    const h = fixture();
    h.rows.at(-1)!.metadata = { promptTokens: 39_999 };
    h.rows[0].content = 'x'.repeat(200_000);
    await expect(h.service.summarizeAfterCommit(scope)).resolves.toBe(false);
    expect(h.run).not.toHaveBeenCalled();
  });

  it('is idempotent in process and on retries after a successful compare-and-set', async () => {
    const h = fixture();
    await expect(
      Promise.all([
        h.service.summarizeAfterCommit(scope),
        h.service.summarizeAfterCommit(scope),
      ]),
    ).resolves.toEqual([true, true]);
    await expect(h.service.summarizeAfterCommit(scope)).resolves.toBe(false);
    expect(h.run).toHaveBeenCalledTimes(1);
  });

  it('a delayed older job never regresses the cursor or summarizes later turns', async () => {
    const h = fixture();
    await expect(
      h.service.summarizeAfterCommit({
        ...scope,
        committedMessageId: '29-assistant',
      }),
    ).resolves.toBe(true);
    expect(h.current().summaryThroughMessageId).toBe('21-assistant');
    expect(h.run.mock.calls[0][1].input[0].content).not.toContain(
      'Pergunta 22',
    );
    await expect(h.service.summarizeAfterCommit(scope)).resolves.toBe(true);
    expect(h.current().summaryThroughMessageId).toBe('22-assistant');
    await expect(
      h.service.summarizeAfterCommit({
        ...scope,
        committedMessageId: '29-assistant',
      }),
    ).resolves.toBe(false);
    expect(h.current().summaryThroughMessageId).toBe('22-assistant');
    expect(h.run).toHaveBeenCalledTimes(2);
  });

  it('refuses a stale snapshot if the permission footprint widened before the provider call', async () => {
    const h = fixture();
    h.prisma.aiChatConversation.findFirst
      .mockResolvedValueOnce({ ...h.current() })
      .mockResolvedValueOnce({
        ...h.current(),
        requiredPermissions: ['report.view', 'inventory.view'],
      });
    await expect(h.service.summarizeAfterCommit(scope)).resolves.toBe(false);
    expect(h.run).not.toHaveBeenCalled();
  });

  it('does not overwrite a summary advanced by another replica', async () => {
    const h = fixture();
    h.prisma.aiChatConversation.updateMany.mockResolvedValueOnce({ count: 0 });
    await expect(h.service.summarizeAfterCommit(scope)).resolves.toBe(false);
    expect(h.current().summaryThroughMessageId).toBeNull();
  });

  it('redacts outgoing history and refuses personal data from the generated summary', async () => {
    const h = fixture();
    h.rows[0].content =
      'Contato: João Silva, joao@example.com, gerente Maria Santos';
    h.run.mockResolvedValueOnce({
      text: JSON.stringify({
        ...summary,
        preferencias: ['gerente Maria Santos prefere entrega'],
      }),
    });
    await expect(h.service.summarizeAfterCommit(scope)).resolves.toBe(false);
    const request = h.run.mock.calls[0][1];
    expect(request.input[0].content).not.toMatch(/João|Maria|joao@example.com/);
    expect(h.prisma.aiChatConversation.updateMany).not.toHaveBeenCalled();
    for (const text of [
      'joao@example.com',
      '+55 11 99999-9999',
      'CPF 123.456.789-01',
      'Rua Exemplo, 10',
      'Cliente João Silva',
      'Gerente João Silva',
      'João Silva, gerente',
      'nome: joão',
    ]) {
      expect(
        parseConversationMemory({ ...summary, preferencias: [text] }),
      ).toBeNull();
    }
  });

  it('failure keeps the literal window and permits a later retry', async () => {
    const h = fixture();
    h.run.mockRejectedValueOnce(new Error('unavailable'));
    await expect(h.service.summarizeAfterCommit(scope)).resolves.toBe(false);
    expect(h.current().summaryThroughMessageId).toBeNull();
    expect(h.prisma.aiChatConversation.updateMany).not.toHaveBeenCalled();
    await expect(h.service.summarizeAfterCommit(scope)).resolves.toBe(true);
  });

  it('does not summarize when current permissions no longer cover conversation contents', async () => {
    const h = fixture();
    h.prisma.user.findFirst.mockResolvedValueOnce({ roles: [] });
    await expect(h.service.summarizeAfterCommit(scope)).resolves.toBe(false);
    expect(h.run).not.toHaveBeenCalled();
  });

  it('renders deterministic context without a claim evidence reference', () => {
    const parsed = parseConversationMemory({
      ...summary,
      numerosCitados: [
        { periodo: 'Informado neste turno', texto: 'R$ 25/kg de frango' },
      ],
    });
    expect(parsed).not.toBeNull();
    expect(renderConversationMemory(parsed!)).toBe(
      renderConversationMemory(summary),
    );
    expect(renderConversationMemory(summary)).not.toContain('"ref"');
    expect(renderConversationMemory(summary)).toContain('nunca evidência');
  });
});

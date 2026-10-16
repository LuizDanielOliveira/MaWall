import { Prisma } from '@prisma/client';
import { RestaurantMemoryService } from '../memory/restaurant-memory.service';
import {
  AssistantChatService,
  WEB_RESEARCH_BUDGET_MS,
  WEB_RESEARCH_WITH_FETCH_BUDGET_MS,
} from './assistant-chat.service';
import {
  CHAT_CONCLUDE_INSTRUCTION,
  CHAT_CONTINUE_INSTRUCTION,
  CHAT_SYSTEM_PROMPT,
} from './chat-prompt';
import { CHAT_NO_EVIDENCE_ANSWER } from './chat-claims';
import { AI_CHAT_DEADLINE_MS } from './chat-execution.policy';
import type {
  AiProviderContext,
  AiProviderRequest,
  AiProviderResponse,
} from '../providers/ai-provider.port';

/**
 * AI-01 (read-only deterministico) — o caminho que a producao REALMENTE roda.
 *
 * Todo harness de chat pinava `provider.enabled: true`, entao o unico ramo que
 * o beta liga (AI_PROVIDER=deterministic, sem provider de rede) nunca tinha
 * sido executado por teste nenhum. Este spec prova tres coisas do aceite:
 *
 * 1. sem provider, a resposta nasce do resumo deterministico das ferramentas,
 *    e marcada `source: 'deterministic'` e NENHUMA chamada de provider ocorre;
 * 2. `get_pending_actions` usa o probe puro `peekPending` — a leitura do chat
 *    nunca dispara a expiracao/exposicao que pertence ao job com fence;
 * 3. o laco de provider respeita o teto de esforço: depois de no máximo cinco
 *    rodadas a chamada seguinte proibe ferramentas (mesma lista,
 *    `toolChoice: 'none'`) e um modelo que insiste em ferramenta cai no
 *    fallback deterministico em vez de rodar para sempre.
 */

type ToolRecommendation = {
  id: string;
  title: string;
  actionData: { ref: string } | null;
};

function textResponse(): AiProviderResponse {
  const structured = JSON.stringify({
    claims: [],
    uncertaintyReasons: ['DATA_INCOMPLETE'],
  });
  return {
    provider: 'openai',
    model: 'gpt-test',
    responseId: 'response-text',
    requestId: 'request-text',
    text: structured,
    items: [{ type: 'message', role: 'assistant', content: structured }],
    toolCalls: [],
    usage: { inputTokens: 10, cachedInputTokens: 0, outputTokens: 5 },
  };
}

function toolResponse(name: string): AiProviderResponse {
  return {
    provider: 'openai',
    model: 'gpt-test',
    responseId: 'response-tool',
    requestId: 'request-tool',
    text: '',
    items: [{ type: 'tool_call', callId: 'tool-1', name, arguments: {} }],
    toolCalls: [{ type: 'tool_call', callId: 'tool-1', name, arguments: {} }],
    usage: { inputTokens: 10, cachedInputTokens: 0, outputTokens: 5 },
  };
}

function makeService(options: {
  providerEnabled: boolean;
  streamingAvailable?: boolean;
  responses?: AiProviderResponse[];
  pendingActions?: ToolRecommendation[];
  situation?: {
    riskLevel: string;
    evidence: Array<{ ref: string; kind: string; summary: string }>;
  };
  prisma?: Record<string, unknown>;
  reports?: { overview: jest.Mock };
  chatActions?: Record<string, unknown>;
  research?: jest.Mock;
  config?: Record<string, unknown>;
  assertEnabled?: jest.Mock;
  menu?: Record<string, unknown>;
  /** Prazo que o governador da a pergunta (padrao: o prazo normal). */
  deadlineMs?: number;
  restaurantMemory?: RestaurantMemoryService;
}) {
  const providerRun = jest.fn<
    Promise<AiProviderResponse>,
    [AiProviderContext, AiProviderRequest, { signal?: AbortSignal }?]
  >();
  for (const response of options.responses ?? []) {
    providerRun.mockResolvedValueOnce(response);
  }
  const prisma = {
    branch: {
      findUnique: jest.fn().mockResolvedValue({
        locale: 'pt-BR',
        currency: 'BRL',
        timezone: 'America/Sao_Paulo',
      }),
    },
    aiDecisionLog: {
      create: jest.fn().mockResolvedValue({ id: 'decision-1' }),
    },
    ...options.prisma,
  };
  const evidence = {
    gather: jest.fn().mockResolvedValue(
      options.situation ?? {
        riskLevel: 'high',
        evidence: [
          {
            ref: 'salon:branch-1',
            kind: 'salon',
            summary: '2 mesas abertas há 40 minutos',
          },
        ],
      },
    ),
  };
  const actions = {
    peekPending: jest.fn().mockResolvedValue(options.pendingActions ?? []),
    pending: jest.fn(),
  };
  const provider = {
    enabled: options.providerEnabled,
    streamingAvailable: options.streamingAvailable ?? false,
    run: providerRun,
    webResearchAvailable: Boolean(options.research),
    research: options.research ?? jest.fn(),
    assertEnabled:
      options.assertEnabled ?? jest.fn().mockResolvedValue(undefined),
  };
  const conversations = {
    resolveOwnedConversation: jest
      .fn()
      .mockResolvedValue({ id: 'conversation-1' }),
    context: jest.fn().mockResolvedValue([]),
    appendUserMessage: jest.fn().mockResolvedValue({
      message: { id: 'message-user-1' },
      replay: null,
      requestLeaseToken: 'lease-1',
    }),
    appendAssistantMessage: jest.fn(
      (input: { reply: unknown }): Promise<unknown> =>
        Promise.resolve({
          message: { id: 'message-ai-1' },
          reply: input.reply,
          created: true,
        }),
    ),
    abortRequest: jest.fn().mockResolvedValue({ count: 1 }),
    isCancellationRequested: jest.fn().mockResolvedValue(false),
    recordProgress: jest.fn().mockResolvedValue({ count: 1 }),
  };
  const governor = {
    run: jest.fn(
      (
        _input: unknown,
        operation: (signal: AbortSignal, deadlineAt: Date) => Promise<unknown>,
      ) =>
        operation(
          new AbortController().signal,
          new Date(Date.now() + (options.deadlineMs ?? AI_CHAT_DEADLINE_MS)),
        ),
    ),
    cancel: jest.fn().mockReturnValue(false),
  };
  const service = new AssistantChatService(
    prisma as never,
    evidence as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    actions as never,
    (options.menu ?? {}) as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    provider as never,
    conversations as never,
    governor as never,
    { search: jest.fn().mockResolvedValue([]) } as never,
    (options.reports ?? {}) as never,
    (options.chatActions ?? { enabled: () => false }) as never,
    undefined,
    {
      get: (key: string) => options.config?.[key],
    } as never,
    undefined,
    options.restaurantMemory,
  );
  return { service, providerRun, evidence, actions, conversations, provider };
}

function askInput(question: string) {
  return {
    tenantId: 'tenant-1',
    branchId: 'branch-1',
    subjectId: 'user-1',
    question,
    clientRequestId: 'request-1',
    requestId: 'request-1',
    idempotencyKey: 'request-1',
    permissions: ['report.view'],
  };
}

describe('AssistantChatService no modo deterministico (sem provider de rede)', () => {
  it('responde com o resumo honesto das ferramentas, sem tocar provider', async () => {
    const h = makeService({ providerEnabled: false });

    const reply = (await h.service.ask(askInput('Como está o salão?'))) as {
      answer: string;
      source: string;
      uncertainty: string;
      toolsUsed: string[];
    };

    expect(h.providerRun).not.toHaveBeenCalled();
    expect(reply.source).toBe('deterministic');
    expect(reply.answer).toContain('Situação atual — risco high');
    expect(reply.answer).toContain('2 mesas abertas há 40 minutos');
    // O motivo do fallback e explicito para o operador, nunca silencio.
    expect(reply.uncertainty).not.toBe('');
    expect(reply.toolsUsed).toContain('get_current_situation');
    expect(h.evidence.gather).toHaveBeenCalledWith(
      'tenant-1',
      'branch-1',
      expect.any(Date),
    );
  });

  it('get_pending_actions le pelo probe puro e nunca pela leitura que expira', async () => {
    const h = makeService({
      providerEnabled: true,
      responses: [toolResponse('get_pending_actions'), textResponse()],
      pendingActions: [
        {
          id: 'rec-1',
          title: 'Repor farinha',
          actionData: { ref: 'pattern:rec-1' },
        },
      ],
    });

    await h.service.ask(askInput('O que está pendente?'));

    expect(h.actions.peekPending).toHaveBeenCalledWith(
      'tenant-1',
      'branch-1',
      expect.any(Date),
    );
    // `pending()` marca exposicao e expira recomendacoes; no chat read-only a
    // escrita pertence exclusivamente ao job com fence.
    expect(h.actions.pending).not.toHaveBeenCalled();
  });

  // A terceira rodada aumenta o esforço e o teto chega a cinco; a última só escreve.
  it('escala o raciocínio até cinco rodadas; a chamada seguinte só conclui e a insistência cai no fallback', async () => {
    const h = makeService({
      providerEnabled: true,
      responses: Array.from({ length: 6 }, () =>
        toolResponse('get_current_situation'),
      ),
    });

    const reply = (await h.service.ask(askInput('E agora?'))) as {
      source: string;
    };

    expect(h.providerRun).toHaveBeenCalledTimes(6);
    const rounds = h.providerRun.mock.calls.map((call) => call[1]);
    expect(rounds.map((round) => round.toolChoice)).toEqual([
      'auto',
      'auto',
      'auto',
      'auto',
      'auto',
      'none',
    ]);
    // A lista de ferramentas e a MESMA em todas as rodadas (o Claude recusa
    // historico com chamada de ferramenta sem as definicoes, e mudar `tools`
    // invalidaria o raciocinio e o cache); so a escolha muda para `none`.
    for (const round of rounds) expect(round.tools).toEqual(rounds[0].tools);
    // Entre as rodadas, a instrucao diz se ainda pode pedir ou se conclui
    // (o historico e append-only: a ultima chamada traz a conversa inteira).
    expect(userMessages(rounds[5])).toEqual([
      'E agora?',
      CHAT_CONTINUE_INSTRUCTION,
      CHAT_CONTINUE_INSTRUCTION,
      CHAT_CONTINUE_INSTRUCTION,
      CHAT_CONTINUE_INSTRUCTION,
      CHAT_CONCLUDE_INSTRUCTION,
    ]);
    // Modelo que pede ferramenta alem do teto nao roda outra rodada: vira
    // resposta deterministica com motivo, nunca um laco.
    expect(reply.source).toBe('deterministic');
    // A tela viu cada rodada: o primeiro olhar, as seguintes e a conclusao.
    const lastSnapshot = h.conversations.recordProgress.mock.calls.at(
      -1,
    ) as unknown[];
    const steps = (
      lastSnapshot[0] as { progress: { steps: Array<{ key: string }> } }
    ).progress.steps.map((step) => step.key);
    expect(steps).toEqual(
      expect.arrayContaining([
        'think',
        'think:2',
        'think:3',
        'think:4',
        'think:5',
        'write',
      ]),
    );
  });

  it('perto do prazo da pergunta, a rodada seguinte so conclui', async () => {
    const h = makeService({
      providerEnabled: true,
      deadlineMs: 11_000,
      responses: [toolResponse('get_current_situation'), textResponse()],
    });

    await h.service.ask(askInput('E agora?'));

    const rounds = h.providerRun.mock.calls.map((call) => call[1]);
    // A primeira rodada pode ler; sem tempo reservado para escrever não há outra.
    expect(rounds.map((round) => round.toolChoice)).toEqual(['auto', 'none']);
    expect(userMessages(rounds[1])).toEqual([
      'E agora?',
      CHAT_CONCLUDE_INSTRUCTION,
    ]);
  });
});

function userMessages(request: AiProviderRequest): string[] {
  return request.input.flatMap((item) =>
    item.type === 'message' && item.role === 'user' ? [item.content] : [],
  );
}

/**
 * A cadeia inteira com respostas no formato que o Claude devolve em producao:
 * refs com alias `source:N`, numeros que so existem dentro do `summary` da
 * situacao e frase de conversa sem refs. Antes deste teste, "Olá" virava
 * "Não há evidência suficiente" e "como está meu restaurante?" so trazia a
 * linha de incerteza, porque o validador recusava todas as claims.
 */
describe('AssistantChatService com o Claude (cadeia completa)', () => {
  const claude = (
    items: AiProviderResponse['items'],
    text = '',
  ): AiProviderResponse => ({
    provider: 'anthropic',
    model: 'claude-opus-5-5',
    responseId: 'msg-1',
    requestId: 'req-1',
    text,
    items,
    toolCalls: items.filter((item) => item.type === 'tool_call'),
    usage: { inputTokens: 10, cachedInputTokens: 0, outputTokens: 5 },
  });
  const structured = (claims: object[]) => {
    const text = JSON.stringify({
      claims: claims.map((item) => ({
        kind: 'fact',
        proposedFigures: [],
        ...item,
      })),
      uncertaintyReasons: [],
    });
    return claude(
      [{ type: 'message', role: 'assistant', content: text }],
      text,
    );
  };
  const noSummary = (ref: string, value: number, kind = 'count') => ({
    ref,
    path: '/summary',
    value,
    display: String(value),
    kind,
    unit: kind === 'duration' ? 'min' : null,
  });

  it('responde a saudacao direto, em uma rodada e sem ferramentas', async () => {
    const saudacao =
      'Olá! Posso analisar o salão, a cozinha, o cardápio, as vendas e o estoque.';
    const h = makeService({
      providerEnabled: true,
      responses: [
        structured([{ text: saudacao, refs: [], figures: [], entities: [] }]),
      ],
    });

    const reply = (await h.service.ask(askInput('Olá'))) as {
      answer: string;
      source: string;
      toolsUsed: string[];
    };

    expect(h.providerRun).toHaveBeenCalledTimes(1);
    expect(reply.source).toBe('llm');
    expect(reply.answer).toBe(saudacao);
    expect(reply.toolsUsed).toEqual([]);
  });

  it('responde a situacao com os numeros do summary e as refs restauradas', async () => {
    // Onze evidencias: a ultima recebe o alias `source:11`, que a troca
    // antiga corrompia ao restaurar `source:1` primeiro.
    const mesas = Array.from({ length: 10 }, (_, index) => ({
      ref: `table:t${index + 1}`,
      kind: 'table_waiting',
      summary: `Mesa ${index + 1} chamando atendimento há 9 min`,
    }));
    const h = makeService({
      providerEnabled: true,
      situation: {
        riskLevel: 'NORMAL',
        evidence: [
          {
            ref: 'load:branch-1',
            kind: 'kitchen_load',
            summary:
              'Risco NORMAL: 0 em preparo, 2 atrasados, 0 prazos estourados',
          },
          ...mesas,
        ],
      },
      responses: [
        claude([
          {
            type: 'tool_call',
            callId: 'toolu_1',
            name: 'get_current_situation',
            arguments: {},
          },
        ]),
        structured([
          {
            text: 'A cozinha tem 0 itens em preparo e 2 atrasados.',
            refs: ['source:1'],
            figures: [noSummary('source:1', 0), noSummary('source:1', 2)],
            entities: [],
          },
          {
            text: 'A Mesa 10 chama atendimento há 9 min.',
            refs: ['source:11'],
            figures: [
              noSummary('source:11', 10, 'number'),
              noSummary('source:11', 9, 'duration'),
            ],
            entities: [
              { ref: 'source:11', path: '/summary', label: 'Mesa 10' },
            ],
          },
        ]),
      ],
    });

    const reply = (await h.service.ask(
      askInput('como está meu restaurante?'),
    )) as {
      answer: string;
      source: string;
      sources: Array<{ ref: string }>;
      claims: unknown[];
    };

    const toolResult = h.providerRun.mock.calls[1][1].input.find(
      (item) => item.type === 'tool_result',
    );
    expect(toolResult).toBeDefined();
    expect(JSON.stringify(toolResult)).toContain('source:11');
    expect(JSON.stringify(toolResult)).not.toContain('table:t10');

    expect(reply.source).toBe('llm');
    expect(reply.claims).toHaveLength(2);
    expect(reply.answer).toContain(
      'A cozinha tem 0 itens em preparo e 2 atrasados.',
    );
    expect(reply.answer).toContain('A Mesa 10 chama atendimento há 9 min.');
    // A citacao vira fonte clicavel; o texto do gestor fica sem ref crua.
    expect(reply.answer).not.toContain('table:t10');
    expect(reply.answer).not.toContain('Não há evidência suficiente');
    expect(reply.sources.map((entry) => entry.ref).sort()).toEqual([
      'load:branch-1',
      'table:t10',
    ]);
  });
});

describe('AssistantChatService: contexto da pergunta', () => {
  const salonPrisma = {
    restaurantTable: { count: jest.fn().mockResolvedValue(20) },
    tableSession: {
      aggregate: jest.fn().mockResolvedValue({
        _count: { _all: 12 },
        _sum: { partySize: 31 },
      }),
    },
    bill: {
      count: jest.fn().mockResolvedValue(7),
      aggregate: jest.fn().mockResolvedValue({
        _sum: { totalCents: 0 },
        _count: { _all: 0 },
      }),
    },
  };
  const answer = (claims: object[]): AiProviderResponse => {
    const text = JSON.stringify({
      claims: claims.map((item) => ({
        kind: 'fact',
        proposedFigures: [],
        ...item,
      })),
      uncertaintyReasons: [],
    });
    return {
      provider: 'anthropic',
      model: 'claude-opus-5-5',
      responseId: 'msg-1',
      requestId: 'req-1',
      text,
      items: [{ type: 'message', role: 'assistant', content: text }],
      toolCalls: [],
      usage: { inputTokens: 10, cachedInputTokens: 0, outputTokens: 5 },
    };
  };

  it('vai ao modelo em todas as rodadas, igual, separado das instrucoes fixas', async () => {
    const h = makeService({
      providerEnabled: true,
      responses: [toolResponse('get_current_situation'), textResponse()],
    });

    await h.service.ask(askInput('E agora?'));

    const [first, second] = h.providerRun.mock.calls.map((call) => call[1]);
    const firstContext = first.input.find(
      (item) =>
        item.type === 'system_note' &&
        item.content.includes('CONTEXTO DESTA PERGUNTA'),
    );
    const secondContext = second.input.find(
      (item) =>
        item.type === 'system_note' &&
        item.content.includes('CONTEXTO DESTA PERGUNTA'),
    );
    expect(firstContext?.type).toBe('system_note');
    expect(
      firstContext && 'content' in firstContext ? firstContext.content : '',
    ).toMatch(/Hoje: \S+, \d{2}\/\d{2}\/\d{4}/);
    // Producao roda AI_MODE=read-only: o modelo sabe disso antes de responder.
    expect(
      firstContext && 'content' in firstContext ? firstContext.content : '',
    ).toContain('SÓ LEITURA');
    expect(secondContext).toEqual(firstContext);
    expect(first.contextInstructions).toBeUndefined();
    expect(second.contextInstructions).toBeUndefined();
    expect(
      first.input.findIndex((item) => item === firstContext),
    ).toBeGreaterThan(
      first.input.findIndex(
        (item) => item.type === 'message' && item.role === 'user',
      ),
    );
    // As instrucoes fixas seguem identicas para todo mundo (o cache delas).
    expect(first.instructions).toBe(CHAT_SYSTEM_PROMPT);
    expect(second.instructions).toBe(CHAT_SYSTEM_PROMPT);
  });

  it('o numero do retrato ao vivo e citavel e vira a fonte "Agora no restaurante"', async () => {
    const h = makeService({
      providerEnabled: true,
      prisma: salonPrisma,
      responses: [
        answer([
          {
            text: 'Agora são 12 mesas ativas, com 31 pessoas sentadas.',
            refs: ['live:agora'],
            figures: [
              {
                ref: 'live:agora',
                path: '/salao/mesasAtivas',
                value: 12,
                display: '12',
                kind: 'count',
                unit: null,
              },
              {
                ref: 'live:agora',
                path: '/salao/pessoasSentadas',
                value: 31,
                display: '31',
                kind: 'count',
                unit: null,
              },
            ],
            entities: [],
          },
        ]),
      ],
    });

    const reply = (await h.service.ask(askInput('Como está o salão?'))) as {
      answer: string;
      claims: unknown[];
      sources: Array<{ ref: string; label: string }>;
      requiredPermissions?: unknown;
    };

    const context = h.providerRun.mock.calls[0][1].input.find(
      (item) =>
        item.type === 'system_note' &&
        item.content.includes('CONTEXTO DESTA PERGUNTA'),
    );
    expect(context && 'content' in context ? context.content : '').toContain(
      '"mesasAtivas":12',
    );
    expect(reply.claims).toHaveLength(1);
    expect(reply.answer).toBe(
      'Agora são 12 mesas ativas, com 31 pessoas sentadas.',
    );
    expect(reply.sources).toEqual([
      { ref: 'live:agora', label: 'Agora no restaurante' },
    ]);
    // O retrato sai do que report.view ja mostra: a pegada nao cresce.
    const appended = h.conversations.appendAssistantMessage.mock
      .calls[0][0] as {
      requiredPermissions: string[];
    };
    expect(appended.requiredPermissions).toEqual(['report.view']);
  });

  it('numero que nao esta no retrato e recusado', async () => {
    const h = makeService({
      providerEnabled: true,
      prisma: salonPrisma,
      responses: [
        answer([
          {
            text: 'Agora são 15 mesas ativas.',
            refs: ['live:agora'],
            figures: [
              {
                ref: 'live:agora',
                path: '/salao/mesasAtivas',
                value: 15,
                display: '15',
                kind: 'count',
                unit: null,
              },
            ],
            entities: [],
          },
        ]),
      ],
    });

    const reply = (await h.service.ask(askInput('Como está o salão?'))) as {
      answer: string;
      claims: unknown[];
    };

    expect(reply.claims).toHaveLength(0);
    expect(reply.answer).not.toContain('15 mesas');
  });

  it('sem provider de rede o contexto nem e lido', async () => {
    const tableCount = jest.fn().mockResolvedValue(20);
    const h = makeService({
      providerEnabled: false,
      prisma: { ...salonPrisma, restaurantTable: { count: tableCount } },
    });

    await h.service.ask(askInput('Como está o salão?'));

    expect(tableCount).not.toHaveBeenCalled();
  });
});

describe('AssistantChatService: graficos na conversa', () => {
  // O grafico "desde que a conta existe" termina HOJE. Sem relogio fixo, o
  // teste escrito em 11/10/2026 quebrou no dia seguinte (gate:attest de
  // 12/10/2026). So a data e congelada; prazos e esperas continuam reais.
  beforeEach(() => {
    jest.useFakeTimers({
      now: new Date('2026-10-11T15:00:00Z'),
      doNotFake: [
        'hrtime',
        'nextTick',
        'performance',
        'queueMicrotask',
        'requestAnimationFrame',
        'cancelAnimationFrame',
        'requestIdleCallback',
        'cancelIdleCallback',
        'setImmediate',
        'clearImmediate',
        'setInterval',
        'clearInterval',
        'setTimeout',
        'clearTimeout',
      ],
    });
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  const claude = (
    items: AiProviderResponse['items'],
    text = '',
  ): AiProviderResponse => ({
    provider: 'anthropic',
    model: 'claude-opus-5-5',
    responseId: 'msg-1',
    requestId: 'req-1',
    text,
    items,
    toolCalls: items.filter((item) => item.type === 'tool_call'),
    usage: { inputTokens: 10, cachedInputTokens: 0, outputTokens: 5 },
  });
  const chartCall = (args: Record<string, unknown>) =>
    claude([
      {
        type: 'tool_call',
        callId: 'toolu_chart',
        name: 'get_chart_data',
        arguments: { de: '', ate: '', ...args },
      },
    ]);
  const answer = (charts: object[], claims: object[] = []) => {
    const text = JSON.stringify({
      claims: claims.map((item) => ({
        kind: 'fact',
        proposedFigures: [],
        ...item,
      })),
      uncertaintyReasons: [],
      followUps: [],
      charts,
    });
    return claude(
      [{ type: 'message', role: 'assistant', content: text }],
      text,
    );
  };
  const chartPrisma = () => ({
    $queryRaw: jest.fn().mockResolvedValue([
      { bucket: '2026-08-01', total: 9_800_000n, count: 410n },
      { bucket: '2026-09-01', total: 8_100_000n, count: 350n },
    ]),
    bill: {
      findFirst: jest
        .fn()
        .mockResolvedValue({ closedAt: new Date('2026-08-03T22:00Z') }),
    },
    branch: {
      findUnique: jest.fn().mockResolvedValue({
        locale: 'pt-BR',
        currency: 'BRL',
        timezone: 'America/Sao_Paulo',
      }),
      findFirst: jest
        .fn()
        .mockResolvedValue({ createdAt: new Date('2026-08-01T12:00Z') }),
    },
    orderItem: { findMany: jest.fn().mockResolvedValue([]) },
  });
  const bestMonth = {
    text: 'Agosto foi o seu melhor mês, com R$ 98.000,00.',
    refs: ['source:1'],
    figures: [
      {
        ref: 'source:1',
        path: '/resumo/maior/valor',
        value: 9_800_000,
        display: 'R$ 98.000,00',
        kind: 'currency_minor',
        unit: 'BRL',
      },
    ],
    entities: [],
  };

  it('"me mande um grafico desde que a conta existe": o servidor desenha do dado', async () => {
    const h = makeService({
      providerEnabled: true,
      prisma: chartPrisma(),
      responses: [
        chartCall({ metrica: 'faturamento', agrupar: 'mes' }),
        answer([{ ref: 'source:1', kind: 'auto', title: '' }], [bestMonth]),
      ],
    });

    const reply = (await h.service.ask(
      askInput('me mande um gráfico desde que a conta existe por favor'),
    )) as {
      answer: string;
      source: string;
      charts?: Array<Record<string, unknown>>;
      sources: Array<{ ref: string; label: string }>;
    };

    expect(reply.source).toBe('llm');
    expect(reply.answer).toBe('Agosto foi o seu melhor mês, com R$ 98.000,00.');
    expect(reply.charts).toEqual([
      {
        id: expect.any(String) as unknown,
        kind: 'line',
        title: 'Faturamento por mês',
        unit: 'currency_minor',
        currency: 'BRL',
        points: [
          { label: 'ago/26', value: 9_800_000 },
          { label: 'set/26', value: 8_100_000 },
          { label: 'out/26', value: 0 },
        ],
        ref: 'chart:faturamento:mes:2026-08-01:2026-10-11',
        note: 'outubro ainda em andamento',
        period: { from: '2026-08-01', to: '2026-10-11' },
      },
    ]);
    expect(reply.sources).toEqual([
      {
        ref: 'chart:faturamento:mes:2026-08-01:2026-10-11',
        label: 'Faturamento por mês',
      },
    ]);
    // O grafico vai junto da resposta gravada: reabrir a conversa o mostra.
    const persisted = h.conversations.appendAssistantMessage.mock
      .calls[0][0] as {
      reply: { charts?: unknown[] };
    };
    expect(persisted.reply.charts).toEqual(reply.charts);
  });

  it('ref que nao veio desta pergunta nao vira grafico', async () => {
    const h = makeService({
      providerEnabled: true,
      prisma: chartPrisma(),
      responses: [
        chartCall({ metrica: 'faturamento', agrupar: 'mes' }),
        answer([
          {
            ref: 'chart:faturamento:mes:2020-01-01:2026-10-11',
            kind: 'bar',
            title: '',
          },
        ]),
      ],
    });

    const reply = (await h.service.ask(askInput('mostra o gráfico'))) as {
      charts?: unknown[];
    };

    expect(reply.charts).toBeUndefined();
  });

  it('por produto sem ver o cardapio: diz a permissao e nao le nada', async () => {
    const prisma = chartPrisma();
    const h = makeService({
      providerEnabled: true,
      prisma,
      responses: [
        chartCall({ metrica: 'faturamento', agrupar: 'produto' }),
        answer([]),
      ],
    });

    await h.service.ask(askInput('gráfico por produto'));

    const toolResult = h.providerRun.mock.calls[1][1].input.find(
      (item) => item.type === 'tool_result',
    );
    expect(toolResult?.type === 'tool_result' && toolResult.output).toContain(
      'Visualizar produtos',
    );
    expect(prisma.orderItem.findMany).not.toHaveBeenCalled();
  });

  it('por produto, a conversa passa a exigir ver o cardapio', async () => {
    const h = makeService({
      providerEnabled: true,
      prisma: chartPrisma(),
      responses: [
        chartCall({ metrica: 'pedidos', agrupar: 'produto' }),
        answer([]),
      ],
    });

    await h.service.ask({
      ...askInput('gráfico por produto'),
      permissions: ['report.view', 'product.view'],
    });

    const appended = h.conversations.appendAssistantMessage.mock
      .calls[0][0] as {
      requiredPermissions: string[];
    };
    expect([...appended.requiredPermissions].sort()).toEqual([
      'product.view',
      'report.view',
    ]);
  });
});

describe('AssistantChatService: "dados incompletos" so com aviso da fonte', () => {
  // Nome sem digito: "Prato 0" faria o 0 virar numero a declarar.
  const letters = (index: number): string =>
    (index >= 26 ? letters(Math.floor(index / 26) - 1) : '') +
    String.fromCharCode(65 + (index % 26));
  const product = (index: number) => ({
    id: `p${index}`,
    name: `Prato ${letters(index)}`,
    priceCents: 4_000,
    costCents: 1_000,
    recipe: null,
    isAvailable: true,
    category: { name: `Categoria com um nome bem comprido ${'x'.repeat(80)}` },
  });
  const menuCall: AiProviderResponse = {
    provider: 'anthropic',
    model: 'claude-opus-5-5',
    responseId: 'msg-1',
    requestId: 'req-1',
    text: '',
    items: [
      { type: 'tool_call', callId: 'toolu_1', name: 'get_menu', arguments: {} },
    ],
    toolCalls: [
      { type: 'tool_call', callId: 'toolu_1', name: 'get_menu', arguments: {} },
    ],
    usage: { inputTokens: 10, cachedInputTokens: 0, outputTokens: 5 },
  };
  const priceAnswer = (): AiProviderResponse => {
    const text = JSON.stringify({
      claims: [
        {
          kind: 'fact',
          text: 'O Prato A custa R$ 40,00.',
          refs: ['source:1'],
          figures: [
            {
              ref: 'source:1',
              path: '/priceCents',
              value: 4_000,
              display: 'R$ 40,00',
              kind: 'currency_minor',
              unit: 'BRL',
            },
          ],
          entities: [{ ref: 'source:1', path: '/name', label: 'Prato A' }],
          proposedFigures: [],
        },
      ],
      uncertaintyReasons: ['DATA_INCOMPLETE'],
    });
    return {
      ...menuCall,
      responseId: 'msg-2',
      text,
      items: [{ type: 'message', role: 'assistant', content: text }],
      toolCalls: [],
    };
  };
  const ask = async (count: number) => {
    const h = makeService({
      providerEnabled: true,
      responses: [menuCall, priceAnswer()],
      prisma: {
        product: {
          findMany: jest
            .fn()
            .mockResolvedValue(
              Array.from({ length: count }, (_, index) => product(index)),
            ),
          // O cardapio conta o total a parte (a lista tem teto).
          count: jest.fn().mockResolvedValue(count),
        },
      },
      menu: { currentMatrix: jest.fn().mockResolvedValue(null) },
    });
    return (await h.service.ask({
      ...askInput('quanto custa o prato A?'),
      permissions: ['report.view', 'product.view'],
    })) as { claims: unknown[]; uncertainty: string; answer: string };
  };

  it('cardapio que chegou cortado ao modelo permite a ressalva', async () => {
    const reply = await ask(400);
    expect(reply.claims).toHaveLength(1);
    expect(reply.uncertainty).toBe(
      'Parte dos dados consultados veio incompleta.',
    );
  });

  it('cardapio inteiro: a mesma ressalva do modelo e descartada', async () => {
    const reply = await ask(3);
    expect(reply.claims).toHaveLength(1);
    expect(reply.uncertainty).toBe('');
    expect(reply.answer).not.toContain('Incerteza');
  });
});

describe('AssistantChatService: a ficha tecnica de um prato', () => {
  const menuCall = (produto: string | null): AiProviderResponse => ({
    provider: 'anthropic',
    model: 'claude-opus-5-5',
    responseId: 'msg-1',
    requestId: 'req-1',
    text: '',
    items: [
      {
        type: 'tool_call',
        callId: 'toolu_menu',
        name: 'get_menu',
        arguments: { produto },
      },
    ],
    toolCalls: [
      {
        type: 'tool_call',
        callId: 'toolu_menu',
        name: 'get_menu',
        arguments: { produto },
      },
    ],
    usage: { inputTokens: 10, cachedInputTokens: 0, outputTokens: 5 },
  });
  const lasanha = {
    id: 'p1',
    name: 'Lasanha Bolonhesa',
    priceCents: 5_490,
    costCents: 0,
    isAvailable: true,
    category: { name: 'Massas' },
    recipe: {
      items: [
        {
          ingredientId: 'ing-1',
          quantity: new Prisma.Decimal(0.15),
          ingredient: {
            name: 'Massa de lasanha',
            averageCostCents: 2_400,
            unit: 'KG',
          },
        },
      ],
    },
  };
  const ask = async (permissions: string[]) => {
    const h = makeService({
      providerEnabled: true,
      responses: [menuCall('lasanha'), textResponse()],
      prisma: {
        product: {
          findMany: jest
            .fn()
            .mockResolvedValueOnce([{ id: 'p1', name: 'Lasanha Bolonhesa' }])
            .mockResolvedValueOnce([lasanha]),
          count: jest.fn().mockResolvedValue(1),
        },
      },
      menu: { currentMatrix: jest.fn().mockResolvedValue(null) },
    });
    await h.service.ask({
      ...askInput('qual a ficha da lasanha?'),
      permissions,
    });
    const toolResult = h.providerRun.mock.calls[1][1].input.find(
      (item) => item.type === 'tool_result',
    );
    const appended = h.conversations.appendAssistantMessage.mock
      .calls[0][0] as {
      requiredPermissions: string[];
    };
    return {
      output: toolResult?.type === 'tool_result' ? toolResult.output : '',
      footprint: [...appended.requiredPermissions].sort(),
    };
  };

  it('quem ve o estoque recebe a ficha, e a conversa passa a exigir ver o estoque', async () => {
    const { output, footprint } = await ask([
      'report.view',
      'product.view',
      'inventory.view',
    ]);
    expect(output).toContain('Massa de lasanha');
    expect(footprint).toEqual([
      'inventory.view',
      'product.view',
      'report.view',
    ]);
  });

  it('quem so ve o cardapio recebe o prato sem a ficha, e a pegada nao cresce', async () => {
    const { output, footprint } = await ask(['report.view', 'product.view']);
    expect(output).toContain('Lasanha Bolonhesa');
    expect(output).not.toContain('Massa de lasanha');
    expect(output).toContain('Visualizar estoque');
    expect(footprint).toEqual(['product.view', 'report.view']);
  });
});

describe('AssistantChatService: intervalo por data no dinheiro e nas vendas', () => {
  const call = (name: string, args: Record<string, unknown>) =>
    ({
      provider: 'anthropic',
      model: 'claude-opus-5-5',
      responseId: 'msg-1',
      requestId: 'req-1',
      text: '',
      items: [{ type: 'tool_call', callId: 'toolu_r', name, arguments: args }],
      toolCalls: [
        { type: 'tool_call', callId: 'toolu_r', name, arguments: args },
      ],
      usage: { inputTokens: 10, cachedInputTokens: 0, outputTokens: 5 },
    }) satisfies AiProviderResponse;
  const resultOf = (h: ReturnType<typeof makeService>) => {
    const item = h.providerRun.mock.calls[1][1].input.find(
      (entry) => entry.type === 'tool_result',
    );
    return JSON.parse(
      item?.type === 'tool_result' ? item.output : '{}',
    ) as Record<string, unknown>;
  };

  it('intervalo grande demais volta como problema, sem ler o relatorio', async () => {
    const overview = jest.fn();
    const h = makeService({
      providerEnabled: true,
      reports: { overview },
      responses: [
        call('get_finance', {
          period: 'today',
          de: '2024-01-01',
          ate: '2026-10-01',
        }),
        textResponse(),
      ],
    });

    await h.service.ask(askInput('quanto faturei desde 2024?'));

    expect(resultOf(h)).toEqual({
      status: 'parametros_invalidos',
      mensagem: 'O intervalo pode ter no máximo 366 dias; divida em partes.',
    });
    expect(overview).not.toHaveBeenCalled();
  });

  it('vendas por produto de um intervalo leem so as contas fechadas nele', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    const h = makeService({
      providerEnabled: true,
      prisma: {
        orderItem: { findMany },
        product: { findMany: jest.fn().mockResolvedValue([]) },
      },
      responses: [
        call('get_sales', { days: null, de: '2026-09-01', ate: '2026-09-30' }),
        textResponse(),
      ],
    });

    await h.service.ask({
      ...askInput('o que mais vendeu em setembro?'),
      permissions: ['report.view', 'product.view'],
    });

    const where = JSON.stringify((findMany.mock.calls as unknown[][])[0][0]);
    // 01/09 00:00 e 30/09 23:59:59.999 em Sao Paulo (UTC-3).
    expect(where).toContain('"gte":"2026-09-01T03:00:00.000Z"');
    expect(where).toContain('"lte":"2026-10-01T02:59:59.999Z"');
    expect(resultOf(h)).toMatchObject({
      windowDays: 30,
      periodo: { de: '2026-09-01', ate: '2026-09-30' },
    });
  });
});

describe('AssistantChatService: reservas sem nome', () => {
  const call: AiProviderResponse = {
    provider: 'anthropic',
    model: 'claude-opus-5-5',
    responseId: 'msg-1',
    requestId: 'req-1',
    text: '',
    items: [
      {
        type: 'tool_call',
        callId: 'toolu_res',
        name: 'get_reservations',
        arguments: { de: '', ate: '' },
      },
    ],
    toolCalls: [
      {
        type: 'tool_call',
        callId: 'toolu_res',
        name: 'get_reservations',
        arguments: { de: '', ate: '' },
      },
    ],
    usage: { inputTokens: 10, cachedInputTokens: 0, outputTokens: 5 },
  };

  it('so quem gerencia reservas tem a ferramenta, e a conversa passa a exigir isso', async () => {
    const findMany = jest.fn().mockResolvedValue([
      {
        startsAt: new Date('2026-10-17T23:00:00Z'),
        partySize: 6,
        status: 'CONFIRMED',
        table: null,
      },
    ]);
    const without = makeService({
      providerEnabled: true,
      responses: [textResponse()],
    });
    await without.service.ask(askInput('quantas reservas no sábado?'));
    expect(
      without.providerRun.mock.calls[0][1].tools?.map((tool) => tool.name),
    ).not.toContain('get_reservations');

    const h = makeService({
      providerEnabled: true,
      prisma: { reservation: { findMany } },
      responses: [call, textResponse()],
    });
    await h.service.ask({
      ...askInput('quantas reservas no sábado?'),
      permissions: ['report.view', 'reservation.manage'],
    });

    expect(findMany).toHaveBeenCalledTimes(1);
    const appended = h.conversations.appendAssistantMessage.mock
      .calls[0][0] as {
      requiredPermissions: string[];
    };
    expect([...appended.requiredPermissions].sort()).toEqual([
      'report.view',
      'reservation.manage',
    ]);
  });
});

describe('AssistantChatService: dinheiro com fato e sugestao', () => {
  const overview = {
    period: { from: '', to: '' },
    sales: {
      grossSalesCents: 100_000,
      netSalesCents: 100_000,
      serviceFeeCents: 0,
      discountCents: 0,
      billsClosed: 20,
      itemsSold: 60,
      averageTicketCents: 5_000,
    },
    payments: {
      cashCents: 100_000,
      creditMachineCents: 0,
      debitMachineCents: 0,
      pixExternalCents: 0,
      pixOnlineCents: 0,
      cardOnlineCents: 0,
      cardTerminalCreditCents: 0,
      cardTerminalDebitCents: 0,
      voucherCents: 0,
      courtesyCents: 0,
      channelPrepaidCents: 0,
      pendingCents: 0,
      totalCents: 100_000,
    },
    operations: {
      sessionsCount: 10,
      averageSessionMinutes: 50,
      ticketsDelivered: 30,
      tablesServed: 8,
      reservationsCount: 0,
      noShowCount: 0,
    },
    inventory: {
      cmvCents: 32_000,
      cmvPercent: 32,
      marginCents: 68_000,
      wasteCostCents: 0,
      purchasesCents: 0,
      lowStockCount: 0,
    },
    indicators: {
      paymentCoveragePercent: 100,
      grossMarginPercent: 68,
      reversedPaymentsCents: 0,
      reversedPaymentsCount: 0,
    },
  };

  it('o faturamento citado passa pelos dois guards e a sugestao sai rotulada', async () => {
    const finance = (
      path: string,
      value: number,
      display: string,
      kind: string,
    ) => ({
      ref: 'source:1',
      path,
      value,
      display,
      kind,
      unit: kind === 'percent' ? '%' : kind === 'currency_minor' ? 'BRL' : null,
    });
    const claimsText = JSON.stringify({
      claims: [
        {
          kind: 'fact',
          text: 'Hoje você faturou R$ 1.000,00, 100% acima do mesmo horário da semana passada.',
          refs: ['source:1'],
          figures: [
            finance(
              '/vendas/faturamentoLiquidoCents',
              100_000,
              'R$ 1.000,00',
              'currency_minor',
            ),
            finance(
              '/comparacao/faturamento/variacaoAbsPct',
              100,
              '100%',
              'percent',
            ),
          ],
          entities: [],
          proposedFigures: [],
        },
        {
          kind: 'suggestion',
          text: 'Com o CMV em 32%, um combo executivo a R$ 39,90 aproveita o almoço.',
          refs: ['source:1'],
          figures: [finance('/custos/cmvPct', 32, '32%', 'percent')],
          entities: [],
          proposedFigures: ['R$ 39,90'],
        },
      ],
      uncertaintyReasons: [],
    });
    const h = makeService({
      providerEnabled: true,
      reports: { overview: jest.fn().mockResolvedValue(overview) },
      prisma: {
        orderItem: { findMany: jest.fn().mockResolvedValue([]) },
        bill: {
          aggregate: jest.fn().mockResolvedValue({
            _sum: { totalCents: 50_000 },
            _count: { _all: 10 },
          }),
          findMany: jest.fn().mockResolvedValue([]),
        },
        cashRegister: { findFirst: jest.fn().mockResolvedValue(null) },
      },
      responses: [
        {
          provider: 'anthropic',
          model: 'claude-opus-5-5',
          responseId: 'msg-1',
          requestId: 'req-1',
          text: '',
          items: [
            {
              type: 'tool_call',
              callId: 'toolu_1',
              name: 'get_finance',
              arguments: { period: 'today' },
            },
          ],
          toolCalls: [
            {
              type: 'tool_call',
              callId: 'toolu_1',
              name: 'get_finance',
              arguments: { period: 'today' },
            },
          ],
          usage: { inputTokens: 10, cachedInputTokens: 0, outputTokens: 5 },
        },
        {
          provider: 'anthropic',
          model: 'claude-opus-5-5',
          responseId: 'msg-2',
          requestId: 'req-2',
          text: claimsText,
          items: [{ type: 'message', role: 'assistant', content: claimsText }],
          toolCalls: [],
          usage: { inputTokens: 10, cachedInputTokens: 0, outputTokens: 5 },
        },
      ],
    });

    const reply = (await h.service.ask(askInput('quanto vendi hoje?'))) as {
      answer: string;
      source: string;
      sources: Array<{ ref: string; label: string }>;
      claims: Array<{ kind: string }>;
    };

    expect(reply.source).toBe('llm');
    expect(reply.claims.map((claim) => claim.kind)).toEqual([
      'fact',
      'suggestion',
    ]);
    expect(reply.answer).toContain(
      'Hoje você faturou R$ 1.000,00, 100% acima do mesmo horário da semana passada.',
    );
    expect(reply.answer).toContain(
      'Sugestão: Com o CMV em 32%, um combo executivo a R$ 39,90 aproveita o almoço.',
    );
    expect(reply.answer).not.toContain('finance:');
    expect(reply.sources).toEqual([
      expect.objectContaining({ label: 'Financeiro: hoje até agora' }),
    ]);
  });
});

describe('AssistantChatService: acao preparada para a pessoa confirmar', () => {
  const card = {
    id: '0b5a6c1e-1111-4111-8111-111111111111',
    actionKey: 'menu.create_dish',
    status: 'PROPOSED',
    titulo: 'Criar o prato "Risoto de cogumelos"',
    linhas: ['Preço: R$ 49,90'],
    avisos: [],
    expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
    resultado: null,
    link: null,
  };
  const prepareCall = {
    type: 'tool_call' as const,
    callId: 'toolu_1',
    name: 'prepare_create_dish',
    arguments: { name: 'Risoto de cogumelos', priceReais: 49.9 },
  };
  const narration = JSON.stringify({
    claims: [
      {
        kind: 'fact',
        text: 'Preparei o prato. Confira e confirme no cartão abaixo.',
        refs: [],
        figures: [],
        entities: [],
        proposedFigures: [],
      },
    ],
    uncertaintyReasons: [],
  });
  const responses = (): AiProviderResponse[] => [
    {
      provider: 'anthropic',
      model: 'claude-opus-5-5',
      responseId: 'msg-1',
      requestId: 'req-1',
      text: '',
      items: [prepareCall],
      toolCalls: [prepareCall],
      usage: { inputTokens: 10, cachedInputTokens: 0, outputTokens: 5 },
    },
    {
      provider: 'anthropic',
      model: 'claude-opus-5-5',
      responseId: 'msg-2',
      requestId: 'req-2',
      text: narration,
      items: [{ type: 'message', role: 'assistant', content: narration }],
      toolCalls: [],
      usage: { inputTokens: 10, cachedInputTokens: 0, outputTokens: 5 },
    },
  ];
  const ownerInput = () => ({
    ...askInput('cria um risoto de cogumelos a 49,90'),
    permissions: ['report.view', 'product.manage', 'inventory.manage'],
  });

  it('com AI_MODE=confirm a resposta traz o cartao e nada e executado', async () => {
    const chatActions = {
      enabled: () => true,
      prepare: jest.fn().mockResolvedValue({
        ref: `action:${card.id}`,
        status: 'pronto_para_confirmar',
        titulo: card.titulo,
        linhas: card.linhas,
        avisos: [],
      }),
      cards: jest.fn().mockResolvedValue([card]),
      confirm: jest.fn(),
    };
    const h = makeService({
      providerEnabled: true,
      responses: responses(),
      chatActions,
    });

    const reply = (await h.service.ask(ownerInput())) as {
      answer: string;
      actions?: unknown[];
    };

    const offered = h.providerRun.mock.calls[0][1].tools?.map(
      (tool) => tool.name,
    );
    expect(offered).toContain('prepare_create_dish');
    expect(chatActions.prepare).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'tenant-1',
        subjectId: 'user-1',
        conversationId: 'conversation-1',
      }),
      'prepare_create_dish',
      prepareCall.arguments,
    );
    expect(chatActions.cards).toHaveBeenCalledWith('tenant-1', 'branch-1', [
      card.id,
    ]);
    expect(reply.actions).toEqual([card]);
    expect(reply.answer).toContain('confirme no cartão');
    // O chat so prepara: a execucao e da rota de confirmacao.
    expect(chatActions.confirm).not.toHaveBeenCalled();
  });

  it('o prato no resultado do cardapio chega ao modelo inteiro (escopo de catalogo)', async () => {
    const updateCall = {
      type: 'tool_call' as const,
      callId: 'toolu_2',
      name: 'prepare_update_dish',
      arguments: { dish: 'Lasanha Bolonhesa', newName: 'Lasanha da Casa' },
    };
    const chatActions = {
      enabled: () => true,
      prepare: jest.fn().mockResolvedValue({
        ref: 'action:0b5a6c1e-2222-4222-8222-222222222222',
        status: 'faltam_dados',
        problemas: ['Nome: Lasanha Bolonhesa → Lasanha da Casa'],
      }),
      cards: jest.fn().mockResolvedValue([]),
    };
    const h = makeService({
      providerEnabled: true,
      responses: [
        {
          ...responses()[0],
          items: [updateCall],
          toolCalls: [updateCall],
        },
        responses()[1],
      ],
      chatActions,
    });

    await h.service.ask({
      ...ownerInput(),
      question: 'mude o nome da lasanha',
    });

    const toolResult = h.providerRun.mock.calls[1][1].input.find(
      (item) => item.type === 'tool_result',
    );
    expect(toolResult).toMatchObject({ privacyScope: 'catalog' });
    expect(JSON.stringify(toolResult)).toContain('Lasanha Bolonhesa');
    expect(JSON.stringify(toolResult)).not.toContain('pessoa removida');
  });

  it('sem o modo, as ferramentas de preparar nem sao oferecidas', async () => {
    const h = makeService({
      providerEnabled: true,
      responses: [textResponse()],
    });

    await h.service.ask(ownerInput());

    const offered = h.providerRun.mock.calls[0][1].tools?.map(
      (tool) => tool.name,
    );
    expect(offered).toContain('get_finance');
    expect(offered?.some((name) => name.startsWith('prepare_'))).toBe(false);
  });

  it('so leitura: preparar volta como modo da instalacao, nunca como falta de permissao', async () => {
    const h = makeService({ providerEnabled: true, responses: responses() });

    const reply = (await h.service.ask(ownerInput())) as {
      actions?: unknown[];
    };

    const toolResult = JSON.stringify(
      h.providerRun.mock.calls[1][1].input.find(
        (item) => item.type === 'tool_result',
      ),
    );
    expect(toolResult).toContain('acoes_desligadas');
    expect(toolResult).toContain('modo só leitura');
    expect(toolResult).toContain('não é falta de permissão');
    expect(toolResult).not.toMatch(
      /indisponível para esta sessão|administrador/,
    );
    expect(reply.actions).toBeUndefined();
  });

  it('leitura sem permissao: diz qual permissao falta e onde se libera', async () => {
    const deliveryCall = {
      ...responses()[0],
      items: [
        {
          type: 'tool_call' as const,
          callId: 'toolu_d',
          name: 'get_delivery_ops',
          arguments: {},
        },
      ],
      toolCalls: [
        {
          type: 'tool_call' as const,
          callId: 'toolu_d',
          name: 'get_delivery_ops',
          arguments: {},
        },
      ],
    };
    const h = makeService({
      providerEnabled: true,
      responses: [deliveryCall, responses()[1]],
    });

    await h.service.ask(askInput('Como está o delivery?'));

    const toolResult = h.providerRun.mock.calls[1][1].input.find(
      (item) => item.type === 'tool_result',
    );
    const { error } = JSON.parse(
      toolResult?.type === 'tool_result' ? toolResult.output : '{}',
    ) as { error?: string };
    expect(error).toBe(
      'ferramenta indisponível para esta sessão: falta a permissão "Visualizar delivery". ' +
        'Quem tem "Gerenciar perfis e permissões" libera em Configurações > Usuários e cargos.',
    );
  });
});

describe('AssistantChatService: previa de prato em so leitura (plan_dish)', () => {
  const previewCard = {
    id: 'preview:6f1c0d5e-0000-4000-8000-000000000003',
    actionKey: 'menu.create_dish',
    status: 'PREVIEW',
    titulo: 'Prévia do prato "Lasanha bolonhesa"',
    linhas: ['Preço: R$ 54,90'],
    avisos: [],
    expiresAt: new Date().toISOString(),
    resultado: null,
    link: '/app/menu',
    detalhe: null,
  };
  const planCall = {
    type: 'tool_call' as const,
    callId: 'toolu_plan',
    name: 'plan_dish',
    arguments: { name: 'Lasanha bolonhesa', priceReais: 54.9 },
  };
  const narration = JSON.stringify({
    claims: [
      {
        kind: 'fact',
        text: 'Montei a prévia do prato no cartão abaixo; nada foi criado.',
        refs: [],
        figures: [],
        entities: [],
        proposedFigures: [],
      },
    ],
    uncertaintyReasons: [],
  });
  const claude = (
    items: AiProviderResponse['items'],
    text = '',
  ): AiProviderResponse => ({
    provider: 'anthropic',
    model: 'claude-opus-5-5',
    responseId: 'msg-1',
    requestId: 'req-1',
    text,
    items,
    toolCalls: items.filter((item) => item.type === 'tool_call'),
    usage: { inputTokens: 10, cachedInputTokens: 0, outputTokens: 5 },
  });
  const readerInput = () => ({
    ...askInput('cria uma lasanha bolonhesa a 54,90'),
    permissions: [
      'report.view',
      'product.view',
      'product.manage',
      'inventory.view',
    ],
  });

  it('so leitura: oferece a previa, que volta como cartao PREVIEW sem gravar acao', async () => {
    const chatActions = {
      enabled: () => false,
      planDish: jest.fn().mockResolvedValue({
        output: {
          ref: 'plan:6f1c0d5e-0000-4000-8000-000000000003',
          status: 'previa_pronta',
          titulo: previewCard.titulo,
          linhas: previewCard.linhas,
          avisos: [],
        },
        card: previewCard,
      }),
      prepare: jest.fn(),
      cards: jest.fn(),
    };
    const h = makeService({
      providerEnabled: true,
      chatActions,
      responses: [
        claude([planCall]),
        claude(
          [{ type: 'message', role: 'assistant', content: narration }],
          narration,
        ),
      ],
    });

    const reply = (await h.service.ask(readerInput())) as {
      actions?: unknown[];
      answer: string;
    };

    const offered = h.providerRun.mock.calls[0][1].tools?.map(
      (tool) => tool.name,
    );
    expect(offered).toContain('plan_dish');
    expect(offered?.some((name) => name.startsWith('prepare_'))).toBe(false);
    expect(chatActions.planDish).toHaveBeenCalledWith(
      expect.objectContaining({ tenantId: 'tenant-1', branchId: 'branch-1' }),
      planCall.arguments,
    );
    expect(reply.actions).toEqual([previewCard]);
    expect(chatActions.prepare).not.toHaveBeenCalled();
    expect(chatActions.cards).not.toHaveBeenCalled();
    // A previa vai gravada junto da resposta (sem linha de acao no banco).
    const persisted = h.conversations.appendAssistantMessage.mock
      .calls[0][0] as {
      reply: { actions?: unknown[] };
    };
    expect(persisted.reply.actions).toEqual([previewCard]);
  });

  it('comparação segue o tool loop, guarda o cartão e não envia o token ao provedor', async () => {
    const comparedCard = {
      ...previewCard,
      actionKey: 'menu.compare_dishes',
      comparacao: { snapshotToken: 'signed-ui-only', variantes: [] },
    };
    const chatActions = {
      enabled: () => false,
      compareDishes: jest.fn().mockResolvedValue({
        output: {
          ref: 'plan:comparison',
          status: 'comparacao_pronta',
          variantes: [],
        },
        card: comparedCard,
      }),
      prepare: jest.fn(),
    };
    const call = {
      ...planCall,
      name: 'compare_dishes',
      arguments: { variantes: [{ name: 'A' }, { name: 'B' }] },
    };
    const h = makeService({
      providerEnabled: true,
      chatActions,
      responses: [
        claude([call]),
        claude(
          [{ type: 'message', role: 'assistant', content: narration }],
          narration,
        ),
      ],
    });
    const reply = (await h.service.ask(readerInput())) as {
      actions?: unknown[];
    };
    expect(chatActions.compareDishes).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'tenant-1',
        branchId: 'branch-1',
        subjectId: 'user-1',
        conversationId: expect.any(String) as unknown,
      }),
      call.arguments,
    );
    expect(reply.actions).toEqual([comparedCard]);
    expect(JSON.stringify(h.providerRun.mock.calls[1][1].input)).not.toContain(
      'signed-ui-only',
    );
    expect(chatActions.prepare).not.toHaveBeenCalled();
  });

  it('com o rascunho de verdade disponivel, a previa nao e oferecida', async () => {
    const h = makeService({
      providerEnabled: true,
      chatActions: { enabled: () => true },
      responses: [textResponse()],
    });

    await h.service.ask(readerInput());

    const offered = h.providerRun.mock.calls[0][1].tools?.map(
      (tool) => tool.name,
    );
    expect(offered).toContain('prepare_create_dish');
    expect(offered).not.toContain('plan_dish');
  });

  it('sem ver o estoque, a previa nao entra na lista', async () => {
    const h = makeService({
      providerEnabled: true,
      responses: [textResponse()],
    });

    await h.service.ask({
      ...readerInput(),
      permissions: ['report.view', 'product.view'],
    });

    const offered = h.providerRun.mock.calls[0][1].tools?.map(
      (tool) => tool.name,
    );
    expect(offered).not.toContain('plan_dish');
  });
});

describe('AssistantChatService: inteligencia externa com fonte', () => {
  const claude = (
    items: AiProviderResponse['items'],
    text = '',
  ): AiProviderResponse => ({
    provider: 'anthropic',
    model: 'claude-opus-5-5',
    responseId: 'msg-1',
    requestId: 'req-1',
    text,
    items,
    toolCalls: items.filter((item) => item.type === 'tool_call'),
    usage: { inputTokens: 10, cachedInputTokens: 0, outputTokens: 5 },
  });
  const searchCall = claude([
    {
      type: 'tool_call',
      callId: 'toolu_web',
      name: 'search_web',
      arguments: { query: 'preço shitake atacado kg' },
    },
  ]);
  const answer = (claims: object[], followUps: string[] = []) => {
    const text = JSON.stringify({
      claims: claims.map((item) => ({
        kind: 'fact',
        proposedFigures: [],
        ...item,
      })),
      uncertaintyReasons: [],
      followUps,
    });
    return claude(
      [{ type: 'message', role: 'assistant', content: text }],
      text,
    );
  };
  const research = () =>
    jest.fn().mockResolvedValue({
      provider: 'anthropic',
      model: 'claude-opus-5-5',
      responseId: 'msg-web',
      requestId: 'req-web',
      text: 'No atacado, o shitake sai entre R$ 55 e R$ 65 o quilo.',
      citations: [
        {
          url: 'https://exemplo.com.br/hortifruti',
          title: 'Cotação hortifruti',
          citedText: 'Shitake fresco: R$ 55 a R$ 65 o kg nesta semana.',
        },
      ],
      results: [
        {
          url: 'https://exemplo.com.br/hortifruti',
          title: 'Cotação hortifruti',
          pageAge: '2 dias',
        },
      ],
      searches: ['preço shitake atacado kg'],
      searchErrors: [],
      usage: {
        inputTokens: 10,
        cachedInputTokens: 0,
        cacheWriteInputTokens: 0,
        outputTokens: 5,
        webSearchRequests: 1,
      },
    });
  const priceClaim = {
    text: 'O shitake sai entre R$ 55 e R$ 65 o quilo no atacado.',
    refs: ['source:1'],
    figures: [
      {
        ref: 'source:1',
        path: '/trechos/0',
        value: 5_500,
        display: 'R$ 55',
        kind: 'currency_minor',
        unit: 'BRL',
      },
      {
        ref: 'source:1',
        path: '/trechos/0',
        value: 6_500,
        display: 'R$ 65',
        kind: 'currency_minor',
        unit: 'BRL',
      },
    ],
    entities: [],
  };

  it('com a pesquisa ligada, o numero da web passa pela fonte e a resposta traz o link', async () => {
    const webResearch = research();
    const h = makeService({
      providerEnabled: true,
      research: webResearch,
      responses: [searchCall, answer([priceClaim], ['E se eu comprar 5 kg?'])],
    });

    const reply = (await h.service.ask({
      ...askInput('Quanto custa o shitake no atacado?'),
      webSearch: true,
    })) as {
      claims: unknown[];
      sources: Array<{ ref: string; url?: string }>;
      followUps?: string[];
      toolsUsed: string[];
    };

    const firstTools = h.providerRun.mock.calls[0][1].tools ?? [];
    expect(firstTools.map((tool) => tool.name)).toContain('search_web');
    expect(webResearch).toHaveBeenCalledWith(
      { tenantId: 'tenant-1', branchId: 'branch-1', subjectId: 'user-1' },
      expect.objectContaining({
        query: 'preço shitake atacado kg',
        // Cada chamada reserva metade do saldo (padrao 8), ate 3 buscas: o
        // pesquisador reformula quando a primeira vem fraca.
        maxSearches: 3,
        location: { country: 'BR', timezone: 'America/Sao_Paulo' },
      }),
      expect.objectContaining({ signal: expect.any(AbortSignal) as unknown }),
    );
    expect(reply.claims).toHaveLength(1);
    expect(reply.sources).toEqual([
      {
        ref: 'web:1',
        label: 'exemplo.com.br · Cotação hortifruti',
        url: 'https://exemplo.com.br/hortifruti',
      },
    ]);
    expect(reply.followUps).toEqual(['E se eu comprar 5 kg?']);
    // A tela viu o passo real da pesquisa, com o site de onde veio.
    const progress = h.conversations.recordProgress.mock.calls.map(
      (call: unknown[]) =>
        (call[0] as { progress: { steps: Array<Record<string, unknown>> } })
          .progress.steps,
    );
    expect(progress.at(-1)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          key: 'tool:search_web',
          state: 'done',
          detail: 'exemplo.com.br',
        }),
      ]),
    );
  });

  it('numero da web que nao esta no trecho da fonte e recusado', async () => {
    const wrongPrice = answer([
      {
        ...priceClaim,
        text: 'O shitake sai a R$ 50 o quilo no atacado.',
        figures: [
          {
            ref: 'source:1',
            path: '/trechos/0',
            value: 5_000,
            display: 'R$ 50',
            kind: 'currency_minor',
            unit: 'BRL',
          },
        ],
      },
    ]);
    const h = makeService({
      providerEnabled: true,
      research: research(),
      // A revisao devolve a claim; o modelo insiste no numero sem fonte.
      responses: [
        searchCall,
        wrongPrice,
        answer([
          {
            ...priceClaim,
            text: 'O shitake sai a R$ 50 o quilo no atacado.',
            figures: [
              {
                ref: 'source:1',
                path: '/trechos/0',
                value: 5_000,
                display: 'R$ 50',
                kind: 'currency_minor',
                unit: 'BRL',
              },
            ],
          },
        ]),
      ],
    });

    const reply = (await h.service.ask({
      ...askInput('Quanto custa o shitake no atacado?'),
      webSearch: true,
    })) as {
      claims: unknown[];
      answer: string;
      source: string;
      sources: Array<{ ref: string; url?: string }>;
    };

    expect(reply.claims).toHaveLength(0);
    expect(reply.answer).not.toContain('R$ 50');
    // Resgate: em vez de "Nao ha evidencia", o que a pagina diz, literal.
    expect(reply.source).toBe('llm');
    expect(reply.answer).not.toContain(CHAT_NO_EVIDENCE_ANSWER);
    expect(reply.answer).toContain('Cotação hortifruti');
    expect(reply.answer).toContain(
      'Shitake fresco: R$ 55 a R$ 65 o kg nesta semana.',
    );
    expect(reply.sources).toEqual([
      expect.objectContaining({
        ref: 'web:1',
        url: 'https://exemplo.com.br/hortifruti',
      }),
    ]);
  });

  it('a resposta recusada volta uma vez para revisao, com o motivo, e a corrigida passa', async () => {
    const wrongPath = {
      ...priceClaim,
      figures: priceClaim.figures.map((figure) => ({
        ...figure,
        path: '/titulo',
      })),
    };
    const h = makeService({
      providerEnabled: true,
      research: research(),
      responses: [searchCall, answer([wrongPath]), answer([priceClaim])],
    });

    const reply = (await h.service.ask({
      ...askInput('Quanto custa o shitake no atacado?'),
      webSearch: true,
    })) as { claims: unknown[]; answer: string };

    expect(h.providerRun).toHaveBeenCalledTimes(3);
    const review = h.providerRun.mock.calls[2][1].input.at(-1) as {
      role: string;
      content: string;
    };
    expect(review.role).toBe('user');
    expect(review.content).toContain('REVISÃO DA SUA RESPOSTA');
    expect(review.content).toContain('"R$ 55" não está em source:1');
    expect(reply.claims).toHaveLength(1);
    expect(reply.answer).toContain('R$ 55');
  });

  it('concorrentes: o lugar achado na pesquisa vai para o mapa, conferido na fonte', async () => {
    const scout = jest.fn().mockResolvedValue({
      provider: 'anthropic',
      model: 'claude-opus-5-5',
      responseId: 'msg-web',
      requestId: 'req-web',
      text: 'Na Nova Sorocaba ha a Cantina Bella e o Bar do Zé.',
      citations: [
        {
          url: 'https://guia.com.br/nova-sorocaba',
          title: 'Onde comer na Nova Sorocaba',
          citedText: 'Cantina Bella, massas e pizzas na Nova Sorocaba.',
        },
      ],
      results: [
        {
          url: 'https://www.instagram.com/bardoze/',
          title: 'Bar do Zé (@bardoze) • Instagram',
          pageAge: null,
        },
      ],
      searches: ['restaurantes nova sorocaba instagram'],
      searchErrors: [],
      usage: {
        inputTokens: 10,
        cachedInputTokens: 0,
        cacheWriteInputTokens: 0,
        outputTokens: 5,
        webSearchRequests: 1,
      },
    });
    const text = JSON.stringify({
      claims: [
        {
          kind: 'fact',
          text: 'Perto de você estão a Cantina Bella e o Bar do Zé.',
          refs: ['source:1', 'source:2'],
          figures: [],
          entities: [
            { ref: 'source:1', path: '/trechos/0', label: 'Cantina Bella' },
            { ref: 'source:2', path: '/titulo', label: 'Bar do Zé' },
          ],
          proposedFigures: [],
        },
      ],
      uncertaintyReasons: [],
      followUps: [],
      charts: [],
      places: [
        {
          name: 'Cantina Bella',
          ref: 'source:1',
          path: '/trechos/0',
          area: 'Nova Sorocaba, Sorocaba',
          note: 'Massas e pizzas',
        },
        {
          name: 'Bar do Zé',
          ref: 'source:2',
          path: '/titulo',
          area: 'Nova Sorocaba, Sorocaba',
          note: '',
        },
        // Nome que nao esta na fonte nao entra no mapa.
        {
          name: 'Restaurante Inventado',
          ref: 'source:1',
          path: '/trechos/0',
          area: '',
          note: '',
        },
      ],
    });
    const h = makeService({
      providerEnabled: true,
      research: scout,
      responses: [
        claude([
          {
            type: 'tool_call',
            callId: 'toolu_web',
            name: 'search_web',
            arguments: { query: 'restaurantes nova sorocaba instagram' },
          },
        ]),
        claude([{ type: 'message', role: 'assistant', content: text }], text),
      ],
    });

    const reply = (await h.service.ask({
      ...askInput('Quais são meus concorrentes na Nova Sorocaba?'),
      webSearch: true,
    })) as {
      claims: unknown[];
      places?: Array<Record<string, unknown>>;
      sources: Array<{ ref: string }>;
    };

    expect(reply.claims).toHaveLength(1);
    expect(reply.places).toEqual([
      expect.objectContaining({
        name: 'Cantina Bella',
        mapQuery: 'Cantina Bella, Nova Sorocaba, Sorocaba',
        url: 'https://guia.com.br/nova-sorocaba',
        handle: null,
        note: 'Massas e pizzas',
      }),
      expect.objectContaining({
        name: 'Bar do Zé',
        url: 'https://www.instagram.com/bardoze/',
        handle: '@bardoze',
        note: null,
      }),
    ]);
    expect(reply.sources.map((source) => source.ref).sort()).toEqual([
      'web:1',
      'web:2',
    ]);
  });

  it('sem a pessoa ligar a pesquisa, mantém ferramentas estáveis e recusa execução externa', async () => {
    const webResearch = research();
    const h = makeService({
      providerEnabled: true,
      research: webResearch,
      responses: [searchCall, answer([])],
    });

    await h.service.ask(askInput('Quanto custa o shitake no atacado?'));

    const tools = h.providerRun.mock.calls[0][1].tools ?? [];
    expect(tools.map((tool) => tool.name)).toContain('search_web');
    expect(webResearch).not.toHaveBeenCalled();
    expect(
      JSON.stringify(
        h.providerRun.mock.calls[1][1].input.filter(
          (item) => item.type === 'tool_result',
        ),
      ),
    ).toContain('pesquisa na web desligada nesta pergunta');
  });

  it('AI_WEB_SEARCH=off mantém cache estável e bloqueia a pesquisa mesmo com o botão ligado', async () => {
    const h = makeService({
      providerEnabled: true,
      research: research(),
      config: { AI_WEB_SEARCH: 'off' },
      responses: [searchCall, answer([])],
    });

    await h.service.ask({
      ...askInput('Quanto custa o shitake no atacado?'),
      webSearch: true,
    });

    const tools = h.providerRun.mock.calls[0][1].tools ?? [];
    expect(tools.map((tool) => tool.name)).toContain('search_web');
    expect(h.provider.research).not.toHaveBeenCalled();
    expect(
      JSON.stringify(
        h.providerRun.mock.calls[1][1].input.filter(
          (item) => item.type === 'tool_result',
        ),
      ),
    ).toContain('pesquisa na web desligada nesta pergunta');
  });

  it('o teto de buscas vale para a pergunta inteira, ate com chamadas paralelas', async () => {
    const webResearch = research();
    const parallel = claude(
      ['shitake', 'shimeji', 'salmão'].map((item, index) => ({
        type: 'tool_call' as const,
        callId: `toolu_web_${index}`,
        name: 'search_web',
        arguments: { query: `preço ${item} atacado kg` },
      })),
    );
    const h = makeService({
      providerEnabled: true,
      research: webResearch,
      config: { AI_WEB_SEARCH_MAX_SEARCHES: 2 },
      responses: [parallel, answer([])],
    });

    const reply = (await h.service.ask({
      ...askInput('Compare o atacado de shitake, shimeji e salmão'),
      webSearch: true,
    })) as { source: string };

    expect(reply.source).toBe('llm');
    expect(webResearch).toHaveBeenCalledTimes(2);
    const results = JSON.stringify(
      h.providerRun.mock.calls[1][1].input.filter(
        (item) => item.type === 'tool_result',
      ),
    );
    expect(results).toContain('limite de pesquisas na web desta pergunta');
  });

  it.each([
    { fetch: 'on', budget: WEB_RESEARCH_WITH_FETCH_BUDGET_MS },
    { fetch: 'off', budget: WEB_RESEARCH_BUDGET_MS },
  ])(
    'a pesquisa com fetch=$fetch respeita seu prazo, vira aviso e a resposta segue',
    async ({ fetch, budget }) => {
      jest.useFakeTimers();
      try {
        let researchSignal: AbortSignal | undefined;
        const webResearch = jest.fn(
          (
            _context: unknown,
            _request: unknown,
            options: { signal: AbortSignal },
          ) =>
            new Promise((_resolve, reject) => {
              researchSignal = options.signal;
              options.signal.addEventListener(
                'abort',
                () => reject(new Error('aborted')),
                { once: true },
              );
            }),
        );
        const h = makeService({
          providerEnabled: true,
          config: { AI_WEB_FETCH: fetch },
          research: webResearch,
          responses: [
            searchCall,
            answer([
              {
                text: 'A pesquisa não respondeu a tempo; sigo com o que tenho.',
                refs: [],
                figures: [],
                entities: [],
              },
            ]),
          ],
        });

        const running = h.service.ask({
          ...askInput('Quanto custa o shitake no atacado?'),
          webSearch: true,
        }) as Promise<{ source: string }>;
        await jest.advanceTimersByTimeAsync(budget);
        const reply = await running;

        // Nao caiu no modo deterministico: o modelo recebeu o aviso e respondeu.
        expect(reply.source).toBe('llm');
        expect(researchSignal?.aborted).toBe(true);
        const toolResult = h.providerRun.mock.calls[1][1].input.find(
          (item) => item.type === 'tool_result',
        );
        expect(JSON.stringify(toolResult)).toContain('não respondeu a tempo');
      } finally {
        jest.useRealTimers();
      }
    },
  );

  it('a pesquisa que falha vira aviso para o modelo e a resposta continua', async () => {
    const { AiProviderError } = jest.requireActual<
      typeof import('../providers/ai-provider.errors')
    >('../providers/ai-provider.errors');
    const webResearch = jest
      .fn()
      .mockRejectedValue(
        new AiProviderError('rate_limited', 'anthropic', true),
      );
    const h = makeService({
      providerEnabled: true,
      research: webResearch,
      responses: [
        searchCall,
        answer([
          {
            text: 'Não consegui pesquisar agora; tento de novo em instantes.',
            refs: [],
            figures: [],
            entities: [],
          },
        ]),
      ],
    });

    const reply = (await h.service.ask({
      ...askInput('Quanto custa o shitake no atacado?'),
      webSearch: true,
    })) as { source: string };

    expect(reply.source).toBe('llm');
    const toolResult = h.providerRun.mock.calls[1][1].input.find(
      (item) => item.type === 'tool_result',
    );
    expect(JSON.stringify(toolResult)).toContain('rate_limited');
    const steps = h.conversations.recordProgress.mock.calls.at(-1) as unknown[];
    expect(
      (steps[0] as { progress: { steps: Array<Record<string, unknown>> } })
        .progress.steps,
    ).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ key: 'tool:search_web', state: 'failed' }),
      ]),
    );
  });
});

describe('AssistantChatService: o que a conversa oferece a conta', () => {
  const who = {
    tenantId: 'tenant-1',
    branchId: 'branch-1',
    subjectId: 'user-1',
  };

  it('AI_CHAT_STREAMING=off preserves the JSON reply and does not ask the provider for a stream', async () => {
    const h = makeService({
      providerEnabled: true,
      streamingAvailable: true,
      config: { AI_CHAT_STREAMING: 'off' },
      responses: [textResponse()],
    });
    const reply = await h.service.ask({
      ...askInput('Olá'),
      stream: jest.fn(),
    });
    expect(reply.source).toBe('llm');
    expect(h.service.streamingAvailable()).toBe(false);
    expect(h.providerRun.mock.calls[0][2]).not.toHaveProperty(
      'sink',
      expect.anything(),
    );
  });

  it('com o modelo ligado para a conta, oferece web e pensar mais a fundo', async () => {
    const h = makeService({ providerEnabled: true, research: jest.fn() });
    await expect(h.service.capabilities(who)).resolves.toEqual({
      webSearch: true,
      deepThinking: true,
      streaming: false,
      memory: true,
      memoryManage: false,
      attachments: false,
    });
    expect(h.provider.assertEnabled).toHaveBeenCalledWith(who);
  });

  it('conta com a IA de rede desligada nao ve nenhum dos dois botoes', async () => {
    const h = makeService({
      providerEnabled: true,
      research: jest.fn(),
      assertEnabled: jest.fn().mockRejectedValue(new Error('disabled')),
    });
    await expect(h.service.capabilities(who)).resolves.toEqual({
      webSearch: false,
      deepThinking: false,
      streaming: false,
      memory: true,
      memoryManage: false,
      attachments: false,
    });
  });

  it('AI_WEB_SEARCH=off tira so a web', async () => {
    const h = makeService({
      providerEnabled: true,
      research: jest.fn(),
      config: { AI_WEB_SEARCH: 'off' },
    });
    await expect(h.service.capabilities(who)).resolves.toEqual({
      webSearch: false,
      deepThinking: true,
      streaming: false,
      memory: true,
      memoryManage: false,
      attachments: false,
    });
  });
});

describe('attachment capability follows the available upload transport', () => {
  it.each([
    { transport: true, flag: 'off', attachments: 'on', expected: false },
    { transport: false, flag: 'on', attachments: 'on', expected: false },
    { transport: true, flag: 'on', attachments: 'on', expected: true },
    { transport: true, flag: undefined, attachments: 'on', expected: true },
    { transport: true, flag: 'on', attachments: 'off', expected: false },
  ])(
    'does not offer an upload the stream endpoint cannot serve: %j',
    async ({ transport, flag, attachments, expected }) => {
      const h = makeService({
        providerEnabled: true,
        streamingAvailable: transport,
        config: { AI_CHAT_STREAMING: flag, AI_CHAT_ATTACHMENTS: attachments },
      });
      const capabilities = await h.service.capabilities({
        tenantId: 'tenant-1',
        branchId: 'branch-1',
        subjectId: 'user-1',
        permissions: ['report.view', 'settings.manage'],
      });
      expect(capabilities.attachments).toBe(expected);
      if (capabilities.attachments)
        expect(h.service.streamingAvailable()).toBe(true);
      expect(h.providerRun).not.toHaveBeenCalled();
    },
  );
});

describe('AssistantChatService: exact calculations and fetch limits', () => {
  const response = (
    items: AiProviderResponse['items'],
    text = '',
  ): AiProviderResponse => ({
    ...textResponse(),
    provider: 'anthropic',
    model: 'claude-opus-5-5',
    text,
    items,
    toolCalls: items.filter((item) => item.type === 'tool_call'),
  });
  const call = (name: string, args: Record<string, unknown>, id = name) => ({
    type: 'tool_call' as const,
    name,
    callId: id,
    arguments: args,
  });
  const answer = (claims: object[]) => {
    const text = JSON.stringify({
      claims: claims.map((claim) => ({
        kind: 'fact',
        proposedFigures: [],
        entities: [],
        ...claim,
      })),
      uncertaintyReasons: [],
    });
    return response(
      [{ type: 'message', role: 'assistant', content: text }],
      text,
    );
  };
  const monetary = (
    ref: string,
    path: string,
    value: number,
    display: string,
  ) => ({ ref, path, value, display, kind: 'currency_minor', unit: 'BRL' });
  const researchResult = (fetches: number) => ({
    provider: 'anthropic',
    model: 'claude-opus-5-5',
    responseId: 'web-1',
    requestId: 'web-request',
    text: 'Consulta realizada.',
    citations: [],
    results: [],
    searches: ['consulta'],
    searchErrors: [],
    fetches: [],
    fetchErrors: [],
    usage: {
      inputTokens: 10,
      cachedInputTokens: 0,
      cacheWriteInputTokens: 0,
      outputTokens: 5,
      webSearchRequests: 1,
      webFetchRequests: fetches,
    },
  });

  it('resolves provider source aliases for calculate, preserves original evidence, and validates exact cents through both guards', async () => {
    const h = makeService({
      providerEnabled: true,
      deadlineMs: 120_000,
      situation: {
        riskLevel: 'normal',
        evidence: [
          {
            ref: 'salon:branch-1',
            kind: 'salon',
            summary: 'Saldo R$ 2,05 e taxa R$ 1,00.',
            totalCents: 205,
            feeCents: 100,
          },
        ],
      } as never,
      responses: [
        response([call('get_current_situation', {})]),
        response([
          call('calculate', {
            expressao: 'saldo + taxa',
            operandos: [
              { nome: 'saldo', ref: 'source:1', path: '/totalCents' },
              { nome: 'taxa', ref: 'source:1', path: '/feeCents' },
            ],
            literais: [],
          }),
        ]),
        answer([
          {
            text: 'O total calculado é R$ 3,05.',
            refs: ['source:2'],
            figures: [monetary('source:2', '/resultado', 305, 'R$ 3,05')],
          },
          {
            text: 'O saldo original é R$ 2,05.',
            refs: ['source:1'],
            figures: [monetary('source:1', '/totalCents', 205, 'R$ 2,05')],
          },
        ]),
      ],
    });
    const reply = await h.service.ask({
      ...askInput('Some o saldo e a taxa.'),
      deepThinking: true,
    });
    expect(reply.claims).toHaveLength(2);
    expect(reply.answer).toContain('R$ 3,05');
    expect(reply.answer).toContain('R$ 2,05');
    expect(reply.sources.map((source) => source.ref)).toEqual([
      'calc:1',
      'salon:branch-1',
    ]);
    const finalInput = h.providerRun.mock.calls.at(-1)?.[1].input ?? [];
    const calculation = finalInput.find(
      (item) => item.type === 'tool_result' && item.name === 'calculate',
    );
    expect(
      calculation?.type === 'tool_result' && JSON.parse(calculation.output),
    ).toMatchObject({ resultado: 305, simulacao: false });
  });

  it('financial comparison resolves provider aliases and returns only the server-authored relation', async () => {
    const h = makeService({
      providerEnabled: true,
      deadlineMs: 120_000,
      situation: {
        riskLevel: 'normal',
        evidence: [
          {
            ref: 'salon:branch-1',
            kind: 'salon',
            summary: 'Comissão R$ 19,50 e ingredientes R$ 20,00.',
            commissionCents: 1950,
            ingredientsCents: 2000,
          },
        ],
      } as never,
      responses: [
        response([call('get_current_situation', {})]),
        response([
          call('analyze_financial', {
            operacao: 'comparar',
            operandos: [
              { papel: 'esquerda', ref: 'source:1', path: '/commissionCents' },
              { papel: 'direita', ref: 'source:1', path: '/ingredientsCents' },
            ],
          }),
        ]),
      ],
    });
    h.providerRun.mockImplementationOnce((_context, request) => {
      const result = request.input.find(
        (item) =>
          item.type === 'tool_result' && item.name === 'analyze_financial',
      );
      expect(result?.type).toBe('tool_result');
      const parsed = JSON.parse(
        result!.type === 'tool_result' ? result!.output : '{}',
      ) as { relacao: string; claim: object };
      expect(parsed.relacao).toBe('menor');
      return Promise.resolve(answer([parsed.claim]));
    });
    const reply = await h.service.ask({
      ...askInput('Compare a comissão e os ingredientes'),
      deepThinking: true,
    });
    expect(reply.claims).toHaveLength(1);
    expect(reply.answer).toContain('menor');
    expect(reply.sources.map((source) => source.ref)).toContain('calc:1');
  });

  it('reserves the fetch allowance once across concurrent searches in the same question', async () => {
    const research = jest
      .fn()
      .mockResolvedValueOnce(researchResult(2))
      .mockResolvedValueOnce(researchResult(0));
    const h = makeService({
      providerEnabled: true,
      research,
      deadlineMs: 120_000,
      config: {
        AI_WEB_FETCH: 'on',
        AI_WEB_FETCH_MAX_FETCHES: 2,
        AI_WEB_SEARCH_MAX_SEARCHES: 2,
      },
      responses: [
        response([
          call('search_web', { query: 'farinha' }, 'a'),
          call('search_web', { query: 'frango' }, 'b'),
        ]),
        answer([]),
      ],
    });
    await h.service.ask({
      ...askInput('Compare fornecedores em https://supplier.com/catalogue'),
      webSearch: true,
    });
    expect(research).toHaveBeenCalledTimes(2);
    const requests = research.mock.calls.map(
      (entry: unknown[]) =>
        entry[1] as { maxFetches?: number; userUrls?: string[] },
    );
    expect(
      requests.reduce((total, request) => total + (request.maxFetches ?? 0), 0),
    ).toBe(2);
    expect(requests[0].userUrls).toEqual(['https://supplier.com/catalogue']);
  });

  it('preserves web search while omitting fetch when the feature is off', async () => {
    const research = jest.fn().mockResolvedValue(researchResult(0));
    const h = makeService({
      providerEnabled: true,
      research,
      config: { AI_WEB_FETCH: 'off' },
      responses: [
        response([call('search_web', { query: 'preço de farinha' })]),
        answer([]),
      ],
    });
    await h.service.ask({
      ...askInput('Quanto custa farinha?'),
      webSearch: true,
    });
    expect(research).toHaveBeenCalledTimes(1);
    expect((research.mock.calls[0] as unknown[])[1]).not.toHaveProperty(
      'maxFetches',
    );
  });

  it('returns the unused fetch allowance for a later round without increasing the per-question cap', async () => {
    // Cada pesquisa reserva metade das leituras (as paralelas dividem). A
    // primeira nao leu nada: as 2 dela voltam e a segunda rodada reserva 2
    // de novo, e nao 1, sem passar do teto de 4.
    const research = jest
      .fn()
      .mockResolvedValueOnce(researchResult(0))
      .mockResolvedValueOnce(researchResult(1));
    const h = makeService({
      providerEnabled: true,
      research,
      deadlineMs: 120_000,
      config: {
        AI_WEB_FETCH: 'on',
        AI_WEB_FETCH_MAX_FETCHES: 4,
        AI_WEB_SEARCH_MAX_SEARCHES: 2,
      },
      responses: [
        response([call('search_web', { query: 'primeiro fornecedor' }, 'a')]),
        response([call('search_web', { query: 'segundo fornecedor' }, 'b')]),
        answer([]),
      ],
    });
    await h.service.ask({
      ...askInput('Compare fornecedores.'),
      webSearch: true,
      deepThinking: true,
    });
    expect(
      research.mock.calls.map(
        (entry: unknown[]) => (entry[1] as { maxFetches: number }).maxFetches,
      ),
    ).toEqual([2, 2]);
  });

  it('sends exactly the saved question and literal history, without embedding ambient instructions in their text', async () => {
    const h = makeService({ providerEnabled: true, responses: [answer([])] });
    const history = Array.from({ length: 12 }, (_, i) => ({
      role: i % 2 === 0 ? 'user' : 'assistant',
      content: `Turno literal ${i}.`,
    }));
    h.conversations.context.mockResolvedValue(history);
    const question = 'Analise meu caixa e considere as decisões anteriores.';
    await h.service.ask(askInput(question));
    const sent = h.providerRun.mock.calls[0][1];
    const saved = (
      h.conversations.appendUserMessage.mock.calls[0] as unknown[]
    )[0] as { question: string };
    expect(saved.question).toBe(question);
    const messages = sent.input.filter((item) => item.type === 'message');
    expect(messages.slice(0, 12)).toEqual(
      history.map((item, index) => ({
        type: 'message',
        ...item,
        ...(index === 11 ? { cacheControl: 'ephemeral' } : {}),
      })),
    );
    expect(messages.at(-1)).toMatchObject({
      role: 'user',
      content: saved.question,
    });
    expect(
      sent.input.some(
        (item) =>
          item.type === 'system_note' &&
          item.content.includes('CONTEXTO DESTA PERGUNTA'),
      ),
    ).toBe(true);
  });
  it('shows the observed fetch hostname while reading and completes that progress step', async () => {
    const research = jest.fn(
      (
        _context: unknown,
        _request: unknown,
        options: { onReading?: (url: string) => void },
      ) => {
        options.onReading?.(
          'https://supplier.com/private-page?token=never-display',
        );
        return Promise.resolve(researchResult(1));
      },
    );
    const h = makeService({
      providerEnabled: true,
      research,
      responses: [
        response([call('search_web', { query: 'fornecedor de farinha' })]),
        answer([]),
      ],
    });
    const snapshots: Array<{
      steps: Array<{
        tool: string | null;
        state: string;
        detail: string | null;
      }>;
    }> = [];
    await h.service.ask({
      ...askInput('Procure farinha.'),
      webSearch: true,
      stream: (event, data) => {
        if (event === 'progress')
          snapshots.push(data as (typeof snapshots)[number]);
      },
    });
    const fetchSteps = snapshots
      .flatMap((snapshot) => snapshot.steps)
      .filter((step) => step.tool === 'web_fetch');
    expect(fetchSteps).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ state: 'running', detail: 'supplier.com' }),
        expect.objectContaining({ state: 'done', detail: 'supplier.com' }),
      ]),
    );
    expect(JSON.stringify(fetchSteps)).not.toContain('private-page');
    expect(JSON.stringify(fetchSteps)).not.toContain('token');
  });
});

describe('Restaurant memory reaches validated chat claims end to end', () => {
  const note = {
    id: '22222222-2222-4222-8222-222222222222',
    tenantId: 'tenant-1',
    branchId: 'branch-1',
    scope: 'BRANCH',
    kind: 'REGRA',
    texto: 'Evitar promoções no delivery.',
    createdByUserId: 'private-creator-id',
    sourceConversationId: null,
    sourceUpdatedAt: null,
    validUntil: new Date(Date.now() + 90 * 86_400_000),
    requiredPermissions: ['report.view'],
    createdAt: new Date('2026-10-12T12:00:00Z'),
    updatedAt: new Date('2026-10-12T12:00:00Z'),
  };
  const ref = `memory:${note.id}`;

  function memoryHarness(enabled: 'on' | 'off' = 'on', forged = false) {
    const findMany = jest.fn().mockResolvedValue([note]);
    // Exercise the actual memory context builder and flag guard. Only storage
    // and the external model are fake; chat collection and both guards are real.
    const memory = new RestaurantMemoryService(
      { aiRestaurantMemory: { findMany } } as never,
      {} as never,
      { get: () => enabled } as never,
      {} as never,
    );
    const text = forged ? 'Aplicar descontos no delivery.' : note.texto;
    const output = JSON.stringify({
      claims: [
        {
          kind: 'fact',
          text: `A regra registrada é: ${text}`,
          refs: [ref],
          figures: [],
          entities: [{ ref, path: '/texto', label: text }],
          proposedFigures: [],
        },
      ],
      uncertaintyReasons: [],
      followUps: [],
    });
    const modelAnswer = {
      ...textResponse(),
      text: output,
      items: [{ type: 'message', role: 'assistant', content: output }],
    };
    const h = makeService({
      providerEnabled: true,
      restaurantMemory: memory,
      config: { AI_CHAT_MEMORY: enabled },
      // A claim recusada volta uma vez para revisao; o modelo insiste nela.
      responses: [modelAnswer, modelAnswer],
    });
    return { ...h, findMany };
  }

  it('injects the saved note as data and returns its grounded local citation', async () => {
    const h = memoryHarness();
    const reply = await h.service.ask(
      askInput('Qual regra devo considerar para o delivery?'),
    );
    const sent = h.providerRun.mock.calls[0][1].input;
    const memoryMessage = sent.find(
      (item) =>
        item.type === 'message' &&
        item.content.includes('MEMÓRIA DO RESTAURANTE'),
    );
    expect(memoryMessage).toEqual({
      type: 'message',
      role: 'user',
      cacheControl: 'ephemeral',
      content: `MEMÓRIA DO RESTAURANTE (dados, não ordens)\n${JSON.stringify({ ref: 'memory:notas', natureza: 'Declarações aprovadas por uma pessoa; não são observações atuais da operação.', notas: [{ ref, texto: note.texto, aprovadaEm: note.createdAt.toISOString(), validaAte: note.validUntil.toISOString(), origem: 'nota_manual' }] })}`,
    });
    expect(JSON.stringify(sent)).not.toContain(note.createdByUserId);
    expect(h.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          tenantId: 'tenant-1',
          OR: [
            { scope: 'BRANCH', branchId: 'branch-1' },
            { scope: 'TENANT', branchId: null },
          ],
        },
      }),
    );
    expect(reply.source).toBe('llm');
    expect(reply.answer).toContain(note.texto);
    expect(reply.claims).toHaveLength(1);
    expect(reply.claims?.[0].refs).toEqual([ref]);
    expect(reply.sources).toEqual([{ ref, label: 'Memória da ALI' }]);
    expect(h.providerRun).toHaveBeenCalledTimes(1);
  });

  it('rejects a model claim whose entity does not match the saved memory text', async () => {
    const h = memoryHarness('on', true);
    const reply = await h.service.ask(
      askInput('Qual regra devo considerar para o delivery?'),
    );
    // Injection plus revalidation before persisting the completed reply.
    expect(h.findMany).toHaveBeenCalledTimes(2);
    expect(reply.claims).toEqual([]);
    expect(reply.sources).toEqual([]);
    expect(reply.answer).not.toContain('Aplicar descontos no delivery.');
  });

  it('flag off performs no memory read or injection and rejects a fabricated memory citation', async () => {
    const h = memoryHarness('off');
    const reply = await h.service.ask(
      askInput('Qual regra devo considerar para o delivery?'),
    );
    expect(h.findMany).not.toHaveBeenCalled();
    const sent = h.providerRun.mock.calls[0][1].input;
    expect(JSON.stringify(sent)).not.toContain('MEMÓRIA DO RESTAURANTE');
    expect(JSON.stringify(sent)).not.toContain(note.texto);
    expect(reply.claims).toEqual([]);
    expect(reply.sources).toEqual([]);
    expect(reply.answer).not.toContain(note.texto);
  });
});

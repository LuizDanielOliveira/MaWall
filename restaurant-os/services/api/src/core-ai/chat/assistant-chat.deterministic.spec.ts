import { AssistantChatService } from './assistant-chat.service';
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
 * 3. o laco de provider respeita MAX_TOOL_ROUNDS: a segunda rodada proibe
 *    ferramentas (mesma lista, `toolChoice: 'none'`) e um modelo que insiste
 *    em ferramenta cai no fallback deterministico em vez de rodar para sempre.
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
  responses?: AiProviderResponse[];
  pendingActions?: ToolRecommendation[];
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
  };
  const evidence = {
    gather: jest.fn().mockResolvedValue({
      riskLevel: 'high',
      evidence: [
        {
          ref: 'salon:branch-1',
          kind: 'salon',
          summary: '2 mesas abertas há 40 minutos',
        },
      ],
    }),
  };
  const actions = {
    peekPending: jest.fn().mockResolvedValue(options.pendingActions ?? []),
    pending: jest.fn(),
  };
  const provider = { enabled: options.providerEnabled, run: providerRun };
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
  };
  const governor = {
    run: jest.fn(
      (
        _input: unknown,
        operation: (signal: AbortSignal, deadlineAt: Date) => Promise<unknown>,
      ) =>
        operation(new AbortController().signal, new Date(Date.now() + 24_000)),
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
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    provider as never,
    conversations as never,
    governor as never,
    { search: jest.fn().mockResolvedValue([]) } as never,
  );
  return { service, providerRun, evidence, actions, conversations };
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

  it('a segunda rodada proibe ferramentas e a insistencia cai no fallback', async () => {
    const h = makeService({
      providerEnabled: true,
      responses: [
        toolResponse('get_current_situation'),
        toolResponse('get_current_situation'),
      ],
    });

    const reply = (await h.service.ask(askInput('E agora?'))) as {
      source: string;
    };

    expect(h.providerRun).toHaveBeenCalledTimes(2);
    const primeiraRodada = h.providerRun.mock.calls[0][1];
    const segundaRodada = h.providerRun.mock.calls[1][1];
    // A lista de ferramentas e a MESMA nas duas rodadas (o Claude recusa
    // historico com chamada de ferramenta sem as definicoes, e mudar `tools`
    // invalidaria o raciocinio e o cache); so a escolha muda para `none`.
    expect(segundaRodada.tools).toEqual(primeiraRodada.tools);
    expect(segundaRodada.toolChoice).toBe('none');
    // Modelo que pede ferramenta alem do teto nao roda a terceira rodada:
    // vira resposta deterministica com motivo, nunca um laco.
    expect(reply.source).toBe('deterministic');
  });
});

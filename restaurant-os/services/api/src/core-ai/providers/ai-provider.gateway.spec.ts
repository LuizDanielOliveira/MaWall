import {
  AiProviderError,
  type AiProviderErrorCode,
} from './ai-provider.errors';
import { AiProviderGateway } from './ai-provider.gateway';
import {
  estimateProviderAiCostCents,
  maximumWebResearchCostCents,
  webSearchCostCents,
} from '../common/ai-cost';
import { redactAiText } from '../common/ai-privacy';
import {
  AI_WEB_RESEARCH_MAX_CALLS,
  type AiProviderId,
  type AiProviderInvocation,
  type AiProviderRequest,
  type AiProviderResponse,
} from './ai-provider.port';

const request: AiProviderRequest = {
  workload: 'chat',
  promptVersion: 'contract-v1',
  modelClass: 'default',
  instructions: 'Use only supplied facts.',
  input: [{ type: 'message', role: 'user', content: 'status' }],
  maxOutputTokens: 100,
};

interface SuccessTelemetryInput {
  quotaReconciled: boolean;
}

interface FailureTelemetryInput {
  error: AiProviderError;
  quotaReconciled: boolean;
}

function success(id: AiProviderId): AiProviderResponse {
  return {
    provider: id,
    model: `${id}-model`,
    responseId: 'response-1',
    requestId: 'request-1',
    text: 'ok',
    items: [{ type: 'message', role: 'assistant', content: 'ok' }],
    toolCalls: [],
    usage: {
      inputTokens: 20,
      cachedInputTokens: 5,
      cacheWriteInputTokens: 0,
      outputTokens: 3,
    },
  };
}

function harness(
  id: AiProviderId,
  createResponse: (input: AiProviderInvocation) => Promise<AiProviderResponse>,
  options: {
    safetySecret?: string;
    budget?: boolean;
    tenantFlag?: boolean | Error;
    structuredOutput?: boolean;
    billableAttempts?: number;
  } = {},
) {
  const events: string[] = [];
  const provider = {
    id,
    enabled: true,
    capabilities: {
      toolUse: true,
      structuredOutput: options.structuredOutput ?? true,
      cancellation: true,
    },
    modelFor: jest.fn(() => `${id}-model`),
    billableAttempts: jest.fn(() => options.billableAttempts ?? 1),
    createResponse: jest.fn((input: AiProviderInvocation) => {
      events.push('network');
      return createResponse(input);
    }),
  };
  const router = { enabled: true, active: jest.fn(() => provider) };
  const lease = {
    tenantId: 'tenant-1',
    requestReservationKey: 'request-reservation',
    costReservationKey: 'cost-reservation',
    maximumCostCents: 99,
  };
  const quota = {
    reserveCall: jest.fn(() => {
      events.push('reserve');
      return Promise.resolve(lease);
    }),
    finalizeCall: jest.fn().mockResolvedValue(undefined),
    finalizeFailedCall: jest.fn().mockResolvedValue(undefined),
  };
  const costGuard = {
    withinBudget: jest.fn().mockResolvedValue(options.budget ?? true),
  };
  const telemetry = {
    success: jest
      .fn<Promise<void>, [SuccessTelemetryInput]>()
      .mockResolvedValue(undefined),
    failure: jest
      .fn<Promise<void>, [FailureTelemetryInput]>()
      .mockResolvedValue(undefined),
  };
  const featureFlags = {
    isEnabled: jest.fn(() =>
      options.tenantFlag instanceof Error
        ? Promise.reject(options.tenantFlag)
        : Promise.resolve(options.tenantFlag ?? true),
    ),
  };
  const config = {
    get: jest.fn((key: string) =>
      key === 'AI_SAFETY_IDENTIFIER_SECRET' ? options.safetySecret : undefined,
    ),
  };
  return {
    gateway: new AiProviderGateway(
      router as never,
      quota as never,
      costGuard as never,
      telemetry as never,
      featureFlags as never,
      config as never,
    ),
    provider,
    quota,
    costGuard,
    telemetry,
    featureFlags,
    events,
  };
}

describe('AiProviderGateway contract and fault handling', () => {
  it('keeps the full reservation when a valid response lacks complete usage', async () => {
    const reply = success('openai');
    reply.usage.costUsageComplete = false;
    const h = harness('openai', () => Promise.resolve(reply), {
      safetySecret: 'test-safety-secret',
    });
    await expect(
      h.gateway.run({ tenantId: 'tenant-1', branchId: 'branch-1' }, request),
    ).resolves.toMatchObject({ text: 'ok' });
    const reserved = (h.quota.reserveCall.mock.calls[0] as unknown[])[0] as {
      maximumCostCents: number;
    };
    expect(h.quota.finalizeCall).toHaveBeenCalledWith(
      expect.anything(),
      reserved.maximumCostCents,
    );
    expect(h.quota.finalizeFailedCall).not.toHaveBeenCalled();
  });
  it('media reaches the provider byte-identical while system notes redact text and preserve structured numbers', async () => {
    const h = harness('anthropic', () => Promise.resolve(success('anthropic')));
    const image = {
      type: 'media' as const,
      kind: 'image' as const,
      mediaType: 'image/jpeg' as const,
      data: 'AA12345678BB99887766==',
    };
    await h.gateway.run(
      { tenantId: 'tenant-1', branchId: 'branch-1' },
      {
        ...request,
        input: [
          image,
          {
            type: 'system_note',
            content:
              'Contato: person@example.com\n{"ref":"live:agora","salesCents":12345678}',
            effort: 'high',
          },
        ],
      },
    );
    const sent = h.provider.createResponse.mock.calls[0][0];
    expect(sent.input[0]).toBe(image);
    expect(sent.input[1]).toMatchObject({
      type: 'system_note',
      effort: 'high',
    });
    const note = sent.input[1];
    if (note.type !== 'system_note') throw new Error('Expected system note');
    expect(note.content).not.toContain('person@example.com');
    expect(JSON.parse(note.content.split('\n')[1]) as unknown).toEqual({
      ref: 'live:agora',
      salesCents: 12345678,
    });
  });

  it('streams through the same reservation, deadline and telemetry path', async () => {
    const h = harness('anthropic', () =>
      Promise.resolve({
        ...success('anthropic'),
        streamed: true,
      }),
    );
    Object.assign(h.provider.capabilities, { streaming: true });
    const sink = { text: jest.fn() };
    const deadlineAt = Date.now() + 60_000;
    expect(h.gateway.streamingAvailable).toBe(true);
    await h.gateway.run(
      { tenantId: 'tenant-1', branchId: 'branch-1' },
      request,
      { sink, deadlineAt },
    );
    expect(h.events).toEqual(['reserve', 'network']);
    expect(h.provider.createResponse).toHaveBeenCalledWith(
      expect.objectContaining({ deadlineAt }),
      sink,
    );
    expect(h.quota.finalizeCall).toHaveBeenCalledTimes(1);
    expect(h.telemetry.success).toHaveBeenCalledWith(
      expect.objectContaining({
        response: expect.objectContaining({ streamed: true }) as unknown,
      }),
    );
  });

  it('keeps the nonstreaming provider call unchanged when streaming is unavailable', async () => {
    const h = harness('anthropic', () => Promise.resolve(success('anthropic')));
    const sink = { text: jest.fn() };
    expect(h.gateway.streamingAvailable).toBe(false);
    await h.gateway.run(
      { tenantId: 'tenant-1', branchId: 'branch-1' },
      request,
      { sink },
    );
    expect(h.provider.createResponse.mock.calls[0]).toHaveLength(1);
    expect(sink.text).not.toHaveBeenCalled();
  });

  it('does not reserve quota or touch a provider for an already cancelled call', async () => {
    const h = harness('openai', () => Promise.resolve(success('openai')), {
      safetySecret: 's'.repeat(32),
    });
    const controller = new AbortController();
    const reason = new Error('cancelled-before-admission');
    controller.abort(reason);

    await expect(
      h.gateway.run({ tenantId: 'tenant-1', branchId: 'branch-1' }, request, {
        signal: controller.signal,
      }),
    ).rejects.toBe(reason);
    expect(h.quota.reserveCall).not.toHaveBeenCalled();
    expect(h.provider.createResponse).not.toHaveBeenCalled();
  });

  it('blocks strict structured output on a provider without it, before quota or network', async () => {
    const h = harness(
      'anthropic',
      () => Promise.resolve(success('anthropic')),
      {
        structuredOutput: false,
      },
    );

    await expect(
      h.gateway.run(
        { tenantId: 'tenant-1', branchId: 'branch-1' },
        {
          ...request,
          output: {
            name: 'answer',
            strict: true,
            schema: {
              type: 'object',
              properties: { answer: { type: 'string' } },
              required: ['answer'],
              additionalProperties: false,
            },
          },
        },
      ),
    ).rejects.toMatchObject({ code: 'misconfigured', provider: 'anthropic' });
    expect(h.quota.reserveCall).not.toHaveBeenCalled();
    expect(h.provider.createResponse).not.toHaveBeenCalled();
  });

  it.each(['openai', 'anthropic'] as const)(
    'uses the same port contract for %s and reserves before the network',
    async (id) => {
      let invocation: AiProviderInvocation | undefined;
      const h = harness(
        id,
        (input) => {
          invocation = input;
          return Promise.resolve(success(id));
        },
        { safetySecret: 's'.repeat(32) },
      );
      const signal = new AbortController().signal;

      await expect(
        h.gateway.run(
          {
            tenantId: 'tenant-1',
            branchId: 'branch-1',
            subjectId: 'server-owned-user-1',
          },
          request,
          { signal },
        ),
      ).resolves.toMatchObject({ provider: id, text: 'ok' });

      expect(h.events).toEqual(['reserve', 'network']);
      expect(h.quota.finalizeCall).toHaveBeenCalledTimes(1);
      expect(h.quota.finalizeFailedCall).not.toHaveBeenCalled();
      expect(h.telemetry.success).toHaveBeenCalledWith(
        expect.objectContaining({ quotaReconciled: true }),
      );
      // Hashed, non-identifying subject for both providers' abuse detection.
      expect(invocation?.safetyIdentifier).toMatch(/^[a-f0-9]{64}$/);
      expect(invocation?.signal).toBe(signal);
      // The tenant kill switch governs every network provider.
      expect(h.featureFlags.isEnabled).toHaveBeenCalledWith(
        'tenant-1',
        'AI_LLM_ENABLED',
      );
    },
  );

  it('sends Claude without a safety identifier when no secret is configured', async () => {
    let invocation: AiProviderInvocation | undefined;
    const h = harness('anthropic', (input) => {
      invocation = input;
      return Promise.resolve(success('anthropic'));
    });

    await expect(
      h.gateway.run({ tenantId: 'tenant-1', branchId: 'branch-1' }, request),
    ).resolves.toMatchObject({ provider: 'anthropic' });
    expect(invocation?.safetyIdentifier).toBe('');
  });

  it('reserves every billable attempt when a refusal fallback may run', async () => {
    const single = harness('anthropic', () =>
      Promise.resolve(success('anthropic')),
    );
    const withFallback = harness(
      'anthropic',
      () => Promise.resolve(success('anthropic')),
      { billableAttempts: 2 },
    );
    const context = { tenantId: 'tenant-1', branchId: 'branch-1' };
    await single.gateway.run(context, request);
    await withFallback.gateway.run(context, request);

    const reserved = (h: typeof single) =>
      (h.costGuard.withinBudget.mock.calls[0] as unknown[])[1] as number;
    expect(reserved(withFallback)).toBe(reserved(single) * 2);
    expect(withFallback.quota.reserveCall).toHaveBeenCalledWith(
      expect.objectContaining({ maximumCostCents: reserved(single) * 2 }),
    );
  });

  it.each([
    ['openai', 'disabled', false],
    ['openai', 'unavailable', new Error('feature store unavailable')],
    ['anthropic', 'disabled', false],
    ['anthropic', 'unavailable', new Error('feature store unavailable')],
  ] as const)(
    'fails closed when the %s tenant flag is %s, before cost, quota and network',
    async (id, _label, tenantFlag) => {
      const h = harness(id, () => Promise.resolve(success(id)), {
        safetySecret: 's'.repeat(32),
        tenantFlag,
      });

      await expect(
        h.gateway.run({ tenantId: 'tenant-1', branchId: 'branch-1' }, request),
      ).rejects.toMatchObject({ code: 'disabled', provider: id });
      expect(h.costGuard.withinBudget).not.toHaveBeenCalled();
      expect(h.quota.reserveCall).not.toHaveBeenCalled();
      expect(h.provider.modelFor).not.toHaveBeenCalled();
      expect(h.provider.createResponse).not.toHaveBeenCalled();
    },
  );

  it.each<AiProviderErrorCode>([
    'rate_limited',
    'timeout',
    'upstream_failure',
    'rejected_request',
    'invalid_response',
    'invalid_tool',
  ])(
    'charges the pessimistic reservation and records %s failures',
    async (code) => {
      const h = harness(
        'openai',
        () =>
          Promise.reject(
            new AiProviderError(code, 'openai', code !== 'invalid_tool'),
          ),
        { safetySecret: 's'.repeat(32) },
      );

      await expect(
        h.gateway.run({ tenantId: 'tenant-1', branchId: 'branch-1' }, request),
      ).rejects.toMatchObject({ code });
      expect(h.quota.finalizeFailedCall).toHaveBeenCalledTimes(1);
      expect(h.quota.finalizeCall).not.toHaveBeenCalled();
      expect(h.telemetry.failure).toHaveBeenCalledTimes(1);
      const failureInput: unknown = h.telemetry.failure.mock.calls[0]?.[0];
      expect(failureInput).toMatchObject({
        error: { code },
        quotaReconciled: true,
      });
    },
  );

  it('fails closed on invalid call cost and reservation failure without touching the network', async () => {
    const budget = harness('openai', () => Promise.resolve(success('openai')), {
      safetySecret: 's'.repeat(32),
      budget: false,
    });
    await expect(
      budget.gateway.run(
        { tenantId: 'tenant-1', branchId: 'branch-1' },
        request,
      ),
    ).rejects.toMatchObject({ code: 'misconfigured' });
    expect(budget.provider.createResponse).not.toHaveBeenCalled();
    expect(budget.quota.reserveCall).not.toHaveBeenCalled();

    const quota = harness('openai', () => Promise.resolve(success('openai')), {
      safetySecret: 's'.repeat(32),
    });
    quota.quota.reserveCall.mockRejectedValueOnce(
      new Error('private db error'),
    );
    await expect(
      quota.gateway.run(
        { tenantId: 'tenant-1', branchId: 'branch-1' },
        request,
      ),
    ).rejects.toMatchObject({ code: 'quota_denied' });
    expect(quota.provider.createResponse).not.toHaveBeenCalled();
  });

  it('rejects invalid strict schemas and missing safety config before reservation', async () => {
    const invalid = harness(
      'openai',
      () => Promise.resolve(success('openai')),
      {
        safetySecret: 's'.repeat(32),
      },
    );
    await expect(
      invalid.gateway.run(
        { tenantId: 'tenant-1', branchId: 'branch-1' },
        {
          ...request,
          tools: [
            {
              name: 'unsafe',
              description: 'unsafe schema',
              strict: true,
              parameters: {
                type: 'object',
                properties: { value: { type: 'string' } },
                required: [],
                additionalProperties: true,
              },
            },
          ],
        },
      ),
    ).rejects.toMatchObject({ code: 'invalid_tool' });
    expect(invalid.quota.reserveCall).not.toHaveBeenCalled();

    const missingSecret = harness('openai', () =>
      Promise.resolve(success('openai')),
    );
    await expect(
      missingSecret.gateway.run(
        { tenantId: 'tenant-1', branchId: 'branch-1' },
        request,
      ),
    ).rejects.toMatchObject({ code: 'misconfigured' });
    expect(missingSecret.quota.reserveCall).not.toHaveBeenCalled();
  });

  it('reaplica a privacidade no resultado de ferramenta, com o escopo de catalogo marcado pelo servidor', async () => {
    const h = harness('anthropic', () => Promise.resolve(success('anthropic')));
    const output = JSON.stringify({
      linhas: ['Nome: Lasanha Bolonhesa → Lasanha da Casa'],
      contato: 'marina@example.com',
    });

    await h.gateway.run(
      { tenantId: 'tenant-1', branchId: 'branch-1' },
      {
        ...request,
        input: [
          { type: 'message', role: 'user', content: 'mude o nome' },
          {
            type: 'tool_result',
            callId: 'call-catalog',
            name: 'prepare_update_dish',
            output,
            privacyScope: 'catalog',
          },
          {
            type: 'tool_result',
            callId: 'call-default',
            name: 'get_current_situation',
            output,
          },
        ],
      },
    );

    const sent = h.provider.createResponse.mock.calls[0][0].input;
    const catalog = JSON.stringify(sent[1]);
    const generic = JSON.stringify(sent[2]);
    // No catalogo o prato fica; o e-mail cai nos dois.
    expect(catalog).toContain('Lasanha Bolonhesa');
    expect(catalog).not.toContain('marina@example.com');
    expect(generic).not.toContain('Lasanha Bolonhesa');
    expect(generic).not.toContain('marina@example.com');
  });

  it('redige o contexto da pergunta e preserva os numeros da linha de JSON', async () => {
    const h = harness('anthropic', () => Promise.resolve(success('anthropic')));
    await h.gateway.run(
      { tenantId: 'tenant-1', branchId: 'branch-1' },
      {
        ...request,
        contextInstructions: [
          'CONTEXTO DESTA PERGUNTA',
          'Restaurante: "Cantina", contato marina@example.com.',
          JSON.stringify({
            ref: 'live:agora',
            caixa: { faturamentoHojeCents: 12_345_678 },
            obs: 'ligue 11 99876-5432',
          }),
        ].join('\n'),
      },
    );

    const sent =
      h.provider.createResponse.mock.calls[0][0].contextInstructions ?? '';
    expect(sent).not.toContain('marina@example.com');
    expect(sent).not.toContain('99876-5432');
    // Valor em centavos com oito digitos nao e telefone: o dado chega inteiro.
    expect(sent).toContain('"faturamentoHojeCents":12345678');
    expect(sent.split('\n')).toHaveLength(3);
    // As instrucoes fixas continuam separadas (e em cache no adaptador).
    expect(h.provider.createResponse.mock.calls[0][0].instructions).toBe(
      'Use only supplied facts.',
    );
  });

  it('does not mask a provider success when reconciliation logging fails', async () => {
    const h = harness('openai', () => Promise.resolve(success('openai')), {
      safetySecret: 's'.repeat(32),
    });
    h.quota.finalizeCall.mockRejectedValueOnce(new Error('db unavailable'));

    await expect(
      h.gateway.run({ tenantId: 'tenant-1', branchId: 'branch-1' }, request),
    ).resolves.toMatchObject({ text: 'ok' });
    expect(h.quota.finalizeCall).toHaveBeenCalledTimes(1);
    expect(h.telemetry.success).toHaveBeenCalledWith(
      expect.objectContaining({ quotaReconciled: false }),
    );
  });
});

describe('AiProviderGateway: pesquisa na web da Sinapse', () => {
  const webRequest = {
    workload: 'chat' as const,
    promptVersion: 'web-research-v1',
    modelClass: 'default' as const,
    instructions: 'Pesquise e cite.',
    query: 'preço shitake atacado joao@exemplo.com',
    maxSearches: 3,
    maxOutputTokens: 3_000,
  };
  const webUsage = {
    inputTokens: 1_000,
    cachedInputTokens: 0,
    cacheWriteInputTokens: 0,
    outputTokens: 100,
    webSearchRequests: 2,
  };

  function webHarness(
    options: {
      webResearch?: boolean;
      tenantFlag?: boolean;
      missingUsage?: boolean;
    } = {},
  ) {
    const base = harness(
      'anthropic',
      () => Promise.resolve(success('anthropic')),
      {
        tenantFlag: options.tenantFlag,
      },
    );
    const research = jest.fn((input: { query: string }) => {
      base.events.push(`research:${input.query}`);
      return Promise.resolve({
        provider: 'anthropic' as const,
        model: 'claude-opus-5-5',
        responseId: 'msg-web',
        requestId: null,
        text: 'ok',
        citations: [],
        results: [],
        searches: ['q'],
        searchErrors: [],
        usage: {
          ...webUsage,
          ...(options.missingUsage ? { costUsageComplete: false } : {}),
        },
      });
    });
    Object.assign(base.provider.capabilities, {
      webResearch: options.webResearch !== false,
    });
    if (options.webResearch !== false) {
      Object.assign(base.provider, { research });
    }
    return { ...base, research };
  }

  it('cobra as buscas junto com os tokens e reserva o pior caso das buscas', async () => {
    const { gateway, quota, telemetry } = webHarness();
    await gateway.research(
      { tenantId: 'tenant-1', branchId: 'branch-1' },
      webRequest,
    );

    const reserved = (quota.reserveCall.mock.calls[0] as unknown[])[0] as {
      maximumCostCents: number;
    };
    expect(reserved.maximumCostCents).toBeGreaterThan(webSearchCostCents(3));
    // A reserva cobre todas as chamadas que uma pesquisa pode fazer (a
    // primeira e a retomada): o gasto real nunca passa do reservado.
    const perCall = maximumWebResearchCostCents({
      provider: 'anthropic',
      model: 'anthropic-model',
      requestPayload: {
        ...webRequest,
        instructions: redactAiText(webRequest.instructions),
        query: redactAiText(webRequest.query),
      },
      maximumOutputTokens: webRequest.maxOutputTokens,
      maxSearches: webRequest.maxSearches,
    });
    expect(reserved.maximumCostCents).toBe(perCall * AI_WEB_RESEARCH_MAX_CALLS);
    expect(quota.finalizeCall).toHaveBeenCalledWith(
      expect.anything(),
      estimateProviderAiCostCents({
        provider: 'anthropic',
        model: 'claude-opus-5-5',
        ...webUsage,
      }) + webSearchCostCents(2),
    );
    expect(telemetry.success).toHaveBeenCalledTimes(1);
  });

  it('retains research reservation when one provider turn has unknown usage', async () => {
    const { gateway, quota } = webHarness({ missingUsage: true });
    await gateway.research(
      { tenantId: 'tenant-1', branchId: 'branch-1' },
      webRequest,
    );
    const reserved = (quota.reserveCall.mock.calls[0] as unknown[])[0] as {
      maximumCostCents: number;
    };
    expect(quota.finalizeCall).toHaveBeenCalledWith(
      expect.anything(),
      reserved.maximumCostCents,
    );
  });

  it('tira dado pessoal da consulta antes de ela sair para o provedor', async () => {
    const { gateway, research } = webHarness();
    await gateway.research(
      { tenantId: 'tenant-1', branchId: 'branch-1' },
      webRequest,
    );
    const sent = (research.mock.calls[0] as unknown[])[0] as { query: string };
    expect(sent.query).not.toContain('joao@exemplo.com');
  });

  it('o interruptor da conta vale antes de reservar ou pesquisar', async () => {
    const { gateway, quota, research } = webHarness({ tenantFlag: false });
    await expect(
      gateway.research(
        { tenantId: 'tenant-1', branchId: 'branch-1' },
        webRequest,
      ),
    ).rejects.toMatchObject({ code: 'disabled' });
    expect(quota.reserveCall).not.toHaveBeenCalled();
    expect(research).not.toHaveBeenCalled();
  });

  it('provedor sem pesquisa na web falha fechado e nao e oferecido', async () => {
    const { gateway, quota } = webHarness({ webResearch: false });
    expect(gateway.webResearchAvailable).toBe(false);
    await expect(
      gateway.research(
        { tenantId: 'tenant-1', branchId: 'branch-1' },
        webRequest,
      ),
    ).rejects.toMatchObject({ code: 'misconfigured' });
    expect(quota.reserveCall).not.toHaveBeenCalled();
  });

  it('teto de buscas fora do intervalo nao chega ao provedor', async () => {
    const { gateway, research } = webHarness();
    await expect(
      gateway.research(
        { tenantId: 'tenant-1', branchId: 'branch-1' },
        { ...webRequest, maxSearches: 9 },
      ),
    ).rejects.toMatchObject({ code: 'misconfigured' });
    expect(research).not.toHaveBeenCalled();
  });
});

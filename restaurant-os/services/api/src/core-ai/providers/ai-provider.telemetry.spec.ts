import { Logger } from '@nestjs/common';
import { AiProviderTelemetry } from './ai-provider.telemetry';

describe('AI provider diagnostics privacy', () => {
  it('labels successful responses with missing usage as reserved and uncalculated', async () => {
    const create = jest.fn().mockResolvedValue({});
    const telemetry = new AiProviderTelemetry({
      aiPromptLog: { create },
    } as never);
    await telemetry.success({
      context: { tenantId: 'tenant', branchId: 'branch' },
      request: {
        workload: 'chat',
        promptVersion: 'test',
        modelClass: 'default',
        maxOutputTokens: 100,
        input: [],
      },
      response: {
        provider: 'openai',
        model: 'model',
        responseId: 'response',
        requestId: null,
        text: '',
        items: [],
        toolCalls: [],
        usage: {
          inputTokens: 0,
          cachedInputTokens: 0,
          cacheWriteInputTokens: 0,
          outputTokens: 0,
          costUsageComplete: false,
        },
      },
      latencyMs: 12,
      costCents: 20,
      reservedCostCents: 20,
      quotaReconciled: true,
    });
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          costCents: 20,
          output: expect.objectContaining({
            costBasis: 'reserved_on_missing_usage',
            reservedCostCents: 20,
            calculatedCostCents: null,
            billedCostCents: null,
          }) as unknown,
        }) as unknown,
      }),
    );
  });
  it('records streaming, token/cache counters and transformation reasons without prompt or signed contents', async () => {
    const create = jest.fn().mockResolvedValue({});
    const telemetry = new AiProviderTelemetry({
      aiPromptLog: { create },
    } as never);
    const warn = jest
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
    try {
      await telemetry.success({
        context: { tenantId: 'tenant', branchId: 'branch' },
        request: {
          workload: 'chat',
          promptVersion: 'test',
          modelClass: 'default',
          maxOutputTokens: 100,
          input: [
            {
              type: 'media',
              kind: 'image',
              mediaType: 'image/jpeg',
              data: 'private-base64',
            },
            { type: 'system_note', content: 'private-context', effort: 'high' },
          ],
        },
        response: {
          provider: 'anthropic',
          model: 'claude-opus-5-5',
          responseId: 'msg_1',
          requestId: 'req_1',
          text: 'private-answer',
          items: [
            {
              type: 'opaque_continuation',
              provider: 'anthropic',
              value: 'private-signature',
            },
          ],
          toolCalls: [],
          usage: {
            inputTokens: 100,
            cachedInputTokens: 60,
            cacheWriteInputTokens: 20,
            outputTokens: 40,
            thinkingTokens: 10,
          },
          streamed: true,
          diagnostics: {
            cacheMissReason: 'messages_changed',
            cacheMissedInputTokens: 12,
          },
          inputTransformations: [
            { type: 'thinking_dropped', reason: 'prefix_binding_mismatch' },
          ],
        },
        latencyMs: 125,
        costCents: 1,
        reservedCostCents: 12,
        quotaReconciled: true,
      });
      expect(create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            output: expect.objectContaining({
              reservedCostCents: 12,
              calculatedCostCents: 1,
              billedCostCents: null,
              costBasis: 'calculated_usage',
              streamed: true,
              thinkingTokens: 10,
              cachedInputTokens: 60,
              cacheWriteInputTokens: 20,
              cacheMissReason: 'messages_changed',
              cacheMissedInputTokens: 12,
              inputTransformations: [
                { type: 'thinking_dropped', reason: 'prefix_binding_mismatch' },
              ],
            }) as unknown,
          }) as unknown,
        }),
      );
      expect(JSON.stringify(create.mock.calls)).not.toContain('private-');
      expect(create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            input: expect.objectContaining({
              estimatedCurrency: 'BRL',
              usdToBrlReference: 5,
              fxReferenceVersion: 'reference-brl-5.v1',
            }) as unknown,
          }) as unknown,
        }),
      );
      expect(warn).toHaveBeenCalledWith(
        JSON.stringify({
          event: 'ai_prefix_binding_mismatch',
          provider: 'anthropic',
        }),
      );
    } finally {
      warn.mockRestore();
    }
  });
});

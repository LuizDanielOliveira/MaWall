import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import {
  AI_PRICE_TABLE_VERSION,
  AI_FX_REFERENCE_VERSION,
  USD_TO_BRL_REFERENCE,
} from '../common/ai-cost';
import { randomUUID } from 'node:crypto';
import type {
  AiProviderContext,
  AiProviderDescriptor,
  AiProviderRequest,
  AiProviderResponse,
} from './ai-provider.port';
import type { AiProviderError } from './ai-provider.errors';

@Injectable()
export class AiProviderTelemetry {
  private readonly logger = new Logger(AiProviderTelemetry.name);

  constructor(private readonly prisma: PrismaService) {}

  async success(input: {
    context: AiProviderContext;
    request: AiProviderRequest;
    response: AiProviderResponse;
    latencyMs: number;
    costCents: number;
    reservedCostCents: number;
    quotaReconciled: boolean;
  }): Promise<void> {
    const inputTransformations = input.response.inputTransformations ?? [];
    if (
      inputTransformations.some(
        (item) => item.reason === 'prefix_binding_mismatch',
      )
    ) {
      this.logger.warn(
        JSON.stringify({
          event: 'ai_prefix_binding_mismatch',
          provider: input.response.provider,
        }),
      );
    }
    await this.write({
      context: input.context,
      descriptor: {
        id: input.response.provider,
        model: input.response.model,
      },
      request: input.request,
      latencyMs: input.latencyMs,
      costCents: input.costCents,
      errorCode: null,
      output: {
        costBasis:
          input.response.usage.costUsageComplete === false
            ? 'reserved_on_missing_usage'
            : 'calculated_usage',
        reservedCostCents: input.reservedCostCents,
        calculatedCostCents:
          input.response.usage.costUsageComplete === false
            ? null
            : input.costCents,
        billedCostCents: null,
        responseId: input.response.responseId,
        requestId: input.response.requestId,
        inputTokens: input.response.usage.inputTokens,
        cachedInputTokens: input.response.usage.cachedInputTokens,
        cacheWriteInputTokens: input.response.usage.cacheWriteInputTokens,
        outputTokens: input.response.usage.outputTokens,
        thinkingTokens: input.response.usage.thinkingTokens ?? 0,
        streamed: input.response.streamed ?? false,
        inputTransformations,
        cacheMissReason: input.response.diagnostics?.cacheMissReason ?? null,
        cacheMissedInputTokens:
          input.response.diagnostics?.cacheMissedInputTokens ?? 0,
        webSearchRequests: input.response.usage.webSearchRequests ?? 0,
        webFetchRequests: input.response.usage.webFetchRequests ?? 0,
        toolCalls: input.response.toolCalls.map((call) => call.name),
        quotaReconciled: input.quotaReconciled,
      },
    });
  }

  async failure(input: {
    context: AiProviderContext;
    descriptor: AiProviderDescriptor;
    request: AiProviderRequest;
    error: AiProviderError;
    latencyMs: number;
    reservedCostCents: number;
    quotaReconciled: boolean;
  }): Promise<void> {
    await this.write({
      context: input.context,
      descriptor: input.descriptor,
      request: input.request,
      latencyMs: input.latencyMs,
      costCents: input.reservedCostCents,
      errorCode: input.error.code,
      output: {
        costBasis: 'reserved_on_failure',
        reservedCostCents: input.reservedCostCents,
        calculatedCostCents: null,
        billedCostCents: null,
        providerStatus: input.error.status,
        retryable: input.error.retryable,
        quotaReconciled: input.quotaReconciled,
      },
    });
  }

  private async write(input: {
    context: AiProviderContext;
    descriptor: Pick<AiProviderDescriptor, 'id' | 'model'>;
    request: AiProviderRequest;
    latencyMs: number;
    costCents: number;
    errorCode: string | null;
    output: Record<string, unknown>;
  }): Promise<void> {
    try {
      await this.prisma.aiPromptLog.create({
        data: {
          tenantId: input.context.tenantId,
          branchId: input.context.branchId,
          provider: input.descriptor.id,
          model: input.descriptor.model,
          promptVersion: input.request.promptVersion,
          input: {
            workload: input.request.workload,
            modelClass: input.request.modelClass,
            messageCount: input.request.input.filter(
              (item) => item.type === 'message',
            ).length,
            toolNames: (input.request.tools ?? []).map((tool) => tool.name),
            priceTableVersion: AI_PRICE_TABLE_VERSION,
            fxReferenceVersion: AI_FX_REFERENCE_VERSION,
            usdToBrlReference: USD_TO_BRL_REFERENCE,
            estimatedCurrency: 'BRL',
          },
          output: {
            ...input.output,
            attemptId: randomUUID(),
          },
          latencyMs: input.latencyMs,
          costCents: input.costCents,
          error: input.errorCode,
        },
      });
    } catch (error) {
      const errorType = error instanceof Error ? error.name : 'unknown';
      this.logger.error(
        JSON.stringify({ event: 'ai_telemetry_write_failed', errorType }),
      );
    }
  }
}

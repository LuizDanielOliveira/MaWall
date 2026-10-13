import { createHmac } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { FeatureFlagsService } from '../../feature-flags/feature-flags.service';
import { redactAiText, sanitizeAiPayload } from '../common/ai-privacy';
import {
  estimateProviderAiCostCents,
  maximumProviderAiCostCents,
  maximumWebResearchCostCents,
  webSearchCostCents,
} from '../common/ai-cost';
import { AiUsageQuotaService } from '../common/ai-usage-quota.service';
import { CostGuardService } from '../common/cost-guard.service';
import { AiProviderError, asAiProviderError } from './ai-provider.errors';
import { AI_WEB_RESEARCH_MAX_CALLS } from './ai-provider.port';
import type {
  AiJsonSchema,
  AiProviderContext,
  AiProviderId,
  AiProviderInputItem,
  AiProviderRequest,
  AiProviderResponse,
  AiStreamSink,
  AiToolDefinition,
  AiWebResearchRequest,
  AiWebResearchResponse,
} from './ai-provider.port';
import { AiProviderTelemetry } from './ai-provider.telemetry';
import { ProviderRouterService } from './provider-router.service';

@Injectable()
export class AiProviderGateway {
  private readonly logger = new Logger(AiProviderGateway.name);
  private readonly safetySecret: string | null;

  constructor(
    private readonly router: ProviderRouterService,
    private readonly quota: AiUsageQuotaService,
    private readonly costGuard: CostGuardService,
    private readonly telemetry: AiProviderTelemetry,
    private readonly featureFlags: FeatureFlagsService,
    config: ConfigService,
  ) {
    this.safetySecret =
      config.get<string>('AI_SAFETY_IDENTIFIER_SECRET') ?? null;
  }

  get enabled(): boolean {
    return this.router.enabled;
  }

  get streamingAvailable(): boolean {
    return this.router.active()?.capabilities.streaming === true;
  }

  /**
   * Admission check for consumers that may serve provider-derived cache.
   * Network calls re-check inside `run`; this method prevents a disabled
   * tenant from seeing cached LLM output while the kill switch is closed.
   */
  async assertEnabled(context: AiProviderContext): Promise<void> {
    const provider = this.router.active();
    if (!provider) {
      throw new AiProviderError('disabled', 'deterministic', false);
    }
    await this.assertTenantProviderEnabled(context, provider.id);
  }

  async run(
    context: AiProviderContext,
    request: AiProviderRequest,
    options: {
      signal?: AbortSignal;
      sink?: AiStreamSink;
      deadlineAt?: number;
    } = {},
  ): Promise<AiProviderResponse> {
    options.signal?.throwIfAborted();
    const provider = this.router.active();
    if (!provider) {
      throw new AiProviderError('disabled', 'deterministic', false);
    }
    if (request.output && !provider.capabilities.structuredOutput) {
      throw new AiProviderError('misconfigured', provider.id, false);
    }
    if ((request.tools?.length ?? 0) > 0 && !provider.capabilities.toolUse) {
      throw new AiProviderError('misconfigured', provider.id, false);
    }
    if (options.signal && !provider.capabilities.cancellation) {
      throw new AiProviderError('misconfigured', provider.id, false);
    }
    await this.assertTenantProviderEnabled(context, provider.id);
    options.signal?.throwIfAborted();
    this.assertRequest(request);
    const safetyIdentifier = this.safetyIdentifier(context, provider.id);
    const safeRequest = sanitizeRequest(request);
    const model = provider.modelFor(safeRequest.modelClass);
    const descriptor = {
      id: provider.id,
      model,
      capabilities: provider.capabilities,
    } as const;
    // Com fallback de recusa, o pior caso de UMA chamada cobra mais de uma
    // tentativa; a reserva cobre todas para o teto diario nunca estourar.
    const attempts = Math.max(
      1,
      provider.billableAttempts?.(safeRequest.modelClass) ?? 1,
    );
    const maximumCostCents =
      maximumProviderAiCostCents({
        provider: provider.id,
        model,
        requestPayload: safeRequest,
        maximumOutputTokens: safeRequest.maxOutputTokens,
      }) * attempts;
    if (
      !(await this.costGuard.withinBudget(context.tenantId, maximumCostCents))
    ) {
      throw new AiProviderError('budget_exceeded', provider.id, false);
    }
    options.signal?.throwIfAborted();
    let lease;
    try {
      lease = await this.quota.reserveCall({
        tenantId: context.tenantId,
        branchId: context.branchId,
        maximumCostCents,
      });
    } catch {
      throw new AiProviderError('quota_denied', provider.id, false);
    }

    const startedAt = Date.now();
    try {
      const invocation = {
        ...safeRequest,
        safetyIdentifier,
        signal: options.signal,
        ...(options.deadlineAt !== undefined
          ? { deadlineAt: options.deadlineAt }
          : {}),
      };
      const response =
        options.sink && provider.capabilities.streaming
          ? await provider.createResponse(invocation, options.sink)
          : await provider.createResponse(invocation);
      const actualCostCents =
        response.usage.costUsageComplete === false
          ? maximumCostCents
          : estimateProviderAiCostCents({
              provider: response.provider,
              model: response.model,
              inputTokens: response.usage.inputTokens,
              cachedInputTokens: response.usage.cachedInputTokens,
              cacheWriteInputTokens: response.usage.cacheWriteInputTokens,
              outputTokens: response.usage.outputTokens,
            });
      const quotaReconciled = await this.finalizeSuccess(
        lease,
        actualCostCents,
      );
      await this.telemetry.success({
        context,
        request: safeRequest,
        response,
        latencyMs: Date.now() - startedAt,
        costCents: actualCostCents,
        reservedCostCents: maximumCostCents,
        quotaReconciled,
      });
      return response;
    } catch (error) {
      const normalized = asAiProviderError(error, provider.id);
      const quotaReconciled = await this.finalizeFailure(lease);
      await this.telemetry.failure({
        context,
        descriptor,
        request: safeRequest,
        error: normalized,
        latencyMs: Date.now() - startedAt,
        reservedCostCents: maximumCostCents,
        quotaReconciled,
      });
      throw normalized;
    }
  }

  /** A pesquisa na web pode ser oferecida nesta instalacao? */
  get webResearchAvailable(): boolean {
    const provider = this.router.active();
    return Boolean(
      provider?.capabilities.webResearch &&
      typeof provider.research === 'function',
    );
  }

  /**
   * Pesquisa na web: mesmo interruptor por conta, mesma reserva de custo e
   * cota, mesma telemetria do `run`. O custo das buscas entra na conta junto
   * com os tokens.
   */
  async research(
    context: AiProviderContext,
    request: AiWebResearchRequest,
    options: { signal?: AbortSignal; onReading?: (url: string) => void } = {},
  ): Promise<AiWebResearchResponse> {
    options.signal?.throwIfAborted();
    const provider = this.router.active();
    if (!provider) {
      throw new AiProviderError('disabled', 'deterministic', false);
    }
    if (!provider.capabilities.webResearch || !provider.research) {
      throw new AiProviderError('misconfigured', provider.id, false);
    }
    await this.assertTenantProviderEnabled(context, provider.id);
    options.signal?.throwIfAborted();
    if (
      !Number.isInteger(request.maxSearches) ||
      request.maxSearches < 1 ||
      request.maxSearches > 5 ||
      (request.maxFetches !== undefined &&
        (!Number.isInteger(request.maxFetches) ||
          request.maxFetches < 0 ||
          request.maxFetches > 5)) ||
      !Number.isInteger(request.maxOutputTokens) ||
      request.maxOutputTokens < 1 ||
      request.maxOutputTokens > 32_000 ||
      !request.query.trim()
    ) {
      throw new AiProviderError('misconfigured', 'deterministic', false);
    }
    const safetyIdentifier = this.safetyIdentifier(context, provider.id);
    const safeRequest: AiWebResearchRequest = {
      ...request,
      instructions: redactAiText(request.instructions),
      query: redactAiText(request.query),
    };
    const model = provider.modelFor(safeRequest.modelClass);
    const descriptor = {
      id: provider.id,
      model,
      capabilities: provider.capabilities,
    } as const;
    const telemetryRequest = webResearchTelemetryRequest(safeRequest);
    const attempts = Math.max(
      1,
      provider.billableAttempts?.(safeRequest.modelClass) ?? 1,
    );
    // O pior caso de UMA chamada, vezes as tentativas do SDK, vezes as
    // chamadas que uma pesquisa pode fazer (a primeira e a retomada).
    const maximumCostCents =
      maximumWebResearchCostCents({
        provider: provider.id,
        model,
        requestPayload: safeRequest,
        maximumOutputTokens: safeRequest.maxOutputTokens,
        maxSearches: safeRequest.maxSearches,
        maxFetches: safeRequest.maxFetches,
      }) *
      attempts *
      AI_WEB_RESEARCH_MAX_CALLS;
    if (
      !(await this.costGuard.withinBudget(context.tenantId, maximumCostCents))
    ) {
      throw new AiProviderError('budget_exceeded', provider.id, false);
    }
    options.signal?.throwIfAborted();
    let lease;
    try {
      lease = await this.quota.reserveCall({
        tenantId: context.tenantId,
        branchId: context.branchId,
        maximumCostCents,
      });
    } catch {
      throw new AiProviderError('quota_denied', provider.id, false);
    }

    const startedAt = Date.now();
    try {
      const response = await provider.research({
        ...safeRequest,
        safetyIdentifier,
        signal: options.signal,
        onReading: options.onReading,
      });
      const actualCostCents =
        response.usage.costUsageComplete === false
          ? maximumCostCents
          : estimateProviderAiCostCents({
              provider: response.provider,
              model: response.model,
              inputTokens: response.usage.inputTokens,
              cachedInputTokens: response.usage.cachedInputTokens,
              cacheWriteInputTokens: response.usage.cacheWriteInputTokens,
              outputTokens: response.usage.outputTokens,
            }) + webSearchCostCents(response.usage.webSearchRequests ?? 0);
      const quotaReconciled = await this.finalizeSuccess(
        lease,
        actualCostCents,
      );
      await this.telemetry.success({
        context,
        request: telemetryRequest,
        response: {
          provider: response.provider,
          model: response.model,
          responseId: response.responseId,
          requestId: response.requestId,
          text: '',
          items: [],
          toolCalls: [],
          usage: response.usage,
        },
        latencyMs: Date.now() - startedAt,
        costCents: actualCostCents,
        reservedCostCents: maximumCostCents,
        quotaReconciled,
      });
      return response;
    } catch (error) {
      const normalized = asAiProviderError(error, provider.id);
      const quotaReconciled = await this.finalizeFailure(lease);
      await this.telemetry.failure({
        context,
        descriptor,
        request: telemetryRequest,
        error: normalized,
        latencyMs: Date.now() - startedAt,
        reservedCostCents: maximumCostCents,
        quotaReconciled,
      });
      throw normalized;
    }
  }

  private async assertTenantProviderEnabled(
    context: AiProviderContext,
    provider: AiProviderId,
  ): Promise<void> {
    // The tenant kill switch governs EVERY network provider and is re-read
    // for every invocation, before cost estimation, quota reservation or
    // provider network access. Until 2026-10-09 it governed only OpenAI and
    // the Anthropic path skipped it entirely.
    let enabled: boolean;
    try {
      enabled = await this.featureFlags.isEnabled(
        context.tenantId,
        'AI_LLM_ENABLED',
      );
    } catch (error) {
      const errorType = error instanceof Error ? error.name : 'unknown';
      this.logger.error(
        JSON.stringify({ event: 'ai_provider_flag_read_failed', errorType }),
      );
      throw new AiProviderError('disabled', provider, false);
    }
    if (!enabled) {
      this.logger.warn(
        JSON.stringify({ event: 'ai_provider_flag_disabled', provider }),
      );
      throw new AiProviderError('disabled', provider, false);
    }
  }

  /**
   * Non-identifying subject for the provider's abuse detection (OpenAI
   * `safety_identifier`, Anthropic `metadata.user_id`). Required for OpenAI;
   * for Claude it is sent only when the secret is configured.
   */
  private safetyIdentifier(
    context: AiProviderContext,
    provider: AiProviderId,
  ): string {
    if (!this.safetySecret) {
      if (provider === 'openai') {
        throw new AiProviderError('misconfigured', provider, false);
      }
      return '';
    }
    return createHmac('sha256', this.safetySecret)
      .update(
        `${context.tenantId}:${context.subjectId ?? `branch:${context.branchId}`}`,
      )
      .digest('hex');
  }

  private assertRequest(request: AiProviderRequest): void {
    if (
      !Number.isInteger(request.maxOutputTokens) ||
      request.maxOutputTokens < 1 ||
      request.maxOutputTokens > 128_000
    ) {
      throw new AiProviderError('misconfigured', 'deterministic', false);
    }
    const seen = new Set<string>();
    for (const tool of request.tools ?? []) {
      if (seen.has(tool.name)) {
        throw new AiProviderError('invalid_tool', 'deterministic', false);
      }
      seen.add(tool.name);
      assertStrictTool(tool);
    }
    if (request.output) assertStrictSchema(request.output.schema);
  }

  private async finalizeSuccess(
    lease: Parameters<AiUsageQuotaService['finalizeCall']>[0],
    costCents: number,
  ): Promise<boolean> {
    try {
      await this.quota.finalizeCall(lease, costCents);
      return true;
    } catch (error) {
      this.logQuotaFailure(error);
      return false;
    }
  }

  private async finalizeFailure(
    lease: Parameters<AiUsageQuotaService['finalizeFailedCall']>[0],
  ): Promise<boolean> {
    try {
      await this.quota.finalizeFailedCall(lease);
      return true;
    } catch (error) {
      this.logQuotaFailure(error);
      return false;
    }
  }

  private logQuotaFailure(error: unknown): void {
    const errorType = error instanceof Error ? error.name : 'unknown';
    this.logger.error(
      JSON.stringify({ event: 'ai_quota_finalize_failed', errorType }),
    );
  }
}

/**
 * A telemetria grava o formato do pedido (carga, versao do prompt, nomes de
 * ferramenta), nunca o texto. A pesquisa entra com a ferramenta `web_search`.
 */
function webResearchTelemetryRequest(
  request: AiWebResearchRequest,
): AiProviderRequest {
  return {
    workload: request.workload,
    promptVersion: request.promptVersion,
    modelClass: request.modelClass,
    input: [{ type: 'message', role: 'user', content: '' }],
    tools: [
      {
        name: 'web_search',
        description: '',
        parameters: {
          type: 'object',
          properties: {},
          required: [],
          additionalProperties: false,
        },
        strict: true,
      },
    ],
    maxOutputTokens: request.maxOutputTokens,
    reasoningEffort: request.reasoningEffort,
  };
}

function sanitizeRequest(request: AiProviderRequest): AiProviderRequest {
  return {
    ...request,
    instructions: request.instructions
      ? redactAiText(request.instructions)
      : undefined,
    contextInstructions: request.contextInstructions
      ? sanitizeContextInstructions(request.contextInstructions)
      : undefined,
    input: request.input.map(sanitizeInputItem),
  };
}

/**
 * O contexto mistura texto e uma linha de JSON (o retrato ao vivo). O texto
 * passa pela redacao de sempre; a linha de JSON passa como dado estruturado,
 * igual ao resultado de ferramenta: senao um valor em centavos com oito
 * digitos virava "[telefone removido]" e o modelo perdia o numero.
 */
function sanitizeContextInstructions(text: string): string {
  return text
    .split('\n')
    .map((line) => {
      const trimmed = line.trim();
      if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
        try {
          return JSON.stringify(sanitizeAiPayload(JSON.parse(trimmed)));
        } catch {
          // Nao era JSON: segue como texto.
        }
      }
      return redactAiText(line);
    })
    .join('\n');
}

function sanitizeInputItem(item: AiProviderInputItem): AiProviderInputItem {
  if (item.type === 'media') return item;
  if (item.type === 'system_note') {
    return { ...item, content: sanitizeContextInstructions(item.content) };
  }
  if (item.type === 'message') {
    return { ...item, content: redactAiText(item.content) };
  }
  if (item.type === 'tool_result') {
    // O escopo de catalogo so solta a regra do rotulo "Nome" (prato nao e
    // pessoa); e-mail, telefone, documento e endereco caem do mesmo jeito.
    const scope = item.privacyScope === 'catalog' ? 'catalog' : 'default';
    let output: string;
    try {
      output = JSON.stringify(
        sanitizeAiPayload(JSON.parse(item.output), scope),
      );
    } catch {
      output = redactAiText(item.output, scope);
    }
    return { ...item, output };
  }
  if (item.type === 'tool_call') {
    return {
      ...item,
      arguments: sanitizeAiPayload(item.arguments) as Record<string, unknown>,
    };
  }
  // Encrypted continuation is provider-produced, ephemeral and never logged.
  return item;
}

function assertStrictTool(tool: AiToolDefinition): void {
  if (
    typeof tool.strict !== 'boolean' ||
    !/^[A-Za-z0-9_-]{1,64}$/.test(tool.name)
  ) {
    throw new AiProviderError('invalid_tool', 'deterministic', false);
  }
  assertStrictSchema(tool.parameters);
}

function assertStrictSchema(schema: AiJsonSchema): void {
  const types = Array.isArray(schema.type) ? schema.type : [schema.type];
  if (types.includes('object')) {
    const properties = schema.properties ?? {};
    const required = new Set(schema.required ?? []);
    if (
      schema.additionalProperties !== false ||
      Object.keys(properties).some((key) => !required.has(key))
    ) {
      throw new AiProviderError('invalid_tool', 'deterministic', false);
    }
    Object.values(properties).forEach(assertStrictSchema);
  }
  if (types.includes('array')) {
    if (!schema.items) {
      throw new AiProviderError('invalid_tool', 'deterministic', false);
    }
    assertStrictSchema(schema.items);
  }
}

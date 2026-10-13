import Anthropic from '@anthropic-ai/sdk';
import {
  estimateProviderAiCostCents,
  maximumProviderAiCostCents,
  maximumWebResearchCostCents,
  webSearchCostCents,
} from '../common/ai-cost';
import {
  AnthropicMessagesAdapter,
  CLAUDE_MODELS,
} from '../providers/anthropic/anthropic-messages.adapter';
import { AiProviderError } from '../providers/ai-provider.errors';
import type {
  AiProviderInvocation,
  AiProviderResponse,
  AiStreamSink,
  AiWebResearchInvocation,
  AiWebResearchResponse,
} from '../providers/ai-provider.port';
import { AI_WEB_RESEARCH_MAX_CALLS } from '../providers/ai-provider.port';

/**
 * Infra dos testes AO VIVO do Claude (`ai:claude:smoke`, `ai:claude:eval`).
 *
 * Eles chamam a API de verdade com a chave de quem roda, entao: nao rodam sem
 * `ANTHROPIC_API_KEY`, nunca rodam no CI, e param ANTES de uma chamada cujo
 * pior caso passaria do teto `AI_LIVE_MAX_COST_CENTS` (padrao R$ 5,00). O
 * adaptador e o MESMO da producao — o que passa aqui e o que vai ao ar.
 */

export const DEFAULT_LIVE_COST_CAP_CENTS = 500;

type Env = Readonly<Record<string, string | undefined>>;

export function liveClaudeAdapter(env: Env = process.env) {
  if (!env.ANTHROPIC_API_KEY) {
    throw new Error(
      'Defina ANTHROPIC_API_KEY (chave do Claude Console) para rodar o teste ao vivo.',
    );
  }
  for (const name of [
    'ANTHROPIC_DEFAULT_MODEL',
    'ANTHROPIC_COMPLEX_MODEL',
    'ANTHROPIC_FAST_MODEL',
    'AI_CHAT_SUMMARY_MODEL',
  ]) {
    const value = env[name];
    if (value && !(CLAUDE_MODELS as readonly string[]).includes(value)) {
      throw new Error(
        `${name}=${value} nao esta em ${CLAUDE_MODELS.join(', ')}`,
      );
    }
  }
  const numeric: Record<string, number> = {
    ANTHROPIC_TIMEOUT_MS: Number(env.ANTHROPIC_TIMEOUT_MS ?? 30_000),
    ANTHROPIC_MAX_RETRIES: Number(env.ANTHROPIC_MAX_RETRIES ?? 1),
  };
  const config = {
    get: <T>(key: string, fallback?: T): T | undefined => {
      if (key in numeric) return numeric[key] as T;
      const value = env[key];
      return value === undefined || value === '' ? fallback : (value as T);
    },
  };
  return new AnthropicMessagesAdapter(config as never);
}

export interface LiveCall {
  label: string;
  response: AiProviderResponse | null;
  error: AiProviderError | null;
  latencyMs: number;
  costCents: number;
}

export interface LiveResearchCall extends LiveCall {
  researchResponse: AiWebResearchResponse | null;
}

export class LiveCostMeter {
  private spent = 0;
  readonly calls: LiveCall[] = [];

  constructor(
    private readonly adapter: AnthropicMessagesAdapter,
    readonly capCents: number,
  ) {}

  get spentCents(): number {
    return this.spent;
  }

  async call(
    label: string,
    invocation: AiProviderInvocation,
    options: { sink?: AiStreamSink; adapter?: AnthropicMessagesAdapter } = {},
  ): Promise<LiveCall> {
    const adapter = options.adapter ?? this.adapter;
    const model = adapter.modelFor(invocation.modelClass);
    const worstCase =
      maximumProviderAiCostCents({
        provider: 'anthropic',
        model,
        requestPayload: invocation,
        maximumOutputTokens: invocation.maxOutputTokens,
      }) * adapter.billableAttempts(invocation.modelClass);
    if (this.spent + worstCase > this.capCents) {
      throw new Error(
        `Teto do teste ao vivo: ${label} poderia custar ate ${worstCase} centavos ` +
          `e ja foram ${this.spent} de ${this.capCents}. Aumente AI_LIVE_MAX_COST_CENTS.`,
      );
    }
    const startedAt = Date.now();
    let response: AiProviderResponse | null = null;
    let error: AiProviderError | null = null;
    try {
      response = await adapter.createResponse(invocation, options.sink);
    } catch (caught) {
      error =
        caught instanceof AiProviderError
          ? caught
          : new AiProviderError('upstream_failure', 'anthropic', true);
    }
    const latencyMs = Date.now() - startedAt;
    // Falha antes da resposta: conta o pior caso, que e o que a API pode ter
    // cobrado sem nos dizer.
    const costCents = response
      ? estimateProviderAiCostCents({
          provider: 'anthropic',
          model: response.model,
          inputTokens: response.usage.inputTokens,
          cachedInputTokens: response.usage.cachedInputTokens,
          cacheWriteInputTokens: response.usage.cacheWriteInputTokens,
          outputTokens: response.usage.outputTokens,
        })
      : worstCase;
    this.spent += costCents;
    const call = { label, response, error, latencyMs, costCents };
    this.calls.push(call);
    return call;
  }

  async research(
    label: string,
    invocation: AiWebResearchInvocation,
  ): Promise<LiveResearchCall> {
    const model = this.adapter.modelFor(invocation.modelClass);
    const worstCase =
      maximumWebResearchCostCents({
        provider: 'anthropic',
        model,
        requestPayload: invocation,
        maximumOutputTokens: invocation.maxOutputTokens,
        maxSearches: invocation.maxSearches,
        maxFetches: invocation.maxFetches,
      }) *
      this.adapter.billableAttempts(invocation.modelClass) *
      AI_WEB_RESEARCH_MAX_CALLS;
    if (this.spent + worstCase > this.capCents) {
      throw new Error(
        `Teto do teste ao vivo: ${label} poderia custar ate ${worstCase} centavos e ja foram ${this.spent} de ${this.capCents}. Aumente AI_LIVE_MAX_COST_CENTS.`,
      );
    }
    const startedAt = Date.now();
    let researchResponse: AiWebResearchResponse | null = null;
    let error: AiProviderError | null = null;
    try {
      researchResponse = await this.adapter.research(invocation);
    } catch (caught) {
      error =
        caught instanceof AiProviderError
          ? caught
          : new AiProviderError('upstream_failure', 'anthropic', true);
    }
    const costCents = researchResponse
      ? estimateProviderAiCostCents({
          provider: 'anthropic',
          model: researchResponse.model,
          ...researchResponse.usage,
        }) + webSearchCostCents(researchResponse.usage.webSearchRequests ?? 0)
      : worstCase;
    this.spent += costCents;
    const response = researchResponse
      ? { ...researchResponse, items: [], toolCalls: [] }
      : null;
    const call = {
      label,
      response,
      researchResponse,
      error,
      latencyMs: Date.now() - startedAt,
      costCents,
    };
    this.calls.push(call);
    return call;
  }
}

export interface LiveModelCapability {
  id: string;
  allowedFallbackModels: string[] | null;
  structuredOutput: boolean | null;
  adaptiveThinking: boolean | null;
  imageInput: boolean | null;
  pdfInput: boolean | null;
}

/** Models metadata is read-only and unbilled; it cannot certify per-message betas. */
export async function liveModelCatalog(
  env: Env = process.env,
  suppliedClient?: Anthropic,
): Promise<LiveModelCapability[]> {
  if (!env.ANTHROPIC_API_KEY)
    throw new Error(
      'Defina ANTHROPIC_API_KEY para consultar as capacidades dos modelos.',
    );
  const client =
    suppliedClient ??
    new Anthropic({
      apiKey: env.ANTHROPIC_API_KEY,
      timeout: 15_000,
      maxRetries: 0,
    });
  const models: LiveModelCapability[] = [];
  for await (const model of client.beta.models.list(
    { betas: ['server-side-fallback-2026-06-01'] },
    { signal: AbortSignal.timeout(15_000) },
  )) {
    models.push({
      id: model.id,
      allowedFallbackModels: model.allowed_fallback_models,
      structuredOutput:
        model.capabilities?.structured_outputs.supported ?? null,
      adaptiveThinking:
        model.capabilities?.thinking.types.adaptive.supported ?? null,
      imageInput: model.capabilities?.image_input.supported ?? null,
      pdfInput: model.capabilities?.pdf_input.supported ?? null,
    });
  }
  return models;
}

export function liveCostCap(env: Env = process.env): number {
  const raw = env.AI_LIVE_MAX_COST_CENTS;
  const value = raw === undefined || raw === '' ? NaN : Number(raw);
  return Number.isInteger(value) && value > 0
    ? value
    : DEFAULT_LIVE_COST_CAP_CENTS;
}

export function brl(cents: number): string {
  return `R$ ${(cents / 100).toFixed(2).replace('.', ',')}`;
}

export function describeFailure(call: LiveCall): string {
  if (!call.error) return '';
  const status = call.error.status ? ` HTTP ${call.error.status}` : '';
  // A mensagem da API (ex.: header beta nao habilitado para a conta) e o que
  // diz o que mudar; ela nao carrega conteudo do pedido.
  const cause: unknown = call.error.cause;
  const detail =
    cause instanceof Error ? ` — ${cause.message.slice(0, 300)}` : '';
  return `${call.error.code}${status}${detail}`;
}

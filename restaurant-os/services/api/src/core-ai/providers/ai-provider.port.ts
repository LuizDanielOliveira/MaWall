export type AiProviderId = 'openai' | 'anthropic';

export type AiModelClass = 'default' | 'fast' | 'complex' | 'summary';

export type AiWorkload = 'briefing' | 'chat' | 'daily';

export type AiReasoningEffort =
  'none' | 'low' | 'medium' | 'high' | 'xhigh' | 'max';

export interface AiProviderContext {
  tenantId: string;
  branchId: string;
  /**
   * Stable server-owned subject when one exists. It is never sent directly to
   * a provider; the gateway derives a non-identifying safety identifier.
   */
  subjectId?: string;
}

export interface AiTextMessage {
  type: 'message';
  role: 'user' | 'assistant';
  content: string;
  /** Explicit stable prefix breakpoint; at most two in addition to system/top. */
  cacheControl?: 'ephemeral';
}

export interface AiSystemNote {
  type: 'system_note';
  content: string;
  effort?: AiReasoningEffort;
}

/** Validated, ephemeral bytes. Never redact or log the base64 payload. */
export interface AiMediaItem {
  type: 'media';
  kind: 'image' | 'pdf';
  mediaType: 'image/jpeg' | 'image/png' | 'image/webp' | 'application/pdf';
  data: string;
  /** Validated from PDF bytes on the server, never trusted from a client. */
  pageCount?: number;
}

/** Raw provider deltas are private to the claim validator, never UI events. */
export interface AiStreamSink {
  text: (delta: string) => void;
  toolUse?: (event: { id: string; name: string }) => void;
  fallback?: () => void;
}

export interface AiToolCallItem {
  type: 'tool_call';
  callId: string;
  name: string;
  arguments: Record<string, unknown>;
}

export interface AiToolResultItem {
  type: 'tool_result';
  callId: string;
  name: string;
  output: string;
  /**
   * Escopo da redacao de privacidade que o gateway reaplica. `catalog` e o
   * dado estruturado de cardapio e estoque (ver `AiPrivacyScope`); so o
   * servidor marca, nunca o modelo. Ausente vale `default`.
   */
  privacyScope?: 'default' | 'catalog';
}

/**
 * Provider state that must be replayed inside one stateless tool loop (for
 * example encrypted reasoning from Responses API with store=false). Domain
 * services only pass this value back to the same adapter and never persist or
 * inspect it.
 */
export interface AiOpaqueContinuationItem {
  type: 'opaque_continuation';
  provider: AiProviderId;
  value: unknown;
}

export type AiProviderInputItem =
  | AiTextMessage
  | AiSystemNote
  | AiMediaItem
  | AiToolCallItem
  | AiToolResultItem
  | AiOpaqueContinuationItem;

export interface AiJsonSchema {
  type: string | readonly string[];
  properties?: Readonly<Record<string, AiJsonSchema>>;
  required?: readonly string[];
  additionalProperties?: boolean;
  items?: AiJsonSchema;
  enum?: readonly (string | number | boolean | null)[];
  description?: string;
  [key: string]: unknown;
}

export interface AiToolDefinition {
  name: string;
  description: string;
  parameters: AiJsonSchema;
  strict: boolean;
}

export interface AiStructuredOutput {
  name: string;
  description?: string;
  schema: AiJsonSchema;
  strict: true;
}

export interface AiProviderRequest {
  workload: AiWorkload;
  promptVersion: string;
  modelClass: AiModelClass;
  instructions?: string;
  /**
   * Contexto desta chamada (data, conta, modo da Sinapse, retrato ao vivo).
   * Vai DEPOIS de `instructions` e fora do cache delas: as instrucoes fixas
   * sao iguais para todo mundo e ficam em cache; este muda a cada pergunta.
   * Uma linha que e um objeto JSON e sanitizada como dado estruturado.
   */
  contextInstructions?: string;
  input: readonly AiProviderInputItem[];
  tools?: readonly AiToolDefinition[];
  toolChoice?: 'auto' | 'none';
  maxOutputTokens: number;
  reasoningEffort?: AiReasoningEffort;
  /** Previous response in this conversation, for cache diagnostics only. */
  previousResponseId?: string | null;
  output?: AiStructuredOutput;
}

export interface AiProviderUsage {
  /** False when required billable counters are absent or invalid. Keep the reservation. */
  costUsageComplete?: boolean;
  /** Entrada inteira, inclusive o que veio do cache e o que foi escrito nele. */
  inputTokens: number;
  cachedInputTokens: number;
  /** Parte da entrada gravada no cache nesta chamada (cobrada com premio). */
  cacheWriteInputTokens: number;
  outputTokens: number;
  thinkingTokens?: number;
  /** Buscas na web cobradas a parte (pesquisa externa da Sinapse). */
  webSearchRequests?: number;
  webFetchRequests?: number;
}

export interface AiProviderResponse {
  provider: AiProviderId;
  model: string;
  responseId: string;
  requestId: string | null;
  text: string;
  items: readonly AiProviderInputItem[];
  toolCalls: readonly AiToolCallItem[];
  usage: AiProviderUsage;
  streamed?: boolean;
  diagnostics?: {
    cacheMissReason: string | null;
    cacheMissedInputTokens: number;
  };
  /** Types/reasons only; never provider text, paths or signed blocks. */
  inputTransformations?: readonly { type: string; reason: string }[];
}

export interface AiProviderInvocation extends AiProviderRequest {
  safetyIdentifier: string;
  signal?: AbortSignal;
  /** Absolute deadline covering headers AND the entire response body. */
  deadlineAt?: number;
}

export interface AiProviderCapabilities {
  toolUse: boolean;
  structuredOutput: boolean;
  cancellation: boolean;
  /** Pesquisa na web com fontes citadas, feita do lado do provedor. */
  webResearch?: boolean;
  streaming?: boolean;
}

/**
 * Uma pergunta para a internet, feita numa chamada separada do laco do chat:
 * o provedor busca, le e responde em texto com CITACOES. O laco do chat so
 * recebe o texto e os trechos citados, nunca o conteudo bruto das paginas.
 */
export interface AiWebResearchRequest {
  workload: AiWorkload;
  promptVersion: string;
  modelClass: AiModelClass;
  instructions: string;
  query: string;
  maxSearches: number;
  maxFetches?: number;
  blockedDomains?: readonly string[];
  /** URLs pasted by the user, validated on the server before research. */
  userUrls?: readonly string[];
  maxOutputTokens: number;
  reasoningEffort?: AiReasoningEffort;
  /**
   * Regiao aproximada para resultados locais. Cidade e estado sao os da
   * FILIAL (decisao do dono de 12/10/2026, `branch-region.ts`), nunca o
   * endereco e nunca a cidade de uma pessoa.
   */
  location?: Readonly<{
    country?: string;
    timezone?: string;
    city?: string;
    region?: string;
  }> | null;
}

/**
 * Uma pesquisa faz no maximo esta quantidade de chamadas ao provedor: a
 * primeira e uma retomada de turno pausado. A reserva de custo do gateway
 * cobre exatamente isso, entao o gasto real nunca passa do reservado.
 */
export const AI_WEB_RESEARCH_MAX_CALLS = 2;

export interface AiWebResearchInvocation extends AiWebResearchRequest {
  /** Observed server web_fetch invocations; never sent to the provider. */
  onReading?: (url: string) => void;
  safetyIdentifier: string;
  signal?: AbortSignal;
}

export interface AiWebCitation {
  url: string;
  title: string | null;
  /** Trecho literal da pagina que sustenta a frase citada. */
  citedText: string;
}

export interface AiWebSearchResultSummary {
  url: string;
  title: string;
  pageAge: string | null;
}

export interface AiWebResearchResponse {
  provider: AiProviderId;
  model: string;
  responseId: string;
  requestId: string | null;
  text: string;
  citations: readonly AiWebCitation[];
  results: readonly AiWebSearchResultSummary[];
  searches: readonly string[];
  searchErrors: readonly string[];
  fetchErrors?: readonly string[];
  fetches?: readonly string[];
  usage: AiProviderUsage;
}

export interface AiProviderDescriptor {
  id: AiProviderId;
  model: string;
  capabilities: AiProviderCapabilities;
}

/** Network-only provider boundary. Quota, privacy and telemetry live above it. */
export interface AiProviderPort {
  readonly id: AiProviderId;
  readonly enabled: boolean;
  readonly capabilities: AiProviderCapabilities;
  modelFor(modelClass: AiModelClass): string;
  /**
   * Tentativas cobraveis no pior caso de UMA chamada (ex.: recusa refeita pelo
   * fallback do servidor). Ausente significa uma.
   */
  billableAttempts?(modelClass: AiModelClass): number;
  createResponse(
    input: AiProviderInvocation,
    sink?: AiStreamSink,
  ): Promise<AiProviderResponse>;
  /** So existe quando `capabilities.webResearch` e verdadeiro. */
  research?(input: AiWebResearchInvocation): Promise<AiWebResearchResponse>;
}

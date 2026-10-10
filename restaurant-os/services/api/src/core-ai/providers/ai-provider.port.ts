export type AiProviderId = 'openai' | 'anthropic';

export type AiModelClass = 'default' | 'fast' | 'complex';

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
  AiTextMessage | AiToolCallItem | AiToolResultItem | AiOpaqueContinuationItem;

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
  strict: true;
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
  input: readonly AiProviderInputItem[];
  tools?: readonly AiToolDefinition[];
  toolChoice?: 'auto' | 'none';
  maxOutputTokens: number;
  reasoningEffort?: AiReasoningEffort;
  output?: AiStructuredOutput;
}

export interface AiProviderUsage {
  /** Entrada inteira, inclusive o que veio do cache e o que foi escrito nele. */
  inputTokens: number;
  cachedInputTokens: number;
  /** Parte da entrada gravada no cache nesta chamada (cobrada com premio). */
  cacheWriteInputTokens: number;
  outputTokens: number;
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
}

export interface AiProviderInvocation extends AiProviderRequest {
  safetyIdentifier: string;
  signal?: AbortSignal;
}

export interface AiProviderCapabilities {
  toolUse: boolean;
  structuredOutput: boolean;
  cancellation: boolean;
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
  createResponse(input: AiProviderInvocation): Promise<AiProviderResponse>;
}

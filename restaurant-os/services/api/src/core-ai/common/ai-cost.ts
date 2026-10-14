import type { AiProviderId } from '../providers/ai-provider.port';

export const USD_TO_BRL_REFERENCE = 5;
/** Budget reference only; not the settled FX rate on a provider invoice. */
export const AI_FX_REFERENCE_VERSION = 'reference-brl-5.v1';

/**
 * Prices verified against official provider pages: OpenAI on 2026-08-09,
 * Anthropic on 2026-10-09.
 */
export const AI_PRICE_TABLE_VERSION = '2026-10-09';

interface TokenPrice {
  inputUsdPerMillion: number;
  cachedInputUsdPerMillion: number;
  /** Premio de escrita no cache (Anthropic: 1,25x a entrada no TTL de 5 min). */
  cacheWriteInputUsdPerMillion: number;
  outputUsdPerMillion: number;
  longContext?: {
    thresholdInputTokens: number;
    input: number;
    output: number;
  };
}

const OPENAI_LONG_CONTEXT = {
  thresholdInputTokens: 272_000,
  input: 2,
  output: 1.5,
} as const;

const PRICE_TABLE: Readonly<Record<string, TokenPrice>> = {
  'openai:gpt-5.6-sol': {
    inputUsdPerMillion: 5,
    cachedInputUsdPerMillion: 0.5,
    cacheWriteInputUsdPerMillion: 5,
    outputUsdPerMillion: 30,
    longContext: OPENAI_LONG_CONTEXT,
  },
  'openai:gpt-5.6-terra': {
    inputUsdPerMillion: 2,
    cachedInputUsdPerMillion: 0.2,
    cacheWriteInputUsdPerMillion: 2,
    outputUsdPerMillion: 12,
    longContext: OPENAI_LONG_CONTEXT,
  },
  'openai:gpt-5.6-luna': {
    inputUsdPerMillion: 0.2,
    cachedInputUsdPerMillion: 0.02,
    cacheWriteInputUsdPerMillion: 0.2,
    outputUsdPerMillion: 1.2,
    longContext: OPENAI_LONG_CONTEXT,
  },
  'anthropic:claude-opus-5-5': {
    inputUsdPerMillion: 4,
    cachedInputUsdPerMillion: 0.2,
    cacheWriteInputUsdPerMillion: 5,
    outputUsdPerMillion: 20,
  },
  'anthropic:claude-sonnet-5-5': {
    inputUsdPerMillion: 2,
    cachedInputUsdPerMillion: 0.2,
    cacheWriteInputUsdPerMillion: 2.5,
    outputUsdPerMillion: 10,
  },
  // A tabela publica nao traz a leitura de cache do Haiku 5.5: conta-se pelo
  // preco cheio da entrada, que nunca subestima. Acima de 100K tokens de
  // entrada o preco por token sobe 5x (US$ 0,50 / US$ 2,50).
  'anthropic:claude-haiku-5-5': {
    inputUsdPerMillion: 0.1,
    cachedInputUsdPerMillion: 0.1,
    cacheWriteInputUsdPerMillion: 0.125,
    outputUsdPerMillion: 0.5,
    longContext: { thresholdInputTokens: 100_000, input: 5, output: 5 },
  },
  // Destinos possiveis do fallback de recusa: quem responde vem em
  // `response.model` e precisa de preco revisado, nao do valor desconhecido.
  'anthropic:claude-opus-5': {
    inputUsdPerMillion: 5,
    cachedInputUsdPerMillion: 0.5,
    cacheWriteInputUsdPerMillion: 6.25,
    outputUsdPerMillion: 25,
  },
  'anthropic:claude-opus-4-8': {
    inputUsdPerMillion: 5,
    cachedInputUsdPerMillion: 0.5,
    cacheWriteInputUsdPerMillion: 6.25,
    outputUsdPerMillion: 25,
  },
};

// Unknown model names are intentionally expensive so a new model cannot bypass
// reservation limits merely because its price was not reviewed yet.
const CONSERVATIVE_UNKNOWN_PRICE: TokenPrice = {
  inputUsdPerMillion: 10,
  cachedInputUsdPerMillion: 10,
  cacheWriteInputUsdPerMillion: 12.5,
  outputUsdPerMillion: 60,
  longContext: OPENAI_LONG_CONTEXT,
};

export interface AiTokenUsageCostInput {
  provider: AiProviderId;
  model: string;
  /** Entrada inteira, inclusive leitura e escrita de cache. */
  inputTokens: number;
  cachedInputTokens?: number;
  cacheWriteInputTokens?: number;
  outputTokens: number;
}

export function estimateProviderAiCostCents(
  usage: AiTokenUsageCostInput,
): number {
  const input = nonNegativeInteger(usage.inputTokens);
  const cached = Math.min(
    input,
    nonNegativeInteger(usage.cachedInputTokens ?? 0),
  );
  const written = Math.min(
    input - cached,
    nonNegativeInteger(usage.cacheWriteInputTokens ?? 0),
  );
  const uncached = input - cached - written;
  const output = nonNegativeInteger(usage.outputTokens);
  if (input === 0 && output === 0) return 0;

  const price = resolvePrice(usage.provider, usage.model);
  const longContext =
    price.longContext !== undefined &&
    input > price.longContext.thresholdInputTokens;
  const inputMultiplier = longContext ? (price.longContext?.input ?? 1) : 1;
  const outputMultiplier = longContext ? (price.longContext?.output ?? 1) : 1;
  const usd =
    ((uncached * price.inputUsdPerMillion +
      cached * price.cachedInputUsdPerMillion +
      written * price.cacheWriteInputUsdPerMillion) /
      1_000_000) *
      inputMultiplier +
    (output / 1_000_000) * price.outputUsdPerMillion * outputMultiplier;
  return Math.max(1, Math.ceil(usd * USD_TO_BRL_REFERENCE * 100));
}

export function maximumProviderAiCostCents(input: {
  provider: AiProviderId;
  model: string;
  requestPayload: unknown;
  maximumOutputTokens: number;
}): number {
  const maximumInputTokens = maximumProviderInputTokens(input.requestPayload);
  // The reservation assumes every input token is written to the cache: the
  // most expensive way the provider can bill this input.
  return estimateProviderAiCostCents({
    provider: input.provider,
    model: input.model,
    inputTokens: maximumInputTokens,
    cachedInputTokens: 0,
    cacheWriteInputTokens: maximumInputTokens,
    outputTokens: input.maximumOutputTokens,
  });
}

/**
 * Pesquisa na web da Sinapse: a Anthropic cobra US$ 10 a cada 1.000 buscas,
 * alem dos tokens (o filtro dinamico da versao 20260209 nao cobra o codigo que
 * roda para filtrar). Cada busca tambem traz resultados para a entrada; a
 * reserva assume este teto por busca, que nunca subestima.
 */
const WEB_SEARCH_USD_PER_REQUEST = 0.01;
export const WEB_SEARCH_INPUT_TOKENS_ALLOWANCE = 40_000;
export const WEB_FETCH_INPUT_TOKENS_ALLOWANCE = 20_000;

export function webSearchCostCents(requests: number): number {
  const searches = nonNegativeInteger(requests);
  if (searches === 0) return 0;
  return Math.ceil(
    searches * WEB_SEARCH_USD_PER_REQUEST * USD_TO_BRL_REFERENCE * 100,
  );
}

export function maximumWebResearchCostCents(input: {
  provider: AiProviderId;
  model: string;
  requestPayload: unknown;
  maximumOutputTokens: number;
  maxSearches: number;
  maxFetches?: number;
}): number {
  const serialized = JSON.stringify(input.requestPayload) ?? '';
  const searches = nonNegativeInteger(input.maxSearches);
  const maximumInputTokens =
    Buffer.byteLength(serialized, 'utf8') +
    searches * WEB_SEARCH_INPUT_TOKENS_ALLOWANCE +
    nonNegativeInteger(input.maxFetches ?? 0) *
      WEB_FETCH_INPUT_TOKENS_ALLOWANCE;
  return (
    estimateProviderAiCostCents({
      provider: input.provider,
      model: input.model,
      inputTokens: maximumInputTokens,
      cachedInputTokens: 0,
      cacheWriteInputTokens: maximumInputTokens,
      outputTokens: input.maximumOutputTokens,
    }) + webSearchCostCents(searches)
  );
}

/** Provider image ceiling, plus a conservative text allowance for each PDF page. */
export const AI_IMAGE_MAX_INPUT_TOKENS = 4_784;
export const AI_PDF_TEXT_INPUT_TOKENS_PER_PAGE = 3_000;
const MAX_ATTACHMENT_PDF_PAGES = 30;

/**
 * Base64 is transport, not text tokens. Inspect only actual message media slots,
 * never similarly shaped objects in tool arguments, results, or schemas.
 */
export function maximumProviderInputTokens(payload: unknown): number {
  let mediaTokens = 0;
  const mediaBlock = (value: unknown): unknown => {
    if (!isRecord(value)) return value;
    const source = isRecord(value.source) ? value.source : null;
    const domainMedia =
      value.type === 'media' &&
      (value.kind === 'image' || value.kind === 'pdf') &&
      typeof value.data === 'string';
    const sdkMedia =
      (value.type === 'image' || value.type === 'document') &&
      source?.type === 'base64' &&
      typeof source.data === 'string';
    if (!domainMedia && !sdkMedia) return value;
    const pdf = domainMedia
      ? value.kind === 'pdf'
      : source?.media_type === 'application/pdf';
    const pageCount =
      typeof value.pageCount === 'number' &&
      Number.isInteger(value.pageCount) &&
      value.pageCount > 0 &&
      value.pageCount <= MAX_ATTACHMENT_PDF_PAGES
        ? value.pageCount
        : MAX_ATTACHMENT_PDF_PAGES;
    mediaTokens += pdf
      ? pageCount *
        (AI_IMAGE_MAX_INPUT_TOKENS + AI_PDF_TEXT_INPUT_TOKENS_PER_PAGE)
      : AI_IMAGE_MAX_INPUT_TOKENS;
    return domainMedia
      ? { ...value, data: '' }
      : { ...value, source: { ...source, data: '' } };
  };
  let textPayload = payload;
  if (isRecord(payload)) {
    textPayload = {
      ...payload,
      ...(Array.isArray(payload.input)
        ? { input: payload.input.map(mediaBlock) }
        : {}),
      ...(Array.isArray(payload.messages)
        ? {
            messages: payload.messages.map((message: unknown) =>
              isRecord(message) && Array.isArray(message.content)
                ? { ...message, content: message.content.map(mediaBlock) }
                : message,
            ),
          }
        : {}),
    };
  }
  return (
    Buffer.byteLength(JSON.stringify(textPayload) ?? '', 'utf8') + mediaTokens
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function resolvePrice(provider: AiProviderId, model: string): TokenPrice {
  const families =
    provider === 'anthropic'
      ? [
          'claude-opus-5-5',
          'claude-sonnet-5-5',
          'claude-haiku-5-5',
          'claude-opus-5',
          'claude-opus-4-8',
        ]
      : ['gpt-5.6-sol', 'gpt-5.6-terra', 'gpt-5.6-luna'];
  for (const family of families) {
    if (model === family || model.startsWith(`${family}-2`)) {
      return PRICE_TABLE[`${provider}:${family}`];
    }
  }
  return CONSERVATIVE_UNKNOWN_PRICE;
}

function nonNegativeInteger(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.ceil(value);
}

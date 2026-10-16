/** Server policy: inferred effort never exceeds the owner's `high` ceiling. */
export type ChatEffort = 'low' | 'medium' | 'high';

export function chooseChatEffort(input: {
  question: string;
  deepThinking?: boolean;
  hasAttachments?: boolean;
  webSearch?: boolean;
  hasRestaurantData?: boolean;
}): ChatEffort {
  if (input.deepThinking || input.hasAttachments) return 'high';
  const question = input.question
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
  // Having the web toggle on is not itself a reason to slow every greeting.
  // "concorrencias", "restaurantes", "instagram" e "ifood" tambem sao
  // pesquisa: antes caiam no esforco baixo e a ALI desistia na 1a busca.
  const externalResearch =
    /\b(?:pesquis\w*|busc\w*|procur\w*|fornecedor\w*|concorr\w*|vizinh\w*|regiao|bairro|cidade|mercado|internet|web|sites?|instagram|insta|ifood|google|maps|tripadvisor|avaliac\w*|https?)\b/.test(
      question,
    );
  const restaurantData =
    input.hasRestaurantData ??
    /\b(?:cardapio|pratos?|precos?|estoque|vendas|faturamento|restaurantes?|insumos?|cmv|margem|meus?|minhas?|nosso\w*|nossa\w*)\b/.test(
      question,
    );
  if (input.webSearch && externalResearch) {
    return restaurantData ? 'high' : 'medium';
  }
  if (
    /\b(?:compar\w*|explic\w*|porque|por que|planej\w*|plano|analise|analis\w*|periodo|grafico\w*|tendencia\w*|evolucao|semana\w*|mes|mensal|ano|anual|ultimos|ultimas|entre)\b/.test(
      question,
    )
  )
    return 'medium';
  return 'low';
}

export function escalateEffort(
  effort: ChatEffort,
  input: {
    round: number;
    toolCount?: number;
    truncated?: boolean;
    toolError?: boolean;
  },
): ChatEffort {
  const escalate =
    (input.round === 1 && (input.toolCount ?? 0) >= 4) ||
    input.truncated ||
    input.toolError ||
    input.round >= 3;
  if (!escalate || effort === 'high') return effort;
  return effort === 'low' ? 'medium' : 'high';
}

export function chatEffortPolicy(effort: ChatEffort) {
  const policies = {
    low: {
      maxOutputTokens: 16_000,
      maxToolRounds: 3,
      minToolRoundMs: 10_000,
      writeReserveMs: 8_000,
    },
    medium: {
      maxOutputTokens: 24_000,
      maxToolRounds: 4,
      minToolRoundMs: 14_000,
      writeReserveMs: 10_000,
    },
    high: {
      maxOutputTokens: 32_000,
      maxToolRounds: 5,
      minToolRoundMs: 20_000,
      writeReserveMs: 12_000,
    },
  } as const;
  return policies[effort];
}

/** `completedRounds` is the number of tool rounds already executed. */
export function canRunChatToolRound(input: {
  effort: ChatEffort;
  completedRounds: number;
  remainingMs: number;
}): boolean {
  const policy = chatEffortPolicy(input.effort);
  return (
    input.completedRounds < policy.maxToolRounds &&
    input.remainingMs >= policy.minToolRoundMs + policy.writeReserveMs
  );
}

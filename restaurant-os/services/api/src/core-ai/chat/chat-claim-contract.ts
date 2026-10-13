/** The provider's instructions mirror the existing claim validator's contract. */
export const CHAT_CLAIM_REFS_RULE =
  'Em cada claim, inclusive suggestion, refs deve ser exatamente a união, sem repetição, de todos os figure.ref e entity.ref da própria claim. Inclua as fontes dos nomes, não apenas as dos números; não acrescente fontes sem figure ou entity correspondente. ';

export const CHAT_CLAIM_ENTITIES_RULE =
  'O label de cada entity precisa aparecer literalmente no texto e no dado apontado. Se um nome aparece em mais de uma fonte citada, declare uma entity desse nome para cada uma dessas refs, com o path daquela fonte. ';

export const CHAT_CLAIM_NUMBERS_RULE =
  'Em fact, proposedFigures é sempre []. Números calculados a partir dos dados precisam de figures ligadas ao resultado de uma ferramenta, não de proposedFigures. Use proposedFigures só para valores hipotéticos que você está propondo em suggestion. Rotular como suggestion não transforma um limite ou uma comparação matemática em hipótese: sem resultado conferido, não afirme esse número. ';

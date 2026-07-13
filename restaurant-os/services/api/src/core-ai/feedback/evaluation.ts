/**
 * Avaliação do CoreAI (Fase 7) — PURO. Cuidado conceitual do plano: isto é
 * DATASET + observabilidade (aceitação das recomendações), NÃO RLHF/fine-tuning
 * de policy. Alimenta re-ranking / few-shot dinâmico. Loop de avaliação.
 */

export type Verdict = 'ACCEPTED' | 'REJECTED' | 'IGNORED';

export interface EvaluationSummary {
  total: number;
  accepted: number;
  rejected: number;
  ignored: number;
  // Taxa de aceitação entre os que tiveram veredito ativo (aceito/rejeitado).
  acceptanceRate: number | null;
}

export function computeAcceptance(
  verdicts: ReadonlyArray<{ verdict: Verdict }>,
): EvaluationSummary {
  let accepted = 0;
  let rejected = 0;
  let ignored = 0;

  for (const { verdict } of verdicts) {
    if (verdict === 'ACCEPTED') accepted += 1;
    else if (verdict === 'REJECTED') rejected += 1;
    else ignored += 1;
  }

  const decided = accepted + rejected;
  return {
    total: verdicts.length,
    accepted,
    rejected,
    ignored,
    acceptanceRate:
      decided > 0 ? Math.round((accepted / decided) * 100) / 100 : null,
  };
}

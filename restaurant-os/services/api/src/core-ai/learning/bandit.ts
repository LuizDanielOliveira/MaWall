import type { Statement } from '../guard/truth-guard';

/**
 * Aprendizado com ATRIBUIÇÃO DE CRÉDITO (Passo 2 / Fase A) — núcleo PURO.
 * Troca o re-ranker heurístico por um BANDIT contextual: cada "braço" é um par
 * (tipo de recomendação × contexto), e o crédito vem do sinal REAL por
 * recomendação — o veredito humano granular (statementFeedback[ref]) e o
 * desfecho observado no mundo. Assim a IA aprende O QUE funciona, ONDE, em vez
 * de espalhar um voto de briefing por todos os tipos.
 *
 * Ordenação por UCB (média Laplace + bônus de exploração) — determinística e
 * testável: exploit no que já provou funcionar, com um empurrão para o que
 * ainda tem pouca amostra (o bandit continua aprendendo). Criticals nunca saem
 * da frente: segurança acima de preferência.
 */

export const BANDIT_VERSION = 1;
export const EXPLORATION_C = 0.35;

export interface BanditArm {
  successes: number;
  failures: number;
}
export type BanditState = Record<string, BanditArm>;

const SEV_RANK: Record<string, number> = { critical: 0, warning: 1, info: 2 };

/** Tipo estável da recomendação = prefixo da ref (table, stock, menu, ...). */
export function kindOfRef(ref: string): string {
  const prefix = (ref.split(':')[0] || '').trim();
  return prefix || 'other';
}

/** Contexto = período do dia (o "quando" muda o que funciona). */
export function daypartBucket(date: Date): string {
  const h = date.getHours();
  if (h >= 6 && h < 11) return 'manha';
  if (h >= 11 && h < 15) return 'almoco';
  if (h >= 15 && h < 18) return 'tarde';
  if (h >= 18 && h < 23) return 'jantar';
  return 'noite';
}

export function armKey(kind: string, bucket: string): string {
  return `${kind}::${bucket}`;
}

function emptyArm(): BanditArm {
  return { successes: 0, failures: 0 };
}

/** Atualiza um braço com um resultado real (imutável). */
export function updateArm(
  state: BanditState,
  key: string,
  success: boolean,
): BanditState {
  const arm = state[key] ?? emptyArm();
  return {
    ...state,
    [key]: success
      ? { ...arm, successes: arm.successes + 1 }
      : { ...arm, failures: arm.failures + 1 },
  };
}

/** Média posterior suavizada (Laplace) — sem amostra, 0.5 (neutro honesto). */
export function armMean(arm?: BanditArm): number {
  const a = arm?.successes ?? 0;
  const b = arm?.failures ?? 0;
  return (a + 1) / (a + b + 2);
}

export function totalPulls(state: BanditState): number {
  return Object.values(state).reduce((s, a) => s + a.successes + a.failures, 0);
}

/** Escore UCB: exploita o que funciona + explora o pouco testado. */
export function ucbScore(
  arm: BanditArm | undefined,
  total: number,
  c = EXPLORATION_C,
): number {
  const n = (arm?.successes ?? 0) + (arm?.failures ?? 0);
  const bonus = c * Math.sqrt(Math.log(total + 1) / (n + 1));
  return armMean(arm) + bonus;
}

export interface BanditRankResult {
  statements: Statement[];
  moved: boolean;
  /** Nota auditável do reordenamento (o que subiu por crédito aprendido). */
  note: string | null;
}

/**
 * Reordena as afirmações JÁ validadas pelo guard por crédito aprendido, DENTRO
 * de cada faixa de severidade (criticals continuam na frente). Estável em
 * empates. Não remove nada — só prioriza o que a casa mostrou que funciona.
 *
 * `redundant` (Fase causal): armKeys (kind::bucket) cujo UPLIFT confiável é ≤0 —
 * agir não muda o desfecho ("resolve sozinho"). Essas afirmações vão para o FIM
 * da própria faixa (menos incômodo), sem sumir nem tocar em criticals.
 */
export function rankByBandit(
  statements: Statement[],
  state: BanditState,
  bucket: string,
  redundant: Set<string> = new Set(),
): BanditRankResult {
  const total = totalPulls(state);
  const scored = statements.map((s, i) => {
    const kind = kindOfRef(s.evidenceRefs[0] ?? '');
    const key = armKey(kind, bucket);
    const isRedundant = s.severity !== 'critical' && redundant.has(key);
    return {
      s,
      i,
      sev: SEV_RANK[s.severity ?? 'info'] ?? 1,
      red: isRedundant ? 1 : 0,
      score: ucbScore(state[key], total),
      kind,
    };
  });
  const ordered = [...scored].sort(
    (a, b) => a.sev - b.sev || a.red - b.red || b.score - a.score || a.i - b.i,
  );
  // Ordem SÓ por severidade (estável) — a linha de base sem crédito/uplift.
  const bySeverity = [...scored].sort((a, b) => a.sev - b.sev || a.i - b.i);
  // "moved" honesto: só quando crédito OU uplift mexeu na ordem além da severidade.
  const moved = ordered.some((x, idx) => x.i !== bySeverity[idx].i);
  let note: string | null = null;
  if (scored.some((x) => x.red === 1)) {
    const red = scored.find((x) => x.red === 1);
    note = `Despriorizado por efeito causal (resolve sozinho): "${red?.kind}" no ${bucket}.`;
  } else if (moved && total > 0) {
    const top = ordered.find((x) => x.sev !== 0) ?? ordered[0];
    if (top) {
      note = `Ordem ajustada pelo aprendizado: "${top.kind}" priorizado no ${bucket} (crédito medido).`;
    }
  }
  return { statements: ordered.map((x) => x.s), moved, note };
}

export interface ArmReport {
  key: string;
  kind: string;
  bucket: string;
  successes: number;
  failures: number;
  sample: number;
  rate: number; // média Laplace (0..1)
}

/** Relatório legível do que a IA aprendeu (só braços com amostra). */
export function banditReport(state: BanditState): ArmReport[] {
  return Object.entries(state)
    .map(([key, arm]) => {
      const [kind, bucket] = key.split('::');
      const sample = arm.successes + arm.failures;
      return {
        key,
        kind: kind ?? key,
        bucket: bucket ?? '',
        successes: arm.successes,
        failures: arm.failures,
        sample,
        rate: Math.round(armMean(arm) * 100) / 100,
      };
    })
    .filter((r) => r.sample > 0)
    .sort((a, b) => b.sample - a.sample || b.rate - a.rate);
}

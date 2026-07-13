/**
 * ESCADA DE AUTONOMIA POR MÉRITO — núcleo PURO, determinístico, testável.
 *
 * A Sinapse não recebe autonomia por decreto: ela CONQUISTA (e perde) o direito
 * de agir pela própria performance MEDIDA — como um funcionário que começa
 * pedindo aprovação pra tudo e vai ganhando confiança ao provar que resolve.
 *
 * Duas invariantes de segurança, embutidas na matemática:
 *  1) ASSIMETRIA — a confiança sobe DEVAGAR (um degrau por recomputo) e cai
 *     RÁPIDO (vários de uma vez). É mais fácil perder confiança do que
 *     reconquistá-la; um tropeço recente derruba a autonomia na hora.
 *  2) TETO HUMANO — a IA só chega a "piloto automático" se o operador abriu
 *     essa porta (opt-in por ação). Até lá, no máximo PROPÕE. O mérito nunca
 *     ultrapassa o teto; quando o mérito supera o teto, isso vira um convite
 *     transparente ("pronta para mais"), não uma ação.
 */

export const AUTONOMY_VERSION = 1;

/** Os 5 degraus, do menos ao mais autônomo. */
export const AUTONOMY_LEVELS = [
  'observe',
  'suggest',
  'assist',
  'confirm',
  'auto',
] as const;
export type AutonomyLevel = (typeof AUTONOMY_LEVELS)[number];

export const AUTONOMY_LABEL: Record<AutonomyLevel, string> = {
  observe: 'Só observa',
  suggest: 'Sugere',
  assist: 'Assiste (1 clique)',
  confirm: 'Age com confirmação',
  auto: 'Piloto automático',
};

export function levelIndex(level: AutonomyLevel): number {
  return AUTONOMY_LEVELS.indexOf(level);
}

/** Amostra mínima de desfechos para conquistar autonomia acima de "sugerir". */
export const AUTONOMY_MIN_SAMPLE = 6;
/** Aplicações manuais mínimas antes de QUALQUER execução (confirm/auto). */
export const AUTONOMY_MIN_MANUAL = 5;

export interface MeritSignals {
  /** Taxa real de resolução quando a IA agiu neste tipo (0..1) ou null. */
  resolveRate: number | null;
  /** Desfechos observados (tamanho de amostra real). */
  sample: number;
  /** Vezes que a ação foi aplicada À MÃO (confiança construída pelo humano). */
  manualApplied: number;
  /** Diferença observada entre aceites e não aceites, em pontos percentuais. */
  upliftPp: number | null;
  /** true quando o uplift tem amostra nos dois grupos (tratado/controle). */
  upliftConfident: boolean;
  /** Calibração agregada do domínio (0..1) ou null. */
  trust: number | null;
}

export interface MeritResult {
  /** 0..1 — quão merecedora de autonomia a ação é, hoje. */
  score: number;
  reasons: string[];
  /** Impedimentos duros que capam o teto conquistável. */
  blockers: string[];
  /** true quando faltam dados para confiar (amostra fraca). */
  thin: boolean;
  /** true quando a associação observada é ≤0 e há amostra mínima. */
  redundant: boolean;
}

export interface LadderThresholds {
  assist: number; // score ≥ → assist
  confirm: number; // score ≥ → confirm (+ gate manual)
  auto: number; // score ≥ → auto (+ gate manual)
  observeBelow: number; // score < → observe (para de incomodar)
}

export const DEFAULT_THRESHOLDS: LadderThresholds = {
  assist: 0.5,
  confirm: 0.68,
  auto: 0.82,
  observeBelow: 0.2,
};

const clamp01 = (x: number): number => Math.max(0, Math.min(1, x));
const round2 = (x: number): number => Math.round(x * 100) / 100;

/**
 * Converte os sinais medidos num escore de mérito 0..1 + veredito honesto.
 * Base = taxa de resolução observada; modulada pela calibração do domínio e
 * pela associação observada entre aceitar e resolver. Ela pode conter viés e
 * não prova causalidade; serve apenas como sinal conservador. Amostra fraca é
 * capada — a IA não conquista autonomia no escuro.
 */
export function computeMerit(s: MeritSignals): MeritResult {
  const reasons: string[] = [];
  const blockers: string[] = [];
  const thin = s.sample < AUTONOMY_MIN_SAMPLE || s.resolveRate == null;
  const redundant = s.upliftConfident && (s.upliftPp ?? 0) <= 0;

  const base = s.resolveRate ?? 0;
  // Calibração modula a base; sem trust medido, penaliza levemente (0.85).
  const trustFactor = s.trust == null ? 0.85 : 0.6 + 0.4 * clamp01(s.trust);

  let associationFactor = 1;
  if (s.upliftConfident) {
    if ((s.upliftPp ?? 0) > 0) {
      associationFactor = 1.1;
      reasons.push(
        `associação observada +${Math.round(s.upliftPp as number)}pp`,
      );
    } else {
      associationFactor = 0.4;
      blockers.push('associação observada ≤ 0');
    }
  }

  let score = clamp01(base * trustFactor * associationFactor);

  if (thin) {
    // Amostra fraca nunca ultrapassa "sugerir".
    score = Math.min(score, 0.34);
    blockers.push(
      `amostra fraca (${s.sample} desfecho${s.sample === 1 ? '' : 's'})`,
    );
  } else {
    reasons.push(`${Math.round(base * 100)}% resolvidas em ${s.sample} casos`);
  }
  if (s.trust != null) reasons.push(`calibração ${Math.round(s.trust * 100)}%`);
  if (s.manualApplied > 0) reasons.push(`${s.manualApplied} aplicações à mão`);

  return { score: round2(score), reasons, blockers, thin, redundant };
}

/**
 * Nível que o MÉRITO permite alcançar (antes do teto humano). Execução
 * (confirm/auto) exige track record manual; associação não positiva e amostra fraca
 * travam em "sugerir"; mérito muito baixo cai para "observar" (para de sugerir
 * algo que não ajuda).
 */
export function earnedLevel(
  m: MeritResult,
  s: MeritSignals,
  t: LadderThresholds = DEFAULT_THRESHOLDS,
): AutonomyLevel {
  if (m.redundant) return 'suggest';
  if (m.thin) return m.score < t.observeBelow ? 'observe' : 'suggest';

  const canExecute = s.manualApplied >= AUTONOMY_MIN_MANUAL;
  if (m.score >= t.auto && canExecute) return 'auto';
  if (m.score >= t.confirm && canExecute) return 'confirm';
  if (m.score >= t.assist) return 'assist';
  if (m.score < t.observeBelow) return 'observe';
  return 'suggest';
}

/** Teto humano: sem opt-in de piloto automático, a IA no máximo PROPÕE. */
export function humanCeiling(
  autopilotEnabled: boolean,
  eligible: boolean,
): AutonomyLevel {
  return autopilotEnabled && eligible ? 'auto' : 'confirm';
}

export interface LadderStep {
  from: AutonomyLevel;
  to: AutonomyLevel;
  /** O que o mérito permitiria SEM o teto humano. */
  earned: AutonomyLevel;
  ceiling: AutonomyLevel;
  direction: 'up' | 'down' | 'hold';
  /** Mérito supera o teto → convite transparente para o operador liberar mais. */
  readyForMore: boolean;
  reason: string;
  merit: MeritResult;
}

/**
 * Um passo da escada, com histerese assimétrica. Alvo = min(mérito, teto).
 * Sobe no máximo 1 degrau por recomputo (reconquista lenta); cai direto ao alvo
 * (perda instantânea). Determinístico e explicável.
 */
export function stepLadder(
  current: AutonomyLevel,
  signals: MeritSignals,
  ceiling: AutonomyLevel,
  thresholds: LadderThresholds = DEFAULT_THRESHOLDS,
): LadderStep {
  const merit = computeMerit(signals);
  const earned = earnedLevel(merit, signals, thresholds);
  const earnedIdx = levelIndex(earned);
  const ceilingIdx = levelIndex(ceiling);
  const targetIdx = Math.min(earnedIdx, ceilingIdx);
  const currentIdx = levelIndex(current);

  let to: AutonomyLevel = current;
  let direction: 'up' | 'down' | 'hold' = 'hold';
  if (targetIdx > currentIdx) {
    to = AUTONOMY_LEVELS[currentIdx + 1]; // sobe devagar
    direction = 'up';
  } else if (targetIdx < currentIdx) {
    to = AUTONOMY_LEVELS[targetIdx]; // cai rápido
    direction = 'down';
  }

  const readyForMore = earnedIdx > ceilingIdx;
  return {
    from: current,
    to,
    earned,
    ceiling,
    direction,
    readyForMore,
    reason: buildReason(direction, to, earned, ceiling, readyForMore, merit),
    merit,
  };
}

function buildReason(
  direction: 'up' | 'down' | 'hold',
  to: AutonomyLevel,
  earned: AutonomyLevel,
  ceiling: AutonomyLevel,
  readyForMore: boolean,
  merit: MeritResult,
): string {
  const why = merit.reasons[0] ?? 'mérito medido';
  if (direction === 'up') {
    return `Promovida a "${AUTONOMY_LABEL[to]}" — ${why}.`;
  }
  if (direction === 'down') {
    const blocker = merit.blockers[0] ?? 'mérito caiu';
    return `Rebaixada a "${AUTONOMY_LABEL[to]}" — ${blocker}.`;
  }
  if (readyForMore) {
    return `Pronta para "${AUTONOMY_LABEL[earned]}", mas o teto é "${AUTONOMY_LABEL[ceiling]}" — decisão sua.`;
  }
  return `Mantida em "${AUTONOMY_LABEL[to]}" — ${why}.`;
}

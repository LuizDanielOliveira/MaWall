/**
 * Memória Episódica (Fase 9 · Salto 1) — núcleo PURO, determinístico, testável.
 *
 * Um EPISÓDIO é uma situação operacional NOTÁVEL + o que se fez + como terminou.
 * A Sinapse deixa de saber só "a média" e passa a LEMBRAR de casos: "isso lembra
 * a sexta 20/06 — naquele dia você abriu a mesa 12 e resolveu em 8min".
 *
 * Guardado SEM migração em AiInsight (type GENERAL, data.kind='episode'). Aqui
 * mora só a lógica pura: a assinatura (features de recall), a SALIÊNCIA (quão
 * memorável) e a nota legível. Sem I/O.
 */

export const EPISODE_VERSION = 1;
/** A mente esquece o mundano: só vira memória quem passa deste corte. */
export const EPISODE_MIN_SALIENCE = 0.35;

export type EpisodeTrigger =
  | 'recommendation_outcome'
  | 'risk_transition'
  | 'peak'
  | 'autopilot'
  | 'anomaly'
  | 'snapshot';

export type Daypart = 'lunch' | 'afternoon' | 'dinner' | 'late';
export type OccupancyBand = 'empty' | 'low' | 'mid' | 'high' | 'full';
export type KitchenLoadBand = 'idle' | 'busy' | 'slammed';
export type EpisodeVerdict = 'good' | 'bad' | 'neutral' | 'pending';

export interface EpisodeSignature {
  weekday: number; // 0-6
  daypart: Daypart;
  occupancyBand: OccupancyBand;
  kitchenLoadBand: KitchenLoadBand;
  riskLevel: string; // NORMAL | ATTENTION | OVERLOAD | CRITICAL
}

export interface EpisodeContext {
  activeTables: number;
  freeTables: number;
  guests: number;
  prepQueue: number;
  overdue: number;
  waitingPayment: number;
  revenueCents: number;
  evidenceRefs: string[];
  /** 1 frase determinística do que estava acontecendo. */
  note: string;
}

export interface EpisodeAction {
  kind: string; // ACTION_KEY | 'recommendation' | 'none'
  ref?: string;
  title?: string;
  by: 'human' | 'autopilot' | 'none';
}

export interface EpisodeOutcome {
  resolved: boolean;
  minutesToResolve?: number;
  delta?: Record<string, number>;
  verdict: EpisodeVerdict;
}

export interface Episode {
  kind: 'episode';
  version: number;
  /** id do AiInsight (preenchido na leitura). */
  id: string;
  at: string; // ISO
  trigger: EpisodeTrigger;
  signature: EpisodeSignature;
  context: EpisodeContext;
  action: EpisodeAction | null;
  outcome: EpisodeOutcome;
  salience: number; // 0..1
  recalledCount: number;
  tags: string[];
}

export function daypartOf(date: Date): Daypart {
  const h = date.getHours();
  if (h >= 11 && h <= 15) return 'lunch';
  if (h >= 16 && h <= 18) return 'afternoon';
  if (h >= 19 && h <= 23) return 'dinner';
  return 'late';
}

export function occupancyBandOf(pct: number): OccupancyBand {
  if (pct <= 0) return 'empty';
  if (pct < 30) return 'low';
  if (pct < 65) return 'mid';
  if (pct < 90) return 'high';
  return 'full';
}

export function kitchenLoadBandOf(
  prepQueue: number,
  overdue: number,
): KitchenLoadBand {
  if (overdue > 0 || prepQueue >= 8) return 'slammed';
  if (prepQueue >= 3) return 'busy';
  return 'idle';
}

export interface SalienceInput {
  riskLevel: string;
  occupancyBand: OccupancyBand;
  overdue: number;
  waitingPayment: number;
  action: EpisodeAction | null;
  outcome: EpisodeOutcome;
  hasHumanFeedback?: boolean;
  anomaly?: boolean;
}

/**
 * SALIÊNCIA — quão memorável é a situação (0..1). Extremos, ações com desfecho
 * claro, anomalias e feedback humano pesam. O trivial some abaixo do corte.
 */
export function computeSalience(i: SalienceInput): number {
  let s = 0;

  const riskWeight: Record<string, number> = {
    NORMAL: 0,
    ATTENTION: 0.25,
    OVERLOAD: 0.5,
    CRITICAL: 0.7,
  };
  s += riskWeight[i.riskLevel] ?? 0;

  if (i.occupancyBand === 'full') s += 0.3;
  else if (i.occupancyBand === 'high') s += 0.18;
  else if (i.occupancyBand === 'empty') s += 0.05;

  if (i.overdue > 0) s += Math.min(0.25, 0.08 * i.overdue);
  if (i.waitingPayment > 0) s += Math.min(0.12, 0.04 * i.waitingPayment);

  if (i.action && i.action.by !== 'none') {
    if (i.outcome.verdict === 'good' || i.outcome.verdict === 'bad') s += 0.3;
    else s += 0.12;
  }

  if (i.anomaly) s += 0.25;
  if (i.hasHumanFeedback) s += 0.2;

  return Math.max(0, Math.min(1, s));
}

const DAYPART_PT: Record<Daypart, string> = {
  lunch: 'almoço',
  afternoon: 'tarde',
  dinner: 'jantar',
  late: 'noite',
};
const OCC_PT: Record<OccupancyBand, string> = {
  empty: 'salão vazio',
  low: 'movimento baixo',
  mid: 'meia casa',
  high: 'salão cheio',
  full: 'lotado',
};

/** Nota legível e determinística do que estava acontecendo. */
export function episodeNote(
  sig: EpisodeSignature,
  ctx: EpisodeContext,
): string {
  const parts = [`${OCC_PT[sig.occupancyBand]} no ${DAYPART_PT[sig.daypart]}`];
  if (sig.kitchenLoadBand === 'slammed') parts.push('cozinha estourando');
  else if (sig.kitchenLoadBand === 'busy') parts.push('cozinha ocupada');
  if (ctx.overdue > 0) parts.push(`${ctx.overdue} prazo(s) estourado(s)`);
  if (ctx.waitingPayment > 0)
    parts.push(`${ctx.waitingPayment} conta(s) esperando`);
  if (sig.riskLevel !== 'NORMAL')
    parts.push(`risco ${sig.riskLevel.toLowerCase()}`);
  return parts.join(', ');
}

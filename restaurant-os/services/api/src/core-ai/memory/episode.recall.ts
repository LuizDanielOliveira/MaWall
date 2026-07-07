/**
 * Recall episódico (Fase 9 · Salto 1) — núcleo PURO, determinístico, testável.
 *
 * Dada a assinatura da situação ATUAL, encontra os episódios mais parecidos por
 * SIMILARIDADE (features discretas ponderadas) × SALIÊNCIA × RECÊNCIA. É o
 * "isso lembra aquele dia" — sem embeddings, sem LLM, 100% auditável.
 */

import type { Episode, EpisodeSignature, OccupancyBand } from './episode';

/** Similaridade mínima p/ recordar (senão a IA diz honestamente "não lembro"). */
export const RECALL_MIN_SIMILARITY = 0.55;
const HALF_LIFE_DAYS = 90;

const OCC_ORDER: OccupancyBand[] = ['empty', 'low', 'mid', 'high', 'full'];
const LOAD_ORDER = ['idle', 'busy', 'slammed'];

function bandProximity(a: string, b: string, order: string[]): number {
  const ia = order.indexOf(a);
  const ib = order.indexOf(b);
  if (ia < 0 || ib < 0) return a === b ? 1 : 0;
  return 1 - Math.abs(ia - ib) / (order.length - 1);
}

/**
 * Similaridade entre duas assinaturas ∈ [0,1]. Pesos:
 *  daypart 0.30 · ocupação 0.25 · cozinha 0.15 · risco 0.15 · dia-da-semana 0.15.
 */
export function similarity(a: EpisodeSignature, b: EpisodeSignature): number {
  let s = 0;

  if (a.daypart === b.daypart) s += 0.3;
  else if (isAdjacentDaypart(a.daypart, b.daypart)) s += 0.15;

  s += 0.25 * bandProximity(a.occupancyBand, b.occupancyBand, OCC_ORDER);
  s += 0.15 * bandProximity(a.kitchenLoadBand, b.kitchenLoadBand, LOAD_ORDER);

  if (a.riskLevel === b.riskLevel) s += 0.15;

  if (a.weekday === b.weekday) s += 0.15;
  else if (isWeekend(a.weekday) === isWeekend(b.weekday)) s += 0.07;

  return Math.max(0, Math.min(1, s));
}

function isWeekend(weekday: number): boolean {
  return weekday === 0 || weekday === 6;
}

const DAYPART_ORDER = ['lunch', 'afternoon', 'dinner', 'late'];
function isAdjacentDaypart(a: string, b: string): boolean {
  const ia = DAYPART_ORDER.indexOf(a);
  const ib = DAYPART_ORDER.indexOf(b);
  return ia >= 0 && ib >= 0 && Math.abs(ia - ib) === 1;
}

export function recencyDecay(atISO: string, now: Date): number {
  const ageDays = (now.getTime() - new Date(atISO).getTime()) / 86_400_000;
  if (!Number.isFinite(ageDays) || ageDays < 0) return 1;
  return Math.pow(0.5, ageDays / HALF_LIFE_DAYS);
}

export interface RankedEpisode {
  episode: Episode;
  similarity: number;
  score: number;
}

/**
 * Rankeia episódios contra a situação atual. score = similaridade × saliência ×
 * recência. Devolve top-k acima do corte de similaridade (senão vazio: honesto).
 */
export function rankEpisodes(
  current: EpisodeSignature,
  episodes: Episode[],
  now: Date,
  k = 3,
  minSimilarity = RECALL_MIN_SIMILARITY,
): RankedEpisode[] {
  return episodes
    .map((episode) => {
      const sim = similarity(current, episode.signature);
      const score = sim * Math.max(0.1, episode.salience) * recencyDecay(episode.at, now);
      return { episode, similarity: sim, score };
    })
    .filter((r) => r.similarity >= minSimilarity)
    .sort((a, b) => b.score - a.score)
    .slice(0, k);
}

/** Frase de recall p/ o briefing/evidência (guard cita `episode:<id>`). */
export function recallSummary(r: RankedEpisode): string {
  const e = r.episode;
  const when = new Date(e.at).toLocaleDateString('pt-BR');
  const sim = Math.round(r.similarity * 100);
  const did =
    e.action && e.action.by !== 'none'
      ? ` — ${e.action.title ?? e.action.kind}`
      : '';
  const result =
    e.outcome.resolved
      ? e.outcome.minutesToResolve
        ? `, resolveu em ${e.outcome.minutesToResolve}min`
        : ', resolveu'
      : e.outcome.verdict === 'bad'
        ? ', não deu certo'
        : '';
  return `Isso lembra ${when} (${sim}% parecido): ${e.context.note}${did}${result}.`;
}

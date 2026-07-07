/**
 * Consolidação / "sono" (Fase 9 · Salto 2) — minerador de HIPÓTESES CAUSAIS,
 * núcleo PURO e determinístico. A Sinapse deixa de só correlacionar e passa a
 * FORMAR hipóteses do "porquê" a partir do perfil aprendido da casa:
 *   "No jantar o ticket é 22% maior que a média", "grupos grandes ficam mais
 *    tempo", "o pico é sexta às 20h".
 *
 * Cada hipótese é REVALIDADA a cada consolidação: sobrevive enquanto os dados a
 * sustentam (seenCount↑ → 'supported'); some quando deixa de ser minerada. Sem LLM.
 */

export const HYPOTHESIS_VERSION = 1;
export const HYPO_MIN_SAMPLE = 5;
const EFFECT_THRESHOLD = 0.15; // só vira hipótese com efeito ≥ 15%

export type HypothesisStatus = 'proposed' | 'supported' | 'refuted';

export interface HypothesisCore {
  key: string; // estável (p/ revalidação)
  statement: string;
  factor: string;
  outcome: string;
  direction: 'up' | 'down';
  effectPct: number;
  sample: number;
  confidence: number;
}

export interface Hypothesis extends HypothesisCore {
  kind: 'hypothesis';
  version: number;
  status: HypothesisStatus;
  seenCount: number;
  firstSeen: string;
  lastSeen: string;
}

// Perfil operacional (subset do que o PatternService grava).
export interface ProfileLike {
  ticketByDaypart?: Record<string, { avgCents: number; sample: number }>;
  stayByBucket?: Record<string, { medianMin: number; sample: number }>;
  occupancyCurve?: Record<string, { avgActive: number; sample: number }>;
}

const DAYPART_PT: Record<string, string> = {
  manha: 'manhã',
  almoco: 'almoço',
  tarde: 'tarde',
  jantar: 'jantar',
  noite: 'noite',
};
const WEEKDAY_PT = [
  'domingo',
  'segunda',
  'terça',
  'quarta',
  'quinta',
  'sexta',
  'sábado',
];

function confidenceOf(sample: number, effectPct: number): number {
  const sampleFactor = Math.min(0.4, sample / 100);
  const effectFactor = Math.min(0.3, Math.abs(effectPct) / 100);
  return Math.round((0.3 + sampleFactor + effectFactor) * 100) / 100;
}

/** Minera hipóteses candidatas do perfil (puro, mesma entrada → mesma saída). */
export function mineHypotheses(profile: ProfileLike): HypothesisCore[] {
  const out: HypothesisCore[] = [];

  // 1) TICKET × DAYPART: cada daypart vs a média dos dayparts.
  const tickets = Object.entries(profile.ticketByDaypart ?? {}).filter(
    ([, v]) => v.sample >= HYPO_MIN_SAMPLE && v.avgCents > 0,
  );
  if (tickets.length >= 2) {
    const mean =
      tickets.reduce((s, [, v]) => s + v.avgCents, 0) / tickets.length;
    for (const [dp, v] of tickets) {
      const effect = (v.avgCents - mean) / mean;
      if (Math.abs(effect) >= EFFECT_THRESHOLD) {
        const dir = effect > 0 ? 'up' : 'down';
        const pct = Math.round(Math.abs(effect) * 100);
        out.push({
          key: `ticket:daypart:${dp}:${dir}`,
          statement: `No ${DAYPART_PT[dp] ?? dp}, o ticket médio é ${pct}% ${dir === 'up' ? 'maior' : 'menor'} que a média da casa.`,
          factor: `daypart:${dp}`,
          outcome: 'ticket',
          direction: dir,
          effectPct: pct,
          sample: v.sample,
          confidence: confidenceOf(v.sample, effect),
        });
      }
    }
  }

  // 2) PERMANÊNCIA × TAMANHO DO GRUPO: 5+ vs 1-2 (agregado `any|daypart|band`).
  const stay = profile.stayByBucket ?? {};
  const bandStat = (band: string) => {
    let total = 0;
    let sample = 0;
    for (const [k, v] of Object.entries(stay)) {
      if (k.startsWith('any|') && k.endsWith(`|${band}`)) {
        total += v.medianMin * v.sample;
        sample += v.sample;
      }
    }
    return sample > 0 ? { median: total / sample, sample } : null;
  };
  const big = bandStat('5+');
  const small = bandStat('1-2');
  if (
    big &&
    small &&
    big.sample >= HYPO_MIN_SAMPLE &&
    small.sample >= HYPO_MIN_SAMPLE &&
    small.median > 0
  ) {
    const effect = (big.median - small.median) / small.median;
    if (Math.abs(effect) >= EFFECT_THRESHOLD) {
      const dir = effect > 0 ? 'up' : 'down';
      const pct = Math.round(Math.abs(effect) * 100);
      out.push({
        key: `stay:party:big:${dir}`,
        statement: `Grupos grandes (5+) ficam ~${pct}% ${dir === 'up' ? 'mais' : 'menos'} tempo à mesa que mesas de 1-2.`,
        factor: 'party_size:5+',
        outcome: 'stay',
        direction: dir,
        effectPct: pct,
        sample: big.sample + small.sample,
        confidence: confidenceOf(big.sample + small.sample, effect),
      });
    }
  }

  // 3) PICO DE OCUPAÇÃO: o (dia×hora) de maior movimento vs a média.
  const curve = Object.entries(profile.occupancyCurve ?? {}).filter(
    ([, v]) => v.sample >= HYPO_MIN_SAMPLE,
  );
  if (curve.length >= 3) {
    const mean = curve.reduce((s, [, v]) => s + v.avgActive, 0) / curve.length;
    let peak: { key: string; avg: number; sample: number } | null = null;
    for (const [k, v] of curve) {
      if (!peak || v.avgActive > peak.avg)
        peak = { key: k, avg: v.avgActive, sample: v.sample };
    }
    if (peak && mean > 0) {
      const effect = (peak.avg - mean) / mean;
      if (effect >= 0.3) {
        const [wd, hour] = peak.key.split('|');
        const pct = Math.round(effect * 100);
        out.push({
          key: `occupancy:peak:${peak.key}`,
          statement: `O pico de movimento é ${WEEKDAY_PT[Number(wd)] ?? ''} às ${hour}h — ${pct}% acima da média.`,
          factor: `weekday_hour:${peak.key}`,
          outcome: 'occupancy',
          direction: 'up',
          effectPct: pct,
          sample: peak.sample,
          confidence: confidenceOf(peak.sample, effect),
        });
      }
    }
  }

  return out;
}

/**
 * Revalidação: uma hipótese sobrevive enquanto continua sendo minerada. Match
 * por `key` → seenCount++ (≥2 vira 'supported'); nova → 'proposed'; a que deixa
 * de ser minerada simplesmente some (o dado não a sustenta mais).
 */
export function mergeHypotheses(
  existing: Hypothesis[],
  mined: HypothesisCore[],
  now: Date,
): Hypothesis[] {
  const byKey = new Map(existing.map((h) => [h.key, h]));
  const iso = now.toISOString();
  return mined.map((core) => {
    const prev = byKey.get(core.key);
    if (prev) {
      const seenCount = prev.seenCount + 1;
      return {
        ...prev,
        ...core,
        kind: 'hypothesis' as const,
        version: HYPOTHESIS_VERSION,
        seenCount,
        lastSeen: iso,
        status: seenCount >= 2 ? 'supported' : 'proposed',
      };
    }
    return {
      ...core,
      kind: 'hypothesis' as const,
      version: HYPOTHESIS_VERSION,
      status: 'proposed',
      seenCount: 1,
      firstSeen: iso,
      lastSeen: iso,
    };
  });
}

export interface HypothesisEvidenceItem {
  ref: string; // hypothesis:<key>
  summary: string;
}

/** Evidência `hypothesis:` para o briefing — só as APOIADAS (revalidadas). */
export function hypothesisEvidence(
  hypotheses: Hypothesis[],
  limit = 2,
): HypothesisEvidenceItem[] {
  return hypotheses
    .filter((h) => h.status === 'supported')
    .sort((a, b) => b.confidence - a.confidence)
    .slice(0, limit)
    .map((h) => ({
      ref: `hypothesis:${h.key}`,
      summary: `Padrão aprendido: ${h.statement}`,
    }));
}

/**
 * Metacognição (Fase 9 · Salto 4) — núcleo PURO, determinístico, testável.
 *
 * Inteligência de verdade é CALIBRAÇÃO: a Sinapse mede a própria precisão por
 * domínio e ADMITE onde ainda não sabe. Preferimos "não confie ainda" a um chute
 * — combina com o truth-guard. Cada domínio vira um veredito honesto de confiança.
 */

export const CALIBRATION_VERSION = 1;
export const CALIBRATION_MIN_SAMPLE = 5;
export const CALIBRATION_GOOD_ACCURACY = 0.6;

export type TrustLevel = 'trusted' | 'tentative' | 'blind';

export interface DomainInput {
  domain: string;
  label: string;
  sample: number;
  /** 0..1 (taxa de acerto/resolução/direção); null quando ainda não dá para medir. */
  accuracy: number | null;
  metricLabel: string;
  detail?: string;
}

export interface DomainAssessment extends DomainInput {
  trust: TrustLevel;
  note: string;
}

export interface SelfAssessment {
  version: number;
  computedAt: string;
  domains: DomainAssessment[];
  gaps: string[];
  curiosities: string[];
  trustedCount: number;
  tentativeCount: number;
  blindCount: number;
  /** confiança agregada (média das acurácias medidas, ponderada por amostra). */
  overallConfidence: number | null;
  headline: string;
}

export interface CalibrationOpts {
  minSample?: number;
  goodAccuracy?: number;
}

export function assessCalibration(
  inputs: DomainInput[],
  now: Date,
  opts: CalibrationOpts = {},
): SelfAssessment {
  const minSample = opts.minSample ?? CALIBRATION_MIN_SAMPLE;
  const goodAccuracy = opts.goodAccuracy ?? CALIBRATION_GOOD_ACCURACY;

  const domains: DomainAssessment[] = inputs.map((i) => {
    const pct = i.accuracy != null ? Math.round(i.accuracy * 100) : null;
    let trust: TrustLevel;
    let note: string;
    if (i.sample < minSample) {
      trust = 'blind';
      note = `pouca amostra (${i.sample}) — ainda não confio; preciso de mais dados`;
    } else if (i.accuracy == null) {
      trust = 'tentative';
      note = `${i.sample} casos, mas sem métrica de acerto ainda`;
    } else if (i.accuracy >= goodAccuracy) {
      trust = 'trusted';
      note = `${i.sample} casos, ${i.metricLabel} ${pct}% — pode confiar${i.detail ? ` (${i.detail})` : ''}`;
    } else {
      trust = 'tentative';
      note = `${i.sample} casos mas ${i.metricLabel} só ${pct}% — ainda calibrando`;
    }
    return { ...i, trust, note };
  });

  const trusted = domains.filter((d) => d.trust === 'trusted');
  const tentative = domains.filter((d) => d.trust === 'tentative');
  const blind = domains.filter((d) => d.trust === 'blind');

  const gaps = blind.map((d) => d.label);
  const curiosities = blind.map(
    (d) => `Preciso de mais dados de "${d.label}" para confiar.`,
  );

  // Confiança agregada: média ponderada por amostra dos domínios com métrica.
  const measured = domains.filter(
    (d) => d.accuracy != null && d.sample >= minSample,
  );
  const weight = measured.reduce((s, d) => s + d.sample, 0);
  const overallConfidence =
    weight > 0
      ? Math.round(
          (measured.reduce((s, d) => s + (d.accuracy as number) * d.sample, 0) /
            weight) *
            100,
        ) / 100
      : null;

  return {
    version: CALIBRATION_VERSION,
    computedAt: now.toISOString(),
    domains,
    gaps,
    curiosities,
    trustedCount: trusted.length,
    tentativeCount: tentative.length,
    blindCount: blind.length,
    overallConfidence,
    headline: buildHeadline(trusted, blind),
  };
}

function buildHeadline(
  trusted: DomainAssessment[],
  blind: DomainAssessment[],
): string {
  const t = trusted.map((d) => d.label.toLowerCase());
  const b = blind.map((d) => d.label.toLowerCase());
  if (t.length === 0 && b.length > 0) {
    return `Ainda estou aprendendo — pouca amostra em ${list(b)}.`;
  }
  if (t.length > 0 && b.length === 0) {
    return `Confio em ${list(t)}.`;
  }
  if (t.length > 0 && b.length > 0) {
    return `Confio em ${list(t)}; ainda aprendendo ${list(b)}.`;
  }
  return 'Calibrando — reunindo amostra em todos os domínios.';
}

function list(items: string[]): string {
  const uniq = [...new Set(items)].slice(0, 3);
  if (uniq.length <= 1) return uniq[0] ?? '';
  return `${uniq.slice(0, -1).join(', ')} e ${uniq[uniq.length - 1]}`;
}

/** Nota curta e honesta para injetar no prompt do Claude / no Auditor. */
export function calibrationNote(a: SelfAssessment): string {
  const gap = a.gaps.length
    ? ` Onde não confiar: ${list(a.gaps.map((g) => g.toLowerCase()))}.`
    : '';
  return `Autoavaliação: ${a.headline}${gap}`;
}

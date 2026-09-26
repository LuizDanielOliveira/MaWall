import { parseIsoMs } from './prep-forecast';

/**
 * INDICADOR DE QUALIDADE NA CHEGADA — nucleo PURO da Sinapse Chegada.
 *
 * Pergunta: "este alimento chega em condicao?" A resposta e um NIVEL
 * (LOW / ATTENTION / HIGH / UNKNOWN) com a origem declarada:
 *
 *  - CONFIG: a loja cadastrou perfis (por categoria ou embalagem) com o maximo
 *    de minutos que o item aguenta depois de pronto e com o que ele nao pode
 *    viajar junto (sorvete com pizza quente na mesma bolsa). O indicador
 *    compara `arriveAtP50 - readyAt` com o perfil MAIS RESTRITIVO que casa.
 *  - OBSERVED: quando ha `minSamples` (padrao 20) observacoes da mesma
 *    categoria NA MESMA FAIXA de minutos-depois-de-pronto, a taxa observada de
 *    ISSUE nessa faixa COMPLEMENTA a regra — nunca a afrouxa. `sampleSize` sai
 *    junto, sempre, para o leitor pesar o numero.
 *  - NONE: sem perfil e sem amostra suficiente -> UNKNOWN. Nao existe
 *    porcentagem inventada; "nao sabemos" e uma resposta valida e e a unica
 *    honesta aqui.
 *
 * A taxa observada e uma ASSOCIACAO entre faixa de espera e ocorrencia
 * registrada; ela indica onde olhar, nao explica por que aconteceu.
 *
 * Incompatibilidades sao fato de configuracao e independem do tempo: com
 * perfil dizendo que A nao viaja com B e a parada carregando A e B, o nivel e
 * pelo menos ATTENTION mesmo sem hora de prontidao.
 */

export type QualityLevel = 'LOW' | 'ATTENTION' | 'HIGH' | 'UNKNOWN';
export type QualitySource = 'CONFIG' | 'OBSERVED' | 'NONE';
export type QualityConfidence = 'INSUFFICIENT' | 'RULE' | 'OBSERVED';

export interface QualityProfile {
  /** Exatamente um dos dois identifica o perfil. */
  categoryId?: string | null;
  packagingId?: string | null;
  /** Minutos que o item aguenta depois de pronto (regra configurada). */
  maxMinutesAfterReady: number;
  /** Ids (categoria ou embalagem) que nao devem viajar na mesma corrida/bolsa. */
  incompatibleWith: string[];
}

export interface QualityObservation {
  categoryId: string;
  minutesAfterReady: number;
  outcome: 'OK' | 'ISSUE';
}

export interface QualityConfig {
  /** Amostra minima na faixa para a taxa observada complementar a regra. */
  minSamples?: number;
  /** Largura da faixa de minutos-depois-de-pronto para agrupar observacoes. */
  bandMinutes?: number;
  /** Fracao do limite a partir da qual a regra marca ATTENTION. */
  attentionRatio?: number;
  /** Taxa observada de ISSUE na faixa que marca ATTENTION / HIGH. */
  issueRateAttention?: number;
  issueRateHigh?: number;
}

export interface RiskIndicatorInput {
  stop: {
    readyAt: string | null;
    arriveAtP50: string | null;
    categoryIds: string[];
    packagingIds: string[];
  };
  profiles: QualityProfile[];
  observed: QualityObservation[];
  config?: QualityConfig;
}

export interface RiskIndicator {
  level: QualityLevel;
  /** `arriveAtP50 - readyAt` em minutos; `null` quando falta uma das horas. */
  minutesAfterReady: number | null;
  /** Limite do perfil mais restritivo que casa; `null` sem perfil. */
  limitMinutes: number | null;
  source: QualitySource;
  confidence: QualityConfidence;
  /** Observacoes da mesma categoria na mesma faixa (0 quando nao ha). */
  sampleSize: number;
  /** Taxa observada de ISSUE na faixa; `null` abaixo de `minSamples`. */
  observedIssueRate: number | null;
  /** Pares "a<>b" ordenados, sem repeticao. */
  incompatibilities: string[];
  notes: string[];
}

export const QUALITY_DEFAULT_MIN_SAMPLES = 20;
export const QUALITY_DEFAULT_BAND_MINUTES = 10;
export const QUALITY_DEFAULT_ATTENTION_RATIO = 0.8;
export const QUALITY_DEFAULT_ISSUE_RATE_ATTENTION = 0.1;
export const QUALITY_DEFAULT_ISSUE_RATE_HIGH = 0.25;

const LEVEL_ORDER: Record<QualityLevel, number> = {
  UNKNOWN: 0,
  LOW: 1,
  ATTENTION: 2,
  HIGH: 3,
};

function maxLevel(a: QualityLevel, b: QualityLevel): QualityLevel {
  return LEVEL_ORDER[a] >= LEVEL_ORDER[b] ? a : b;
}

function profileKey(profile: QualityProfile): string | null {
  if (profile.categoryId) return profile.categoryId;
  if (profile.packagingId) return profile.packagingId;
  return null;
}

function pairKey(a: string, b: string): string {
  return a < b ? `${a}<>${b}` : `${b}<>${a}`;
}

export function riskIndicator(input: RiskIndicatorInput): RiskIndicator {
  const minSamples = input.config?.minSamples ?? QUALITY_DEFAULT_MIN_SAMPLES;
  const bandMinutes = input.config?.bandMinutes ?? QUALITY_DEFAULT_BAND_MINUTES;
  const attentionRatio =
    input.config?.attentionRatio ?? QUALITY_DEFAULT_ATTENTION_RATIO;
  const issueRateAttention =
    input.config?.issueRateAttention ?? QUALITY_DEFAULT_ISSUE_RATE_ATTENTION;
  const issueRateHigh =
    input.config?.issueRateHigh ?? QUALITY_DEFAULT_ISSUE_RATE_HIGH;
  const notes: string[] = [];

  const carried = new Set<string>([
    ...input.stop.categoryIds,
    ...input.stop.packagingIds,
  ]);

  // Perfis que casam com o que a parada carrega.
  const matching = input.profiles.filter((profile) => {
    const key = profileKey(profile);
    return key !== null && carried.has(key);
  });

  // Incompatibilidades: fato de configuracao, simetrico, sem repeticao.
  const incompatibilities = new Set<string>();
  for (const profile of matching) {
    const key = profileKey(profile) as string;
    for (const other of profile.incompatibleWith) {
      if (other !== key && carried.has(other)) {
        incompatibilities.add(pairKey(key, other));
      }
    }
  }

  const limits = matching
    .map((p) => p.maxMinutesAfterReady)
    .filter((m) => Number.isFinite(m) && m >= 0);
  const limitMinutes = limits.length > 0 ? Math.min(...limits) : null;

  let minutesAfterReady: number | null = null;
  if (input.stop.readyAt !== null && input.stop.arriveAtP50 !== null) {
    const readyMs = parseIsoMs(input.stop.readyAt, 'stop.readyAt');
    const arriveMs = parseIsoMs(input.stop.arriveAtP50, 'stop.arriveAtP50');
    minutesAfterReady = Math.round(((arriveMs - readyMs) / 60_000) * 10) / 10;
    if (minutesAfterReady < 0) {
      notes.push(
        'chegada estimada antes da prontidao: horas inconsistentes, tempo depois de pronto tratado como desconhecido',
      );
      minutesAfterReady = null;
    }
  } else {
    notes.push(
      'sem readyAt ou arriveAtP50: tempo depois de pronto desconhecido',
    );
  }

  // Regra configurada.
  let ruleLevel: QualityLevel = 'UNKNOWN';
  if (limitMinutes !== null && minutesAfterReady !== null) {
    if (minutesAfterReady > limitMinutes) ruleLevel = 'HIGH';
    else if (minutesAfterReady >= limitMinutes * attentionRatio) {
      ruleLevel = 'ATTENTION';
    } else ruleLevel = 'LOW';
  }
  if (incompatibilities.size > 0) {
    ruleLevel = maxLevel(ruleLevel, 'ATTENTION');
    notes.push(
      `incompatibilidade configurada na mesma parada: ${[...incompatibilities].sort().join(', ')}`,
    );
  }

  // Complemento observado: mesma categoria, mesma faixa de minutos.
  let sampleSize = 0;
  let observedIssueRate: number | null = null;
  let observedLevel: QualityLevel = 'UNKNOWN';
  if (minutesAfterReady !== null && bandMinutes > 0) {
    const band = Math.floor(minutesAfterReady / bandMinutes);
    const categories = new Set(input.stop.categoryIds);
    const inBand = input.observed.filter(
      (o) =>
        categories.has(o.categoryId) &&
        Number.isFinite(o.minutesAfterReady) &&
        Math.floor(o.minutesAfterReady / bandMinutes) === band,
    );
    sampleSize = inBand.length;
    if (sampleSize >= minSamples) {
      const issues = inBand.filter((o) => o.outcome === 'ISSUE').length;
      observedIssueRate = Math.round((issues / sampleSize) * 1000) / 1000;
      if (observedIssueRate >= issueRateHigh) observedLevel = 'HIGH';
      else if (observedIssueRate >= issueRateAttention) {
        observedLevel = 'ATTENTION';
      } else observedLevel = 'LOW';
      notes.push(
        `faixa ${band * bandMinutes}-${(band + 1) * bandMinutes} min: ${issues} ocorrencia(s) em ${sampleSize} observacoes`,
      );
    } else if (sampleSize > 0) {
      notes.push(
        `faixa com ${sampleSize} observacao(oes), abaixo do minimo de ${minSamples}: taxa nao usada`,
      );
    }
  }

  const hasRule = limitMinutes !== null || incompatibilities.size > 0;
  const hasObserved = observedIssueRate !== null;
  const level = hasObserved ? maxLevel(ruleLevel, observedLevel) : ruleLevel;

  let source: QualitySource = 'NONE';
  if (hasObserved) source = 'OBSERVED';
  else if (hasRule) source = 'CONFIG';

  let confidence: QualityConfidence = 'INSUFFICIENT';
  if (hasObserved) confidence = 'OBSERVED';
  else if (hasRule && level !== 'UNKNOWN') confidence = 'RULE';

  if (!hasRule && !hasObserved) {
    notes.push(
      'sem perfil configurado e sem amostra suficiente: nivel desconhecido',
    );
  }

  return {
    level,
    minutesAfterReady,
    limitMinutes,
    source,
    confidence,
    sampleSize,
    observedIssueRate,
    incompatibilities: [...incompatibilities].sort(),
    notes,
  };
}

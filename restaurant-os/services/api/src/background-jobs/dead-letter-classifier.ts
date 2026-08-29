import {
  BackgroundJobName,
  DeadLetterDiscardCategory,
  isBackgroundJobSlotBased,
  type DeadLetterJobData,
} from './background-jobs.types';
import { isBackgroundSourceQueueName } from './background-job-topology';

/**
 * Classificador de envelopes da DLQ para operacao em lote.
 *
 * As regras sao EXPLICITAS e avaliadas em ordem fixa: a primeira que casar
 * decide. Elas classificam o que da para saber SOMENTE pelo envelope
 * sanitizado (a DLQ nunca carrega payload nem stack — apenas contexto
 * operacional e fingerprints), e por isso o veredito fala de SEGURANCA de
 * replay, nunca de causa raiz: `REPLAY_SAFE` significa "reprocessar nao
 * duplica efeito" (todos os jobs do contrato sao ticks idempotentes), nao
 * "reprocessar vai funcionar".
 */
export const DeadLetterClassification = {
  /** Reprocessar e seguro: tick idempotente, dentro do horizonte util. */
  ReplaySafe: 'REPLAY_SAFE',
  /** Estruturalmente irreprocessavel; descarte exige decisao humana. */
  Poison: 'POISON',
  /** O instante que o job representava ja passou; replay nao tem valor. */
  Expired: 'EXPIRED',
} as const;

export type DeadLetterClassification =
  (typeof DeadLetterClassification)[keyof typeof DeadLetterClassification];

export const DeadLetterClassifierRule = {
  MalformedEnvelope: 'MALFORMED_ENVELOPE',
  UnknownJob: 'UNKNOWN_JOB',
  LegacyEnvelope: 'LEGACY_ENVELOPE',
  SlotWithoutSchedule: 'SLOT_WITHOUT_SCHEDULE',
  SlotExpired: 'SLOT_EXPIRED',
  TickSuperseded: 'TICK_SUPERSEDED',
  ReplaySafeDefault: 'REPLAY_SAFE_DEFAULT',
} as const;

export type DeadLetterClassifierRule =
  (typeof DeadLetterClassifierRule)[keyof typeof DeadLetterClassifierRule];

export type DeadLetterRecommendedAction = 'redrive' | 'discard' | 'quarantine';

export interface DeadLetterVerdict {
  classification: DeadLetterClassification;
  rule: DeadLetterClassifierRule;
  reason: string;
  recommendedAction: DeadLetterRecommendedAction;
  /** Categoria sugerida caso o operador decida descartar. */
  suggestedDiscardCategory: DeadLetterDiscardCategory | null;
}

export interface DeadLetterClassifierOptions {
  now?: Date;
  /**
   * Idade maxima de um SLOT (jobs slot-based carregam o instante logico na
   * identidade dos efeitos). Um slot mais velho que isso ja foi coberto por
   * slots posteriores; reprocessa-lo produziria leitura historica sem valor.
   */
  maxSlotAgeMs?: number;
  /**
   * Idade maxima de um tick generico desde `failedAt`. Os schedulers agendam
   * o mesmo job continuamente: um tick que falhou ha mais tempo que isso ja
   * foi superado por milhares de execucoes posteriores sobre o estado atual.
   */
  maxReplayAgeMs?: number;
}

export const DEFAULT_MAX_SLOT_AGE_MS = 24 * 60 * 60 * 1_000;
export const DEFAULT_MAX_REPLAY_AGE_MS = 7 * 24 * 60 * 60 * 1_000;

const CLASSIFICATION_SEVERITY: Record<DeadLetterClassification, number> = {
  [DeadLetterClassification.ReplaySafe]: 0,
  [DeadLetterClassification.Expired]: 1,
  [DeadLetterClassification.Poison]: 2,
};

/**
 * Ordem de severidade dos vereditos, exportada para que QUEM CONSOME o
 * veredito (a API administrativa, e por ela a tela) escolha o pior de um grupo
 * sem reimplementar a ordem. Duas copias da ordem divergiriam do mesmo jeito
 * que duas copias das regras: no dia do descarte errado.
 */
export function deadLetterClassificationSeverity(
  classification: DeadLetterClassification,
): number {
  return CLASSIFICATION_SEVERITY[classification];
}

function verdict(
  classification: DeadLetterClassification,
  rule: DeadLetterClassifierRule,
  reason: string,
  recommendedAction: DeadLetterRecommendedAction,
  suggestedDiscardCategory: DeadLetterDiscardCategory | null,
): DeadLetterVerdict {
  return {
    classification,
    rule,
    reason,
    recommendedAction,
    suggestedDiscardCategory,
  };
}

function parseTimestamp(value: unknown): number | null {
  if (typeof value !== 'string' || value.length === 0) return null;
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? null : parsed;
}

const KNOWN_JOB_NAMES = new Set<string>([
  ...Object.values(BackgroundJobName),
  'unknown',
]);

/**
 * Validacao estrutural minima do envelope, standalone de proposito: o
 * classificador roda tambem fora do servico (CLI), e um envelope que nem tem
 * forma de DLQ precisa virar veredito, nao excecao.
 */
export function isWellFormedDeadLetterEnvelope(
  value: unknown,
): value is DeadLetterJobData {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const candidate = value as Record<string, unknown>;
  if (candidate.schemaVersion !== 1 && candidate.schemaVersion !== 2) {
    return false;
  }
  if (
    typeof candidate.sourceQueue !== 'string' ||
    !isBackgroundSourceQueueName(candidate.sourceQueue)
  ) {
    return false;
  }
  if (
    typeof candidate.sourceJobName !== 'string' ||
    !KNOWN_JOB_NAMES.has(candidate.sourceJobName)
  ) {
    return false;
  }
  if (
    typeof candidate.sourceJobRef !== 'string' ||
    candidate.sourceJobRef.length === 0
  ) {
    return false;
  }
  if (
    !Number.isSafeInteger(candidate.attempts) ||
    Number(candidate.attempts) < 0
  ) {
    return false;
  }
  if (parseTimestamp(candidate.failedAt) === null) return false;
  if (
    typeof candidate.errorType !== 'string' ||
    typeof candidate.errorFingerprint !== 'string'
  ) {
    return false;
  }
  const scheduledAt = candidate.scheduledAt;
  if (candidate.schemaVersion === 2) {
    if (!Object.prototype.hasOwnProperty.call(candidate, 'scheduledAt')) {
      return false;
    }
    return scheduledAt === null || parseTimestamp(scheduledAt) !== null;
  }
  return (
    scheduledAt === undefined ||
    scheduledAt === null ||
    parseTimestamp(scheduledAt) !== null
  );
}

/**
 * Regras, na ordem de avaliacao (a primeira que casa decide):
 *
 * 1. MALFORMED_ENVELOPE  -> POISON/quarentena. Sem forma de DLQ nao ha nem
 *    identidade de grupo; o lote nao consegue resolver com seguranca.
 * 2. UNKNOWN_JOB         -> POISON/quarentena. O runtime recusa redrive de
 *    `unknown` (o job saiu do contrato); descartar exige decisao humana.
 * 3. LEGACY_ENVELOPE     -> POISON/quarentena. schemaVersion 1 e acervo
 *    anterior ao contrato v2; categoria sugerida INVALID_LEGACY_ENVELOPE.
 * 4. SLOT_WITHOUT_SCHEDULE -> POISON/quarentena. Job slot-based sem
 *    scheduledAt: o proprio produtor marcou o job como invalido.
 * 5. SLOT_EXPIRED        -> EXPIRED/descarte. O slot ja passou do horizonte;
 *    slots novos ja cobriram o instante.
 * 6. TICK_SUPERSEDED     -> EXPIRED/descarte. Tick generico mais velho que o
 *    horizonte de replay: execucoes posteriores ja rodaram sobre o estado
 *    atual (ex.: outbox.relay le a tabela de outbox de AGORA).
 * 7. REPLAY_SAFE_DEFAULT -> REPLAY_SAFE/redrive. Envelope v2 de job do
 *    contrato, dentro do horizonte: reprocessar e idempotente por desenho.
 */
export function classifyDeadLetterEnvelope(
  data: unknown,
  options: DeadLetterClassifierOptions = {},
): DeadLetterVerdict {
  const now = (options.now ?? new Date()).getTime();
  const maxSlotAgeMs = options.maxSlotAgeMs ?? DEFAULT_MAX_SLOT_AGE_MS;
  const maxReplayAgeMs = options.maxReplayAgeMs ?? DEFAULT_MAX_REPLAY_AGE_MS;

  if (!isWellFormedDeadLetterEnvelope(data)) {
    return verdict(
      DeadLetterClassification.Poison,
      DeadLetterClassifierRule.MalformedEnvelope,
      'Envelope sem a forma da DLQ; sem identidade de grupo nao ha resolucao segura em lote',
      'quarantine',
      null,
    );
  }

  if (data.sourceJobName === 'unknown') {
    return verdict(
      DeadLetterClassification.Poison,
      DeadLetterClassifierRule.UnknownJob,
      'Job fora do contrato atual; redrive e recusado pelo runtime e descarte exige decisao humana',
      'quarantine',
      DeadLetterDiscardCategory.ObsoleteJob,
    );
  }

  if (data.schemaVersion !== 2) {
    return verdict(
      DeadLetterClassification.Poison,
      DeadLetterClassifierRule.LegacyEnvelope,
      'Envelope legado (schemaVersion 1), anterior ao contrato v2 de origem',
      'quarantine',
      DeadLetterDiscardCategory.InvalidLegacyEnvelope,
    );
  }

  const slotBased = isBackgroundJobSlotBased(data.sourceJobName);
  if (slotBased && data.scheduledAt === null) {
    return verdict(
      DeadLetterClassification.Poison,
      DeadLetterClassifierRule.SlotWithoutSchedule,
      'Job slot-based sem instante logico: o produtor marcou o job como invalido',
      'quarantine',
      DeadLetterDiscardCategory.InvalidLegacyEnvelope,
    );
  }

  if (slotBased) {
    const scheduledAt = parseTimestamp(data.scheduledAt);
    if (scheduledAt !== null && now - scheduledAt > maxSlotAgeMs) {
      return verdict(
        DeadLetterClassification.Expired,
        DeadLetterClassifierRule.SlotExpired,
        'Slot fora do horizonte util; slots posteriores ja cobriram o instante',
        'discard',
        DeadLetterDiscardCategory.ObsoleteJob,
      );
    }
  }

  const failedAt = parseTimestamp(data.failedAt);
  if (failedAt !== null && now - failedAt > maxReplayAgeMs) {
    return verdict(
      DeadLetterClassification.Expired,
      DeadLetterClassifierRule.TickSuperseded,
      'Tick superado: execucoes posteriores do mesmo job ja rodaram sobre o estado atual',
      'discard',
      DeadLetterDiscardCategory.ObsoleteJob,
    );
  }

  return verdict(
    DeadLetterClassification.ReplaySafe,
    DeadLetterClassifierRule.ReplaySafeDefault,
    'Job do contrato, envelope v2, dentro do horizonte: replay e idempotente por desenho',
    'redrive',
    null,
  );
}

/**
 * Combinacao de vereditos de um GRUPO (par legado v1/v2 compartilha grupo e e
 * resolvido numa decisao so): vale o veredito mais severo, porque resolver o
 * grupo age sobre TODOS os envelopes dele.
 */
export function mostSevereVerdict(
  verdicts: readonly DeadLetterVerdict[],
): DeadLetterVerdict {
  if (verdicts.length === 0) {
    throw new Error('mostSevereVerdict exige ao menos um veredito');
  }
  return verdicts.reduce((worst, candidate) =>
    CLASSIFICATION_SEVERITY[candidate.classification] >
    CLASSIFICATION_SEVERITY[worst.classification]
      ? candidate
      : worst,
  );
}

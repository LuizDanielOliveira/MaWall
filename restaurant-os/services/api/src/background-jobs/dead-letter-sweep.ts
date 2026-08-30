import {
  BackgroundJobName,
  DEAD_LETTER_BATCH_MAX_GROUPS,
  type RedriveActor,
} from './background-jobs.types';
import {
  classifyDeadLetterEnvelope,
  DeadLetterClassification,
  isWellFormedDeadLetterEnvelope,
  mostSevereVerdict,
  type DeadLetterClassifierOptions,
  type DeadLetterVerdict,
} from './dead-letter-classifier';
import {
  DeadLetterDisposition,
  deadLetterDisposition,
} from './dead-letter-disposition';

/**
 * O PLANEJADOR da faxina: funcao pura sobre envelopes lidos da fila.
 *
 * Ele nao escreve, nao conecta e nao decide sozinho o que e descartavel — as
 * duas decisoes vem de onde ja moravam: o veredito do classificador
 * (`dead-letter-classifier.ts`, 7 regras, uma copia so) e a disposicao por
 * tarefa (`dead-letter-disposition.ts`, a fronteira). O que este arquivo
 * acrescenta e a JUNCAO das duas, o agrupamento e os limites de uma passada.
 */

/** Ator da faxina. Nao ha usuario: quem pediu foi o relogio. */
export const DEAD_LETTER_SWEEP_ACTOR: RedriveActor = {
  // A fila de mortos e da PLATAFORMA, nao de um cliente: nenhum tenant pediu
  // este descarte e nenhum tenant deveria ve-lo na propria auditoria.
  tenantId: 'platform',
  branchId: null,
  userId: 'system:dead-letter-sweep',
};

export const DEAD_LETTER_SWEEP_REASON =
  'Faxina automatica: tique expirado de tarefa que a proxima execucao refaz inteira';

/** Teto de grupos resolvidos por passada. Uma passada tem custo previsivel. */
export const DEAD_LETTER_SWEEP_MAX_GROUPS = DEAD_LETTER_BATCH_MAX_GROUPS;

/** Teto de envelopes lidos por passada. Acima disso, a proxima continua. */
export const DEAD_LETTER_SWEEP_MAX_SCAN = 5_000;

export interface DeadLetterSweepEnvelope {
  id: string;
  data: unknown;
}

export interface DeadLetterSweepBatch {
  sourceJobName: BackgroundJobName;
  /** Um id representativo por GRUPO — o lote resolve o grupo inteiro. */
  deadLetterJobIds: string[];
}

export interface DeadLetterSweepJobTotals {
  automatic: number;
  awaitingHuman: number;
}

/**
 * Por que um grupo ficou para o humano. Sao os unicos quatro motivos
 * possiveis, e a tela precisa deles para nao dizer "restaram 3" sem dizer 3
 * do que.
 */
export const DeadLetterSweepHold = {
  /** Veredito POISON: envelope malformado, legado, job fora do contrato. */
  Poison: 'POISON',
  /** Ainda dentro do horizonte: reprocessar pode valer. */
  ReplaySafe: 'REPLAY_SAFE',
  /** Expirado, mas a tarefa toca dinheiro. */
  Money: 'MONEY',
  /** Expirado, mas a tarefa entrega a terceiro. */
  HumanOnly: 'HUMAN_ONLY',
} as const;

export type DeadLetterSweepHold =
  (typeof DeadLetterSweepHold)[keyof typeof DeadLetterSweepHold];

export interface DeadLetterSweepPlan {
  scannedEnvelopes: number;
  groups: number;
  automaticGroups: number;
  awaitingHumanGroups: number;
  /** Grupos automaticos que NAO couberam nesta passada. */
  truncatedByLimit: boolean;
  batches: DeadLetterSweepBatch[];
  byRule: Record<string, number>;
  byJob: Record<string, DeadLetterSweepJobTotals>;
  awaitingHumanReasons: Record<string, number>;
  oldestAwaitingHumanAt: string | null;
  newestAwaitingHumanAt: string | null;
}

export interface DeadLetterSweepPlanOptions extends DeadLetterClassifierOptions {
  /** Teto de grupos adotados por passada (default: teto do lote). */
  maxGroups?: number;
}

/** Por que uma passada nao fez trabalho nenhum. `null` = ela rodou. */
export type DeadLetterSweepSkip =
  'disabled' | 'discard-disabled' | 'queue-unavailable' | 'fenced';

export interface DeadLetterSweepReport {
  ranAt: string;
  skipped: DeadLetterSweepSkip | null;
  scannedEnvelopes: number;
  /** A varredura chegou ao fim da fila: os numeros abaixo sao do acervo todo. */
  scanExhausted: boolean;
  groups: number;
  automaticGroups: number;
  awaitingHumanGroups: number;
  truncatedByLimit: boolean;
  discardedGroups: number;
  alreadyResolvedGroups: number;
  failedGroups: number;
  removedDeadLetterCount: number;
  removedSourceCount: number;
  byJob: Record<string, DeadLetterSweepJobTotals>;
  awaitingHumanReasons: Record<string, number>;
  failures: Record<string, number>;
}

/**
 * O RETRATO que a tela le. Ele responde as duas perguntas que a lista de 100
 * envelopes nunca respondeu: quantos existem de verdade, e quantos exigem uma
 * pessoa. `scanExhausted` diz se `awaitingHumanGroups` e exato ou um piso.
 */
export interface DeadLetterSummary {
  measuredAt: string;
  /** Envelopes na fila AGORA — nao o tamanho da pagina. */
  total: number;
  scannedEnvelopes: number;
  scanExhausted: boolean;
  groups: number;
  automaticGroups: number;
  awaitingHumanGroups: number;
  awaitingHumanReasons: Record<string, number>;
  oldestAwaitingHumanAt: string | null;
  newestAwaitingHumanAt: string | null;
  byJob: Record<string, DeadLetterSweepJobTotals>;
  automatic: {
    /** A faxina esta ligada neste ambiente? */
    enabled: boolean;
    /** Quando desligada, qual porta esta fechada. */
    reason: DeadLetterSweepSkip | null;
  };
  classifierHorizon: { maxSlotAgeMs: number; maxReplayAgeMs: number };
}

interface SweepGroup {
  envelopeIds: string[];
  verdicts: DeadLetterVerdict[];
  sourceJobNames: Set<string>;
  failedAt: number[];
}

function holdReason(
  verdict: DeadLetterVerdict,
  sourceJobNames: ReadonlySet<string>,
): DeadLetterSweepHold | null {
  if (verdict.classification === DeadLetterClassification.Poison) {
    return DeadLetterSweepHold.Poison;
  }
  if (verdict.classification === DeadLetterClassification.ReplaySafe) {
    return DeadLetterSweepHold.ReplaySafe;
  }
  // Expirado. Resolver o grupo age sobre TODOS os envelopes dele, entao basta
  // um nome fora da classe auto-superavel para o grupo inteiro ficar.
  for (const name of sourceJobNames) {
    const disposition = deadLetterDisposition(name);
    if (disposition === DeadLetterDisposition.Money) {
      return DeadLetterSweepHold.Money;
    }
    if (disposition !== DeadLetterDisposition.SelfSuperseding) {
      return DeadLetterSweepHold.HumanOnly;
    }
  }
  return null;
}

export function planDeadLetterSweep(
  envelopes: readonly DeadLetterSweepEnvelope[],
  options: DeadLetterSweepPlanOptions = {},
): DeadLetterSweepPlan {
  const maxGroups = options.maxGroups ?? DEAD_LETTER_SWEEP_MAX_GROUPS;
  const classifierOptions: DeadLetterClassifierOptions = {
    now: options.now,
    maxSlotAgeMs: options.maxSlotAgeMs,
    maxReplayAgeMs: options.maxReplayAgeMs,
  };

  const groups = new Map<string, SweepGroup>();
  for (const envelope of envelopes) {
    const data: unknown = envelope.data;
    const verdict = classifyDeadLetterEnvelope(data, classifierOptions);
    // Sem forma nao ha identidade de grupo: cada malformado e um grupo proprio,
    // e o veredito dele ja e POISON — ninguem o adota automaticamente.
    let groupId = `malformed:${envelope.id}`;
    let sourceJobName = 'unknown';
    let failedAt = Number.NaN;
    if (isWellFormedDeadLetterEnvelope(data)) {
      groupId = `${data.sourceQueue}:${data.sourceJobRef}:${data.attempts}`;
      sourceJobName = data.sourceJobName;
      failedAt = Date.parse(data.failedAt);
    }

    const existing = groups.get(groupId);
    if (existing) {
      existing.envelopeIds.push(envelope.id);
      existing.verdicts.push(verdict);
      existing.sourceJobNames.add(sourceJobName);
      if (!Number.isNaN(failedAt)) existing.failedAt.push(failedAt);
    } else {
      groups.set(groupId, {
        envelopeIds: [envelope.id],
        verdicts: [verdict],
        sourceJobNames: new Set([sourceJobName]),
        failedAt: Number.isNaN(failedAt) ? [] : [failedAt],
      });
    }
  }

  const byRule: Record<string, number> = {};
  const byJob: Record<string, DeadLetterSweepJobTotals> = {};
  const awaitingHumanReasons: Record<string, number> = {};
  const adoptedByJob = new Map<BackgroundJobName, string[]>();
  let automaticGroups = 0;
  let awaitingHumanGroups = 0;
  let adopted = 0;
  let truncatedByLimit = false;
  let oldestAwaitingHumanAt: number | null = null;
  let newestAwaitingHumanAt: number | null = null;

  const orderedGroupIds = [...groups.keys()].sort();
  for (const groupId of orderedGroupIds) {
    const group = groups.get(groupId)!;
    const verdict = mostSevereVerdict(group.verdicts);
    byRule[verdict.rule] = (byRule[verdict.rule] ?? 0) + 1;
    const hold = holdReason(verdict, group.sourceJobNames);
    const jobLabel = [...group.sourceJobNames].sort().join('+');
    const totals = (byJob[jobLabel] ??= { automatic: 0, awaitingHuman: 0 });

    if (hold) {
      awaitingHumanGroups += 1;
      totals.awaitingHuman += 1;
      awaitingHumanReasons[hold] = (awaitingHumanReasons[hold] ?? 0) + 1;
      for (const failedAt of group.failedAt) {
        if (
          oldestAwaitingHumanAt === null ||
          failedAt < oldestAwaitingHumanAt
        ) {
          oldestAwaitingHumanAt = failedAt;
        }
        if (
          newestAwaitingHumanAt === null ||
          failedAt > newestAwaitingHumanAt
        ) {
          newestAwaitingHumanAt = failedAt;
        }
      }
      continue;
    }

    automaticGroups += 1;
    totals.automatic += 1;
    if (adopted >= maxGroups) {
      truncatedByLimit = true;
      continue;
    }
    adopted += 1;
    // Uma tarefa so por grupo automatico: `holdReason` ja recusou grupo com
    // mais de um nome fora da classe, e a classe exige nome do contrato.
    const [sourceJobName] = [...group.sourceJobNames];
    const bucket = adoptedByJob.get(sourceJobName as BackgroundJobName) ?? [];
    bucket.push([...group.envelopeIds].sort()[0]);
    adoptedByJob.set(sourceJobName as BackgroundJobName, bucket);
  }

  const batches: DeadLetterSweepBatch[] = [...adoptedByJob.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([sourceJobName, deadLetterJobIds]) => ({
      sourceJobName,
      deadLetterJobIds: [...deadLetterJobIds].sort(),
    }));

  return {
    scannedEnvelopes: envelopes.length,
    groups: groups.size,
    automaticGroups,
    awaitingHumanGroups,
    truncatedByLimit,
    batches,
    byRule,
    byJob,
    awaitingHumanReasons,
    oldestAwaitingHumanAt:
      oldestAwaitingHumanAt === null
        ? null
        : new Date(oldestAwaitingHumanAt).toISOString(),
    newestAwaitingHumanAt:
      newestAwaitingHumanAt === null
        ? null
        : new Date(newestAwaitingHumanAt).toISOString(),
  };
}

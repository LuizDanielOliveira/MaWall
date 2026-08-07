import { createHash, randomUUID } from 'node:crypto';
import {
  DEAD_LETTER_BATCH_MAX_GROUPS,
  type DeadLetterDiscardCategory,
  type BackgroundJobName,
  type BackgroundSourceQueueName,
  type DeadLetterBatchReport,
  type DiscardDeadLetterBatchRequest,
  type RedriveActor,
  type RedriveBatchRequest,
} from './background-jobs.types';
import {
  classifyDeadLetterEnvelope,
  isWellFormedDeadLetterEnvelope,
  mostSevereVerdict,
  type DeadLetterClassifierOptions,
  type DeadLetterRecommendedAction,
  type DeadLetterVerdict,
} from './dead-letter-classifier';
import type { BackgroundJobsRedisOps } from './redis-ops';

/**
 * Camada de CAMPANHA sobre o lote de resolucao da DLQ.
 *
 * O motor de lote (BackgroundJobsService.{redrive,discard}DeadLetterBatch)
 * resolve ate 200 grupos por chamada, com lock, journal duravel e auditoria
 * POR GRUPO. O runner nao cria nenhum caminho de escrita novo: ele enumera a
 * DLQ (somente leitura), classifica cada envelope com regras explicitas,
 * registra cada decisao num journal proprio (o checkpoint da campanha) e
 * dirige o motor de lote em janelas, sob um fence de OPERACAO que impede duas
 * campanhas concorrentes sobre o mesmo escopo.
 */

export const DRAIN_DEFAULT_WINDOW_SIZE = 100;
export const DRAIN_FENCE_TTL_MS = 15 * 60 * 1_000;
/** Mesmos estados que o motor de lote considera parte da DLQ. */
export const DRAIN_DLQ_STATES = [
  'wait',
  'active',
  'delayed',
  'failed',
  'paused',
  'prioritized',
  'waiting-children',
] as const;

export interface DrainScope {
  sourceJobName: BackgroundJobName | 'unknown';
  sourceQueue: BackgroundSourceQueueName | null;
  attempts: number | null;
}

export interface DrainPolicy {
  replaySafe: 'redrive' | 'quarantine';
  expired: 'discard' | 'quarantine';
  poison: 'discard' | 'quarantine';
  expiredCategory: DeadLetterDiscardCategory;
  /** Obrigatoria quando poison=discard; descarte de poison e decisao humana. */
  poisonCategory: DeadLetterDiscardCategory | null;
}

export interface DrainClassifierConfig {
  maxSlotAgeMs?: number;
  maxReplayAgeMs?: number;
}

export interface DrainCampaignConfig {
  campaignId: string;
  mode: 'dry-run' | 'execute';
  scope: DrainScope;
  policy: DrainPolicy;
  reason: string;
  actor: RedriveActor;
  windowSize: number;
  queuePrefix: string;
  classifier: DrainClassifierConfig;
}

export interface DrainInventoryEnvelope {
  id: string;
  data: unknown;
}

/** Enumeracao SOMENTE LEITURA da DLQ, paginada como o motor de lote pagina. */
export interface DrainInventorySource {
  page(start: number, end: number): Promise<DrainInventoryEnvelope[]>;
}

export interface DeadLetterDrainExecutor {
  redriveDeadLetterBatch(
    input: RedriveBatchRequest,
  ): Promise<DeadLetterBatchReport>;
  discardDeadLetterBatch(
    input: DiscardDeadLetterBatchRequest,
  ): Promise<DeadLetterBatchReport>;
}

export type DrainFenceOps = Pick<
  BackgroundJobsRedisOps,
  'get' | 'set' | 'eval'
>;

export interface DrainJournalCampaignEntry {
  type: 'campaign';
  v: 1;
  campaignId: string;
  scopeHash: string;
  config: DrainCampaignConfig;
  startedAt: string;
}

export interface DrainJournalDecisionEntry {
  type: 'decision';
  campaignId: string;
  groupId: string;
  envelopeIds: string[];
  representativeId: string;
  sourceJobName: string;
  classification: string;
  rule: string;
  classifierReason: string;
  action: DeadLetterRecommendedAction;
  operatorReason: string;
  actor: RedriveActor;
  dryRun: boolean;
  at: string;
}

export interface DrainJournalWindowEntry {
  type: 'window';
  campaignId: string;
  index: number;
  action: 'redrive' | 'discard';
  category: string | null;
  requestedIds: string[];
  items: Array<{
    deadLetterJobId: string;
    status: string;
    removedDeadLetterCount: number;
    removedSourceCount: number;
    failureReason: string | null;
  }>;
  totals: DeadLetterBatchReport['totals'];
  at: string;
}

export interface DrainJournalResumeEntry {
  type: 'resume';
  campaignId: string;
  previouslyResolvedGroups: number;
  at: string;
}

export interface DrainJournalInventoryEntry {
  type: 'inventory';
  campaignId: string;
  scannedEnvelopes: number;
  inScopeEnvelopes: number;
  outOfScopeEnvelopes: number;
  groups: number;
  at: string;
}

export interface DrainJournalSummaryEntry {
  type: 'summary';
  campaignId: string;
  report: DrainCampaignReport;
  at: string;
}

export type DrainJournalEntry =
  | DrainJournalCampaignEntry
  | DrainJournalDecisionEntry
  | DrainJournalWindowEntry
  | DrainJournalResumeEntry
  | DrainJournalInventoryEntry
  | DrainJournalSummaryEntry;

/**
 * Journal em append-only: e o checkpoint da campanha. Cada janela executada e
 * gravada ANTES da proxima comecar; morrer no meio deixa o arquivo integro ate
 * a ultima janela concluida, e o resume recomeca dali.
 */
export interface DrainJournal {
  append(entry: DrainJournalEntry): void;
  readAll(): DrainJournalEntry[];
}

export interface DrainExecutedTotals {
  windows: number;
  resolved: number;
  alreadyResolved: number;
  failed: number;
  removedDeadLetterCount: number;
  removedSourceCount: number;
}

export interface DrainCampaignReport {
  campaignId: string;
  mode: 'dry-run' | 'execute';
  scope: DrainScope;
  policy: DrainPolicy;
  inventory: {
    scannedEnvelopes: number;
    inScopeEnvelopes: number;
    outOfScopeEnvelopes: number;
    groups: number;
    byClassification: Record<string, number>;
    byRule: Record<string, number>;
  };
  planned: { redrive: number; discard: number; quarantine: number };
  executed: DrainExecutedTotals & {
    byAction: {
      redrive: Omit<DrainExecutedTotals, 'windows'>;
      discard: Omit<DrainExecutedTotals, 'windows'>;
    };
  };
  quarantinedGroups: number;
  failures: Record<string, number>;
  resumed: boolean;
  finishedAt: string;
}

export class DrainFencedError extends Error {
  constructor(
    readonly owner: {
      campaignId: string;
      userId: string;
      acquiredAt: string;
    } | null,
  ) {
    super(
      owner
        ? `Ja existe uma campanha de drenagem ativa neste escopo (campaignId=${owner.campaignId}, operador=${owner.userId}, desde ${owner.acquiredAt})`
        : 'Ja existe uma campanha de drenagem ativa neste escopo',
    );
    this.name = 'DrainFencedError';
  }
}

export class DrainJournalMismatchError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DrainJournalMismatchError';
  }
}

/** Sinal cooperativo de pausa: lancado entre janelas, nunca no meio de uma. */
export class DrainPauseRequested extends Error {
  constructor() {
    super('Campanha pausada por pedido do operador');
    this.name = 'DrainPauseRequested';
  }
}

export interface DrainRunnerHooks {
  /**
   * Chamado apos cada janela ser executada E journalada. Lancar aqui simula
   * (ou implementa) interrupcao no meio da campanha; o teste de resume usa
   * exatamente este ponto.
   */
  afterWindow?(entry: DrainJournalWindowEntry): void | Promise<void>;
  /** Retornar true pausa a campanha ANTES da proxima janela. */
  pauseRequested?(): boolean;
}

export interface DeadLetterDrainRunnerDeps {
  executor: DeadLetterDrainExecutor;
  inventory: DrainInventorySource;
  /** Necessario apenas no modo execute; dry-run nao escreve nada. */
  fence: DrainFenceOps | null;
  journal: DrainJournal;
  hooks?: DrainRunnerHooks;
  now?: () => Date;
  pageSize?: number;
}

export function drainScopeHash(scope: DrainScope, policy: DrainPolicy): string {
  return createHash('sha256')
    .update(
      JSON.stringify({
        sourceJobName: scope.sourceJobName,
        sourceQueue: scope.sourceQueue,
        attempts: scope.attempts,
        policy,
      }),
    )
    .digest('hex');
}

export function createDrainCampaignConfig(
  input: Omit<
    DrainCampaignConfig,
    'campaignId' | 'windowSize' | 'queuePrefix' | 'classifier'
  > &
    Partial<
      Pick<
        DrainCampaignConfig,
        'campaignId' | 'windowSize' | 'queuePrefix' | 'classifier'
      >
    >,
): DrainCampaignConfig {
  const windowSize = input.windowSize ?? DRAIN_DEFAULT_WINDOW_SIZE;
  if (
    !Number.isSafeInteger(windowSize) ||
    windowSize < 1 ||
    windowSize > DEAD_LETTER_BATCH_MAX_GROUPS
  ) {
    throw new Error(
      `windowSize deve estar entre 1 e ${DEAD_LETTER_BATCH_MAX_GROUPS}`,
    );
  }
  if (input.policy.poison === 'discard' && !input.policy.poisonCategory) {
    throw new Error(
      'policy.poisonCategory e obrigatoria quando poison=discard: descartar poison e decisao humana explicita',
    );
  }
  return {
    campaignId: input.campaignId ?? randomUUID(),
    mode: input.mode,
    scope: input.scope,
    policy: input.policy,
    reason: input.reason,
    actor: input.actor,
    windowSize,
    queuePrefix: input.queuePrefix ?? 'restaurant-os',
    classifier: input.classifier ?? {},
  };
}

/**
 * Header UNICO da campanha. Um journal pertence a UMA campanha (run() recusa
 * reuso); um arquivo com dois headers e um journal misturado — consolidar ou
 * retomar a partir do "primeiro" header mentiria sobre modo e politica, entao
 * a unica resposta honesta e recusar e pedir arquivos separados.
 */
function requireSingleCampaignHeader(
  entries: readonly DrainJournalEntry[],
  missingMessage: string,
): DrainJournalCampaignEntry {
  const headers = entries.filter(
    (entry): entry is DrainJournalCampaignEntry => entry.type === 'campaign',
  );
  if (headers.length === 0) {
    throw new DrainJournalMismatchError(missingMessage);
  }
  if (headers.length > 1) {
    const campaigns = [
      ...new Set(headers.map((header) => header.campaignId)),
    ].join(', ');
    throw new DrainJournalMismatchError(
      `Journal contem ${headers.length} headers de campanha (${campaigns}); ` +
        'cada campanha exige um arquivo proprio de --journal — separe os ' +
        'arquivos, nao reuse o mesmo entre inventory/drain/execute',
    );
  }
  return headers[0];
}

/** Reconstroi a configuracao a partir do header do journal (base do resume). */
export function drainConfigFromJournal(
  entries: readonly DrainJournalEntry[],
): DrainCampaignConfig {
  return requireSingleCampaignHeader(
    entries,
    'Journal sem header de campanha; nada para retomar',
  ).config;
}

interface DrainGroupDecision {
  groupId: string;
  envelopeIds: string[];
  representativeId: string;
  sourceJobName: string;
  verdict: DeadLetterVerdict;
  action: DeadLetterRecommendedAction;
  discardCategory: DeadLetterDiscardCategory | null;
}

interface DrainInventoryResult {
  scannedEnvelopes: number;
  inScopeEnvelopes: number;
  outOfScopeEnvelopes: number;
  decisions: DrainGroupDecision[];
}

interface DrainFenceOwner {
  token: string;
  campaignId: string;
  userId: string;
  acquiredAt: string;
}

const FENCE_RENEW_SCRIPT = `
if redis.call('get', KEYS[1]) == ARGV[1] then
  return redis.call('pexpire', KEYS[1], ARGV[2])
end
return 0
`;

const FENCE_RELEASE_SCRIPT = `
if redis.call('get', KEYS[1]) == ARGV[1] then
  return redis.call('del', KEYS[1])
end
return 0
`;

/**
 * Takeover por CAS: somente o RESUME da MESMA campanha pode romper um fence
 * orfao (processo morto sem liberar). Duas retomadas simultaneas disputam o
 * CAS e apenas uma vence.
 */
const FENCE_TAKEOVER_SCRIPT = `
if redis.call('get', KEYS[1]) == ARGV[1] then
  redis.call('set', KEYS[1], ARGV[2], 'PX', ARGV[3])
  return 1
end
return 0
`;

class DrainFence {
  private readonly key: string;
  /** Valor EXATO gravado no Redis; renovacao e release comparam com ele. */
  private value: string | null = null;

  constructor(
    private readonly ops: DrainFenceOps,
    private readonly config: DrainCampaignConfig,
    scopeHash: string,
    private readonly now: () => Date,
    private readonly ttlMs = DRAIN_FENCE_TTL_MS,
  ) {
    this.key = `${config.queuePrefix}:ops:dlq-drain:campaign-v1:${scopeHash.slice(0, 32)}`;
  }

  private newOwnerValue(): string {
    const owner: DrainFenceOwner = {
      token: randomUUID(),
      campaignId: this.config.campaignId,
      userId: this.config.actor.userId,
      acquiredAt: this.now().toISOString(),
    };
    return JSON.stringify(owner);
  }

  async acquire(allowSameCampaignTakeover: boolean): Promise<void> {
    const candidate = this.newOwnerValue();
    const acquired = await this.ops.set(
      this.key,
      candidate,
      'PX',
      this.ttlMs,
      'NX',
    );
    if (acquired === 'OK') {
      this.value = candidate;
      return;
    }

    const raw = await this.ops.get(this.key);
    const owner = parseFenceOwner(raw);
    if (
      allowSameCampaignTakeover &&
      raw !== null &&
      owner?.campaignId === this.config.campaignId
    ) {
      const taken = await this.ops.eval(
        FENCE_TAKEOVER_SCRIPT,
        1,
        this.key,
        raw,
        candidate,
        String(this.ttlMs),
      );
      if (Number(taken) === 1) {
        this.value = candidate;
        return;
      }
    }
    throw new DrainFencedError(
      owner
        ? {
            campaignId: owner.campaignId,
            userId: owner.userId,
            acquiredAt: owner.acquiredAt,
          }
        : null,
    );
  }

  async heartbeat(): Promise<void> {
    if (!this.value) throw new Error('Fence de campanha nao adquirido');
    const renewed = await this.ops.eval(
      FENCE_RENEW_SCRIPT,
      1,
      this.key,
      this.value,
      String(this.ttlMs),
    );
    if (Number(renewed) !== 1) {
      throw new DrainFencedError(parseFenceOwner(await this.ops.get(this.key)));
    }
  }

  async release(): Promise<void> {
    if (!this.value) return;
    await this.ops.eval(FENCE_RELEASE_SCRIPT, 1, this.key, this.value);
  }
}

function parseFenceOwner(raw: string | null): DrainFenceOwner | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<DrainFenceOwner>;
    if (
      typeof parsed.token === 'string' &&
      typeof parsed.campaignId === 'string' &&
      typeof parsed.userId === 'string' &&
      typeof parsed.acquiredAt === 'string'
    ) {
      return parsed as DrainFenceOwner;
    }
  } catch {
    /* valor estranho no fence: tratado como dono desconhecido */
  }
  return null;
}

export class DeadLetterDrainRunner {
  private readonly now: () => Date;
  private readonly pageSize: number;

  constructor(
    private readonly config: DrainCampaignConfig,
    private readonly deps: DeadLetterDrainRunnerDeps,
  ) {
    this.now = deps.now ?? (() => new Date());
    this.pageSize = deps.pageSize ?? 100;
  }

  /**
   * Inicia uma campanha nova. Dry-run e o padrao de quem monta o config.
   *
   * Um journal serve a UMA campanha: reusar o arquivo de outra campanha e
   * recusado AQUI, antes de adquirir fence ou escrever qualquer linha. Sem
   * esta recusa, consolidate/resume leriam o header da campanha ANTIGA e o
   * relatorio final mentiria (ex.: "dry-run, nada foi escrito" logo depois de
   * um execute destrutivo) e o resume ficaria inoperante.
   */
  async run(): Promise<DrainCampaignReport> {
    const used = this.deps.journal
      .readAll()
      .find(
        (entry): entry is DrainJournalCampaignEntry =>
          entry.type === 'campaign',
      );
    if (used) {
      throw new DrainJournalMismatchError(
        `Journal ja pertence a campanha ${used.campaignId} ` +
          `(modo ${used.config.mode}); cada campanha exige um arquivo novo ` +
          'em --journal. Para retomar uma campanha execute interrompida, ' +
          'use resume; para o relatorio dela, use report.',
      );
    }
    return this.execute(false);
  }

  /**
   * Retoma uma campanha interrompida a partir do journal. Reexecutar uma
   * janela que ja tinha sido concluida e seguro: o motor de lote devolve
   * ALREADY_RESOLVED sem nenhuma escrita nova.
   */
  async resume(): Promise<DrainCampaignReport> {
    const previous = this.deps.journal.readAll();
    const header = requireSingleCampaignHeader(
      previous,
      'Journal sem header de campanha; use run() para iniciar',
    );
    if (header.campaignId !== this.config.campaignId) {
      throw new DrainJournalMismatchError(
        `Journal pertence a campanha ${header.campaignId}, nao a ${this.config.campaignId}`,
      );
    }
    const expectedHash = drainScopeHash(this.config.scope, this.config.policy);
    if (header.scopeHash !== expectedHash) {
      throw new DrainJournalMismatchError(
        'Escopo/politica divergem do journal; retomar exige a MESMA decisao aprovada',
      );
    }
    return this.execute(true, previous);
  }

  private async execute(
    resumed: boolean,
    previousEntries: DrainJournalEntry[] = [],
  ): Promise<DrainCampaignReport> {
    const scopeHash = drainScopeHash(this.config.scope, this.config.policy);
    const executeMode = this.config.mode === 'execute';

    let fence: DrainFence | null = null;
    if (executeMode) {
      if (!this.deps.fence) {
        throw new Error('Modo execute exige fence (Redis) configurado');
      }
      fence = new DrainFence(this.deps.fence, this.config, scopeHash, this.now);
      await fence.acquire(resumed);
    }

    // Interrupcao/pausa NAO libera o fence: o dono continua sendo esta
    // campanha ate o resume (takeover por campaignId) ou o TTL expirar.
    // Liberar em erro abriria janela para uma segunda campanha concorrente
    // enquanto o operador ainda considera esta como "em andamento".
    {
      const doneGroups = new Set<string>();
      let windowIndex = -1;
      if (resumed) {
        for (const entry of previousEntries) {
          if (entry.type !== 'window') continue;
          windowIndex = Math.max(windowIndex, entry.index);
          for (const item of entry.items) {
            if (
              item.status === 'RESOLVED' ||
              item.status === 'ALREADY_RESOLVED'
            ) {
              doneGroups.add(item.deadLetterJobId);
            }
          }
        }
        this.deps.journal.append({
          type: 'resume',
          campaignId: this.config.campaignId,
          previouslyResolvedGroups: doneGroups.size,
          at: this.now().toISOString(),
        });
      } else {
        this.deps.journal.append({
          type: 'campaign',
          v: 1,
          campaignId: this.config.campaignId,
          scopeHash,
          config: this.config,
          startedAt: this.now().toISOString(),
        });
      }

      const inventory = await this.classifyInventory();
      this.deps.journal.append({
        type: 'inventory',
        campaignId: this.config.campaignId,
        scannedEnvelopes: inventory.scannedEnvelopes,
        inScopeEnvelopes: inventory.inScopeEnvelopes,
        outOfScopeEnvelopes: inventory.outOfScopeEnvelopes,
        groups: inventory.decisions.length,
        at: this.now().toISOString(),
      });
      const pending = inventory.decisions.filter(
        (decision) => !doneGroups.has(decision.representativeId),
      );
      for (const decision of pending) {
        this.deps.journal.append({
          type: 'decision',
          campaignId: this.config.campaignId,
          groupId: decision.groupId,
          envelopeIds: decision.envelopeIds,
          representativeId: decision.representativeId,
          sourceJobName: decision.sourceJobName,
          classification: decision.verdict.classification,
          rule: decision.verdict.rule,
          classifierReason: decision.verdict.reason,
          action: decision.action,
          operatorReason: this.config.reason,
          actor: this.config.actor,
          dryRun: !executeMode,
          at: this.now().toISOString(),
        });
      }

      if (executeMode && fence) {
        const windows = this.planWindows(pending);
        for (const window of windows) {
          if (this.deps.hooks?.pauseRequested?.()) {
            throw new DrainPauseRequested();
          }
          windowIndex += 1;
          await fence.heartbeat();
          const report = await this.executeWindow(window);
          const entry: DrainJournalWindowEntry = {
            type: 'window',
            campaignId: this.config.campaignId,
            index: windowIndex,
            action: window.action,
            category: window.category,
            requestedIds: window.ids,
            items: report.items.map((item) => ({
              deadLetterJobId: item.deadLetterJobId,
              status: item.status,
              removedDeadLetterCount: item.removedDeadLetterCount,
              removedSourceCount: item.removedSourceCount,
              failureReason: item.failureReason,
            })),
            totals: report.totals,
            at: this.now().toISOString(),
          };
          this.deps.journal.append(entry);
          await this.deps.hooks?.afterWindow?.(entry);
        }
      }

      const report = consolidateDrainJournal(this.deps.journal.readAll(), {
        finishedAt: this.now().toISOString(),
      });
      this.deps.journal.append({
        type: 'summary',
        campaignId: this.config.campaignId,
        report,
        at: this.now().toISOString(),
      });
      if (fence) await fence.release();
      return report;
    }
  }

  private async classifyInventory(): Promise<DrainInventoryResult> {
    const groups = new Map<
      string,
      {
        envelopeIds: string[];
        sourceJobName: string;
        verdicts: DeadLetterVerdict[];
      }
    >();
    const classifierOptions: DeadLetterClassifierOptions = {
      now: this.now(),
      maxSlotAgeMs: this.config.classifier.maxSlotAgeMs,
      maxReplayAgeMs: this.config.classifier.maxReplayAgeMs,
    };
    let scanned = 0;
    let inScope = 0;
    let start = 0;
    for (;;) {
      const page = await this.deps.inventory.page(
        start,
        start + this.pageSize - 1,
      );
      scanned += page.length;
      for (const envelope of page) {
        const grouped = this.groupEnvelope(envelope, classifierOptions);
        if (!grouped) continue;
        inScope += 1;
        const existing = groups.get(grouped.groupId);
        if (existing) {
          existing.envelopeIds.push(envelope.id);
          existing.verdicts.push(grouped.verdict);
        } else {
          groups.set(grouped.groupId, {
            envelopeIds: [envelope.id],
            sourceJobName: grouped.sourceJobName,
            verdicts: [grouped.verdict],
          });
        }
      }
      if (page.length < this.pageSize) break;
      start += page.length;
    }

    const decisions: DrainGroupDecision[] = [];
    for (const [groupId, group] of groups) {
      const verdict = mostSevereVerdict(group.verdicts);
      const { action, discardCategory } = this.actionFor(verdict);
      const envelopeIds = [...group.envelopeIds].sort();
      decisions.push({
        groupId,
        envelopeIds,
        representativeId: envelopeIds[0],
        sourceJobName: group.sourceJobName,
        verdict,
        action,
        discardCategory,
      });
    }
    decisions.sort((left, right) => left.groupId.localeCompare(right.groupId));
    return {
      scannedEnvelopes: scanned,
      inScopeEnvelopes: inScope,
      outOfScopeEnvelopes: scanned - inScope,
      decisions,
    };
  }

  private groupEnvelope(
    envelope: DrainInventoryEnvelope,
    classifierOptions: DeadLetterClassifierOptions,
  ): {
    groupId: string;
    sourceJobName: string;
    verdict: DeadLetterVerdict;
  } | null {
    const verdict = classifyDeadLetterEnvelope(
      envelope.data,
      classifierOptions,
    );
    if (!isWellFormedDeadLetterEnvelope(envelope.data)) {
      // Sem forma nao ha identidade de grupo nem filtro de escopo confiavel;
      // cada envelope malformado vira uma decisao propria de quarentena,
      // dentro de QUALQUER escopo (alguem precisa ve-lo no relatorio).
      return {
        groupId: `malformed:${envelope.id}`,
        sourceJobName: 'unknown',
        verdict,
      };
    }
    const data = envelope.data;
    const { scope } = this.config;
    if (data.sourceJobName !== scope.sourceJobName) return null;
    if (scope.sourceQueue !== null && data.sourceQueue !== scope.sourceQueue) {
      return null;
    }
    if (scope.attempts !== null && data.attempts !== scope.attempts)
      return null;
    return {
      groupId: `${data.sourceQueue}:${data.sourceJobRef}:${data.attempts}`,
      sourceJobName: data.sourceJobName,
      verdict,
    };
  }

  private actionFor(verdict: DeadLetterVerdict): {
    action: DeadLetterRecommendedAction;
    discardCategory: DeadLetterDiscardCategory | null;
  } {
    const { policy } = this.config;
    switch (verdict.classification) {
      case 'REPLAY_SAFE':
        return policy.replaySafe === 'redrive'
          ? { action: 'redrive', discardCategory: null }
          : { action: 'quarantine', discardCategory: null };
      case 'EXPIRED':
        return policy.expired === 'discard'
          ? { action: 'discard', discardCategory: policy.expiredCategory }
          : { action: 'quarantine', discardCategory: null };
      default:
        if (
          policy.poison === 'discard' &&
          policy.poisonCategory &&
          verdict.rule !== 'MALFORMED_ENVELOPE'
        ) {
          return { action: 'discard', discardCategory: policy.poisonCategory };
        }
        // Malformado nunca e descartavel pelo lote: o motor recusaria a
        // identidade de qualquer forma. Fica em quarentena com motivo.
        return { action: 'quarantine', discardCategory: null };
    }
  }

  private planWindows(decisions: readonly DrainGroupDecision[]): Array<{
    action: 'redrive' | 'discard';
    category: DeadLetterDiscardCategory | null;
    ids: string[];
  }> {
    const windows: Array<{
      action: 'redrive' | 'discard';
      category: DeadLetterDiscardCategory | null;
      ids: string[];
    }> = [];
    const chunk = (ids: string[]) => {
      const chunks: string[][] = [];
      for (let index = 0; index < ids.length; index += this.config.windowSize) {
        chunks.push(ids.slice(index, index + this.config.windowSize));
      }
      return chunks;
    };

    const redriveIds = decisions
      .filter((decision) => decision.action === 'redrive')
      .map((decision) => decision.representativeId);
    for (const ids of chunk(redriveIds)) {
      windows.push({ action: 'redrive', category: null, ids });
    }

    const discardByCategory = new Map<DeadLetterDiscardCategory, string[]>();
    for (const decision of decisions) {
      if (decision.action !== 'discard' || !decision.discardCategory) continue;
      const bucket = discardByCategory.get(decision.discardCategory) ?? [];
      bucket.push(decision.representativeId);
      discardByCategory.set(decision.discardCategory, bucket);
    }
    for (const [category, ids] of discardByCategory) {
      for (const chunked of chunk(ids)) {
        windows.push({ action: 'discard', category, ids: chunked });
      }
    }
    return windows;
  }

  private async executeWindow(window: {
    action: 'redrive' | 'discard';
    category: DeadLetterDiscardCategory | null;
    ids: string[];
  }): Promise<DeadLetterBatchReport> {
    const { scope, reason, actor } = this.config;
    if (window.action === 'redrive') {
      return this.deps.executor.redriveDeadLetterBatch({
        sourceJobName: scope.sourceJobName,
        sourceQueue: scope.sourceQueue,
        attempts: scope.attempts,
        deadLetterJobIds: window.ids,
        limit: window.ids.length,
        confirmation: `REDRIVE-BATCH:${scope.sourceJobName}`,
        reason,
        actor,
      });
    }
    if (!window.category) {
      throw new Error('Janela de descarte sem categoria');
    }
    return this.deps.executor.discardDeadLetterBatch({
      sourceJobName: scope.sourceJobName,
      sourceQueue: scope.sourceQueue,
      attempts: scope.attempts,
      deadLetterJobIds: window.ids,
      limit: window.ids.length,
      confirmation: `DISCARD-BATCH:${scope.sourceJobName}`,
      reason,
      category: window.category,
      actor,
    });
  }
}

/**
 * Relatorio final da campanha inteira, agregado do journal — nao de memoria.
 * Janelas repetidas (resume apos crash entre executar e journalar) sao
 * deduplicadas pelo ULTIMO status de cada grupo.
 */
export function consolidateDrainJournal(
  entries: readonly DrainJournalEntry[],
  options: { finishedAt?: string } = {},
): DrainCampaignReport {
  const header = requireSingleCampaignHeader(
    entries,
    'Journal sem header de campanha',
  );

  const decisions = new Map<string, DrainJournalDecisionEntry>();
  let lastInventory: DrainJournalInventoryEntry | null = null;
  for (const entry of entries) {
    if (entry.type === 'decision') decisions.set(entry.groupId, entry);
    if (entry.type === 'inventory') lastInventory = entry;
  }

  const lastStatusByGroup = new Map<
    string,
    {
      action: 'redrive' | 'discard';
      status: string;
      removedDeadLetterCount: number;
      removedSourceCount: number;
      failureReason: string | null;
    }
  >();
  let windows = 0;
  const resumed = entries.some((entry) => entry.type === 'resume');
  for (const entry of entries) {
    if (entry.type !== 'window') continue;
    windows += 1;
    for (const item of entry.items) {
      lastStatusByGroup.set(item.deadLetterJobId, {
        action: entry.action,
        status: item.status,
        removedDeadLetterCount: item.removedDeadLetterCount,
        removedSourceCount: item.removedSourceCount,
        failureReason: item.failureReason,
      });
    }
  }

  const byClassification: Record<string, number> = {};
  const byRule: Record<string, number> = {};
  const planned = { redrive: 0, discard: 0, quarantine: 0 };
  let inScopeEnvelopes = 0;
  for (const decision of decisions.values()) {
    byClassification[decision.classification] =
      (byClassification[decision.classification] ?? 0) + 1;
    byRule[decision.rule] = (byRule[decision.rule] ?? 0) + 1;
    planned[decision.action] += 1;
    inScopeEnvelopes += decision.envelopeIds.length;
  }

  const emptyActionTotals = () => ({
    resolved: 0,
    alreadyResolved: 0,
    failed: 0,
    removedDeadLetterCount: 0,
    removedSourceCount: 0,
  });
  const byAction = {
    redrive: emptyActionTotals(),
    discard: emptyActionTotals(),
  };
  const failures: Record<string, number> = {};
  for (const status of lastStatusByGroup.values()) {
    const bucket = byAction[status.action];
    bucket.removedDeadLetterCount += status.removedDeadLetterCount;
    bucket.removedSourceCount += status.removedSourceCount;
    if (status.status === 'RESOLVED') bucket.resolved += 1;
    else if (status.status === 'ALREADY_RESOLVED') bucket.alreadyResolved += 1;
    else {
      bucket.failed += 1;
      const reason = status.failureReason ?? 'Falha nao classificada';
      failures[reason] = (failures[reason] ?? 0) + 1;
    }
  }

  const executedTotals: DrainExecutedTotals = {
    windows,
    resolved: byAction.redrive.resolved + byAction.discard.resolved,
    alreadyResolved:
      byAction.redrive.alreadyResolved + byAction.discard.alreadyResolved,
    failed: byAction.redrive.failed + byAction.discard.failed,
    removedDeadLetterCount:
      byAction.redrive.removedDeadLetterCount +
      byAction.discard.removedDeadLetterCount,
    removedSourceCount:
      byAction.redrive.removedSourceCount + byAction.discard.removedSourceCount,
  };

  return {
    campaignId: header.campaignId,
    mode: header.config.mode,
    scope: header.config.scope,
    policy: header.config.policy,
    inventory: {
      // A varredura pode ter rodado mais de uma vez (resume): vale o ULTIMO
      // retrato de varredura; grupos e classificacoes agregam as decisoes.
      scannedEnvelopes: lastInventory?.scannedEnvelopes ?? inScopeEnvelopes,
      inScopeEnvelopes: lastInventory?.inScopeEnvelopes ?? inScopeEnvelopes,
      outOfScopeEnvelopes: lastInventory?.outOfScopeEnvelopes ?? 0,
      groups: decisions.size,
      byClassification,
      byRule,
    },
    planned,
    executed: { ...executedTotals, byAction },
    quarantinedGroups: planned.quarantine,
    failures,
    resumed,
    finishedAt: options.finishedAt ?? new Date().toISOString(),
  };
}

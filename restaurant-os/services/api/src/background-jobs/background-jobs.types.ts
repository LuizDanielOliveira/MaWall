export const BACKGROUND_QUEUE_NAME = 'background-v1';
export const BACKGROUND_DLQ_NAME = 'background-dead-letter-v1';

export const BackgroundJobLane = {
  Critical: 'critical',
  Outbound: 'outbound',
  Analytics: 'analytics',
} as const;

export type BackgroundJobLane =
  (typeof BackgroundJobLane)[keyof typeof BackgroundJobLane];

export type BackgroundWorkerLane = 'legacy' | BackgroundJobLane;

export const BACKGROUND_LANE_QUEUE_NAMES = {
  [BackgroundJobLane.Critical]: 'background-critical-v1',
  [BackgroundJobLane.Outbound]: 'background-outbound-v1',
  [BackgroundJobLane.Analytics]: 'background-analytics-v1',
} as const satisfies Record<BackgroundJobLane, string>;

export type BackgroundSourceQueueName =
  | typeof BACKGROUND_QUEUE_NAME
  | (typeof BACKGROUND_LANE_QUEUE_NAMES)[BackgroundJobLane];

export const BackgroundJobName = {
  ProjectionCatchUp: 'projection.catch-up',
  DeadlineScan: 'deadline.scan',
  OperationalLoadCapture: 'operational-load.capture',
  OperationalAlertsScan: 'operational-alerts.scan',
  PublicOrderExpire: 'public-order.expire',
  PaymentReconcile: 'payment.reconcile',
  SinapseOutcomeEvaluate: 'sinapse.outcome.evaluate',
  SinapsePatternRefresh: 'sinapse.pattern.refresh',
  SinapseConsolidationRun: 'sinapse.consolidation.run',
  SinapseInitiativeScan: 'sinapse.initiative.scan',
  OutboxRelay: 'outbox.relay',
  WebhookDelivery: 'webhook.delivery',
  IntegrationSync: 'integration.sync',
  // Loja App v5 / B3 (29/09/2026): o clube de pontos e a retencao da avaliacao.
  LoyaltyReconcile: 'loyalty.reconcile',
  StoreOrderReviewRedact: 'store-order-review.redact',
  // PK-30 (16/10/2026): a caixa de entrada da Point Mini.
  CardMachineInboxSync: 'card-machine-inbox.sync',
  // Nota fiscal F3 (16/10/2026): a emissao da NFC-e pela Focus NFe.
  FiscalIssue: 'fiscal.issue',
  // Pronto pelo tempo (15/11/2026): o vigia do pronto que passou do prazo.
  ReadyOverdueScan: 'kitchen.ready-overdue.scan',
} as const;

export type BackgroundJobName =
  (typeof BackgroundJobName)[keyof typeof BackgroundJobName];

/**
 * v1 permanece somente para drenar jobs criados antes do contrato explicito
 * de origem. Nessa versao, ausencia de repeat metadata significa legado.
 */
export type BackgroundJobData =
  | {
      schemaVersion: 1;
      source: 'scheduler';
    }
  | {
      schemaVersion: 2;
      source: 'job-scheduler';
      schedulerId: string;
    }
  | {
      schemaVersion: 2;
      source: 'manual-redrive';
      scheduledAt: string | null;
    }
  /**
   * TRABALHO POSTO POR UMA TELA, para UMA filial (PK-30, 16/10/2026). Hoje so
   * `card-machine-inbox.sync`: o GET da caixa de entrada da Mini nao escreve e
   * nao espera o provedor, entao poe a passada da filial aqui, com `jobId` por
   * filial e janela de 8 s (dez telas viram uma passada). `scheduledAt` e o
   * comeco da janela, em ISO canonico: e o instante logico da execucao.
   *
   * `fiscal.issue` (nota fiscal F3) usa o mesmo envelope com `billId`: o
   * efeito do `bill.closed` poe a conta fechada da filial ligada na fila, com
   * `jobId` por conta.
   */
  | {
      schemaVersion: 2;
      source: 'on-demand';
      scheduledAt: string;
      scope: { tenantId: string; branchId: string };
      billId?: string;
    };

interface DeadLetterJobDataBase {
  sourceQueue: BackgroundSourceQueueName;
  sourceJobName: BackgroundJobName | 'unknown';
  sourceJobRef: string;
  attempts: number;
  failedAt: string;
  errorType: string;
  errorFingerprint: string;
}

export type DeadLetterJobData =
  | (DeadLetterJobDataBase & {
      schemaVersion: 1;
      /** Opcional somente para envelopes legados. */
      scheduledAt?: string | null;
    })
  | (DeadLetterJobDataBase & {
      schemaVersion: 2;
      /** Instante lógico original ou null quando o job era inválido. */
      scheduledAt: string | null;
    });

export interface BackgroundJobDefinition {
  schedulerId: string;
  name: BackgroundJobName;
  /** Capacidade isolada usada pelo topology=lanes. */
  lane: BackgroundJobLane;
  /** BullMQ: valores menores têm precedência; zero não é usado. */
  priority: number;
  intervalConfigKey: string;
  defaultIntervalMs: number;
  enabledConfigKey: string;
}

export const BACKGROUND_JOB_DEFINITIONS: readonly BackgroundJobDefinition[] = [
  {
    schedulerId: 'projection-catch-up-v1',
    name: BackgroundJobName.ProjectionCatchUp,
    lane: BackgroundJobLane.Critical,
    priority: 1,
    intervalConfigKey: 'PROJECTIONS_SCHEDULER_INTERVAL_MS',
    defaultIntervalMs: 2_000,
    enabledConfigKey: 'PROJECTIONS_SCHEDULER_ENABLED',
  },
  {
    schedulerId: 'deadline-scan-v1',
    name: BackgroundJobName.DeadlineScan,
    lane: BackgroundJobLane.Critical,
    priority: 1,
    intervalConfigKey: 'DEADLINE_MONITOR_INTERVAL_MS',
    defaultIntervalMs: 5_000,
    enabledConfigKey: 'DEADLINE_MONITOR_ENABLED',
  },
  {
    schedulerId: 'operational-load-capture-v1',
    name: BackgroundJobName.OperationalLoadCapture,
    lane: BackgroundJobLane.Analytics,
    priority: 20,
    intervalConfigKey: 'LOAD_MONITOR_INTERVAL_MS',
    defaultIntervalMs: 15_000,
    enabledConfigKey: 'LOAD_MONITOR_ENABLED',
  },
  {
    schedulerId: 'operational-alerts-scan-v1',
    name: BackgroundJobName.OperationalAlertsScan,
    lane: BackgroundJobLane.Critical,
    priority: 10,
    intervalConfigKey: 'ALERTS_ENGINE_INTERVAL_MS',
    defaultIntervalMs: 60_000,
    enabledConfigKey: 'ALERTS_ENGINE_ENABLED',
  },
  {
    // O ticket anonimo tem `expiresAt` desde o primeiro dia e ninguem lia a
    // coluna: pedido de seis dias seguia no topo da caixa de entrada, que
    // ordena do mais antigo para o mais novo, a um clique de virar comida.
    // Lane critica porque a consequencia de nao rodar e operacional, nao
    // analitica; prioridade 15 porque nada disso e mais urgente que projecao,
    // deadline ou alerta.
    schedulerId: 'public-order-expire-v1',
    name: BackgroundJobName.PublicOrderExpire,
    lane: BackgroundJobLane.Critical,
    priority: 15,
    intervalConfigKey: 'PUBLIC_ORDER_EXPIRY_INTERVAL_MS',
    defaultIntervalMs: 5 * 60_000,
    enabledConfigKey: 'PUBLIC_ORDER_EXPIRY_ENABLED',
  },
  {
    // O CONSUMIDOR PRODUTIVO do dinheiro parado. A varredura de stuck-charges
    // e o executor de RefundIntent moravam SO no PixChargeReconcilerMonitor —
    // que exige `legacyTimers`, e `legacyTimers` e falso em producao (modo
    // real = queue). Resultado medido na auditoria de 27/08/2026: estorno de
    // Pix publico NUNCA executava em producao e intents acumulavam. Lane
    // critica porque a consequencia de nao rodar e dinheiro de cliente sem
    // caminho de volta; prioridade 15 como a expiracao do link publico —
    // mesma classe de urgencia, atras de projecao, deadline e alertas.
    schedulerId: 'payment-reconcile-v1',
    name: BackgroundJobName.PaymentReconcile,
    lane: BackgroundJobLane.Critical,
    priority: 15,
    intervalConfigKey: 'PAYMENT_RECONCILE_INTERVAL_MS',
    defaultIntervalMs: 5 * 60_000,
    enabledConfigKey: 'PAYMENT_RECONCILE_ENABLED',
  },
  {
    schedulerId: 'sinapse-outcome-evaluate-v1',
    name: BackgroundJobName.SinapseOutcomeEvaluate,
    lane: BackgroundJobLane.Analytics,
    priority: 5,
    intervalConfigKey: 'OUTCOME_MONITOR_INTERVAL_MS',
    defaultIntervalMs: 5 * 60_000,
    enabledConfigKey: 'OUTCOME_MONITOR_ENABLED',
  },
  {
    schedulerId: 'sinapse-pattern-refresh-v1',
    name: BackgroundJobName.SinapsePatternRefresh,
    lane: BackgroundJobLane.Analytics,
    priority: 30,
    intervalConfigKey: 'PATTERN_MONITOR_INTERVAL_MS',
    defaultIntervalMs: 30 * 60_000,
    enabledConfigKey: 'PATTERN_MONITOR_ENABLED',
  },
  {
    schedulerId: 'sinapse-consolidation-run-v1',
    name: BackgroundJobName.SinapseConsolidationRun,
    lane: BackgroundJobLane.Analytics,
    priority: 40,
    intervalConfigKey: 'CONSOLIDATION_INTERVAL_MS',
    defaultIntervalMs: 6 * 60 * 60_000,
    enabledConfigKey: 'CONSOLIDATION_MONITOR_ENABLED',
  },
  {
    schedulerId: 'sinapse-initiative-scan-v1',
    name: BackgroundJobName.SinapseInitiativeScan,
    lane: BackgroundJobLane.Analytics,
    priority: 50,
    intervalConfigKey: 'INITIATIVE_INTERVAL_MS',
    defaultIntervalMs: 10 * 60_000,
    enabledConfigKey: 'INITIATIVE_MONITOR_ENABLED',
  },
  {
    schedulerId: 'outbox-relay-v1',
    name: BackgroundJobName.OutboxRelay,
    lane: BackgroundJobLane.Outbound,
    priority: 1,
    intervalConfigKey: 'OUTBOX_RELAY_INTERVAL_MS',
    defaultIntervalMs: 1_000,
    enabledConfigKey: 'OUTBOX_RELAY_ENABLED',
  },
  {
    schedulerId: 'webhook-delivery-v1',
    name: BackgroundJobName.WebhookDelivery,
    lane: BackgroundJobLane.Outbound,
    priority: 5,
    intervalConfigKey: 'WEBHOOK_DELIVERY_INTERVAL_MS',
    defaultIntervalMs: 1_000,
    enabledConfigKey: 'WEBHOOKS_ENABLED',
  },
  {
    schedulerId: 'integration-sync-v1',
    name: BackgroundJobName.IntegrationSync,
    lane: BackgroundJobLane.Outbound,
    // Antes do webhook: parceiro lento segura vaga, e sem leitura o iFood fecha a
    // loja. Quem espera o webhook recebe a nova tentativa; quem pede no iFood, nao.
    priority: 3,
    intervalConfigKey: 'INTEGRATION_SYNC_INTERVAL_MS',
    defaultIntervalMs: 1_000,
    enabledConfigKey: 'INTEGRATION_SYNC_ENABLED',
  },
  {
    // O CLUBE DE PONTOS (Loja App v5 / B3, D7 rev). Tres varreduras num job:
    // credita o ticket que chegou ao ENTREGUE (a rede que garante o ponto
    // enquanto o gancho da transicao terminal nao esta ligado), reverte o
    // ganho do ticket estornado (le RefundIntent, nunca escreve em payments)
    // e expira o saldo parado. Mesma cadencia do `payment.reconcile` (5 min):
    // o estorno que ele conclui e o que esta varredura reverte no tique
    // seguinte. Lane CRITICA como os dois irmaos de dinheiro (expiracao do
    // link e reconciliacao): pontos sao money-equivalentes no drill, e a
    // lane critica e a unica que todo ambiente com fila tem de proposito —
    // um job `auto` numa lane opcional tornaria a lane obrigatoria por
    // acidente. Prioridade 45: atras de tudo o que ja mora na lane.
    schedulerId: 'loyalty-reconcile-v1',
    name: BackgroundJobName.LoyaltyReconcile,
    lane: BackgroundJobLane.Critical,
    priority: 45,
    intervalConfigKey: 'LOYALTY_RECONCILE_INTERVAL_MS',
    defaultIntervalMs: 5 * 60_000,
    enabledConfigKey: 'LOYALTY_RECONCILE_ENABLED',
  },
  {
    // O EXECUTOR DE RETENCAO da avaliacao (LGPD, M4 da revisao adversarial):
    // `comment` livre redigido aos 365 d — o motor de retencao apaga linhas e
    // nao sabe redigir coluna, e o ticket com dinheiro nunca e apagado, entao
    // sem este job o comentario de todo pedido pago ficaria para sempre.
    // Diario: a regra e de dias, e uma passada por dia ja e uma a mais do
    // que a precisao pede. Lane critica pela mesma razao do vizinho: `auto`
    // so pode morar na lane que todo ambiente tem.
    schedulerId: 'store-order-review-redact-v1',
    name: BackgroundJobName.StoreOrderReviewRedact,
    lane: BackgroundJobLane.Critical,
    priority: 60,
    intervalConfigKey: 'STORE_ORDER_REVIEW_REDACT_INTERVAL_MS',
    defaultIntervalMs: 24 * 60 * 60_000,
    enabledConfigKey: 'STORE_ORDER_REVIEW_REDACT_ENABLED',
  },
  {
    // A CAIXA DE ENTRADA DA POINT MINI (PK-30, especificacao-v2 secao 4.5).
    // Duas formas do mesmo job. A posta pela tela (`source: 'on-demand'`,
    // com a filial) le a conta do Mercado Pago e grava os itens; o GET nunca
    // escreve. A agendada (esta definicao, sem filial) so vence o item aberto
    // ha mais de 12 h na frota inteira, para o fechamento ler a verdade mesmo
    // sem ninguem com o Caixa aberto; nenhuma rede. Lane critica (a unica que
    // todo ambiente tem: `enqueueCritical` exige); prioridade 20, atras do
    // dinheiro parado (15) e na frente das varreduras do clube.
    schedulerId: 'card-machine-inbox-sync-v1',
    name: BackgroundJobName.CardMachineInboxSync,
    lane: BackgroundJobLane.Critical,
    priority: 20,
    intervalConfigKey: 'CARD_MACHINE_INBOX_SYNC_INTERVAL_MS',
    defaultIntervalMs: 5 * 60_000,
    enabledConfigKey: 'CARD_MACHINE_INBOX_SYNC_ENABLED',
  },
  {
    // A NOTA FISCAL (NFC-e, passo F3 da decisao do dono de 15/10/2026). Duas
    // formas do mesmo job, no molde da caixa de entrada da Mini. A posta pelo
    // efeito do `bill.closed` (`source: 'on-demand'`, com a filial e a
    // conta) emite a nota daquela conta. A agendada (esta definicao, sem
    // filial) e a rede, sob lease por nome e com orcamento de 20 s: acha o
    // delivery DESPACHADO com CPF (o despacho nao publica evento), a conta
    // fechada que a fila perdeu, a nota no meio e o XML nao guardado. Com o
    // teto global `NFCE_ISSUANCE_*` fechado (o padrao), a
    // passada volta sem uma consulta: nada liga sozinho (D9). Lane critica (a
    // unica que todo ambiente tem); prioridade 25, atras do dinheiro parado
    // (15) e da caixa de entrada da Mini (20). 30 s: a nota do delivery sai
    // logo depois do despacho.
    schedulerId: 'fiscal-issue-v1',
    name: BackgroundJobName.FiscalIssue,
    lane: BackgroundJobLane.Critical,
    priority: 25,
    intervalConfigKey: 'FISCAL_ISSUE_INTERVAL_MS',
    defaultIntervalMs: 30_000,
    enabledConfigKey: 'FISCAL_ISSUE_ENABLED',
  },
  {
    // O VIGIA DO PRONTO VENCIDO (pronto pelo tempo, 15/11/2026, S6). A cada
    // 30 s acha o pedido de canal ou de balcao cujo prazo da loja passou sem
    // ninguem confirmar o pronto e AVISA na Central (`ORDER_READY_OVERDUE`);
    // fecha o aviso quando o pedido deixa de estar vencido. Nunca escreve
    // status de pedido, comanda ou item: o relogio nunca grava pronto. Lane
    // critica (a unica que todo ambiente tem, e o aviso e operacional);
    // prioridade 12, logo atras do motor de alertas (10) e na frente do
    // dinheiro parado (15). Sob lease por nome; sem marca d'agua: cada tique
    // rele o estado de agora.
    schedulerId: 'kitchen-ready-overdue-scan-v1',
    name: BackgroundJobName.ReadyOverdueScan,
    lane: BackgroundJobLane.Critical,
    priority: 12,
    intervalConfigKey: 'READY_OVERDUE_SCAN_INTERVAL_MS',
    defaultIntervalMs: 30_000,
    enabledConfigKey: 'READY_OVERDUE_SCAN_ENABLED',
  },
] as const;

/** Jobs cujo instante agendado faz parte da identidade dos efeitos. */
export function isBackgroundJobSlotBased(name: string): boolean {
  return (
    name === BackgroundJobName.StoreOrderReviewRedact ||
    name === BackgroundJobName.OperationalLoadCapture ||
    name === BackgroundJobName.OperationalAlertsScan ||
    name === BackgroundJobName.SinapseOutcomeEvaluate ||
    name === BackgroundJobName.SinapsePatternRefresh ||
    name === BackgroundJobName.SinapseConsolidationRun ||
    name === BackgroundJobName.SinapseInitiativeScan
  );
}

/** Jobs cujo último slot concluído é persistido fora da retenção do BullMQ. */
export function isBackgroundJobWatermarked(name: BackgroundJobName): boolean {
  return (
    // O job diario sai da amostra dos ultimos 200 completed em poucos minutos.
    // Seu ultimo sucesso precisa sobreviver a essa retencao, como os ciclos
    // longos da Sinapse; o slot seguinte continua sendo uma nova execucao.
    name === BackgroundJobName.StoreOrderReviewRedact ||
    name === BackgroundJobName.SinapseOutcomeEvaluate ||
    name === BackgroundJobName.SinapsePatternRefresh ||
    name === BackgroundJobName.SinapseConsolidationRun ||
    name === BackgroundJobName.SinapseInitiativeScan
  );
}

export type BackgroundJobsConnectionState =
  'not-applicable' | 'connecting' | 'up' | 'down' | 'closing';

export interface BackgroundJobsStatus {
  ready: boolean;
  mode: 'queue' | 'inline' | 'off';
  role: 'api' | 'worker' | 'all';
  topology: 'legacy' | 'lanes';
  reason: string;
  queue: string;
  producer: {
    enabled: boolean;
    state: BackgroundJobsConnectionState;
    schedulersSyncedAt: string | null;
    queues: readonly string[];
  };
  worker: {
    enabled: boolean;
    state: BackgroundJobsConnectionState;
    ownedLanes: readonly BackgroundJobLane[];
    queues: readonly string[];
  };
  operational: BackgroundJobsOperationalSnapshot;
  lastInfrastructureErrorAt: string | null;
}

export type BackgroundJobsOperationalState =
  'not-applicable' | 'pending' | 'up' | 'down' | 'stale';

export interface BackgroundJobsOperationalSnapshot {
  state: BackgroundJobsOperationalState;
  ready: boolean;
  lastSuccessfulProbeAt: string | null;
  snapshotAgeSeconds: number | null;
  activeWorkers: number;
  workerLanes: Record<
    BackgroundWorkerLane,
    { required: boolean; activeWorkers: number }
  >;
  heartbeatAgeSeconds: number | null;
  queueDepth: {
    waiting: number;
    active: number;
    delayed: number;
    prioritized: number;
    paused: number;
    waitingChildren: number;
    totalPending: number;
  };
  oldestPendingAgeSeconds: number | null;
  completedTotal: number;
  failedTotal: number;
  deadLetterJobs: number;
  /**
   * Idade do dead letter MAIS RECENTE, em segundos. `null` quando a fila de
   * dead letter esta vazia.
   *
   * Existe para separar duas perguntas que `deadLetterJobs` sozinho confunde:
   * "ha acumulo para investigar?" (contagem, historica e cumulativa) e "o
   * sistema esta sangrando AGORA?" (recencia). So a segunda e sinal de saude.
   */
  deadLetterNewestAgeSeconds: number | null;
  schedulerLagSeconds: Record<string, number | null>;
  lastProbeErrorAt: string | null;
}

export interface RedriveActor {
  tenantId: string;
  branchId: string | null;
  userId: string;
}

export interface RedriveRequest {
  deadLetterJobId: string;
  confirmation: string;
  reason: string;
  actor: RedriveActor;
}

export const DeadLetterDiscardCategory = {
  DeploymentVersionSkew: 'DEPLOYMENT_VERSION_SKEW',
  ObsoleteJob: 'OBSOLETE_JOB',
  InvalidLegacyEnvelope: 'INVALID_LEGACY_ENVELOPE',
  OperatorConfirmedNoReplay: 'OPERATOR_CONFIRMED_NO_REPLAY',
} as const;

export type DeadLetterDiscardCategory =
  (typeof DeadLetterDiscardCategory)[keyof typeof DeadLetterDiscardCategory];

export interface DiscardDeadLetterRequest {
  deadLetterJobId: string;
  confirmation: string;
  expectedGroupKey: string;
  /**
   * Revisao do escopo aprovada no preview. `null` existe apenas para itens de
   * lote, onde o operador nao aprovou o retrato de um grupo isolado e sim a
   * tarefa de origem inteira; nesse caso a expectativa verificada e a
   * identidade declarada no lote. A rota de grupo unico continua exigindo o
   * sha256 do preview.
   */
  expectedScopeRevision: string | null;
  reason: string;
  category: DeadLetterDiscardCategory;
  actor: RedriveActor;
}

/**
 * Teto de grupos por requisicao de lote. Com throttle de 5 requisicoes por
 * minuto, este teto e o que define a vazao maxima da drenagem (5 x teto por
 * minuto). Ele existe para manter uma requisicao com custo previsivel: cada
 * grupo ainda paga lock, journal, fence e remocao proprios.
 */
export const DEAD_LETTER_BATCH_MAX_GROUPS = 200;

/** Grupos resolvidos em paralelo dentro de um lote. */
export const DEAD_LETTER_BATCH_CONCURRENCY = 4;

export interface DeadLetterBatchRequestBase {
  /** Tarefa de origem aprovada para o lote inteiro. */
  sourceJobName: BackgroundJobName | 'unknown';
  /** Restringe o lote a uma fila de origem quando informado. */
  sourceQueue?: BackgroundSourceQueueName | null;
  /** Restringe o lote a um numero exato de tentativas quando informado. */
  attempts?: number | null;
  /** Selecao explicita; quando ausente, o lote filtra pela tarefa de origem. */
  deadLetterJobIds?: readonly string[] | null;
  limit: number;
  confirmation: string;
  reason: string;
  actor: RedriveActor;
}

export type RedriveBatchRequest = DeadLetterBatchRequestBase;

export interface DiscardDeadLetterBatchRequest extends DeadLetterBatchRequestBase {
  category: DeadLetterDiscardCategory;
}

export type DeadLetterBatchItemStatus =
  'RESOLVED' | 'ALREADY_RESOLVED' | 'FAILED';

export interface DeadLetterBatchItemReport {
  deadLetterJobId: string;
  groupKey: string | null;
  sourceJobName: string;
  sourceQueue: string | null;
  attempts: number | null;
  status: DeadLetterBatchItemStatus;
  resolutionId: string | null;
  redriveJobId: string | null;
  resolvedEnvelopeCount: number;
  removedDeadLetterCount: number;
  removedSourceCount: number;
  failureType: string | null;
  failureStatus: number | null;
  failureReason: string | null;
}

export interface DeadLetterBatchJobTotals {
  groups: number;
  resolved: number;
  alreadyResolved: number;
  failed: number;
  resolvedEnvelopeCount: number;
  removedDeadLetterCount: number;
  removedSourceCount: number;
}

/**
 * Relatorio exigido pelo runbook: quantos grupos foram reprocessados, quantos
 * descartados, por categoria, e quais falharam com que motivo. Ele e emitido
 * pela propria rota para que a janela nao dependa de memoria do operador.
 */
export interface DeadLetterBatchReport {
  outcome: 'REDRIVE' | 'DISCARD';
  sourceJobName: string;
  sourceQueue: string | null;
  attempts: number | null;
  category: DeadLetterDiscardCategory | null;
  limit: number;
  selection: {
    mode: 'filter' | 'identities';
    scannedEnvelopes: number;
    selectedGroups: number;
    /** Atingiu o teto: sobraram grupos para a proxima requisicao. */
    truncatedByLimit: boolean;
    /** A varredura chegou ao fim da DLQ. */
    scanExhausted: boolean;
    /** A varredura parou por orcamento de tempo, nao por fim de fila. */
    scanBudgetExhausted: boolean;
    /**
     * A varredura da fila de FALHAS (para remover o job fonte junto) parou por
     * orcamento. Os grupos foram resolvidos e o tombstone terminal ficou
     * gravado; a falha fonte que sobrou e removida pelo reconciliador na
     * proxima passada — inclusive acima do teto de retencao, onde ele roda em
     * modo limpeza justamente para esta promessa valer com a DLQ grande, que e
     * a condicao que produz o truncamento. Nunca e silencioso: sai no
     * relatorio e no log.
     */
    sourceScanBudgetExhausted: boolean;
    /** Identidades recusadas antes de qualquer escrita, com o motivo. */
    rejected: Array<{ deadLetterJobId: string; reason: string }>;
  };
  totals: DeadLetterBatchJobTotals;
  /** Grupos concluidos por categoria de descarte. */
  byCategory: Record<string, number>;
  byJob: Record<string, DeadLetterBatchJobTotals>;
  /** Motivo textual -> quantidade de grupos que falharam por ele. */
  failures: Record<string, number>;
  items: DeadLetterBatchItemReport[];
  completedAt: string;
}

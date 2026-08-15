import { moneyCommandScopeSqlGuard } from '../domain-events/money-command-scopes';

export const RETENTION_POLICY_VERSION = '2026-08-15.v7';

/**
 * "Este journal NAO e de dinheiro" — condicao para deixar uma chave idempotente
 * expirar.
 *
 * Ate 15/08/2026 esta guarda estava escrita a mao como
 * `"scope" NOT LIKE 'bill.register-payment%'`: o mesmo nome defasado que fez
 * todo pagamento do garcom morrer em 409. O escopo REAL da rota HTTP e
 * `branch:<filial>:bill.payment.register`, que o prefixo antigo nunca casava —
 * a guarda de dinheiro protegia zero linha do caminho vivo. Era inocuo apenas
 * porque essas linhas nascem com `expiresAt` em 9999 e o corte por data nunca
 * as alcancava; bastava alguem dar TTL real a comandos para virar apagamento
 * de receipt financeiro. Agora o nome vem de MONEY_COMMAND_SCOPES.
 */
const NON_MONEY_COMMAND_PREDICATE = moneyCommandScopeSqlGuard('"scope"', true);

export const RETENTION_DATA_CLASSES = [
  'AI_RAW',
  'AI_DERIVED',
  'AI_DECISION',
  'AUDIT',
  'DOMAIN_EVENT',
  'OPERATIONAL_SNAPSHOT',
  'TECHNICAL_TRANSIENT',
  'INTEGRATION_HISTORY',
  'COMMERCIAL_LEDGER',
] as const;

export type RetentionDataClass = (typeof RETENTION_DATA_CLASSES)[number];
export type RetentionDisposition =
  'DELETE' | 'ARCHIVE_ONLY' | 'KEEP_REBUILDABLE';

export type PartitionStrategy = 'MONTHLY_CANDIDATE' | 'NOT_APPLICABLE';

export type RetentionResourcePolicy = {
  key: string;
  dataClass: RetentionDataClass;
  model: string;
  table: string;
  timestampColumn: string;
  retentionDays: number | null;
  disposition: RetentionDisposition;
  partitionStrategy: PartitionStrategy;
  containsPotentialPersonalData: boolean;
  /** False para recursos do tenant sem coluna branchId. */
  branchScoped?: boolean;
  /** SQL estatico, revisado em codigo. Nunca recebe entrada externa. */
  extraPredicate?: string;
  rationale: string;
};

/**
 * Politica executavel, deliberadamente conservadora.
 *
 * DELETE so aparece para dados brutos/derivados ou tecnicos que podem ser
 * descartados sem quebrar trilha de auditoria, replay ou obrigacao fiscal.
 * Todas as demais classes exigem arquivo, mas continuam sem caminho de purge.
 */
export const RETENTION_RESOURCES: readonly RetentionResourcePolicy[] = [
  {
    key: 'ai-prompt-log',
    dataClass: 'AI_RAW',
    model: 'AiPromptLog',
    table: 'AiPromptLog',
    timestampColumn: 'createdAt',
    retentionDays: 30,
    disposition: 'DELETE',
    partitionStrategy: 'MONTHLY_CANDIDATE',
    containsPotentialPersonalData: true,
    rationale:
      'Prompt, input, output e erro brutos devem permanecer pelo menor tempo necessario.',
  },
  {
    key: 'ai-insight',
    dataClass: 'AI_DERIVED',
    model: 'AiInsight',
    table: 'AiInsight',
    timestampColumn: 'createdAt',
    retentionDays: 180,
    disposition: 'ARCHIVE_ONLY',
    partitionStrategy: 'MONTHLY_CANDIDATE',
    containsPotentialPersonalData: true,
    rationale:
      'Insight derivado pode sustentar explicabilidade; arquivar antes de qualquer descarte futuro.',
  },
  {
    key: 'ai-forecast',
    dataClass: 'AI_DERIVED',
    model: 'AiForecast',
    table: 'AiForecast',
    timestampColumn: 'createdAt',
    retentionDays: 180,
    disposition: 'ARCHIVE_ONLY',
    partitionStrategy: 'MONTHLY_CANDIDATE',
    containsPotentialPersonalData: false,
    rationale:
      'Forecast historico e necessario para avaliacao, drift e contestacao de resultado.',
  },
  {
    key: 'ai-recommendation',
    dataClass: 'AI_DECISION',
    model: 'AiRecommendation',
    table: 'AiRecommendation',
    timestampColumn: 'createdAt',
    retentionDays: 180,
    disposition: 'ARCHIVE_ONLY',
    partitionStrategy: 'MONTHLY_CANDIDATE',
    containsPotentialPersonalData: true,
    rationale:
      'Recomendacao integra a evidencia decisoria e nao pode ser apagada isoladamente.',
  },
  {
    key: 'ai-action-execution',
    dataClass: 'AI_DECISION',
    model: 'AiActionExecution',
    table: 'AiActionExecution',
    timestampColumn: 'createdAt',
    retentionDays: 180,
    disposition: 'ARCHIVE_ONLY',
    partitionStrategy: 'MONTHLY_CANDIDATE',
    containsPotentialPersonalData: true,
    rationale:
      'Execucao e evidencia transacional e de seguranca; purge permanece bloqueado.',
  },
  {
    key: 'ai-decision-log',
    dataClass: 'AI_DECISION',
    model: 'AiDecisionLog',
    table: 'AiDecisionLog',
    timestampColumn: 'createdAt',
    retentionDays: 180,
    disposition: 'ARCHIVE_ONLY',
    partitionStrategy: 'MONTHLY_CANDIDATE',
    containsPotentialPersonalData: true,
    rationale:
      'Decisao e feedback formam uma cadeia de explicabilidade e devem ser preservados juntos.',
  },
  {
    key: 'ai-feedback',
    dataClass: 'AI_DECISION',
    model: 'AiFeedback',
    table: 'AiFeedback',
    timestampColumn: 'createdAt',
    retentionDays: 180,
    disposition: 'ARCHIVE_ONLY',
    partitionStrategy: 'MONTHLY_CANDIDATE',
    containsPotentialPersonalData: true,
    rationale:
      'Feedback humano e dataset de avaliacao; requer pseudonimizacao antes de uso longo.',
  },
  {
    key: 'ai-chat-conversation',
    dataClass: 'AI_RAW',
    model: 'AiChatConversation',
    table: 'AiChatConversation',
    timestampColumn: 'createdAt',
    retentionDays: 180,
    disposition: 'ARCHIVE_ONLY',
    partitionStrategy: 'MONTHLY_CANDIDATE',
    containsPotentialPersonalData: true,
    rationale:
      'Titulo de conversa pode conter texto humano; qualquer descarte futuro exige arquivo coordenado com mensagens e compartilhamentos.',
  },
  {
    key: 'ai-chat-message',
    dataClass: 'AI_RAW',
    model: 'AiChatMessage',
    table: 'AiChatMessage',
    timestampColumn: 'createdAt',
    retentionDays: 180,
    disposition: 'ARCHIVE_ONLY',
    partitionStrategy: 'MONTHLY_CANDIDATE',
    containsPotentialPersonalData: true,
    rationale:
      'Perguntas e respostas privadas exigem politica explicita; purge isolado permanece bloqueado para nao quebrar a trilha da conversa.',
  },
  {
    key: 'ai-chat-conversation-share',
    dataClass: 'AUDIT',
    model: 'AiChatConversationShare',
    table: 'AiChatConversationShare',
    timestampColumn: 'createdAt',
    retentionDays: 1_825,
    disposition: 'ARCHIVE_ONLY',
    partitionStrategy: 'MONTHLY_CANDIDATE',
    containsPotentialPersonalData: true,
    rationale:
      'Concessao e revogacao de acesso a conversa privada sao evidencia de autorizacao e devem permanecer auditaveis.',
  },
  {
    key: 'audit-log',
    dataClass: 'AUDIT',
    model: 'AuditLog',
    table: 'AuditLog',
    timestampColumn: 'createdAt',
    retentionDays: 1_825,
    disposition: 'ARCHIVE_ONLY',
    partitionStrategy: 'MONTHLY_CANDIDATE',
    containsPotentialPersonalData: true,
    rationale:
      'Cinco anos e apenas hipotese juridica; purge exige aprovacao legal posterior.',
  },
  {
    key: 'event-store-entry',
    dataClass: 'DOMAIN_EVENT',
    model: 'EventStoreEntry',
    table: 'EventStoreEntry',
    timestampColumn: 'recordedAt',
    retentionDays: 1_825,
    disposition: 'ARCHIVE_ONLY',
    partitionStrategy: 'MONTHLY_CANDIDATE',
    containsPotentialPersonalData: true,
    rationale:
      'Fonte da verdade para replay; purge proibido ate snapshots e restauracao serem provados.',
  },
  {
    key: 'inbox-receipt',
    dataClass: 'DOMAIN_EVENT',
    model: 'InboxMessage',
    table: 'InboxMessage',
    timestampColumn: 'processedAt',
    retentionDays: 1_825,
    disposition: 'ARCHIVE_ONLY',
    partitionStrategy: 'MONTHLY_CANDIDATE',
    containsPotentialPersonalData: true,
    rationale:
      'Receipt minimizado sustenta deduplicacao; purge e proibido ate horizonte de replay e restore serem provados.',
  },
  {
    key: 'operational-metric-snapshot',
    dataClass: 'OPERATIONAL_SNAPSHOT',
    model: 'OperationalMetricSnapshot',
    table: 'OperationalMetricSnapshot',
    timestampColumn: 'capturedAt',
    retentionDays: 90,
    disposition: 'DELETE',
    partitionStrategy: 'MONTHLY_CANDIDATE',
    containsPotentialPersonalData: false,
    rationale:
      'Serie operacional agregada e reconstruivel; 90 dias mantem baseline do piloto.',
  },
  {
    key: 'outbox-published',
    dataClass: 'TECHNICAL_TRANSIENT',
    model: 'OutboxEvent',
    table: 'OutboxEvent',
    timestampColumn: 'publishedAt',
    retentionDays: 30,
    disposition: 'DELETE',
    partitionStrategy: 'MONTHLY_CANDIDATE',
    containsPotentialPersonalData: true,
    extraPredicate: '"status" = \'PUBLISHED\' AND "publishedAt" IS NOT NULL',
    rationale:
      'Somente envelopes confirmadamente publicados; pendentes, falhos e dead-letter ficam fora.',
  },
  {
    key: 'idempotency-expired',
    dataClass: 'TECHNICAL_TRANSIENT',
    model: 'IdempotencyKey',
    table: 'IdempotencyKey',
    timestampColumn: 'expiresAt',
    retentionDays: 7,
    disposition: 'DELETE',
    partitionStrategy: 'MONTHLY_CANDIDATE',
    containsPotentialPersonalData: true,
    extraPredicate: `"status" = 'COMPLETED' AND ${NON_MONEY_COMMAND_PREDICATE} AND ("response"->>'_idempotencyOutcome' IS NULL OR "response"->>'_idempotencyOutcome' <> 'RECONCILED_NO_REEXECUTE')`,
    rationale:
      'Somente respostas COMPLETED nao financeiras e nao reconciliadas podem expirar. Pagamentos e comandos consumidos sem reexecucao permanecem para impedir duplicatas.',
  },
  {
    key: 'kafka-inbox-quarantined',
    dataClass: 'TECHNICAL_TRANSIENT',
    model: 'KafkaInboxAttempt',
    table: 'KafkaInboxAttempt',
    timestampColumn: 'quarantinedAt',
    retentionDays: 30,
    disposition: 'DELETE',
    partitionStrategy: 'MONTHLY_CANDIDATE',
    containsPotentialPersonalData: false,
    extraPredicate:
      '"status" = \'QUARANTINED\' AND "quarantinedAt" IS NOT NULL',
    rationale:
      'Somente offsets com DLQ confirmado podem expirar. RETRYING nunca e elegivel e preserva o bloqueio contra perda silenciosa.',
  },
  {
    key: 'integration-external-record',
    dataClass: 'INTEGRATION_HISTORY',
    model: 'IntegrationExternalRecord',
    table: 'IntegrationExternalRecord',
    timestampColumn: 'ingestedAt',
    retentionDays: 365,
    disposition: 'ARCHIVE_ONLY',
    partitionStrategy: 'MONTHLY_CANDIDATE',
    containsPotentialPersonalData: true,
    rationale:
      'Payload canonico sustenta replay, reconciliacao e contestacao; qualquer purge exige arquivo e prova de rebuild.',
  },
  {
    key: 'integration-sync-run',
    dataClass: 'INTEGRATION_HISTORY',
    model: 'IntegrationSyncRun',
    table: 'IntegrationSyncRun',
    timestampColumn: 'createdAt',
    retentionDays: 365,
    disposition: 'ARCHIVE_ONLY',
    partitionStrategy: 'MONTHLY_CANDIDATE',
    containsPotentialPersonalData: false,
    rationale:
      'Execucoes, cursores e falhas compoem a evidencia operacional da importacao.',
  },
  {
    key: 'integration-webhook-receipt',
    dataClass: 'INTEGRATION_HISTORY',
    model: 'IntegrationWebhookReceipt',
    table: 'IntegrationWebhookReceipt',
    timestampColumn: 'receivedAt',
    retentionDays: 365,
    disposition: 'ARCHIVE_ONLY',
    partitionStrategy: 'MONTHLY_CANDIDATE',
    containsPotentialPersonalData: false,
    rationale:
      'Receipt minimizado preserva deduplicacao e investigacao de assinatura por revisao.',
  },
  {
    key: 'integration-reconciliation-assessment',
    dataClass: 'INTEGRATION_HISTORY',
    model: 'IntegrationReconciliationAssessment',
    table: 'IntegrationReconciliationAssessment',
    timestampColumn: 'evaluatedAt',
    retentionDays: 365,
    disposition: 'ARCHIVE_ONLY',
    partitionStrategy: 'MONTHLY_CANDIDATE',
    containsPotentialPersonalData: false,
    rationale:
      'Assessment imutavel prova qual baseline e revisao autorizaram o gate.',
  },
  {
    key: 'integration-reconciliation-issue',
    dataClass: 'INTEGRATION_HISTORY',
    model: 'IntegrationReconciliationIssue',
    table: 'IntegrationReconciliationIssue',
    timestampColumn: 'createdAt',
    retentionDays: 365,
    disposition: 'ARCHIVE_ONLY',
    partitionStrategy: 'MONTHLY_CANDIDATE',
    containsPotentialPersonalData: true,
    rationale:
      'Divergencias e resolucoes manuais precisam permanecer vinculadas a auditoria.',
  },
  {
    key: 'integration-mapping',
    dataClass: 'INTEGRATION_HISTORY',
    model: 'IntegrationMapping',
    table: 'IntegrationMapping',
    timestampColumn: 'createdAt',
    retentionDays: 365,
    disposition: 'ARCHIVE_ONLY',
    partitionStrategy: 'NOT_APPLICABLE',
    containsPotentialPersonalData: true,
    rationale:
      'Mapeamentos ativos e arquivados explicam a identidade aplicada no restaurante.',
  },
  {
    key: 'tenant-subscription',
    dataClass: 'COMMERCIAL_LEDGER',
    model: 'TenantSubscription',
    table: 'TenantSubscription',
    timestampColumn: 'createdAt',
    retentionDays: 1_825,
    disposition: 'ARCHIVE_ONLY',
    partitionStrategy: 'NOT_APPLICABLE',
    containsPotentialPersonalData: true,
    branchScoped: false,
    rationale:
      'Contrato, periodo e referencia externa integram o ledger comercial do tenant.',
  },
  {
    key: 'billing-invoice',
    dataClass: 'COMMERCIAL_LEDGER',
    model: 'BillingInvoice',
    table: 'BillingInvoice',
    timestampColumn: 'createdAt',
    retentionDays: 1_825,
    disposition: 'ARCHIVE_ONLY',
    partitionStrategy: 'MONTHLY_CANDIDATE',
    containsPotentialPersonalData: true,
    branchScoped: false,
    rationale:
      'Fatura e evidencia financeira; horizonte final depende de validacao fiscal e juridica.',
  },
  {
    key: 'billing-payment',
    dataClass: 'COMMERCIAL_LEDGER',
    model: 'BillingPayment',
    table: 'BillingPayment',
    timestampColumn: 'occurredAt',
    retentionDays: 1_825,
    disposition: 'ARCHIVE_ONLY',
    partitionStrategy: 'MONTHLY_CANDIDATE',
    containsPotentialPersonalData: true,
    branchScoped: false,
    rationale: 'Pagamento recebido ou falho integra o ledger financeiro.',
  },
  {
    key: 'billing-event-receipt',
    dataClass: 'COMMERCIAL_LEDGER',
    model: 'BillingEventReceipt',
    table: 'BillingEventReceipt',
    timestampColumn: 'createdAt',
    retentionDays: 1_825,
    disposition: 'ARCHIVE_ONLY',
    partitionStrategy: 'MONTHLY_CANDIDATE',
    containsPotentialPersonalData: false,
    branchScoped: false,
    rationale:
      'Receipt sustenta idempotencia e investigacao do provedor de cobranca.',
  },
  {
    key: 'usage-event',
    dataClass: 'COMMERCIAL_LEDGER',
    model: 'UsageEvent',
    table: 'UsageEvent',
    timestampColumn: 'occurredAt',
    retentionDays: 730,
    disposition: 'ARCHIVE_ONLY',
    partitionStrategy: 'MONTHLY_CANDIDATE',
    containsPotentialPersonalData: true,
    rationale:
      'Evento de consumo fundamenta quota, faturamento e contestacao comercial.',
  },
  {
    key: 'usage-reservation',
    dataClass: 'COMMERCIAL_LEDGER',
    model: 'UsageReservation',
    table: 'UsageReservation',
    timestampColumn: 'createdAt',
    retentionDays: 730,
    disposition: 'ARCHIVE_ONLY',
    partitionStrategy: 'MONTHLY_CANDIDATE',
    containsPotentialPersonalData: true,
    rationale: 'Reserva atomica explica recusas e consumo finalizado de quota.',
  },
] as const;

/** Projecoes sao derivadas e administradas por rebuild, nao por retencao. */
export const REBUILDABLE_PROJECTION_MODELS = [
  'ProjectionCheckpoint',
  'OrderStateView',
  'OrderItemStateView',
  'BillStateView',
  'TableSessionStateView',
  'CashRegisterStateView',
  'FiscalDocumentMirror',
  'UsageBucket',
  'ImpactMetricRollup',
] as const;

const SAFE_IDENTIFIER = /^[A-Za-z][A-Za-z0-9_]*$/;
const SAFE_PREDICATE = /^[A-Za-z0-9_"'()<>.=%\s-]+$/;

export function validateRetentionPolicy(): void {
  const keys = new Set<string>();
  for (const resource of RETENTION_RESOURCES) {
    if (keys.has(resource.key)) {
      throw new Error(`Duplicate retention resource key: ${resource.key}`);
    }
    keys.add(resource.key);
    if (
      !SAFE_IDENTIFIER.test(resource.table) ||
      !SAFE_IDENTIFIER.test(resource.timestampColumn)
    ) {
      throw new Error(`Unsafe retention identifier in ${resource.key}`);
    }
    if (
      resource.extraPredicate &&
      !SAFE_PREDICATE.test(resource.extraPredicate)
    ) {
      throw new Error(`Unsafe retention predicate in ${resource.key}`);
    }
    if (
      resource.retentionDays !== null &&
      (!Number.isInteger(resource.retentionDays) || resource.retentionDays < 1)
    ) {
      throw new Error(`Invalid retention days in ${resource.key}`);
    }
  }
}

export function isRetentionDataClass(
  value: string,
): value is RetentionDataClass {
  return RETENTION_DATA_CLASSES.some((candidate) => candidate === value);
}

export function resourcesForClass(
  dataClass: RetentionDataClass,
): readonly RetentionResourcePolicy[] {
  return RETENTION_RESOURCES.filter(
    (resource) => resource.dataClass === dataClass,
  );
}

validateRetentionPolicy();

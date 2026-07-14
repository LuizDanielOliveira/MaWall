export const RETENTION_POLICY_VERSION = '2026-07-14.v2';

export const RETENTION_DATA_CLASSES = [
  'AI_RAW',
  'AI_DERIVED',
  'AI_DECISION',
  'AUDIT',
  'DOMAIN_EVENT',
  'OPERATIONAL_SNAPSHOT',
  'TECHNICAL_TRANSIENT',
] as const;

export type RetentionDataClass = (typeof RETENTION_DATA_CLASSES)[number];
export type RetentionDisposition =
  | 'DELETE'
  | 'ARCHIVE_ONLY'
  | 'KEEP_REBUILDABLE';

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
    extraPredicate: '"status" <> \'IN_PROGRESS\'',
    rationale:
      'Chaves expiradas e finalizadas deixam de oferecer protecao; IN_PROGRESS nunca e removida.',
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
] as const;

const SAFE_IDENTIFIER = /^[A-Za-z][A-Za-z0-9_]*$/;
const SAFE_PREDICATE = /^[A-Za-z0-9_"'()<>.=\s-]+$/;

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

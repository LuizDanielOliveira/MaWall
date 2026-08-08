import { Client } from 'pg';

export const ONDA3_REQUIRED_MIGRATIONS = [
  {
    name: '20260714115900_onda3_delivery_promise_columns',
    checksum:
      '10beac4435567a42894c949b415a8ea8ae7eb5757acad2f93bfcc110c86e2dfc',
  },
  {
    name: '20260714120000_onda3_commercial_integration_platform',
    checksum:
      'cd905c8d0845a05a633e0c40db0b7f6f6f51783899a3d0d3d6b1d6ba7d2f43b8',
  },
  {
    name: '20260714120100_onda3_delivery_promise_index',
    checksum:
      'd4ed15a7382740a7cf8064771c8a9385323e1e0ffc99b763dd6224d3178ec773',
  },
  {
    name: '20260714120200_onda3_partner_resource_quotas',
    checksum:
      '71abd8470cf997786956c72d5966d4709a0f027c6b95b36bd7d1fd8a6c4f1510',
  },
  {
    name: '20260714120300_onda3_integration_replay_reconciliation',
    checksum:
      'cacc9b42fa899675cf7362671e8c6f3519602bd73712cdc30e074f640734a09f',
  },
  {
    name: '20260714120400_onda3_table_session_closed_index',
    checksum:
      '144c2feb08cd4a3d5dfcd9845c3a9ceeddbc0920ede4b7421e67e51a176bf4bc',
  },
  {
    name: '20260714120500_onda3_delivery_delivered_index',
    checksum:
      'cea54121465af3c7354d52c639d5f04a1396e3519b3d84503ee0710f80e3d64c',
  },
  {
    name: '20260714120600_onda3_order_sent_index',
    checksum:
      '9d9f6964443452cb8d54c36504d8784cc858c26a8c90b492f1ce84e71fc46aa2',
  },
  {
    name: '20260714120700_onda3_bill_closed_index',
    checksum:
      'ff44b67df763cb03fe412259a80fa36052cf05a8d304795bdc855691d498363a',
  },
  {
    name: '20260714120800_onda3_cash_register_closed_index',
    checksum:
      '26ad8eff62a62a10ba79f6d8547daf9f53a2dd148fb7d4b80a2a5817e11449a0',
  },
  {
    name: '20260714120900_onda3_ingredient_stock_index',
    checksum:
      'c179dab80f5a960e309222580e90f5abef8037ecd53410df9ea2bb41d4733f10',
  },
  {
    name: '20260714121000_onda3_operational_deadline_expected_index',
    checksum:
      'fa171a539409e76fd09c4332fa574cb36b7b2ddb8e9186ebf1ab270aa5e83b8c',
  },
  {
    name: '20260714121100_onda3_product_reconciliation_trigger',
    checksum:
      '0641c397f45d21a4159a80808b17d617de4bfff6628acb3d2cb9440d8ee330ea',
  },
  {
    name: '20260714121200_onda3_order_reconciliation_trigger',
    checksum:
      '800d7ee2d0d8ecf0b1c16fe49644dc63a1ba4cbe38165ed05aab390c2958e6ab',
  },
  {
    name: '20260714121300_onda3_order_item_reconciliation_trigger',
    checksum:
      '67e7b16dfcb44179f220182c4e444d3ccdf3deb4cf4519ef12074935df032cd9',
  },
  {
    name: '20260714121400_onda3_external_payment_reconciliation_trigger',
    checksum:
      '995d1c49efb0d66fd12800f703135ec6609a2b3efd0ed139867ce6fdaaff1128',
  },
  {
    name: '20260714121500_onda3_webhook_signing_rotation',
    checksum:
      '7883662b85f4489f2210296b45c10a6ee2010c10dde42ae5b32b1a5b29aeeba0',
  },
  {
    name: '20260714121600_onda3_kafka_inbox_attempts',
    checksum:
      '41ef9d869240ad54a9c1576486875fb2d964697558468b84f906040144b158d0',
  },
  {
    name: '20260714121700_onda3_payment_idempotency_redaction',
    checksum:
      'ef7b7990b2e85c315761c3206ac80ac2e1ddca46a52e8efe0007fd32dfb995c3',
  },
  {
    name: '20260714121800_onda3_financial_idempotency_link',
    checksum:
      '89da7eb486d70f62926d47414ea93e60745e5898e246e4d4609d0c86489730d1',
  },
  {
    name: '20260714121900_onda3_idempotency_composite_index',
    checksum:
      '2f1d722c5fe2ce0cf7316f37c9a7f11a506938fd6cfe2984fd15cbd8b981d474',
  },
  {
    name: '20260714122000_onda3_payment_idempotency_link_index',
    checksum:
      '8b536a7fe91f3207e1bdf103c62b31ca1e498fe6ab100f3b6ca83ecaee55f833',
  },
  {
    name: '20260714122100_onda3_financial_idempotency_constraints',
    checksum:
      '86fc303eb3ee4be2d8afbfcff986596d8fc376e0c09d7a0e75e84310f9e0c366',
  },
  {
    name: '20260714122200_onda3_delivery_returned_index',
    checksum:
      '82b6a58c9edd2e157c421ee2c94680a31e3550b4da96404c2e977c3f844e1be0',
  },
  {
    name: '20260714122300_onda3_delivery_settled_index',
    checksum:
      '1fc09d3a981f8443939b458416826d0c062c5873e155ccba08e4516072ceaec9',
  },
  {
    name: '20260714122400_onda3_user_branch_index',
    checksum:
      '266c43a93d294a3337250cd56b1298c0e13233f35679be6cc64350a8a3b0e2f7',
  },
  {
    name: '20260714122500_onda3_drop_redundant_legacy_fks',
    checksum:
      '061b3913d1d16d7eb8dd641ad26173269a99c1645bac349cf7f9f9582dda75aa',
  },
] as const;

const REQUIRED_TABLES = [
  'Plan',
  'PlanVersion',
  'TenantSubscription',
  'UsageReservation',
  'IntegrationConnection',
  'IntegrationSyncRun',
  'IntegrationExternalRecord',
  'IntegrationReconciliationAssessment',
  'PartnerApplication',
  'WebhookDelivery',
  'BillingEventReceipt',
  'OnboardingRun',
  'ImpactMetricRollup',
  'AiInterventionExposure',
  'KafkaInboxAttempt',
  'BranchStorefrontSlug',
  'StorefrontReservedSlug',
  'PublicOrderTicket',
] as const;

const REQUIRED_COLUMNS = [
  ['DeliveryOrder', 'promisedAt'],
  ['DeliveryOrder', 'promisedDeadlineAt'],
  ['IntegrationConnection', 'adapterVersion'],
  ['IntegrationConnection', 'executionRevision'],
  ['IntegrationConnection', 'reconciliationRevision'],
  ['IntegrationConnection', 'webhookSecretRevision'],
  ['IntegrationSyncRun', 'availableAt'],
  ['IntegrationSyncRun', 'replayFromStart'],
  ['IntegrationExternalRecord', 'sourceStream'],
  ['IntegrationExternalRecord', 'committedAt'],
  ['IntegrationReconciliationAssessment', 'sourceFingerprint'],
  ['WebhookEndpoint', 'nextSecretRef'],
  ['WebhookEndpoint', 'nextSigningKeyId'],
  ['WebhookEndpoint', 'nextActivatesAt'],
  ['KafkaInboxAttempt', 'tenantId'],
  ['KafkaInboxAttempt', 'branchId'],
  ['KafkaInboxAttempt', 'consumer'],
  ['KafkaInboxAttempt', 'topic'],
  ['KafkaInboxAttempt', 'partition'],
  ['KafkaInboxAttempt', 'offset'],
  ['KafkaInboxAttempt', 'deliveryFingerprint'],
  ['KafkaInboxAttempt', 'lastErrorFingerprint'],
  ['KafkaInboxAttempt', 'attemptCount'],
  ['KafkaInboxAttempt', 'status'],
  ['KafkaInboxAttempt', 'quarantinedAt'],
  ['IdempotencyKey', 'leaseExpiresAt'],
  ['ExternalPaymentRecord', 'idempotencyKeyId'],
  // Storefront publico: o DADO e o portao. Se `publicOrderingEnabled` sumir num
  // rollback parcial, o resolvedor perde a checagem que impede loja exposta.
  ['Branch', 'publicOrderingEnabled'],
  ['BranchSettings', 'publicOrderAutoAccept'],
  ['BranchSettings', 'publicOrderMaxTotalCents'],
  ['BranchSettings', 'publicOrderMaxItems'],
  ['BranchSettings', 'publicOrderHourlyCap'],
  // Teto agregado da cotacao paga. Se a coluna sumir num rollback parcial, a
  // rota que gasta Mapbox volta a ter APENAS teto por IP — que e a lacuna que
  // o item 13 do veredito pre-W2 fechou.
  ['BranchSettings', 'publicQuoteHourlyCap'],
  ['PublicOrderTicket', 'trackingTokenHash'],
  ['PublicOrderTicket', 'clientRequestId'],
  ['PublicOrderTicket', 'itemsSnapshot'],
  ['PublicOrderTicket', 'expiresAt'],
  // FK composta que impede vincular produto de um restaurante ao grupo de
  // precos de outro. Sem estas colunas a garantia volta a ser so do codigo.
  ['ProductModifierGroup', 'tenantId'],
  ['ProductModifierGroup', 'branchId'],
] as const;

export const ONDA3_REQUIRED_INDEXES = [
  index(
    'DeliveryOrder_tenantId_branchId_promisedDeadlineAt_idx',
    'DeliveryOrder',
    ['tenantId', 'branchId', 'promisedDeadlineAt'],
  ),
  index('TableSession_tenantId_branchId_closedAt_idx', 'TableSession', [
    'tenantId',
    'branchId',
    'closedAt',
  ]),
  index('DeliveryOrder_tenantId_branchId_deliveredAt_idx', 'DeliveryOrder', [
    'tenantId',
    'branchId',
    'deliveredAt',
  ]),
  index('Order_tenantId_branchId_sentAt_idx', 'Order', [
    'tenantId',
    'branchId',
    'sentAt',
  ]),
  index('Bill_tenantId_branchId_closedAt_idx', 'Bill', [
    'tenantId',
    'branchId',
    'closedAt',
  ]),
  index('CashRegister_tenantId_branchId_closedAt_idx', 'CashRegister', [
    'tenantId',
    'branchId',
    'closedAt',
  ]),
  index(
    'Ingredient_tenantId_branchId_isActive_currentStock_idx',
    'Ingredient',
    ['tenantId', 'branchId', 'isActive', 'currentStock'],
  ),
  index(
    'OperationalDeadline_tenantId_branchId_streamType_expectedAt_idx',
    'OperationalDeadline',
    ['tenantId', 'branchId', 'streamType', 'expectedAt'],
  ),
  index(
    'TenantSubscription_one_current_per_tenant_key',
    'TenantSubscription',
    ['tenantId'],
    true,
    ['status', 'trial', 'active', 'past_due', 'suspended'],
  ),
  index(
    'IntegrationExternalRecord_identity_key',
    'IntegrationExternalRecord',
    [
      'connectionId',
      'entityType',
      'externalId',
      'adapterVersion',
      'executionRevision',
      'syncRunId',
      'checksum',
    ],
    true,
  ),
  index(
    'IntegrationConnection_tenantId_branchId_provider_status_idx',
    'IntegrationConnection',
    ['tenantId', 'branchId', 'provider', 'status'],
  ),
  index(
    'IntegrationMapping_local_revision_key',
    'IntegrationMapping',
    ['connectionId', 'executionRevision', 'localEntityType', 'localEntityId'],
    true,
    ['archivedat', 'is null'],
  ),
  index(
    'IntegrationMapping_external_revision_key',
    'IntegrationMapping',
    ['connectionId', 'executionRevision', 'externalEntityType', 'externalId'],
    true,
    ['archivedat', 'is null'],
  ),
  index(
    'IntegrationReconciliationIssue_revision_key',
    'IntegrationReconciliationIssue',
    ['connectionId', 'executionRevision', 'issueKey'],
    true,
  ),
  index('WebhookDelivery_tenant_fair_due_idx', 'WebhookDelivery', [
    'tenantId',
    'status',
    'availableAt',
    'createdAt',
    'id',
  ]),
  index(
    'KafkaInboxAttempt_source_key',
    'KafkaInboxAttempt',
    ['consumer', 'topic', 'partition', 'offset'],
    true,
  ),
  index('KafkaInboxAttempt_status_quarantinedAt_idx', 'KafkaInboxAttempt', [
    'status',
    'quarantinedAt',
  ]),
  index('KafkaInboxAttempt_tenant_branch_status_idx', 'KafkaInboxAttempt', [
    'tenantId',
    'branchId',
    'status',
    'quarantinedAt',
  ]),
  index(
    'IdempotencyKey_tenant_branch_id_key',
    'IdempotencyKey',
    ['tenantId', 'branchId', 'id'],
    true,
  ),
  index(
    'ExternalPaymentRecord_tenant_branch_idempotency_key',
    'ExternalPaymentRecord',
    ['tenantId', 'branchId', 'idempotencyKeyId'],
    true,
  ),
  index('DeliveryOrder_returnedAt_idx', 'DeliveryOrder', ['returnedAt']),
  index('DeliveryOrder_settledAt_idx', 'DeliveryOrder', ['settledAt']),
  index('User_tenantId_branchId_idx', 'User', ['tenantId', 'branchId']),
  // Storefront publico.
  //
  // Este indice PARCIAL e a razao de o registro aqui existir: o Prisma nao
  // modela predicado, entao ele nao aparece no `migrate diff` e ninguem o
  // verificaria. Sem ele, uma filial poderia acumular varios slugs ACTIVE e o
  // resolvedor passaria a depender de ordenacao para escolher qual link vale.
  index(
    'BranchStorefrontSlug_active_branch_key',
    'BranchStorefrontSlug',
    ['tenantId', 'branchId'],
    true,
    // Tokens em minusculas: `predicateMatches` normaliza o predicado do
    // catalogo antes de comparar. O texto real vira
    // `status = active::storefrontslugstatus` depois da normalizacao.
    ['status', 'active'],
  ),
  // Namespace global de slug, cobrindo ativos E aposentados: e o que impede um
  // restaurante de reivindicar o endereco publico que outro abandonou.
  index(
    'BranchStorefrontSlug_slug_key',
    'BranchStorefrontSlug',
    ['slug'],
    true,
  ),
  index(
    'PublicOrderTicket_tenantId_branchId_clientRequestId_key',
    'PublicOrderTicket',
    ['tenantId', 'branchId', 'clientRequestId'],
    true,
  ),
  index(
    'PublicOrderTicket_trackingTokenHash_key',
    'PublicOrderTicket',
    ['trackingTokenHash'],
    true,
  ),
  index(
    'PublicOrderTicket_tenantId_branchId_status_createdAt_idx',
    'PublicOrderTicket',
    ['tenantId', 'branchId', 'status', 'createdAt'],
  ),
  index('ProductModifierGroup_tenantId_branchId_idx', 'ProductModifierGroup', [
    'tenantId',
    'branchId',
  ]),
] as const;

export const ONDA3_REQUIRED_CONSTRAINTS = [
  foreignKey(
    'IntegrationConnection_tenantId_branchId_fkey',
    'IntegrationConnection',
    ['tenantId', 'branchId'],
    'Branch',
    ['tenantId', 'id'],
    'r',
  ),
  foreignKey(
    'IntegrationSyncRun_scope_fkey',
    'IntegrationSyncRun',
    ['tenantId', 'branchId', 'connectionId'],
    'IntegrationConnection',
    ['tenantId', 'branchId', 'id'],
    'c',
  ),
  foreignKey(
    'IntegrationExternalRecord_scope_fkey',
    'IntegrationExternalRecord',
    ['tenantId', 'branchId', 'connectionId'],
    'IntegrationConnection',
    ['tenantId', 'branchId', 'id'],
    'c',
  ),
  foreignKey(
    'IntegrationExternalRecord_syncRun_scope_contract_revision_fkey',
    'IntegrationExternalRecord',
    [
      'tenantId',
      'branchId',
      'connectionId',
      'syncRunId',
      'adapterVersion',
      'executionRevision',
    ],
    'IntegrationSyncRun',
    [
      'tenantId',
      'branchId',
      'connectionId',
      'id',
      'adapterVersion',
      'executionRevision',
    ],
    'r',
  ),
  foreignKey(
    'IntegrationReconciliationAssessment_scope_fkey',
    'IntegrationReconciliationAssessment',
    ['tenantId', 'branchId', 'connectionId'],
    'IntegrationConnection',
    ['tenantId', 'branchId', 'id'],
    'c',
  ),
  foreignKey(
    'BillingInvoice_subscription_scope_fkey',
    'BillingInvoice',
    ['tenantId', 'subscriptionId'],
    'TenantSubscription',
    ['tenantId', 'id'],
    'r',
  ),
  foreignKey(
    'BillingPayment_invoice_scope_fkey',
    'BillingPayment',
    ['tenantId', 'invoiceId'],
    'BillingInvoice',
    ['tenantId', 'id'],
    'r',
  ),
  foreignKey(
    'WebhookDelivery_subscription_scope_fkey',
    'WebhookDelivery',
    ['tenantId', 'endpointId', 'subscriptionId'],
    'WebhookSubscription',
    ['tenantId', 'endpointId', 'id'],
    'r',
  ),
  checkConstraint(
    'WebhookEndpoint_next_signing_key_shape_check',
    'WebhookEndpoint',
    ['nextSecretRef', 'nextSigningKeyId', 'nextActivatesAt'],
    [
      'nextsecretref is null and nextsigningkeyid is null and nextactivatesat is null',
      'nextactivatesat is null or nextsecretref is not null',
      'nextsecretref is not null and nextsigningkeyid is not null and nextactivatesat is not null',
    ],
  ),
  foreignKey(
    'KafkaInboxAttempt_tenantId_fkey',
    'KafkaInboxAttempt',
    ['tenantId'],
    'Tenant',
    ['id'],
    'r',
  ),
  foreignKey(
    'KafkaInboxAttempt_tenantId_branchId_fkey',
    'KafkaInboxAttempt',
    ['tenantId', 'branchId'],
    'Branch',
    ['tenantId', 'id'],
    'r',
  ),
  checkConstraint(
    'KafkaInboxAttempt_delivery_shape_check',
    'KafkaInboxAttempt',
    ['consumer', 'topic', 'partition', 'offset', 'attemptCount'],
    ['consumer', 'topic', 'partition >= 0', 'offset >= 0', 'attemptcount >= 1'],
  ),
  checkConstraint(
    'KafkaInboxAttempt_fingerprints_sha256_check',
    'KafkaInboxAttempt',
    ['deliveryFingerprint', 'lastErrorFingerprint'],
    ['deliveryfingerprint', 'lasterrorfingerprint', 'a-f0-9', '{64}'],
  ),
  checkConstraint(
    'KafkaInboxAttempt_status_shape_check',
    'KafkaInboxAttempt',
    ['status', 'quarantinedAt'],
    [
      'status = retrying::kafkainboxattemptstatus',
      'quarantinedat is null',
      'status = quarantined::kafkainboxattemptstatus',
      'quarantinedat is not null',
    ],
  ),
  foreignKey(
    'ExternalPaymentRecord_tenantId_branchId_idempotencyKeyId_fkey',
    'ExternalPaymentRecord',
    ['tenantId', 'branchId', 'idempotencyKeyId'],
    'IdempotencyKey',
    ['tenantId', 'branchId', 'id'],
    'r',
  ),
  checkConstraint(
    'IdempotencyKey_lease_window_check',
    'IdempotencyKey',
    ['leaseExpiresAt', 'lockedAt'],
    ['leaseexpiresat is null', 'leaseexpiresat >= lockedat'],
  ),
] as const;

export const ONDA3_FORBIDDEN_LEGACY_CONSTRAINTS = [
  'AiRecommendation_branchId_fkey',
  'Bill_orderId_fkey',
  'Bill_tableSessionId_fkey',
  'BillItem_billId_fkey',
  'BillSplit_billId_fkey',
  'BranchSettings_branchId_fkey',
  'CashMethodReconciliation_cashRegisterId_fkey',
  'CashMovement_cashRegisterId_fkey',
  'CashRegister_branchId_fkey',
  'ExternalPaymentRecord_billId_fkey',
  'ExternalPaymentRecord_cashRegisterId_fkey',
  'KitchenStation_branchId_fkey',
  'KitchenTicket_branchId_fkey',
  'KitchenTicket_kitchenStationId_fkey',
  'KitchenTicket_orderId_fkey',
  'Order_tableSessionId_fkey',
  'OrderItem_orderId_fkey',
  'OrderItem_productId_fkey',
  'Product_branchId_fkey',
  'RestaurantTable_branchId_fkey',
  'TableSession_tableId_fkey',
  'UserRole_roleId_fkey',
  'UserRole_userId_fkey',
] as const;

export const ONDA3_REQUIRED_TRIGGERS = [
  trigger(
    'IntegrationConnection_terminal_state_trigger',
    'IntegrationConnection',
    'protect_disconnected_integration_state',
  ),
  trigger(
    'ApiCredential_partner_branch_scope_trigger',
    'ApiCredential',
    'enforce_partner_child_branch_scope',
  ),
  trigger(
    'WebhookEndpoint_partner_branch_scope_trigger',
    'WebhookEndpoint',
    'enforce_partner_child_branch_scope',
  ),
  trigger(
    'IntegrationSyncRun_adapter_version_matches_connection_trigger',
    'IntegrationSyncRun',
    'enforce_integration_run_adapter_version',
  ),
  trigger(
    'IntegrationMapping_revision_matches_connection_trigger',
    'IntegrationMapping',
    'enforce_integration_mapping_invariants',
  ),
  trigger(
    'IntegrationExternalRecord_contract_matches_connection_trigger',
    'IntegrationExternalRecord',
    'enforce_integration_webhook_record_adapter_version',
  ),
  trigger(
    'IntegrationConnection_advance_revisions_trigger',
    'IntegrationConnection',
    'advance_integration_connection_revisions',
  ),
  trigger(
    'IntegrationReconciliationAssessment_immutable_trigger',
    'IntegrationReconciliationAssessment',
    'prevent_integration_reconciliation_assessment_update',
  ),
  trigger(
    'Product_change_invalidate_integration_reconciliation_trigger',
    'Product',
    'invalidate_reconciliation_for_changed_target',
  ),
  trigger(
    'Order_change_invalidate_integration_reconciliation_trigger',
    'Order',
    'invalidate_reconciliation_for_changed_target',
  ),
  trigger(
    'OrderItem_change_invalidate_integration_reconciliation_trigger',
    'OrderItem',
    'invalidate_reconciliation_for_changed_target',
  ),
  trigger(
    'ExternalPaymentRecord_change_invalidate_reconciliation_trigger',
    'ExternalPaymentRecord',
    'invalidate_reconciliation_for_changed_target',
  ),
] as const;

export interface Onda3IndexCatalogRow {
  name: string;
  tableName: string;
  columns: string[];
  unique: boolean;
  predicate: string | null;
  valid: boolean;
  ready: boolean;
  live: boolean;
}

export interface Onda3ConstraintCatalogRow {
  name: string;
  tableName: string;
  type: string;
  columns: string[];
  referencedTable: string | null;
  referencedColumns: string[];
  deleteAction: string;
  updateAction: string;
  validated: boolean;
  definition: string | null;
}

export interface Onda3TriggerCatalogRow {
  name: string;
  tableName: string;
  functionName: string;
  enabled: string;
}

const SAFE_SCHEMA = /^[a-z_][a-z0-9_]{0,62}$/;
const DEFAULT_WAIT_TIMEOUT_MS = 10 * 60_000;
const DEFAULT_WAIT_INTERVAL_MS = 2_000;

type Queryable = Pick<Client, 'query'>;

export interface Onda3SchemaFinding {
  edge: string;
  violations: number;
}

export interface Onda3SchemaPreflightResult {
  ready: boolean;
  databaseMode: 'bootstrap' | 'existing-database';
  findings: Onda3SchemaFinding[];
}

export interface Onda3SchemaWaitResult {
  result: Onda3SchemaPreflightResult;
  attempts: number;
  timedOut: boolean;
}

export interface Onda3SchemaWaitOptions {
  timeoutMs?: number;
  intervalMs?: number;
  now?: () => number;
  sleep?: (milliseconds: number) => Promise<void>;
  inspect?: (configuredUrl: string) => Promise<Onda3SchemaPreflightResult>;
}

export async function runOnda3SchemaPreflight(
  configuredUrl: string,
): Promise<Onda3SchemaPreflightResult> {
  const url = new URL(configuredUrl);
  const schema = url.searchParams.get('schema');
  url.searchParams.delete('schema');
  if (schema && !SAFE_SCHEMA.test(schema)) {
    throw new Error('DATABASE_URL schema is invalid');
  }

  const client = new Client({
    connectionString: url.toString(),
    connectionTimeoutMillis: 5_000,
    query_timeout: 35_000,
  });
  await client.connect();
  let transactionOpen = false;
  try {
    await client.query('BEGIN READ ONLY');
    transactionOpen = true;
    await client.query(`SET LOCAL statement_timeout = '30s'`);
    if (schema) {
      const schemaState = await client.query<{ present: boolean }>(
        `SELECT EXISTS (
           SELECT 1 FROM pg_namespace WHERE nspname = $1
         ) AS present`,
        [schema],
      );
      if (!schemaState.rows[0]?.present) {
        await client.query('ROLLBACK');
        transactionOpen = false;
        return bootstrapResult('schema.missing');
      }
      await client.query(`SET LOCAL search_path TO "${schema}"`);
    }

    const result = await inspectOnda3Schema(client);
    await client.query('ROLLBACK');
    transactionOpen = false;
    return result;
  } finally {
    if (transactionOpen) {
      await client.query('ROLLBACK').catch(() => undefined);
    }
    await client.end();
  }
}

export async function waitForOnda3Schema(
  configuredUrl: string,
  options: Onda3SchemaWaitOptions = {},
): Promise<Onda3SchemaWaitResult> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_WAIT_TIMEOUT_MS;
  const intervalMs = options.intervalMs ?? DEFAULT_WAIT_INTERVAL_MS;
  const now = options.now ?? Date.now;
  const sleep =
    options.sleep ??
    ((milliseconds: number) =>
      new Promise<void>((resolve) => setTimeout(resolve, milliseconds)));
  const inspect = options.inspect ?? runOnda3SchemaPreflight;
  const deadline = now() + timeoutMs;
  let attempts = 0;
  let lastResult: Onda3SchemaPreflightResult | undefined;
  let lastError: unknown;

  while (true) {
    attempts += 1;
    try {
      lastResult = await inspect(configuredUrl);
      lastError = undefined;
      if (lastResult.ready) {
        return { result: lastResult, attempts, timedOut: false };
      }
    } catch (error: unknown) {
      lastError = error;
    }

    const remainingMs = deadline - now();
    if (remainingMs <= 0) {
      if (lastResult) {
        return { result: lastResult, attempts, timedOut: true };
      }
      throw lastError;
    }
    await sleep(Math.min(intervalMs, remainingMs));
  }
}

export async function inspectOnda3Schema(
  client: Queryable,
): Promise<Onda3SchemaPreflightResult> {
  const findings: Onda3SchemaFinding[] = [];
  const migrationTable = await client.query<{ present: boolean }>(
    `SELECT to_regclass(format('%I', '_prisma_migrations')) IS NOT NULL AS present`,
  );
  if (!migrationTable.rows[0]?.present) {
    return bootstrapResult('catalog.table._prisma_migrations');
  }

  await inspectMigrationLedger(client, findings);
  await inspectTables(client, findings);
  await inspectColumns(client, findings);
  await inspectIndexes(client, findings);
  await inspectConstraints(client, findings);
  await inspectTriggers(client, findings);

  const missingCatalog = findings.some((finding) =>
    finding.edge.startsWith('catalog.'),
  );
  if (!missingCatalog) {
    await inspectSeedAndTenantCoverage(client, findings);
  }

  return {
    ready: findings.length === 0,
    databaseMode: 'existing-database',
    findings,
  };
}

async function inspectMigrationLedger(
  client: Queryable,
  findings: Onda3SchemaFinding[],
) {
  const requiredNames = ONDA3_REQUIRED_MIGRATIONS.map(({ name }) => name);
  const rows = await client.query<{
    migrationName: string;
    checksum: string;
    finished: boolean;
    rolledBack: boolean;
    appliedSteps: number;
  }>(
    `SELECT
       migration_name AS "migrationName",
       checksum,
       finished_at IS NOT NULL AS finished,
       rolled_back_at IS NOT NULL AS "rolledBack",
       applied_steps_count AS "appliedSteps"
     FROM "_prisma_migrations"
     WHERE migration_name = ANY($1::text[])`,
    [requiredNames],
  );
  const expectedByName = new Map<
    string,
    (typeof ONDA3_REQUIRED_MIGRATIONS)[number]
  >(ONDA3_REQUIRED_MIGRATIONS.map((migration) => [migration.name, migration]));

  for (const migration of ONDA3_REQUIRED_MIGRATIONS) {
    const valid = rows.rows.filter(
      (row) =>
        row.migrationName === migration.name &&
        row.finished &&
        !row.rolledBack &&
        row.appliedSteps > 0 &&
        row.checksum === migration.checksum,
    );
    if (valid.length !== 1) {
      findings.push({
        edge: `migration.${migration.name}.authoritative`,
        violations: 1,
      });
    }
  }

  for (const row of rows.rows) {
    const expected = expectedByName.get(row.migrationName);
    if (
      expected &&
      row.finished &&
      !row.rolledBack &&
      row.checksum !== expected.checksum
    ) {
      findings.push({
        edge: `migration.${row.migrationName}.checksum`,
        violations: 1,
      });
    }
  }

  const unresolved = await client.query<{ violations: string }>(
    `SELECT COUNT(*)::text AS violations
     FROM "_prisma_migrations"
     WHERE finished_at IS NULL AND rolled_back_at IS NULL`,
  );
  const unresolvedCount = Number(unresolved.rows[0]?.violations ?? 0);
  if (unresolvedCount > 0) {
    findings.push({
      edge: 'migration.unresolved',
      violations: unresolvedCount,
    });
  }
}

async function inspectTables(
  client: Queryable,
  findings: Onda3SchemaFinding[],
) {
  const rows = await client.query<{ relation: string; present: boolean }>(
    `SELECT relation, to_regclass(format('%I', relation)) IS NOT NULL AS present
     FROM unnest($1::text[]) AS relation`,
    [[...REQUIRED_TABLES]],
  );
  const present = new Set(
    rows.rows.filter((row) => row.present).map((row) => row.relation),
  );
  for (const table of REQUIRED_TABLES) {
    if (!present.has(table)) {
      findings.push({ edge: `catalog.table.${table}`, violations: 1 });
    }
  }
}

async function inspectColumns(
  client: Queryable,
  findings: Onda3SchemaFinding[],
) {
  const rows = await client.query<{ tableName: string; columnName: string }>(
    `SELECT table_name AS "tableName", column_name AS "columnName"
     FROM information_schema.columns
     WHERE table_schema = current_schema()
       AND (table_name, column_name) IN (
         SELECT required.table_name, required.column_name
         FROM unnest($1::text[], $2::text[]) AS required(table_name, column_name)
       )`,
    [
      REQUIRED_COLUMNS.map(([table]) => table),
      REQUIRED_COLUMNS.map(([, column]) => column),
    ],
  );
  const present = new Set(
    rows.rows.map((row) => `${row.tableName}.${row.columnName}`),
  );
  for (const [table, column] of REQUIRED_COLUMNS) {
    if (!present.has(`${table}.${column}`)) {
      findings.push({
        edge: `catalog.column.${table}.${column}`,
        violations: 1,
      });
    }
  }
}

async function inspectIndexes(
  client: Queryable,
  findings: Onda3SchemaFinding[],
) {
  const rows = await client.query<Onda3IndexCatalogRow>(
    `SELECT index_class.relname AS name,
            table_class.relname AS "tableName",
            ARRAY(
              SELECT attribute.attname::text
              FROM unnest(index_state.indkey) WITH ORDINALITY AS key(attnum, position)
              JOIN pg_attribute AS attribute
                ON attribute.attrelid = index_state.indrelid
               AND attribute.attnum = key.attnum
              WHERE key.position <= index_state.indnkeyatts
              ORDER BY key.position
            ) AS columns,
            index_state.indisunique AS "unique",
            pg_get_expr(index_state.indpred, index_state.indrelid) AS predicate,
            index_state.indisvalid AS valid,
            index_state.indisready AS ready,
            index_state.indislive AS live
     FROM pg_index AS index_state
     JOIN pg_class AS index_class ON index_class.oid = index_state.indexrelid
     JOIN pg_class AS table_class ON table_class.oid = index_state.indrelid
     JOIN pg_namespace AS namespace ON namespace.oid = table_class.relnamespace
     WHERE namespace.nspname = current_schema()
       AND index_class.relname = ANY($1::text[])`,
    [ONDA3_REQUIRED_INDEXES.map(({ name }) => name)],
  );
  findings.push(...evaluateOnda3IndexCatalog(rows.rows));
}

async function inspectConstraints(
  client: Queryable,
  findings: Onda3SchemaFinding[],
) {
  const rows = await client.query<Onda3ConstraintCatalogRow>(
    `SELECT constraint_state.conname AS name,
            table_class.relname AS "tableName",
            constraint_state.contype AS type,
            ARRAY(
              SELECT attribute.attname::text
              FROM unnest(constraint_state.conkey) WITH ORDINALITY AS key(attnum, position)
              JOIN pg_attribute AS attribute
                ON attribute.attrelid = constraint_state.conrelid
               AND attribute.attnum = key.attnum
              ORDER BY key.position
            ) AS columns,
            referenced_class.relname AS "referencedTable",
            COALESCE(ARRAY(
              SELECT attribute.attname::text
              FROM unnest(constraint_state.confkey) WITH ORDINALITY AS key(attnum, position)
              JOIN pg_attribute AS attribute
                ON attribute.attrelid = constraint_state.confrelid
               AND attribute.attnum = key.attnum
              ORDER BY key.position
            ), ARRAY[]::text[]) AS "referencedColumns",
            constraint_state.confdeltype AS "deleteAction",
            constraint_state.confupdtype AS "updateAction",
            constraint_state.convalidated AS validated,
            pg_get_constraintdef(constraint_state.oid, true) AS definition
     FROM pg_constraint AS constraint_state
     JOIN pg_class AS table_class ON table_class.oid = constraint_state.conrelid
     LEFT JOIN pg_class AS referenced_class
       ON referenced_class.oid = constraint_state.confrelid
     JOIN pg_namespace AS namespace ON namespace.oid = table_class.relnamespace
     WHERE namespace.nspname = current_schema()
       AND constraint_state.conname = ANY($1::text[])`,
    [
      [
        ...ONDA3_REQUIRED_CONSTRAINTS.map(({ name }) => name),
        ...ONDA3_FORBIDDEN_LEGACY_CONSTRAINTS,
      ],
    ],
  );
  findings.push(...evaluateOnda3ConstraintCatalog(rows.rows));
}

async function inspectTriggers(
  client: Queryable,
  findings: Onda3SchemaFinding[],
) {
  const rows = await client.query<Onda3TriggerCatalogRow>(
    `SELECT trigger_state.tgname AS name,
            table_class.relname AS "tableName",
            trigger_function.proname AS "functionName",
            trigger_state.tgenabled AS enabled
     FROM pg_trigger AS trigger_state
     JOIN pg_class AS table_class ON table_class.oid = trigger_state.tgrelid
     JOIN pg_proc AS trigger_function
       ON trigger_function.oid = trigger_state.tgfoid
     JOIN pg_namespace AS namespace ON namespace.oid = table_class.relnamespace
     WHERE namespace.nspname = current_schema()
       AND NOT trigger_state.tgisinternal
       AND trigger_state.tgname = ANY($1::text[])`,
    [ONDA3_REQUIRED_TRIGGERS.map(({ name }) => name)],
  );
  findings.push(...evaluateOnda3TriggerCatalog(rows.rows));
}

export function evaluateOnda3IndexCatalog(
  rows: readonly Onda3IndexCatalogRow[],
): Onda3SchemaFinding[] {
  const findings: Onda3SchemaFinding[] = [];
  for (const expected of ONDA3_REQUIRED_INDEXES) {
    const named = rows.filter((row) => row.name === expected.name);
    const matches = named.filter(
      (row) =>
        row.tableName === expected.tableName &&
        sameStrings(row.columns, expected.columns) &&
        row.unique === expected.unique &&
        predicateMatches(row.predicate, expected.predicateTokens) &&
        row.valid &&
        row.ready &&
        row.live,
    );
    if (named.length !== 1 || matches.length !== 1) {
      findings.push({
        edge: `catalog.index.${expected.name}`,
        violations: 1,
      });
    }
  }
  return findings;
}

export function evaluateOnda3ConstraintCatalog(
  rows: readonly Onda3ConstraintCatalogRow[],
): Onda3SchemaFinding[] {
  const findings: Onda3SchemaFinding[] = [];
  for (const expected of ONDA3_REQUIRED_CONSTRAINTS) {
    const named = rows.filter((row) => row.name === expected.name);
    const matches = named.filter((row) => {
      if (
        row.tableName !== expected.tableName ||
        row.type !== expected.type ||
        !sameStrings(row.columns, expected.columns) ||
        !row.validated
      ) {
        return false;
      }
      if (expected.type === 'c') {
        return predicateMatches(row.definition, expected.definitionTokens);
      }
      return (
        row.referencedTable === expected.referencedTable &&
        sameStrings(row.referencedColumns, expected.referencedColumns) &&
        row.deleteAction === expected.deleteAction &&
        row.updateAction === 'c'
      );
    });
    if (named.length !== 1 || matches.length !== 1) {
      findings.push({
        edge: `catalog.constraint.${expected.name}`,
        violations: 1,
      });
    }
  }
  for (const forbidden of ONDA3_FORBIDDEN_LEGACY_CONSTRAINTS) {
    const violations = rows.filter((row) => row.name === forbidden).length;
    if (violations > 0) {
      findings.push({
        edge: `catalog.constraint.${forbidden}.forbidden`,
        violations,
      });
    }
  }
  return findings;
}

export function evaluateOnda3TriggerCatalog(
  rows: readonly Onda3TriggerCatalogRow[],
): Onda3SchemaFinding[] {
  const findings: Onda3SchemaFinding[] = [];
  for (const expected of ONDA3_REQUIRED_TRIGGERS) {
    const named = rows.filter((row) => row.name === expected.name);
    const matches = named.filter(
      (row) =>
        row.tableName === expected.tableName &&
        row.functionName === expected.functionName &&
        ['O', 'A'].includes(row.enabled),
    );
    if (named.length !== 1 || matches.length !== 1) {
      findings.push({
        edge: `catalog.trigger.${expected.name}`,
        violations: 1,
      });
    }
  }
  return findings;
}

async function inspectSeedAndTenantCoverage(
  client: Queryable,
  findings: Onda3SchemaFinding[],
) {
  const catalog = await client.query<{
    legacyPlan: boolean;
    trialPlan: boolean;
    resourceEntitlements: string;
  }>(
    `SELECT
       EXISTS (
         SELECT 1 FROM "Plan" AS plan
         JOIN "PlanVersion" AS version ON version."planId" = plan."id"
         WHERE plan."code" = 'LEGACY_FULL'
           AND version."id" = 'plan_version_legacy_full_v1'
       ) AS "legacyPlan",
       EXISTS (
         SELECT 1 FROM "Plan" AS plan
         JOIN "PlanVersion" AS version ON version."planId" = plan."id"
         WHERE plan."code" = 'FOUNDATION_TRIAL'
           AND version."id" = 'plan_version_foundation_trial_v1'
       ) AS "trialPlan",
       (
         SELECT COUNT(*)::text FROM "PlanEntitlement"
         WHERE "planVersionId" IN (
           'plan_version_legacy_full_v1',
           'plan_version_foundation_trial_v1'
         )
           AND "capability" IN (
             'partner_api.applications.max',
             'partner_api.credentials.max',
             'webhooks.endpoints.max'
           )
       ) AS "resourceEntitlements"`,
  );
  const row = catalog.rows[0];
  if (!row?.legacyPlan) {
    findings.push({ edge: 'data.plan.LEGACY_FULL', violations: 1 });
  }
  if (!row?.trialPlan) {
    findings.push({ edge: 'data.plan.FOUNDATION_TRIAL', violations: 1 });
  }
  const resourceEntitlements = Number(row?.resourceEntitlements ?? 0);
  if (resourceEntitlements !== 6) {
    findings.push({
      edge: 'data.plan.resource-entitlements',
      violations: Math.abs(6 - resourceEntitlements) || 1,
    });
  }

  const tenantsWithoutSubscription = await client.query<{
    violations: string;
  }>(
    `SELECT COUNT(*)::text AS violations
     FROM "Tenant" AS tenant
     WHERE NOT EXISTS (
       SELECT 1
       FROM "TenantSubscription" AS subscription
       WHERE subscription."tenantId" = tenant."id"
         AND subscription."status" IN (
           'TRIAL'::"SubscriptionStatus",
           'ACTIVE'::"SubscriptionStatus",
           'PAST_DUE'::"SubscriptionStatus",
           'SUSPENDED'::"SubscriptionStatus"
         )
     )`,
  );
  const uncovered = Number(tenantsWithoutSubscription.rows[0]?.violations ?? 0);
  if (uncovered > 0) {
    findings.push({
      edge: 'data.tenant.current-subscription',
      violations: uncovered,
    });
  }
}

function bootstrapResult(edge: string): Onda3SchemaPreflightResult {
  return {
    ready: false,
    databaseMode: 'bootstrap',
    findings: [{ edge, violations: 1 }],
  };
}

function index(
  name: string,
  tableName: string,
  columns: readonly string[],
  unique = false,
  predicateTokens: readonly string[] | null = null,
) {
  return { name, tableName, columns, unique, predicateTokens };
}

function foreignKey(
  name: string,
  tableName: string,
  columns: readonly string[],
  referencedTable: string,
  referencedColumns: readonly string[],
  deleteAction: 'c' | 'r',
) {
  return {
    type: 'f' as const,
    name,
    tableName,
    columns,
    referencedTable,
    referencedColumns,
    deleteAction,
  };
}

function checkConstraint(
  name: string,
  tableName: string,
  columns: readonly string[],
  definitionTokens: readonly string[],
) {
  return {
    type: 'c' as const,
    name,
    tableName,
    columns,
    definitionTokens,
  };
}

function trigger(name: string, tableName: string, functionName: string) {
  return { name, tableName, functionName };
}

function sameStrings(
  actual: readonly string[],
  expected: readonly string[],
): boolean {
  return (
    actual.length === expected.length &&
    actual.every((value, index) => value === expected[index])
  );
}

function predicateMatches(
  actual: string | null,
  expectedTokens: readonly string[] | null,
): boolean {
  if (!expectedTokens) return actual === null;
  if (!actual) return false;
  const normalized = actual
    .toLowerCase()
    .replace(/["'()]/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/\s*::\s*/g, '::')
    .trim();
  return expectedTokens.every((token) => normalized.includes(token));
}

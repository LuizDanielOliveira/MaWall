import { Client } from 'pg';

export const ONDA3_REQUIRED_MIGRATIONS = [
  {
    // Aceite automatico na entrega (22/11/2026): a coluna
    // `publicOrderAutoAcceptDelivery` de `BranchSettings`. Mesma barreira do
    // pronto pelo tempo, logo abaixo: o client novo pede a coluna em toda
    // leitura de `BranchSettings` sem `select` explicito, e um worker que
    // suba antes da migracao quebraria nelas.
    name: '20261122120000_aceite_automatico_na_entrega',
    checksum:
      'a677f617866855cdbc75208255c0cc7229a6eb5bfb47ba4cb283b62457a17fe4',
  },
  {
    // Pronto pelo tempo (15/11/2026), passo 1: os tres campos da filial
    // (`readyAuthority`, `readyClockCounter`, `readyOverdueAlert`). Barreira
    // para os workers: o client novo le as colunas em todo SELECT de
    // `BranchSettings` sem `select` explicito, e o worker critico (o tique do
    // agendado, o encalhado e o vigia do pronto) nao pode subir antes delas.
    name: '20261115120000_pronto_pelo_tempo_filial',
    checksum:
      '72a5387c15b1250ee6ddbb20a79c072d62f0a6d12869b1025f692efef48f2669',
  },
  {
    // Pronto pelo tempo, passo 2: o relogio congelado na comanda
    // (`KitchenTicket.ready*`). Mesma barreira: toda comanda nova grava as
    // colunas, e uma leitura sem `select` as pede.
    name: '20261115120100_pronto_pelo_tempo_comanda',
    checksum:
      '446fef402e2bc43974a587b066a311d97596da4a26fc7e3eb188e66c87c6ed23',
  },
  {
    // Onda R1 (02/10/2026): ponto focal da capa, link de redefinir acesso
    // emitido pela equipe e aviso de inatividade. Barreira para os workers: o
    // client novo le as tres colunas em todo SELECT sem `select` explicito.
    name: '20261002120000_loja_r1_conta_e_capa',
    checksum:
      '101a5dbf7fc76476daaefecd6b545b9e165729827489565028ab81498a68e82a',
  },
  {
    name: '20261001010000_loyalty_teaser_presentation',
    checksum:
      'f3d91f3ab53b805de2ac71be5e6dd2b3c0b7d6681d27c20bfd2cad0f24e93a0e',
  },
  {
    name: '20261001005000_customer_persistent_identity',
    checksum:
      '60c2174c566abf359939b8bb3bdd620895fa4814296c83614e2e032f68e3ca80',
  },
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
  {
    name: '20260812010000_tenant_isolation_public_coupon_relations',
    checksum:
      'f7c64d835ed1ce8f17708cf6ab5a5e5d5a0e27b31c738e528367f08e1e7adc2f',
  },
  {
    name: '20260812020000_idempotency_transaction_kernel',
    checksum:
      '5df0b765c17e53b76b90f98d7e49de4b1790f20a5346b4cc94759d8e4e6aad5b',
  },
  {
    name: '20260812043000_money01_regionalization_expand',
    checksum:
      'ace5319dc12d18d900801d072701a1686d8ff06c2c4045cdba9af6a5bc5e3417',
  },
  {
    name: '20260812044000_money01_money_constraints_expand',
    checksum:
      '4cc64aa4779ea4525f2ce730155f5c75fccd467758f3e1a8b64761204d9750f9',
  },
  {
    name: '20260812045000_pub01_public_order_idempotency',
    checksum:
      '632e048efab521761b08fd0a445488ffb55d95e8d01cbeb58b30196167946f43',
  },
  {
    name: '20260813010000_px02_refund_intent_dl01_delivery_cas',
    checksum:
      '08b74aed3d6703c7aece6c082d2dc7287de89468802628bc68dbb46803456f0a',
  },
  {
    name: '20260813020000_ai01_ai02_private_chat',
    checksum:
      '5046d0e3ea05270d5a605118068212579f383e25945fdf1d1da082d01eab63bc',
  },
  {
    // API aplica esta migration; workers/consumer esperam neste mesmo portao.
    // TABLE desligado nao dispensa a coluna: Prisma pode selecionar o modelo
    // inteiro nos caminhos existentes de leitura/liberacao de tickets.
    name: '20260930100000_contexto_duravel_do_pedido_na_mesa',
    checksum:
      'f2a62c1e734911910b231b58b7bea2bbbfc8406537fd3b019c4c0c6cb2c22373',
  },
  {
    // Same API-owned migration barrier for every worker, even with SMS off.
    name: '20260930230000_customer_verify_provider',
    checksum:
      '6d40b7a3cde83e58fbb20ae2782835603c787740e2b053aa529c71ccebb8405f',
  },
  {
    name: '20261001000500_customer_password_auth',
    checksum:
      '0a2298d773a6657648b8d348bd2debcb8fa1f6605dbc3cb1497296d2904eaa32',
  },
  {
    name: '20261001002000_builder_size_pricing',
    checksum:
      'b3a23209292981858fb5801d254715fa06e275f67a43e1cd4a119cefdb608f5c',
  },
  {
    name: '20261001003000_loyalty_reward_product',
    checksum:
      'ca9844ad2e028fe34ae143abdcdbd199d483d77daab89d4ed3471b853fde2d5c',
  },
  {
    name: '20261001004000_customer_payment_profile',
    checksum:
      'af33a5565ed7f0d9cae05d5c85f9b4d3e9d953adcc9cb16f5b22d7ffaf0b3914',
  },
] as const;

export const ONDA3_REQUIRED_TABLES = [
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
  'Brand',
  'CategoryBrand',
  'BranchStorefrontSlug',
  'StorefrontReservedSlug',
  'PublicOrderTicket',
  'StoreCustomerOtp',
  'StoreCustomerAuthToken',
  'StoreCustomerPaymentProfile',
  'StoreCustomerDeviceSession',
  'StoreCustomerBranchContact',
  'RefundIntent',
  'AiChatConversation',
  'AiChatMessage',
  'AiChatConversationShare',
  'AiChatTenantSlot',
  'AiChatUserRateLimit',
] as const;

export const ONDA3_REQUIRED_ENUMS = [
  {
    name: 'IdempotencyKeyStatus',
    labels: ['IN_PROGRESS', 'COMPLETED', 'FAILED'],
  },
  {
    name: 'RefundIntentStatus',
    labels: ['PENDING', 'PROCESSING', 'RETRYING', 'SUCCEEDED', 'DEAD_LETTER'],
  },
  {
    name: 'RefundIntentOutcome',
    labels: ['REFUNDED', 'NOT_CAPTURED'],
  },
  {
    name: 'AiChatRole',
    labels: ['USER', 'ASSISTANT'],
  },
  {
    name: 'AiChatRequestStatus',
    labels: ['CLAIMED', 'CANCEL_REQUESTED', 'ABORTED', 'COMPLETED'],
  },
] as const;

export const ONDA3_REQUIRED_COLUMNS = [
  // Aceite automatico na entrega (22/11/2026).
  ['BranchSettings', 'publicOrderAutoAcceptDelivery'],
  // Pronto pelo tempo (15/11/2026): as nove colunas das duas migracoes acima.
  ['BranchSettings', 'readyAuthority'],
  ['BranchSettings', 'readyClockCounter'],
  ['BranchSettings', 'readyOverdueAlert'],
  ['KitchenTicket', 'readyDueAt'],
  ['KitchenTicket', 'readyDeadlineAt'],
  ['KitchenTicket', 'readyHow'],
  ['KitchenTicket', 'readyById'],
  ['KitchenTicket', 'readySnoozedAt'],
  ['KitchenTicket', 'readySnoozedFromAt'],
  ['BranchSettings', 'publicLoyaltyTeaser'],
  ['BranchSettings', 'publicRequireCustomerAccountBeforePayment'],
  ['BranchSettings', 'publicCustomerSavedCardsEnabled'],
  ['BranchSettings', 'publicStoreCoverFocalX'],
  ['BranchSettings', 'publicStoreCoverFocalY'],
  ['StoreCustomerAuthToken', 'staffIssued'],
  ['StoreCustomerAccount', 'inactivityNoticeSentAt'],
  ['StoreCustomerAccount', 'privacyNoticePresentedVersion'],
  ['StoreCustomerAccount', 'privacyNoticePresentedAt'],
  ['PublicOrderTicket', 'privacyNoticePresentedVersion'],
  ['PublicOrderTicket', 'privacyNoticePresentedAt'],
  ['StoreCustomerPaymentProfile', 'providerRecoveryEmailRef'],
  ['StoreCustomerPaymentProfile', 'providerCreateAttemptedAt'],
  ['StoreCustomerSession', 'deviceSessionId'],
  ['StoreCustomerDeviceSession', 'tenantId'],
  ['StoreCustomerDeviceSession', 'accountId'],
  ['StoreCustomerDeviceSession', 'refreshTokenHash'],
  ['StoreCustomerDeviceSession', 'previousRefreshTokenHash'],
  ['StoreCustomerDeviceSession', 'csrfTokenHash'],
  ['StoreCustomerDeviceSession', 'rotationSecretRef'],
  ['StoreCustomerDeviceSession', 'rotationValidUntil'],
  ['StoreCustomerDeviceSession', 'expiresAt'],
  ['StoreCustomerDeviceSession', 'revokedAt'],
  ['StoreCustomerDeviceSession', 'lastSeenAt'],
  ['StoreCustomerBranchContact', 'tenantId'],
  ['StoreCustomerBranchContact', 'accountId'],
  ['StoreCustomerBranchContact', 'branchId'],
  ['StoreCustomerBranchContact', 'customerId'],
  ['DeliveryOrder', 'promisedAt'],
  ['DeliveryOrder', 'promisedDeadlineAt'],
  ['DeliveryOrder', 'version'],
  ['RefundIntent', 'tenantId'],
  ['RefundIntent', 'branchId'],
  ['RefundIntent', 'paymentChargeId'],
  ['RefundIntent', 'billId'],
  ['RefundIntent', 'deliveryOrderId'],
  ['RefundIntent', 'publicOrderTicketId'],
  ['RefundIntent', 'commandId'],
  ['RefundIntent', 'reason'],
  ['RefundIntent', 'amountCents'],
  ['RefundIntent', 'currency'],
  ['RefundIntent', 'provider'],
  ['RefundIntent', 'providerChargeId'],
  ['RefundIntent', 'status'],
  ['RefundIntent', 'outcome'],
  ['RefundIntent', 'attempts'],
  ['RefundIntent', 'nextAttemptAt'],
  ['RefundIntent', 'lockedAt'],
  ['RefundIntent', 'lockedBy'],
  ['RefundIntent', 'lastErrorCode'],
  ['RefundIntent', 'providerRefundId'],
  ['RefundIntent', 'providerReceiptDigest'],
  ['RefundIntent', 'providerRefundedCents'],
  ['RefundIntent', 'providerConfirmedAt'],
  ['RefundIntent', 'completedAt'],
  ['RefundIntent', 'deadLetteredAt'],
  ['RefundIntent', 'createdBy'],
  ['RefundIntent', 'createdAt'],
  ['RefundIntent', 'updatedAt'],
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
  ['IdempotencyKey', 'fingerprintVersion'],
  ['IdempotencyKey', 'receiptVersion'],
  ['IdempotencyKey', 'leaseOwner'],
  ['IdempotencyKey', 'attemptCount'],
  ['IdempotencyKey', 'completedAt'],
  ['IdempotencyKey', 'failedAt'],
  ['IdempotencyKey', 'lastFailureCode'],
  ['ExternalPaymentRecord', 'idempotencyKeyId'],
  // Storefront publico: o DADO e o portao. Se `publicOrderingEnabled` sumir num
  // rollback parcial, o resolvedor perde a checagem que impede loja exposta.
  ['Branch', 'publicOrderingEnabled'],
  // MONEY-01 regionaliza leitura/escrita operacional por Branch; subir o
  // binario antes desta coluna transforma qualquer formatacao em erro Prisma.
  ['Branch', 'locale'],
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
  // PUB-01 compara o fingerprint canonico do request em create/replay. Sem a
  // coluna, idempotencia publica falha somente na primeira requisicao real.
  ['PublicOrderTicket', 'requestFingerprint'],
  // Identidade duravel do atendimento TABLE. Exigir a coluna e as constraints
  // abaixo impede liberar consumidores enquanto so o catalogo antigo existe.
  ['PublicOrderTicket', 'tableSessionId'],
  ['StoreCustomerOtp', 'verificationProvider'],
  ['StoreCustomerOtp', 'providerServiceSid'],
  ['StoreCustomerOtp', 'providerVerificationSid'],
  ['StoreCustomerOtp', 'providerApprovedAt'],
  ['StoreCustomerAccount', 'passwordHash'],
  ['StoreCustomerAccount', 'recoveryEmail'],
  ['StoreCustomerAccount', 'recoveryEmailVerifiedAt'],
  ['StoreCustomerAccount', 'passwordChangedAt'],
  ['StoreCustomerAccount', 'crmCustomerId'],
  ['StoreCustomerAuthToken', 'tenantId'],
  ['StoreCustomerAuthToken', 'accountId'],
  ['StoreCustomerAuthToken', 'kind'],
  ['StoreCustomerAuthToken', 'tokenHash'],
  ['StoreCustomerAuthToken', 'expiresAt'],
  ['StoreCustomerAuthToken', 'consumedAt'],
  ['StoreCustomerPaymentProfile', 'tenantId'],
  ['StoreCustomerPaymentProfile', 'accountId'],
  ['StoreCustomerPaymentProfile', 'merchantAccountRef'],
  ['StoreCustomerPaymentProfile', 'environment'],
  ['StoreCustomerPaymentProfile', 'providerCustomerId'],
  ['StoreCustomerPaymentProfile', 'consentAt'],
  ['ModifierGroup', 'builderRole'],
  ['Modifier', 'priceMultiplierBps'],
  ['Coupon', 'rewardProductId'],
  // FK composta que impede vincular produto de um restaurante ao grupo de
  // precos de outro. Sem estas colunas a garantia volta a ser so do codigo.
  ['ProductModifierGroup', 'tenantId'],
  ['ProductModifierGroup', 'branchId'],
  ['AiChatConversation', 'tenantId'],
  ['AiChatConversation', 'branchId'],
  ['AiChatConversation', 'createdByUserId'],
  ['AiChatConversation', 'initialRequestId'],
  ['AiChatConversation', 'title'],
  ['AiChatConversation', 'requiredPermissions'],
  ['AiChatConversation', 'createdAt'],
  ['AiChatConversation', 'updatedAt'],
  ['AiChatMessage', 'tenantId'],
  ['AiChatMessage', 'branchId'],
  ['AiChatMessage', 'conversationId'],
  ['AiChatMessage', 'createdByUserId'],
  ['AiChatMessage', 'role'],
  ['AiChatMessage', 'content'],
  ['AiChatMessage', 'source'],
  ['AiChatMessage', 'metadata'],
  ['AiChatMessage', 'clientRequestId'],
  ['AiChatMessage', 'replyToMessageId'],
  ['AiChatMessage', 'requestStatus'],
  ['AiChatMessage', 'requestLeaseToken'],
  ['AiChatMessage', 'requestLeaseExpiresAt'],
  ['AiChatMessage', 'createdAt'],
  ['AiChatMessage', 'updatedAt'],
  ['AiChatConversationShare', 'tenantId'],
  ['AiChatConversationShare', 'branchId'],
  ['AiChatConversationShare', 'conversationId'],
  ['AiChatConversationShare', 'sharedWithUserId'],
  ['AiChatConversationShare', 'sharedByUserId'],
  ['AiChatConversationShare', 'revokedAt'],
  ['AiChatConversationShare', 'createdAt'],
  ['AiChatConversationShare', 'updatedAt'],
  ['AiChatTenantSlot', 'tenantId'],
  ['AiChatTenantSlot', 'slot'],
  ['AiChatTenantSlot', 'requestId'],
  ['AiChatTenantSlot', 'leaseToken'],
  ['AiChatTenantSlot', 'leaseExpiresAt'],
  ['AiChatTenantSlot', 'createdAt'],
  ['AiChatTenantSlot', 'updatedAt'],
  ['AiChatUserRateLimit', 'tenantId'],
  ['AiChatUserRateLimit', 'userId'],
  ['AiChatUserRateLimit', 'windowStartedAt'],
  ['AiChatUserRateLimit', 'count'],
  ['AiChatUserRateLimit', 'createdAt'],
  ['AiChatUserRateLimit', 'updatedAt'],
] as const;

export const ONDA3_REQUIRED_INDEXES = [
  index(
    'StoreCustomerDeviceSession_tenantId_refreshTokenHash_key',
    'StoreCustomerDeviceSession',
    ['tenantId', 'refreshTokenHash'],
    true,
  ),
  index(
    'StoreCustomerBranchContact_tenantId_accountId_branchId_key',
    'StoreCustomerBranchContact',
    ['tenantId', 'accountId', 'branchId'],
    true,
  ),
  index(
    'StoreCustomerBranchContact_tenantId_branchId_customerId_key',
    'StoreCustomerBranchContact',
    ['tenantId', 'branchId', 'customerId'],
    true,
  ),
  index(
    'StoreCustomerPaymentProfile_owner_merchant_key',
    'StoreCustomerPaymentProfile',
    ['tenantId', 'accountId', 'merchantAccountRef', 'environment'],
    true,
  ),
  index(
    'DeliveryOrder_tenantId_branchId_id_key',
    'DeliveryOrder',
    ['tenantId', 'branchId', 'id'],
    true,
  ),
  index(
    'RefundIntent_paymentChargeId_key',
    'RefundIntent',
    ['paymentChargeId'],
    true,
  ),
  index(
    'RefundIntent_tenantId_branchId_id_key',
    'RefundIntent',
    ['tenantId', 'branchId', 'id'],
    true,
  ),
  index(
    'RefundIntent_tenantId_branchId_commandId_key',
    'RefundIntent',
    ['tenantId', 'branchId', 'commandId'],
    true,
  ),
  index(
    'RefundIntent_tenantId_branchId_paymentChargeId_key',
    'RefundIntent',
    ['tenantId', 'branchId', 'paymentChargeId'],
    true,
  ),
  index('RefundIntent_status_nextAttemptAt_idx', 'RefundIntent', [
    'status',
    'nextAttemptAt',
  ]),
  index('RefundIntent_tenantId_branchId_status_idx', 'RefundIntent', [
    'tenantId',
    'branchId',
    'status',
  ]),
  index('RefundIntent_deliveryOrderId_idx', 'RefundIntent', [
    'deliveryOrderId',
  ]),
  index('RefundIntent_billId_idx', 'RefundIntent', ['billId']),
  index('RefundIntent_publicOrderTicketId_idx', 'RefundIntent', [
    'publicOrderTicketId',
  ]),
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
    /*
     * OS TOKENS SAO CONFERIDOS POR CONTENCAO, NAO POR IGUALDADE — e por isso
     * esta lista tinha de crescer junto com a regua de 25/08/2026.
     *
     * `predicateMatches` faz `expectedTokens.every(t => predicado.includes(t))`.
     * Um predicado que esquecesse `limited` continuaria contendo `status`,
     * `trial`, `active`, `past_due` e `suspended` — e o preflight passaria
     * VERDE sobre um indice que ja nao garante "uma assinatura viva por conta".
     * A checagem que existe para detectar drift seria a ultima a percebe-lo.
     */
    [
      'status',
      'trial',
      'active',
      'past_due',
      'limited',
      'suspension_scheduled',
      'suspended',
    ],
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
  index('IdempotencyKey_tenant_status_lease_idx', 'IdempotencyKey', [
    'tenantId',
    'status',
    'leaseExpiresAt',
  ]),
  index(
    'Coupon_tenantId_branchId_id_key',
    'Coupon',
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
    ['status', 'active', 'brandid is null'],
  ),
  index(
    'BranchStorefrontSlug_active_brand_key',
    'BranchStorefrontSlug',
    ['tenantId', 'branchId', 'brandId'],
    true,
    ['status', 'active', 'brandid is not null'],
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
  index(
    'AiChatConversation_tenantId_branchId_id_key',
    'AiChatConversation',
    ['tenantId', 'branchId', 'id'],
    true,
  ),
  index(
    'AiChatConversation_initial_request_key',
    'AiChatConversation',
    ['tenantId', 'branchId', 'createdByUserId', 'initialRequestId'],
    true,
  ),
  index('AiChatConversation_owner_updated_idx', 'AiChatConversation', [
    'tenantId',
    'branchId',
    'createdByUserId',
    'updatedAt',
    'id',
  ]),
  index(
    'AiChatMessage_tenantId_branchId_conversationId_id_key',
    'AiChatMessage',
    ['tenantId', 'branchId', 'conversationId', 'id'],
    true,
  ),
  index(
    'AiChatMessage_user_request_key',
    'AiChatMessage',
    ['tenantId', 'branchId', 'createdByUserId', 'clientRequestId', 'role'],
    true,
  ),
  index(
    'AiChatMessage_assistant_reply_key',
    'AiChatMessage',
    ['tenantId', 'branchId', 'conversationId', 'replyToMessageId', 'role'],
    true,
  ),
  index('AiChatMessage_conversation_created_idx', 'AiChatMessage', [
    'tenantId',
    'branchId',
    'conversationId',
    'createdAt',
    'id',
  ]),
  index('AiChatMessage_request_owner_idx', 'AiChatMessage', [
    'tenantId',
    'branchId',
    'createdByUserId',
    'clientRequestId',
  ]),
  index(
    'AiChatConversationShare_recipient_key',
    'AiChatConversationShare',
    ['tenantId', 'conversationId', 'sharedWithUserId'],
    true,
  ),
  index(
    'AiChatConversationShare_recipient_active_idx',
    'AiChatConversationShare',
    ['tenantId', 'branchId', 'sharedWithUserId', 'revokedAt'],
  ),
  index('AiChatTenantSlot_lease_expiry_idx', 'AiChatTenantSlot', [
    'leaseExpiresAt',
  ]),
  index('AiChatUserRateLimit_window_idx', 'AiChatUserRateLimit', [
    'windowStartedAt',
  ]),
] as const;

export const ONDA3_REQUIRED_CONSTRAINTS = [
  foreignKey(
    'StoreCustomerDeviceSession_account_scope_fkey',
    'StoreCustomerDeviceSession',
    ['tenantId', 'accountId'],
    'StoreCustomerAccount',
    ['tenantId', 'id'],
    'c',
  ),
  checkConstraint(
    'BranchSettings_loyalty_teaser_object_check',
    'BranchSettings',
    ['publicLoyaltyTeaser'],
    ['jsonb_typeof', 'object'],
  ),
  checkConstraint(
    'BranchSettings_cover_focal_range_check',
    'BranchSettings',
    ['publicStoreCoverFocalX', 'publicStoreCoverFocalY'],
    [
      'publicstorecoverfocalx >= 0',
      'publicstorecoverfocalx <= 100',
      'publicstorecoverfocaly >= 0',
      'publicstorecoverfocaly <= 100',
    ],
  ),
  checkConstraint(
    'StoreCustomerAuthToken_staff_issued_kind_check',
    'StoreCustomerAuthToken',
    ['staffIssued', 'kind'],
    ['not staffissued', 'kind::text = password_reset'],
  ),
  foreignKey(
    'StoreCustomerSession_device_scope_fkey',
    'StoreCustomerSession',
    ['tenantId', 'accountId', 'deviceSessionId'],
    'StoreCustomerDeviceSession',
    ['tenantId', 'accountId', 'id'],
    'c',
  ),
  foreignKey(
    'StoreCustomerBranchContact_account_scope_fkey',
    'StoreCustomerBranchContact',
    ['tenantId', 'accountId'],
    'StoreCustomerAccount',
    ['tenantId', 'id'],
    'c',
  ),
  foreignKey(
    'StoreCustomerBranchContact_customer_scope_fkey',
    'StoreCustomerBranchContact',
    ['tenantId', 'branchId', 'customerId'],
    'Customer',
    ['tenantId', 'branchId', 'id'],
    'r',
  ),
  checkConstraint(
    'StoreCustomerDeviceSession_hash_shape_check',
    'StoreCustomerDeviceSession',
    ['refreshTokenHash', 'csrfTokenHash', 'previousRefreshTokenHash'],
    ['^[a-f0-9]{64}$'],
  ),
  checkConstraint(
    'StoreCustomerDeviceSession_rotation_shape_check',
    'StoreCustomerDeviceSession',
    ['rotationSecretRef', 'rotationValidUntil'],
    ['rotationsecretref is null', 'rotationvaliduntil is null', 'scoped:v%:%'],
  ),
  checkConstraint(
    'StoreCustomerAccount_presented_notice_check',
    'StoreCustomerAccount',
    ['privacyNoticePresentedVersion', 'privacyNoticePresentedAt'],
    [
      'privacynoticepresentedversion is null',
      'privacynoticepresentedat is not null',
    ],
  ),
  checkConstraint(
    'PublicOrderTicket_presented_notice_check',
    'PublicOrderTicket',
    ['privacyNoticePresentedVersion', 'privacyNoticePresentedAt'],
    [
      'privacynoticepresentedversion is null',
      'privacynoticepresentedat is not null',
    ],
  ),
  foreignKey(
    'RefundIntent_tenantId_fkey',
    'RefundIntent',
    ['tenantId'],
    'Tenant',
    ['id'],
    'r',
  ),
  foreignKey(
    'StoreCustomerAccount_crm_scope_fkey',
    'StoreCustomerAccount',
    ['tenantId', 'crmCustomerId'],
    'Customer',
    ['tenantId', 'id'],
    'r',
  ),
  foreignKey(
    'StoreCustomerAuthToken_account_scope_fkey',
    'StoreCustomerAuthToken',
    ['tenantId', 'accountId'],
    'StoreCustomerAccount',
    ['tenantId', 'id'],
    'c',
  ),
  checkConstraint(
    'StoreCustomerAccount_password_shape_check',
    'StoreCustomerAccount',
    ['passwordHash', 'recoveryEmailVerifiedAt', 'recoveryEmail'],
    [
      'passwordhash is null',
      '$argon2id$%',
      'recoveryemailverifiedat is null or recoveryemail is not null',
    ],
  ),
  checkConstraint(
    'StoreCustomerAuthToken_kind_check',
    'StoreCustomerAuthToken',
    ['kind'],
    ['verify_email', 'password_reset'],
  ),
  foreignKey(
    'StoreCustomerPaymentProfile_account_scope_fkey',
    'StoreCustomerPaymentProfile',
    ['tenantId', 'accountId'],
    'StoreCustomerAccount',
    ['tenantId', 'id'],
    'c',
  ),
  checkConstraint(
    'StoreCustomerPaymentProfile_environment_check',
    'StoreCustomerPaymentProfile',
    ['environment'],
    ['sandbox', 'production'],
  ),
  checkConstraint(
    'ModifierGroup_builder_role_check',
    'ModifierGroup',
    ['builderRole'],
    ['standard', 'size', 'halves'],
  ),
  checkConstraint(
    'ModifierGroup_builder_shape_check',
    'ModifierGroup',
    ['builderRole', 'pricingMode', 'isRequired', 'minSelected', 'maxSelected'],
    [
      'standard',
      'size',
      'halves',
      'additive',
      'max_of_selected',
      'isrequired',
      'minselected = 1',
      'maxselected = 1',
      'maxselected = 2',
    ],
  ),
  checkConstraint(
    'Modifier_builder_multiplier_check',
    'Modifier',
    ['priceMultiplierBps'],
    ['pricemultiplierbps >= 2500', 'pricemultiplierbps <= 100000'],
  ),
  foreignKey(
    'Coupon_reward_product_scope_fkey',
    'Coupon',
    ['tenantId', 'branchId', 'rewardProductId'],
    'Product',
    ['tenantId', 'branchId', 'id'],
    'r',
  ),
  checkConstraint(
    'Coupon_reward_product_shape_check',
    'Coupon',
    [
      'rewardProductId',
      'storeCustomerAccountId',
      'type',
      'amountOffCents',
      'maxRedemptions',
      'isPublic',
      'isWelcome',
    ],
    [
      'rewardproductid is null',
      'storecustomeraccountid is not null',
      'fixed',
      'amountoffcents > 0',
      'maxredemptions = 1',
      'not ispublic',
      'not iswelcome',
    ],
  ),
  checkConstraint(
    'StoreCustomerOtp_verify_provider_check',
    'StoreCustomerOtp',
    [
      'verificationProvider',
      'channel',
      'providerServiceSid',
      'providerVerificationSid',
      'providerApprovedAt',
    ],
    [
      'verificationprovider',
      'local',
      'twilio_verify',
      'channel',
      'sms',
      'providerservicesid is null and providerverificationsid is null and providerapprovedat is null',
      'and providerservicesid is not null and',
      'providerservicesid',
      '^va[0-9a-fa-f]{32}$',
      'providerverificationsid is null or',
      '^ve[0-9a-fa-f]{32}$',
      'providerapprovedat is null or providerverificationsid is not null',
    ],
  ),
  foreignKey(
    'RefundIntent_branch_scope_fkey',
    'RefundIntent',
    ['tenantId', 'branchId'],
    'Branch',
    ['tenantId', 'id'],
    'r',
  ),
  foreignKey(
    'RefundIntent_payment_scope_fkey',
    'RefundIntent',
    ['tenantId', 'branchId', 'paymentChargeId'],
    'PaymentCharge',
    ['tenantId', 'branchId', 'id'],
    'r',
  ),
  foreignKey(
    'RefundIntent_bill_scope_fkey',
    'RefundIntent',
    ['tenantId', 'branchId', 'billId'],
    'Bill',
    ['tenantId', 'branchId', 'id'],
    'r',
  ),
  foreignKey(
    'RefundIntent_delivery_scope_fkey',
    'RefundIntent',
    ['tenantId', 'branchId', 'deliveryOrderId'],
    'DeliveryOrder',
    ['tenantId', 'branchId', 'id'],
    'r',
  ),
  foreignKey(
    'RefundIntent_public_ticket_scope_fkey',
    'RefundIntent',
    ['tenantId', 'branchId', 'publicOrderTicketId'],
    'PublicOrderTicket',
    ['tenantId', 'branchId', 'id'],
    'r',
  ),
  checkConstraint(
    'RefundIntent_positive_amount',
    'RefundIntent',
    ['amountCents'],
    ['amountcents > 0'],
  ),
  checkConstraint(
    'RefundIntent_nonnegative_attempts',
    'RefundIntent',
    ['attempts'],
    ['attempts >= 0'],
  ),
  checkConstraint(
    'RefundIntent_exactly_one_origin',
    'RefundIntent',
    ['billId', 'deliveryOrderId', 'publicOrderTicketId'],
    ['num_nonnulls', 'billid', 'deliveryorderid', 'publicorderticketid', '= 1'],
  ),
  checkConstraint(
    'RefundIntent_receipt_digest_shape',
    'RefundIntent',
    ['providerReceiptDigest'],
    ['providerreceiptdigest is null', 'providerreceiptdigest ~', 'a-f', '{64}'],
  ),
  checkConstraint(
    'RefundIntent_terminal_shape',
    'RefundIntent',
    ['status', 'outcome', 'completedAt', 'deadLetteredAt'],
    ['succeeded', 'dead_letter', 'outcome', 'completedat', 'deadletteredat'],
  ),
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
  foreignKey(
    'PublicOrderTicket_coupon_scope_fkey',
    'PublicOrderTicket',
    ['tenantId', 'branchId', 'couponId'],
    'Coupon',
    ['tenantId', 'branchId', 'id'],
    'a',
  ),
  foreignKey(
    'PublicOrderTicket_public_table_session_fkey',
    'PublicOrderTicket',
    ['tenantId', 'branchId', 'tableSessionId'],
    'TableSession',
    ['tenantId', 'branchId', 'id'],
    'r',
  ),
  checkConstraint(
    'PublicOrderTicket_table_session_requires_table_check',
    'PublicOrderTicket',
    ['tableSessionId', 'tableId', 'channel'],
    ['tablesessionid is null or tableid is not null and channel =', 'dine_in'],
  ),
  foreignKey(
    'CouponRedemption_coupon_scope_fkey',
    'CouponRedemption',
    ['tenantId', 'branchId', 'couponId'],
    'Coupon',
    ['tenantId', 'branchId', 'id'],
    'c',
  ),
  foreignKey(
    'CouponRedemption_ticket_scope_fkey',
    'CouponRedemption',
    ['tenantId', 'branchId', 'ticketId'],
    'PublicOrderTicket',
    ['tenantId', 'branchId', 'id'],
    'c',
  ),
  checkConstraint(
    'IdempotencyKey_fingerprint_version_check',
    'IdempotencyKey',
    ['fingerprintVersion'],
    ['fingerprintversion is null', 'fingerprintversion > 0'],
  ),
  checkConstraint(
    'IdempotencyKey_receipt_version_check',
    'IdempotencyKey',
    ['receiptVersion'],
    ['receiptversion is null', 'receiptversion > 0'],
  ),
  checkConstraint(
    'IdempotencyKey_versioned_hash_check',
    'IdempotencyKey',
    ['fingerprintVersion', 'requestHash'],
    ['fingerprintversion is null', 'requesthash is not null', 'a-f0-9', '{64}'],
  ),
  checkConstraint(
    'IdempotencyKey_attempt_count_check',
    'IdempotencyKey',
    ['attemptCount'],
    ['attemptcount >= 0'],
  ),
  checkConstraint(
    'IdempotencyKey_lease_owner_check',
    'IdempotencyKey',
    ['leaseOwner'],
    [
      'leaseowner is null',
      'char_length leaseowner >= 8',
      'char_length leaseowner <= 200',
    ],
  ),
  checkConstraint(
    'IdempotencyKey_failure_code_check',
    'IdempotencyKey',
    ['lastFailureCode'],
    [
      'lastfailurecode is null',
      'char_length lastfailurecode >= 2',
      'char_length lastfailurecode <= 64',
    ],
  ),
  checkConstraint(
    'IdempotencyKey_versioned_partition_check',
    'IdempotencyKey',
    [
      'fingerprintVersion',
      'receiptVersion',
      'attemptCount',
      'branchId',
      'scope',
    ],
    [
      'fingerprintversion is null',
      'receiptversion is not null',
      'attemptcount > 0',
      'tenant:%',
      'branch:',
      'branchid',
    ],
  ),
  checkConstraint(
    'IdempotencyKey_versioned_state_check',
    'IdempotencyKey',
    [
      'fingerprintVersion',
      'status',
      'leaseOwner',
      'leaseExpiresAt',
      'lockedAt',
      'completedAt',
      'failedAt',
      'lastFailureCode',
      'response',
    ],
    [
      'fingerprintversion is null',
      'in_progress',
      'completed',
      'failed',
      'leaseowner',
      'leaseexpiresat',
      'completedat',
      'failedat',
      'lastfailurecode',
      'response',
    ],
  ),
  checkConstraint(
    'Branch_timezone_supported_check',
    'Branch',
    ['timezone'],
    ['timezone', 'america/sao_paulo', 'america/manaus', 'america/rio_branco'],
  ),
  checkConstraint(
    'Branch_currency_supported_check',
    'Branch',
    ['currency'],
    ['currency', 'brl', 'usd', 'eur'],
  ),
  checkConstraint(
    'Branch_locale_supported_check',
    'Branch',
    ['locale'],
    ['locale', 'pt-br', 'en-us'],
  ),
  checkConstraint(
    'PublicOrderTicket_requestFingerprint_format_check',
    'PublicOrderTicket',
    ['requestFingerprint'],
    ['requestfingerprint is null', 'requestfingerprint ~', 'a-f', '{64}'],
  ),
  checkConstraint(
    'IdempotencyKey_public_order_receipt_no_bearer_check',
    'IdempotencyKey',
    ['scope', 'response'],
    ['public-order', 'trackingtoken', 'qrcodetext', 'position', 'response'],
  ),
  // MONEY-01 cria estas constraints como NOT VALID para proteger toda escrita
  // nova sem transformar drift historico em downtime de deploy. Por isso o
  // preflight exige nome, tabela, colunas e predicado, mas aceita tanto
  // convalidated=false quanto true. As constraints acima foram validadas na
  // propria migration e continuam exigindo `convalidated=true`.
  checkConstraint(
    'Product_priceCents_money01_check',
    'Product',
    ['priceCents'],
    ['pricecents', '0', '100000000'],
    false,
  ),
  checkConstraint(
    'Product_costCents_money01_check',
    'Product',
    ['costCents'],
    ['costcents', '0', '100000000'],
    false,
  ),
  checkConstraint(
    'Modifier_priceCents_money01_check',
    'Modifier',
    ['priceCents'],
    ['pricecents', '0', '100000000'],
    false,
  ),
  checkConstraint(
    'Ingredient_averageCostCents_money01_check',
    'Ingredient',
    ['averageCostCents'],
    ['averagecostcents', '0', '100000000'],
    false,
  ),
  checkConstraint(
    'Bill_cents_nonnegative_money01_check',
    'Bill',
    [
      'subtotalCents',
      'serviceFeeCents',
      'discountCents',
      'totalCents',
      'paidCents',
    ],
    [
      'subtotalcents',
      'servicefeecents',
      'discountcents',
      'totalcents',
      'paidcents',
      '100000000',
    ],
    false,
  ),
  checkConstraint(
    'BillItem_cents_money01_check',
    'BillItem',
    ['quantity', 'unitPriceCents', 'totalCents'],
    ['quantity > 0', 'unitpricecents', 'totalcents', '100000000'],
    false,
  ),
  checkConstraint(
    'BillSplit_totalCents_money01_check',
    'BillSplit',
    ['totalCents'],
    ['totalcents', '0', '100000000'],
    false,
  ),
  checkConstraint(
    'BillSplitItem_cents_money01_check',
    'BillSplitItem',
    ['quantity', 'totalCents'],
    ['quantity > 0', 'totalcents', '100000000'],
    false,
  ),
  checkConstraint(
    'PublicOrderTicket_amounts_money01_check',
    'PublicOrderTicket',
    [
      'subtotalCents',
      'discountCents',
      'deliveryFeeCents',
      'totalCents',
      'cashTenderedCents',
      'cashChangeCents',
    ],
    [
      'subtotalcents',
      'discountcents',
      'deliveryfeecents',
      'totalcents = subtotalcents + deliveryfeecents - discountcents',
      'cashtenderedcents',
      'cashchangecents = cashtenderedcents - totalcents',
      '10000000',
    ],
    false,
  ),
  checkConstraint(
    'Coupon_amounts_money01_check',
    'Coupon',
    ['amountOffCents', 'minSubtotalCents'],
    ['amountoffcents', 'minsubtotalcents', '10000000'],
    false,
  ),
  checkConstraint(
    'BranchSettings_public_money_money01_check',
    'BranchSettings',
    [
      'publicOrderMinTotalCents',
      'publicOrderMaxTotalCents',
      'publicOrderMaxChangeCents',
      'publicOrderChangeHourlyCapCents',
      'publicOrderHourlyValueCapCents',
      'publicOrderPrepayAboveCents',
    ],
    [
      'publicordermintotalcents',
      'publicordermaxtotalcents',
      'publicordermintotalcents <= publicordermaxtotalcents',
      'publicordermaxchangecents',
      'publicorderchangehourlycapcents',
      'publicorderhourlyvaluecapcents',
      'publicorderprepayabovecents',
      '100000000',
    ],
    false,
  ),
  checkConstraint(
    'Courier_pay_money01_check',
    'Courier',
    ['payFixedCents', 'payPerKmCents', 'payZoneCents'],
    [
      'payfixedcents',
      'payperkmcents',
      'payzonecents',
      '0 <= all',
      '100000000 >= all',
    ],
    false,
  ),
  checkConstraint(
    'Order_amounts_money01_check',
    'Order',
    ['subtotalCents', 'totalCents'],
    ['subtotalcents', 'totalcents', '100000000'],
    false,
  ),
  checkConstraint(
    'OrderItem_amounts_money01_check',
    'OrderItem',
    ['quantity', 'unitPriceCents', 'unitCostSnapshotCents'],
    ['quantity > 0', 'unitpricecents', 'unitcostsnapshotcents', '100000000'],
    false,
  ),
  checkConstraint(
    'OrderItemModifier_amounts_money01_check',
    'OrderItemModifier',
    ['quantity', 'priceCents'],
    ['quantity > 0', 'pricecents', '100000000'],
    false,
  ),
  checkConstraint(
    'MenuVersionProduct_price_money01_check',
    'MenuVersionProduct',
    ['priceCents'],
    ['pricecents is null', 'pricecents', '100000000'],
    false,
  ),
  checkConstraint(
    'ProductChannelPrice_price_money01_check',
    'ProductChannelPrice',
    ['priceCents'],
    ['pricecents', '0', '100000000'],
    false,
  ),
  checkConstraint(
    'PaymentCharge_amount_money01_check',
    'PaymentCharge',
    ['amountCents'],
    ['amountcents', '1', '100000000'],
    false,
  ),
  checkConstraint(
    'WasteRecord_cost_money01_check',
    'WasteRecord',
    ['costCents'],
    ['costcents', '0', '100000000'],
    false,
  ),
  checkConstraint(
    'AiPromptLog_cost_money01_check',
    'AiPromptLog',
    ['costCents'],
    ['costcents is null', 'costcents', '100000000'],
    false,
  ),
  checkConstraint(
    'ExternalPaymentRecord_amount_money01_check',
    'ExternalPaymentRecord',
    ['amountCents'],
    ['amountcents', '1', '100000000'],
    false,
  ),
  checkConstraint(
    'ExternalPaymentRecord_tendered_money01_check',
    'ExternalPaymentRecord',
    ['tenderedCents', 'amountCents'],
    ['tenderedcents', 'amountcents', '100000000'],
    false,
  ),
  checkConstraint(
    'ExternalPaymentRecord_change_money01_check',
    'ExternalPaymentRecord',
    ['changeCents', 'tenderedCents', 'amountCents'],
    ['changecents = tenderedcents - amountcents'],
    false,
  ),
  checkConstraint(
    'PaymentReversal_amount_money01_check',
    'PaymentReversal',
    ['amountCents'],
    ['amountcents', '1', '100000000'],
    false,
  ),
  checkConstraint(
    'CashRegister_amounts_money01_check',
    'CashRegister',
    [
      'openingAmountCents',
      'closingAmountCents',
      'expectedCashCents',
      'differenceCents',
    ],
    [
      'openingamountcents',
      'closingamountcents',
      'expectedcashcents',
      'differencecents',
      '-100000000',
      '100000000',
    ],
    false,
  ),
  checkConstraint(
    'CashWalletEntry_amount_money01_check',
    'CashWalletEntry',
    ['amountCents'],
    ['amountcents', '1', '100000000'],
    false,
  ),
  checkConstraint(
    'CashMethodReconciliation_amounts_money01_check',
    'CashMethodReconciliation',
    ['systemAmountCents', 'confirmedAmountCents', 'differenceCents'],
    [
      'systemamountcents',
      'confirmedamountcents',
      'differencecents',
      '-100000000',
      '100000000',
    ],
    false,
  ),
  // O VALOR DO MOVIMENTO DE CAIXA TEM TRES REGIMES, E CADA UM ESPELHA UM DTO.
  //
  // O AJUSTE e um DELTA: `adjustmentDirection = 'OUT'` grava `amountCents`
  // negativo e as somas do esperado ja respeitam esse sinal (20260815170000).
  // A ABERTURA e o FECHAMENTO aceitam ZERO, porque `OpenCashRegisterDto` e
  // `CloseCashRegisterDto` declaram `@Min(0)` e gravam o numero direto na
  // coluna: abrir sem troco e fechar a gaveta vazia sao operacoes normais
  // (20260826135000). Os DEMAIS tipos continuam exigindo valor positivo,
  // porque `CreateCashMovementDto` continua em `@Min(1)`.
  //
  // Os tokens fixam os TRES ramos de proposito. Sem o ramo do meio, devolver a
  // abertura zerada ao erro cru do PostgreSQL passaria batido aqui; sem o
  // `else`, um afrouxamento geral para zero passaria batido tambem. Foi a
  // ausencia do ramo do meio que deixou a abertura zerada morta por catorze
  // dias — e que so apareceu quando o relatorio de divida MONEY-01 rodou
  // contra a producao e achou 9 linhas `OPENING` que a regra recusava.
  checkConstraint(
    'CashMovement_amount_money01_check',
    'CashMovement',
    ['amountCents', 'type'],
    [
      'adjustment::cashmovementtype',
      '-100000000::integer',
      'amountcents <> 0',
      'opening::cashmovementtype',
      'closing::cashmovementtype',
      'then amountcents >= 0 and amountcents <= 100000000',
      'else amountcents >= 1',
      '100000000',
    ],
    false,
  ),
  checkConstraint(
    'DeliveryOrder_amounts_money01_check',
    'DeliveryOrder',
    ['totalCents', 'deliveryFeeCents', 'amountReceivedCents', 'changeCents'],
    [
      'totalcents',
      'deliveryfeecents',
      'amountreceivedcents',
      'changecents',
      '100000000',
    ],
    false,
  ),
  /*
   * O CONTADOR DE TENTATIVAS DO CODIGO DA PORTA nunca e negativo.
   *
   * A catraca registra o CHECK pelo nome para que banco e codigo nao possam
   * divergir em silencio: uma migracao que criasse a coluna sem a restricao
   * (ou um ambiente restaurado de um dump antigo) reprova aqui, antes de subir,
   * em vez de devolver tentativas de graca a quem esta adivinhando codigo.
   */
  checkConstraint(
    'DeliveryOrder_deliveryCodeAttempts_check',
    'DeliveryOrder',
    ['deliveryCodeAttempts'],
    ['deliverycodeattempts', '0'],
    false,
  ),
  checkConstraint(
    'StockMovement_costs_money01_check',
    'StockMovement',
    ['unitCostCents', 'totalCostCents'],
    ['unitcostcents', 'totalcostcents', '100000000'],
    false,
  ),
  checkConstraint(
    'PurchaseOrder_total_money01_check',
    'PurchaseOrder',
    ['totalCents'],
    ['totalcents', '0', '100000000'],
    false,
  ),
  checkConstraint(
    'PurchaseOrderItem_costs_money01_check',
    'PurchaseOrderItem',
    ['unitCostCents', 'totalCents'],
    ['unitcostcents', 'totalcents', '100000000'],
    false,
  ),
  foreignKey(
    'AiChatConversation_branch_scope_fkey',
    'AiChatConversation',
    ['tenantId', 'branchId'],
    'Branch',
    ['tenantId', 'id'],
    'c',
  ),
  foreignKey(
    'AiChatConversation_created_by_scope_fkey',
    'AiChatConversation',
    ['tenantId', 'createdByUserId'],
    'User',
    ['tenantId', 'id'],
    'c',
  ),
  checkConstraint(
    'AiChatConversation_permission_footprint_check',
    'AiChatConversation',
    ['requiredPermissions'],
    ['requiredpermissions', 'report.view'],
  ),
  foreignKey(
    'AiChatMessage_branch_scope_fkey',
    'AiChatMessage',
    ['tenantId', 'branchId'],
    'Branch',
    ['tenantId', 'id'],
    'c',
  ),
  foreignKey(
    'AiChatMessage_conversation_scope_fkey',
    'AiChatMessage',
    ['tenantId', 'branchId', 'conversationId'],
    'AiChatConversation',
    ['tenantId', 'branchId', 'id'],
    'c',
  ),
  foreignKey(
    'AiChatMessage_created_by_scope_fkey',
    'AiChatMessage',
    ['tenantId', 'createdByUserId'],
    'User',
    ['tenantId', 'id'],
    'c',
  ),
  foreignKey(
    'AiChatMessage_reply_scope_fkey',
    'AiChatMessage',
    ['tenantId', 'branchId', 'conversationId', 'replyToMessageId'],
    'AiChatMessage',
    ['tenantId', 'branchId', 'conversationId', 'id'],
    'c',
  ),
  checkConstraint(
    'AiChatMessage_role_shape_check',
    'AiChatMessage',
    [
      'role',
      'clientRequestId',
      'requestStatus',
      'replyToMessageId',
      'source',
      'requestLeaseToken',
      'requestLeaseExpiresAt',
    ],
    [
      'user',
      'assistant',
      'clientrequestid',
      'replytomessageid',
      'llm',
      'deterministic',
    ],
  ),
  checkConstraint(
    'AiChatMessage_request_lease_shape_check',
    'AiChatMessage',
    ['requestStatus', 'requestLeaseToken', 'requestLeaseExpiresAt'],
    [
      'claimed',
      'cancel_requested',
      'aborted',
      'completed',
      'requestleasetoken',
      'requestleaseexpiresat',
    ],
  ),
  foreignKey(
    'AiChatConversationShare_branch_scope_fkey',
    'AiChatConversationShare',
    ['tenantId', 'branchId'],
    'Branch',
    ['tenantId', 'id'],
    'c',
  ),
  foreignKey(
    'AiChatConversationShare_conversation_scope_fkey',
    'AiChatConversationShare',
    ['tenantId', 'branchId', 'conversationId'],
    'AiChatConversation',
    ['tenantId', 'branchId', 'id'],
    'c',
  ),
  foreignKey(
    'AiChatConversationShare_recipient_scope_fkey',
    'AiChatConversationShare',
    ['tenantId', 'sharedWithUserId'],
    'User',
    ['tenantId', 'id'],
    'c',
  ),
  foreignKey(
    'AiChatConversationShare_actor_scope_fkey',
    'AiChatConversationShare',
    ['tenantId', 'sharedByUserId'],
    'User',
    ['tenantId', 'id'],
    'c',
  ),
  checkConstraint(
    'AiChatConversationShare_distinct_users_check',
    'AiChatConversationShare',
    ['sharedWithUserId', 'sharedByUserId'],
    ['sharedwithuserid <> sharedbyuserid'],
  ),
  foreignKey(
    'AiChatTenantSlot_tenant_scope_fkey',
    'AiChatTenantSlot',
    ['tenantId'],
    'Tenant',
    ['id'],
    'c',
  ),
  checkConstraint(
    'AiChatTenantSlot_slot_check',
    'AiChatTenantSlot',
    ['slot'],
    ['slot', '0', '1'],
  ),
  checkConstraint(
    'AiChatTenantSlot_lease_shape_check',
    'AiChatTenantSlot',
    ['requestId', 'leaseToken', 'leaseExpiresAt'],
    ['requestid', 'leasetoken', 'leaseexpiresat'],
  ),
  foreignKey(
    'AiChatUserRateLimit_tenant_scope_fkey',
    'AiChatUserRateLimit',
    ['tenantId'],
    'Tenant',
    ['id'],
    'c',
  ),
  foreignKey(
    'AiChatUserRateLimit_user_scope_fkey',
    'AiChatUserRateLimit',
    ['tenantId', 'userId'],
    'User',
    ['tenantId', 'id'],
    'c',
  ),
  checkConstraint(
    'AiChatUserRateLimit_count_check',
    'AiChatUserRateLimit',
    ['count'],
    ['count >= 1', 'count <= 8'],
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
  'CouponRedemption_couponId_fkey',
  'PublicOrderTicket_couponId_fkey',
] as const;

export const ONDA3_REQUIRED_TRIGGERS = [
  trigger(
    'BranchSettings_money01_regionalization_compat',
    'BranchSettings',
    'money01_sync_branch_regionalization_from_settings',
  ),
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

// O trigger sozinho nao prova que a rotina continua sendo a ponte de
// compatibilidade MONEY-01: uma funcao homonima pode ser recriada com um corpo
// vazio ou escrever na filial errada. O preflight prende assinatura, schema e
// os invariantes de escrita da funcao que o trigger executa.
export const ONDA3_REQUIRED_FUNCTIONS = [
  functionContract(
    'money01_sync_branch_regionalization_from_settings',
    0,
    'trigger',
    [
      'returns trigger',
      'language plpgsql',
      'update branch',
      'timezone = new.timezone',
      'currency = new.currency',
      'locale = new.locale',
      'where id = new.branchid',
      'tenantid = new.tenantid',
      'return new',
    ],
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

export interface Onda3EnumCatalogRow {
  name: string;
  labels: string[];
}

export interface Onda3FunctionCatalogRow {
  name: string;
  argumentCount: number;
  returnType: string;
  definition: string;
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
  await inspectEnums(client, findings);
  findings.push(...(await inspectOnda3IdempotencyStatusDomain(client)));
  await inspectIndexes(client, findings);
  await inspectConstraints(client, findings);
  await inspectFunctions(client, findings);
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
    [[...ONDA3_REQUIRED_TABLES]],
  );
  const present = new Set(
    rows.rows.filter((row) => row.present).map((row) => row.relation),
  );
  for (const table of ONDA3_REQUIRED_TABLES) {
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
      ONDA3_REQUIRED_COLUMNS.map(([table]) => table),
      ONDA3_REQUIRED_COLUMNS.map(([, column]) => column),
    ],
  );
  const present = new Set(
    rows.rows.map((row) => `${row.tableName}.${row.columnName}`),
  );
  for (const [table, column] of ONDA3_REQUIRED_COLUMNS) {
    if (!present.has(`${table}.${column}`)) {
      findings.push({
        edge: `catalog.column.${table}.${column}`,
        violations: 1,
      });
    }
  }
}

async function inspectEnums(client: Queryable, findings: Onda3SchemaFinding[]) {
  const rows = await client.query<Onda3EnumCatalogRow>(
    `SELECT type_state.typname AS name,
            array_agg(enum_state.enumlabel::text ORDER BY enum_state.enumsortorder) AS labels
     FROM pg_type AS type_state
     JOIN pg_enum AS enum_state ON enum_state.enumtypid = type_state.oid
     JOIN pg_namespace AS namespace ON namespace.oid = type_state.typnamespace
     WHERE namespace.nspname = current_schema()
       AND type_state.typname = ANY($1::text[])
     GROUP BY type_state.typname`,
    [ONDA3_REQUIRED_ENUMS.map(({ name }) => name)],
  );
  findings.push(...evaluateOnda3EnumCatalog(rows.rows));
}

export async function inspectOnda3IdempotencyStatusDomain(
  client: Queryable,
): Promise<Onda3SchemaFinding[]> {
  const findings: Onda3SchemaFinding[] = [];
  const availability = await client.query<{ inspectable: boolean }>(
    `SELECT
       to_regclass(format('%I.%I', current_schema(), 'IdempotencyKey')) IS NOT NULL
       AND EXISTS (
         SELECT 1
         FROM information_schema.columns
         WHERE table_schema = current_schema()
           AND table_name = 'IdempotencyKey'
           AND column_name = 'status'
       ) AS inspectable`,
  );
  if (!availability.rows[0]?.inspectable) return findings;

  const allowed = ONDA3_REQUIRED_ENUMS[0].labels;
  const rows = await client.query<{ violations: string }>(
    `SELECT COUNT(*)::text AS violations
     FROM "IdempotencyKey"
     WHERE "status" IS NULL
        OR NOT ("status"::text = ANY($1::text[]))`,
    [[...allowed]],
  );
  const violations = Number(rows.rows[0]?.violations ?? 0);
  if (violations > 0) {
    findings.push({
      edge: 'data.IdempotencyKey.status.authoritative-domain',
      violations,
    });
  }
  return findings;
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

async function inspectFunctions(
  client: Queryable,
  findings: Onda3SchemaFinding[],
) {
  const rows = await client.query<Onda3FunctionCatalogRow>(
    `SELECT procedure_state.proname AS name,
            procedure_state.pronargs AS "argumentCount",
            pg_get_function_result(procedure_state.oid)::text AS "returnType",
            pg_get_functiondef(procedure_state.oid) AS definition
     FROM pg_proc AS procedure_state
     JOIN pg_namespace AS namespace
       ON namespace.oid = procedure_state.pronamespace
     WHERE namespace.nspname = current_schema()
       AND procedure_state.prokind = 'f'
       AND procedure_state.proname = ANY($1::text[])`,
    [ONDA3_REQUIRED_FUNCTIONS.map(({ name }) => name)],
  );
  findings.push(...evaluateOnda3FunctionCatalog(rows.rows));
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

export function evaluateOnda3EnumCatalog(
  rows: readonly Onda3EnumCatalogRow[],
): Onda3SchemaFinding[] {
  const findings: Onda3SchemaFinding[] = [];
  for (const expected of ONDA3_REQUIRED_ENUMS) {
    const named = rows.filter((row) => row.name === expected.name);
    const matches = named.filter((row) =>
      sameStrings(row.labels, expected.labels),
    );
    if (named.length !== 1 || matches.length !== 1) {
      findings.push({
        edge: `catalog.enum.${expected.name}`,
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
        (expected.type === 'c'
          ? !sameStringSet(row.columns, expected.columns)
          : !sameStrings(row.columns, expected.columns)) ||
        (expected.requiresValidation && !row.validated)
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

export function evaluateOnda3FunctionCatalog(
  rows: readonly Onda3FunctionCatalogRow[],
): Onda3SchemaFinding[] {
  const findings: Onda3SchemaFinding[] = [];
  for (const expected of ONDA3_REQUIRED_FUNCTIONS) {
    const named = rows.filter((row) => row.name === expected.name);
    const matches = named.filter(
      (row) =>
        row.argumentCount === expected.argumentCount &&
        row.returnType === expected.returnType &&
        predicateMatches(row.definition, expected.definitionTokens),
    );
    if (named.length !== 1 || matches.length !== 1) {
      findings.push({
        edge: `catalog.function.${expected.name}`,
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

  // A aresta que esta sendo verificada e "todo tenant nasceu com vida comercial",
  // que e o buraco que o backfill da Onda 3 fechou. Ela NAO e "todo tenant tem
  // assinatura viva agora": um cliente que cancela encerra a vida comercial dele
  // legitimamente, e CANCELLED e terminal por decisao declarada em
  // commercial.types.ts. Como este preflight roda no startCommand de todos os
  // servicos no Railway, encadeado com &&, contar CANCELLED como violacao fazia o
  // primeiro churn armar uma bomba: a frota inteira recusava a partida no proximo
  // deploy ou restart, e o sintoma parecia "deploy quebrado" em vez de "um cliente
  // cancelou". Por isso a cobertura olha a EXISTENCIA de uma linha de assinatura,
  // qualquer que seja o status; o tenant sem nenhuma linha continua bloqueando.
  const tenantsWithoutSubscription = await client.query<{
    violations: string;
  }>(
    `SELECT COUNT(*)::text AS violations
     FROM "Tenant" AS tenant
     WHERE NOT EXISTS (
       SELECT 1
       FROM "TenantSubscription" AS subscription
       WHERE subscription."tenantId" = tenant."id"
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
  deleteAction: 'a' | 'c' | 'r',
) {
  return {
    type: 'f' as const,
    name,
    tableName,
    columns,
    referencedTable,
    referencedColumns,
    deleteAction,
    requiresValidation: true,
  };
}

function checkConstraint(
  name: string,
  tableName: string,
  columns: readonly string[],
  definitionTokens: readonly string[],
  requiresValidation = true,
) {
  return {
    type: 'c' as const,
    name,
    tableName,
    columns,
    definitionTokens,
    requiresValidation,
  };
}

function sameStringSet(
  actual: readonly string[],
  expected: readonly string[],
): boolean {
  if (actual.length !== expected.length) {
    return false;
  }

  const sortedActual = [...actual].sort();
  const sortedExpected = [...expected].sort();
  return sortedActual.every((value, index) => value === sortedExpected[index]);
}

function trigger(name: string, tableName: string, functionName: string) {
  return { name, tableName, functionName };
}

function functionContract(
  name: string,
  argumentCount: number,
  returnType: string,
  definitionTokens: readonly string[],
) {
  return { name, argumentCount, returnType, definitionTokens };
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
    // Aspas duplas delimitam identificadores e devem desaparecer sem abrir
    // espaco: `NEW."branchId"` precisa canonizar para `new.branchid`.
    .replace(/"/g, '')
    .replace(/['()]/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/\s*::\s*/g, '::')
    .trim();
  return expectedTokens.every((token) => normalized.includes(token));
}

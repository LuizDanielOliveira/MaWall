import { moneyCommandScopeSqlGuard } from '../domain-events/money-command-scopes';

export const RETENTION_POLICY_VERSION = '2026-08-29.v8';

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

/**
 * "ESTE PEDIDO NAO TEM DINHEIRO PENDURADO" — condicao para o relogio poder
 * apagar um registro de pessoa.
 *
 * `PaymentCharge` e `RefundIntent` apontam para `PublicOrderTicket` e para
 * `DeliveryOrder` com `onDelete: Restrict` (schema.prisma:3401, 3453-3454).
 * Sem esta guarda o `DELETE` da purga levantaria violacao de chave estrangeira
 * na primeira linha paga que vencesse o prazo — e como a purga roda dentro de
 * uma transacao `Serializable`, a excecao derrubaria o lote INTEIRO daquele
 * tenant, todo dia, em silencio (o relogio registra `failures` e segue).
 *
 * O predicado nao e um contorno tecnico: e a OBRIGACAO FISCAL escrita em SQL.
 * Um pedido que movimentou dinheiro tem cobranca ou estorno vinculado, e a
 * evidencia financeira precisa sobreviver ao prazo de guarda do dado pessoal.
 * O que sobra para a purga e exatamente o que nunca virou venda: carrinho
 * abandonado, pedido recusado, pedido expirado — todos com nome, telefone,
 * endereco e coordenada de uma pessoa que nao comprou nada.
 */
const NO_MONEY_ATTACHED_TICKET =
  'NOT EXISTS (SELECT 1 FROM "PaymentCharge" pc WHERE pc."tenantId" = t."tenantId" AND pc."publicOrderTicketId" = t."id")' +
  ' AND NOT EXISTS (SELECT 1 FROM "RefundIntent" ri WHERE ri."tenantId" = t."tenantId" AND ri."publicOrderTicketId" = t."id")';

/** O mesmo, do lado da entrega: `RefundIntent` restringe `DeliveryOrder`. */
const NO_MONEY_ATTACHED_DELIVERY =
  'NOT EXISTS (SELECT 1 FROM "RefundIntent" ri WHERE ri."tenantId" = t."tenantId" AND ri."deliveryOrderId" = t."id")';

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
  'PERSONAL_INTAKE',
  'PERSONAL_REGISTRY',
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
    /*
     * 29/08/2026 — O RESUMO DIARIO DO USO DA API DO IFOOD.
     *
     * A tabela nasce para responder a um e-mail de "uso indevido" do iFood COM
     * PROVA: hoje a janela que a integracao mede vive 24 h em memoria e um
     * deploy apaga a evidencia. Ela tambem e o registro que o criterio de
     * homologacao do modulo Shipping exige guardar por no minimo 30 dias.
     *
     * ===== POR QUE `OPERATIONAL_SNAPSHOT`, E NAO `INTEGRATION_HISTORY` =====
     *
     * A proposta que chegou aqui era `INTEGRATION_HISTORY` com `DELETE` de 90
     * dias. Isso seria uma promessa que NUNCA executa, e a razao esta em
     * `classesPurgaveis()` (retention.monitor.ts): uma classe so entra na
     * varredura quando TODOS os seus recursos sao `DELETE`. As sete tabelas de
     * integracao vizinhas sao `ARCHIVE_ONLY`, entao um oitavo recurso `DELETE`
     * ali dentro nao seria purgado — ele apenas TIRARIA a classe inteira de
     * qualquer purga futura, e a politica passaria a declarar um prazo de 90
     * dias que o relogio jamais aplicaria. Prazo que nao roda e pior que prazo
     * ausente: ele responde "sim, temos retencao" a uma pergunta de auditoria
     * sem nada por tras.
     *
     * `OPERATIONAL_SNAPSHOT` e o lugar certo tambem pela natureza, e nao so
     * pela mecanica: a linha aqui e exatamente o que `OperationalMetricSnapshot`
     * ja e — contagem agregada por janela, sem payload, reconstruivel enquanto a
     * janela viva existir. Mesma classe, mesmo prazo de 90 dias, mesma
     * disposicao. E a classe continua purgavel, ou seja, o prazo ANDA.
     *
     * ===== POR QUE `DELETE` E ACEITAVEL AQUI =====
     * Nao ha payload, nao ha dado de cliente e nao ha dinheiro: sao contadores
     * (requests, erros por codigo, eventos, maior numero de leituras do mesmo
     * pedido, menor intervalo entre pollings). O `applicationRef` e impressao
     * digital da aplicacao, nao credencial. Nada disso sustenta contestacao
     * financeira nem trilha de auditoria — o que ele sustenta e uma conversa
     * com o parceiro sobre os ULTIMOS dias.
     *
     * ===== POR QUE 90 DIAS =====
     * A politica de uso indevido do iFood mede as ULTIMAS 24 HORAS e da, no
     * pior nivel, 15 dias corridos para corrigir. O criterio do Shipping pede
     * 30 dias. Noventa cobrem os dois com folga (o triplo do minimo do
     * Shipping) e ainda alcancam o "aplicativo inativo por 90 dias
     * consecutivos", que e a unica infracao da politica com janela longa — sem
     * 90 dias de historico, nao daria para PROVAR que o app nao ficou inativo.
     *
     * A poda usa `IfoodApiUsageDaily_day_idx`, criado para isso.
     */
    key: 'ifood-api-usage-daily',
    dataClass: 'OPERATIONAL_SNAPSHOT',
    model: 'IfoodApiUsageDaily',
    table: 'IfoodApiUsageDaily',
    timestampColumn: 'createdAt',
    retentionDays: 90,
    disposition: 'DELETE',
    partitionStrategy: 'MONTHLY_CANDIDATE',
    containsPotentialPersonalData: false,
    rationale:
      'Resumo agregado do uso da API do iFood (contadores, sem payload e sem dado de cliente): sustenta a resposta a um e-mail de uso indevido do parceiro e o minimo de 30 dias do criterio Shipping. 90 dias cobrem os 15 dias corridos de prazo de correcao da politica e a janela de 90 dias da infracao de inatividade.',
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
    /*
     * 29/08/2026 — O DIARIO DE COMANDOS ENTRA NA POLITICA.
     *
     * Ate hoje `ProviderCommandJournal` nao tinha linha nenhuma aqui. Ele
     * cumpria o "manter logs por no minimo 30 dias" que a homologacao do
     * modulo Shipping do iFood exige POR ACIDENTE — nada no sistema o apaga —
     * e por isso nao havia o que mostrar a um auditor: prazo por omissao nao
     * e prazo declarado.
     *
     * O criterio literal do portal (Shipping, "Nao funcionais > Logging"):
     * "registrar todas as operacoes criticas com orderId, eventId, timestamp
     * e status. Manter logs por minimo 30 dias." Esta tabela E esse registro:
     * cada confirmacao, cancelamento e despacho enviados ao parceiro, com
     * tentativa, desfecho e `providerRef`.
     *
     * 365 dias e ARCHIVE_ONLY, iguais aos vizinhos de integracao, por um
     * motivo proprio: a linha e a UNICA prova de que um comando de dinheiro
     * saiu (ou nao saiu) daqui, e `FAILED` significa efeito DESCONHECIDO no
     * provedor (ver provider-command-journal.ts). Purgar isso apagaria a
     * evidencia de contestacao antes da propria contestacao.
     */
    key: 'provider-command-journal',
    dataClass: 'INTEGRATION_HISTORY',
    model: 'ProviderCommandJournal',
    table: 'ProviderCommandJournal',
    timestampColumn: 'createdAt',
    retentionDays: 365,
    disposition: 'ARCHIVE_ONLY',
    partitionStrategy: 'MONTHLY_CANDIDATE',
    // Payload de comando: codigo de cancelamento, centavos, ids do parceiro e
    // o texto que a LOJA escreve numa avaliacao. Nada do cliente final.
    containsPotentialPersonalData: false,
    rationale:
      'Diario de confirmacao/cancelamento/despacho enviados ao parceiro: e o log de operacao critica que a homologacao do iFood (Shipping) exige por no minimo 30 dias, e a unica prova de efeito desconhecido num comando de dinheiro.',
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

  /*
   * ===================================================================
   * DADO PESSOAL DE CLIENTE FINAL — declarado em 29/08/2026.
   * ===================================================================
   *
   * O QUE A MEDICAO ACHOU. Ate 28/08/2026 esta politica cobria 31 recursos e
   * NENHUM deles guardava dado de cliente final. `PublicOrderTicket`,
   * `DeliveryOrder`, `Customer` e `DeliveryProofPhoto` ficavam de fora — e o
   * unico job que tocava um ticket publico (`public-order.expire`) so troca o
   * status para EXPIRED: nome, telefone, endereco completo e coordenada
   * continuavam na linha, para sempre. Um prazo de guarda que nao cobre o dado
   * do cliente nao e um prazo de guarda; e um prazo de guarda de log.
   *
   * DUAS CLASSES, e a divisao decide quem o relogio pode apagar.
   *
   *   PERSONAL_INTAKE  — dado coletado para EXECUTAR um pedido. A finalidade
   *                      acaba quando o pedido acaba (LGPD art. 15, I e art.
   *                      16). Tudo aqui e DELETE, entao `classesPurgaveis()`
   *                      inclui a classe e o relogio diario passa a limpar
   *                      sozinho.
   *   PERSONAL_REGISTRY — CADASTRO que o restaurante mantem por escolha dele.
   *                      ARCHIVE_ONLY de proposito: ver a justificativa em
   *                      `customer`, abaixo. A eliminacao aqui e por PEDIDO DO
   *                      TITULAR, e nao por relogio.
   *
   * As duas classes ficam SEPARADAS por uma razao mecanica alem da conceitual:
   * `classesPurgaveis()` (retention.monitor.ts:98) so autoriza uma classe cujos
   * recursos sejam TODOS `DELETE`. Um `Customer` ARCHIVE_ONLY na mesma classe
   * dos tickets bloquearia a purga dos tickets junto — a politica ficaria
   * escrita e o relogio continuaria parado.
   */
  {
    key: 'public-order-ticket',
    dataClass: 'PERSONAL_INTAKE',
    model: 'PublicOrderTicket',
    table: 'PublicOrderTicket',
    timestampColumn: 'createdAt',
    retentionDays: 180,
    disposition: 'DELETE',
    partitionStrategy: 'MONTHLY_CANDIDATE',
    containsPotentialPersonalData: true,
    extraPredicate: NO_MONEY_ATTACHED_TICKET,
    rationale:
      'Pedido do link publico guarda nome, telefone, endereco completo e coordenada de quem talvez nunca tenha comprado. 180 dias cobrem contestacao de entrega e reincidencia de fraude; alem disso a finalidade acabou. Ticket com cobranca ou estorno vinculado fica de fora pelo predicado: ali vale a obrigacao fiscal, e a evidencia financeira vence a minimizacao.',
  },
  {
    key: 'delivery-order',
    dataClass: 'PERSONAL_INTAKE',
    model: 'DeliveryOrder',
    table: 'DeliveryOrder',
    timestampColumn: 'createdAt',
    retentionDays: 730,
    disposition: 'DELETE',
    partitionStrategy: 'MONTHLY_CANDIDATE',
    containsPotentialPersonalData: true,
    extraPredicate: NO_MONEY_ATTACHED_DELIVERY,
    rationale:
      'A entrega guarda nome, telefone, endereco, a coordenada da casa e a GEOMETRIA da rota ate a porta. Dois anos e o horizonte em que o restaurante ainda compara desempenho de entrega ano a ano; a NOTA e a conta continuam no Order/Bill, que esta purga nao toca (DeliveryOrder aponta para Order, e nao o contrario). Entrega com estorno vinculado fica de fora pelo predicado.',
  },
  {
    key: 'delivery-proof-photo',
    dataClass: 'PERSONAL_INTAKE',
    model: 'DeliveryProofPhoto',
    table: 'DeliveryProofPhoto',
    timestampColumn: 'createdAt',
    retentionDays: 90,
    disposition: 'DELETE',
    partitionStrategy: 'MONTHLY_CANDIDATE',
    containsPotentialPersonalData: true,
    rationale:
      'Foto da porta da casa do cliente, com latitude e longitude, guardada como BYTES dentro do banco. Serve para contestar "nao recebi", e essa contestacao morre em semanas. 90 dias e generoso para a finalidade e curto para o risco: um vazamento desta tabela e um album de enderecos residenciais.',
  },
  {
    key: 'courier-run-token',
    dataClass: 'PERSONAL_INTAKE',
    model: 'CourierRunToken',
    table: 'CourierRunToken',
    timestampColumn: 'createdAt',
    retentionDays: 30,
    disposition: 'DELETE',
    partitionStrategy: 'MONTHLY_CANDIDATE',
    containsPotentialPersonalData: true,
    rationale:
      'Ultima posicao conhecida do entregador (lastLatitude/lastLongitude) — dado pessoal de FUNCIONARIO, nao de cliente. O proprio link vive 16 horas (COURIER_RUN_TTL_MS); 30 dias cobrem a investigacao de um turno contestado e nada alem disso.',
  },
  {
    key: 'customer',
    dataClass: 'PERSONAL_REGISTRY',
    model: 'Customer',
    table: 'Customer',
    timestampColumn: 'createdAt',
    retentionDays: 1_825,
    disposition: 'ARCHIVE_ONLY',
    partitionStrategy: 'NOT_APPLICABLE',
    containsPotentialPersonalData: true,
    /*
     * POR QUE ARCHIVE_ONLY, e nao DELETE — a decisao mais importante desta
     * lista.
     *
     * Seria facil escrever `DELETE` aqui e declarar o problema resolvido. Seria
     * errado, e o motivo e o CARIMBO. A politica corta por UMA coluna de tempo,
     * e a unica que o `Customer` oferece e `createdAt`: a data em que o cadastro
     * NASCEU. Um cliente fiel desde 2019, que jantou ontem, tem `createdAt` de
     * seis anos atras — e o relogio o apagaria junto com o cadastro que ninguem
     * nunca usou. `updatedAt` nao salva: ele se move quando alguem edita a
     * ficha, e nao quando a pessoa volta ao restaurante. Nenhuma das duas mede
     * ATIVIDADE, que e a unica coisa que justificaria um TTL de cadastro.
     *
     * Entao a eliminacao de cadastro nao e do relogio: e por PEDIDO DO TITULAR,
     * pela rota `DELETE /customers/:id` (customers/data-subject.service.ts).
     * Declarar o recurso aqui mesmo assim NAO e decorativo — e o que faz o
     * `dryRun` contar as linhas, medir a tabela e mostrar o cadastro ao lado do
     * resto do inventario. O que estava errado antes nao era a disposicao; era
     * a AUSENCIA: ninguem sabia que este dado existia para a retencao.
     */
    rationale:
      'Cadastro de cliente com nome, telefone, e-mail e data de nascimento. ARCHIVE_ONLY porque nenhum carimbo desta tabela mede ATIVIDADE — apagar por createdAt apagaria o cliente mais fiel primeiro. A eliminacao aqui e direito do titular exercido por rota, com as excecoes de legal hold e obrigacao fiscal auditadas.',
  },
  {
    key: 'customer-note',
    dataClass: 'PERSONAL_REGISTRY',
    model: 'CustomerNote',
    table: 'CustomerNote',
    timestampColumn: 'createdAt',
    retentionDays: 1_825,
    disposition: 'ARCHIVE_ONLY',
    partitionStrategy: 'MONTHLY_CANDIDATE',
    containsPotentialPersonalData: true,
    rationale:
      'Texto livre que a equipe escreve SOBRE uma pessoa ("nao gosta de cebola", "reclamou da conta") — a nota e mais sensivel que a ficha. Segue o cadastro: some junto por cascata quando o titular pede eliminacao, e nunca por relogio isolado, que deixaria a ficha sem a nota ou a nota sem a ficha.',
  },
] as const;

/**
 * O INVENTARIO DE DADO PESSOAL, EXECUTAVEL — 29/08/2026.
 *
 * O QUE EXISTIA. `docs/lgpd-baseline-operacional.md`, de 13/07/2026, por
 * CATEGORIA ("dados de contato", "dados de localizacao"). Uma categoria nao
 * responde a pergunta que um pedido de titular faz: em QUAL tabela, em QUAL
 * coluna. E, principalmente, um documento nao reprova nada quando alguem
 * adiciona uma coluna de telefone numa tabela nova.
 *
 * O QUE ESTA LISTA FAZ que o documento nao fazia: ela e comparada, no teste,
 * contra `RETENTION_RESOURCES`. Toda entrada precisa apontar para um recurso
 * com prazo declarado OU carregar, escrito, o motivo de ainda nao ter um. A
 * lacuna deixa de ser invisivel e passa a ser uma linha que alguem assinou.
 *
 * O QUE ELA NAO E: uma varredura automatica do schema. Uma varredura por nome
 * de coluna acha `Product.name` e `Category.name` e afoga o sinal em ruido —
 * "nome" de um prato nao e dado pessoal. A classificacao e humana de proposito;
 * o que e automatico e a COBRANCA de que ela exista.
 */
export type PersonalDataSubject =
  /** Cliente final do restaurante. */
  | 'CUSTOMER'
  /** Funcionario ou usuario do sistema. */
  | 'EMPLOYEE'
  /** Entregador (proprio ou de parceiro). */
  | 'COURIER'
  /** Fornecedor — pessoa fisica ou contato de pessoa juridica. */
  | 'SUPPLIER'
  /** Quem ainda nao e cliente: tentativa de cadastro, prospect. */
  | 'PROSPECT';

export type PersonalDataModelDeclaration = {
  model: string;
  subject: PersonalDataSubject;
  /** Colunas que identificam a pessoa. Nao e a tabela inteira. */
  fields: readonly string[];
  /** Chave em RETENTION_RESOURCES, ou null quando ainda nao ha prazo. */
  retentionKey: string | null;
  /** Base legal (LGPD) e, quando `retentionKey` e null, o motivo da lacuna. */
  note: string;
};

export const PERSONAL_DATA_MODELS: readonly PersonalDataModelDeclaration[] = [
  {
    model: 'Customer',
    subject: 'CUSTOMER',
    fields: ['name', 'phone', 'email', 'birthDate', 'preferences'],
    retentionKey: 'customer',
    note: 'Art. 7 V (execucao de contrato) e IX (legitimo interesse do relacionamento). Eliminacao por pedido do titular; ver customers/data-subject.service.ts.',
  },
  {
    model: 'CustomerNote',
    subject: 'CUSTOMER',
    fields: ['note', 'createdBy'],
    retentionKey: 'customer-note',
    note: 'Art. 7 IX. Some por cascata com o cadastro do titular.',
  },
  {
    model: 'PublicOrderTicket',
    subject: 'CUSTOMER',
    fields: [
      'customerName',
      'customerPhone',
      'customerNote',
      'addressLabel',
      'addressStreet',
      'addressNumber',
      'addressComplement',
      'addressDistrict',
      'addressCity',
      'addressState',
      'addressPostalCode',
      'addressReference',
      'latitude',
      'longitude',
      'sourceIpHash',
    ],
    retentionKey: 'public-order-ticket',
    note: 'Art. 7 V. 180 dias; ticket com dinheiro vinculado fica pela obrigacao fiscal.',
  },
  {
    model: 'DeliveryOrder',
    subject: 'CUSTOMER',
    fields: [
      'customerName',
      'phone',
      'addressLine',
      'neighborhood',
      'latitude',
      'longitude',
      'arrivedLatitude',
      'arrivedLongitude',
      'routeGeometry',
    ],
    retentionKey: 'delivery-order',
    note: 'Art. 7 V. 730 dias; entrega com estorno vinculado fica pela obrigacao fiscal.',
  },
  {
    model: 'DeliveryProofPhoto',
    subject: 'CUSTOMER',
    fields: ['bytes', 'latitude', 'longitude'],
    retentionKey: 'delivery-proof-photo',
    note: 'Art. 7 IX (prova de entrega). 90 dias. Tabela sem escritor hoje: o prazo nasce ARMADO, antes do primeiro byte.',
  },
  {
    model: 'CourierRunToken',
    subject: 'COURIER',
    fields: ['lastLatitude', 'lastLongitude', 'tokenHash'],
    retentionKey: 'courier-run-token',
    note: 'Art. 7 V (contrato de trabalho/prestacao). 30 dias. Tabela sem escritor hoje: o prazo nasce ARMADO.',
  },
  {
    model: 'Reservation',
    subject: 'CUSTOMER',
    fields: ['name', 'phone', 'notes'],
    retentionKey: null,
    note: 'LACUNA CONHECIDA (29/08/2026): guarda COPIA PROPRIA do nome e telefone, independente do Customer. A eliminacao por pedido do titular ja redige estas colunas (data-subject.service.ts); falta prazo automatico para a reserva de quem nunca teve cadastro. Requer decisao do dono sobre o horizonte.',
  },
  {
    model: 'WaitlistEntry',
    subject: 'CUSTOMER',
    fields: ['name', 'phone', 'notes'],
    retentionKey: null,
    note: 'LACUNA CONHECIDA (29/08/2026): mesma copia propria da Reservation, mesmo tratamento na eliminacao por pedido, mesma falta de prazo automatico.',
  },
  {
    model: 'Order',
    subject: 'CUSTOMER',
    fields: ['customerName', 'customerPhone'],
    retentionKey: null,
    note: 'LACUNA CONHECIDA (29/08/2026): o pedido e a base da NOTA FISCAL e do fechamento de caixa. Prazo e obrigacao fiscal (5 anos), mas a purga do Order arrastaria itens, conta e pagamento — decisao do dono, com prova de que relatorio e conciliacao sobrevivem.',
  },
  {
    model: 'CouponRedemption',
    subject: 'CUSTOMER',
    fields: ['customerPhone'],
    retentionKey: null,
    note: 'LACUNA CONHECIDA (29/08/2026): telefone guardado para impor o teto por pessoa do cupom. Some por cascata com o ticket publico; o resgate de balcao ainda nao tem prazo.',
  },
  {
    model: 'ChannelOrderLink',
    subject: 'CUSTOMER',
    fields: [
      'customerPhoneLocalizer',
      'customerDocument',
      'courierName',
      'courierPhotoUrl',
    ],
    retentionKey: null,
    note: 'LACUNA CONHECIDA (29/08/2026): CPF/CNPJ do cliente do marketplace e nome/foto do entregador do parceiro. O prazo depende do contrato com o parceiro (iFood), que nao esta homologado.',
  },
  {
    model: 'ChannelDriverRequest',
    subject: 'CUSTOMER',
    fields: [
      'addressStreet',
      'addressNumber',
      'addressComplement',
      'addressDistrict',
      'addressCity',
      'addressState',
      'addressPostalCode',
      'customerPhone',
    ],
    retentionKey: null,
    note: 'LACUNA CONHECIDA (29/08/2026): endereco completo enviado ao parceiro de logistica. Some por cascata com a DeliveryOrder quando ha vinculo; o pedido sem entrega propria fica.',
  },
  {
    model: 'ChannelReview',
    subject: 'CUSTOMER',
    fields: ['customerName'],
    retentionKey: null,
    note: 'LACUNA CONHECIDA (29/08/2026): avaliacao publica do marketplace, espelhada. Prazo depende do contrato com o parceiro.',
  },
  {
    model: 'Courier',
    subject: 'COURIER',
    fields: ['name', 'phone', 'document', 'plate'],
    retentionKey: null,
    note: 'LACUNA CONHECIDA (29/08/2026): cadastro de entregador com documento. Vinculo trabalhista tem prazo proprio (nao e de 5 anos por padrao) e a decisao e do dono.',
  },
  {
    model: 'User',
    subject: 'EMPLOYEE',
    fields: ['name', 'email'],
    retentionKey: null,
    note: 'LACUNA CONHECIDA (29/08/2026): usuario do sistema. Desativacao existe; eliminacao nao, e apagar usuario apaga a autoria da trilha de auditoria — precisa de anonimizacao, nao de DELETE.',
  },
  {
    model: 'Supplier',
    subject: 'SUPPLIER',
    fields: ['name', 'phone', 'email', 'document'],
    retentionKey: null,
    note: 'LACUNA CONHECIDA (29/08/2026): contato de fornecedor. Ligado a compras e estoque, com obrigacao fiscal propria.',
  },
  {
    model: 'SignupAttempt',
    subject: 'PROSPECT',
    fields: ['email', 'restaurantName', 'ownerName', 'requestIpRef'],
    retentionKey: null,
    note: 'LACUNA CONHECIDA (29/08/2026): quem TENTOU se cadastrar e nunca virou cliente. E o dado com menor justificativa de guarda do sistema inteiro e o candidato mais claro ao proximo prazo curto.',
  },
  {
    model: 'ProvisionAttempt',
    subject: 'PROSPECT',
    fields: ['ownerEmail', 'tenantName'],
    retentionKey: null,
    note: 'LACUNA CONHECIDA (29/08/2026): mesma familia do SignupAttempt, do lado do provisionamento.',
  },
  {
    model: 'EmailSuppression',
    subject: 'PROSPECT',
    fields: ['email'],
    retentionKey: null,
    note: 'PERMANENTE POR DESENHO (29/08/2026): a lista de quem pediu para NAO receber e-mail so cumpre a funcao enquanto existir. Apagar a supressao e voltar a enviar. Art. 7 II (obrigacao legal de respeitar a oposicao).',
  },
  {
    model: 'EmailDeliveryAttempt',
    subject: 'PROSPECT',
    fields: ['recipient'],
    retentionKey: null,
    note: 'LACUNA CONHECIDA (29/08/2026): endereco de destino de cada envio. Evidencia de entregabilidade; prazo curto e viavel e ainda nao foi decidido.',
  },
  {
    model: 'SaasBillingCustomer',
    subject: 'EMPLOYEE',
    fields: ['displayName'],
    retentionKey: null,
    note: 'LACUNA CONHECIDA (29/08/2026): identificacao do LOJISTA junto ao provedor de cobranca, nao do cliente final. Ledger comercial com obrigacao fiscal propria.',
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
  validatePersonalDataInventory(keys);
}

/**
 * O inventario nao pode apontar para um prazo que nao existe.
 *
 * Sem esta checagem, renomear a chave de um recurso deixaria a declaracao de
 * dado pessoal apontando para o vazio — e o inventario continuaria dizendo
 * "coberto" para uma tabela que voltou a nao ter prazo nenhum.
 */
function validatePersonalDataInventory(resourceKeys: ReadonlySet<string>) {
  const byKey = new Map(
    RETENTION_RESOURCES.map((resource) => [resource.key, resource]),
  );
  const seen = new Set<string>();
  for (const declaration of PERSONAL_DATA_MODELS) {
    if (seen.has(declaration.model)) {
      throw new Error(`Duplicate personal data model: ${declaration.model}`);
    }
    seen.add(declaration.model);
    if (declaration.fields.length === 0) {
      throw new Error(
        `Personal data model without fields: ${declaration.model}`,
      );
    }
    if (declaration.note.trim().length < 24) {
      throw new Error(`Personal data model without note: ${declaration.model}`);
    }
    if (declaration.retentionKey === null) continue;
    if (!resourceKeys.has(declaration.retentionKey)) {
      throw new Error(
        `Personal data model ${declaration.model} points at unknown retention key ${declaration.retentionKey}`,
      );
    }
    if (byKey.get(declaration.retentionKey)?.model !== declaration.model) {
      throw new Error(
        `Personal data model ${declaration.model} points at a retention key for another model`,
      );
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

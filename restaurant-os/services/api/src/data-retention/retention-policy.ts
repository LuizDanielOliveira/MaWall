import { moneyCommandScopeSqlGuard } from '../domain-events/money-command-scopes';

export const RETENTION_POLICY_VERSION = '2026-10-24.v26';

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

/**
 * O mesmo, do lado da entrega: `RefundIntent` restringe `DeliveryOrder`. Desde
 * Entregas V3 4.1 a DECLARACAO DA PORTA tambem restringe: ela e o que o
 * motoboy disse sobre o dinheiro daquela porta, e a entrega com declaracao e
 * evidencia financeira como a com estorno — a purga do dado pessoal passa por
 * cima dela (a anonimizacao continua valendo), e o `DELETE` nunca tropeca na
 * chave estrangeira.
 *
 * A OCORRENCIA (Entregas V3 4.4) tambem restringe a entrega. Ela nao e
 * dinheiro, e some sozinha 90 dias depois de encerrada (`delivery-incident`),
 * muito antes dos 730 da entrega; o predicado so segura a entrega cuja
 * ocorrencia AINDA esta aberta (um conflito de pagamento nao resolvido), para
 * o `DELETE` nao tropecar na chave `RESTRICT`.
 */
const NO_MONEY_ATTACHED_DELIVERY =
  'NOT EXISTS (SELECT 1 FROM "RefundIntent" ri WHERE ri."tenantId" = t."tenantId" AND ri."deliveryOrderId" = t."id")' +
  ' AND NOT EXISTS (SELECT 1 FROM "DeliveryDoorDeclaration" dd WHERE dd."tenantId" = t."tenantId" AND dd."branchId" = t."branchId" AND dd."deliveryId" = t."id")' +
  ' AND NOT EXISTS (SELECT 1 FROM "DeliveryIncident" di WHERE di."tenantId" = t."tenantId" AND di."branchId" = t."branchId" AND di."deliveryId" = t."id")';

/**
 * O FIO DA OCORRENCIA E A OCORRENCIA (Entregas V3 4.4, D10). Uma entrada do fio
 * so e elegivel quando a ocorrencia dela ja encerrou — o texto de uma
 * ocorrencia aberta nunca sai por relogio. A ocorrencia so e elegivel sem
 * entrada nenhuma de pe (a chave do fio e `RESTRICT`); na mesma transacao da
 * purga o fio sai primeiro (ordem da lista) e a ocorrencia depois. Sem virgula
 * e sem parametro: `SAFE_PREDICATE` so aceita SQL estatico simples.
 */
const INCIDENT_CLOSED =
  'EXISTS (SELECT 1 FROM "DeliveryIncident" di WHERE di."tenantId" = t."tenantId" AND di."branchId" = t."branchId" AND di."id" = t."incidentId" AND (di."status" = \'RESOLVED\' OR di."status" = \'VOID\'))';

const INCIDENT_CLOSED_WITHOUT_THREAD =
  '(t."status" = \'RESOLVED\' OR t."status" = \'VOID\')' +
  ' AND NOT EXISTS (SELECT 1 FROM "DeliveryIncidentEntry" de WHERE de."tenantId" = t."tenantId" AND de."branchId" = t."branchId" AND de."incidentId" = t."id")';

/**
 * O mesmo, visto do PEDIDO DE ENTREGADOR — 30/08/2026.
 *
 * `ChannelDriverRequest` nao aponta para cobranca nenhuma; ela aponta para a
 * `DeliveryOrder` (`onDelete: Cascade`). Por isso a guarda aqui olha a coluna
 * do VINCULO, e nao o proprio id: a linha guarda `feeCents` — o que o parceiro
 * de logistica cobrou por AQUELA entrega —, e essa e a unica evidencia local do
 * custo quando a entrega vira disputa. Apagar o pedido de entregador de uma
 * entrega estornada deixaria o estorno sem o numero que o explica.
 *
 * O alinhamento com `NO_MONEY_ATTACHED_DELIVERY` nao e estetico: e a MESMA
 * linha do tempo. A `DeliveryOrder` com estorno fica de fora da purga dela e,
 * como a cascata nunca chega, o pedido de entregador dela precisa ficar de fora
 * da purga daqui — senao a filha morre antes da mae, por relogio, e ninguem
 * relacionaria a perda com a retencao.
 *
 * `deliveryOrderId` e NULO na cotacao que nunca virou entrega. `NOT EXISTS`
 * sobre uma comparacao com NULL nao encontra linha, entao a cotacao orfa E
 * elegivel — que e exatamente a intencao: e ela quem carrega endereco completo
 * sem nunca ter tido cascata para morrer junto.
 */
const NO_MONEY_ATTACHED_DRIVER_REQUEST =
  'NOT EXISTS (SELECT 1 FROM "RefundIntent" ri WHERE ri."tenantId" = t."tenantId" AND ri."deliveryOrderId" = t."deliveryOrderId")';

export const RETENTION_DATA_CLASSES = [
  'AI_RAW',
  'AI_ATTACHMENT',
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
  'PERSONAL_PROSPECT',
] as const;

export type RetentionDataClass = (typeof RETENTION_DATA_CLASSES)[number];
export type RetentionDisposition =
  'DELETE' | 'ARCHIVE_ONLY' | 'KEEP_REBUILDABLE';

export type PartitionStrategy = 'MONTHLY_CANDIDATE' | 'NOT_APPLICABLE';

/**
 * DE QUEM E O DADO — 30/08/2026.
 *
 * `TENANT` e todo o resto: a linha pertence a uma conta, a consulta do motor
 * escreve `t."tenantId" = $1` e o relogio varre conta por conta.
 *
 * `GLOBAL` e a excecao que ate hoje nao cabia no motor: a tabela nao tem
 * `tenantId` porque o dado nasce ANTES de existir conta — `SignupAttempt` e o
 * caso. Nao e um nome inventado aqui: `scopeClasses.global` do
 * `prisma/tenant-isolation.contract.json` ja classifica exatamente essas
 * tabelas assim, e o gate de isolamento PROIBE que uma delas declare
 * `tenantId`. Reusar a palavra do contrato e o que impede duas verdades sobre
 * a mesma tabela.
 */
export type RetentionScopeKind = 'TENANT' | 'GLOBAL';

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
  /**
   * Ausente = `TENANT`. Ver `RetentionScopeKind`.
   *
   * Uma classe de dado NAO pode misturar os dois, e a regra nao e estetica: o
   * relogio varre `purge(tenantId, classe)` uma vez por conta, entao um recurso
   * global dentro de uma classe de tenant seria apagado na PRIMEIRA conta da
   * ordem alfabetica, e as outras contariam zero — uma purga que diz ter agido
   * no escopo de um cliente enquanto apagava dado que nao e dele.
   */
  scope?: RetentionScopeKind;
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
    key: 'shift-handoff',
    dataClass: 'OPERATIONAL_SNAPSHOT',
    model: 'ShiftHandoff',
    table: 'ShiftHandoff',
    timestampColumn: 'createdAt',
    retentionDays: 30,
    disposition: 'DELETE',
    partitionStrategy: 'NOT_APPLICABLE',
    containsPotentialPersonalData: true,
    rationale:
      'Recibo operacional minimizado e notas escolhidas por pessoa; não substitui fonte financeira ou auditoria. Leitura expira em30dias; o motor existente elimina por tenant, respeitando legal hold.',
  },
  {
    key: 'media-upload-intent',
    dataClass: 'TECHNICAL_TRANSIENT',
    model: 'MediaUploadIntent',
    table: 'MediaUploadIntent',
    timestampColumn: 'createdAt',
    retentionDays: 7,
    disposition: 'DELETE',
    partitionStrategy: 'NOT_APPLICABLE',
    containsPotentialPersonalData: false,
    extraPredicate:
      't."cleanedAt" IS NOT NULL AND t."cleanupLeaseToken" IS NULL',
    rationale:
      'Recibo técnico sem conteúdo ou credencial: remover somente após limpeza confirmada dos objetos pelo MediaUploadCleanupMonitor; falhas conservam recibo e reserva de capacidade.',
  },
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
  /*
   * O RESULTADO DA SUGESTAO DE SAIDA DA SINAPSE (Entregas V3 8.8): uma linha
   * por decisao, com cascata da decisao (`AiDecisionLog`) — o mesmo prazo e a
   * mesma disposicao dela, para as duas serem guardadas juntas. So ids, horas
   * e numeros: nenhum dado pessoal.
   */
  {
    key: 'sinapse-arrival-outcome',
    dataClass: 'AI_DECISION',
    model: 'SinapseArrivalOutcome',
    table: 'SinapseArrivalOutcome',
    timestampColumn: 'createdAt',
    retentionDays: 180,
    disposition: 'ARCHIVE_ONLY',
    partitionStrategy: 'MONTHLY_CANDIDATE',
    containsPotentialPersonalData: false,
    rationale:
      'Resultado da decisao de saida (previsto contra o fato fisico) e parte da explicabilidade da decisao; some com ela por cascata.',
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
    key: 'ai-restaurant-memory',
    dataClass: 'AI_RAW',
    model: 'AiRestaurantMemory',
    table: 'AiRestaurantMemory',
    timestampColumn: 'createdAt',
    retentionDays: null,
    disposition: 'ARCHIVE_ONLY',
    partitionStrategy: 'NOT_APPLICABLE',
    containsPotentialPersonalData: true,
    rationale:
      'Texto humano aprovado e mantido ate exclusao explicita por settings.manage; sem purga automatica ou copia do texto em auditoria ou recibo. A exclusao e definitiva.',
  },
  {
    key: 'ai-chat-action',
    dataClass: 'AI_DECISION',
    model: 'AiChatAction',
    table: 'AiChatAction',
    timestampColumn: 'createdAt',
    retentionDays: 180,
    disposition: 'ARCHIVE_ONLY',
    partitionStrategy: 'MONTHLY_CANDIDATE',
    containsPotentialPersonalData: true,
    rationale:
      'Acao preparada pela IA e confirmada por uma pessoa integra a trilha da mudanca que ela causou; descarte isolado quebraria a auditoria.',
  },
  {
    key: 'ai-chat-attachment',
    dataClass: 'AI_ATTACHMENT',
    model: 'AiChatAttachment',
    table: 'AiChatAttachment',
    timestampColumn: 'createdAt',
    retentionDays: 180,
    disposition: 'DELETE',
    partitionStrategy: 'NOT_APPLICABLE',
    containsPotentialPersonalData: true,
    rationale:
      'Extracao redigida de anexo e texto humano potencial; eliminada apos 180 dias, sem bytes nem nome. Nao e documento fiscal original e nao substitui a guarda pelo restaurante.',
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
    /*
     * O RECIBO DA CORRIDA, REVISAO A REVISAO (Entregas V3 6.1). Mesma classe,
     * mesmo prazo e mesma disposicao da trilha de auditoria, e nao por
     * analogia solta: `countReason` e o MESMO texto livre que a trilha ja
     * recebe como `note` em `delivery.run.difference` ("faltou uma nota de 10,
     * o Joao disse que..."), e pode nomear alguem. Na trilha a chave `note` e
     * redigida na escrita (`audit-personal-data-redaction.ts`); aqui o texto
     * fica, porque ele E a explicacao da diferenca registrada.
     *
     * ARCHIVE_ONLY e o unico destino possivel: a tabela e so de acrescimo (o
     * gatilho recusa DELETE) e e evidencia de dinheiro recebido na porta.
     */
    key: 'delivery-run-receipt-revision',
    dataClass: 'AUDIT',
    model: 'DeliveryRunReceiptRevision',
    table: 'DeliveryRunReceiptRevision',
    timestampColumn: 'createdAt',
    retentionDays: 1_825,
    disposition: 'ARCHIVE_ONLY',
    partitionStrategy: 'MONTHLY_CANDIDATE',
    containsPotentialPersonalData: true,
    rationale:
      'Recibo da corrida, so de acrescimo: contagem, diferenca e motivo em texto livre (pode nomear o entregador), a mesma classe da nota de delivery.run.difference na trilha de auditoria.',
  },
  {
    /*
     * A DECLARACAO DA PORTA (Entregas V3 4.1). A mesma classe e o mesmo prazo
     * do recibo que a consome: e o que o motoboy afirmou sobre dinheiro numa
     * porta, com revisao e autor, e e dela que nasce o acerto pendente.
     *
     * Sem texto livre (a nota vive na ocorrencia, 4.5). O dado pessoal e so a
     * identidade de quem declarou (`courierId`, `actor`), e por isso a
     * marcacao de dado pessoal potencial. ARCHIVE_ONLY: a entrega com
     * declaracao sai da purga dela pelo predicado de dinheiro.
     */
    key: 'delivery-door-declaration',
    dataClass: 'AUDIT',
    model: 'DeliveryDoorDeclaration',
    table: 'DeliveryDoorDeclaration',
    timestampColumn: 'createdAt',
    retentionDays: 1_825,
    disposition: 'ARCHIVE_ONLY',
    partitionStrategy: 'MONTHLY_CANDIDATE',
    containsPotentialPersonalData: true,
    rationale:
      'Declaracao do motoboy sobre o pagamento na porta, revisao a revisao: evidencia do acerto do Recolher, sem texto livre; identifica so quem declarou.',
  },
  {
    key: 'bill-receipt-declaration',
    dataClass: 'AUDIT',
    model: 'BillReceiptDeclaration',
    table: 'BillReceiptDeclaration',
    timestampColumn: 'declaredAt',
    retentionDays: 1_825,
    disposition: 'ARCHIVE_ONLY',
    partitionStrategy: 'MONTHLY_CANDIDATE',
    containsPotentialPersonalData: true,
    rationale:
      'Declaração de recebimento do garçom e conferência do caixa: trilha com autor, valor, método e referência do comprovante; histórico imutável de evidência financeira preservado com a conta.',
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
    // A pending legacy notification still needs this envelope for its preview.
    // After disposition, the existing receipt/FK preserves it instead. Keep any
    // unresolved half, including in-flight states: eligibility is revalidated by
    // the administrative flow, never inferred by the retention worker.
    extraPredicate: `t."status" = 'PUBLISHED' AND t."publishedAt" IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM "OutboxNotificationDisposition" d WHERE d."closureEventId" = t."id")
      AND NOT (
        t."aggregateType" = 'RefundIntent' AND t."topic" = 'billing.v1'
        AND (t."eventType" = 'payment.refund.dead_letter_closed' OR t."eventType" = 'payment.refund.dead_letter_owner_attested')
        AND EXISTS (
          SELECT 1 FROM "OutboxEvent" legacy
          WHERE legacy."tenantId" = t."tenantId" AND legacy."branchId" IS NOT DISTINCT FROM t."branchId"
            AND legacy."aggregateType" = t."aggregateType" AND legacy."aggregateId" = t."aggregateId"
            AND legacy."topic" = 'restaurant.payments.v1'
            AND (legacy."eventType" = 'payment.refund.requested' OR legacy."eventType" = 'payment.refund.dead_lettered')
            AND (legacy."status" = 'PENDING' OR legacy."status" = 'PROCESSING' OR legacy."status" = 'FAILED' OR legacy."status" = 'DEAD_LETTER')
        )
      )`,
    rationale:
      'Somente envelopes confirmadamente publicados; pendentes, falhos, dead-letter e SUPERSEDED_NOTIFICATION ficam fora. Fechamentos canonicos que comprovam avisos legados ainda pendentes permanecem ate a disposicao, quando recibo e FK passam a protege-los.',
  },
  {
    key: 'outbox-notification-disposition',
    dataClass: 'DOMAIN_EVENT',
    model: 'OutboxNotificationDisposition',
    table: 'OutboxNotificationDisposition',
    timestampColumn: 'createdAt',
    retentionDays: 1_825,
    disposition: 'ARCHIVE_ONLY',
    partitionStrategy: 'NOT_APPLICABLE',
    containsPotentialPersonalData: true,
    rationale:
      'Recibo append-only da superacao de notificacoes, com autoria, change record e provas. Nunca purge nem publish presumido; FK e trigger preservam o envelope original.',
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
    /*
     * 30/08/2026 — O DESTINATARIO DE CADA E-MAIL GANHA PRAZO.
     *
     * `EmailDeliveryAttempt.recipient` e o endereco de e-mail de uma pessoa,
     * gravado uma vez por envio e guardado para sempre. O inventario o
     * declarava como lacuna desde 29/08 ("prazo curto e viavel e ainda nao foi
     * decidido"); esta linha e a decisao.
     *
     * ===== POR QUE `TECHNICAL_TRANSIENT` =====
     * A tabela nao e um relatorio de marketing: e um JOURNAL COM CERCA. O
     * `idempotencyKey` unico e o `claimEpoch` fazem dela a irma do
     * `IdempotencyKey` e do `OutboxEvent`, que ja moram nesta classe. E a
     * classe continua inteira em DELETE, entao o prazo ANDA — ver a armadilha
     * de `classesPurgaveis()`.
     *
     * ===== O QUE MUDA DE VERDADE, dito antes de alguem descobrir =====
     * Esta linha E a trava de duplicata: `claimAttempt` devolve DEDUPLICATED
     * quando encontra a chave em `SENT` (mail.service.ts). Apagar a linha
     * devolve ao sistema a permissao de reenviar aquele mesmo par
     * (template, destinatario, referencia). Hoje essa trava e ETERNA, o que
     * tambem significa que um reenvio legitimo de uma fatura antiga e recusado
     * para sempre. Um ano e o horizonte escolhido: nenhum convite, alerta ou
     * fatura deste sistema e reemitido depois de doze meses, e a evidencia de
     * entregabilidade que alguem contesta e sempre a recente.
     *
     * ===== POR QUE O PREDICADO EXCLUI `PENDING` =====
     * `PENDING` significa envio EM VOO (ou orfao aguardando reivindicacao).
     * Apagar uma dessas linhas no meio da corrida faria o `finalize` gravar
     * zero linhas e a proxima tentativa criar uma chave nova — duplicando o
     * e-mail exatamente no caso que a cerca existe para impedir. Mesma regra
     * dos vizinhos: so desfecho terminal expira.
     *
     * ===== `branchScoped: false` NAO E DETALHE =====
     * A tabela nao tem coluna `branchId`. O predicado de escopo padrao nomeia
     * `t."branchId"`, e o Postgres RECUSA a consulta no parse mesmo com $2
     * nulo — a varredura falharia todo dia, para todo tenant, com uma
     * mensagem que fala de coluna e nao de politica.
     */
    key: 'email-delivery-attempt',
    dataClass: 'TECHNICAL_TRANSIENT',
    model: 'EmailDeliveryAttempt',
    table: 'EmailDeliveryAttempt',
    timestampColumn: 'createdAt',
    retentionDays: 365,
    disposition: 'DELETE',
    partitionStrategy: 'MONTHLY_CANDIDATE',
    containsPotentialPersonalData: true,
    branchScoped: false,
    extraPredicate: `"status" <> 'PENDING'`,
    rationale:
      'Journal de envio com cerca de idempotencia, guardando o endereco de e-mail do destinatario. 365 dias porque nenhum convite, alerta ou fatura e reemitido depois de doze meses e a contestacao de entregabilidade e sempre recente. Envio EM VOO (PENDING) nunca e elegivel: apagar a linha no meio da corrida duplicaria o e-mail que a cerca existe para impedir.',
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
   *   PERSONAL_INTAKE  — dado que ENTRA junto com um atendimento e cuja
   *                      finalidade acaba quando aquele atendimento acaba
   *                      (LGPD art. 15, I e art. 16). Tudo aqui e DELETE,
   *                      entao `classesPurgaveis()` inclui a classe e o
   *                      relogio diario passa a limpar sozinho.
   *
   *                      Em 30/08/2026 a classe recebeu quatro recursos e a
   *                      definicao precisou ficar honesta: `ChannelReview` nao
   *                      e coleta de execucao, e feedback que CHEGA preso a um
   *                      pedido do marketplace. O que a classe reune nao e o
   *                      momento da coleta e sim a propriedade que autoriza o
   *                      relogio — dado pessoal cuja finalidade tem fim
   *                      datavel, ao contrario do cadastro, que nao tem.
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
    /*
     * O FIO DA OCORRENCIA (Entregas V3 4.4, D10). O texto livre do relato e da
     * instrucao ("portao azul, falar com o porteiro") pode nomear o cliente,
     * um vizinho ou o proprio entregador. 90 dias, como a foto da porta: a
     * contestacao de uma entrega morre em semanas, e a
     * evidencia de dinheiro nao mora aqui (razao, custodia e trilha tem prazo
     * proprio). A entrada so sai com a ocorrencia encerrada: a aberta nunca e
     * alcancada.
     */
    key: 'delivery-incident-entry',
    dataClass: 'PERSONAL_INTAKE',
    model: 'DeliveryIncidentEntry',
    table: 'DeliveryIncidentEntry',
    timestampColumn: 'createdAt',
    retentionDays: 90,
    disposition: 'DELETE',
    partitionStrategy: 'MONTHLY_CANDIDATE',
    containsPotentialPersonalData: true,
    extraPredicate: INCIDENT_CLOSED,
    rationale:
      'Fio da ocorrencia da entrega com o texto livre do relato e da instrucao da loja, que pode nomear o cliente ou um terceiro. Cada entrada sai aos 90 dias quando a ocorrencia ja encerrou, antes dela (a chave do fio e RESTRICT); ocorrencia aberta nunca e alcancada.',
  },
  {
    /*
     * A OCORRENCIA (Entregas V3 4.4). O corte e `updatedAt` e nao `createdAt`:
     * a ocorrencia vive enquanto esta aberta (um conflito de pagamento pode
     * durar semanas), e o relogio so comeca quando ela encerra. Sai depois do
     * fio, sem entrada nenhuma de pe.
     */
    key: 'delivery-incident',
    dataClass: 'PERSONAL_INTAKE',
    model: 'DeliveryIncident',
    table: 'DeliveryIncident',
    timestampColumn: 'updatedAt',
    retentionDays: 90,
    disposition: 'DELETE',
    partitionStrategy: 'MONTHLY_CANDIDATE',
    containsPotentialPersonalData: true,
    extraPredicate: INCIDENT_CLOSED_WITHOUT_THREAD,
    rationale:
      'Ocorrencia da entrega (nota do motoboy, instrucao da loja, quem viu e quem resolveu). 90 dias depois de encerrada, sem fio de pe; aberta nunca sai. A prova de dinheiro de um conflito vive no razao e na custodia, nao aqui.',
  },
  {
    /*
     * O PLANO DA CORRIDA (Entregas V3 5.2). O documento de cada revisao guarda
     * o tracado ate a porta dos clientes (`legs`) e, no replanejamento, pode
     * guardar a posicao GPS do entregador (`startPoint`). Mesmo prazo e mesma
     * classe da `DeliveryOrder` de onde as pernas saem: dois anos. A purga do
     * plano nunca esbarra em chave estrangeira — nenhuma tabela aponta para a
     * revisao; ela aponta para a corrida (RESTRICT), que fica.
     */
    key: 'delivery-run-plan-revision',
    dataClass: 'PERSONAL_INTAKE',
    model: 'DeliveryRunPlanRevision',
    table: 'DeliveryRunPlanRevision',
    timestampColumn: 'createdAt',
    retentionDays: 730,
    disposition: 'DELETE',
    partitionStrategy: 'MONTHLY_CANDIDATE',
    containsPotentialPersonalData: true,
    rationale:
      'Plano publicado de cada corrida: tracado ate a porta dos clientes e, no replanejamento, a posicao do entregador. Mesmo horizonte da DeliveryOrder (730 dias), de onde as pernas saem.',
  },
  {
    /*
     * A PREVIA QUE NINGUEM APLICOU. Ela e calculada para o operador decidir,
     * vale 5 minutos e carrega o mesmo tracado e a mesma posicao do plano
     * aplicado. Nao publicada, ela nao e historico de nada: sai em 7 dias
     * (margem para investigar um conflito de replanejamento no mesmo turno).
     */
    key: 'delivery-run-plan-preview',
    dataClass: 'PERSONAL_INTAKE',
    model: 'DeliveryRunPlanRevision',
    table: 'DeliveryRunPlanRevision',
    timestampColumn: 'createdAt',
    retentionDays: 7,
    disposition: 'DELETE',
    partitionStrategy: 'NOT_APPLICABLE',
    containsPotentialPersonalData: true,
    extraPredicate: `t."state" <> 'APPLIED'`,
    rationale:
      'Previa de replanejamento nao aplicada: tracado e posicao do entregador calculados para uma decisao que nao foi tomada. Sete dias cobrem a investigacao do conflito no mesmo turno.',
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
    /*
     * 18/09/2026 — O CORTE SAI DE `createdAt` E VAI PARA `updatedAt`.
     *
     * A justificativa de 29/08 afirmava que "a linha viva e recriada pelo
     * uso". Ela nao e: `CourierLinkService.issue` faz `updateMany` NA MESMA
     * LINHA (e por isso o reenvio nao troca o link que ja esta na conversa do
     * motoboy) e `createdAt` fica onde estava. O prazo cortava por uma data
     * que nao media atividade nenhuma.
     *
     * O dia que isso quebrava: link do dia 0, reenviado no dia 20 e valido ate
     * o dia 50; no dia 30 a purga apagava a linha por `createdAt` e o link do
     * WhatsApp do entregador passava a dar 404 no meio da rota, com o prazo
     * dele ainda correndo.
     *
     * `updatedAt` (o `@updatedAt` do Prisma) e empurrado pelo envio, pela
     * batida de posicao e por cada abertura do portal — MEDE A ATIVIDADE, pelo
     * mesmo argumento que deu `startsAt` a `Reservation`. E, como `issue`
     * renova `expiresAt` e `updatedAt` no mesmo gesto, a linha so fica
     * elegivel depois de o link ter vencido: nunca antes.
     */
    key: 'courier-run-token',
    dataClass: 'PERSONAL_INTAKE',
    model: 'CourierRunToken',
    table: 'CourierRunToken',
    timestampColumn: 'updatedAt',
    retentionDays: 30,
    disposition: 'DELETE',
    partitionStrategy: 'MONTHLY_CANDIDATE',
    containsPotentialPersonalData: true,
    rationale:
      'Ultima posicao conhecida do entregador (lastLatitude/lastLongitude) — dado pessoal de FUNCIONARIO, nao de cliente. O corte e por updatedAt, o carimbo de ATIVIDADE: o envio do link, a batida de posicao e cada abertura do portal escrevem na MESMA linha (issue faz updateMany, nao cria outra), entao createdAt nao mede uso nenhum e apagaria por idade um link ainda valido. Com updatedAt, os 30 dias comecam na ultima atividade — nunca antes de o link vencer, ja que o envio renova expiresAt e updatedAt juntos — e apagam a linha parada, cobrindo a investigacao de um turno contestado.',
  },
  {
    key: 'courier-delivery-trace',
    dataClass: 'PERSONAL_INTAKE',
    model: 'CourierDeliveryTrace',
    table: 'CourierDeliveryTrace',
    timestampColumn: 'createdAt',
    retentionDays: 30,
    disposition: 'DELETE',
    partitionStrategy: 'MONTHLY_CANDIDATE',
    containsPotentialPersonalData: true,
    rationale:
      'Trajeto GPS observado com opt-in separado e versionado. A guarda maxima e de 30 dias desde o primeiro ponto; novas posicoes nunca renovam a janela. Metricas informativas, sem alterar remuneracao. A consulta publica tambem aplica o corte antes da purga.',
  },
  {
    /*
     * 30/08/2026 — A RESERVA GANHA A COLUNA QUE O CADASTRO NAO TEM.
     *
     * `Reservation` guarda COPIA PROPRIA de nome, telefone e uma nota livre
     * ("aniversario", "cadeirante"), independente do `Customer`: elas
     * sobrevivem ao `onDelete: SetNull` do cadastro. Ate 29/08 a lacuna estava
     * escrita como "precisa de horizonte de negocio"; o horizonte foi medido.
     *
     * ===== POR QUE `startsAt`, E NAO `createdAt` =====
     * Esta e a diferenca exata que impediu o `Customer` de ter prazo. O
     * cadastro so oferece a data em que NASCEU, e cortar por ela apagaria o
     * cliente mais fiel primeiro. A reserva oferece `startsAt` — o dia em que
     * a mesa foi (ou nao foi) ocupada. O carimbo MEDE A ATIVIDADE, entao o
     * relogio pode cortar por ele sem inverter o significado. E ele tambem
     * protege a reserva marcada com meses de antecedencia: enquanto a data nao
     * chegou, `startsAt` esta no futuro e a linha nao e elegivel por
     * construcao. Cortar por `createdAt` poderia apagar uma reserva ANTES de
     * ela acontecer.
     *
     * ===== POR QUE 730 DIAS, E POR QUE NAO 365 =====
     * O que o produto REALMENTE le, medido: a ficha do cliente mostra as DEZ
     * ultimas reservas (`customers.service.ts`, `take: 10`) e o relatorio
     * agrupa por status dentro da janela que o dono escolhe na tela
     * (`reports.service.ts`). Nenhum caminho le uma reserva por idade.
     *
     * O unico uso que exige historico longo e a comparacao de temporada — o
     * Dia das Maes deste ano contra o do ano passado. Ela precisa do ciclo
     * ANTERIOR ainda existindo: com 365 dias, o mes de agosto do ano passado
     * some no dia exato em que alguem o compara. Por isso 730, o mesmo numero
     * e o mesmo argumento do `delivery-order`, que e a irma desta linha do
     * lado da entrega.
     *
     * ===== O QUE ESTE RELOGIO NAO CONSEGUE FAZER =====
     * A anonimizacao de conta REDIGE a reserva e preserva partySize, horario e
     * no-show (tenant-offboarding-plan.ts). O motor de retencao nao tem
     * disposicao de redacao: `DELETE` leva a linha inteira, e com ela o
     * no-show daquela noite. Escolher 730 e escolher o horizonte OPERACIONAL
     * em vez do horizonte otimo de privacidade, de olho aberto.
     */
    key: 'reservation',
    dataClass: 'PERSONAL_INTAKE',
    model: 'Reservation',
    table: 'Reservation',
    timestampColumn: 'startsAt',
    retentionDays: 730,
    disposition: 'DELETE',
    partitionStrategy: 'MONTHLY_CANDIDATE',
    containsPotentialPersonalData: true,
    rationale:
      'Copia propria de nome, telefone e nota livre de quem reservou, que sobrevive ao cadastro. Corta por startsAt — o unico carimbo destas tabelas que mede ATIVIDADE e nao nascimento, e que impede apagar reserva futura. 730 dias porque a comparacao de temporada exige o ciclo anterior ainda existindo; a ficha do cliente le apenas as dez ultimas e o relatorio le a janela escolhida na tela.',
  },
  {
    /*
     * 30/08/2026 — A FILA DE ESPERA, QUE E O DADO MAIS EFEMERO DA CASA.
     *
     * Mesma copia propria da reserva (nome, telefone, nota) e o mesmo furo:
     * sobrevive ao cadastro. O prazo, porem, e OUTRO de proposito, e a
     * assimetria e a parte pensada desta decisao.
     *
     * A reserva tem uma data futura para comparar; a fila nao tem nenhuma. Ela
     * nasce e morre no turno: `createdAt` JA E o evento. O que o produto le,
     * medido: a tela filtra pelo DIA (`waitlist.service.ts`, com `take: 200`),
     * o motor de alertas olha quem esta esperando AGORA e a consistencia
     * operacional conta entradas paradas. Nenhum caminho le a fila de tres
     * meses atras.
     *
     * 90 dias sao um trimestre inteiro de leitura de tempo medio de espera —
     * generosos para a finalidade e curtos para o risco, na mesma medida que
     * `delivery-proof-photo`.
     */
    key: 'waitlist-entry',
    dataClass: 'PERSONAL_INTAKE',
    model: 'WaitlistEntry',
    table: 'WaitlistEntry',
    timestampColumn: 'createdAt',
    retentionDays: 90,
    disposition: 'DELETE',
    partitionStrategy: 'MONTHLY_CANDIDATE',
    containsPotentialPersonalData: true,
    rationale:
      'Mesma copia propria de nome, telefone e nota da reserva, sem a data futura que justificaria historico longo: a fila nasce e morre no turno e createdAt ja e o evento. 90 dias cobrem um trimestre de leitura de tempo medio de espera; a tela filtra pelo dia e o alerta olha quem espera agora.',
  },
  {
    /*
     * 30/08/2026 — O ENDERECO QUE SAIU DAQUI PARA O PARCEIRO DE LOGISTICA.
     *
     * `ChannelDriverRequest` guarda o endereco ESTRUTURADO (rua, numero,
     * complemento, bairro, cidade, UF, CEP) e o telefone que foram ENVIADOS ao
     * iFood para pedir um entregador. O inventario dizia "some por cascata com
     * a DeliveryOrder quando ha vinculo" — e a frase carregava, sem dizer, o
     * buraco: `deliveryOrderId` e OPCIONAL. A cotacao que nunca virou entrega,
     * e o pedido de canal sem entrega propria, nao tem mae para morrer junto.
     * Esses ficavam para sempre, com o endereco completo de uma pessoa.
     *
     * 730 dias e o mesmo numero da `DeliveryOrder` de proposito: as linhas COM
     * vinculo ja morriam por cascata naquele prazo, e dar um numero diferente
     * aqui criaria duas idades para o mesmo endereco — a orfa sumindo antes ou
     * depois da vinculada, sem que nada explicasse a diferenca.
     *
     * A guarda de dinheiro e a razao de a filha nao morrer antes da mae: ver
     * `NO_MONEY_ATTACHED_DRIVER_REQUEST`.
     */
    key: 'channel-driver-request',
    dataClass: 'PERSONAL_INTAKE',
    model: 'ChannelDriverRequest',
    table: 'ChannelDriverRequest',
    timestampColumn: 'createdAt',
    retentionDays: 730,
    disposition: 'DELETE',
    partitionStrategy: 'MONTHLY_CANDIDATE',
    containsPotentialPersonalData: true,
    extraPredicate: NO_MONEY_ATTACHED_DRIVER_REQUEST,
    rationale:
      'Endereco estruturado completo e telefone ENVIADOS ao parceiro de logistica. A cascata da DeliveryOrder so alcanca a linha com vinculo, e deliveryOrderId e opcional: a cotacao orfa guardava endereco para sempre. 730 dias igualam a idade da entrega para nao criar duas idades do mesmo endereco; entrega com estorno vinculado fica de fora pelo predicado.',
  },
  {
    /*
     * 30/08/2026 — A AVALIACAO ESPELHADA DO MARKETPLACE.
     *
     * O inventario dizia "prazo depende do contrato com o parceiro". Isso
     * adiava a decisao para um evento sem dono e sem data. O que se pode medir
     * hoje decide sozinho:
     *
     *   1. A avaliacao E PUBLICA no parceiro, que continua sendo a fonte da
     *      verdade. Apagar o ESPELHO nao apaga a avaliacao de lugar nenhum —
     *      nao ha destruicao de conteudo do parceiro, so descarte de copia.
     *   2. A prova de que a casa RESPONDEU nao mora aqui: mora no
     *      `ProviderCommandJournal` (ANSWER_REVIEW), declarado com 365 dias.
     *      Alinhar este prazo aquele numero faz o espelho e a prova da
     *      resposta expirarem JUNTOS. Prazos diferentes deixariam uma resposta
     *      sem a pergunta, ou o contrario.
     *   3. `customerName` e o nome de exibicao que o parceiro publica. Ele
     *      tambem aparece dentro de `payload`, o retrato cru do item — e
     *      NENHUMA redacao de coluna alcancaria esse eco. Por isso a
     *      disposicao correta e `DELETE` da linha, e nao redacao: e a unica
     *      que leva o nome inteiro, inclusive a copia dentro do JSON.
     *
     * Corta por `createdAt` (quando NOS vimos) e nao por `publishedAt` (quando
     * o parceiro publicou), porque `publishedAt` e nulo quando o payload nao
     * informa — e `NULL < corte` nunca e verdadeiro. Um prazo que nao alcanca
     * a linha sem data seria um prazo que nao anda, exatamente para as
     * avaliacoes mais mal formadas.
     */
    key: 'channel-review',
    dataClass: 'PERSONAL_INTAKE',
    model: 'ChannelReview',
    table: 'ChannelReview',
    timestampColumn: 'createdAt',
    retentionDays: 365,
    disposition: 'DELETE',
    partitionStrategy: 'MONTHLY_CANDIDATE',
    containsPotentialPersonalData: true,
    rationale:
      'Espelho local da avaliacao publica do marketplace, com o nome de exibicao de quem avaliou tambem ecoado dentro do payload cru. DELETE da linha e a unica disposicao que alcanca o eco no JSON. 365 dias empatam com o ProviderCommandJournal que prova a resposta da casa, para que pergunta e resposta expirem juntas; corta por createdAt porque publishedAt e nulo quando o parceiro nao informa.',
  },
  {
    /*
     * 30/08/2026 — QUEM TENTOU SE CADASTRAR E NUNCA VIROU CLIENTE.
     *
     * Este e o dado pessoal com a justificativa de guarda mais fraca do
     * sistema inteiro, e o inventario dizia isso desde 29/08. O que faltava
     * nao era decisao: era MECANISMO. A tabela nao tem `tenantId`, e as tres
     * consultas do motor escreviam `t."tenantId" = $1` sem alternativa —
     * declarar o recurso aqui derrubaria a varredura de todos os tenants,
     * todos os dias. Hoje o motor ganhou escopo `GLOBAL` e a parede caiu.
     *
     * ===== A CLASSE E SO DELE, E ISSO E OBRIGATORIO =====
     * `PERSONAL_PROSPECT` nasce com um unico recurso porque uma classe nao
     * pode misturar escopos: `purge()` roda uma vez por conta, e um recurso
     * global numa classe de tenant seria apagado na primeira conta da ordem
     * alfabetica enquanto as demais contariam zero. `validateRetentionPolicy`
     * recusa a mistura.
     *
     * ===== "NUNCA VIROU CLIENTE" PRECISA SER EXATO =====
     * Uma tentativa apagada por engano leva embora a ORIGEM de um cliente
     * real. A condicao nao pode se apoiar em `status`/`provisionedAt`, e quem
     * diz isso e o proprio servico de cadastro (self-signup.service.ts, no
     * comentario acima da escrita do desfecho): "o que garante UM tenant e o
     * ProvisionAttempt, nao esta linha". Aquelas duas colunas sao gravadas
     * DEPOIS do provisionamento, num update separado que pode falhar ou
     * perder corrida — uma conta pode existir com a tentativa ainda em
     * `RECEIVED`.
     *
     * Entao a guarda e uma CONJUNCAO de tres sinais, e basta um dizer "virou
     * conta" para a linha ficar:
     *   1. nao existe `ProvisionAttempt` com o mesmo `onboardingRunId` — a
     *      autoridade, ligada por colunas unicas dos dois lados;
     *   2. `status` nao e `PROVISIONED`;
     *   3. `provisionedAt` e nulo.
     *
     * `ProvisionAttempt` com `rolledBackAt` preenchido TAMBEM segura a linha:
     * a conta existiu e foi desfeita, e a tentativa e a origem daquela
     * historia. Preservar e o lado seguro do erro.
     *
     * ===== POR QUE 90 DIAS =====
     * Proposta do dono. A finalidade de uma tentativa que nao virou conta se
     * esgota quando ninguem mais vai investigar por que ela falhou; um
     * trimestre cobre com folga a analise de funil e a reclamacao de quem
     * tentou e nao conseguiu. Nao ha obrigacao fiscal: nao houve contrato,
     * nao houve venda, nao houve nada.
     *
     * A poda usa `SignupAttempt_created_idx`, criado para ela.
     */
    key: 'signup-attempt',
    dataClass: 'PERSONAL_PROSPECT',
    model: 'SignupAttempt',
    table: 'SignupAttempt',
    timestampColumn: 'createdAt',
    retentionDays: 90,
    disposition: 'DELETE',
    partitionStrategy: 'MONTHLY_CANDIDATE',
    containsPotentialPersonalData: true,
    scope: 'GLOBAL',
    extraPredicate:
      'NOT EXISTS (SELECT 1 FROM "ProvisionAttempt" pa WHERE pa."onboardingRunId" = t."onboardingRunId")' +
      ` AND t."status" <> 'PROVISIONED' AND t."provisionedAt" IS NULL`,
    rationale:
      'E-mail, nome do dono e nome do restaurante de quem tentou se cadastrar e nunca virou cliente — o dado com a menor justificativa de guarda do sistema. 90 dias cobrem a analise de funil e a reclamacao de quem tentou e nao conseguiu; nao ha obrigacao fiscal porque nao houve contrato nem venda. A tentativa que VIROU conta fica: a guarda ancora no ProvisionAttempt, que e a autoridade sobre "existe um tenant" segundo o proprio servico de cadastro, e nao nas colunas de desfecho, que sao gravadas depois e podem perder a corrida.',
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
  /*
   * ===================================================================
   * A CONTA DO CLIENTE DA LOJA PUBLICA (Loja App v5, 29/09/2026 — v15)
   * ===================================================================
   *
   * Quatro tabelas novas com dado pessoal (telefone, nome, endereco,
   * comentario) e uma sessao tecnica. As classes seguem a MECANICA do motor, e
   * nao so o nome: `classesPurgaveis()` so libera uma classe cujos recursos
   * sejam TODOS `DELETE`, e `PERSONAL_REGISTRY` e `ARCHIVE_ONLY` de proposito
   * (o `Customer`, acima). Por isso o que TEM relogio entra em
   * `PERSONAL_INTAKE` (o desafio de login e o endereco salvo) e o que NAO tem
   * (a conta) entra em `PERSONAL_REGISTRY` como `ARCHIVE_ONLY` — a
   * anonimizacao por inatividade da conta e uma escrita PROPRIA do servico de
   * contas (24 meses sem `lastLoginAt`), como a eliminacao a pedido do
   * titular, porque o motor apaga linha inteira e a conta nao pode ser
   * apagada (ticket, cupom e razao apontam para ela com RESTRICT).
   */
  {
    key: 'store-customer-otp',
    dataClass: 'PERSONAL_INTAKE',
    model: 'StoreCustomerOtp',
    table: 'StoreCustomerOtp',
    timestampColumn: 'createdAt',
    retentionDays: 1,
    disposition: 'DELETE',
    partitionStrategy: 'MONTHLY_CANDIDATE',
    containsPotentialPersonalData: true,
    rationale:
      'O desafio de login da loja publica: telefone, HMAC do codigo e hash do IP. Vale minutos; depois de 1 dia e lixo com um telefone dentro. O teto por telefone (3 em 10 min, 10 em 24 h) e a trava de 24 h leem esta tabela, entao 1 dia e o menor prazo que ainda sustenta os tetos — e e por isso que nao e 1 hora.',
  },
  {
    key: 'store-customer-address',
    dataClass: 'PERSONAL_INTAKE',
    model: 'StoreCustomerAddress',
    table: 'StoreCustomerAddress',
    timestampColumn: 'updatedAt',
    retentionDays: 180,
    disposition: 'DELETE',
    partitionStrategy: 'NOT_APPLICABLE',
    containsPotentialPersonalData: true,
    branchScoped: false,
    /*
     * O RELOGIO E DA CONTA, nao do endereco (S-08): o endereco de quem voltou
     * ontem fica, mesmo que nao tenha sido editado ha um ano. O predicado
     * guarda o endereco enquanto a conta dona logou nos ultimos 180 dias; a
     * coluna de corte (`updatedAt`) garante que um endereco recem-salvo nunca
     * cai, mesmo numa conta que so agora voltou. Sem virgula e sem parametro:
     * `SAFE_PREDICATE` so aceita SQL estatico simples.
     */
    extraPredicate:
      'NOT EXISTS (SELECT 1 FROM "StoreCustomerAccount" a WHERE a."tenantId" = t."tenantId" AND a."id" = t."accountId" AND a."passwordHash" IS NOT NULL) AND NOT EXISTS (SELECT 1 FROM "StoreCustomerAccount" a WHERE a."tenantId" = t."tenantId" AND a."id" = t."accountId" AND a."lastLoginAt" > now() - interval \'180 days\')',
    rationale:
      'Endereco salvo pelo cliente logado, copiado de uma cotacao verificada. Contas com senha preservam enderecos ate eliminacao solicitada ou encerramento valido do tenant. Apenas contas legadas sem senha: 180 dias de inatividade da conta e da ultima edicao. PERSONAL_INTAKE pela mecanica de classesPurgaveis().',
  },
  {
    key: 'store-customer-auth-token',
    dataClass: 'PERSONAL_INTAKE',
    model: 'StoreCustomerAuthToken',
    table: 'StoreCustomerAuthToken',
    timestampColumn: 'createdAt',
    retentionDays: 2,
    disposition: 'DELETE',
    partitionStrategy: 'NOT_APPLICABLE',
    containsPotentialPersonalData: true,
    branchScoped: false,
    rationale:
      'Prova de posse do e-mail e recuperacao de senha: so digest de token aleatorio, vinculado a conta e finalidade. Validade maxima de 24 horas; eliminado apos dois dias, e imediatamente na anonimizacao da conta.',
  },
  {
    key: 'store-customer-session',
    dataClass: 'TECHNICAL_TRANSIENT',
    model: 'StoreCustomerSession',
    table: 'StoreCustomerSession',
    timestampColumn: 'expiresAt',
    retentionDays: 30,
    disposition: 'DELETE',
    partitionStrategy: 'MONTHLY_CANDIDATE',
    containsPotentialPersonalData: false,
    branchScoped: false,
    rationale:
      'Sessao da conta do cliente: so o SHA-256 do bearer e carimbos. Apagada 30 dias depois de VENCER (expiresAt, e nao createdAt: uma sessao viva nunca e alcancada). Trinta dias de sobrevida servem para a rotacao encadeada (rotatedFromId) ainda apontar para algo enquanto alguem investiga um acesso indevido.',
  },
  {
    key: 'store-customer-branch-contact',
    dataClass: 'PERSONAL_REGISTRY',
    model: 'StoreCustomerBranchContact',
    table: 'StoreCustomerBranchContact',
    timestampColumn: 'createdAt',
    retentionDays: 730,
    disposition: 'ARCHIVE_ONLY',
    partitionStrategy: 'NOT_APPLICABLE',
    containsPotentialPersonalData: true,
    rationale:
      'Explicit account-to-branch CRM link. The account erasure routine anonymizes all explicitly associated contacts; never joins by phone.',
  },
  {
    key: 'store-customer-device-session',
    dataClass: 'TECHNICAL_TRANSIENT',
    model: 'StoreCustomerDeviceSession',
    table: 'StoreCustomerDeviceSession',
    timestampColumn: 'expiresAt',
    retentionDays: 30,
    disposition: 'DELETE',
    partitionStrategy: 'MONTHLY_CANDIDATE',
    containsPotentialPersonalData: false,
    branchScoped: false,
    rationale:
      'Revocable persistent cookie credential hashes; AES-GCM rotation response is usable for only 30 seconds and cleared on logout/erasure. Delete expired device families after 30 days.',
  },
  {
    key: 'store-customer-account',
    dataClass: 'PERSONAL_REGISTRY',
    model: 'StoreCustomerAccount',
    table: 'StoreCustomerAccount',
    timestampColumn: 'lastLoginAt',
    retentionDays: 730,
    disposition: 'ARCHIVE_ONLY',
    partitionStrategy: 'NOT_APPLICABLE',
    containsPotentialPersonalData: true,
    branchScoped: false,
    extraPredicate: '"passwordHash" IS NULL AND "recoveryEmail" IS NULL',
    rationale:
      'Conta da rede com telefone e nome. Desde o aviso de privacidade 2026-10-02 (onda R1), a conta COM senha tambem tem prazo: 730 dias sem pedido ligado a conta, sem login e sem sessao usada vira lapide pelo executor anonymizeInactivePasswordAccounts, no mesmo relogio diario; quem tem e-mail confirmado recebe um aviso 30 dias antes e so sai 30 dias depois dele (60 dias de carencia se o aviso nao sair). O legado OTP sem senha segue anonymizeInactiveAccounts aos 730 dias sem login. O arquivo generico exclui contas com senha ou e-mail de recuperacao para nao copiar credenciais. A lapide preserva vinculos fiscais e razao de pontos; nunca ha DELETE da conta pelo relogio.',
  },
  {
    key: 'store-customer-payment-profile',
    dataClass: 'PERSONAL_REGISTRY',
    model: 'StoreCustomerPaymentProfile',
    table: 'StoreCustomerPaymentProfile',
    timestampColumn: 'createdAt',
    retentionDays: 730,
    disposition: 'ARCHIVE_ONLY',
    partitionStrategy: 'NOT_APPLICABLE',
    containsPotentialPersonalData: true,
    branchScoped: false,
    extraPredicate: '"providerRecoveryEmailRef" IS NULL',
    rationale:
      'Referencia PSP e consentimento, sem PAN/CVV. A anonimizacao da conta impede uso; o monitor diario elimina o customer no PSP antes da referencia local. Falha/revogacao do merchant conserva a referencia para retentativa, nunca declara purga externa concluida.',
  },
  {
    // PK-30 (16/10/2026), a caixa de entrada da Point Mini: um item por
    // pagamento aprovado de cartao lido da conta do Mercado Pago da filial. O
    // item VINCULADO segue o comprovante (`CardMachineReceipt`, que prova
    // dinheiro que entrou); o DISPENSADO ("Nao e de conta") e o VENCIDO sao o
    // rastro do fechamento do caixa ("Mini sem conta"). Nenhum dado do
    // pagador: quatro ultimos digitos, bandeira, valor e a dica de mesa (so
    // digitos; a descricao crua nunca e gravada). A nota da dispensa e do
    // operador, ate 200. Arquivo como o razao comercial, nunca DELETE.
    // DECISAO sobre a secao 4.10 ("dispensados ficam ate o fechamento do
    // mes"): lida como piso de visibilidade, nao como prazo de purga. O
    // dispensado tem de existir pelo menos ate o fechamento do mes (e la que
    // "Mini sem conta" e conferido); purga-lo depois pediria um executor de
    // DELETE novo para uma linha sem dado pessoal, e o vinculado na mesma
    // tabela segue o comprovante (5 anos). Fica tudo no prazo do comprovante.
    key: 'card-machine-inbox-item',
    dataClass: 'COMMERCIAL_LEDGER',
    model: 'CardMachineInboxItem',
    table: 'CardMachineInboxItem',
    timestampColumn: 'createdAt',
    retentionDays: 1_825,
    disposition: 'ARCHIVE_ONLY',
    partitionStrategy: 'MONTHLY_CANDIDATE',
    containsPotentialPersonalData: false,
    rationale:
      'Rastro de pagamento aprovado na Point Mini: vinculado segue o comprovante, dispensado e vencido aparecem no fechamento do caixa; arquivo de 5 anos como o razao comercial, sem dado do pagador (so os quatro ultimos digitos).',
  },
  {
    // O cursor da sincronizacao, uma linha por filial: hora da ultima leitura,
    // fim da janela e o codigo da ultima falha. Reconstruivel (sem ele, a
    // passada seguinte le as 12 h de novo), mas fica com a caixa de entrada
    // pela mesma politica de arquivo: e a prova de quando a filial leu a conta.
    key: 'card-machine-inbox-cursor',
    dataClass: 'COMMERCIAL_LEDGER',
    model: 'CardMachineInboxCursor',
    table: 'CardMachineInboxCursor',
    timestampColumn: 'createdAt',
    retentionDays: 1_825,
    disposition: 'ARCHIVE_ONLY',
    partitionStrategy: 'NOT_APPLICABLE',
    containsPotentialPersonalData: false,
    rationale:
      'Cursor tecnico da leitura da conta do Mercado Pago por filial, sem dado pessoal; acompanha a politica da caixa de entrada.',
  },
  {
    key: 'loyalty-ledger-entry',
    dataClass: 'COMMERCIAL_LEDGER',
    model: 'LoyaltyLedgerEntry',
    table: 'LoyaltyLedgerEntry',
    timestampColumn: 'createdAt',
    retentionDays: 1_825,
    disposition: 'ARCHIVE_ONLY',
    partitionStrategy: 'MONTHLY_CANDIDATE',
    containsPotentialPersonalData: false,
    rationale:
      'O razao dos pontos do clube: cada credito, resgate, expiracao e estorno, com o id da conta como unico vinculo pessoal — e esse id sobrevive a anonimizacao como lapide. Ponto e EQUIVALENTE A DINHEIRO (o resgate vira cupom com valor), entao a linha e guardada como o razao comercial: 5 anos, arquivo, nunca DELETE por relogio.',
  },
  /*
   * A NOTA FISCAL (NFC-e), passo F2 — 16/10/2026.
   *
   * A nota, as idas ao provedor e o diario dela. A guarda e a do razao
   * comercial, no MESMO molde: 1.825 dias, so arquivo, nunca DELETE por
   * relogio. O documento fiscal se guarda pelo prazo decadencial do tributo
   * (cinco anos, CTN art. 173), e e o restaurante quem responde por ele; o
   * XML original mora no armazenamento privado e segue a mesma regra. Como
   * em todo prazo fiscal deste repositorio, os cinco anos sao hipotese ate a
   * validacao juridica (docs/lgpd-inventario-dados-pessoais.md).
   *
   * POR QUE ESTA CLASSE, e nao uma classe nova: `COMMERCIAL_LEDGER` ja e
   * "cinco anos, ARCHIVE_ONLY" e ja guarda o rastro de dinheiro do
   * restaurante (caixa de entrada da Mini, razao do clube). Uma classe nova
   * pediria recompor as CHECKs de `DataRetentionRun` e `DataRetentionHold`
   * (DROP CONSTRAINT, achado bloqueante da revisao de migracao) para
   * descrever a MESMA disposicao. E como a classe nunca purga
   * (`classesPurgaveis` exige recursos todos DELETE), nada aqui sai por
   * relogio.
   *
   * Nesta tabela, o dado pessoal direto e o CPF/CNPJ de quem pediu a nota
   * (`recipientTaxId`), guardado por obrigacao legal (LGPD art. 7, II e art.
   * 16, I). Ele esta declarado em `PERSONAL_DATA_MODELS`, com a decisao
   * PRESERVE do encerramento de conta (`tenant-offboarding-plan.ts`, que
   * valida o par no carregamento) e a linha do inventario
   * (docs/lgpd-inventario-dados-pessoais.md). As tentativas e o diario
   * nao copiam o CPF: o diario guarda codigos e valores, e a CHECK limita o
   * tamanho do `detail`. As revisoes de calculo e os dispatches privados,
   * declarados abaixo, tambem preservam nome/endereco quando exigidos e
   * seguem a mesma guarda fiscal, sem exposicao nas listagens.
   */
  {
    key: 'fiscal-document',
    dataClass: 'COMMERCIAL_LEDGER',
    model: 'FiscalDocument',
    table: 'FiscalDocument',
    timestampColumn: 'createdAt',
    retentionDays: 1_825,
    disposition: 'ARCHIVE_ONLY',
    partitionStrategy: 'MONTHLY_CANDIDATE',
    containsPotentialPersonalData: true,
    rationale:
      'Nota fiscal de consumidor (NFC-e) da conta: chave, protocolo, serie, numero, total e o CPF/CNPJ do destinatario quando pedido. Obrigacao fiscal de 5 anos do restaurante; arquivo como o razao comercial, nunca DELETE por relogio. O XML original fica no armazenamento privado, citado pela chave do objeto e pelo SHA-256.',
  },
  {
    key: 'fiscal-number-void',
    dataClass: 'COMMERCIAL_LEDGER',
    model: 'FiscalNumberVoid',
    table: 'FiscalNumberVoid',
    timestampColumn: 'createdAt',
    retentionDays: 1_825,
    disposition: 'ARCHIVE_ONLY',
    partitionStrategy: 'MONTHLY_CANDIDATE',
    containsPotentialPersonalData: true,
    rationale:
      'Pedido e resultado de inutilizacao de numeracao NFC-e, com motivo e autoria. Preserva a prova fiscal e o hash do XML privado no mesmo horizonte do documento fiscal; sem exclusao automatica.',
  },
  {
    key: 'fiscal-document-attempt',
    dataClass: 'COMMERCIAL_LEDGER',
    model: 'FiscalDocumentAttempt',
    table: 'FiscalDocumentAttempt',
    timestampColumn: 'createdAt',
    retentionDays: 1_825,
    disposition: 'ARCHIVE_ONLY',
    partitionStrategy: 'MONTHLY_CANDIDATE',
    containsPotentialPersonalData: false,
    rationale:
      'Cada ida ao provedor fiscal (emitir ou cancelar), com a chave idempotente por conta, o codigo HTTP e o codigo do desfecho. E a prova de efeito desconhecido numa emissao e acompanha a nota pelo mesmo prazo; sem dado pessoal.',
  },
  {
    key: 'fiscal-document-event',
    dataClass: 'COMMERCIAL_LEDGER',
    model: 'FiscalDocumentEvent',
    table: 'FiscalDocumentEvent',
    timestampColumn: 'occurredAt',
    retentionDays: 1_825,
    disposition: 'ARCHIVE_ONLY',
    partitionStrategy: 'MONTHLY_CANDIDATE',
    containsPotentialPersonalData: false,
    rationale:
      'Diario da nota fiscal, so de acrescimo: criada, enviada, autorizada, recusada, cancelada, XML guardado. Explica a nota diante do contador e da SEFAZ e acompanha o documento pelo mesmo prazo; codigos e valores, sem o XML nem o CPF.',
  },
  {
    key: 'fiscal-configuration-revision',
    dataClass: 'COMMERCIAL_LEDGER',
    model: 'FiscalConfigurationRevision',
    table: 'FiscalConfigurationRevision',
    timestampColumn: 'createdAt',
    retentionDays: 1_825,
    disposition: 'ARCHIVE_ONLY',
    partitionStrategy: 'MONTHLY_CANDIDATE',
    containsPotentialPersonalData: true,
    rationale:
      'Revisao privada do cadastro utilizado no calculo fiscal, sem credenciais. Preserva a identificacao do emitente pela mesma politica existente da NFC-e; nao apaga historico por cascata.',
  },
  {
    key: 'fiscal-configuration-activation',
    dataClass: 'COMMERCIAL_LEDGER',
    model: 'FiscalConfigurationActivation',
    table: 'FiscalConfigurationActivation',
    timestampColumn: 'activatedAt',
    retentionDays: 1_825,
    disposition: 'ARCHIVE_ONLY',
    partitionStrategy: 'MONTHLY_CANDIDATE',
    containsPotentialPersonalData: true,
    rationale:
      'Autoria e vigencia do cadastro fiscal, append-only, acompanham a revisao e a prova de calculo pelo prazo fiscal existente.',
  },
  {
    key: 'fiscal-calculation-revision',
    dataClass: 'COMMERCIAL_LEDGER',
    model: 'FiscalCalculationRevision',
    table: 'FiscalCalculationRevision',
    timestampColumn: 'createdAt',
    retentionDays: 1_825,
    disposition: 'ARCHIVE_ONLY',
    partitionStrategy: 'MONTHLY_CANDIDATE',
    containsPotentialPersonalData: true,
    rationale:
      'Calculo imutavel com destinatario, fatos fiscais normalizados e payload privado sem data de envio. Guarda e arquivo privados seguem a politica da NFC-e; nenhum token, A1 ou CSC.',
  },
  {
    key: 'fiscal-emission-dispatch',
    dataClass: 'COMMERCIAL_LEDGER',
    model: 'FiscalEmissionDispatch',
    table: 'FiscalEmissionDispatch',
    timestampColumn: 'requestedAt',
    retentionDays: 1_825,
    disposition: 'ARCHIVE_ONLY',
    partitionStrategy: 'MONTHLY_CANDIDATE',
    containsPotentialPersonalData: true,
    rationale:
      'Bytes privados do pedido fiscal e hash por envio; comprovam o que foi enviado mesmo quando a tentativa e reutilizada. Mesma guarda fiscal existente, sem exclusao automatica.',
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
 *
 * ===================================================================
 * 30/08/2026 — AS QUATORZE LINHAS EM BRANCO SAO PREENCHIDAS
 * ===================================================================
 *
 * A versao de 29/08 deixou QUINZE modelos com `retentionKey: null`. Um deles
 * era decisao de verdade (`EmailSuppression`, permanente por desenho); os
 * outros QUATORZE diziam, os quatorze, "LACUNA CONHECIDA" — a forma educada de
 * dizer "ninguem decidiu". Cada um carregava nota, entao nenhum era invisivel;
 * o problema e que uma lacuna que ninguem fecha vira, em seis meses, um
 * inventario que informa a propria omissao com confianca.
 *
 * O QUE MUDOU. SEIS modelos ganharam prazo executavel: `Reservation` (730 d),
 * `WaitlistEntry` (90 d), `ChannelDriverRequest` (730 d), `ChannelReview`
 * (365 d), `EmailDeliveryAttempt` (365 d) e `SignupAttempt` (90 d). Um ganhou
 * cobertura DECLARADA por cascata (`CouponRedemption`). Os outros sete
 * passaram de "lacuna" a DECISAO ESCRITA de nao ter relogio — que e resposta
 * legitima quando tem motivo, e o motivo de cada um esta na nota.
 *
 * O SEXTO custou uma mudanca no MOTOR, e vale registrar por que ele nao ficou
 * de fora. `SignupAttempt` nao tem `tenantId`, e as consultas escreviam
 * `t."tenantId" = $1` sem alternativa — declarar o recurso derrubaria a
 * varredura de todas as contas, todo dia. Em vez de aceitar a lacuna, o motor
 * ganhou escopo `GLOBAL` (`RetentionScopeKind`), a purga ganhou um segundo
 * laco que roda uma vez para a plataforma, e a evidencia ganhou uma tabela
 * propria — `PlatformRetentionRun` — porque o contrato de isolamento exige
 * `tenantId` NAO OPCIONAL na tabela de execucao de tenant.
 *
 * A REGRA QUE APARECEU AO DECIDIR, e que vale para a proxima onda: um modelo
 * so aceita relogio quando existe uma coluna que mede ATIVIDADE, e nao
 * nascimento. Foi ela que manteve o `Customer` fora em 29/08, e e ela que
 * mantem `Courier` e `Supplier` fora agora — os tres sao CADASTRO. Foi ela,
 * tambem, que autorizou a `Reservation`, que tem `startsAt`.
 *
 * O QUE NAO CABE NESTE MOTOR, dito para nao ser redescoberto: ele apaga LINHA
 * INTEIRA e nao sabe redigir coluna. Onde o dado pessoal divide a linha com
 * dinheiro ou com autoria de auditoria — `Order`, `ChannelOrderLink`, `User`,
 * `SaasBillingCustomer` — a operacao certa e a anonimizacao, que ja existe em
 * `tenant-offboarding-plan.ts`, e nao um prazo.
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
  /** Chave em RETENTION_RESOURCES, ou null quando nao ha prazo PROPRIO. */
  retentionKey: string | null;
  /**
   * Recurso de OUTRO modelo cuja purga leva esta linha junto, por
   * `onDelete: Cascade` no banco — 30/08/2026.
   *
   * Existe porque "sem prazo proprio" e "sem prazo nenhum" sao coisas
   * diferentes e, escritas so em prosa, se parecem. `CouponRedemption` nao tem
   * relogio proprio e nem por isso vive para sempre: a chave estrangeira dela
   * para `PublicOrderTicket` e `Cascade`, entao ela morre no prazo do ticket.
   *
   * Declarar aqui transforma essa afirmacao em algo que o validador CONFERE: a
   * chave citada precisa existir. Se alguem renomear o recurso que cobre, a
   * cobertura nao vira silenciosamente uma lacuna — o boot reprova.
   */
  coveredByResourceKey?: string;
  /**
   * QUEM EXECUTA A DISPOSICAO QUE ESTE MOTOR NAO SABE EXECUTAR — 29/09/2026
   * (revisao adversarial da onda 0 da Loja App v5, achado M4).
   *
   * O motor apaga LINHA INTEIRA. Quando a declaracao promete outra coisa —
   * anonimizar uma conta (`ARCHIVE_ONLY` que "o servico troca o telefone por
   * lapide") ou redigir UMA coluna ("o `comment` e redigido aos 365 dias") —,
   * a promessa vive num servico, e ate esta data vivia SO na prosa da `note`:
   * politica escrita, inventario (`docs/lgpd-inventario-dados-pessoais.md`)
   * dizendo que executa, e nenhum arquivo executando. E a forma exata do que a
   * casa chama "prova que nao prova".
   *
   * `module` e o caminho relativo a `services/api/src/`; `symbol` e o metodo
   * ou funcao que faz a disposicao acontecer. `retention-policy.spec.ts` le o
   * modulo: enquanto ele nao existe, a pendencia precisa estar NOMEADA no spec
   * com onda e dono; assim que o arquivo aparece, o simbolo tem de estar nele
   * e a pendencia tem de sair da lista — a onda que entregar o servico sem o
   * executor fica vermelha ali.
   */
  executor?: { module: string; symbol: string };
  /** Base legal (LGPD) e, quando nao ha prazo proprio, o motivo escrito. */
  note: string;
};

export const PERSONAL_DATA_MODELS: readonly PersonalDataModelDeclaration[] = [
  {
    model: 'ApprovalGrant',
    subject: 'EMPLOYEE',
    fields: ['approverUserId', 'approverName', 'requestedByUserId'],
    retentionKey: null,
    note: 'SEM PRAZO POR RELOGIO, DECIDIDO EM 11/11/2026: o comprovante de uso unico da aprovacao do gerente (vale 300 s) fica como evidencia de quem autorizou dinheiro, junto da trilha auth.approval_*. O nome copiado sai pela anonimizacao do funcionario (por approverUserId) e pelo REDACT do encerramento da conta; os ids ficam, como em AuditLog.userId.',
  },
  {
    model: 'Bill',
    subject: 'EMPLOYEE',
    fields: [
      'discountNote',
      'discountApprovedByName',
      'serviceNote',
      'serviceApprovedByName',
    ],
    retentionKey: null,
    note: 'SEM PRAZO POR RELOGIO, DECIDIDO EM 11/11/2026: a conta e documento financeiro (base da nota e do fechamento) e nao sai. AJUSTES DO PEDIDO (11/11/2026): o nome do gerente que aprovou e o motivo escrito (`OUTRO`) sao copiados na linha para a comanda e o relatorio. Saem pela anonimizacao do funcionario (por id, `user-data-subject.service.ts`) e pelo REDACT do encerramento da conta.',
  },
  {
    model: 'BillReceiptDeclaration',
    subject: 'EMPLOYEE',
    fields: [
      'declaredBy',
      'declaredByName',
      'reviewedBy',
      'reviewedByName',
      'note',
      'proofReference',
      'reviewNote',
    ],
    retentionKey: 'bill-receipt-declaration',
    note: 'Evidencia financeira da declaracao do garcom e da conferencia do caixa: autoria, nomes congelados, referencia externa e textos que podem identificar pessoas. Segue a guarda AUDIT/ARCHIVE_ONLY de 1.825 dias ja usada por DeliveryDoorDeclaration e DeliveryRunReceiptRevision; nao ha purga automatica. O encerramento da conta preserva expressamente esta evidencia e a informa no relatorio de sobras, como decidido no tenant-offboarding-plan.ts.',
  },
  {
    model: 'ShiftHandoff',
    subject: 'EMPLOYEE',
    fields: ['notes', 'snapshot', 'createdBy', 'receivedBy'],
    retentionKey: 'shift-handoff',
    note: 'Notas de operação e identificadores dos responsáveis. Sem nome/telefone/endereço de clientes copiados; o texto livre pode conter dados residuais. Leitura máxima30dias, purga pelo motor e exclusão na anonimização da conta.',
  },
  {
    model: 'AiRestaurantMemory',
    subject: 'EMPLOYEE',
    fields: ['texto', 'createdByUserId'],
    retentionKey: 'ai-restaurant-memory',
    executor: {
      module: 'core-ai/memory/restaurant-memory.service.ts',
      symbol: 'remove',
    },
    note: 'Nota operacional aprovada por pessoa com settings.manage e recusada se contiver dados pessoais reconhecidos. Mantida ate exclusao explicita, sem copia do texto em auditoria ou recibo; autoria e identificador interno do usuario.',
  },
  {
    model: 'AiChatAttachment',
    subject: 'SUPPLIER',
    fields: ['extraction'],
    retentionKey: 'ai-chat-attachment',
    note: 'Extracao redigida ainda pode conter texto humano. Bytes e nomes nunca sao armazenados; a extracao e eliminada apos 180 dias e na exclusao da conversa.',
  },
  {
    model: 'CourierDeliveryTrace',
    subject: 'COURIER',
    fields: ['outbound', 'returning'],
    retentionKey: 'courier-delivery-trace',
    note: 'GPS observado, com consentimento explicito versionado. Apagado integralmente depois de 30 dias e na anonimizacao; nunca substitui distancia cobrada ou remuneracao.',
  },
  {
    model: 'Customer',
    subject: 'CUSTOMER',
    fields: [
      'name',
      'phone',
      'searchFolded',
      'searchPhone',
      'email',
      'birthDate',
      'preferences',
    ],
    retentionKey: 'customer',
    note: 'Art. 7 V (execucao de contrato) e IX (legitimo interesse do relacionamento). Eliminacao por pedido do titular; ver customers/data-subject.service.ts. searchFolded/searchPhone sao colunas GENERATED STORED derivadas de name/email e phone: acompanham automaticamente a redacao da origem ou o DELETE, sem UPDATE direto nem prazo proprio.',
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
      'fiscalRecipientTaxId',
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
      'paymentIntentNote',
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
      'returnGeometry',
      'legTargetLatitude',
      'legTargetLongitude',
      'deliveryProofNote',
      // Ajustes do pedido (11/11/2026): motivo escrito e quem aprovou.
      'feeOverrideNote',
      'feeApprovedByName',
    ],
    retentionKey: 'delivery-order',
    note: 'Art. 7 V. 730 dias; entrega com estorno vinculado fica pela obrigacao fiscal. `deliveryProofNote` entrou em 02/09/2026 pela varredura de schema: a prova de entrega em texto livre nomeia quem recebeu — as vezes um terceiro que nunca comprou nada — e ficava fora do REDACT enquanto o endereco e a coordenada da mesma linha saiam. `returnGeometry` entrou em 19/09/2026 no MESMO commit que criou a coluna: o tracado da volta SAI DA PORTA DO CLIENTE e reidentifica a casa exatamente como o da ida — nenhum radical de nome de coluna ("geometry") o denunciaria na varredura, entao a declaracao teve de ser deliberada.',
  },
  {
    model: 'DeliveryIncident',
    subject: 'CUSTOMER',
    fields: ['note', 'instruction'],
    retentionKey: 'delivery-incident',
    note: 'Art. 7 V e IX (execucao da entrega e legitimo interesse de resolver a porta). Texto livre do relato do motoboy e da instrucao da loja; 90 dias depois de encerrada (D10), nunca em evento, outbox ou recibo de idempotencia. A anonimizacao de conta redige as duas colunas.',
  },
  {
    model: 'DeliveryIncidentEntry',
    subject: 'CUSTOMER',
    fields: ['body'],
    retentionKey: 'delivery-incident-entry',
    note: 'Art. 7 V e IX. O fio da ocorrencia repete o texto livre de cada relato e instrucao, e a correcao do destino (Entregas V3 4.6) guarda ali o endereco e o ponto antigos e novos da parada; sai com a ocorrencia, 90 dias depois de encerrada. A anonimizacao de conta anula o texto.',
  },
  {
    model: 'DeliveryRunPlanRevision',
    subject: 'CUSTOMER',
    fields: ['startPoint', 'legs', 'reasonNote'],
    retentionKey: 'delivery-run-plan-revision',
    note: 'Art. 7 V. 730 dias, o prazo da DeliveryOrder de onde as pernas saem; previa nao aplicada sai em 7 dias (delivery-run-plan-preview). `legs` e o tracado ate a porta dos clientes; `startPoint` pode ser a posicao GPS do entregador no replanejamento (Entregas V3 5.2).',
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
    note: 'Art. 7 V (contrato de trabalho/prestacao). 30 dias contados de updatedAt — o carimbo de ATIVIDADE, e nao o de nascimento: o link e renovado NA MESMA LINHA a cada envio, entao cortar por idade apagaria um link ainda valido no meio da rota. Escrita desde 18/09/2026 pelo portal do entregador (CourierLinkService): o prazo, armado antes do primeiro byte, passou a rodar sobre dado real.',
  },
  {
    model: 'Reservation',
    subject: 'CUSTOMER',
    fields: ['name', 'phone', 'notes'],
    retentionKey: 'reservation',
    note: 'Art. 7 V. 730 dias, cortados por startsAt — o carimbo que mede a ATIVIDADE, e nao o nascimento. Copia propria do nome e telefone: a eliminacao por pedido do titular ja as redige (data-subject.service.ts) e agora existe tambem prazo para a reserva de quem nunca teve cadastro.',
  },
  {
    model: 'WaitlistEntry',
    subject: 'CUSTOMER',
    fields: ['name', 'phone', 'notes'],
    retentionKey: 'waitlist-entry',
    note: 'Art. 7 V. 90 dias por createdAt. Mesma copia propria da Reservation, prazo mais curto de proposito: a fila nao tem data futura para comparar e nenhuma tela le a fila de tres meses atras.',
  },
  {
    model: 'Order',
    subject: 'CUSTOMER',
    fields: [
      'customerName',
      'customerPhone',
      'fulfillmentNote',
      // Ajustes do pedido (11/11/2026): ver a nota do fim.
      'discountNote',
      'discountApprovedByName',
    ],
    retentionKey: null,
    note: 'SEM PRAZO POR RELOGIO, DECIDIDO EM 30/08/2026 — a obrigacao fiscal vence a minimizacao, que e regra deste repositorio e nao opiniao (ver NO_MONEY_ATTACHED_TICKET). Tres medicoes sustentam a decisao. (1) O Order e a base da nota e do fechamento: OrderItem, KitchenTicket e Bill apontam para ele com onDelete Cascade, entao apagar o pedido apagaria itens, comanda e conta — e nao ha predicado que separe "nunca virou venda" sem arrastar tudo isso junto. (2) ChannelOrderLink e DeliveryOrder apontam para o pedido com onDelete SetNull: apagar um Order antigo nao levantaria erro — ele deixaria em silencio um vinculo de canal e uma entrega orfaos, com o financeiro congelado do repasse sem o pedido que o explica. Falha silenciosa e pior que falha barulhenta. (Medido em 30/08: o payload de order.created carrega orderId, sessao, canal e status, e NAO o nome ou o telefone — o event store, ao contrario do que se poderia supor, nao e o obstaculo aqui.) (3) As tres colunas pessoais tem as DUAS saidas que existem — a eliminacao por pedido do titular e o REDACT da anonimizacao de conta (tenant-offboarding-plan.ts). CORRECAO DE 02/09/2026: esta linha AFIRMAVA a primeira saida desde 30/08 e ela nao existia — a transacao de erase tinha quatro escritas e nenhuma tocava `order`. A auditoria (LGPD-03) mediu a divergencia; a escrita foi acrescentada no mesmo dia, e o teste de integracao data-subject.integration.spec.ts le a linha no banco para que a afirmacao volte a ser verificavel. Declarar o Order como ARCHIVE_ONLY apenas para aparecer no dryRun exigiria inventar uma classe de dado nova para uma tabela que ninguem quer arquivar; o ganho seria uma contagem de linhas. (4) `fulfillmentNote` ENTROU NA DECLARACAO EM 02/09/2026 (achado LGPD-04), sob a MESMA decisao de nao ter relogio: a coluna recebe o `addressLabel` do ticket no aceite do link publico (public-order-inbox.service.ts) e a rua, o complemento e o ponto de referencia no canal de marketplace (buildChannelFulfillmentNote, integration-sync.service.ts), e ate aquela data nao existia para NENHUM mecanismo de LGPD — nem aqui, nem no plano de anonimizacao, nem na eliminacao por pedido do titular, nem no documento de acesso. Ela sai pelas mesmas duas saidas das outras duas: a eliminacao do titular redige as tres e o REDACT da anonimizacao de conta redige as tres.',
  },
  {
    model: 'CouponRedemption',
    subject: 'CUSTOMER',
    fields: ['customerPhone'],
    retentionKey: null,
    coveredByResourceKey: 'public-order-ticket',
    note: 'SEM PRAZO PROPRIO, E COBERTA — 30/08/2026. A nota de 29/08 falava de um "resgate de balcao ainda sem prazo" que o schema desmente: ticketId e NOT NULL e a chave estrangeira para PublicOrderTicket e Cascade, entao TODO resgate morre com o ticket, aos 180 dias. Um prazo proprio e MAIS CURTO seria um defeito, e nao uma melhoria: o telefone existe para impor o teto de uso por pessoa do cupom, e apagar o resgate antes do ticket devolveria a mesma pessoa ao limite zerado.',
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
    note: 'SEM PRAZO POR RELOGIO, DECIDIDO EM 30/08/2026. A nota de 29/08 adiava para "o contrato com o parceiro", que e um evento sem dono e sem data; a razao real esta na propria linha e e medivel: ela carrega o financeiro CONGELADO do pedido de canal (grossCents, commissionCents, netCents, prepaid, paymentFeeCents) — a unica base local da conciliacao do repasse do marketplace. O motor de retencao so sabe apagar a LINHA INTEIRA; nao existe disposicao de redacao. Apagar levaria a conciliacao junto com o CPF. As quatro colunas pessoais saem pelo REDACT da anonimizacao de conta, que e a operacao capaz de separa-las do dinheiro. O customerPhoneLocalizer, alem disso, e um numero de 0800 intermediado que EXPIRA cerca de 3 horas depois da entrega: ele ja e inerte muito antes de qualquer prazo.',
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
    retentionKey: 'channel-driver-request',
    note: 'Art. 7 V. 730 dias, a mesma idade da DeliveryOrder. Ate 29/08 a cobertura era so a cascata da entrega, e deliveryOrderId e OPCIONAL: a cotacao que nunca virou entrega guardava endereco completo para sempre. Entrega com estorno vinculado fica de fora pelo predicado.',
  },
  {
    model: 'ChannelReview',
    subject: 'CUSTOMER',
    fields: ['customerName'],
    retentionKey: 'channel-review',
    note: 'Art. 7 IX. 365 dias, empatados com o ProviderCommandJournal que prova a resposta da casa. O espelho nao e a fonte: a avaliacao continua publica no parceiro. ATENCAO: o nome tambem ecoa dentro de payload (retrato cru), coluna que este inventario NAO declara — por isso a disposicao e DELETE da linha, e nao redacao. Declarar payload exigiria que a anonimizacao de conta o tratasse, e ela vive em outra frente (tenants/).',
  },
  {
    model: 'Courier',
    subject: 'COURIER',
    fields: ['name', 'phone', 'document', 'plate'],
    retentionKey: null,
    note: 'SEM PRAZO POR RELOGIO, DECIDIDO EM 30/08/2026 — e a razao principal nao e trabalhista, e a MESMA do Customer: nenhuma coluna desta tabela mede ATIVIDADE. createdAt e a data em que o entregador foi cadastrado e updatedAt se move quando alguem edita a ficha; cortar por qualquer um deles apagaria primeiro o entregador que trabalha aqui ha mais tempo. isActive e status sao bandeiras, e nao relogio. Alem disso DeliveryOrder e CourierRunToken apontam para a linha, entao DELETE nem seria possivel sem orfanar entrega feita. A anonimizacao de conta ja aplica REDACT com a decisao juridica escrita ao lado (vinculo empregaticio tem prazo trabalhista proprio, que NAO e o de cinco anos). O que falta e uma anonimizacao POR ENTREGADOR desligado, que e funcionalidade nova e nao prazo.',
  },
  {
    model: 'User',
    subject: 'EMPLOYEE',
    fields: ['name', 'email'],
    retentionKey: null,
    note: 'SEM PRAZO POR RELOGIO, DECIDIDO EM 30/08/2026 — para o usuario a resposta certa e ANONIMIZAR, e nunca apagar: AuditLog.userId aponta para esta linha, e apagar o usuario apagaria a AUTORIA de todo movimento de dinheiro registrado. A anonimizacao existe desde 30/08 no nivel da conta (tenant-offboarding-plan.ts + tenants/tenant-lifecycle.service.ts) e nao se duplica aqui. Esta tabela tem, sim, a coluna de atividade que falta ao Customer (lastLoginAt) — o que falta e a OPERACAO: o motor de retencao so conhece DELETE e ARCHIVE_ONLY, nenhum dos dois serve. E declarar o recurso so para aparecer no dryRun teria um custo medido: archiveResource usa row_to_json(t), entao a linha inteira, com passwordHash, entraria no arquivo cifrado. Credencial nao vira arquivo em troca de uma contagem de linhas. Pendencia nomeada: anonimizacao de usuario desligado ha muito tempo, que e funcionalidade nova.',
  },
  {
    model: 'Supplier',
    subject: 'SUPPLIER',
    fields: ['name', 'phone', 'email', 'document'],
    retentionKey: null,
    note: 'SEM PRAZO POR RELOGIO — DECISAO JURIDICA JA REGISTRADA, mantida em 30/08/2026. O fornecedor nao e titular deste tratamento: e a CONTRAPARTE de compra, e o documento dele aparece na nota fiscal de entrada que sustenta credito e escrituracao; redigir ou apagar danificaria prova fiscal de TERCEIRO (ver tenant-offboarding-plan.ts, disposicao PRESERVE). Vale tambem a razao do Customer: PurchaseOrder aponta para a linha e nenhuma coluna mede atividade — isActive e bandeira. Se o contato for pessoa fisica, o caminho correto e um pedido de titular contra o fornecedor, e nao um relogio no restaurante.',
  },
  {
    model: 'SignupAttempt',
    subject: 'PROSPECT',
    fields: ['email', 'restaurantName', 'ownerName', 'requestIpRef'],
    retentionKey: 'signup-attempt',
    note: 'Art. 7 IX. 90 dias por createdAt, em escopo GLOBAL — a parede de mecanismo caiu em 30/08/2026, quando o motor ganhou purga sem tenant. So a tentativa que NUNCA virou conta e elegivel, e a condicao ancora no ProvisionAttempt (a autoridade sobre "existe um tenant" segundo o proprio servico de cadastro), nao nas colunas de desfecho.',
  },
  {
    model: 'ProvisionAttempt',
    subject: 'PROSPECT',
    fields: ['ownerEmail', 'tenantName'],
    retentionKey: null,
    note: 'SEM PRAZO POR RELOGIO, DECIDIDO EM 30/08/2026 — e aqui a familia do SignupAttempt se separa. Esta linha TEM tenantId, e uma por conta, e e a certidao de nascimento dela: o journal de como a conta foi provisionada, com quem pediu. Enquanto a conta existe, a certidao e evidencia de autorizacao, e um relogio que a apagasse deixaria contas vivas sem explicacao de origem. O e-mail de quem pediu sai pelo REDACT da anonimizacao de conta, que e o momento certo — o fim da conta, e nao a passagem do tempo.',
  },
  {
    model: 'EmailSuppression',
    subject: 'PROSPECT',
    fields: ['email'],
    retentionKey: null,
    note: 'PERMANENTE POR DESENHO (29/08/2026, reafirmado em 30/08): a lista de quem pediu para NAO receber e-mail so cumpre a funcao enquanto existir. Apagar a supressao e voltar a enviar. Art. 7 II (obrigacao legal de respeitar a oposicao). AVISO AO PROXIMO LEITOR: esta tabela e irma do SignupAttempt — as duas sao `global` no contrato de isolamento e nenhuma tem tenantId. Desde 30/08 o motor SABE purgar em escopo global, entao a ausencia de prazo aqui deixou de ser impossibilidade e passou a ser a decisao que sempre foi. Nao a "conserte": dar prazo a esta tabela e reenviar e-mail para quem se opos, e o dado guardado (um endereco de e-mail) e menor do que o dano de perde-lo.',
  },
  {
    model: 'EmailDeliveryAttempt',
    subject: 'PROSPECT',
    fields: ['recipient'],
    retentionKey: 'email-delivery-attempt',
    note: 'Art. 7 IX. 365 dias por createdAt, e so em desfecho terminal (PENDING, que e envio em voo, nunca e elegivel). O prazo MOVE a trava de duplicata de eterna para um ano — mudanca de comportamento declarada de proposito na razao do recurso.',
  },
  /*
   * A CONTA DO CLIENTE DA LOJA PUBLICA (Loja App v5, 29/09/2026). Quatro
   * modelos, e a mesma pessoa: o telefone que loga, o desafio que o verifica,
   * o endereco que ela salva e o que ela escreve sobre o pedido.
   */
  {
    model: 'StoreCustomerAccount',
    subject: 'CUSTOMER',
    fields: ['phoneE164', 'name', 'recoveryEmail', 'passwordHash'],
    retentionKey: 'store-customer-account',
    // A anonimizacao por inatividade (730 d sem lastLoginAt) e escrita da
    // Wave 1b / B2, e este e o nome que ela tem de honrar. Ver `executor`.
    executor: {
      module: 'public-store/customer/store-customer-account.service.ts',
      symbol: 'anonymizeInactiveAccounts',
    },
    note: 'Aviso de privacidade 2026-10-02: conta e pontos sao apagados depois de 24 meses (730 dias) sem nenhum pedido ou acesso. Conta com senha: executor anonymizeInactivePasswordAccounts (mesmo modulo e mesmo relogio diario store-customer.anonymize), com aviso por e-mail 30 dias antes SO para e-mail confirmado (StoreCustomerInactivityNoticeService); retencao legal pessoal aberta na rede segura a lapide. Legado sem senha: anonymizeInactiveAccounts, 730 dias sem login. O titular tambem apaga pela loja (Excluir minha conta) e o encarregado pelo painel, pela mesma rotina. A anonimizacao preserva lapide e evidencia fiscal, revoga dispositivos e sessoes e apaga enderecos; nao entra no arquivo generico de credenciais. Encerramento usa tenant-lifecycle.service.ts.',
  },
  {
    model: 'StoreCustomerOtp',
    subject: 'CUSTOMER',
    fields: ['phoneE164', 'sourceIpHash'],
    retentionKey: 'store-customer-otp',
    note: 'Art. 7 IX (seguranca do login). 1 dia por createdAt. O codigo nunca e gravado (so o HMAC); o IP so como hash com sal.',
  },
  {
    model: 'StoreCustomerAuthToken',
    subject: 'CUSTOMER',
    fields: ['accountId', 'tokenHash'],
    retentionKey: 'store-customer-auth-token',
    note: 'Credencial de uso unico: digest SHA-256 de 256 bits aleatorios, nunca o token; maximo dois dias. Nao integra exportacao nem logs.',
  },
  {
    model: 'StoreCustomerBranchContact',
    subject: 'CUSTOMER',
    fields: ['accountId', 'customerId'],
    retentionKey: 'store-customer-branch-contact',
    executor: {
      module: 'public-store/customer/store-customer-account.service.ts',
      symbol: 'anonymizeInactiveAccounts',
    },
    note: 'Explicit identity association per branch; all associated CRM contacts are anonymized with the account. No telephone-based adoption.',
  },
  {
    model: 'StoreCustomerPaymentProfile',
    subject: 'CUSTOMER',
    fields: ['accountId', 'providerCustomerId', 'providerRecoveryEmailRef'],
    retentionKey: 'store-customer-payment-profile',
    executor: {
      module: 'public-store/customer/store-customer-wallet.service.ts',
      symbol: 'purgeErasedProfiles',
    },
    note: 'Referencia do customer PSP por merchant e ambiente, sem dados de cartao. Apos account.erasedAt o monitor diario remove no PSP e so entao apaga a linha; falha e contada e repetida, mesmo com wallet OFF.',
  },
  {
    model: 'StoreCustomerAddress',
    subject: 'CUSTOMER',
    fields: [
      'label',
      'postalCode',
      'street',
      'number',
      'complement',
      'district',
      'city',
      'state',
      'reference',
      'latitude',
      'longitude',
    ],
    retentionKey: 'store-customer-address',
    note: 'Art. 7 V. Conta legada sem senha: 180 dias de inatividade da CONTA (predicado sobre lastLoginAt) e da ultima edicao. Conta com senha: os enderecos acompanham a conta e somem na anonimizacao dela (24 meses sem pedido nem acesso, ou a pedido) e por cascata.',
  },
  {
    model: 'StoreOrderReview',
    subject: 'CUSTOMER',
    fields: ['comment'],
    retentionKey: null,
    coveredByResourceKey: 'public-order-ticket',
    // A cascata so alcanca o ticket SEM dinheiro (NO_MONEY_ATTACHED_TICKET):
    // em producao com Pix/cartao, a maioria dos comentarios so morre por este
    // executor, que e da Wave 1b / B3. Ver `executor`.
    executor: {
      module: 'public-store/reviews/store-order-review.service.ts',
      symbol: 'redactExpiredComments',
    },
    note: 'Art. 7 IX (qualidade do servico). O comentario livre pode nomear alguem. Morre por CASCATA com o ticket (180 dias, public-order-ticket) — mas a cascata so alcanca o ticket sem cobranca nem estorno; no ticket que fica pela obrigacao fiscal o `comment` e REDIGIDO aos 365 dias por `redactExpiredComments` no servico de avaliacoes (commentRedactedAt), porque este motor apaga linha inteira e nao sabe redigir coluna. A nota da loja nao depende desta linha: e materializada em BranchSettings.',
  },
  {
    model: 'SaasBillingCustomer',
    subject: 'EMPLOYEE',
    fields: ['displayName'],
    retentionKey: null,
    note: 'SEM PRAZO POR RELOGIO, DECIDIDO EM 30/08/2026. displayName e bandeira e quatro ultimos digitos do cartao do LOJISTA — a contraparte do contrato entre a plataforma e o restaurante, e nao dado de cliente final. Ela pertence ao ledger comercial e some quando a fatura puder sumir, nao antes (tenant-offboarding-plan.ts, PRESERVE). Declara-la como recurso ARCHIVE_ONLY so para ganhar visibilidade no dryRun teria o mesmo custo medido do User: archiveResource usa row_to_json(t), e credentialRef — o ciphertext do cartao em arquivo, selado com AAD de tenant — entraria no arquivo. Uma referencia de credencial nao vira arquivo em troca de uma contagem de linhas.',
  },
  {
    model: 'FiscalNumberVoid',
    subject: 'EMPLOYEE',
    fields: ['cnpj', 'reason', 'requestedBy', 'statusMessage'],
    retentionKey: 'fiscal-number-void',
    note: 'Autoria, justificativa livre e mensagem do desfecho podem identificar pessoas. A inutilizacao e prova fiscal; preservar no encerramento acompanha a politica existente do documento fiscal, sem copiar credenciais ou certificado.',
  },
  {
    model: 'FiscalDocument',
    subject: 'CUSTOMER',
    fields: ['recipientTaxId'],
    retentionKey: 'fiscal-document',
    note: 'Art. 7 II e art. 16 I (obrigacao legal) — nota fiscal, passo F2, 16/10/2026. O CPF/CNPJ que o consumidor pediu na NFC-e e parte do documento fiscal autorizado pela SEFAZ e do XML guardado no armazenamento privado: 1.825 dias, ARCHIVE_ONLY, como o razao comercial (CTN art. 173; prazo ainda hipotese ate a validacao juridica). Nao e redigido no encerramento da conta nem por pedido do titular: alterar a nota danificaria prova fiscal (tenant-offboarding-plan.ts, PRESERVE). A tela mostra o numero mascarado (fiscal-document.view.ts); a tentativa e o diario nao copiam o CPF.',
  },
  {
    model: 'FiscalConfigurationRevision',
    subject: 'EMPLOYEE',
    fields: ['content'],
    retentionKey: 'fiscal-configuration-revision',
    note: 'Cadastro historico do emitente pode identificar pessoa fisica. Prova fiscal privada preservada, sem credenciais ou certificado.',
  },
  {
    model: 'FiscalConfigurationActivation',
    subject: 'EMPLOYEE',
    fields: ['actorId', 'reason'],
    retentionKey: 'fiscal-configuration-activation',
    note: 'Autoria e motivo da alteracao fiscal acompanham a revisao pelo prazo fiscal existente.',
  },
  {
    model: 'FiscalCalculationRevision',
    subject: 'CUSTOMER',
    fields: ['content', 'actorId'],
    retentionKey: 'fiscal-calculation-revision',
    note: 'Fatos fiscais e payload contêm CPF, nome e endereco quando exigidos. Acesso interno restrito, nunca listagens, com a mesma guarda do XML fiscal privado.',
  },
  {
    model: 'FiscalEmissionDispatch',
    subject: 'CUSTOMER',
    fields: ['requestBody'],
    retentionKey: 'fiscal-emission-dispatch',
    note: 'Corpo fiscal exato contem identificacao do destinatario. Preservado como evidencia privada da NFC-e, sem credenciais; nao exposto em listagens ou eventos.',
  },
] as const;

/** Projecoes sao derivadas e administradas por rebuild, nao por retencao. */
export const REBUILDABLE_PROJECTION_MODELS = [
  'ProjectionCheckpoint',
  'ProjectionEventApplication',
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
  assertScopeHomogeneity(RETENTION_RESOURCES);
  assertPersonalDataInventory(PERSONAL_DATA_MODELS, RETENTION_RESOURCES);
}

/** Escopo efetivo: ausente significa `TENANT`. */
export function resourceScope(
  resource: Pick<RetentionResourcePolicy, 'scope'>,
): RetentionScopeKind {
  return resource.scope ?? 'TENANT';
}

/**
 * UMA CLASSE, UM ESCOPO — 30/08/2026.
 *
 * `purge()` recebe (tenant, classe) e o relogio a chama uma vez por conta. Um
 * recurso `GLOBAL` dentro de uma classe de tenant seria apagado na PRIMEIRA
 * conta da ordem alfabetica e devolveria zero em todas as outras: uma purga
 * que declara agir no escopo de um cliente enquanto apaga dado que nao e dele,
 * com o relatorio daquele cliente creditando linhas que nunca foram suas.
 *
 * Recusar a mistura aqui, no boot, e o que impede isso de ser descoberto
 * depois — e "depois", numa purga, significa que o dado ja foi.
 *
 * Exportada com a lista por parametro pelo mesmo motivo de
 * `assertPersonalDataInventory`: e como o teste prova a recusa sem reescrever
 * a regra do lado dele.
 */
export function assertScopeHomogeneity(
  resources: readonly RetentionResourcePolicy[],
): void {
  const scopeByClass = new Map<RetentionDataClass, RetentionScopeKind>();
  for (const resource of resources) {
    const scope = resourceScope(resource);
    if (scope === 'GLOBAL' && resource.branchScoped !== undefined) {
      throw new Error(
        `Global retention resource ${resource.key} cannot declare branchScoped: it has no branch to scope`,
      );
    }
    const known = scopeByClass.get(resource.dataClass);
    if (known === undefined) {
      scopeByClass.set(resource.dataClass, scope);
      continue;
    }
    if (known !== scope) {
      throw new Error(
        `Retention data class ${resource.dataClass} mixes ${known} and ${scope} scopes; a class is swept either per tenant or once for the platform, never both`,
      );
    }
  }
}

/** As classes cujo escopo e a plataforma inteira, e nao uma conta. */
export function globalDataClasses(): RetentionDataClass[] {
  return RETENTION_DATA_CLASSES.filter((dataClass) => {
    const resources = resourcesForClass(dataClass);
    return (
      resources.length > 0 &&
      resources.every((resource) => resourceScope(resource) === 'GLOBAL')
    );
  });
}

/**
 * O inventario nao pode apontar para um prazo que nao existe.
 *
 * Sem esta checagem, renomear a chave de um recurso deixaria a declaracao de
 * dado pessoal apontando para o vazio — e o inventario continuaria dizendo
 * "coberto" para uma tabela que voltou a nao ter prazo nenhum.
 *
 * Recebe as duas listas por parametro, e nao as constantes — 30/08/2026. E a
 * unica forma de o teste provar que a regra REPROVA sem reescrever a regra do
 * lado dele: uma segunda implementacao no teste divergiria em silencio, que e
 * exatamente o defeito que esta checagem existe para impedir. Mesmo desenho de
 * `assertOffboardingPlan`.
 */
export function assertPersonalDataInventory(
  models: readonly PersonalDataModelDeclaration[],
  resources: readonly RetentionResourcePolicy[],
): void {
  const resourceKeys = new Set(resources.map((resource) => resource.key));
  const byKey = new Map(
    resources.map((resource) => [resource.key, resource] as const),
  );
  const seen = new Set<string>();
  for (const declaration of models) {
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
    /*
     * "Sem prazo proprio" precisa dizer QUAL — 30/08/2026.
     *
     * Uma cobertura por cascata escrita so na prosa envelhece calada: o
     * recurso que cobre pode ser renomeado, ou trocar de disposicao, e a
     * declaracao continuaria afirmando que a linha morre no prazo de alguem.
     */
    if (declaration.coveredByResourceKey !== undefined) {
      if (declaration.retentionKey !== null) {
        throw new Error(
          `Personal data model ${declaration.model} declares both its own retention key and a covering resource`,
        );
      }
      if (!resourceKeys.has(declaration.coveredByResourceKey)) {
        throw new Error(
          `Personal data model ${declaration.model} claims coverage by unknown retention key ${declaration.coveredByResourceKey}`,
        );
      }
      const covering = byKey.get(declaration.coveredByResourceKey);
      if (covering?.model === declaration.model) {
        throw new Error(
          `Personal data model ${declaration.model} cannot be covered by its own retention key`,
        );
      }
      /*
       * Cobertura por cascata so existe se a purga do coberto REALMENTE
       * acontecer. Um recurso ARCHIVE_ONLY nunca apaga linha nenhuma, entao
       * apontar para ele seria declarar uma morte que nao vem.
       */
      if (covering?.disposition !== 'DELETE') {
        throw new Error(
          `Personal data model ${declaration.model} claims cascade coverage from ${declaration.coveredByResourceKey}, which never deletes`,
        );
      }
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

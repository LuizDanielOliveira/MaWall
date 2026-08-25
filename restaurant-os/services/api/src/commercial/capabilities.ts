/**
 * O CATALOGO CANONICO DE CAPACIDADES CONTRATUAIS.
 *
 * POR QUE ISTO EXISTE. Ate 25/08/2026 as capacidades eram strings soltas,
 * digitadas em cada chamador: `resolve(tenantId, 'branches.max')`. O
 * `EntitlementsService` resolve capacidade desconhecida como DESLIGADA — que e
 * o lado seguro — mas isso significa que um erro de digitacao (`branch.max`,
 * `feature.deliverry`) apaga um recurso do cliente em silencio, sem erro de
 * compilacao, sem log, sem teste vermelho. O sintoma chega como "sumiu o
 * delivery da conta do fulano", semanas depois.
 *
 * Aqui a chave vira TIPO. Um erro de digitacao passa a ser erro de compilacao.
 *
 * REGRA DE OURO DESTE ARQUIVO: acrescentar uma chave aqui NAO da o recurso a
 * ninguem. A chave so vale quando existir uma linha de `PlanEntitlement` para
 * ela, e isso e migracao — decisao comercial versionada, nao constante em
 * codigo. Este arquivo declara o VOCABULARIO; o banco declara o CONTRATO.
 */

/**
 * O PRODUTO PRINCIPAL, e a chave que faltava.
 *
 * Ate 25/08/2026 nenhuma das 20 chaves semeadas cobria PDV, pedido ou conta —
 * e nenhum servico de `orders/`, `bills/` ou `cash-registers/` consultava o
 * `EntitlementsService`. A consequencia era exata e grave: **um trial vencido
 * nao fechava o PDV**. Ele fechava integracoes, IA e webhooks, e o restaurante
 * seguia vendendo para sempre de graca. "Assinatura" era um conceito que nao
 * segurava o produto.
 *
 * `pos.core` e o portao do que o restaurante realmente compra. Ela nasce
 * LIGADA nos tres planos — nao e diferencial comercial, e a linha entre ter
 * contrato e nao ter.
 */
export const POS_CORE = 'pos.core' as const;

export const COMMERCIAL_CAPABILITIES = Object.freeze({
  /** O produto. Ligado em todos os planos; desligado significa sem contrato. */
  POS_CORE: POS_CORE,

  /** Tetos de recurso — checados na CRIACAO, nunca durante atendimento. */
  BRANCHES_MAX: 'branches.max',
  USERS_MAX: 'users.max',
  INTEGRATIONS_CONNECTIONS_MAX: 'integrations.connections.max',
  PARTNER_API_APPLICATIONS_MAX: 'partner_api.applications.max',
  PARTNER_API_CREDENTIALS_MAX: 'partner_api.credentials.max',
  WEBHOOKS_ENDPOINTS_MAX: 'webhooks.endpoints.max',

  /** Franquias mensais — avisam, e por politica NAO derrubam a operacao. */
  AI_REQUESTS_MONTH: 'ai.requests.month',
  AI_RECOMMENDATIONS_MONTHLY: 'ai.recommendations.monthly',
  AI_EXECUTIONS_MONTHLY: 'ai.executions.monthly',
  PARTNER_API_REQUESTS_MONTHLY: 'partner_api.requests.monthly',
  WEBHOOKS_DELIVERIES_MONTHLY: 'webhooks.deliveries.monthly',

  /**
   * Teto de CUSTO da IA, em centavos por dia.
   *
   * Ele nao e franquia comercial e nao aparece na tabela de planos: e a rede de
   * seguranca do dono contra o proprio codigo. A politica comercial de
   * 25/08/2026 diz, com razao e com justica, que "erros e retentativas de IA
   * nao consomem franquia" — e esse e exatamente o cenario em que o custo
   * estoura sem a franquia estourar. Um laco de retentativa gasta dinheiro na
   * conta do provedor sem gastar uma unica acao.
   *
   * Por isso os dois convivem: o cliente enxerga e entende ACOES; o sistema
   * mantem um teto de gasto que uso normal nunca encosta e que um defeito
   * encosta na primeira hora.
   */
  AI_COST_DAILY_CENTS: 'ai.cost.daily.cents',

  /** Modulos. Ligado ou desligado, sem numero. */
  FEATURE_DELIVERY: 'feature.delivery',
  FEATURE_SINAPSE: 'feature.sinapse',
  FEATURE_AUTOPILOT: 'feature.autopilot',
  FEATURE_PUBLIC_API: 'feature.public_api',
  FEATURE_ADVANCED_REPORTS: 'feature.advanced_reports',
  IMPACT_ANALYTICS: 'impact.analytics',
  FISCAL_MIRROR: 'fiscal.mirror',
  ONBOARDING_GUIDED: 'onboarding.guided',
} as const);

export type CommercialCapability =
  (typeof COMMERCIAL_CAPABILITIES)[keyof typeof COMMERCIAL_CAPABILITIES];

/**
 * As capacidades que NUNCA podem recusar durante atendimento.
 *
 * A politica comercial de 25/08/2026 e explicita: "os limites nunca derrubam o
 * restaurante durante atendimento" e "aos 100%, a operacao continua". Isso
 * separa duas coisas que o codigo tratava igual:
 *
 *   - EXPANSAO ADMINISTRATIVA (criar filial, usuario, integracao) PODE recusar.
 *     Ninguem esta com fome esperando; e o estado `LIMITED` da regua de
 *     inadimplencia faz exatamente isso de proposito.
 *   - FLUXO OPERACIONAL (abrir mesa, lancar pedido, fechar conta) NAO pode.
 *     Recusar ali e parar um restaurante cheio por causa de uma fatura.
 *
 * `pos.core` e a unica excecao consciente desta lista: ela nao e um teto, e o
 * portao do contrato. Quando ela fecha, o restaurante ja foi avisado por 30
 * dias e a suspensao ja foi agendada com data e hora.
 */
export const NEVER_BLOCKS_SERVICE: readonly CommercialCapability[] =
  Object.freeze([
    COMMERCIAL_CAPABILITIES.AI_REQUESTS_MONTH,
    COMMERCIAL_CAPABILITIES.AI_RECOMMENDATIONS_MONTHLY,
    COMMERCIAL_CAPABILITIES.AI_EXECUTIONS_MONTHLY,
    COMMERCIAL_CAPABILITIES.PARTNER_API_REQUESTS_MONTHLY,
    COMMERCIAL_CAPABILITIES.WEBHOOKS_DELIVERIES_MONTHLY,
  ]);

import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  DeliveryStatus,
  PaymentChargeStatus,
  Prisma,
  PublicOrderTicketStatus,
  SubscriptionStatus,
  TenantLifecycleStatus,
  UserStatus,
} from '@prisma/client';
import * as argon2 from 'argon2';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { AuditLogService } from '../audit/audit.service';
import { assertSubscriptionTransition } from '../commercial/commercial.types';
import { RETENTION_POLICY_VERSION } from '../data-retention/retention-policy';
import {
  TENANT_ANONYMIZATION_COORDINATE,
  TENANT_ANONYMIZATION_MARKER,
  tenantOffboardingRemainders,
} from '../data-retention/tenant-offboarding-plan';
import { PrismaService } from '../database/prisma.service';
import { TenantContextService } from '../database/tenant-context.service';
import { lockCourierJourney } from '../delivery/courier-journey-lock';
import { pseudonymousOperationalRef } from '../observability/safe-log';
import { RealtimeService } from '../realtime/realtime.service';

/**
 * ================================================================
 * A ESCADA DO ENCERRAMENTO DE UM CLIENTE
 * ================================================================
 *
 * O pedido do dono foi "excluir clientes, inativar tudo". A resposta honesta
 * nao e um botao: sao quatro degraus, com gravidade crescente e
 * reversibilidade decrescente. Cada um faz uma coisa diferente, e chamar todos
 * de "excluir" e a origem de todo estrago possivel aqui.
 *
 *   1. SUSPENDER   porta trancada, nada apagado, volta com um clique.
 *   2. INATIVAR    contrato encerrado, cobranca parada, historico inteiro.
 *   3. ANONIMIZAR  o dado PESSOAL sai; o registro fiscal e financeiro fica.
 *                  TERMINAL.
 *   4. EXCLUIR     nao existe, e nao por falta de codigo. Ver
 *                  `describeTenantDeletionRefusal`.
 *
 * ================================================================
 * POR QUE NAO EXISTE O DEGRAU 4
 * ================================================================
 *
 * 29 modelos apontam para `Tenant` com `onDelete: Restrict` neste schema. O
 * banco RECUSA a remocao, e recusa exatamente nas tabelas onde mora a prova de
 * que dinheiro entrou: fatura, pagamento, evento de cobranca, estorno, evento
 * do event store, chave de idempotencia, run de retencao. Um `tenant.delete()`
 * num cliente real levanta P2003 na primeira delas.
 *
 * Isso NAO e um obstaculo tecnico a ser contornado. E a lei fiscal escrita em
 * chave estrangeira, pela mesma decisao que ja governa a eliminacao individual
 * de um cliente final (`DataSubjectService`): apaga-se o pessoal, preserva-se o
 * fiscal. O degrau 3 e o mais fundo que se pode descer sem destruir prova
 * obrigatoria — e destruir prova obrigatoria nao e um poder que falta ao dono,
 * e um risco que ninguem quer ter.
 *
 * ================================================================
 * A DISCIPLINA DE TODA MUTACAO IRREVERSIVEL AQUI
 * ================================================================
 *
 * Espelhada de `outbox-admin.controller.ts` + `OutboxService.redriveDeadLetter`,
 * que e o padrao ja provado da casa:
 *
 *   permissao        `SuperAdminGuard` no controller
 *   segundo fator    `StepUpGuard` no controller
 *   confirmacao      literal DERIVADA do proprio alvo (id + slug, e a versao da
 *                    politica no degrau 3), comparada em tempo constante
 *   motivo           10 a 500 caracteres, obrigatorio, gravado
 *   auditoria        ANTES da mutacao, na MESMA transacao
 *   escrita          condicional, reafirmando o estado esperado; `count !== 1`
 *                    aborta em vez de reportar sucesso
 *   limite           `@Throttle` por rota
 *
 * ================================================================
 * NADA EM SILENCIO
 * ================================================================
 *
 * Encerrar um cliente afeta gente que esta trabalhando agora. Caixa ABERTO e
 * atendimento em curso RECUSAM o comando por padrao: dinheiro contado por
 * ninguem numa gaveta que ninguem mais consegue fechar e a pior heranca
 * possivel, e cair no meio de um pedido nao e encerramento, e acidente.
 *
 * `force` existe apenas no degrau 1, que nao destroi nada e volta com um
 * clique — e mesmo ali ele nao ignora: ele REGISTRA na auditoria quantos
 * caixas e quantos atendimentos ficaram abertos, para que o numero da gaveta
 * seja reconstituivel depois. Nos degraus 2 e 3 nao ha `force`.
 *
 * ================================================================
 * O DINHEIRO EM VOO: DOIS NUMEROS QUE AVISAM E NAO RECUSAM
 * ================================================================
 *
 * `liveWork` contava DOIS trabalhos vivos — caixa aberto e mesa aberta — e
 * nenhum deles enxerga dinheiro de CONSUMIDOR ja capturado. Dava para suspender
 * uma conta com um pedido do link JA PAGO esperando a loja olhar, ou com uma
 * entrega paga na rua, e o dono recebia "sucesso" sem nunca saber. O dinheiro
 * nao se perdia; a INFORMACAO se perdia.
 *
 * SAO DOIS EIXOS, E ELES NAO SAO SOMADOS. Ver o porque logo abaixo.
 *
 * OS DOIS AVISAM, NENHUM RECUSA — e a assimetria em relacao aos outros dois e
 * medida, nao estilistica:
 *
 *   caixa aberto        NAO TEM REDE. Quem fecharia a gaveta e exatamente quem
 *                       a suspensao tranca para fora; nenhum processo do
 *                       sistema fecha caixa sozinho. A heranca e permanente,
 *                       entao recusa.
 *   mesa aberta         mesma coisa: so gente fecha conta de mesa.
 *   ticket pago do link TEM REDE, e ela e imune a suspensao. `expiresAt` vence
 *                       o ticket em horas; `PublicOrderExpiryService.expireDue`
 *                       varre TODOS os tenants sem olhar `lifecycleStatus`,
 *                       transiciona para `EXPIRED` e abre a devolucao por
 *                       `RefundIntentService.createForPublicOrderWithin`; e
 *                       `RefundIntentService.processDue` reivindica as
 *                       intencoes globalmente, sob escopo de sistema. Nenhum
 *                       dos tres precisa de sessao humana da conta cortada.
 *   entrega paga na rua NAO TEM REDE NENHUMA — e este numero e o unico aviso
 *                       que existe. Nenhum job escreve `DeliveryOrder`: a busca
 *                       por escritores fora de `delivery/` devolve leitores
 *                       (relatorios, alertas, retencao, IA) e nada que
 *                       transicione estado. `promisedDeadlineAt` mede
 *                       pontualidade, nao vence nada.
 *
 * ENTAO POR QUE A ENTREGA TAMBEM SO AVISA, se ela nao tem rede? Porque a
 * recusa aqui nao seria temporaria como a do caixa — seria PERMANENTE, e o
 * proprio schema prova. O comentario de `DeliveryOrder.cancelledAt` registra
 * que `DeliveryStatus.CANCELLED` passou a existencia inteira sem UM escritor
 * em `src`, e que por isso corrida de cliente que desistiu "ficava presa em
 * PENDING/ASSIGNED (…) para sempre". Uma conta com uma dessas linhas velhas e
 * uma conta que NUNCA mais poderia ser encerrada — e o degrau 2 nao tem
 * `force` para destravar. Caixa aberto se fecha; linha orfa de 2026 nao.
 *
 * E vale tambem o argumento do outro eixo, que ja esta escrito do outro lado:
 * `store-account-gate.ts` fecha COMECAR trabalho novo (pedido e cotacao) e
 * deixa de pe o acompanhamento e o cancelamento do cliente, com a frase "nao
 * fecha o que ja esta em curso". Recusar aqui contradiria aquele arquivo — e
 * um restaurante com entrega tem pedido em voo a noite inteira, entao a recusa
 * entregaria ao cliente uma forma de so poder ser cortado com a loja vazia.
 * Exatamente a hora em que ninguem precisa corta-lo.
 *
 * ================================================================
 * POR QUE DOIS NUMEROS E NAO A SOMA
 * ================================================================
 *
 * Os dois conjuntos sao DISJUNTOS por construcao: o ticket sai do primeiro
 * eixo no instante em que e aceito (deixa de ser `PENDING_REVIEW`) e so entao
 * vira `Order` + `Bill` + `DeliveryOrder`, que e o segundo. Somar nao contaria
 * nada duas vezes — e mesmo assim seria errado, porque os dois numeros pedem
 * COISAS DIFERENTES de quem le:
 *
 *   ticket pago pendente  o dono pode cortar e ir dormir. A rede devolve o
 *                         dinheiro sozinha dentro do prazo do ticket.
 *   entrega paga em voo   o dono precisa AGIR ANTES: concluir ou cancelar a
 *                         entrega enquanto ainda existe gente com acesso. Corte
 *                         primeiro e a linha congela paga, sem estorno
 *                         automatico e sem ninguem que possa mexer nela.
 *
 * Um numero unico diria "5 pedidos em voo" e esconderia qual metade e a que
 * depende dele. O dono nao saberia onde olhar — e e justamente onde olhar que
 * o aviso existe para dizer.
 *
 * ENTAO O AVISO PRECISA CHEGAR, e chega pelos tres lugares que ja existiam:
 * `warnedBy` na previa (a lista irma de `blockedBy`, mesma forma),
 * `paidPublicOrderTickets` e `paidDeliveriesInFlight` na resposta do proprio
 * degrau, e as mesmas contagens na metadata da auditoria — ao lado dos outros
 * numeros, pelo mesmo motivo deles: para ser reconstituivel depois.
 */

/** Marcador de senha inutilizavel, com formato argon2 VALIDO. */
let anonymizedPasswordHash: Promise<string> | null = null;
function neutralizedPasswordHash(): Promise<string> {
  /*
   * Precisa ser um hash argon2 de verdade, e nao a string "anonimizado".
   * `AuthService.login` chama `argon2.verify(user.passwordHash, password)` SEM
   * `.catch` (auth.service.ts): um hash malformado transformaria a tentativa de
   * login de uma conta anonimizada em erro 500 em vez de credencial invalida —
   * um canal lateral que denuncia a anonimizacao para quem so chutou a senha.
   * Mesma receita do `decoyHash` que ja existe la.
   */
  anonymizedPasswordHash ??= argon2.hash(randomBytes(32).toString('hex'));
  return anonymizedPasswordHash;
}

export type TenantLifecycleAction =
  'SUSPEND' | 'RESUME' | 'DEACTIVATE' | 'ANONYMIZE';

const CONFIRMATION_VERBS: Record<TenantLifecycleAction, string> = {
  SUSPEND: 'SUSPENDER',
  RESUME: 'REATIVAR',
  DEACTIVATE: 'ENCERRAR',
  ANONYMIZE: 'ANONIMIZAR',
};

/**
 * A confirmacao que a tela pede ao operador.
 *
 * DERIVADA do alvo, e nao um "sim" generico: quem digita precisa estar olhando
 * para a conta certa. O degrau 3 carrega tambem a VERSAO DA POLITICA de
 * retencao — uma anonimizacao confirmada contra uma fronteira de preservacao
 * que ja mudou nao pode ser executada contra a fronteira nova.
 */
export function tenantLifecycleConfirmation(
  action: TenantLifecycleAction,
  tenant: { id: string; slug: string },
): string {
  const parts = [CONFIRMATION_VERBS[action]];
  if (action === 'ANONYMIZE') parts.push(RETENTION_POLICY_VERSION);
  parts.push(tenant.id, tenant.slug);
  return parts.join('|');
}

/**
 * OS 29 MODELOS QUE O BANCO SE RECUSA A DEIXAR APAGAR.
 *
 * Esta lista nao e decorativa: e a resposta que a tela mostra quando alguem
 * procura o botao "excluir". Ela e conferida contra o schema no gate de
 * contrato de isolamento; se um `Restrict` virar `Cascade`, a divergencia
 * aparece aqui antes de aparecer em producao como uma exclusao que funcionou.
 */
const TENANT_DELETE_RESTRICTED_MODELS = [
  'AiInterventionExposure',
  'ApiCredential',
  'BillingEventReceipt',
  'BillingInvoice',
  'BillingPayment',
  'DataRetentionHold',
  'DataRetentionRun',
  // O recibo da corrida, revisao a revisao (Entregas V3 6.1): evidencia de
  // dinheiro recebido na porta, so de acrescimo.
  'DeliveryRunReceiptRevision',
  'EventStoreEntry',
  'IdempotencyKey',
  'ImpactMetricRollup',
  'InboxMessage',
  'IntegrationConnection',
  'KafkaInboxAttempt',
  'OnboardingRun',
  'OutboxEvent',
  'PartnerApplication',
  'PaymentProviderAccount',
  'PaymentTerminal',
  'RefundIntent',
  'SaasBillingCustomer',
  'SubscriptionOverride',
  'TenantFeatureFlagEvent',
  'TenantSubscription',
  'UsageBucket',
  'UsageEvent',
  'UsageReservation',
  'WebhookDelivery',
  'WebhookEndpoint',
] as const;

export type TenantDeletionRefusal = {
  code: 'TENANT_DELETE_REFUSED';
  message: string;
  restrictedModels: readonly string[];
  closestAvailableStep: TenantLifecycleAction;
};

export function describeTenantDeletionRefusal(): TenantDeletionRefusal {
  return {
    code: 'TENANT_DELETE_REFUSED',
    message:
      'A exclusao total de um cliente nao existe neste sistema. Vinte e nove tabelas apontam para a conta com recusa de remocao no proprio banco, e sao exatamente as que guardam fatura, pagamento, estorno e trilha de evento — a prova fiscal que a lei obriga a manter. O degrau mais fundo disponivel e a anonimizacao: o dado pessoal e eliminado e o registro financeiro permanece.',
    restrictedModels: TENANT_DELETE_RESTRICTED_MODELS,
    closestAvailableStep: 'ANONYMIZE',
  };
}

export type TenantLifecycleCommand = {
  tenantId: string;
  actorEmail: string;
  actorUserId: string;
  confirmation: string;
  reason: string;
  /**
   * Somente no degrau 1. Corta com caixa aberto ou atendimento em curso,
   * registrando na auditoria quantos ficaram abertos.
   */
  force?: boolean;
};

export type TenantLifecycleResult = {
  tenantId: string;
  lifecycleStatus: TenantLifecycleStatus;
  changedAt: string;
  changedBy: string;
  reason: string;
  /** true = a conta ja estava neste degrau; nada foi escrito. */
  alreadyAtStep: boolean;
  lockedUsers: number;
  revokedSessions: number;
  cancelledSubscriptions: number;
  /** Volta do degrau 2: a cobranca NAO ressuscita sozinha. */
  subscriptionRestored: boolean;
  openCashRegisters: number;
  openTableSessions: number;
  /**
   * Pedidos do link PAGOS que a loja ainda nao converteu em pedido, no instante
   * do corte. Nao impede o degrau (ver a doutrina no topo); esta aqui para que
   * quem apertou o botao leia o numero na propria resposta.
   */
  paidPublicOrderTickets: number;
  /**
   * Entregas PAGAS que ainda nao foram entregues nem canceladas, no instante do
   * corte. Tambem nao impede o degrau — e, ao contrario do numero acima, e o
   * unico aviso que existe para elas.
   */
  paidDeliveriesInFlight: number;
  nextStep: string | null;
};

/**
 * O TRABALHO VIVO DE UMA CONTA, nos quatro numeros que decidem o degrau.
 *
 * Alias e nao quatro formas inline repetidas: `liveWork` produz, e
 * `liveWorkBlockers`, `liveWorkWarnings`, `assertNoLiveWork` e `applyStep`
 * consomem. Com a forma escrita quatro vezes, acrescentar um trabalho vivo novo
 * significa lembrar de quatro lugares — e esquecer um deles compila.
 */
export type TenantLiveWork = {
  openCashRegisters: number;
  openTableSessions: number;
  paidPublicOrderTickets: number;
  paidDeliveriesInFlight: number;
};

export type TenantAnonymizationRemainder = {
  model: string;
  disposition: 'PRESERVE' | 'OUT_OF_TENANT_SCOPE';
  fields: readonly string[];
  reason: string;
};

export type TenantAnonymizationReport = {
  tenantId: string;
  anonymizedAt: string;
  policyVersion: string;
  affectedRows: Record<string, number>;
  remainders: readonly TenantAnonymizationRemainder[];
  deletionRefusal: TenantDeletionRefusal;
};

/*
 * ===================================================================
 * AS REDACOES, COLUNA POR COLUNA
 * ===================================================================
 *
 * Escritas como constantes tipadas de propósito, e nao inline dentro da
 * transacao. Duas razoes:
 *
 *   1. `satisfies Prisma.<Model>UpdateManyMutationInput` faz o COMPILADOR
 *      conferir que a coluna existe e aceita o valor. Uma coluna renomeada no
 *      schema quebra a build, e nao a anonimizacao em producao.
 *   2. `Object.keys` destas constantes e comparado, no teste, contra o plano
 *      declarado em `tenant-offboarding-plan.ts`. Declaracao e execucao nao
 *      podem divergir em silencio.
 */

const M = TENANT_ANONYMIZATION_MARKER;
const COORD = TENANT_ANONYMIZATION_COORDINATE;

const REDACT_CUSTOMER = {
  name: M,
  phone: null,
  email: null,
  birthDate: null,
  preferences: Prisma.DbNull,
} satisfies Prisma.CustomerUpdateManyMutationInput;

const REDACT_PUBLIC_ORDER_TICKET = {
  customerName: M,
  customerPhone: M,
  customerNote: null,
  fiscalRecipientTaxId: null,
  addressLabel: null,
  addressStreet: null,
  addressNumber: null,
  addressComplement: null,
  addressDistrict: null,
  addressCity: null,
  addressState: null,
  addressPostalCode: null,
  addressReference: null,
  latitude: null,
  longitude: null,
  // "vou pagar com nota de 100": texto LIVRE que o cliente escreveu. Entrou em
  // 02/09/2026 pela varredura de schema — a coluna estava no mesmo ticket cujo
  // nome, telefone e endereco inteiro ja saiam, e ficava.
  paymentIntentNote: null,
  sourceIpHash: M,
} satisfies Prisma.PublicOrderTicketUpdateManyMutationInput;

const REDACT_DELIVERY_ORDER = {
  customerName: M,
  phone: null,
  addressLine: M,
  neighborhood: null,
  latitude: COORD,
  longitude: COORD,
  arrivedLatitude: null,
  arrivedLongitude: null,
  routeGeometry: Prisma.DbNull,
  // A VOLTA TAMBEM E UM MAPA DA CASA (19/09/2026). `returnGeometry` guarda o
  // tracado ultima parada -> filial, e ele COMECA na porta do cliente: apagar
  // a ida e deixar a volta seria anonimizar metade do caminho. `Prisma.DbNull`
  // como o vizinho — coluna Json nao aceita `null` de JS aqui.
  returnGeometry: Prisma.DbNull,
  // A coordenada da casa no momento em que a perna foi medida (Entregas V3
  // 5.2): a mesma casa de `latitude`/`longitude`, redigida junto.
  legTargetLatitude: null,
  legTargetLongitude: null,
  // "entregue ao porteiro Joao": a prova de entrega em texto livre nomeia quem
  // recebeu — as vezes um terceiro que nunca comprou nada. Mesma varredura de
  // 02/09/2026.
  deliveryProofNote: null,
  // Ajustes do pedido (11/11/2026): o motivo escrito e quem aprovou a taxa.
  feeOverrideNote: null,
  feeApprovedByName: M,
} satisfies Prisma.DeliveryOrderUpdateManyMutationInput;

/*
 * A OCORRENCIA DA ENTREGA (Entregas V3 4.4) fica — ela explica a volta da
 * mercadoria e o conflito de pagamento que o razao registrou —, e o texto
 * livre sai. Duas escritas porque a CHECK da instrucao exige texto quando ha
 * instrucao registrada: a nota vira nula em todas; a instrucao vira marcador so
 * onde havia instrucao.
 */
const REDACT_DELIVERY_INCIDENT_NOTE = {
  note: null,
} satisfies Prisma.DeliveryIncidentUpdateManyMutationInput;

const REDACT_DELIVERY_INCIDENT_INSTRUCTION = {
  instruction: M,
} satisfies Prisma.DeliveryIncidentUpdateManyMutationInput;

const REDACT_DELIVERY_INCIDENT_ENTRY = {
  body: null,
} satisfies Prisma.DeliveryIncidentEntryUpdateManyMutationInput;

const REDACT_RESERVATION = {
  name: M,
  phone: null,
  notes: null,
} satisfies Prisma.ReservationUpdateManyMutationInput;

const REDACT_WAITLIST = {
  name: M,
  phone: null,
  notes: null,
} satisfies Prisma.WaitlistEntryUpdateManyMutationInput;

const REDACT_ORDER = {
  customerName: null,
  customerPhone: null,
  /*
   * `fulfillmentNote` ENTROU EM 02/09/2026 (achado LGPD-04).
   *
   * A coluna recebe o `addressLabel` do ticket no aceite do link publico e a
   * rua, o complemento e o ponto de referencia no canal de marketplace. Ela
   * ficava de fora enquanto as duas vizinhas saiam: uma conta ENCERRADA
   * continuava carregando o endereco de porta de quem pediu, dentro da mesma
   * linha cujo nome e telefone tinham acabado de ser apagados.
   */
  fulfillmentNote: null,
  // Ajustes do pedido (11/11/2026): o motivo escrito e quem aprovou.
  discountNote: null,
  discountApprovedByName: M,
} satisfies Prisma.OrderUpdateManyMutationInput;

/** Ajustes do pedido (11/11/2026): motivo escrito e nomes copiados. */
const REDACT_BILL = {
  discountNote: null,
  discountApprovedByName: M,
  serviceNote: null,
  serviceApprovedByName: M,
} satisfies Prisma.BillUpdateManyMutationInput;

const REDACT_APPROVAL_GRANT = {
  approverName: M,
} satisfies Prisma.ApprovalGrantUpdateManyMutationInput;

const REDACT_COUPON_REDEMPTION = {
  customerPhone: M,
} satisfies Prisma.CouponRedemptionUpdateManyMutationInput;

const REDACT_CHANNEL_ORDER_LINK = {
  customerPhoneLocalizer: null,
  customerDocument: null,
  courierName: null,
  courierPhotoUrl: null,
} satisfies Prisma.ChannelOrderLinkUpdateManyMutationInput;

const REDACT_CHANNEL_DRIVER_REQUEST = {
  addressStreet: null,
  addressNumber: null,
  addressComplement: null,
  addressDistrict: null,
  addressCity: null,
  addressState: null,
  addressPostalCode: null,
  customerPhone: null,
} satisfies Prisma.ChannelDriverRequestUpdateManyMutationInput;

const REDACT_CHANNEL_REVIEW = {
  customerName: null,
} satisfies Prisma.ChannelReviewUpdateManyMutationInput;

const REDACT_COURIER = {
  name: M,
  phone: null,
  document: null,
  plate: null,
} satisfies Prisma.CourierUpdateManyMutationInput;

const REDACT_PROVISION_ATTEMPT = {
  ownerEmail: M,
  tenantName: M,
} satisfies Prisma.ProvisionAttemptUpdateManyMutationInput;

const REDACT_EMAIL_DELIVERY_ATTEMPT = {
  recipient: M,
} satisfies Prisma.EmailDeliveryAttemptUpdateManyMutationInput;

/**
 * As colunas que a redacao de `User` toca, declaradas a mao porque ela e a
 * unica que roda em SQL cru — `email` e unico GLOBALMENTE, e um marcador
 * repetido colidiria no segundo usuario da conta.
 */
export const USER_ANONYMIZATION_FIELDS = ['name', 'email'] as const;

/** O que cada passo da anonimizacao escreve. Comparado ao plano no teste. */
export const TENANT_ANONYMIZATION_COLUMNS: Record<string, readonly string[]> = {
  Customer: Object.keys(REDACT_CUSTOMER),
  CustomerNote: ['note', 'createdBy'],
  AiChatAttachment: ['extraction'],
  AiRestaurantMemory: ['texto', 'createdByUserId'],
  PublicOrderTicket: Object.keys(REDACT_PUBLIC_ORDER_TICKET),
  DeliveryOrder: Object.keys(REDACT_DELIVERY_ORDER),
  DeliveryIncident: [
    ...Object.keys(REDACT_DELIVERY_INCIDENT_NOTE),
    ...Object.keys(REDACT_DELIVERY_INCIDENT_INSTRUCTION),
  ],
  DeliveryIncidentEntry: Object.keys(REDACT_DELIVERY_INCIDENT_ENTRY),
  DeliveryProofPhoto: ['bytes', 'latitude', 'longitude'],
  CourierRunToken: ['lastLatitude', 'lastLongitude', 'tokenHash'],
  CourierDeliveryTrace: ['outbound', 'returning'],
  DeliveryRunPlanRevision: ['startPoint', 'legs', 'reasonNote'],
  Reservation: Object.keys(REDACT_RESERVATION),
  WaitlistEntry: Object.keys(REDACT_WAITLIST),
  Order: Object.keys(REDACT_ORDER),
  Bill: Object.keys(REDACT_BILL),
  ApprovalGrant: Object.keys(REDACT_APPROVAL_GRANT),
  CouponRedemption: Object.keys(REDACT_COUPON_REDEMPTION),
  ChannelOrderLink: Object.keys(REDACT_CHANNEL_ORDER_LINK),
  ChannelDriverRequest: Object.keys(REDACT_CHANNEL_DRIVER_REQUEST),
  ChannelReview: Object.keys(REDACT_CHANNEL_REVIEW),
  Courier: Object.keys(REDACT_COURIER),
  User: [...USER_ANONYMIZATION_FIELDS],
  ProvisionAttempt: Object.keys(REDACT_PROVISION_ATTEMPT),
  EmailDeliveryAttempt: Object.keys(REDACT_EMAIL_DELIVERY_ATTEMPT),
  // Loja App v5 (29/09/2026): a conta do cliente da loja publica. O telefone
  // e redigido em SQL cru, como o e-mail do User — (tenantId, phoneE164) e
  // unico, e um marcador repetido colidiria no segundo cliente.
  StoreCustomerAccount: ['phoneE164', 'name', 'recoveryEmail', 'passwordHash'],
  StoreCustomerBranchContact: ['accountId', 'customerId'],
  StoreCustomerOtp: ['phoneE164', 'sourceIpHash'],
  StoreCustomerAddress: [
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
  StoreOrderReview: ['comment'],
};

const MIN_REASON = 10;
const MAX_REASON = 500;

@Injectable()
export class TenantLifecycleService {
  private readonly logger = new Logger(TenantLifecycleService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly auditLogService: AuditLogService,
    private readonly tenantContext: TenantContextService,
    private readonly realtime: RealtimeService,
    private readonly clock: () => Date = () => new Date(),
    /*
     * So a chave do pseudonimo da trilha (`identityRef`, no fim da classe).
     * Vem DEPOIS do relogio e com valor padrao para nao mexer na ordem que os
     * specs ja usam; a fabrica de `tenants.module.ts` passa o ConfigService
     * real, porque um `new ConfigService()` de ultimo recurso funcionaria por
     * acidente (ele le `process.env`) e esconderia a dependencia justamente no
     * caminho de producao.
     */
    private readonly config: ConfigService = new ConfigService(),
  ) {}

  /**
   * O E-MAIL DO OPERADOR, GUARDADO SEM SER GUARDADO.
   *
   * Os quatro degraus gravam `metadata.by` — e `by` nao diz o que carrega. A
   * rede de redacao de `AuditLog` decide por nome de campo, e nesta mesma
   * trilha `courier.status_changed` grava `{ from, to }` com um status dentro:
   * a regra que pegasse um redigiria o outro. Quem sabe o que a variavel
   * contem e quem escreve a linha.
   *
   * A forma e copiada de `auth/**` (`auth.service.ts`, `identity-action.service.ts`,
   * `mfa.service.ts` tem este mesmo metodo), e nao inventada aqui: `actorEmailRef`
   * ja e o nome que a rede de redacao reconhece como pseudonimo pronto, e um
   * segundo mecanismo faria a trilha de autenticacao e a de ciclo de vida
   * deixarem de casar sobre a mesma pessoa.
   *
   * O pseudonimo e DETERMINISTICO com a chave configurada, e em producao a
   * chave e obrigatoria (`production-deploy-preflight.ts` recusa o deploy sem
   * `LOG_PSEUDONYM_KEY`). E por isso que "quem trancou esta conta?" continua
   * tendo resposta cinco anos depois.
   */
  private identityRef(value: string) {
    return pseudonymousOperationalRef(
      value,
      this.config.get<string>('LOG_PSEUDONYM_KEY'),
    );
  }

  // =================================================================
  // DEGRAU 1 — SUSPENDER
  // =================================================================

  async suspend(input: TenantLifecycleCommand): Promise<TenantLifecycleResult> {
    const { tenant, reason } = await this.prepare(input, 'SUSPEND');

    if (tenant.lifecycleStatus === TenantLifecycleStatus.SUSPENDED) {
      return this.unchanged(tenant, reason, input.actorEmail);
    }
    this.assertNotTerminal(tenant);

    const live = await this.liveWork(tenant.id);
    if (!input.force) this.assertNoLiveWork(live);

    return this.applyStep({
      tenant,
      reason,
      actor: input,
      from: tenant.lifecycleStatus,
      to: TenantLifecycleStatus.SUSPENDED,
      action: 'platform.tenant_suspended',
      live,
      forced: Boolean(input.force),
      cancelSubscriptions: false,
      nextStep:
        'A conta esta trancada e nada foi apagado. Reative quando quiser, ou desca para o encerramento do contrato.',
    });
  }

  // =================================================================
  // DEGRAU 2 — INATIVAR (encerrar o contrato)
  // =================================================================

  async deactivate(
    input: TenantLifecycleCommand,
  ): Promise<TenantLifecycleResult> {
    const { tenant, reason } = await this.prepare(input, 'DEACTIVATE');

    if (tenant.lifecycleStatus === TenantLifecycleStatus.INACTIVE) {
      return this.unchanged(tenant, reason, input.actorEmail);
    }
    this.assertNotTerminal(tenant);

    const live = await this.liveWork(tenant.id);
    /*
     * SEM `force` AQUI. Encerrar contrato com caixa aberto deixaria a conferencia
     * do dia impossivel para sempre: quem fecharia a gaveta ja nao entra mais, e
     * o degrau 2 nao volta com um clique. Quem precisa cortar AGORA suspende
     * (degrau 1, que aceita `force`) e encerra depois de fechar o caixa.
     */
    this.assertNoLiveWork(live);

    return this.applyStep({
      tenant,
      reason,
      actor: input,
      from: tenant.lifecycleStatus,
      to: TenantLifecycleStatus.INACTIVE,
      action: 'platform.tenant_deactivated',
      live,
      forced: false,
      cancelSubscriptions: true,
      nextStep:
        'Contrato encerrado e cobranca parada. O historico continua inteiro e legivel. O proximo degrau, a anonimizacao, e IRREVERSIVEL.',
    });
  }

  // =================================================================
  // VOLTA — reativar
  // =================================================================

  async resume(input: TenantLifecycleCommand): Promise<TenantLifecycleResult> {
    const { tenant, reason } = await this.prepare(input, 'RESUME');

    if (tenant.lifecycleStatus === TenantLifecycleStatus.ACTIVE) {
      return this.unchanged(tenant, reason, input.actorEmail);
    }
    this.assertNotTerminal(tenant);

    const cameFromInactive =
      tenant.lifecycleStatus === TenantLifecycleStatus.INACTIVE;
    const now = this.clock();

    return this.withinSystemScope('Reativar uma conta trancada', () =>
      this.prisma.$transaction(
        async (tx) => {
          await this.auditLogService.createWithin(tx, {
            tenantId: tenant.id,
            branchId: null,
            userId: input.actorUserId,
            action: 'platform.tenant_resumed',
            entity: 'Tenant',
            entityId: tenant.id,
            before: { lifecycleStatus: tenant.lifecycleStatus },
            after: { lifecycleStatus: TenantLifecycleStatus.ACTIVE },
            metadata: {
              actorEmailRef: this.identityRef(input.actorEmail),
              reason,
            },
          });

          const moved = await tx.tenant.updateMany({
            where: { id: tenant.id, lifecycleStatus: tenant.lifecycleStatus },
            data: {
              lifecycleStatus: TenantLifecycleStatus.ACTIVE,
              lifecycleReason: reason,
              lifecycleChangedAt: now,
              lifecycleChangedBy: input.actorEmail,
            },
          });
          this.assertConditionalWrite(moved.count);

          /*
           * SO QUEM A PLATAFORMA TRANCOU. Sem o filtro por
           * `platformSuspendedAt`, reativar a conta devolveria acesso tambem ao
           * funcionario que o proprio restaurante havia desativado — e ninguem
           * relacionaria "religuei o cliente" com "o demitido voltou a entrar".
           */
          const restored = await tx.user.updateMany({
            where: { tenantId: tenant.id, platformSuspendedAt: { not: null } },
            data: {
              status: UserStatus.ACTIVE,
              platformSuspendedAt: null,
              authVersion: { increment: 1 },
            },
          });

          return {
            tenantId: tenant.id,
            lifecycleStatus: TenantLifecycleStatus.ACTIVE,
            changedAt: now.toISOString(),
            changedBy: input.actorEmail,
            reason,
            alreadyAtStep: false,
            lockedUsers: restored.count,
            revokedSessions: 0,
            cancelledSubscriptions: 0,
            /*
             * A COBRANCA NAO RESSUSCITA SOZINHA — e a resposta precisa dizer.
             * O degrau 2 cancelou a assinatura, e `CANCELLED` e terminal na
             * tabela de transicao do comercial: reabrir cria assinatura NOVA, o
             * que e uma decisao comercial (plano, preco, periodo) que nao cabe
             * neste servico. Devolver `true` aqui seria a tela mentindo do jeito
             * que ja mentiu uma vez: painel dizendo "Ativo" com o cliente ainda
             * trancado do lado de fora.
             */
            subscriptionRestored: false,
            openCashRegisters: 0,
            openTableSessions: 0,
            /*
             * ZERO, e nao a contagem: reativar nao corta ninguem, entao nao ha
             * trabalho vivo em risco para contar. Os tres numeros descrevem o
             * que o comando ATROPELOU — na volta, nada.
             */
            paidPublicOrderTickets: 0,
            paidDeliveriesInFlight: 0,
            nextStep: cameFromInactive
              ? 'Os acessos voltaram, mas a assinatura continua cancelada: crie uma assinatura nova em Comercial para o cliente voltar a operar.'
              : null,
          } satisfies TenantLifecycleResult;
        },
        { maxWait: 10_000, timeout: 20_000 },
      ),
    );
  }

  // =================================================================
  // DEGRAU 3 — ANONIMIZAR (terminal)
  // =================================================================

  async anonymize(
    input: TenantLifecycleCommand,
  ): Promise<TenantAnonymizationReport> {
    const { tenant, reason } = await this.prepare(input, 'ANONYMIZE');

    if (tenant.lifecycleStatus !== TenantLifecycleStatus.INACTIVE) {
      throw new ConflictException({
        code: 'TENANT_ANONYMIZATION_REQUIRES_INACTIVE',
        message:
          'A anonimizacao so pode ser executada sobre uma conta com o contrato ja encerrado. Encerre o contrato primeiro: a escada existe para que este degrau nunca seja o primeiro clique.',
        lifecycleStatus: tenant.lifecycleStatus,
      });
    }

    /*
     * O BLOQUEIO LEGAL VEM ANTES DE TUDO, e e a unica recusa que vem de FORA do
     * sistema. Um juiz determinou a preservacao, e nenhuma confirmacao digitada
     * revoga isso. Mesma ordem de recusas de `DataSubjectService.erase`.
     */
    const holds = await this.prisma.dataRetentionHold.findMany({
      where: { tenantId: tenant.id, releasedAt: null },
      select: {
        id: true,
        reason: true,
        legalReference: true,
        expiresAt: true,
      },
    });
    if (holds.length > 0) {
      // A recusa e AUDITADA: um bloqueio que barra sem deixar rastro vira,
      // meses depois, "pedimos e nada aconteceu" sem uma linha para mostrar.
      await this.auditLogService.create({
        tenantId: tenant.id,
        branchId: null,
        userId: input.actorUserId,
        action: 'platform.tenant_anonymization_blocked_by_legal_hold',
        entity: 'Tenant',
        entityId: tenant.id,
        metadata: {
          actorEmailRef: this.identityRef(input.actorEmail),
          reason,
          policyVersion: RETENTION_POLICY_VERSION,
          holdIds: holds.map((hold) => hold.id),
        },
      });
      throw new ConflictException({
        code: 'TENANT_ANONYMIZATION_BLOCKED_BY_LEGAL_HOLD',
        message:
          'Existe retencao legal ativa nesta conta. A anonimizacao so pode ocorrer depois que ela for liberada.',
        holds,
      });
    }

    const now = this.clock();
    const neutralHash = await neutralizedPasswordHash();

    const report = await this.withinSystemScope(
      'Anonimizar o dado pessoal de uma conta encerrada',
      () =>
        this.prisma.$transaction(
          async (tx) => {
            // Public customer admission takes a shared tenant/branch lock before
            // its account lock. Take the tenant first to drain admission and
            // prevent an already admitted signup from recreating erased data.
            await tx.$queryRaw`SELECT "id" FROM "Tenant" WHERE "id"=${tenant.id} FOR UPDATE`;
            await this.auditLogService.createWithin(tx, {
              tenantId: tenant.id,
              branchId: null,
              userId: input.actorUserId,
              action: 'platform.tenant_anonymized',
              entity: 'Tenant',
              entityId: tenant.id,
              before: { lifecycleStatus: tenant.lifecycleStatus },
              after: { lifecycleStatus: TenantLifecycleStatus.ANONYMIZED },
              /*
               * `metadata` NAO carrega nome, e-mail nem telefone de ninguem.
               * Gravar dado pessoal na trilha de uma ANONIMIZACAO seria a
               * contradicao mais direta possivel — e `AuditLog` e ARCHIVE_ONLY
               * por 1.825 dias.
               *
               * A frase acima ja estava escrita, e mesmo assim `by` carregava
               * o e-mail do operador: o campo nao se parecia com dado pessoal
               * e a rede de redacao decide por nome. E por isso que o ator
               * agora entra por `identityRef`, como em `auth/**`.
               */
              metadata: {
                actorEmailRef: this.identityRef(input.actorEmail),
                reason,
                policyVersion: RETENTION_POLICY_VERSION,
                models: Object.keys(TENANT_ANONYMIZATION_COLUMNS).sort(),
              },
            });

            const affectedRows = await this.executeAnonymization(
              tx,
              tenant.id,
              neutralHash,
              now,
            );

            const moved = await tx.tenant.updateMany({
              where: {
                id: tenant.id,
                lifecycleStatus: TenantLifecycleStatus.INACTIVE,
              },
              data: {
                lifecycleStatus: TenantLifecycleStatus.ANONYMIZED,
                lifecycleReason: reason,
                lifecycleChangedAt: now,
                lifecycleChangedBy: input.actorEmail,
                anonymizedAt: now,
                anonymizedPolicyVersion: RETENTION_POLICY_VERSION,
              },
            });
            this.assertConditionalWrite(moved.count);

            return {
              tenantId: tenant.id,
              anonymizedAt: now.toISOString(),
              policyVersion: RETENTION_POLICY_VERSION,
              affectedRows,
              remainders: tenantOffboardingRemainders().map((entry) => ({
                model: entry.model,
                disposition: entry.disposition as
                  'PRESERVE' | 'OUT_OF_TENANT_SCOPE',
                fields: entry.preservedFields ?? [],
                reason: entry.rationale,
              })),
              deletionRefusal: describeTenantDeletionRefusal(),
            } satisfies TenantAnonymizationReport;
          },
          { maxWait: 15_000, timeout: 120_000 },
        ),
    );

    this.logger.warn(
      JSON.stringify({
        event: 'tenant_anonymized',
        tenantId: tenant.id,
        policyVersion: RETENTION_POLICY_VERSION,
      }),
    );
    return report;
  }

  /**
   * A execucao do plano, passo a passo e explicito.
   *
   * Escrito na mao, e nao por despacho dinamico sobre o nome do modelo, por
   * dois motivos que valem mais que a repeticao: o compilador confere cada
   * coluna, e o gate de escopo por tenant (`check-tenant-query-scoping.mjs`)
   * LE O ARGUMENTO LITERAL — uma chamada montada dinamicamente sairia do radar
   * do gate exatamente na operacao que mais precisa dele.
   */
  private async executeAnonymization(
    tx: Prisma.TransactionClient,
    tenantId: string,
    neutralPasswordHash: string,
    now: Date,
  ): Promise<Record<string, number>> {
    const rows: Record<string, number> = {};

    // Account writers lock before CRM writes. Drain them before anonymizing
    // contacts so an already admitted login cannot recreate personal data.
    const customerAccounts = await tx.storeCustomerAccount.findMany({
      where: { tenantId },
      select: { id: true },
      orderBy: { id: 'asc' },
    });
    for (const account of customerAccounts) {
      await tx.$queryRaw`SELECT "id" FROM "StoreCustomerAccount" WHERE "tenantId"=${tenantId} AND "id"=${account.id} FOR UPDATE`;
    }

    // Drain GPS writers before deleting tokens and traces. A request that read
    // its token before erasure must finish first, or see the deleted token later.
    // Stable order avoids deadlocks when two erasures overlap for this tenant.
    const couriers = await tx.courier.findMany({
      where: { tenantId },
      select: { id: true, branchId: true },
      orderBy: [{ branchId: 'asc' }, { id: 'asc' }],
    });
    for (const courier of couriers) {
      await lockCourierJourney(tx, {
        tenantId,
        branchId: courier.branchId,
        courierId: courier.id,
      });
    }

    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`shift-handoff:${tenantId}`}, 0)) IS NULL AS "locked"`;
    rows.ShiftHandoff = (
      await tx.shiftHandoff.deleteMany({ where: { tenantId } })
    ).count;
    rows.AiChatAttachment = (
      await tx.aiChatAttachment.deleteMany({ where: { tenantId } })
    ).count;
    // Drain in-flight memory saves; their active-tenant check runs under this lock.
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`ai-restaurant-memory:${tenantId}`}, 0)) IS NULL AS "locked"`;
    rows.AiRestaurantMemory = (
      await tx.aiRestaurantMemory.deleteMany({ where: { tenantId } })
    ).count;
    rows.CustomerNote = (
      await tx.customerNote.deleteMany({ where: { tenantId } })
    ).count;
    rows.DeliveryProofPhoto = (
      await tx.deliveryProofPhoto.deleteMany({ where: { tenantId } })
    ).count;
    rows.CourierRunToken = (
      await tx.courierRunToken.deleteMany({ where: { tenantId } })
    ).count;
    rows.CourierDeliveryTrace = (
      await tx.courierDeliveryTrace.deleteMany({ where: { tenantId } })
    ).count;
    rows.DeliveryRunPlanRevision = (
      await tx.deliveryRunPlanRevision.deleteMany({ where: { tenantId } })
    ).count;

    rows.Customer = (
      await tx.customer.updateMany({
        where: { tenantId },
        data: REDACT_CUSTOMER,
      })
    ).count;
    rows.PublicOrderTicket = (
      await tx.publicOrderTicket.updateMany({
        where: { tenantId },
        data: REDACT_PUBLIC_ORDER_TICKET,
      })
    ).count;
    rows.DeliveryOrder = (
      await tx.deliveryOrder.updateMany({
        where: { tenantId },
        data: REDACT_DELIVERY_ORDER,
      })
    ).count;
    rows.DeliveryIncident = (
      await tx.deliveryIncident.updateMany({
        where: { tenantId },
        data: REDACT_DELIVERY_INCIDENT_NOTE,
      })
    ).count;
    await tx.deliveryIncident.updateMany({
      where: { tenantId, instruction: { not: null } },
      data: REDACT_DELIVERY_INCIDENT_INSTRUCTION,
    });
    rows.DeliveryIncidentEntry = (
      await tx.deliveryIncidentEntry.updateMany({
        where: { tenantId },
        data: REDACT_DELIVERY_INCIDENT_ENTRY,
      })
    ).count;
    rows.Reservation = (
      await tx.reservation.updateMany({
        where: { tenantId },
        data: REDACT_RESERVATION,
      })
    ).count;
    rows.WaitlistEntry = (
      await tx.waitlistEntry.updateMany({
        where: { tenantId },
        data: REDACT_WAITLIST,
      })
    ).count;
    rows.Order = (
      await tx.order.updateMany({ where: { tenantId }, data: REDACT_ORDER })
    ).count;
    rows.Bill = (
      await tx.bill.updateMany({ where: { tenantId }, data: REDACT_BILL })
    ).count;
    rows.ApprovalGrant = (
      await tx.approvalGrant.updateMany({
        where: { tenantId },
        data: REDACT_APPROVAL_GRANT,
      })
    ).count;
    rows.CouponRedemption = (
      await tx.couponRedemption.updateMany({
        where: { tenantId },
        data: REDACT_COUPON_REDEMPTION,
      })
    ).count;
    rows.ChannelOrderLink = (
      await tx.channelOrderLink.updateMany({
        where: { tenantId },
        data: REDACT_CHANNEL_ORDER_LINK,
      })
    ).count;
    rows.ChannelDriverRequest = (
      await tx.channelDriverRequest.updateMany({
        where: { tenantId },
        data: REDACT_CHANNEL_DRIVER_REQUEST,
      })
    ).count;
    rows.ChannelReview = (
      await tx.channelReview.updateMany({
        where: { tenantId },
        data: REDACT_CHANNEL_REVIEW,
      })
    ).count;
    rows.Courier = (
      await tx.courier.updateMany({ where: { tenantId }, data: REDACT_COURIER })
    ).count;
    rows.ProvisionAttempt = (
      await tx.provisionAttempt.updateMany({
        where: { tenantId },
        data: REDACT_PROVISION_ATTEMPT,
      })
    ).count;
    rows.EmailDeliveryAttempt = (
      await tx.emailDeliveryAttempt.updateMany({
        where: { tenantId },
        data: REDACT_EMAIL_DELIVERY_ATTEMPT,
      })
    ).count;

    /*
     * A CONTA DO CLIENTE DA LOJA PUBLICA (Loja App v5, 29/09/2026). O que tem
     * linha propria SAI (desafio de login, endereco salvo, avaliacao); a conta
     * e REDIGIDA porque ticket, cupom e razao de pontos apontam para ela com
     * RESTRICT. Ordem: filhas antes da mae, como nas outras.
     */
    rows.StoreCustomerOtp = (
      await tx.storeCustomerOtp.deleteMany({ where: { tenantId } })
    ).count;
    rows.StoreCustomerAddress = (
      await tx.storeCustomerAddress.deleteMany({ where: { tenantId } })
    ).count;
    rows.StoreOrderReview = (
      await tx.storeOrderReview.deleteMany({ where: { tenantId } })
    ).count;
    /*
     * A SESSAO SAI ANTES DA CONTA SER REDIGIDA, na mesma transacao. Ela nao
     * esta no plano (so o SHA-256 do bearer, nenhum dado pessoal), por isso
     * nao entra em `rows` — mas um bearer vivo apontando para uma conta com
     * lapide continuaria autenticando "Meus pedidos" de uma loja que fechou.
     * Apagar, e nao so revogar: depois do encerramento nao ha investigacao de
     * acesso indevido que precise da cadeia de rotacao.
     */
    await tx.storeCustomerSession.deleteMany({ where: { tenantId } });
    // Persistent credentials and sealed rotation responses are technical
    // authority, not fiscal evidence. Delete after their child bearers.
    await tx.storeCustomerDeviceSession.deleteMany({ where: { tenantId } });
    rows.StoreCustomerBranchContact = (
      await tx.storeCustomerBranchContact.deleteMany({ where: { tenantId } })
    ).count;
    rows.StoreCustomerAuthToken = (
      await tx.storeCustomerAuthToken.deleteMany({ where: { tenantId } })
    ).count;
    /*
     * `erasedAt: null` no filtro: a conta ja anonimizada (a pedido do titular
     * ou por inatividade) guarda o instante ORIGINAL da anonimizacao — e a
     * prova de quando o dado saiu. O SQL do telefone logo abaixo ja se protege
     * com `NOT LIKE '#%'`; sem este filtro o updateMany re-carimbaria o que o
     * SQL preserva.
     */
    rows.StoreCustomerAccount = (
      await tx.storeCustomerAccount.updateMany({
        where: { tenantId, erasedAt: null },
        data: {
          name: null,
          marketingOptInAt: null,
          erasedAt: now,
          passwordHash: null,
          recoveryEmail: null,
          recoveryEmailVerifiedAt: null,
          privacyNoticePresentedVersion: null,
          privacyNoticePresentedAt: null,
          passwordChangedAt: null,
          crmCustomerId: null,
        },
      })
    ).count;
    /*
     * O TELEFONE EM SQL CRU, pelo mesmo motivo do e-mail do `User`:
     * (tenantId, phoneE164) e unico e um marcador repetido colidiria no
     * segundo cliente. A lapide e `#` + 15 hex do md5 do id — a UNICA forma
     * fora do E.164 que o CHECK da tabela aceita, e so com `erasedAt`
     * preenchido (gravado no updateMany acima, na mesma transacao). Uma conta
     * ja anonimizada (lapide presente) nao e reescrita.
     */
    await tx.$executeRaw`
      UPDATE "StoreCustomerAccount"
         SET "phoneE164" = '#' || left(md5("id"), 15)
       WHERE "tenantId" = ${tenantId}
         AND "phoneE164" NOT LIKE '#%'
    `;

    /*
     * `User` E A UNICA EM SQL CRU, e a razao e a coluna `email`, unica
     * GLOBALMENTE. Um marcador repetido colidiria no segundo usuario da conta e
     * derrubaria a transacao inteira — a anonimizacao falharia para toda conta
     * com mais de um funcionario, que sao todas.
     *
     * O identificador da linha permanece: `AuditLog.userId` aponta para ele, e
     * apagar a linha apagaria a AUTORIA de todo movimento de dinheiro que essa
     * pessoa registrou. A pessoa sai; o autor continua identificavel como o
     * mesmo autor.
     */
    rows.User = await tx.$executeRaw`
      UPDATE "User"
         SET "name" = ${TENANT_ANONYMIZATION_MARKER},
             "email" = 'anonimizado+' || "id" || '@invalido.invalid',
             "passwordHash" = ${neutralPasswordHash},
             "status" = 'INACTIVE'::"UserStatus",
             "authVersion" = "authVersion" + 1,
             "platformSuspendedAt" = COALESCE("platformSuspendedAt", ${now})
       WHERE "tenantId" = ${tenantId}
    `;

    return rows;
  }

  // =================================================================
  // PREVIA — o contrato da tela
  // =================================================================

  /**
   * O que aconteceria, ANTES de acontecer.
   *
   * Existe porque "nada em silencio" nao e so nao derrubar ninguem: e o
   * operador conseguir ver, antes de clicar, quantos caixas estao abertos,
   * quantas pessoas estao comendo agora, o que a anonimizacao NAO vai apagar e
   * por que o botao "excluir" nao existe.
   */
  async preview(tenantId: string) {
    const tenant = await this.prisma.tenant.findUnique({
      where: { id: tenantId },
      select: {
        id: true,
        name: true,
        slug: true,
        lifecycleStatus: true,
        lifecycleReason: true,
        lifecycleChangedAt: true,
        lifecycleChangedBy: true,
        anonymizedAt: true,
        anonymizedPolicyVersion: true,
      },
    });
    if (!tenant) throw new NotFoundException('Cliente nao encontrado.');

    const [live, holds, users, platformSuspended] = await Promise.all([
      this.liveWork(tenantId),
      this.prisma.dataRetentionHold.findMany({
        where: { tenantId, releasedAt: null },
        select: {
          id: true,
          reason: true,
          legalReference: true,
          expiresAt: true,
        },
      }),
      this.prisma.user.count({
        where: { tenantId, status: UserStatus.ACTIVE },
      }),
      this.prisma.user.count({
        where: { tenantId, platformSuspendedAt: { not: null } },
      }),
    ]);

    const terminal =
      tenant.lifecycleStatus === TenantLifecycleStatus.ANONYMIZED;

    return {
      tenant,
      live,
      users: { active: users, lockedByPlatform: platformSuspended },
      legalHolds: holds,
      /**
       * Cada degrau com o que a tela precisa AVISAR antes de deixar clicar.
       * O texto mora no servidor de proposito: se morasse so na tela, um
       * redesenho perderia o aviso e ninguem notaria.
       *
       * DUAS LISTAS, MESMA FORMA. `blockedBy` e o que o servidor vai RECUSAR;
       * `warnedBy` e o que ele vai DEIXAR PASSAR e o dono precisa saber assim
       * mesmo. As duas sao `{code, count}` e as duas aparecem em TODOS os
       * degraus — inclusive vazias — para que a tela nunca precise perguntar se
       * a chave existe neste degrau.
       */
      steps: [
        {
          action: 'SUSPEND' as const,
          available: !terminal,
          reversible: true,
          confirmation: tenantLifecycleConfirmation('SUSPEND', tenant),
          blockedBy: this.liveWorkBlockers(live),
          warnedBy: this.liveWorkWarnings(live),
          overridable: true,
          warning:
            'A porta tranca na hora: ninguem da equipe consegue mais entrar e toda sessao aberta cai. NENHUM dado e apagado, e a volta e um clique.',
        },
        {
          action: 'DEACTIVATE' as const,
          available: !terminal,
          reversible: true,
          confirmation: tenantLifecycleConfirmation('DEACTIVATE', tenant),
          blockedBy: this.liveWorkBlockers(live),
          warnedBy: this.liveWorkWarnings(live),
          overridable: false,
          warning:
            'Encerra o contrato e CANCELA a assinatura. O historico continua inteiro. Para o cliente voltar a operar sera preciso criar uma assinatura nova — nao basta reativar.',
        },
        {
          action: 'ANONYMIZE' as const,
          available: tenant.lifecycleStatus === TenantLifecycleStatus.INACTIVE,
          reversible: false,
          confirmation: tenantLifecycleConfirmation('ANONYMIZE', tenant),
          blockedBy: holds.length
            ? [
                {
                  code: 'TENANT_ANONYMIZATION_BLOCKED_BY_LEGAL_HOLD',
                  count: holds.length,
                },
              ]
            : [],
          /*
           * OS MESMOS AVISOS TAMBEM AQUI, e nao por simetria decorativa. Este
           * degrau so aparece com a conta ja INACTIVE, e a redacao apaga nome,
           * telefone e endereco DO PROPRIO ticket e DA PROPRIA ENTREGA. O
           * estorno continua possivel (ele viaja por `providerChargeId`, nao
           * pelo nome de ninguem), mas quem for atender esse consumidor depois
           * nao vai mais saber quem ele era, nem para onde a comida ia. Ver os
           * dois numeros ANTES de anonimizar e a ultima chance de esperar o
           * prazo do ticket vencer e de fechar a entrega que ficou aberta.
           */
          warnedBy: this.liveWorkWarnings(live),
          overridable: false,
          warning:
            'IRREVERSIVEL. Nome, telefone, e-mail, endereco, documento e coordenada de clientes, funcionarios e entregadores desta conta sao eliminados. Pedido, conta, pagamento, fatura e trilha de auditoria PERMANECEM, sem a identificacao das pessoas. Nao ha volta.',
        },
      ],
      anonymizationRemainders: tenantOffboardingRemainders().map((entry) => ({
        model: entry.model,
        disposition: entry.disposition,
        fields: entry.preservedFields ?? [],
        reason: entry.rationale,
      })),
      deletionRefusal: describeTenantDeletionRefusal(),
      policyVersion: RETENTION_POLICY_VERSION,
    };
  }

  // =================================================================
  // Infraestrutura comum dos degraus
  // =================================================================

  private async prepare(
    input: TenantLifecycleCommand,
    action: TenantLifecycleAction,
  ) {
    const reason = (input.reason ?? '').trim();
    if (reason.length < MIN_REASON || reason.length > MAX_REASON) {
      throw new BadRequestException({
        code: 'TENANT_LIFECYCLE_REASON_REQUIRED',
        message: `O motivo precisa ter entre ${MIN_REASON} e ${MAX_REASON} caracteres. Um encerramento sem motivo escrito e um encerramento que ninguem consegue explicar depois.`,
      });
    }

    const tenant = await this.prisma.tenant.findUnique({
      where: { id: input.tenantId },
      select: {
        id: true,
        name: true,
        slug: true,
        lifecycleStatus: true,
        lifecycleReason: true,
        lifecycleChangedAt: true,
        lifecycleChangedBy: true,
        anonymizedAt: true,
        anonymizedPolicyVersion: true,
      },
    });
    if (!tenant) throw new NotFoundException('Cliente nao encontrado.');

    const expected = tenantLifecycleConfirmation(action, tenant);
    if (!safeEqual(input.confirmation ?? '', expected)) {
      throw new ForbiddenException({
        code: 'TENANT_LIFECYCLE_CONFIRMATION_MISMATCH',
        message:
          'A confirmacao nao corresponde a esta conta e a este degrau. Ela e derivada do proprio cliente de proposito: quem digita precisa estar olhando para a conta certa.',
      });
    }

    return { tenant, reason };
  }

  private assertNotTerminal(tenant: {
    lifecycleStatus: TenantLifecycleStatus;
  }) {
    if (tenant.lifecycleStatus === TenantLifecycleStatus.ANONYMIZED) {
      throw new ConflictException({
        code: 'TENANT_LIFECYCLE_TERMINAL',
        message:
          'Esta conta foi anonimizada. Nao existe caminho de volta porque o que voltaria — nome, telefone, e-mail e endereco das pessoas — nao existe mais no banco.',
      });
    }
  }

  private async liveWork(tenantId: string): Promise<TenantLiveWork> {
    const [
      openCashRegisters,
      openTableSessions,
      paidPublicOrderTickets,
      paidDeliveriesInFlight,
    ] = await Promise.all([
      this.prisma.cashRegister.count({ where: { tenantId, status: 'OPEN' } }),
      this.prisma.tableSession.count({ where: { tenantId, status: 'OPEN' } }),
      /*
       * O PEDIDO DO LINK QUE JA TEM DINHEIRO DENTRO E QUE A LOJA AINDA NAO
       * OLHOU.
       *
       * `PENDING_REVIEW` e o unico status que significa "ninguem da loja
       * decidiu ainda" — `ACCEPTED` ja virou `Order` e vive no ciclo dele;
       * `REJECTED`, `EXPIRED` e `CANCELLED_BY_CUSTOMER` ja tem desfecho e ja
       * abriram devolucao quando havia o que devolver. O ticket RETIDO
       * (`releasedToStoreAt: null`, pre-pagamento que ainda nao chegou a
       * fila) entra nesta contagem de proposito: ele e o caso mais grave, nao
       * o menos — a loja nunca soube que ele existe.
       *
       * `PAID` e `SETTLED` — e NAO `PENDING`. A pergunta e "ha dinheiro de
       * consumidor dentro desta conta?", e uma cobranca `PENDING` e um QR
       * emitido que ninguem pagou; contar isso faria toda sacola abandonada
       * do dia pesar como pedido em voo, com zero centavo em jogo. Se o
       * cliente pagar logo depois do corte, o caminho continua inteiro: a
       * liquidacao nao passa pelo `StoreAccountGate` (que so fecha COMECAR
       * pedido novo), e a rede de expiracao e estorno pega o ticket do mesmo
       * jeito.
       *
       * O filtro por relacao herda o escopo: a FK de `PaymentCharge` para o
       * ticket e composta por `(tenantId, branchId, publicOrderTicketId)`,
       * entao `some` nao alcanca cobranca de outra conta.
       */
      this.prisma.publicOrderTicket.count({
        where: {
          tenantId,
          status: PublicOrderTicketStatus.PENDING_REVIEW,
          paymentCharges: {
            some: {
              status: {
                in: [PaymentChargeStatus.PAID, PaymentChargeStatus.SETTLED],
              },
            },
          },
        },
      }),
      /*
       * A ENTREGA QUE JA FOI PAGA E QUE AINDA NAO CHEGOU NA PORTA.
       *
       * O ESTADO FOI MEDIDO, NAO SUPOSTO. `DeliveryOrder.paymentStatus` PARECE
       * a resposta e nao e: os unicos escritores dele sao os caminhos de
       * liquidacao (`settlePartnerPaidDelivery` e a baixa normal), entao ele
       * fica em `'PENDING'` durante toda a corrida — inclusive na de um pedido
       * pre-pago. Perguntar por ele contaria zero exatamente nos casos que
       * importam.
       *
       * QUEM RESPONDE "TEM DINHEIRO DENTRO" E A CONTA: `Bill.paidCents > 0`. E
       * o mesmo sinal que o proprio cancelamento de entrega usa para decidir se
       * precisa abrir estorno (`createForPaidDeliveryWithin` recebe
       * `paidCents: bill.paidCents`) e para recusar com `REFUND_SAGA_UNAVAILABLE`
       * quando ha dinheiro e nao ha journal. Reusar o sinal deles e o que
       * impede duas verdades sobre o que e uma entrega paga.
       *
       * "DINHEIRO AINDA EM VOO" QUEM RESPONDE E `settledAt`, e nao o status.
       * A pergunta deste bloqueio e de DINHEIRO: existe valor de cliente que
       * ninguem conferiu? Quem carimba essa conferencia e `settledAt`. O
       * status entra so para tirar da conta a corrida CANCELADA — cancelada
       * nao tem dinheiro em voo, tem estorno com caminho proprio.
       *
       * Por isso `DELIVERED` esta na lista branca: a marca de ENTREGA nao
       * prova acerto nenhum, e uma entrega paga, marcada como entregue e sem
       * `settledAt` e exatamente o dinheiro que este gate existe para nao
       * deixar passar. A lista continua branca (`IN`) e nao preta para que um
       * estado novo no enum amanha nao entre sozinho.
       *
       * Hoje o conjunto e o mesmo de antes: `DELIVERED` nunca existe sem
       * `settledAt`, entao a linha nova nunca casa.
       *
       * O filtro por relacao nao afrouxa escopo: as linhas ja estao presas ao
       * `tenantId` no topo, e `order`/`bill` sao 1-para-1 a partir delas.
       */
      this.prisma.deliveryOrder.count({
        where: {
          tenantId,
          status: {
            in: [
              DeliveryStatus.PENDING,
              DeliveryStatus.ASSIGNED,
              DeliveryStatus.DISPATCHED,
              DeliveryStatus.DELIVERED,
            ],
          },
          settledAt: null,
          order: { bill: { paidCents: { gt: 0 } } },
        },
      }),
    ]);
    return {
      openCashRegisters,
      openTableSessions,
      paidPublicOrderTickets,
      paidDeliveriesInFlight,
    };
  }

  private liveWorkBlockers(live: TenantLiveWork) {
    const blockers: Array<{ code: string; count: number }> = [];
    if (live.openCashRegisters > 0) {
      blockers.push({
        code: 'TENANT_LIFECYCLE_OPEN_CASH_REGISTER',
        count: live.openCashRegisters,
      });
    }
    if (live.openTableSessions > 0) {
      blockers.push({
        code: 'TENANT_LIFECYCLE_OPEN_TABLE_SESSION',
        count: live.openTableSessions,
      });
    }
    return blockers;
  }

  /**
   * O que o degrau NAO impede, e que o dono precisa ver antes de clicar.
   *
   * MESMA FORMA DE `liveWorkBlockers` — lista de `{code, count}` — de
   * proposito: a tela renderiza as duas com o mesmo componente, e a unica
   * diferenca entre elas e o que acontece se o operador seguir em frente. Uma
   * lista com forma propria ensinaria a tela a desenhar aviso de um jeito e
   * bloqueio de outro, e o proximo trabalho vivo teria de escolher um estilo.
   *
   * O `message` A MAIS NAO E UM SEGUNDO ESTILO, e a mesma regra aplicada ao
   * caso novo. A prosa de um BLOQUEIO ja mora no servidor: ela viaja no corpo
   * da `ConflictException` que a mutacao vai lancar, e por isso a previa pode
   * mandar so o codigo. Um AVISO nao lanca nada — sem o texto aqui, a unica
   * explicacao do que o numero significa nasceria dentro da tela, que e
   * exatamente o que o comentario de `steps` diz para nao fazer. Um renderizador
   * que ignore o campo continua funcionando; o texto e que nao pode faltar.
   */
  private liveWorkWarnings(live: TenantLiveWork) {
    const warnings: Array<{ code: string; count: number; message: string }> =
      [];
    if (live.paidPublicOrderTickets > 0) {
      warnings.push({
        code: 'TENANT_LIFECYCLE_PAID_PUBLIC_ORDER_TICKET',
        count: live.paidPublicOrderTickets,
        message:
          'Existe pedido da loja online ja PAGO que a loja ainda nao olhou. Isto NAO impede o degrau: o prazo do proprio ticket vence, a expiracao abre a devolucao ao cliente e nada disso depende de alguem conseguir entrar nesta conta. Mas o corte acontece com dinheiro de consumidor em voo, e isso precisa ser uma decisao e nao uma surpresa.',
      });
    }
    if (live.paidDeliveriesInFlight > 0) {
      warnings.push({
        code: 'TENANT_LIFECYCLE_PAID_DELIVERY_IN_FLIGHT',
        count: live.paidDeliveriesInFlight,
        /*
         * O TEXTO E MAIS DURO QUE O DE CIMA DE PROPOSITO, porque a situacao e.
         * La existe rede automatica; aqui nao existe nenhuma, e este aviso e a
         * unica coisa entre o clique e uma entrega paga congelada para sempre.
         */
        message:
          'Existe entrega ja PAGA que ainda nao chegou na porta. Isto NAO impede o degrau, mas aqui NAO ha rede automatica: nenhum processo conclui, cancela ou estorna entrega sozinho. Depois do corte a linha fica congelada como paga e ninguem com acesso sobra para mexer nela. Conclua ou cancele estas entregas ANTES, ou corte sabendo disso.',
      });
    }
    return warnings;
  }

  private assertNoLiveWork(live: TenantLiveWork) {
    if (live.openCashRegisters > 0) {
      throw new ConflictException({
        code: 'TENANT_LIFECYCLE_OPEN_CASH_REGISTER',
        message:
          'Existe caixa aberto nesta conta. Trancar agora deixaria dinheiro contado por ninguem numa gaveta que ninguem mais consegue fechar — quem fecharia ja nao entra mais. Feche o caixa antes.',
        openCashRegisters: live.openCashRegisters,
        openTableSessions: live.openTableSessions,
        paidPublicOrderTickets: live.paidPublicOrderTickets,
        paidDeliveriesInFlight: live.paidDeliveriesInFlight,
      });
    }
    if (live.openTableSessions > 0) {
      throw new ConflictException({
        code: 'TENANT_LIFECYCLE_OPEN_TABLE_SESSION',
        message:
          'Existe atendimento em curso nesta conta. Cair no meio de um pedido nao e encerramento, e acidente. Feche as contas abertas antes.',
        openCashRegisters: live.openCashRegisters,
        openTableSessions: live.openTableSessions,
        paidPublicOrderTickets: live.paidPublicOrderTickets,
        paidDeliveriesInFlight: live.paidDeliveriesInFlight,
      });
    }
    /*
     * E NAO HA UM TERCEIRO NEM UM QUARTO `if` AQUI. Os dois numeros de dinheiro
     * em voo viajam nos corpos acima porque quem le uma recusa precisa do
     * retrato inteiro do que estava vivo, mas nenhum dos dois e motivo de
     * recusa:
     *
     *   ticket pago do link  tem rede automatica, imune a suspensao.
     *   entrega paga na rua  NAO tem rede — e mesmo assim nao recusa, porque a
     *                        recusa nao seria temporaria: uma linha de entrega
     *                        orfa (estado que o proprio schema documenta como
     *                        possivel) trancaria o encerramento da conta para
     *                        sempre, e o degrau 2 nao tem `force`.
     *
     * A doutrina inteira, com a medicao que sustenta cada uma das duas frases,
     * esta no topo deste arquivo.
     */
  }

  private unchanged(
    tenant: {
      id: string;
      lifecycleStatus: TenantLifecycleStatus;
      lifecycleChangedAt: Date | null;
      lifecycleChangedBy: string | null;
    },
    reason: string,
    actorEmail: string,
  ): TenantLifecycleResult {
    return {
      tenantId: tenant.id,
      lifecycleStatus: tenant.lifecycleStatus,
      changedAt: (tenant.lifecycleChangedAt ?? this.clock()).toISOString(),
      changedBy: tenant.lifecycleChangedBy ?? actorEmail,
      reason,
      alreadyAtStep: true,
      lockedUsers: 0,
      revokedSessions: 0,
      cancelledSubscriptions: 0,
      subscriptionRestored: false,
      openCashRegisters: 0,
      openTableSessions: 0,
      paidPublicOrderTickets: 0,
      paidDeliveriesInFlight: 0,
      nextStep: null,
    };
  }

  private async applyStep(params: {
    tenant: { id: string; slug: string };
    reason: string;
    actor: TenantLifecycleCommand;
    from: TenantLifecycleStatus;
    to: TenantLifecycleStatus;
    action: string;
    live: TenantLiveWork;
    forced: boolean;
    cancelSubscriptions: boolean;
    nextStep: string;
  }): Promise<TenantLifecycleResult> {
    const now = this.clock();
    const { tenant, reason, actor } = params;

    const result = await this.withinSystemScope(
      'Descer um degrau do encerramento de conta',
      () =>
        this.prisma.$transaction(
          async (tx) => {
            /*
             * A AUDITORIA VEM ANTES DA MUTACAO, e na MESMA transacao. Se a
             * trilha falhar, o degrau nao desce — o contrario (cortar o cliente
             * e nao registrar por quem nem por que) e exatamente o estado que
             * nao tem como ser explicado depois.
             */
            await this.auditLogService.createWithin(tx, {
              tenantId: tenant.id,
              branchId: null,
              userId: actor.actorUserId,
              action: params.action,
              entity: 'Tenant',
              entityId: tenant.id,
              before: { lifecycleStatus: params.from },
              after: { lifecycleStatus: params.to },
              metadata: {
                actorEmailRef: this.identityRef(actor.actorEmail),
                reason,
                forced: params.forced,
                openCashRegisters: params.live.openCashRegisters,
                openTableSessions: params.live.openTableSessions,
                /*
                 * O TERCEIRO NUMERO ENTRA NA TRILHA MESMO SEM `force`, porque e
                 * o unico registro de que existiam pedidos pagos em voo no
                 * instante do corte. Sem ele, a pergunta "quantos clientes
                 * finais foram estornados por causa desta suspensao?" so teria
                 * resposta reconstruindo horarios a mao.
                 */
                paidPublicOrderTickets: params.live.paidPublicOrderTickets,
                paidDeliveriesInFlight: params.live.paidDeliveriesInFlight,
              },
            });

            const moved = await tx.tenant.updateMany({
              where: { id: tenant.id, lifecycleStatus: params.from },
              data: {
                lifecycleStatus: params.to,
                lifecycleReason: reason,
                lifecycleChangedAt: now,
                lifecycleChangedBy: actor.actorEmail,
              },
            });
            this.assertConditionalWrite(moved.count);

            const locked = await this.lockOutTenant(tx, tenant.id, now);
            const cancelled = params.cancelSubscriptions
              ? await this.cancelSubscriptions(tx, tenant.id, now)
              : 0;

            return {
              lockedUsers: locked.users,
              revokedSessions: locked.sessions,
              lockedUserIds: locked.userIds,
              cancelledSubscriptions: cancelled,
            };
          },
          { maxWait: 10_000, timeout: 30_000 },
        ),
    );

    // Fora da transacao de proposito: o socket ja perdeu a autorizacao pelo
    // `authVersion`, e um erro de rede aqui nao pode desfazer o encerramento.
    for (const userId of result.lockedUserIds) {
      this.realtime.disconnectUser(userId, 'tenant_lifecycle_changed');
    }

    return {
      tenantId: tenant.id,
      lifecycleStatus: params.to,
      changedAt: now.toISOString(),
      changedBy: actor.actorEmail,
      reason,
      alreadyAtStep: false,
      lockedUsers: result.lockedUsers,
      revokedSessions: result.revokedSessions,
      cancelledSubscriptions: result.cancelledSubscriptions,
      subscriptionRestored: false,
      openCashRegisters: params.live.openCashRegisters,
      openTableSessions: params.live.openTableSessions,
      paidPublicOrderTickets: params.live.paidPublicOrderTickets,
      paidDeliveriesInFlight: params.live.paidDeliveriesInFlight,
      nextStep: params.nextStep,
    };
  }

  /**
   * Tranca a conta de verdade.
   *
   * `User.status` e o que o login le (`auth.service.ts`), e o `authVersion` e o
   * que o `JwtAuthGuard` compara contra o banco a cada requisicao. Sem os dois,
   * "suspenso" seria so um rotulo: hoje uma assinatura SUSPENDED nao impede
   * login nenhum.
   */
  private async lockOutTenant(
    tx: Prisma.TransactionClient,
    tenantId: string,
    now: Date,
  ) {
    const targets = await tx.user.findMany({
      where: { tenantId, status: UserStatus.ACTIVE },
      select: { id: true },
    });

    const locked = await tx.user.updateMany({
      where: { tenantId, status: UserStatus.ACTIVE },
      data: {
        status: UserStatus.INACTIVE,
        platformSuspendedAt: now,
        authVersion: { increment: 1 },
      },
    });

    /*
     * `RefreshToken` e `AccountActionToken` NAO tem coluna `tenantId`: as duas
     * pendem do usuario. O escopo por conta e feito pela relacao, e nao
     * afrouxado — sem o `user: { tenantId }` isto apagaria os refresh tokens da
     * plataforma inteira.
     */
    const sessions = await tx.refreshToken.deleteMany({
      where: { user: { tenantId } },
    });
    // Convite e recuperacao de senha pendentes tambem morrem: um link de
    // ativacao valido numa conta trancada e uma porta dos fundos.
    await tx.accountActionToken.updateMany({
      where: { user: { tenantId }, consumedAt: null, revokedAt: null },
      data: { revokedAt: now },
    });

    return {
      users: locked.count,
      sessions: sessions.count,
      userIds: targets.map((user) => user.id),
    };
  }

  /**
   * Para a cobranca — obedecendo a tabela de transicao do comercial em vez de
   * reescreve-la. `assertSubscriptionTransition` e a regra deles; chamar em vez
   * de copiar e o que impede duas verdades sobre o que e uma mudanca valida.
   */
  private async cancelSubscriptions(
    tx: Prisma.TransactionClient,
    tenantId: string,
    now: Date,
  ) {
    const subscriptions = await tx.tenantSubscription.findMany({
      where: { tenantId, status: { not: SubscriptionStatus.CANCELLED } },
      select: { id: true, status: true },
    });

    let cancelled = 0;
    for (const subscription of subscriptions) {
      assertSubscriptionTransition(
        subscription.status,
        SubscriptionStatus.CANCELLED,
      );
      const updated = await tx.tenantSubscription.updateMany({
        where: { tenantId, id: subscription.id, status: subscription.status },
        data: {
          status: SubscriptionStatus.CANCELLED,
          cancelledAt: now,
          cancelAtPeriodEnd: false,
          nextChargeAt: null,
        },
      });
      cancelled += updated.count;
    }
    return cancelled;
  }

  private assertConditionalWrite(count: number) {
    if (count !== 1) {
      throw new ConflictException({
        code: 'TENANT_LIFECYCLE_UNEXPECTED_STATE',
        message:
          'A conta mudou de estado durante o comando. Nada foi aplicado. Recarregue a tela e confira o degrau atual antes de tentar de novo.',
      });
    }
  }

  private withinSystemScope<T>(reason: string, run: () => T): T {
    return this.tenantContext.runWithSystemScope(
      {
        name: 'tenant-lifecycle',
        owner: 'TenantLifecycleService',
        reason,
      },
      run,
    );
  }
}

function safeEqual(left: string, right: string): boolean {
  const a = Buffer.from(left, 'utf8');
  const b = Buffer.from(right, 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
}

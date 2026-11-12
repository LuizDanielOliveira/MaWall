import { toIfoodAcceptedImage } from './ifood-image-format';
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { captureIfoodFiscalSnapshot } from './ifood-fiscal-snapshot';
import {
  merchantDetailExtras,
  merchantSalesChannels,
} from '../merchant-profile-values';
import {
  Inject,
  Injectable,
  Logger,
  Optional,
  type OnModuleDestroy,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  IFOOD_PRODUCTION_AUTHORIZATION,
  IfoodProductionDenied,
  readIfoodCredentials,
  type IfoodProductionAuthorization,
} from '../ifood-production-policy';
import {
  IFOOD_MERCHANT_MODULE_REFUSED,
  IFOOD_MERCHANT_NOT_AUTHORIZED,
} from '../ifood-merchant-probe';
import {
  commandOutcomeFromError,
  INTEGRATION_HTTP_TRANSPORT,
  INTEGRATION_SECRET_RESOLVER,
  IntegrationAdapterError,
  requestNeverDispatched,
  type AdapterContext,
  type AdapterCommand,
  type CatalogCommandOutcome,
  type CatalogBatchHooks,
  type CatalogCommandReceipt,
  type CatalogRemoteReceipt,
  type AdapterWebhookRequest,
  type AdapterWebhookResult,
  type HttpRequest,
  type HttpResponse,
  type IntegrationAdapter,
  type IntegrationHttpTransport,
  type IntegrationSecretResolver,
  type PullRequest,
} from '../contracts/integration-adapter';
import {
  isCatalogMutationCommand,
  validCatalogCommandBatch,
} from '../catalog-command-batch';
import {
  catalogPublicationExpectation,
  catalogPublicationEvidence,
  matchesCatalogPublication,
} from '../catalog-publication-verification';
import {
  IFOOD_ORDER_DETAIL_READ_BUDGET,
  IfoodOrderReadLedger,
  type IfoodOrderReadStore,
} from '../ifood-order-read-ledger';
import {
  IFOOD_MISUSE_METRICS,
  type IfoodMisuseMetricsSink,
  type IfoodRequestObservation,
} from '../ifood-misuse-metrics';
import type { ProviderCommandType } from '@prisma/client';
import type {
  CanonicalPage,
  CanonicalRecord,
} from '../contracts/canonical-contract';
import type { CommandOutcome } from '../provider-command-journal';
import {
  classifyPartnerRejection,
  formatPartnerRejection,
} from '../catalog-publication';
import {
  FetchHttpTransport,
  INTEGRATION_HTTP_DEFAULT_TIMEOUT_MS,
} from './fetch-http.transport';

/**
 * Evento cru do polling, ja saneado.
 *
 * `id`/`code`/`orderId` sao os campos historicos (nada que ja consome quebra);
 * `fullCode`/`metadata`/`createdAt` entraram para a logistica: os eventos
 * DELIVERY se distinguem pelo FULLCODE (so ADR e DAR tem codigo curto
 * confirmado — nunca fazer case por codigo curto nao confirmado), e o
 * ASSIGN_DRIVER carrega o entregador inteiro dentro de `metadata`
 * (workerName, workerPhotoUrl, workerVehicleType, deliveryId...).
 */
export type IfoodPolledEvent = {
  id: string | null;
  code: string;
  fullCode: string | null;
  orderId: string | null;
  /**
   * Loja dona do evento. E a chave de roteamento da URL UNICA por app do
   * webhook (o evento chega sem publicId): descarta-la aqui deixava a rota
   * sem como saber de quem e o evento.
   */
  merchantId: string | null;
  createdAt: string | null;
  /** Objeto cru do parceiro; ausencia vira null, nunca lanca. */
  metadata: Record<string, unknown> | null;
};

/**
 * Pagina do `pull` com os eventos crus anexados.
 *
 * `channelEvents` existe porque os eventos DELIVERY nao viram registro
 * canonico (nao sao estado de pedido) e ainda assim precisam chegar ao
 * sync para alimentar `ChannelOrderLink.logisticsEvents` — consumir por um
 * segundo polling separado disputaria a mesma fila com o ack e perderia
 * eventos ja confirmados por esta pagina.
 */
/**
 * Pedido cujo evento chegou no polling mas cujo detalhe respondeu 404 nesta
 * leitura. `expired: false` = o evento NAO foi confirmado e volta no proximo
 * polling (o retry com backoff que a doc do iFood exige, de graca pela
 * cadencia de 30 s). `expired: true` = o evento tem mais de
 * `ORDER_DETAIL_404_GIVE_UP_MS`: foi confirmado para nao inflar o polling por
 * 8 h, e o sync abre pendencia operacional — alguem precisa olhar o Gestor de
 * Pedidos, porque o PDV nunca viu esse pedido.
 */
export type IfoodUnavailableOrder = {
  orderId: string;
  eventCode: string;
  eventCreatedAt: string | null;
  expired: boolean;
  /**
   * POR QUE o detalhe nao veio (29/08/2026). Ate esta data so existia
   * `expired`, e as tres causas viravam a mesma pendencia com o texto "HTTP
   * 404 por mais de 10 minutos" — inclusive quando o 404 nunca aconteceu.
   *
   * - `DETAIL_404`: consistencia eventual do parceiro (o comportamento
   *   historico; o unico que se resolve sozinho).
   * - `READ_BUDGET`: o orcamento de 10 leituras do pedido acabou. Continuar
   *   lendo seria a infracao, entao paramos e chamamos gente.
   * - `TOO_OLD`: passou das 8 horas do horario de ENTREGA. "A API nao e um
   *   backup de dados" — nao vamos mais perguntar por este pedido.
   *
   * Opcional para nao quebrar quem ja consome a lista; ausente significa o
   * historico (`DETAIL_404`).
   */
  reason?: 'DETAIL_404' | 'READ_BUDGET' | 'TOO_OLD';
};

export type IfoodOrdersPage = CanonicalPage & {
  channelEvents: IfoodPolledEvent[];
  unavailableOrders?: IfoodUnavailableOrder[];
  /** Algum pedido ficou sem ler nesta pagina: o sync marca a conexao. */
  partialReadCode?: string;
  /**
   * Instante em que o GET de polling saiu, DEPOIS do token. E o que o sync
   * grava como `lastPollAt` (o piso de 30 s do iFood); a marca de antes do
   * `pull` chegava cedo quando o token era buscado na hora.
   */
  polledAtMs?: number;
};

/** Posicao/ETA do entregador da logistica iFood. Shape parcial confirmado; tudo opcional. */
export type IfoodDeliveryTracking = {
  unavailable: false;
  latitude: number | null;
  longitude: number | null;
  expectedDelivery: string | null;
  trackDate: string | null;
  pickupEtaStart: string | null;
  deliveryEtaEnd: string | null;
};

export type IfoodDeliveryTrackingResult =
  | IfoodDeliveryTracking
  /** 404 `TrackNotFound`: ninguem alocado ainda. Estado, nao erro. */
  | { unavailable: true; reason: 'NOT_ALLOCATED' };

/**
 * Evento financeiro cru do Financial v3, com a MESMA forma aninhada da API.
 *
 * `amount.value` fica como STRING com sinal ("-11.52"): converter para
 * centavos aqui esconderia o sinal e o arredondamento de quem concilia — e o
 * liquido conciliado e exatamente a soma dos `amount.value` com
 * `hasTransferImpact=true`.
 */
export type IfoodFinancialEvent = {
  name: string | null;
  /** Texto do parceiro (ex.: `IN_APP_PAYMENT_CREDIT`, `SERVICE_FEE_IFOOD`). */
  description: string | null;
  /** `IFOOD` na sonda; o parceiro separa produtos (marketplace, logistica). */
  product: string | null;
  /** `ORDER_CONCLUDED`, `SINGLE_OCCURRENCE`, `LOGISTIC_SHIPPING_CHARGE`... */
  trigger: string | null;
  /** Competencia `YYYY-MM` da apuracao. */
  competence: string | null;
  /** Janela de apuracao (seg-dom) e o id do saldo em que o evento entra. */
  period: {
    beginDate: string | null;
    endDate: string | null;
    balanceId: string | null;
  };
  amount: { value: string | null };
  /**
   * Base comissionada e percentual da taxa. NAO ha `feeAmount` aqui de
   * proposito (verificado em 03/09/2026): a doc publica do Financial Events
   * so define `baseValue` e `feePercentage` no `billing`, e o VALOR EM REAIS
   * da comissao ja vem em `amount.value` — com sinal, do proprio parceiro.
   * Nada nesta casa recalcula comissao a partir do percentual, entao nao ha
   * divergencia de arredondamento a corrigir; e um campo que a doc nao
   * confirma nao entra no shape saneado so por precaucao. Se a homologacao
   * mostrar `billing.feeAmount` na resposta real, ele entra aqui com sonda.
   */
  billing: { baseValue: string | null; feePercentage: string | null };
  reference: { type: string | null; id: string | null; date: string | null };
  hasTransferImpact: boolean | null;
  settlement: { expectedDate: string | null };
  /** Quem responde pelo valor (`MERCHANT` | `IFOOD`) e o meio, quando ha. */
  payment: { method: string | null; liability: string | null };
};

/**
 * Venda do Financial v3 (`GET /sales`), saneada. Shape PROVADO por sonda no
 * sandbox em 22/08/2026 (header `x-request-homologation: true`).
 *
 * Dinheiro fica em CENTAVOS com sinal: o `billingSummary` e a verdade
 * por pedido (comissao, taxa de pagamento, taxa de servico, subsidio) e o
 * `saleBalance` e o que sobra para a loja daquele pedido.
 */
export type IfoodSale = {
  id: string;
  shortId: string | null;
  createdAt: string | null;
  type: string | null;
  category: string | null;
  salesChannel: string | null;
  currentStatus: string | null;
  merchantId: string | null;
  gross: {
    bagCents: number | null;
    deliveryFeeCents: number | null;
    serviceFeeCents: number | null;
  };
  benefits: {
    totalCents: number | null;
    entries: Array<{
      target: string | null;
      valueCents: number | null;
      sponsorships: Array<{ name: string | null; valueCents: number | null }>;
    }>;
  };
  delivery: {
    type: string | null;
    logisticProvider: string | null;
    deliveryProduct: string | null;
    schedulingType: string | null;
    grossCents: number | null;
    discountCents: number | null;
    netCents: number | null;
  };
  payments: Array<{
    method: string | null;
    type: string | null;
    valueCents: number | null;
    liability: string | null;
    currency: string | null;
  }>;
  statusHistory: Array<{ value: string | null; createdAt: string | null }>;
  billing: {
    saleBalanceCents: number | null;
    entries: Array<{ name: string | null; valueCents: number | null }>;
  };
};

export type IfoodSalesPage = {
  page: number;
  size: number;
  total: number | null;
  pageCount: number | null;
  beginSalesDate: string | null;
  endSalesDate: string | null;
  sales: IfoodSale[];
};

/** Liquidacao (`GET /settlements`) e antecipacao (`GET /anticipations`): MESMO envelope. */
export type IfoodSettlementItem = {
  id: string | null;
  type: string | null;
  product: string | null;
  status: string | null;
  /**
   * O que a loja RECEBEU: `amount` na liquidacao,
   * `anticipatedPaymentAmount` na antecipacao (o liquido, ja sem a taxa).
   */
  amountCents: number | null;
  /** Quando caiu: `paymentDate` / `anticipatedPaymentDate`. */
  paymentDate: string | null;
  /** Dados bancarios MASCARADOS (so os 4 ultimos digitos, quando ha). */
  account: { bank: string | null; suffix: string | null } | null;
  /** Janela de calculo do repasse (antecipacoes a trazem; liquidacoes podem). */
  calculationStartDate: string | null;
  calculationEndDate: string | null;
  /**
   * SO ANTECIPACAO (null na liquidacao). O valor ORIGINAL do repasse, a taxa
   * que a loja pagou para receber antes (valor e percentual) e a data em que
   * o dinheiro cairia sem antecipacao. Nomes da doc "API Antecipation";
   * ausente = ILEGIVEL (null), nunca zero — zero seria afirmar que a
   * antecipacao nao custou nada.
   */
  originalAmountCents: number | null;
  feeCents: number | null;
  feePercentage: number | null;
  originalPaymentDate: string | null;
};

export type IfoodSettlementsPage = {
  beginDate: string | null;
  endDate: string | null;
  balanceCents: number | null;
  merchantId: string | null;
  settlements: IfoodSettlementItem[];
};

/** `GET /reconciliation?competence=YYYY-MM`: ponteiro para o CSV.gz mensal. */
export type IfoodReconciliationFile = {
  competence: string;
  downloadPath: string;
  createdAt: string | null;
};

/** `POST /reconciliation/on-demand` (202) e `GET .../on-demand/{id}`. */
export type IfoodOnDemandReconciliation = {
  requestId: string;
  status: string | null;
  competence: string | null;
  downloadPath: string | null;
};

export type IfoodFinancialEventsPage = {
  page: number;
  size: number;
  hasNextPage: boolean;
  financialEvents: IfoodFinancialEvent[];
};

/**
 * Motivo de cancelamento vindo do catalogo DINAMICO do parceiro. `code` e o
 * que volta no `requestCancellation`; `description` e o texto que a UI exibe
 * — sempre o do parceiro, nunca um texto local (hardcode reprova homologacao).
 */
export type IfoodCancellationReason = {
  code: string;
  description: string;
};

/** Resposta a uma disputa da Plataforma de Negociacao. */
export type IfoodDisputeResponse =
  /**
   * ACEITE. O corpo so vai quando o HANDSHAKE_DISPUTE trouxe
   * `metadata.acceptCancellationReasons` — e ai a doc EXIGE `reason` entre os
   * codigos daquela lista (`detailReason` e o texto livre opcional). Ate
   * 03/09/2026 o aceite serializava literalmente `'{}'` sempre, entao toda
   * disputa com lista de motivos voltava 400
   * DISPUTE_REQUIRED_FIELDS_WERE_NOT_SENT — o mesmo erro que o reject ja
   * conhecia — com prazo correndo e reembolso na ponta.
   *
   * O corpo e TIPADO (nao `Record<string, unknown>` como o do reject e o da
   * contraproposta) justamente porque a doc fecha a lista de campos: mandar
   * um aceite com corpo e sem `reason` nao pode nem compilar.
   */
  | { kind: 'ACCEPT'; body?: { reason: string; detailReason?: string } }
  /**
   * A sonda provou que o parceiro EXIGE `reason` no reject (400
   * DISPUTE_REQUIRED_FIELDS_WERE_NOT_SENT sem ele) — o body carrega
   * `{reason}`; sem body a chamada vai mesmo assim e a reclamacao descrita
   * volta para o operador.
   */
  | { kind: 'REJECT'; body?: Record<string, unknown> }
  /**
   * Contraproposta: REFUND com valor ou ADDITIONAL_TIME com minutos.
   * `body.alternativeId` (do metadata do HANDSHAKE_DISPUTE) decide o caminho;
   * o restante do corpo (`type`, `metadata`, `amount`...) passa CRU para o
   * parceiro — o shape aceito depende do cenario da disputa.
   */
  | { kind: 'ALTERNATIVE'; body: Record<string, unknown> };

/**
 * Validacao explicavel do status da loja (is-connected, opening-hours,
 * catalog-enabled...). O `message` do parceiro vem como OBJETO
 * `{title, subtitle, ...}` (provado por sonda); aqui vira o texto do title —
 * versoes da doc mostram string pura e o parser aceita as duas.
 */
export type IfoodMerchantValidation = {
  id: string;
  state: string;
  message: string | null;
};

/**
 * Status operacional da loja, POR operacao (delivery, takeout...).
 *
 * `state` e OK|WARNING|CLOSED|ERROR|UNAVAILABLE; `reopenable` chega como
 * objeto `{reopenable: boolean, ...}` e vira o booleano cru: `false` num
 * estado fechado significa penalidade automatica que NAO reabre via API — a
 * UI precisa desse aviso antes de oferecer "Reabrir agora".
 */
export type IfoodMerchantOperationStatus = {
  operation: string;
  salesChannel: string | null;
  state: string;
  available: boolean | null;
  reopenable: boolean | null;
  /** `message.title` da operacao ("Loja aberta") — linguagem do parceiro. */
  title: string | null;
  validations: IfoodMerchantValidation[];
};

/**
 * Pausa programada (interruption).
 *
 * `start`/`end` saem daqui em ISO-8601 UTC **com `Z`**: o parceiro devolve o
 * mesmo instante sem sufixo de fuso ("2026-07-31T22:25:05.452") e o adapter
 * normaliza (ver `interruptionInstant`) para que `new Date(end)` valha em
 * qualquer consumidor. `null` quando o parceiro omite o campo — nunca uma
 * data inventada.
 */
export type IfoodMerchantInterruption = {
  id: string;
  description: string | null;
  start: string | null;
  end: string | null;
};

/** Turno de funcionamento: `start` "HH:MM:SS" + `duration` em MINUTOS. */
export type IfoodOpeningHoursShift = {
  dayOfWeek: string;
  start: string;
  duration: number;
};

export type IfoodOpeningHours = {
  storeId: string | null;
  shifts: IfoodOpeningHoursShift[];
};

/**
 * Item da LISTA de merchants que a credencial enxerga (checklist Merchant do
 * iFood, item 1: `GET /merchants` com id, name, corporateName).
 *
 * Shape da DOC PUBLICA — NAO confirmado por sonda: o `testConnection` so
 * conta a lista, nunca leu os campos. Por isso tudo alem do `id` e nullable.
 */
export type IfoodMerchantListing = {
  id: string;
  name: string | null;
  corporateName: string | null;
};

/**
 * Operacao declarada no CADASTRO da loja (delivery/takeout/indoor...).
 *
 * A doc publica mostra `{name, salesChannels[]}`; versoes antigas falavam em
 * `type`/`salesChannel`. O parser aceita os dois dialetos porque o shape
 * NAO foi confirmado por sonda — e uma chave trocada nao pode esconder a
 * operacao inteira da tela de homologacao.
 */
export type IfoodMerchantOperation = {
  name: string;
  salesChannels: string[];
  salesChannelAvailability?: Array<{ name: string; enabled: boolean | null }>;
};

/**
 * Endereco do cadastro. So o que o parceiro mandou: campo ausente e `null`,
 * nunca um valor inventado. `district` da doc vira `neighborhood` aqui (e
 * `neighborhood` cru tambem e aceito).
 */
export type IfoodMerchantAddress = {
  street: string | null;
  number: string | null;
  complement: string | null;
  neighborhood: string | null;
  city: string | null;
  state: string | null;
  postalCode: string | null;
  country: string | null;
  latitude: number | null;
  longitude: number | null;
};

/**
 * Detalhe do merchant (`GET /merchants/{merchantId}`), saneado.
 *
 * Campos documentados sao preservados quando presentes e validos; sua
 * ausencia nunca e preenchida com um valor inventado.
 */
export type IfoodMerchantDetails = {
  id: string;
  name: string | null;
  corporateName: string | null;
  description: string | null;
  type: string | null;
  status: string | null;
  averageTicketCents?: number;
  exclusive?: boolean;
  createdAt?: string;
  operations: IfoodMerchantOperation[];
  address: IfoodMerchantAddress | null;
};

/** Resposta ja publicada pela loja numa avaliacao. */
export type IfoodReviewAnswer = {
  text: string | null;
  createdAt: string | null;
};

/**
 * Uma mensagem da conversa da avaliacao (`replies[]` do contrato do Review
 * v2): `from` e MERCHANT (a loja) ou CUSTOMER (o cliente), cru como veio.
 */
export type IfoodReviewReply = {
  text: string;
  from: string | null;
  createdAt: string | null;
};

/** Pedido avaliado (`order{id, shortId, createdAt}` do contrato). */
export type IfoodReviewOrderRef = {
  id: string | null;
  shortId: string | null;
  createdAt: string | null;
};

/** Pergunta da pesquisa (`questions[]{id,type,title,answers[]{id,title}}`). */
export type IfoodReviewQuestion = {
  id: string | null;
  type: string | null;
  title: string | null;
  answers: { id: string | null; title: string | null }[];
};

/**
 * Uma avaliacao da loja (modulo Review v2.0).
 *
 * `raw` carrega o objeto CRU do parceiro porque o espelho guarda `payload`
 * Json: sem ele, quem persiste teria que refazer a chamada para gravar o que
 * ja veio nesta pagina.
 *
 * Shape do item: o contrato oficial (lido pelo dono em 06/10/2026 no portal
 * do desenvolvedor) traz `id`, `status`, `replies[]`, `version`, `visibility`,
 * `score`, `comment`, `createdAt`, `order{id, shortId, createdAt}`,
 * `questions[]`, `surveyId` e `customerName`. A loja de teste continua com
 * ZERO avaliacoes, entao nenhum desses nomes foi visto em dado real: o parser
 * le os nomes do contrato PRIMEIRO, mantem as variantes plausiveis como
 * reserva e devolve `null` no que nao reconhecer, em vez de inventar. Ver
 * `IFOOD_REVIEW_ITEM_SHAPE`.
 */
export type IfoodReview = {
  id: string;
  rating: number | null;
  comment: string | null;
  customerName: string | null;
  orderId: string | null;
  createdAt: string | null;
  answered: boolean;
  answer: IfoodReviewAnswer | null;
  surveyId: string | null;
  /**
   * Estado CRU do parceiro (CREATED, NOT_REPLIED, REPLIED, PUBLISHED,
   * DISCARDED, INVALID). Cru de proposito: e ele que diz se o POST de
   * resposta vai ser aceito, e traduzir aqui esconderia um estado novo.
   */
  status: string | null;
  visibility: string | null;
  /** Numero do parceiro vira texto: e versao, nao quantidade. */
  version: string | null;
  replies: IfoodReviewReply[];
  order: IfoodReviewOrderRef | null;
  questions: IfoodReviewQuestion[];
  raw: Record<string, unknown>;
};

export type IfoodReviewsPage = {
  items: IfoodReview[];
  page: number;
  size: number;
  /**
   * O `pageSize` que FOI ENVIADO ao parceiro. Difere de `size` (o ecoado)
   * quando o parceiro capa a pagina — e e a prova, na tela, de que o pedido
   * de 100 saiu como 100.
   */
  requestedSize: number;
  hasNextPage: boolean;
  /** Do `addCount=true`; ausente vira null (nunca 0, que seria "loja sem avaliacao"). */
  total: number | null;
  pageCount: number | null;
};

export type IfoodReviewSummary = {
  average: number | null;
  /** `totalReviewsCount` do contrato: todas as avaliacoes. */
  count: number | null;
  /** `validReviewsCount`: so as que contam na nota (sem moderadas). */
  validCount: number | null;
  distribution: Record<string, number> | null;
};

export type IfoodReviewSummaryResult =
  | IfoodReviewSummary
  /** 404 `Summary not found`: loja ainda sem resumo. Estado, nao erro. */
  | { unavailable: true; reason: 'NO_SUMMARY' };

/**
 * Cotacao de entrega do Sob Demanda (Shipping v1.0).
 *
 * Shape CONFIRMADO por sonda na loja de teste (2026-07-31), inclusive as
 * unidades — que sao a parte facil de errar:
 * - `id` e o quoteId (nao existe campo `quoteId` no corpo);
 * - `quote.netValue` e o valor JA com desconto/acrescimo, em unidade
 *   monetaria (9.99), e vira `feeCents`;
 * - `deliveryTime.{min,max}` vem em SEGUNDOS (1200/1800 na porta da loja,
 *   3847/4447 a 10,5km) — ler como minutos anunciaria 20 HORAS de entrega;
 * - `distance` vem em METROS e e a distancia de ROTA, nao a linha reta
 *   (997m para 555m de linha reta);
 * - `expirationAt` (nao `expiresAt`) e ~24h depois do `createdAt`.
 */
export type IfoodDeliveryQuote = {
  unavailable: false;
  quoteId: string;
  feeCents: number | null;
  /** Ponta ALTA da janela: prometer a baixa e prometer o melhor caso. */
  etaMinutes: number | null;
  etaMinMinutes: number | null;
  etaMaxMinutes: number | null;
  distanceMeters: number | null;
  expiresAt: string | null;
};

export type IfoodDeliveryQuoteResult =
  | IfoodDeliveryQuote
  | {
      unavailable: true;
      /**
       * `NO_COVERAGE`: `DeliveryDistanceTooHigh` ou `ServiceAreaMismatch` —
       * os dois codigos provados por sonda para endereco fora da area.
       * `ORDER_STATUS_INVALID`: `OrderStatusInvalid`/`RequestDriverUnavailable`
       * — o pedido existe mas nao esta num estado que aceite entregador.
       */
      reason: 'NO_COVERAGE' | 'ORDER_STATUS_INVALID';
      detail: string;
    };

export type IfoodSafeDeliveryResult =
  | { unavailable: false; score: number | null; rules: unknown[] | null }
  /** 200 com corpo `null` (provado) ou 404: nao ha score para este pedido. */
  | { unavailable: true; reason: 'NO_SCORE' | 'NOT_FOUND' };

/**
 * REGISTRO DE PEDIDO EXTERNO — entrada em vocabulario NOSSO (centavos
 * inteiros, endereco estruturado, telefone ja repartido).
 *
 * Estruturalmente igual ao `ShippingExternalOrderInput` de
 * `channel-shipping.service.ts` (contrato (2) da onda 3, pinado entre os
 * agentes). Duplicado de proposito: o adapter NAO importa do core — a
 * dependencia so anda no sentido core -> adapter, e o core consome estes
 * metodos por duck-typing.
 */
export type ShippingExternalOrderInput = {
  /** De quem e este pedido do nosso lado. `deliveryOrderId` precisa ser UUID:
   *  e a semente do `items[].id` (ver `IFOOD_EXTERNAL_ORDER_EVIDENCE.itemId`). */
  reference: { deliveryOrderId: string; code: string };
  quoteId: string;
  customer: {
    name: string;
    phone: { countryCode: string; areaCode: string; number: string };
  };
  delivery: {
    address: {
      street: string;
      number: string;
      complement: string | null;
      district: string | null;
      city: string;
      state: string;
      postalCode: string;
      country: string;
      /** Linha livre da entrega. SEM slot provado no parceiro — ver o comentario
       *  de `buildShippingExternalOrderPayload`. */
      formatted: string;
      latitude: number;
      longitude: number;
    };
  };
  items: ShippingExternalOrderItem[];
  merchantFeeCents: number;
  /** Total do pedido. SEM slot provado no parceiro — ver o builder. */
  totalCents: number;
};

export type ShippingExternalOrderItem = {
  /** UUID do produto quando existe. Ausente = derivado deterministicamente. */
  id?: string | null;
  /** SKU da casa, quando existe (`items[].externalCode`, string). */
  externalCode?: string | null;
  name: string;
  quantity: number;
  unitPriceCents: number;
  totalCents: number;
};

/** O corpo pronto para o parceiro. Opaco para quem chama. */
export type ShippingExternalOrderPayload = Record<string, unknown>;

export type IfoodExternalOrderResult = {
  /** UUID do pedido no iFood — chave dos eventos REQUEST_DRIVER_* e do
   *  cancelamento. Sem ele o pedido existe la e some daqui. */
  externalOrderId: string;
  /** https://meupedido.ifood.com.br/{id} — o link que vai para o CLIENTE. */
  trackingUrl: string | null;
};

/**
 * De qual reclamacao LITERAL do parceiro cada campo do corpo saiu.
 *
 * Isto nao e documentacao decorativa: e a regra "campo sem reclamacao nao
 * entra" escrita em codigo. Textos colhidos na sonda de 2026-07-31 contra
 * `POST /shipping/v1.0/merchants/{merchantId}/orders` na loja de teste.
 *
 * Dois formatos de reclamacao, e a diferenca entre eles E a tecnica que
 * mapeou o corpo inteiro sem nunca cria-lo:
 * - `details` PREENCHIDO = o JSON desserializou e a VALIDACAO reprovou
 *   ("X is a required field", "Field X must be 0 or greater.");
 * - `details` com `Unmarshal type error: expected=..., field=...` = a chave
 *   EXISTE no struct do parceiro e recebeu o tipo errado. Chave inexistente e
 *   silenciosamente ignorada, entao mandar um tipo incompativel numa chave
 *   candidata e um teste de EXISTENCIA sem efeito nenhum do outro lado.
 */
export const IFOOD_EXTERNAL_ORDER_EVIDENCE = {
  delivery: '400: "Delivery is a required field"',
  customer: '400: "Customer is a required field"',
  items: '400: "Items is a required field" / "Field Items min length is 1."',
  merchantFee:
    '400: "MerchantFee is a required field" / "Field MerchantFee must be 0 or greater."',
  deliveryAddress: '400: "DeliveryAddress is a required field"',
  coordinates:
    '400: "Coordinates is a required field" -> "Latitude is a required field", "Longitude is a required field"',
  postalCode: '400: "PostalCode is a required field"',
  streetNumber: '400: "StreetNumber is a required field"',
  streetName: '400: "StreetName is a required field"',
  neighborhood: '400: "Neighborhood is a required field"',
  city: '400: "City is a required field"',
  state: '400: "State is a required field"',
  country:
    '400: "Country is a required field" / "Field Country length must be 2."',
  complement:
    '400: "Unmarshal type error: expected=string, got=object, field=delivery.deliveryAddress.complement"',
  quoteId:
    '400: "Unmarshal type error: expected=string, got=number, field=delivery.quoteId" / "QuoteID must be a valid UUID"',
  customerName: '400: "Name is a required field" (inclusive com string vazia)',
  phoneCountryCode:
    '400: "CountryCode is a required field" / "CountryCode must be a valid numeric value"',
  phoneAreaCode:
    '400: "AreaCode is a required field" / "AreaCode must be a valid numeric value"',
  phoneNumber:
    '400: "Number is a required field" / "Number must be a valid numeric value"',
  itemId: '400: "ID is a required field" / "ID must be a valid UUID"',
  itemName: '400: "Name is a required field"',
  itemQuantity:
    '400: "Quantity is a required field" (com 0) / "Field Quantity must be greater than 0." (com -1)',
  itemUnitPrice: '400: "Field UnitPrice must be 0 or greater."',
  itemTotalPrice: '400: "Field TotalPrice must be 0 or greater."',
  itemExternalCode:
    '400: "Unmarshal type error: expected=string, got=object, field=items.externalCode"',
  displayId:
    '400: "Unmarshal type error: expected=string, got=object, field=displayId" / "Field DisplayID max length is 4"',
} as const satisfies Readonly<Record<string, string>>;

/**
 * Campos que a sonda testou e o parceiro IGNOROU (chave inexistente: o corpo
 * desserializou e a reclamacao voltou identica a de antes). Ficam registrados
 * porque a proxima pessoa vai ter a mesma ideia — e porque um deles e o
 * motivo de dois campos da entrada nao aparecerem no corpo.
 */
export const IFOOD_EXTERNAL_ORDER_REJECTED_FIELDS = [
  'delivery.deliveryAddress.formattedAddress',
  'delivery.deliveryDateTime',
  'delivery.orderAmount',
  'delivery.deliveryFee',
  'delivery.observations',
  'customer.documentNumber',
  'customer.email',
  'items[].observations',
  'items[].externalId',
  'total',
  'orderId',
  'externalCode',
] as const;

/**
 * Adapter do iFood (Merchant API) — leitura E escrita do ciclo do pedido.
 *
 * Mesma arquitetura dos demais adapters: OAuth client_credentials com o
 * segredo fora do banco, transporte injetável (testável sem rede) e registros
 * canônicos ORDER. O stream usa o endpoint de polling de eventos do
 * marketplace; cada evento de pedido vira um GET de detalhes e um UPSERT
 * canônico.
 *
 * ===========================================================================
 * ATÉ 29/08/2026 ESTE BLOCO DIZIA "espelho READ_ONLY" E AFIRMAVA QUE O
 * ACKNOWLEDGMENT "fica DESLIGADA nesta versão read-only". ISSO DESCREVIA
 * JULHO E JÁ ERA FALSO HÁ SEMANAS.
 * ===========================================================================
 *
 * O texto obsoleto não é cosmético: quem lê o cabeçalho para decidir o que
 * falta construir reconstrói o que já existe. O mesmo parágrafo vivia em
 * `docs/plano-apex-total.md` e foi corrigido lá pelo mesmo motivo.
 *
 * O que o adapter FAZ hoje, para o cabeçalho parar de mentir:
 *
 * - **Acknowledgment LIGADO.** `ACKNOWLEDGE_EVENTS` envia os ids consumidos em
 *   lotes de até `IFOOD_MAX_ACK_IDS` (2000, teto do parceiro), DEPOIS do
 *   commit da página. Sem ack a fila do parceiro nunca drena e a taxa de ack
 *   (mínimo 95%) cai — o iFood aplica throttling automático antes mesmo das
 *   sanções da política de uso indevido.
 * - **Escrita do ciclo do pedido:** `ACCEPT_ORDER` (confirm),
 *   `START_PREPARATION`, `READY_TO_PICKUP`, `DISPATCH_ORDER`,
 *   `REQUEST_CANCELLATION` e as respostas ao cancelamento pedido pelo cliente
 *   (`ACCEPT_/DENY_CONSUMER_CANCELLATION`) — ver `sendCommand`.
 * - **Escrita de catálogo:** publicação de item, `PATCH` de status (86) e de
 *   preço, criação de seção.
 * - **Escrita de logística reversa** (`REPORT_*`), **resposta a avaliação**
 *   (`ANSWER_REVIEW`) e **Sob Demanda** (`REQUEST_DRIVER`,
 *   `CANCEL_DRIVER_REQUEST`).
 *
 * O que continua valendo do texto antigo: o UPSERT canônico é idempotente, e
 * é por isso que um evento reentregue (antes do ack, ou por falha de
 * persistência) não duplica pedido.
 *
 * `mode = 'READ_ONLY'` continua declarado, e não é contradição: ele descreve a
 * INGESTÃO (o pedido do parceiro é espelhado, nunca reescrito por aqui). Quem
 * autoriza cada escrita de saída é a matriz de autoridade por conexão, não
 * este campo — ver `integration-authority.ts`.
 */

const IFOOD_BASE_URL = 'https://merchant-api.ifood.com.br';
const TOKEN_PATH = '/authentication/v1.0/oauth/token';
const EVENTS_PATH = '/events/v1.0/events:polling';
const ACKNOWLEDGMENT_PATH = '/events/v1.0/events/acknowledgment';
const ORDER_PATH = (id: string) => `/order/v1.0/orders/${id}`;
/**
 * Teto de sanidade da lista de complementos de UM item.
 *
 * Nao e economia de bytes: e a mesma protecao do `items.slice(0, 100)` contra
 * payload absurdo. O numero fica ALTO de proposito — um item real de cardapio
 * nao passa de uma duzia de opcoes, e cortar complemento e cortar exatamente
 * a linha que pode ser "sem amendoim".
 */
const MAX_ITEM_OPTIONS = 50;
/** Profundidade maxima do aninhamento de `customizations`. */
const MAX_OPTION_DEPTH = 3;
const MERCHANTS_PATH = '/merchant/v1.0/merchants';
/**
 * Modulo Merchant (Onda 2) — status operacional, pausas programadas
 * (interruptions) e horarios de funcionamento. Shapes e vereditos confirmados
 * por sonda na loja de teste em 2026-07-31 (probe-merchant-wave2*.mjs):
 * - status: lista POR OPERACAO com `validations` explicaveis (is-connected,
 *   opening-hours...). A validation `is-connected` depende do POLLING de
 *   eventos nos ultimos ~30s: parar de pollar marca a loja offline e ela para
 *   de receber pedidos.
 * - interruptions: POST 201 {id}; janela IDENTICA repete o MESMO id com 201
 *   (idempotencia do parceiro) — o 409 InterruptionOverlap documentado fica
 *   para sobreposicao real. DELETE 204 reabre na hora, mas logo apos criar
 *   responde 409 RecentlyCreatedInterruption que RESOLVE SOZINHO (o mesmo
 *   DELETE respondeu 204 ~70s depois); id inexistente responde 404
 *   InterruptionNotFound. A LISTA e eventualmente consistente (~5-15s) e
 *   guarda pausas expiradas por horas, e as datas vem UTC sem `Z` — os tres
 *   detalhes viram bug de tela se ignorados; ver `listInterruptions`.
 * - status: NAO reflete pausa ativa (102s de pausa com `state=OK`); ver
 *   `fetchMerchantStatus`.
 * - opening-hours: GET {storeId, shifts}; PUT SUBSTITUI A SEMANA INTEIRA e
 *   dia omitido = FECHADO no iFood (provado: PUT re-enviando o que o GET
 *   devolveu respondeu 201 recriando todos os turnos com ids NOVOS — mandar
 *   o id antigo nao preserva nada).
 */
const MERCHANT_STATUS_PATH = (merchantId: string) =>
  `${MERCHANTS_PATH}/${merchantId}/status`;
const INTERRUPTIONS_PATH = (merchantId: string) =>
  `${MERCHANTS_PATH}/${merchantId}/interruptions`;
const INTERRUPTION_PATH = (merchantId: string, interruptionId: string) =>
  `${INTERRUPTIONS_PATH(merchantId)}/${interruptionId}`;
const OPENING_HOURS_PATH = (merchantId: string) =>
  `${MERCHANTS_PATH}/${merchantId}/opening-hours`;
/**
 * Checklist Merchant do iFood, item 1: lista paginada de merchants e detalhe
 * de UM merchant. Caminhos da DOC PUBLICA (`GET /merchants?page&size` e
 * `GET /merchants/{merchantId}`) — NAO confirmados por sonda: ate aqui o
 * adapter so chamava `GET /merchants` sem paginacao, para contar, no
 * `testConnection`. Os shapes de resposta tambem vem da doc; ver
 * `IfoodMerchantListing` e `IfoodMerchantDetails`.
 */
const MERCHANTS_LIST_PATH = (page: number, size: number) =>
  `${MERCHANTS_PATH}?page=${page}&size=${size}`;
const MERCHANT_DETAILS_PATH = (merchantId: string) =>
  `${MERCHANTS_PATH}/${merchantId}`;
/** Teto de `size` da lista: a doc fala em ate 100 por pagina. */
const MERCHANTS_LIST_MAX_SIZE = 100;
/**
 * Catalogo do merchant. Recebe o UUID, nunca o id numerico de exibicao do
 * portal — o numerico e legado e a API responde 404 ou erro de formato.
 */
const CATALOGS_PATH = (merchantId: string) =>
  `/catalog/v2.0/merchants/${merchantId}/catalogs`;
/**
 * Categorias do catalogo.
 *
 * `includeItems=true` NAO e opcional para o nosso uso: sem ele a API responde
 * `items: []` em toda categoria, mesmo cheia. O plano de publicacao leria o
 * catalogo como vazio, classificaria todo item como CREATE e receberia 409
 * "already exist" em cada republicacao.
 *
 * O nome e camelCase. `include_items` tambem responde 200 — e devolve as
 * categorias com `items` vazio, que e o modo silencioso de estar errado.
 */
const CATEGORIES_PATH = (merchantId: string, catalogId: string) =>
  `/catalog/v2.0/merchants/${merchantId}/catalogs/${catalogId}/categories`;
const CATEGORIES_WITH_ITEMS_PATH = (merchantId: string, catalogId: string) =>
  `${CATEGORIES_PATH(merchantId, catalogId)}?includeItems=true`;
const ITEMS_PATH = (merchantId: string) =>
  `/catalog/v2.0/merchants/${merchantId}/items`;
/** Disponibilidade em lote, por `externalCode` — o nosso id de produto. */
const ITEM_STATUS_PATH = (merchantId: string) =>
  `/catalog/v2.0/merchants/${merchantId}/items/status`;
/**
 * Preco em lote, pelo `itemId` DO PARCEIRO (mesma regra do status: o corpo
 * sem `itemId` volta 400). `{ itemId, price: { value } }` — o MESMO formato
 * de preco que o `PUT /items` da publicacao envia e que o parceiro aceita.
 */
const ITEM_PRICE_PATH = (merchantId: string) =>
  `/catalog/v2.0/merchants/${merchantId}/items/price`;
/**
 * O "86" do COMPLEMENTO (03/09/2026). Dois criterios NOMEADOS da homologacao
 * do modulo Catalogo — "alterar o status do complemento" e "alterar o preco do
 * complemento" — que o PATCH de item nao cobre: pausar o "X-Bacon" nao pausa o
 * complemento "Adicionar bacon" dentro dos OUTROS lanches.
 *
 * O alvo e o `optionId`, e ele e o NOSSO id de `Modifier`: a publicacao envia
 * `options[].id = localModifierId` no PUT do item e o parceiro guarda esse id
 * (e a mesma premissa que `sameOptionGroups` ja usava para comparar grupos
 * "casando por id — os ids la sao os nossos").
 *
 * LEITURA ESCOLHIDA (a doc publica lista mais campos do que enviamos): o corpo
 * documentado tem tambem `parentCustomizationOptionId` e `statusByCatalog` /
 * `priceByCatalog`. Nenhum dos dois e enviado aqui, e a omissao e deliberada:
 * `parentCustomizationOptionId` so existe para opcao de PIZZA/customizacao,
 * que o MaWall nao publica (todo item sobe como DEFAULT), e o par
 * `*ByCatalog` e o catalogo por CONTEXTO (Indoor / Cardapio Digital), que a
 * publicacao tambem nao alcanca — mandar um campo por contexto que nao
 * gerenciamos escreveria numa vitrine que ninguem aqui le. Sem eles, o efeito
 * e GLOBAL, que e exatamente o que a pausa por falta de insumo quer.
 */
const OPTION_STATUS_PATH = (merchantId: string) =>
  `/catalog/v2.0/merchants/${merchantId}/options/status`;
const OPTION_PRICE_PATH = (merchantId: string) =>
  `/catalog/v2.0/merchants/${merchantId}/options/price`;
/**
 * Estado do LOTE devolvido pelos PATCH de catalogo. Ver `settleCatalogBatch`:
 * o 2xx do PATCH significa ACEITO PARA PROCESSAR, e so este GET diz aplicado.
 */
const CATALOG_BATCH_PATH = (merchantId: string, batchId: string) =>
  `/catalog/v2.0/merchants/${merchantId}/batch/${encodeURIComponent(batchId)}`;
/**
 * Esperas entre as consultas ao lote, em ms. Quatro consultas no total (a
 * primeira e imediata) e ate 1,7 s de espera por comando.
 *
 * O teto e curto de proposito: o escoamento leva ate 20 comandos por rodada, e
 * um orcamento generoso aqui viraria um drain de minutos quando o parceiro
 * estivesse lento. Lote que nao fecha dentro disto nao vira sucesso nem
 * fracasso — vira UNKNOWN, e o diario reagenda (o comando e REPLAY_SAFE).
 */
export const CATALOG_BATCH_POLL_BACKOFF_MS: readonly number[] = [
  200, 500, 1000,
];
export const CATALOG_BATCH_POLL_MAX_WAIT_MS =
  CATALOG_BATCH_POLL_BACKOFF_MS.reduce((total, ms) => total + ms, 0);
/**
 * Esperas entre as releituras do catalogo quando a escrita foi aceita SEM
 * lote. O parceiro reflete a escrita com atraso (medido em 12/11/2026: uma
 * pausa aceita com 2xx so apareceu na listagem segundos depois). Quatro
 * leituras e ate 4,5 s por recurso; o que nao fechar aqui fica para a
 * releitura duravel do diario, nunca vira sucesso por decurso de prazo.
 */
export const CATALOG_NO_BATCH_PROOF_BACKOFF_MS: readonly number[] = [
  500, 1500, 2500,
];
/** O lote existe e RECUSOU o nosso recurso: repetir daria a mesma recusa. */
export const IFOOD_CATALOG_BATCH_FAILED_CODE = 'IFOOD_CATALOG_BATCH_FAILED';
/** O lote saiu e o desfecho e DESCONHECIDO — nunca "aplicado". */
export const IFOOD_CATALOG_BATCH_UNCONFIRMED_CODE =
  'IFOOD_CATALOG_BATCH_UNCONFIRMED';
/**
 * Referencia de uma publicacao `PUT /items` que o parceiro aplicou sem lote,
 * confirmada por leitura nova do catalogo (nao ha `batchId` para guardar).
 */
export const IFOOD_CATALOG_SYNC_PUBLICATION_REF = 'IFOOD_PUT_ITEMS_SYNC';
/** Idem para um PATCH de preco/status aplicado sem lote. */
export const IFOOD_CATALOG_SYNC_PATCH_REF = 'IFOOD_PATCH_ITEM_SYNC';

/** O que o PATCH devolveu como identificador do lote, ou null. */
function readCatalogBatchId(body: unknown): string | null {
  if (!body || typeof body !== 'object') return null;
  const value = (body as Record<string, unknown>).batchId;
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

type CatalogBatchResult = {
  resourceId: string;
  ok: boolean;
  refused: boolean;
  detail: string;
};

type CatalogBatchView = {
  state: 'PROCESSING' | 'COMPLETED' | 'FAILED';
  rawStatus: string;
  failureCount: number;
  results: CatalogBatchResult[];
};

function catalogPublicationResourceIds(payload: unknown): string[] {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload))
    return [];
  const value = payload as Record<string, unknown>;
  const resources: unknown[] = [value.item];
  for (const key of ['products', 'optionGroups', 'options']) {
    if (!Array.isArray(value[key])) return [];
    resources.push(...(value[key] as unknown[]));
  }
  const ids = resources.map((resource) =>
    resource && typeof resource === 'object' && !Array.isArray(resource)
      ? (resource as Record<string, unknown>).id
      : null,
  );
  return ids.some((id) => typeof id !== 'string' || !id)
    ? []
    : [...new Set(ids as string[])];
}

/**
 * O primeiro campo que veio como TEXTO, ou string vazia.
 *
 * `String(x ?? y ?? '')` daria "[object Object]" quando o parceiro mandasse um
 * objeto onde esperamos texto — e "[OBJECT OBJECT]" nao casa com status nenhum
 * do vocabulario, entao a duvida viraria PROCESSING sem ninguem entender por
 * que. Campo que nao e texto e campo AUSENTE.
 */
function readBatchText(...values: unknown[]): string {
  for (const value of values) {
    if (typeof value === 'string') return value;
  }
  return '';
}

/**
 * Le o corpo do GET do lote sem inventar nada.
 *
 * Status desconhecido cai em PROCESSING (e nao em COMPLETED) porque a duvida
 * tem de custar uma espera, nunca um sucesso: um valor novo no vocabulario do
 * parceiro nao pode carimbar SUCCEEDED num item que ninguem confirmou.
 *
 * O sucesso de cada linha e afirmativo: so `SUCCESS`/`SUCCEEDED`/`OK` contam
 * como aplicado. Campo ausente vira falha, pelo mesmo motivo.
 */
function readCatalogBatchView(body: unknown): CatalogBatchView {
  const source = (body ?? {}) as Record<string, unknown>;
  const conflictingStatus =
    typeof source.status === 'string' &&
    typeof source.batchStatus === 'string' &&
    source.status.trim().toUpperCase() !==
      source.batchStatus.trim().toUpperCase();
  const rawStatus = readBatchText(source.status, source.batchStatus)
    .trim()
    .toUpperCase();
  const state: CatalogBatchView['state'] = conflictingStatus
    ? 'PROCESSING'
    : rawStatus === 'COMPLETED' ||
        rawStatus === 'FINISHED' ||
        rawStatus === 'DONE'
      ? 'COMPLETED'
      : rawStatus === 'FAILED' || rawStatus === 'ERROR'
        ? 'FAILED'
        : 'PROCESSING';
  const rawResults = Array.isArray(source.results)
    ? (source.results as Array<Record<string, unknown>>)
    : [];
  const results = rawResults.map((entry) => {
    const conflictingVerdict =
      typeof entry.result === 'string' &&
      typeof entry.status === 'string' &&
      entry.result.trim().toUpperCase() !== entry.status.trim().toUpperCase();
    const conflictingIdentity =
      typeof entry.resourceId === 'string' &&
      typeof entry.id === 'string' &&
      entry.resourceId !== entry.id;
    const verdict = (
      conflictingVerdict ? '' : readBatchText(entry.result, entry.status)
    )
      .trim()
      .toUpperCase();
    return {
      resourceId: conflictingIdentity
        ? ''
        : readBatchText(entry.resourceId, entry.id),
      ok: verdict === 'SUCCESS' || verdict === 'SUCCEEDED' || verdict === 'OK',
      refused: ['ERROR', 'FAILED', 'FAILURE', 'REJECTED'].includes(verdict),
      detail: verdict
        ? `${verdict}: ${describeProviderError(entry.error ?? entry.message ?? entry)}`
        : describeProviderError(entry),
    };
  });
  const failureCount = Number(source.failureCount);
  return {
    state,
    rawStatus: rawStatus || 'SEM STATUS',
    failureCount: Number.isFinite(failureCount) ? failureCount : 0,
    results,
  };
}

/** O que a consulta ao lote concluiu sobre o NOSSO recurso. */
type CatalogBatchSettlement =
  /** O PATCH nao devolveu lote: vale a leitura antiga (2xx = aplicado). */
  | { kind: 'NO_BATCH' }
  /** O lote fechou e aplicou o nosso recurso. */
  | { kind: 'CONFIRMED'; batchId: string }
  /** O lote fechou e recusou o nosso recurso. */
  | { kind: 'REFUSED'; error: string }
  /** O lote nao respondeu a tempo, ou nao falou do nosso recurso. */
  | { kind: 'UNCONFIRMED'; error: string };
/** Upload de imagem de catalogo. Devolve o caminho relativo do arquivo. */
const IMAGE_UPLOAD_PATH = (merchantId: string) =>
  `/catalog/v2.0/merchants/${merchantId}/image/upload`;
/**
 * Posicao do entregador (logistica DO IFOOD). So responde depois do
 * ASSIGN_DRIVER; antes disso devolve 404 `TrackNotFound` — que e ESTADO
 * ("ninguem alocado ainda"), nunca erro. Rate limit do parceiro: 1 req/30s
 * por pedido; o cache fica em quem chama, o adapter e sem estado.
 */
const TRACKING_PATH = (orderId: string) =>
  `/order/v1.0/orders/${orderId}/tracking`;
/** Confere o codigo que o ENTREGADOR informa na COLETA (deliveredBy=IFOOD). */
const VALIDATE_PICKUP_CODE_PATH = (orderId: string) =>
  `/order/v1.0/orders/${orderId}/validatePickupCode`;
/**
 * Confirma a ENTREGA na porta (codigo do CLIENTE). Depois do sucesso o
 * proprio iFood conclui o pedido — nao disparar CONCLUDE em cima.
 */
const VERIFY_DELIVERY_CODE_PATH = (orderId: string) =>
  `/order/v1.0/orders/${orderId}/verifyDeliveryCode`;
/**
 * Motivos de cancelamento ACEITOS AGORA para este pedido. A lista e DINAMICA
 * por estado do pedido — hardcode reprova homologacao: o que a UI exibe tem
 * que vir SEMPRE daqui.
 */
const CANCELLATION_REASONS_PATH = (orderId: string) =>
  `/order/v1.0/orders/${orderId}/cancellationReasons`;
/**
 * Pedido de cancelamento. Resultado ASSINCRONO: o veredito chega como evento
 * CANCELLED ou CANCELLATION_REQUEST_FAILED no polling — o 202 daqui so
 * significa "o parceiro vai decidir".
 */
const REQUEST_CANCELLATION_PATH = (orderId: string) =>
  `/order/v1.0/orders/${orderId}/requestCancellation`;
/**
 * Resposta da loja ao cancelamento pedido pelo CLIENTE
 * (CONSUMER_CANCELLATION_REQUESTED). 202 = registrada; o desfecho chega como
 * CONSUMER_CANCELLATION_ACCEPTED/DENIED (e o CAN, no aceite) pelo polling.
 * 409 = o parceiro JA decidiu (a loja respondeu antes, ou o prazo venceu e
 * ele decidiu sozinho): repetir nao muda nada. Caminhos da doc publica
 * (NAO provados por sonda ate a primeira execucao real).
 */
const CONSUMER_CANCELLATION_DECISION_PATH = (
  orderId: string,
  action: 'acceptCancellation' | 'denyCancellation',
) => `/order/v1.0/orders/${orderId}/${action}`;
/**
 * Plataforma de Negociacao (handshake). Responder ANTES do `expiresAt` do
 * evento HANDSHAKE_DISPUTE; a resolucao chega como HANDSHAKE_SETTLEMENT.
 *
 * Caminhos CONFIRMADOS por sonda no sandbox em 2026-07-31 (disputeId
 * inexistente distingue rota de entidade: rota errada responde 404 "no Route
 * matched"; rota certa responde 400 DISPUTE_NOT_FOUND):
 * - POST .../disputes/{id}/accept -> a rota EXISTE e busca a disputa. So
 *   isso. ATE 03/09/2026 ESTE COMENTARIO DIZIA QUE A SONDA VALIDOU O CORPO
 *   `{}` DO ACCEPT, E ISSO ERA FALSO: com disputeId inexistente o parceiro
 *   responde DISPUTE_NOT_FOUND ANTES de olhar o corpo, entao o corpo do
 *   aceite NUNCA foi exercitado. Quem manda no corpo e a doc da Plataforma
 *   de Negociacao: o payload so vai quando o HANDSHAKE_DISPUTE traz
 *   `metadata.acceptCancellationReasons`, e ai `reason` e OBRIGATORIO (um
 *   dos codigos daquela lista) com `detailReason` opcional. Numa disputa de
 *   verdade um 400 aqui e prazo escoando e reembolso na ponta;
 * - POST .../disputes/{id}/reject exige body {reason} (400
 *   DISPUTE_REQUIRED_FIELDS_WERE_NOT_SENT sem ele);
 * - contraproposta NAO e /alternative (404): e POST
 *   .../disputes/{id}/alternatives/{alternativeId} com {type, metadata} —
 *   e para type=REFUND o campo `amount` tambem e exigido. O alternativeId
 *   vem do metadata do HANDSHAKE_DISPUTE.
 */
const DISPUTE_RESPONSE_PATH = (
  disputeId: string,
  action: 'accept' | 'reject',
) => `/order/v1.0/disputes/${disputeId}/${action}`;
const DISPUTE_ALTERNATIVE_PATH = (disputeId: string, alternativeId: string) =>
  `/order/v1.0/disputes/${disputeId}/alternatives/${alternativeId}`;
/**
 * Logistica REVERSA: a frota e NOSSA (deliveredBy=MERCHANT) e o restaurante
 * informa ao iFood quem entrega e onde esta.
 *
 * Caminho CONFIRMADO por sonda no sandbox em 2026-07-31 (pedidos reais do
 * espelho, ver scratchpad/probe-logistics-reverse.mjs):
 * - POST /logistics/v1.0/orders/{id}/assignDriver
 *   {workerName, workerPhone, workerVehicleType} -> 202
 *   (workerPhone precisa ter 9-13 caracteres — 400 InvalidParameter com mais)
 * - POST /logistics/v1.0/orders/{id}/goingToDestination {} -> 202
 * - POST /logistics/v1.0/orders/{id}/arrivedAtDestination {} -> 202
 * As variantes assign-driver, /order/v1.0/.../assignDriver e /driver
 * responderam 404 "no Route matched" — nao usar.
 *
 * OS DOIS DEGRAUS DA ORIGEM (29/08/2026). A escada que a homologacao do modulo
 * Logistics cobra e `assignDriver > goingToOrigin > arrivedAtOrigin > dispatch
 * > arrivedAtDestination`, e ate esta data faltavam `goingToOrigin` e
 * `arrivedAtOrigin` — nao havia como emiti-los nem a mao. Eles entram no mesmo
 * `LOGISTICS_ORDER_PATH`, com a mesma forma dos outros ({} -> 202 esperado):
 * - POST /logistics/v1.0/orders/{id}/goingToOrigin {}
 * - POST /logistics/v1.0/orders/{id}/arrivedAtOrigin {}
 * DIFERENCA DE PROVA, que importa a quem for depurar: os tres de cima tem 202
 * medido na sonda; estes dois vem da DOC do parceiro (sao, alias, os nomes
 * DOCUMENTADOS — `goingToDestination` e o inverso: responde 202 e nao esta na
 * doc). Nunca foram exercitados contra o sandbox; a primeira resposta real
 * chega no diario, com o motivo do parceiro no PERMANENT.
 */
const LOGISTICS_ORDER_PATH = (orderId: string) =>
  `/logistics/v1.0/orders/${orderId}`;
/**
 * Comissao REAL por pedido (Financial v3). Modulo com homologacao PROPRIA:
 * no sandbox responde 404, o que e DOCUMENTADO como esperado — vira o erro
 * tipado `FINANCIAL_UNAVAILABLE` para o job de conciliacao pular com motivo.
 */
const FINANCIAL_EVENTS_PATH = (merchantId: string) =>
  `/financial/v3.0/merchants/${merchantId}/financial-events`;
/**
 * Demais APIs do Financial v3, PROVADAS por sonda no sandbox (22/08/2026)
 * com o header `x-request-homologation: true`:
 * - sales: janela MAXIMA de 8 dias (400 acima disso), paginacao `page`;
 * - reconciliation: `competence=YYYY-MM` -> `{downloadPath, createdAt}` (S3
 *   assinado, CSV.gz com `;`); 404 quando o mes nao tem arquivo;
 * - on-demand: POST 202 `{requestId, competence, merchantId}`; GET do
 *   status `{id, status, competence, downloadPath?}`;
 * - settlements: `beginPaymentDate/endPaymentDate`;
 * - anticipations: `beginCalculationDate/endCalculationDate` (o par de
 *   pagamento responde 400 "calculation or payment").
 */
const FINANCIAL_SALES_PATH = (merchantId: string) =>
  `/financial/v3.0/merchants/${merchantId}/sales`;
const FINANCIAL_RECONCILIATION_PATH = (merchantId: string) =>
  `/financial/v3.0/merchants/${merchantId}/reconciliation`;
const FINANCIAL_ON_DEMAND_PATH = (merchantId: string) =>
  `${FINANCIAL_RECONCILIATION_PATH(merchantId)}/on-demand`;
const FINANCIAL_SETTLEMENTS_PATH = (merchantId: string) =>
  `/financial/v3.0/merchants/${merchantId}/settlements`;
const FINANCIAL_ANTICIPATIONS_PATH = (merchantId: string) =>
  `/financial/v3.0/merchants/${merchantId}/anticipations`;
/** Teto de `sales`: o parceiro recusa janela maior com 400. */
export const IFOOD_SALES_MAX_WINDOW_DAYS = 8;
/** Teto documentado de `financial-events` por consulta. */
export const IFOOD_FINANCIAL_EVENTS_MAX_WINDOW_DAYS = 33;
/**
 * Header que o sandbox exige para o Financial responder com dados de
 * homologacao (sem ele: 404/400). E ambiente, nao configuracao de conexao:
 * ligado no ambiente local durante a homologacao, NUNCA em producao.
 *
 * Le `process.env` porque o adapter nao recebe ConfigService; a chave e
 * DECLARADA no env.schema (`IFOOD_FINANCIAL_HOMOLOGATION_HEADER`, enum
 * true|false, default false) e o preflight de producao reprova o deploy com
 * ela ligada (`FINANCIAL_HOMOLOGATION_HEADER_IN_PRODUCTION`) — a leitura
 * crua aqui nunca alcanca producao com `true`.
 */
export function financialHomologationHeader(): Record<string, string> {
  return process.env.IFOOD_FINANCIAL_HOMOLOGATION_HEADER === 'true'
    ? { 'x-request-homologation': 'true' }
    : {};
}
/**
 * Modulo REVIEW — avaliacoes da loja e resposta ao cliente (Onda 3).
 *
 * A VERSAO E A v2.0, nao a v1.0. Sonda de 2026-07-31 na loja de teste: TODO
 * caminho `/review/v1.0/...` responde **410 Gone** com
 * `"This V1 endpoint has been deprecated. Please use the V2 endpoint"`.
 * Implementar em cima da v1 seria escrever codigo nascido morto.
 *
 * Vereditos da sonda que este adapter respeita (endpoint x status na
 * ordem em que foram medidos):
 * - `GET /review/v2.0/merchants/{m}/reviews` -> 200 `{page,size,reviews[]}`;
 * - o parametro de tamanho de pagina e **`pageSize`**, nao `size`: com
 *   `size=25` a resposta volta `"size":10` (o pedido e IGNORADO) e com
 *   `pageSize=25` volta `"size":25`. Usar `size` daria pagina de 10 achando
 *   que sao 25 e a paginacao pularia avaliacoes;
 * - `addCount=true` acrescenta `total` e `pageCount` — e a UNICA forma
 *   honesta de saber se existe proxima pagina;
 * - `page` minimo 1 (`page=0` -> 400 `page number must be at least 1`);
 * - `dateFrom`/`dateTo` exigem ISO **com fuso**: `2026-07-01` e
 *   `2026-07-01T00:00:00` (sem `Z`) respondem 400 com CORPO VAZIO — um erro
 *   que nao se explica sozinho. E a janela nao pode passar de 90 dias atras
 *   (400 `date filters can't exceed 90 days ago`);
 * - parametro desconhecido e ignorado (nao vira 400), entao nao da para
 *   descobrir filtro por sonda de rejeicao;
 * - merchant que o token nao alcanca -> 403 `User is forbidden to access
 *   this resource`.
 */
const REVIEWS_PATH = (merchantId: string) =>
  `/review/v2.0/merchants/${merchantId}/reviews`;
/**
 * Resumo (media/contagem/distribuicao). A rota EXISTE: na loja de teste
 * responde 404 `{"errorType":"Not Found","errorMessage":"Summary not found"}`
 * — 404 de DOMINIO, nao de rota (rota inexistente no gateway do iFood responde
 * `{"message":"no Route matched with those values"}`), e o mesmo caminho com
 * um merchant alheio responde 403. Loja sem avaliacao nao tem resumo: isso e
 * ESTADO, e vira `{unavailable:true, reason:'NO_SUMMARY'}`.
 *
 * O shape do corpo de sucesso NAO esta confirmado (a loja de teste tem zero
 * avaliacoes) — ver `parseReviewSummary`.
 */
const REVIEW_SUMMARY_PATH = (merchantId: string) =>
  `/review/v2.0/merchants/${merchantId}/summary`;
/**
 * Resposta da loja a uma avaliacao.
 *
 * Rota e corpo CONFIRMADOS por sonda com reviewId inexistente (que separa
 * validacao de entidade sem publicar nada em avaliacao real):
 * - `POST .../reviews/{id}/answers` com `{text}` -> 404 `Not Found` (passou
 *   pela validacao e so nao achou a avaliacao) => o campo do corpo e **`text`**;
 * - o MESMO POST com `{reply}`, `{comment}`, `{answer}` ou `{message}` ->
 *   400 `reply should not be blank` (o validador CHAMA o campo de "reply",
 *   mas le a chave `text` — confiar no texto do erro escolheria a chave
 *   errada e toda resposta falharia com 400);
 * - `{text}` com 5 caracteres -> 400 `reply should have a minimum of 10 and a
 *   max of 300 characters`;
 * - `.../answer` e `.../reply` (singular) -> 404 "no Route matched".
 */
const REVIEW_ANSWER_PATH = (merchantId: string, reviewId: string) =>
  `/review/v2.0/merchants/${merchantId}/reviews/${reviewId}/answers`;
/** Uma avaliacao pelo id (leitura AO VIVO no parceiro, fora do espelho). */
const REVIEW_DETAIL_PATH = (merchantId: string, reviewId: string) =>
  `/review/v2.0/merchants/${merchantId}/reviews/${reviewId}`;
/**
 * Teto de `pageSize` do Review v2. O contrato publica o maximo em 50 e pedir
 * mais e RECUSADO: `pageSize=100` -> 400 `{"error":"pageSize must be <= 50"}`.
 * A varredura do espelho capa aqui para nunca gastar a chamada; a consulta ao
 * vivo da tela manda o pedido cru (`partnerValidatesPageSize`) porque o
 * cenario "teste de limite (100)" da homologacao e ver o 400 do parceiro.
 */
export const IFOOD_REVIEW_PAGE_SIZE_MAX = 50;
/**
 * Teto de SANIDADE do caminho ao vivo (nao e regra do parceiro): impede que
 * um numero absurdo vire URL, sem esconder o 400 do pedido de 100.
 */
const IFOOD_REVIEW_PAGE_SIZE_SANITY_MAX = 1000;
/**
 * Regras do modulo Review publicadas pelo parceiro e mostradas na tela:
 * - a loja tem 5 dias corridos a partir da publicacao para responder;
 * - a resposta publicada pode ser editada por 10 minutos (no app do
 *   parceiro; a API v2 nao expoe PUT, entao a tela so AVISA);
 * - a politica de avaliacoes e a URL publica abaixo (constante unica para a
 *   API e a tela nao divergirem).
 */
export const IFOOD_REVIEW_ANSWER_WINDOW_DAYS = 5;
export const IFOOD_REVIEW_ANSWER_EDIT_WINDOW_MINUTES = 10;
export const IFOOD_REVIEW_POLICY_URL =
  'https://www.ifood.com.br/politica-de-avaliacoes';
/**
 * Modulo SHIPPING — Sob Demanda (entregador do iFood).
 *
 * Todos os caminhos abaixo foram CONFIRMADOS por sonda em 2026-07-31; as
 * variantes `/shipping/v2.0/...` e `/logistics/v1.0/merchants/...`
 * responderam 404 e nao existem.
 *
 * Cotacao por COORDENADA (merchant): 200 com a cotacao inteira; sem
 * latitude/longitude -> 400 `Field 'Latitude' is required.`; endereco longe
 * -> 400 `DeliveryDistanceTooHigh` e, mais longe ainda, `ServiceAreaMismatch`.
 * Cotacao por PEDIDO ja existente no iFood: mesmo shape, e 400
 * `OrderStatusInvalid` quando o pedido nao esta em estado de pedir entregador.
 */
const SHIPPING_MERCHANT_QUOTE_PATH = (merchantId: string) =>
  `/shipping/v1.0/merchants/${merchantId}/deliveryAvailabilities`;
const SHIPPING_ORDER_QUOTE_PATH = (orderId: string) =>
  `/shipping/v1.0/orders/${orderId}/deliveryAvailabilities`;
/**
 * Pedido de entregador. ASSINCRONO: o 2xx (202) significa apenas que o iFood
 * ACEITOU procurar — quem confirma a alocacao sao os eventos
 * REQUEST_DRIVER_SUCCESS / REQUEST_DRIVER_FAILED do polling.
 */
const SHIPPING_REQUEST_DRIVER_PATH = (orderId: string) =>
  `/shipping/v1.0/orders/${orderId}/requestDriver`;
/** Cancela SO o entregador — o pedido continua vivo. */
const SHIPPING_CANCEL_DRIVER_PATH = (orderId: string) =>
  `/shipping/v1.0/orders/${orderId}/cancelRequestDriver`;
/**
 * Score de seguranca da entrega. Sonda: 200 com corpo **literalmente `null`**
 * em todos os pedidos do espelho — 2xx sem score e ESTADO ("nao ha score"),
 * nao um objeto vazio para exibir.
 */
const SHIPPING_SAFE_DELIVERY_PATH = (orderId: string) =>
  `/shipping/v1.0/orders/${orderId}/safeDelivery`;
/**
 * Registro de pedido EXTERNO — a entrega que nasceu AQUI (loja publica,
 * telefone, balcao) e que precisa EXISTIR no iFood antes de `requestDriver`.
 *
 * O `requestDriver` so funciona sobre pedido que o iFood ja conhece (a sonda
 * mediu 400 `RequestDriverUnavailable` no pedido de teste), entao esta rota e
 * a unica porta do Sob Demanda para o canal proprio.
 *
 * PRIMEIRA EXECUCAO REAL: em PRODUCAO, com o clique do dono. A loja de teste
 * do parceiro mobiliza ENTREGADOR DE VERDADE, entao a sonda de 2026-07-31
 * parou DE PROPOSITO na validacao: o corpo nunca foi enviado completo. A
 * ultima chamada mandou tudo MENOS `customer.name` e o parceiro respondeu
 * `400 {"details":["Name is a required field"]}` — uma unica reclamacao, que
 * e a prova de que o resto do corpo passa e de que falta exatamente UM campo.
 * Nenhum campo do builder foi adivinhado; a evidencia literal de cada um esta
 * em `IFOOD_EXTERNAL_ORDER_EVIDENCE`.
 */
const SHIPPING_EXTERNAL_ORDER_PATH = (merchantId: string) =>
  `/shipping/v1.0/merchants/${merchantId}/orders`;
/*
 * ===========================================================================
 * MARGEM DE RENOVACAO DO TOKEN (29/08/2026)
 * ===========================================================================
 *
 * ATE 29/08/2026 ISTO ERA `TOKEN_CACHE_SAFETY_MS = 30_000` — trinta segundos
 * de folga fixos. Trinta segundos nao satisfazem NENHUM dos modulos que vamos
 * homologar, e o portal e contraditorio de proposito aparente:
 *
 * - Order: "Renove tokens de autenticacao apenas quando expirados, NAO
 *   antecipadamente."
 * - Shipping: "Renove tokens antes do vencimento (recomendado: 5 minutos
 *   antes)."
 * - Analytics: "renovacao automatica de token (renovar 5-10 min antes de
 *   expirar)" — e lista "token nao renovado proativamente" como MOTIVO DE
 *   REJEICAO.
 *
 * A pagina de Melhores Praticas resolve o conflito com uma frase so:
 * "Reutilize tokens: solicite novo token apenas quando o atual estiver
 * PRESTES A EXPIRAR." Ou seja, o alvo do Order nunca foi a margem — era pedir
 * token a cada requisicao. Renovar as vesperas do vencimento satisfaz os
 * tres.
 *
 * A margem virou FRACAO DO TEMPO DE VIDA com piso e teto (10%, min 5 min, max
 * 10 min) em vez de um numero fixo, porque um numero fixo so esta certo para
 * um TTL: 30 s eram nada num token de 6 h e seriam metade da vida de um token
 * de 1 min.
 *
 * O ARGUMENTO TECNICO, alem da conformidade: cada 401 conta na taxa de erro
 * que o iFood mede nas ultimas 24 h por endpoint (>1% no /events:polling,
 * >2% nos demais) e que BLOQUEIA a integracao. Token que vence entre a
 * verificacao e a chegada da requisicao ao parceiro nao e so um retry: e um
 * strike.
 */
export const TOKEN_REFRESH_MARGIN_RATIO = 0.1;
export const TOKEN_REFRESH_MARGIN_MIN_MS = 5 * 60_000;
export const TOKEN_REFRESH_MARGIN_MAX_MS = 10 * 60_000;

/**
 * Quanto ANTES do vencimento o token e trocado, dado o tempo de vida dele.
 *
 * A ARMADILHA QUE ESTA FUNCAO EXISTE PARA FECHAR: `requestAccessToken` tem um
 * piso de 60 s quando o parceiro nao manda `expiresIn`. Com margem fixa de 10
 * minutos, um token de 60 s NASCERIA VENCIDO — a proxima chamada veria o
 * cache "fora do prazo" e pediria outro token, e outro, a cada requisicao.
 * Isso e exatamente a infracao que o Order proibe ("nao antecipadamente") e
 * ainda estoura o rate limit de 100 req/min do `POST /oauth/token`.
 *
 * Por isso o ultimo recorte e METADE DO TTL: qualquer que seja o tempo de
 * vida, sobra pelo menos metade dele de uso real do token.
 *
 *   TTL 6 h  -> 10% = 36 min -> teto 10 min  (metade = 3 h, nao aperta)
 *   TTL 3 h  -> 10% = 18 min -> teto 10 min
 *   TTL 20 m -> 10% =  2 min -> piso  5 min  (metade = 10 min, nao aperta)
 *   TTL 60 s -> 10% =  6 s   -> piso  5 min  -> METADE = 30 s  <- o recorte
 */
export function ifoodTokenRefreshMarginMs(ttlMs: number): number {
  if (!Number.isFinite(ttlMs) || ttlMs <= 0) return 0;
  const proportional = Math.floor(ttlMs * TOKEN_REFRESH_MARGIN_RATIO);
  const bounded = Math.min(
    TOKEN_REFRESH_MARGIN_MAX_MS,
    Math.max(TOKEN_REFRESH_MARGIN_MIN_MS, proportional),
  );
  return Math.min(bounded, Math.floor(ttlMs / 2));
}
/**
 * Limites do texto da resposta a avaliacao, provados na sonda (400 do
 * parceiro). Exportados para a API e a tela usarem o MESMO contador de
 * caracteres que o iFood aplica — contador de 1000 deixaria o operador
 * escrever um texto que so e recusado no envio.
 */
export const IFOOD_REVIEW_ANSWER_MIN_LENGTH = 10;
export const IFOOD_REVIEW_ANSWER_MAX_LENGTH = 300;
/** 400 `date filters can't exceed 90 days ago`. */
export const IFOOD_REVIEW_MAX_WINDOW_DAYS = 90;
/**
 * Folga que QUEM MONTA a janela precisa deixar sobre o piso de 90 dias.
 *
 * O piso e calculado duas vezes com relogios lidos em momentos diferentes: o
 * chamador escolhe `dateFrom` e, instantes depois, `fetchReviews` recalcula
 * `Date.now() - 90d` e recusa com `<` ESTRITO. Devolver o piso cru fazia a
 * chamada estourar IFOOD_REVIEW_WINDOW_TOO_OLD por um unico milissegundo
 * decorrido — e a rodada inteira daquela conexao se perdia num skip logado
 * uma unica vez. Cinco minutos custam zero (avaliacao de 90 dias atras nao e
 * o alvo da varredura incremental) e removem a corrida.
 */
export const IFOOD_REVIEW_WINDOW_SAFETY_MS = 5 * 60 * 1_000;
/**
 * O que a sonda NAO conseguiu confirmar: os nomes dos campos DENTRO de cada
 * avaliacao e do resumo. Motivo honesto — a loja de teste tem zero avaliacoes
 * (`total: 0` com `addCount=true` em toda a janela de 90 dias), e avaliacao
 * nao se cria por API: depende de um cliente real avaliando um pedido real.
 *
 * Consequencia pratica: `parseReview`/`parseReviewSummary` aceitam variantes e
 * degradam para `null`, e o objeto CRU do parceiro segue em `raw` para que a
 * primeira avaliacao verdadeira que chegar possa ser lida do banco e o parser
 * ajustado com evidencia — sem perder nenhum dado no caminho.
 */
export const IFOOD_REVIEW_ITEM_SHAPE = 'UNCONFIRMED_EMPTY_TEST_STORE';
export const IFOOD_MAX_EVENTS_PER_PULL = 100;
/** Teto documentado do iFood para ids por requisicao de acknowledgment. */
export const IFOOD_MAX_ACK_IDS = 2000;
/**
 * 404 no detalhe logo depois do evento e CONSISTENCIA EVENTUAL documentada
 * pelo iFood ("retry com backoff por ate 10 minutos"). Uma segunda leitura
 * curta dentro do mesmo pull resolve a maioria; o resto volta no polling
 * seguinte porque o evento NAO e confirmado. Confirmar no primeiro 404 era
 * exatamente o "pedido nao chegou ao PDV" (cancelamento 901) da homologacao.
 */
export const ORDER_DETAIL_404_RETRY_DELAY_MS = 1_000;
/**
 * Codigo do `handleWebhook` quando o detalhe do pedido responde 404: o
 * processador de recibos do sync o reconhece como retryable e, esgotado o
 * reagendamento curto, deixa o recibo FAILED com ele para o polling.
 */
export const ORDER_DETAIL_UNAVAILABLE_CODE = 'IFOOD_ORDER_DETAIL_UNAVAILABLE';
export const ORDER_DETAIL_404_GIVE_UP_MS = 10 * 60_000;
/**
 * Validade do instantaneo do catalogo usado pelos comandos de item (86 e
 * preco). Publico para o spec ler em vez de copiar o numero.
 */
export const CATALOG_SNAPSHOT_CACHE_TTL_MS = 30_000;
/** Espera entre pollings para reler um detalhe que deu 404 (dobra a cada vez). */
export const ORDER_DETAIL_404_POLL_BACKOFF_MS = 30_000;
/**
 * Fatores do backoff curto DENTRO do mesmo pull (1 s, 2 s): a primeira vez
 * faz a leitura + estas releituras. Eram tres (1, 2, 4 s); com o orcamento
 * abaixo, duas bastam — a maioria dos 404 de consistencia eventual resolve
 * no primeiro segundo, e o resto volta no polling seguinte de graca.
 */
export const ORDER_DETAIL_404_IN_PULL_RETRY_FACTORS: readonly number[] = [1, 2];
/**
 * Leituras ENTRE pollings antes de desistir. Orcamento total do pedido, pela
 * politica de uso indevido do iFood (>10 consultas ao mesmo pedido):
 *
 *   3 (primeiro pull: 1 + 2 releituras) + 4 (uma por polling elegivel,
 *   com backoff 30 s / 60 s / 2 min / 4 min = ~7,5 min) = 7
 *
 * Sobram 3 de folga para o resto do ciclo do pedido. Com `knownExternalIds`
 * (A-05) os eventos de status de um pedido JA vinculado nao releem o
 * detalhe, entao o caso comum fecha em 1 leitura; e o vinculo sem pedido
 * local (mapeamento pendente) le uma vez por evento de status, o que com
 * CFM/RTP/DSP ainda fecha em 10. O teto por idade (GIVE_UP, 10 min) continua
 * valendo por cima.
 */
export const ORDER_DETAIL_404_MAX_POLL_ATTEMPTS = 5;
/**
 * Teto da SOMA dos sleeps de 404 numa pagina: a pagina e o que o sync
 * cronometra (`pullTimeoutMs`, 5-60 s). Dormir 3 s por pedido em 20 pedidos
 * novos com 404 seriam 60 s de pagina — o timeout abandonava a promessa e a
 * pagina seguia rodando por baixo.
 */
export const ORDER_DETAIL_404_MAX_SLEEP_PER_PAGE_MS = 6_000;
/**
 * Quanto uma pagina pode gastar, a contar do GET de polling (04/11/2026).
 *
 * O proximo polling so sai depois que este run termina, e o iFood fecha a loja
 * sem polling a cada 30 s. No caso comum, 18 s mais a ultima leitura ainda cabem
 * em 30 s; com tudo no limite (uma leitura presa em 10 s no fim) passa disso, e o
 * teto duro continua sendo `pullTimeoutMs`. O que nao foi lido nao e confirmado e
 * volta no proximo polling, pelo mesmo caminho do prazo vencido.
 *
 * E tambem o que devolve a vaga: o worker de saida tem poucas vagas, divididas
 * com o envio de eventos e webhooks, e uma loja lenta nao pode segura-la por 45 s.
 */
export const IFOOD_PULL_READ_BUDGET_MS = 18_000;

/**
 * Falhas de fio toleradas numa pagina. Cada leitura debita o orcamento do pedido
 * ANTES do HTTP: com o iFood fora do ar, seguir lendo a fila inteira esgotava o
 * orcamento de todos em 5 min, e eles saiam confirmados sem virar pedido. Parando
 * aqui, o resto da fila nem gasta.
 */
export const IFOOD_PULL_MAX_WIRE_FAILURES = 2;

/**
 * Pedido cuja leitura falhou so e relido depois disto. O teto e de 10 leituras por
 * pedido e o iFood cancela em 8 min: 1 por minuto nunca esgota antes do prazo.
 */
export const IFOOD_ORDER_READ_RETRY_MS = 60_000;

/**
 * O QUE UMA FALHA DE LEITURA DE PEDIDO QUER DIZER (04/11/2026).
 *
 * - PAGE: nao e do pedido nem do fio (sem autorizacao, defeito nosso). Sobe.
 * - STOP: o parceiro pediu para parar (429). Nenhuma outra leitura nesta pagina.
 * - WIRE: o fio esta ruim (5xx, rede, 401, 403). Tolera pouco e para a pagina.
 * - ORDER: so este pedido (corpo invalido, merchant trocado, outro 4xx). Os
 *   outros seguem: um pedido envenenado nao pode prender a fila ate o prazo.
 */
export function ifoodReadFailureKind(
  error: unknown,
): 'PAGE' | 'STOP' | 'WIRE' | 'ORDER' {
  if (error instanceof IfoodProductionDenied) {
    return error.code === 'IFOOD_PRODUCTION_GRANT_REQUIRED' ? 'PAGE' : 'ORDER';
  }
  if (!(error instanceof IntegrationAdapterError)) return 'PAGE';
  if (error.httpStatus === 429) return 'STOP';
  if (error.retryable || error.httpStatus === 401 || error.httpStatus === 403) {
    return 'WIRE';
  }
  return 'ORDER';
}

/*
 * ===========================================================================
 * O CORTE DE 8 HORAS (29/08/2026)
 * ===========================================================================
 *
 * Melhores Praticas do iFood, literal: "Nao consulte nem atualize pedidos
 * apos 8 HORAS do horario de entrega. A API nao e um backup de dados."
 *
 * Ate 29/08/2026 nao existia NENHUMA guarda de idade: um pedido de tres dias
 * atras podia ser relido (reconciliacao, replay de recibo, evento atrasado) e
 * podia receber comando (um `dispatch` enfileirado que ficou represado por um
 * kill switch e escoou depois). Cada uma dessas chamadas e uso indevido pela
 * regra acima.
 *
 * A REFERENCIA E A ENTREGA, NAO A CRIACAO. Um pedido AGENDADO nasce hoje para
 * entregar daqui a cinco dias; cortar por `createdAt + 8h` mataria justamente
 * o pedido agendado, que e o caso que a homologacao do modulo Order manda
 * tratar ("SLA de 8 minutos independente do orderTiming").
 */
export const IFOOD_ORDER_STALE_AFTER_DELIVERY_MS = 8 * 60 * 60 * 1_000;

/**
 * Quanto depois da CRIACAO um pedido IMEDIATO e considerado entregue, quando
 * o parceiro nao mandou horario de entrega nenhum.
 *
 * O payload do iFood so traz janela de entrega no AGENDADO
 * (`schedule.deliveryDateTimeStart/End`); no imediato existe, quando muito,
 * `delivery.deliveryDateTime`. Sem nenhum dos dois, a alternativa honesta a
 * "nao sei" e uma estimativa CONSERVADORA: duas horas. Um pedido imediato
 * entregue duas horas depois de criado ja e uma anomalia operacional, e o
 * corte real so cai duas horas + oito = DEZ horas apos a criacao — folga de
 * sobra para o ciclo inteiro de um pedido, e ainda assim finito.
 *
 * Quando nem `createdAt` existe (payload mutilado), a decisao e NAO BLOQUEAR:
 * ver `resolveOrderDeliveryInstant`. Recusar leitura por uma idade que nao
 * sabemos calcular esconderia pedido novo, que e um defeito pior que o de
 * ler um pedido velho.
 */
export const IFOOD_IMMEDIATE_DELIVERY_ASSUMED_MS = 2 * 60 * 60 * 1_000;

/** Codigo da recusa por idade — cabe tanto na leitura quanto no comando. */
export const IFOOD_ORDER_WINDOW_EXPIRED_CODE = 'IFOOD_ORDER_WINDOW_EXPIRED';
/** Codigo da recusa por orcamento de leituras estourado. */
export const IFOOD_ORDER_READ_BUDGET_CODE = 'IFOOD_ORDER_READ_BUDGET_EXHAUSTED';

/**
 * Desfecho de uma tentativa de ler o detalhe do pedido.
 *
 * Discriminado de proposito: "o parceiro ainda nao tem" (404, consistencia
 * eventual, RETENTAVEL) e coisa diferente de "nos nos recusamos a perguntar"
 * (idade ou orcamento, NUNCA retentavel). Ate 29/08/2026 os dois eram `null`,
 * e por isso nao havia como recusar sem que a releitura de 404 martelasse.
 */
export type IfoodOrderDetailOutcome =
  | { kind: 'RECORD'; record: CanonicalRecord }
  | { kind: 'NOT_FOUND' }
  | { kind: 'BUDGET_EXHAUSTED'; reads: number }
  | { kind: 'TOO_OLD'; deliveryAtMs: number };

/**
 * QUANDO ESTE PEDIDO E (ou sera) ENTREGUE — a referencia do corte de 8 horas.
 *
 * Ordem de preferencia, da evidencia mais forte para a mais fraca:
 *
 * 1. `schedule.deliveryDateTimeEnd` / `Start` — o AGENDADO. E a unica fonte
 *    que o parceiro publica como promessa ao cliente, e usar `createdAt` no
 *    lugar dela derrubaria todo pedido agendado (nasce dias antes).
 * 2. `delivery.deliveryDateTime` — quando o payload do imediato traz.
 * 3. `createdAt` + `IFOOD_IMMEDIATE_DELIVERY_ASSUMED_MS` — estimativa
 *    conservadora para o imediato, que nao carrega horario de entrega.
 * 4. O `createdAt` DO EVENTO, pela mesma soma, quando o corpo nao trouxe data
 *    nenhuma.
 *
 * `null` = nenhuma das quatro. E a resposta honesta, e ela significa NAO
 * BLOQUEAR: recusar leitura por uma idade que nao sabemos calcular esconderia
 * pedido novo, defeito pior do que ler um pedido velho uma vez.
 */
export function isOutsidePartnerOrderWindow(
  state: { deliveryAtMs: number | null; firstSeenAtMs: number },
  nowMs: number,
): boolean {
  if (state.deliveryAtMs === null) return false;
  if (nowMs <= state.deliveryAtMs + IFOOD_ORDER_STALE_AFTER_DELIVERY_MS) {
    return false;
  }
  // A SEGUNDA CONDICAO: o pedido tambem precisa ser CONHECIDO AQUI ha mais de
  // 8 horas. Ela existe por um caso real e por uma armadilha.
  //
  // O caso: um evento atrasado do parceiro anuncia HOJE um pedido cuja
  // entrega ja passou. Se a primeira condicao bastasse, nos nos recusariamos
  // a ler o unico pedido que o iFood esta pedindo para processar — ele ficaria
  // sem confirmacao e viraria o cancelamento 901 ("pedido nao chegou ao PDV")
  // que a homologacao pune. O parceiro esta ANUNCIANDO; ele nao esta sendo
  // minerado.
  //
  // A armadilha: `deliveryAtMs` pode ser uma ESTIMATIVA nossa (criacao + 2 h)
  // quando o payload nao traz horario de entrega. Uma estimativa errada nunca
  // pode fechar a porta antes de a operacao ter tido a janela inteira para
  // agir sobre o pedido.
  //
  // `firstSeenAtMs === 0` = nunca lemos este pedido: a PRIMEIRA leitura e
  // sempre permitida, porque a idade nao e conhecivel antes dela.
  if (state.firstSeenAtMs === 0) return false;
  return nowMs > state.firstSeenAtMs + IFOOD_ORDER_STALE_AFTER_DELIVERY_MS;
}

export function resolveOrderDeliveryInstant(
  body: unknown,
  eventCreatedAtMs: number | null,
): number | null {
  const order =
    body && typeof body === 'object' && !Array.isArray(body)
      ? (body as Record<string, unknown>)
      : {};
  const schedule = (order.schedule ?? {}) as Record<string, unknown>;
  const delivery = (order.delivery ?? {}) as Record<string, unknown>;
  const scheduled =
    parseInstant(schedule.deliveryDateTimeEnd) ??
    parseInstant(schedule.deliveryDateTimeStart);
  if (scheduled !== null) return scheduled;
  const explicit = parseInstant(delivery.deliveryDateTime);
  if (explicit !== null) return explicit;
  const created = parseInstant(order.createdAt) ?? eventCreatedAtMs;
  if (created === null) return null;
  return created + IFOOD_IMMEDIATE_DELIVERY_ASSUMED_MS;
}

/** ISO (ou numero de epoch) -> milissegundos; qualquer outra coisa = null. */
function parseInstant(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    return value;
  }
  if (typeof value !== 'string' || !value.trim()) return null;
  const parsed = Date.parse(value.trim());
  return Number.isFinite(parsed) ? parsed : null;
}

/*
 * ===========================================================================
 * DURACAO DA CHAMADA AO PARCEIRO (29/08/2026)
 * ===========================================================================
 *
 * Criterio do modulo Shipping: "Alertas para: ... atraso anormal de endpoints
 * (> 30s)". Ate 29/08/2026 NENHUMA duracao de chamada ao parceiro era medida
 * neste adapter — nem para alerta, nem para painel.
 *
 * O OBSTACULO ESTRUTURAL, dito por inteiro: o tempo limite do transporte e de
 * 10 s (`INTEGRATION_HTTP_DEFAULT_TIMEOUT_MS`, fetch-http.transport.ts). Uma
 * chamada NUNCA chega a 30 s — ela e abortada aos 10. Ou seja, ">30s" e
 * inobservavel por construcao, e um alerta com esse limiar jamais dispararia:
 * seria um criterio "atendido" que nunca acende.
 *
 * A DECISAO (e o trade-off): NAO subir o tempo limite para 30 s. O polling
 * roda a cada 30 s e a pagina do sync tem prazo de 5-60 s; um transporte que
 * pode segurar 30 s empilharia execucoes e faria a loja sair do ar esperando
 * uma resposta que ja nao serve. Em vez disso, o limiar OBSERVAVEL vira 80%
 * do teto (8 s) e o proprio TIMEOUT conta como evento de lentidao — que e o
 * que o criterio quer detectar ("o endpoint do parceiro esta anormalmente
 * lento"), so que com a unica evidencia que este desenho consegue produzir.
 *
 * O relatorio de homologacao deve declarar este desvio com a justificativa,
 * como o proprio processo do Shipping permite ("indicar desvios com
 * justificativa").
 */
export const IFOOD_SLOW_CALL_THRESHOLD_MS = 8_000;
/** Amostras de duracao guardadas por conexao. Teto de memoria, nao estatistica. */
export const IFOOD_LATENCY_SAMPLE_LIMIT = 200;

/** Retrato de latencia de UMA conexao — o campo que o alerta deve ler. */
export type IfoodCallLatencyReport = {
  connectionId: string;
  /** Chamadas com duracao medida na janela de amostras. */
  calls: number;
  /** Chamadas acima de `thresholdMs` (inclui as que estouraram o tempo). */
  slowCalls: number;
  /** Chamadas que estouraram o tempo limite do transporte. */
  timeouts: number;
  maxDurationMs: number;
  p95DurationMs: number;
  thresholdMs: number;
  /** Teto do transporte, para quem ler saber por que o limiar nao e 30 s. */
  transportTimeoutMs: number;
  /** URL (sem query) da chamada lenta mais recente; null = nenhuma. */
  slowestUrl: string | null;
  lastSlowAtMs: number | null;
};

/**
 * Dorme `ms`, acordando ANTES se `signal` disparar. Sinal ja disparado = nao
 * dorme. Nunca lanca: quem chama decide o que fazer com o cancelamento.
 */
function sleep(ms: number, signal?: AbortSignal) {
  if (ms <= 0 || signal?.aborted) return Promise.resolve();
  return new Promise<void>((resolve) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    function onAbort() {
      clearTimeout(timer);
      resolve();
    }
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * Comandos cujo `externalId` E UM PEDIDO — os unicos sujeitos ao corte de 8
 * horas do lado da escrita (29/08/2026).
 *
 * Por STRING, e nao pelo enum do client, pelo mesmo motivo que o resto do
 * arquivo ja compara por string: varios destes literais entram no enum por
 * migration ANTES de o client Prisma regenerar.
 *
 * Fora da lista, de proposito: `ACKNOWLEDGE_EVENTS` (fala de eventos, nao de
 * pedido — e confirmar um evento velho e obrigacao, nao infracao),
 * `ANSWER_REVIEW` (o alvo e uma avaliacao, cuja janela e de 90 dias) e todos
 * os de catalogo (o alvo e um item).
 */
const ORDER_SCOPED_COMMANDS = new Set<string>([
  'ACCEPT_ORDER',
  'START_PREPARATION',
  'READY_FOR_PICKUP',
  'READY_TO_PICKUP',
  'DISPATCH_ORDER',
  'CONCLUDE_ORDER',
  'REQUEST_CANCELLATION',
  'ACCEPT_CONSUMER_CANCELLATION',
  'DENY_CONSUMER_CANCELLATION',
  'REPORT_DRIVER_ASSIGNED',
  'REPORT_GOING_TO_ORIGIN',
  'REPORT_ARRIVED_AT_ORIGIN',
  'REPORT_DISPATCHED',
  'REPORT_ARRIVED_AT_DESTINATION',
  'REQUEST_DRIVER',
  'CANCEL_DRIVER_REQUEST',
]);

const ORDER_EVENT_CODES = new Set([
  'PLC', // placed
  'CFM', // confirmed
  'RTP', // ready to pickup
  'DSP', // dispatched
  'CON', // concluded
  'CAN', // cancelled
]);
// SPS (startPreparation) NAO entra: a sonda de 2026-07-31 nao encontrou o
// codigo em nenhum evento do espelho, e case por codigo curto nao confirmado
// e proibido (ver IfoodPolledEvent). Se o parceiro emitir, o evento segue
// vivo em `channelEvents` com o fullCode — nada se perde; so nao viramos
// status de pedido a partir de um chute.

const STATUS_BY_CODE: Record<string, string> = {
  PLC: 'PLACED',
  CFM: 'CONFIRMED',
  RTP: 'READY',
  DSP: 'DISPATCHED',
  CON: 'CONCLUDED',
  CAN: 'CANCELLED',
};

/**
 * Comando REPORT_* -> acao REST da logistica reversa (ver o comentario de
 * `LOGISTICS_ORDER_PATH` para a sonda que confirmou cada caminho).
 *
 * `REPORT_DISPATCHED` vira `goingToDestination`: no vocabulario do iFood o
 * despacho da frota propria e "o entregador saiu em direcao ao cliente".
 *
 * A ORDEM das chaves e a ordem da escada da homologacao do modulo Logistics
 * (`assignDriver > goingToOrigin > arrivedAtOrigin > dispatch >
 * arrivedAtDestination`) de proposito: quem vier conferir se falta um degrau le
 * a sequencia inteira aqui, num lugar so. Os dois da ORIGEM entraram em
 * 29/08/2026 pela migration `logistica_reversa_ate_a_origem`.
 */
const REPORT_LOGISTICS_PATHS: Record<string, string> = {
  REPORT_DRIVER_ASSIGNED: 'assignDriver',
  REPORT_GOING_TO_ORIGIN: 'goingToOrigin',
  REPORT_ARRIVED_AT_ORIGIN: 'arrivedAtOrigin',
  REPORT_DISPATCHED: 'goingToDestination',
  REPORT_ARRIVED_AT_DESTINATION: 'arrivedAtDestination',
};

/**
 * Item cru da fila de eventos -> evento saneado.
 *
 * UMA funcao para os DOIS caminhos (polling e webhook) de proposito: o corpo
 * que o parceiro assina e entrega no webhook tem a mesma forma do item da
 * fila, e dois saneadores paralelos divergiriam no primeiro campo novo — com
 * o webhook lendo `orderId` de um jeito e o polling de outro para o MESMO
 * pedido.
 *
 * Nunca lanca: entrada ilegivel vira um evento com `code` vazio, que nenhum
 * consumidor trata como estado de pedido.
 */
export function normalizeIfoodEvent(entry: unknown): IfoodPolledEvent {
  const event =
    entry && typeof entry === 'object' && !Array.isArray(entry)
      ? (entry as Record<string, unknown>)
      : {};
  return {
    // O `id` do EVENTO (distinto do id do pedido) e o que o acknowledgment
    // consome. Sem captura-lo aqui, o ack nao teria o que confirmar e os
    // mesmos eventos voltariam em todo polling.
    id: typeof event.id === 'string' ? event.id : null,
    code: typeof event.code === 'string' ? event.code : '',
    // O FULLCODE e a chave dos eventos de logistica: so ADR e DAR tem
    // codigo curto confirmado, e um case por codigo curto nao confirmado
    // quebraria no primeiro evento novo do parceiro.
    fullCode: typeof event.fullCode === 'string' ? event.fullCode : null,
    orderId:
      typeof event.orderId === 'string'
        ? event.orderId
        : typeof event.order_id === 'string'
          ? event.order_id
          : null,
    merchantId:
      typeof event.merchantId === 'string' && event.merchantId.trim()
        ? event.merchantId.trim()
        : null,
    createdAt: typeof event.createdAt === 'string' ? event.createdAt : null,
    // Cru de proposito (workerName, deliveryId, HANDSHAKE_VALIDATION_TYPE
    // ...): decidir o que persistir e do consumidor. Ausencia vira null —
    // nunca lancar por metadata que nao veio.
    metadata:
      event.metadata &&
      typeof event.metadata === 'object' &&
      !Array.isArray(event.metadata)
        ? (event.metadata as Record<string, unknown>)
        : null,
  };
}

@Injectable()
export class IfoodAdapter implements IntegrationAdapter, OnModuleDestroy {
  readonly provider = 'ifood';
  readonly contractVersion = 1;
  readonly mode = 'READ_ONLY' as const;
  /**
   * `ACCEPT_ORDER` (confirm) nao e opcional: pedido nao confirmado e cancelado
   * pelo iFood por decurso de prazo. Enquanto a integracao so lia, todo pedido
   * morria sozinho — inclusive os de homologacao.
   *
   * `REQUEST_CANCELLATION` entrou na Onda 1 de homologacao: recusar um pedido
   * NO IFOOD e pedir cancelamento com motivo do catalogo DINAMICO do parceiro
   * (`fetchCancellationReasons`) — nao confirmar em 8min cancela sozinho COM
   * penalidade. `READY_TO_PICKUP` avisa o cliente (obrigatorio em TAKEOUT).
   * `CONCLUDE_ORDER` continua de fora: concluir e efeito do entregador.
   */
  /**
   * Os REPORT_* sao a logistica reversa (frota PROPRIA reportada ao iFood);
   * caminho REST confirmado por sonda no sandbox em 2026-07-31 — ver o
   * comentario de `LOGISTICS_ORDER_PATH`.
   *
   * O cast duplo existe porque REPORT_* e READY_TO_PICKUP entram no enum
   * `ProviderCommandType` por migration (`channel_logistics_and_finance_v2` e
   * `homologation_wave1`); antes de o client Prisma ser regenerado o literal
   * nao pertence ao tipo. Depois da migration o cast vira no-op — o conteudo
   * e identico ao enum.
   */
  readonly supportedCommands = [
    'ACKNOWLEDGE_EVENTS',
    'ACCEPT_ORDER',
    'START_PREPARATION',
    'DISPATCH_ORDER',
    'REQUEST_CANCELLATION',
    'READY_TO_PICKUP',
    'PAUSE_CATALOG_ITEM',
    'RESUME_CATALOG_ITEM',
    // Entra no enum pela migration `catalog_item_price_command`.
    'UPDATE_CATALOG_ITEM_PRICE',
    // O "86" do COMPLEMENTO (migration `o_86_do_complemento`, 03/09/2026):
    // os dois criterios nomeados da homologacao do Catalogo que o PATCH de
    // item nao cobre. Mesmo cast duplo dos demais.
    'PAUSE_CATALOG_OPTION',
    'RESUME_CATALOG_OPTION',
    'UPDATE_CATALOG_OPTION_PRICE',
    'REPORT_DRIVER_ASSIGNED',
    // Os dois degraus da ORIGEM entram no enum pela migration
    // `logistica_reversa_ate_a_origem` (29/08/2026) — mesmo cast duplo. Sao
    // suportados mesmo sem gatilho automatico para `REPORT_GOING_TO_ORIGIN`:
    // `assertCommandSupported` e o que separa "a casa nao emite isto sozinha"
    // de "o adapter nao sabe fazer isto", e a emissao deliberada da sessao de
    // homologacao precisa do segundo.
    'REPORT_GOING_TO_ORIGIN',
    'REPORT_ARRIVED_AT_ORIGIN',
    'REPORT_DISPATCHED',
    'REPORT_ARRIVED_AT_DESTINATION',
    // Onda 3. Entram no enum pela migration `reviews_and_shipping` — mesmo
    // motivo do cast duplo acima. Sao comandos (e nao chamadas diretas)
    // porque os tres tem consequencia externa visivel ao cliente: resposta
    // publicada na avaliacao, entregador mobilizado, entregador dispensado.
    // O diario da retry, idempotencia e auditoria de quem fez.
    'ANSWER_REVIEW',
    'REQUEST_DRIVER',
    'CANCEL_DRIVER_REQUEST',
    // Resposta ao cancelamento pedido pelo CLIENTE. Entram no enum pela
    // migration `consumer_cancellation_commands` (mesmo cast duplo).
    'ACCEPT_CONSUMER_CANCELLATION',
    'DENY_CONSUMER_CANCELLATION',
  ] as unknown as readonly ProviderCommandType[];
  readonly streams = ['orders'] as const;
  /**
   * VAZIO de proposito: o iFood nao oferece instantaneo de pedidos.
   *
   * O que existe e uma fila de eventos que se esvazia conforme e confirmada.
   * Declarar `orders` como baseline fazia o stream ser tratado como SNAPSHOT, e
   * um polling sem eventos novos — o caso NORMAL depois que o ack passou a
   * funcionar — era lido como "a fonte nao tem mais nenhum pedido", disparando
   * tombstone em tudo que ja havia sido espelhado.
   *
   * Em producao isso apagaria o historico de pedidos a cada ciclo ocioso.
   */
  readonly baselineStreams = [] as const;
  // O registro de adapters e SNAPSHOT-first por construcao: todo baseline
  // reconcilia por instantaneo (registry valida no boot). O polling do iFood
  // e a fonte incremental; cada pull entrega o conjunto de pedidos com evento
  // pendente AGORA e sempre faz UPSERT — nunca aciona o caminho de baseline
  // com fonte esgotada que geraria tombstone (ver `pull`: cursor estavel).
  readonly streamContracts = [
    {
      stream: 'orders',
      // DELTA: cada pagina traz os eventos pendentes AGORA, nunca o conjunto
      // completo de pedidos. Ausencia de evento nao e ausencia de pedido.
      mode: 'DELTA',
      entityTypes: ['ORDER'],
    },
  ] as const;

  /**
   * `refreshMarginMs` viaja JUNTO com o token (29/08/2026) porque ela depende
   * do TTL daquele token especifico — guardar a margem numa constante global
   * era o que fazia a folga de 30 s valer igual para um token de 6 h e para um
   * de 60 s. Ver `ifoodTokenRefreshMarginMs`.
   */
  private readonly tokenCache = new Map<
    string,
    { accessToken: string; expiresAt: number; refreshMarginMs: number }
  >();
  private readonly tokenRequests = new Map<string, Promise<string>>();
  /**
   * Espera entre a primeira e a segunda leitura do detalhe que deu 404.
   * Publico de proposito: o spec zera para nao dormir; negativo desliga a
   * releitura.
   */
  orderDetailRetryDelayMs = ORDER_DETAIL_404_RETRY_DELAY_MS;
  /**
   * ORCAMENTO DE LEITURAS + BACKOFF DE 404, por (conexao, pedido).
   *
   * ATE 29/08/2026 ISTO ERA UM `Map` EM MEMORIA (`detailMisses`) e o proprio
   * comentario dele admitia: "por processo de proposito; um restart zera e
   * recomeca o backoff, o que e aceitavel". Nao era aceitavel por dois
   * motivos que a leitura do portal deixou explicitos:
   *
   * 1. O orcamento do iFood e POR PEDIDO, do lado DELE. Um restart (ou uma
   *    segunda replica) reabria o nosso e nao reabria o dele: as 11 leituras
   *    continuavam sendo 11 para quem conta.
   * 2. O caminho do WEBHOOK nunca debitava nada deste contador — ele fazia as
   *    proprias leituras, e o processador de recibos reagendava mais 3.
   *
   * Agora os dois caminhos gastam do MESMO livro-caixa, compartilhado por
   * Redis quando ha Redis (ver `ifood-order-read-ledger.ts`).
   */
  readonly orderReads: IfoodOrderReadStore;
  /**
   * Instantaneo do catalogo do parceiro por CONEXAO, para os comandos de
   * item (86/preco) traduzirem o nosso id no `itemId` do parceiro.
   *
   * Cada PATCH precisava de 2 GETs (catalogos + categorias com itens) para
   * achar UM item: um drain com N comandos da mesma loja custava 2N+N
   * chamadas e batia no rate limit do parceiro antes de terminar o 86 de um
   * cardapio. Com o cache, N comandos no mesmo drain custam 2 GETs + N
   * PATCHes. Validade curta (30 s): o catalogo muda pela publicacao — que
   * invalida aqui na hora — e pelo Portal do parceiro, cuja mudanca a
   * proxima janela apanha. O item PATCHado e corrigido no proprio instantaneo
   * para o comando seguinte sobre ele nao ler o estado de antes.
   */
  private readonly catalogSnapshotCache = new Map<
    string,
    {
      expiresAtMs: number;
      scopeKey: string;
      snapshot: Awaited<ReturnType<IfoodAdapter['fetchPartnerCatalog']>>;
    }
  >();

  /** Duracao das chamadas ao parceiro, por conexao (ver o bloco de 6c). */
  private readonly latency = new Map<
    string,
    {
      durations: number[];
      slowCalls: number;
      timeouts: number;
      slowestUrl: string | null;
      lastSlowAtMs: number | null;
    }
  >();

  private readonly logger = new Logger(IfoodAdapter.name);

  constructor(
    @Optional()
    @Inject(INTEGRATION_SECRET_RESOLVER)
    private readonly secrets?: IntegrationSecretResolver,
    @Optional()
    @Inject(INTEGRATION_HTTP_TRANSPORT)
    private readonly configuredHttp?: IntegrationHttpTransport,
    /**
     * Gravador de uso indevido (politica do parceiro: taxa de erro, ack,
     * releitura de pedido, cadencia do polling). Opcional: sem ele o adapter
     * e identico ao de antes — e o spec que constroi `new IfoodAdapter(secrets,
     * transport)` continua valendo.
     */
    @Optional()
    @Inject(IFOOD_MISUSE_METRICS)
    private readonly misuse?: IfoodMisuseMetricsSink,
    /**
     * Configuracao, so para abrir o espelho do livro-caixa de leituras no
     * Redis. `@Optional()` pelo mesmo motivo do gravador acima: sem ela o
     * orcamento vale por processo — que e exatamente o comportamento de antes
     * de 29/08/2026, nunca pior — e os specs que constroem
     * `new IfoodAdapter(secrets, transport)` seguem valendo.
     *
     * NAO ha registro novo em modulo nenhum: `ConfigService` e global no app,
     * e este e o mesmo caminho que `IfoodMisuseMetricsService` ja usa para
     * abrir o espelho dele.
     */
    @Optional()
    @Inject(ConfigService)
    private readonly config?: ConfigService,
    /**
     * Livro-caixa injetavel. Existe para o spec exercitar o orcamento sem
     * Redis e sem relogio — e para uma instalacao poder trocar o espelho sem
     * mexer no adapter.
     */
    @Optional()
    orderReads?: IfoodOrderReadStore,
    @Optional()
    @Inject(IFOOD_PRODUCTION_AUTHORIZATION)
    private readonly productionAuthorization?: IfoodProductionAuthorization,
  ) {
    this.orderReads = orderReads ?? new IfoodOrderReadLedger(config);
  }

  /**
   * Fecha o cliente do livro-caixa no desligamento. Mesma disciplina do
   * gravador de uso indevido: quem abriu a conexao e quem a fecha, e um
   * `quit` que falha nunca pode segurar o encerramento do processo.
   */
  async onModuleDestroy() {
    const closable = this.orderReads as { close?: () => Promise<void> };
    try {
      await closable.close?.();
    } catch {
      /* fechar um cliente que nunca abriu nao e falha */
    }
  }

  async testConnection(context: AdapterContext) {
    context = { ...context, ifoodConnectionTest: true };
    const accessToken = await this.accessToken(context, true);
    const response = await this.http(context).request({
      method: 'GET',
      url: `${IFOOD_BASE_URL}${MERCHANTS_PATH}`,
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    /*
     * ===== RECUSA POR MODULO, NAO POR POSSE (26/09/2026) =====
     *
     * O aplicativo de producao aprovado em 22/09/2026 tem so Order e Events;
     * o modulo Merchant nao foi homologado. Com o token OAuth ja obtido, um
     * 403 ou 404 neste GET significa "este app nao enxerga o modulo
     * Merchant" — e nao "a loja nao e sua" (2xx sem a loja, abaixo) nem
     * "o parceiro esta instavel" (5xx/429, PROBE_FAILED, repetivel). O codigo
     * proprio e o que permite ao dono aceitar a dispensa da sonda no grant
     * (`merchantProbeWaiver`), com a posse atestada por evidencia humana e
     * confirmada pela primeira leitura de eventos.
     *
     * O resumo do corpo passa por `describeProviderError` (mensagem curta,
     * sem payload) para o log e o `lastErrorMessage`; o corpo bruto do
     * parceiro nunca viaja.
     */
    if (response.status === 403 || response.status === 404) {
      throw new IntegrationAdapterError(
        IFOOD_MERCHANT_MODULE_REFUSED,
        `Listagem de merchants recusada com HTTP ${response.status} (modulo Merchant nao liberado para o app): ${describeProviderError(response.body)}`,
      );
    }
    if (response.status < 200 || response.status >= 300) {
      throw new IntegrationAdapterError(
        'IFOOD_MERCHANT_PROBE_FAILED',
        `Sondagem de merchants recusada com HTTP ${response.status}.`,
        response.status >= 500 || response.status === 429,
      );
    }
    const owned = ownedMerchantIds(response.body);
    const merchants = Array.isArray(response.body) ? response.body.length : 0;

    /*
     * ===== A POSSE DA LOJA, PROVADA PELO PARCEIRO (INT-IFOOD-001) =====
     *
     * Ate 02/09/2026 esta lista so era CONTADA. Autenticar prova que a
     * credencial existe; nao prova que ela e da loja escrita em
     * `config.merchantId` — e e o merchantId, sozinho, que decide de quem e o
     * evento no roteamento da URL unica do app. Sem esta linha, um
     * `config.merchantId` apontando para a loja do vizinho passava no teste de
     * conexao, a conexao ficava VIVA e comecava a receber os pedidos alheios.
     *
     * Recusa de POSSE, e nao de disponibilidade: o `GET /merchants` respondeu
     * 2xx (falha de rede/5xx ja lancou acima com IFOOD_MERCHANT_PROBE_FAILED),
     * e a loja pedida nao esta entre as que a credencial declara. Nao e
     * repetivel — repetir da a mesma resposta ate alguem corrigir o cadastro
     * ou a credencial.
     *
     * LIMITE CONHECIDO: `GET /merchants` sem paginacao devolve a PRIMEIRA
     * pagina (a doc fala em ate 100 por pagina). Uma credencial com mais lojas
     * que isso veria a propria loja recusada; o desenho da URL unica pressupoe
     * "algumas dezenas" de merchants por app (ver
     * MAX_WEBHOOK_CONNECTION_CANDIDATES), e o codigo abaixo diz exatamente o
     * que aconteceu para quem for investigar.
     */
    const merchantId = this.merchantId(context);
    /*
     * ===== LISTA VAZIA E RECUSA POR MODULO (07/11/2026) =====
     *
     * Medido em producao: o app aprovado (so Order e Events) passou a
     * responder 200 com ZERO lojas, em vez de 403/404, com tres lojas Ativas
     * na aba Permissoes do Portal. Zero lojas nao acusa a loja do vizinho —
     * acusa que o app nao enxerga loja nenhuma pelo modulo Merchant. Tratar
     * como recusa de posse deixava o dono sem saida: o grant so admite a
     * dispensa (evidencia humana + primeira leitura de eventos) para
     * MODULE_REFUSED. A posse continua nao provada: este codigo nunca ativa a
     * conexao sozinho. Lista COM lojas e sem a desta conexao segue NOT_OWNED.
     */
    if (owned.length === 0) {
      throw new IntegrationAdapterError(
        IFOOD_MERCHANT_MODULE_REFUSED,
        `Listagem de merchants respondeu HTTP ${response.status} sem nenhuma loja (modulo Merchant nao liberado para o app).`,
      );
    }
    if (!owned.includes(merchantId)) {
      throw new IntegrationAdapterError(
        'IFOOD_MERCHANT_NOT_OWNED',
        `A credencial nao declara a loja ${merchantId} entre as suas (${owned.length} lojas na resposta do parceiro).`,
      );
    }

    // Sonda de CATALOGO separada: autenticar prova que a credencial vale, nao
    // que ela alcanca o modulo de cardapio. Sem medir isso, a unica forma de
    // descobrir que falta permissao seria uma publicacao falhando no meio.
    const catalog = this.isProduction()
      ? { access: 'NOT_PROBED', status: null }
      : await this.probeCatalogAccess(context, accessToken);
    return {
      ok: true,
      code: 'IFOOD_AUTHENTICATED_READ_ONLY',
      details: {
        merchants,
        merchantOwned: true,
        adapterVersion: this.contractVersion,
        catalogAccess: catalog.access,
        catalogStatus: catalog.status,
      },
    };
  }

  /**
   * A credencial alcanca o modulo de catalogo?
   *
   * NAO lanca: a resposta e um diagnostico, e derrubar o teste de conexao por
   * falta de permissao de cardapio esconderia que o pedido — que e o que a
   * operacao precisa hoje — esta funcionando.
   *
   * `GRANTED` significa que a leitura do catalogo respondeu. Escrever ainda
   * pode ser recusado separadamente; e por isso que o publicador confirma a
   * capacidade antes de cada publicacao em vez de confiar nesta sonda.
   */
  private async probeCatalogAccess(
    context: AdapterContext,
    accessToken: string,
  ): Promise<{
    access: 'GRANTED' | 'FORBIDDEN' | 'UNAVAILABLE';
    status: number;
  }> {
    try {
      const merchantId = this.merchantId(context);
      const response = await this.http(context).request({
        method: 'GET',
        url: `${IFOOD_BASE_URL}${CATALOGS_PATH(merchantId)}`,
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      if (response.status >= 200 && response.status < 300) {
        return { access: 'GRANTED', status: response.status };
      }
      // 401/403 e ausencia de permissao; 404 tambem, porque o iFood devolve
      // "nao encontrado" para modulo nao habilitado no aplicativo.
      if ([401, 403, 404].includes(response.status)) {
        return { access: 'FORBIDDEN', status: response.status };
      }
      return { access: 'UNAVAILABLE', status: response.status };
    } catch {
      // Rede fora nao e negativa de permissao: dizer FORBIDDEN aqui mandaria o
      // operador pedir acesso que ele talvez ja tenha.
      return { access: 'UNAVAILABLE', status: 0 };
    }
  }

  async pull(
    context: AdapterContext,
    request: PullRequest,
  ): Promise<IfoodOrdersPage> {
    if (request.stream !== 'orders') {
      throw new IntegrationAdapterError(
        'IFOOD_STREAM_UNSUPPORTED',
        'Somente o espelho de pedidos esta habilitado.',
      );
    }
    const readBudgetEndsAtMs = Date.now() + IFOOD_PULL_READ_BUDGET_MS;
    // O token sai do cache na segunda leitura: pollEvents resolve o proprio e
    // este alimenta os GETs de detalhe.
    const accessToken = await this.accessToken(context);

    // Depois do token: o `pollEvents` reusa o token do cache e o GET sai ja.
    const polledAtMs = Date.now();
    const events = await this.pollEvents(context);
    // O DETALHE do pedido no iFood nao traz status: quem carrega o estado e o
    // CODIGO DO EVENTO (PLC, CFM, CON...). Deduplicar para uma lista de ids
    // descartava justamente esse codigo, e todo pedido chegava aqui como
    // `UNKNOWN` — status desconhecido nao materializa, entao o pedido parava
    // no espelho sem nada indicar por que.
    //
    // O vencedor e o evento mais NOVO por `createdAt`, nao o ultimo da ordem
    // da pagina: retry/merge do lado do iFood pode entregar [CFM@12:05,
    // PLC@12:00] na MESMA pagina, e "o ultimo vence" regredia o espelho
    // (CONFIRMED voltava a PLACED ate o proximo evento). Evento sem
    // `createdAt` legivel nao tem cronologia para comparar — nesse caso vale
    // a ordem de entrega (o ultimo sobrescreve), que e o unico sinal
    // restante e cobre o caso comum de colocado-e-ja-confirmado na pagina.
    const statusByOrder = new Map<
      string,
      { code: string; createdAtMs: number | null }
    >();
    for (const event of events) {
      if (!ORDER_EVENT_CODES.has(event.code) || !event.orderId) continue;
      const parsedMs = event.createdAt ? Date.parse(event.createdAt) : NaN;
      const createdAtMs = Number.isNaN(parsedMs) ? null : parsedMs;
      const current = statusByOrder.get(event.orderId);
      const isOlderThanCurrent =
        current !== undefined &&
        current.createdAtMs !== null &&
        createdAtMs !== null &&
        createdAtMs < current.createdAtMs;
      if (!isOlderThanCurrent) {
        statusByOrder.set(event.orderId, { code: event.code, createdAtMs });
      }
    }
    // Pedido novo primeiro, e o mais antigo antes: e o que tem prazo de 8 min.
    // Com fila cheia e iFood lento, status de pedido ja lido pode esperar o
    // proximo polling; a ordem da resposta nao garante isso.
    const orderIds = [...statusByOrder.entries()]
      .sort(
        ([, left], [, right]) =>
          Number(right.code === 'PLC') - Number(left.code === 'PLC') ||
          (left.createdAtMs ?? 0) - (right.createdAtMs ?? 0),
      )
      .map(([orderId]) => orderId)
      .slice(
        0,
        Math.max(1, Math.min(request.limit, IFOOD_MAX_EVENTS_PER_PULL)),
      );
    const fetchedOrders = new Set(orderIds);

    const records: CanonicalRecord[] = [];
    const unavailableOrders: IfoodUnavailableOrder[] = [];
    const nowMs = Date.now();
    let cutByBudget = 0;
    const reads = {
      failed: null as Error | null,
      failures: 0,
      wire: 0,
      waiting: 0,
      stop: false,
    };
    const noteReadFailure = (error: unknown) => {
      const kind = ifoodReadFailureKind(error);
      if (kind === 'PAGE') throw error;
      reads.failed = error as Error;
      reads.failures += 1;
      if (kind === 'WIRE') reads.wire += 1;
      if (kind === 'STOP' || reads.wire >= IFOOD_PULL_MAX_WIRE_FAILURES) {
        reads.stop = true;
      }
    };
    // Orcamento de SONO da pagina (A-17): a soma dos backoffs curtos de 404
    // nao passa do teto, e o sinal de cancelamento do sync acorda qualquer
    // espera em andamento.
    let sleptMs = 0;
    const signal = request.signal;
    for (const orderId of orderIds) {
      if (signal?.aborted) {
        // Prazo da pagina vencido no sync: o que nao foi lido NAO e
        // confirmado (sai de `fetchedOrders`) e volta no proximo polling.
        fetchedOrders.delete(orderId);
        continue;
      }
      const status = statusByOrder.get(orderId);
      // ===== A-05: evento de STATUS de pedido JA VINCULADO nao rele o detalhe.
      //
      // O detalhe do iFood nao traz status — o evento e a unica fonte — e o
      // sync ja sabe aplicar CFM/RTP/DSP/CON/CAN a partir do proprio evento
      // (`applyChannelOrderStatusEvents`). Reler o detalhe a cada evento
      // gastava 1 consulta por status num orcamento de 10 por pedido que o
      // iFood fiscaliza. O PLC (pedido novo) e o unico que precisa do corpo;
      // pedido nao vinculado (mapeamento pendente, materializacao que falhou)
      // continua relendo, porque o espelho precisa do corpo mais recente.
      // O evento segue em `channelEvents` e e confirmado normalmente.
      if (
        status &&
        status.code !== 'PLC' &&
        request.knownExternalIds?.has(orderId)
      ) {
        continue;
      }
      if (reads.stop || Date.now() >= readBudgetEndsAtMs) {
        fetchedOrders.delete(orderId);
        cutByBudget += 1;
        continue;
      }
      // 29/08/2026: o estado do 404 e o ORCAMENTO saem do `Map` por processo
      // e passam a vir do livro-caixa compartilhado — a mesma linha que o
      // caminho do webhook debita.
      const miss = await this.orderReads.get(context.connectionId, orderId);
      const hasMiss = miss.attempts > 0;
      const eventCreatedAtMs = status?.createdAtMs ?? null;
      const eventCreatedAt =
        eventCreatedAtMs !== null
          ? new Date(eventCreatedAtMs).toISOString()
          : null;
      const ageMs = eventCreatedAtMs !== null ? nowMs - eventCreatedAtMs : null;
      const unavailable = async (
        expired: boolean,
        reason: 'DETAIL_404' | 'READ_BUDGET' | 'TOO_OLD' = 'DETAIL_404',
      ) => {
        // Tirar o pedido de `fetchedOrders` e o que impede o ack abaixo de
        // confirmar o evento: ele volta no proximo polling. Expirado e
        // confirmado — nao para "dar certo", e sim para nao inflar o polling
        // por 8 h com um evento que o iFood nunca vai completar; o sync abre
        // pendencia para um humano.
        if (expired) {
          await this.orderReads.clearMiss(context.connectionId, orderId);
        } else {
          fetchedOrders.delete(orderId);
        }
        unavailableOrders.push({
          orderId,
          eventCode: status?.code ?? 'UNKNOWN',
          eventCreatedAt,
          expired,
          reason,
        });
      };

      // Orcamento de leituras: "consultar o mesmo pedido mais de 10 vezes" e
      // infracao de uso indevido no iFood. A primeira vez faz ate 3 leituras
      // em backoff curto (1s, 2s); as seguintes, UMA por polling e so quando
      // o intervalo dobrado venceu (30s, 60s, 2min, 4min) — 7 leituras ao todo
      // (ver ORDER_DETAIL_404_MAX_POLL_ATTEMPTS), com folga para o resto do
      // ciclo do pedido. O TETO DURO de 10 (compartilhado com o webhook) vive
      // no livro-caixa e e cobrado dentro do proprio `fetchOrder`.
      if (nowMs < miss.nextAttemptAtMs) {
        if (!hasMiss) reads.waiting += 1;
        await unavailable(false);
        continue;
      }
      if (
        hasMiss &&
        (miss.attempts >= ORDER_DETAIL_404_MAX_POLL_ATTEMPTS ||
          (ageMs !== null && ageMs > ORDER_DETAIL_404_GIVE_UP_MS))
      ) {
        await unavailable(true);
        continue;
      }
      // UM PEDIDO COM ERRO NAO LEVA OS OUTROS JUNTO (04/11/2026). Ate aqui o erro
      // subia e descartava a pagina: A e B ja lidos eram jogados fora junto com C,
      // e cada tentativa gastava mais uma leitura deles. Em 10 tentativas os tres
      // estouravam o orcamento do parceiro e saiam sem virar pedido. O que falhou
      // fica sem confirmar e so e relido depois de IFOOD_ORDER_READ_RETRY_MS.
      let outcome: IfoodOrderDetailOutcome;
      try {
        outcome = await this.fetchOrder(
          context,
          accessToken,
          orderId,
          status?.code,
          eventCreatedAtMs,
        );
      } catch (error) {
        noteReadFailure(error);
        fetchedOrders.delete(orderId);
        await this.orderReads.noteMiss(context.connectionId, orderId, {
          attempts: miss.attempts,
          nextAttemptAtMs: nowMs + IFOOD_ORDER_READ_RETRY_MS,
          firstSeenAtMs: miss.firstSeenAtMs || nowMs,
        });
        continue;
      }
      if (
        outcome.kind === 'NOT_FOUND' &&
        !hasMiss &&
        this.orderDetailRetryDelayMs >= 0
      ) {
        // Consistencia eventual: o evento chegou antes de o detalhe existir.
        // As releituras param quando o orcamento de sono da pagina acaba ou
        // o sync cancelou o prazo — o pedido volta no proximo polling.
        for (const factor of ORDER_DETAIL_404_IN_PULL_RETRY_FACTORS) {
          const delayMs = this.orderDetailRetryDelayMs * factor;
          if (
            signal?.aborted ||
            Date.now() >= readBudgetEndsAtMs ||
            sleptMs + delayMs > ORDER_DETAIL_404_MAX_SLEEP_PER_PAGE_MS
          ) {
            break;
          }
          await sleep(delayMs, signal);
          sleptMs += delayMs;
          if (signal?.aborted) break;
          try {
            outcome = await this.fetchOrder(
              context,
              accessToken,
              orderId,
              status?.code,
              eventCreatedAtMs,
            );
          } catch (error) {
            // O 404 ja aconteceu: sai pelo caminho dele, que grava o backoff.
            noteReadFailure(error);
            break;
          }
          if (outcome.kind !== 'NOT_FOUND') break;
        }
      }
      if (outcome.kind === 'RECORD') {
        // Zera SO o backoff do 404. O orcamento de leituras NAO volta: ele e
        // por pedido e o parceiro nao o reabre quando o detalhe responde.
        await this.orderReads.clearMiss(context.connectionId, orderId);
        records.push(outcome.record);
        continue;
      }
      if (outcome.kind === 'BUDGET_EXHAUSTED' || outcome.kind === 'TOO_OLD') {
        // As duas recusas NOSSAS. Nao viram backoff (repetir daria o mesmo) e
        // sao `expired: true` para o evento ser confirmado — deixa-lo voltar a
        // cada 30 s eternamente inflaria o polling com algo que nao vamos ler.
        // O sync abre pendencia com o motivo e um humano decide.
        await unavailable(
          true,
          outcome.kind === 'BUDGET_EXHAUSTED' ? 'READ_BUDGET' : 'TOO_OLD',
        );
        continue;
      }
      const attempts = miss.attempts + 1;
      if (
        attempts >= ORDER_DETAIL_404_MAX_POLL_ATTEMPTS ||
        (ageMs !== null && ageMs > ORDER_DETAIL_404_GIVE_UP_MS)
      ) {
        await unavailable(true);
        continue;
      }
      await this.orderReads.noteMiss(context.connectionId, orderId, {
        attempts,
        nextAttemptAtMs:
          nowMs + ORDER_DETAIL_404_POLL_BACKOFF_MS * 2 ** (attempts - 1),
        firstSeenAtMs: miss.firstSeenAtMs || nowMs,
      });
      await unavailable(false);
    }

    // Confirma o que foi CONSUMIDO, nao a pagina inteira. A documentacao do
    // iFood manda confirmar inclusive o que a integracao ignora (evento nao
    // confirmado volta em todo polling e o custo nunca cai) — e e o que
    // fazemos com KEEPALIVE e afins. A EXCECAO sao os eventos de pedido
    // alem do corte de `limit`: eles nao viraram registro nesta pagina, e
    // confirma-los aqui os perderia para sempre (o iFood nao reentrega
    // evento confirmado). Num pico de 30 pedidos com pageSize 20, os 10
    // excedentes precisam voltar no proximo polling para materializar.
    const acknowledgeTokens = events
      .filter(
        (event) =>
          !(
            ORDER_EVENT_CODES.has(event.code) &&
            event.orderId &&
            !fetchedOrders.has(event.orderId)
          ),
      )
      .map((event) => event.id)
      .filter((id): id is string => Boolean(id));

    // Nada lido e nada a confirmar: o erro sobe como sempre, a conexao precisa
    // contar a falha. Havendo o que confirmar (cancelamento de pedido conhecido,
    // disputa com prazo), isso nao pode esperar o pedido que falhou.
    if (
      reads.failed &&
      records.length === 0 &&
      acknowledgeTokens.length === 0
    ) {
      throw reads.failed;
    }
    // Quem fica sem ler volta no proximo polling, sem erro na execucao: o codigo
    // vai para a conexao, senao o log seria o unico rastro.
    const failedWith = (reads.failed as { code?: unknown } | null)?.code;
    const failedCode = typeof failedWith === 'string' ? failedWith : null;
    const partialReadCode =
      failedCode ??
      (reads.waiting > 0
        ? 'IFOOD_ORDER_FETCH_FAILED'
        : cutByBudget > 0
          ? 'IFOOD_PULL_PARTIAL'
          : null);
    if (cutByBudget > 0 || reads.failures > 0) {
      this.logger.warn(
        `ifood_pull_partial connection=${context.connectionId} read=${records.length} cutByBudget=${cutByBudget} failedReads=${reads.failures} lastError=${failedCode ?? 'none'}`,
      );
    }

    return {
      records,
      nextCursor: null,
      watermark: new Date().toISOString(),
      polledAtMs,
      ...(unavailableOrders.length ? { unavailableOrders } : {}),
      ...(partialReadCode ? { partialReadCode } : {}),
      acknowledgeTokens,
      // Eventos crus da MESMA pagina que sera confirmada: e daqui que o sync
      // le os eventos DELIVERY (ASSIGN_DRIVER, PICKUP/DROP_CODE...) para o
      // `logisticsEvents` do vinculo — um segundo polling perderia o que este
      // ack ja drenou. Os HANDSHAKE_DISPUTE/HANDSHAKE_SETTLEMENT (Plataforma
      // de Negociacao) seguem o mesmo canal, com o metadata INTEGRAL
      // (disputeId, action, expiresAt, alternatives...): filtrar campos aqui
      // deixaria o sync sem o prazo da disputa — e disputa sem prazo expira
      // com penalidade.
      channelEvents: events,
    };
  }

  /**
   * Acoes do ciclo de vida do pedido no iFood.
   *
   * `confirm` e a mais importante e nao e opcional: um pedido que ninguem
   * confirma e CANCELADO pelo iFood sozinho. Enquanto a integracao so lia,
   * todo pedido morria por decurso de prazo — inclusive os de homologacao.
   *
   * Todas devolvem 202 quando aceitas, e 409 quando o pedido ja passou daquele
   * estado (confirmar duas vezes). O 409 e PERMANENT de proposito: repetir nao
   * muda nada e o efeito ja existe.
   */
  /**
   * Le o catalogo do parceiro como ele esta agora.
   *
   * E o lado esquerdo de qualquer comparacao: sem saber o que ja esta publicado
   * nao ha como dizer o que a publicacao vai MUDAR, e publicar sem saber isso e
   * alterar preco na loja do cliente as cegas.
   *
   * Preco chega em unidade monetaria e sai em centavos daqui: e a fronteira
   * onde a conversao acontece, e deixar float circular pelo resto do sistema
   * reintroduziria erro de arredondamento em dinheiro.
   */
  /**
   * Instantaneo do catalogo para os COMANDOS de item (ver
   * `catalogSnapshotCache`). A publicacao e o diff continuam lendo
   * `fetchPartnerCatalog` direto: o lado esquerdo de um diff de precos nunca
   * pode vir de 30 s atras.
   */
  private async cachedPartnerCatalog(context: AdapterContext) {
    // Every network read/write is still authorized by the module-scoped transport gate.
    const key = context.connectionId;
    const scopeKey = JSON.stringify([
      context.tenantId,
      context.branchId,
      context.connectionId,
      context.config.merchantId,
      context.executionRevision,
    ]);
    const nowMs = Date.now();
    const cached = this.catalogSnapshotCache.get(key);
    if (cached && cached.scopeKey === scopeKey && cached.expiresAtMs > nowMs)
      return cached.snapshot;
    const snapshot = await this.fetchPartnerCatalog(context);
    this.catalogSnapshotCache.set(key, {
      expiresAtMs: nowMs + CATALOG_SNAPSHOT_CACHE_TTL_MS,
      scopeKey,
      snapshot,
    });
    return snapshot;
  }

  /**
   * Esquece o instantaneo da conexao: chamado por toda escrita no catalogo
   * (publicacao de item, criacao de secao). O comando seguinte rele.
   */
  private forgetCatalogSnapshot(context: AdapterContext) {
    this.catalogSnapshotCache.delete(context.connectionId);
  }

  async fetchPartnerCatalog(context: AdapterContext) {
    const merchantId = this.merchantId(context);
    const accessToken = await this.accessToken(context);
    const authorized = { Authorization: `Bearer ${accessToken}` };

    const catalogsResponse = await this.http(context).request({
      method: 'GET',
      url: `${IFOOD_BASE_URL}${CATALOGS_PATH(merchantId)}`,
      headers: authorized,
    });
    if (catalogsResponse.status < 200 || catalogsResponse.status >= 300) {
      throw new IntegrationAdapterError(
        'IFOOD_CATALOG_UNREADABLE',
        `Leitura do catalogo recusada com HTTP ${catalogsResponse.status}.`,
        catalogsResponse.status >= 500 || catalogsResponse.status === 429,
      );
    }

    const catalogs = Array.isArray(catalogsResponse.body)
      ? (catalogsResponse.body as Array<Record<string, unknown>>)
      : [];
    // Contexto DEFAULT e o cardapio de entrega. Publicar no contexto errado
    // colocaria o item numa vitrine que o cliente nao ve.
    const target =
      catalogs.find((catalog) =>
        Array.isArray(catalog.context)
          ? (catalog.context as unknown[]).includes('DEFAULT')
          : false,
      ) ?? catalogs[0];
    const catalogId =
      typeof target?.catalogId === 'string' ? target.catalogId : null;
    if (!catalogId) {
      throw new IntegrationAdapterError(
        'IFOOD_CATALOG_ABSENT',
        'O merchant nao possui catalogo utilizavel.',
      );
    }

    const categoriesResponse = await this.http(context).request({
      method: 'GET',
      url: `${IFOOD_BASE_URL}${CATEGORIES_WITH_ITEMS_PATH(merchantId, catalogId)}`,
      headers: authorized,
    });
    // Esta leitura define o lado esquerdo de TODO o diff. Um 401/429/500
    // tratado como lista vazia viraria "catalogo vazio lido com sucesso": o
    // plano classificaria o cardapio inteiro como CREATE, zero orfaos, e a
    // publicacao criaria secoes duplicadas ao lado das existentes — com os
    // itens antigos vendendo no preco velho e nenhum aviso na tela.
    if (categoriesResponse.status < 200 || categoriesResponse.status >= 300) {
      throw new IntegrationAdapterError(
        'IFOOD_CATALOG_UNREADABLE',
        `Leitura das categorias do catalogo recusada com HTTP ${categoriesResponse.status}.`,
        categoriesResponse.status >= 500 || categoriesResponse.status === 429,
      );
    }
    if (!Array.isArray(categoriesResponse.body)) {
      // Corpo 2xx que nao e lista (objeto de erro, HTML de proxy) e o mesmo
      // modo de falha: catalogo vazio inventado. Recusar e mais barato que
      // qualquer secao duplicada.
      throw new IntegrationAdapterError(
        'IFOOD_CATALOG_MALFORMED',
        'A leitura das categorias devolveu um corpo que nao e uma lista.',
      );
    }
    const rawCategories = categoriesResponse.body as Array<
      Record<string, unknown>
    >;

    const categories = rawCategories.map((category) => ({
      id: String(category.id ?? ''),
      name: String(category.name ?? ''),
      externalCode:
        typeof category.externalCode === 'string'
          ? category.externalCode
          : null,
      // Secao pausada no portal engole itens publicados nela; sem o status o
      // planejador reusaria a secao sem ter como avisar que ela esta invisivel.
      status:
        category.status === 'UNAVAILABLE'
          ? ('UNAVAILABLE' as const)
          : ('AVAILABLE' as const),
    }));

    const items = rawCategories.flatMap((category) => {
      const list = Array.isArray(category.items)
        ? (category.items as Array<Record<string, unknown>>)
        : [];
      return list.map((item) => ({
        ...catalogPublicationEvidence(item, category.id),
        id: String(item.id ?? ''),
        productId:
          typeof item.productId === 'string' && item.productId.trim()
            ? item.productId
            : null,
        externalCode:
          typeof item.externalCode === 'string' && item.externalCode
            ? item.externalCode
            : null,
        name: String(item.name ?? ''),
        priceCents: monetaryToCents(item.price),
        status:
          item.status === 'UNAVAILABLE'
            ? ('UNAVAILABLE' as const)
            : ('AVAILABLE' as const),
        categoryId: String(category.id ?? '') || null,
        // So entra quando o parceiro devolve o campo: null afirma "sem
        // descricao la", ausencia afirma "o parceiro nao contou" — e comparar
        // contra null inventado marcaria UPDATE eterno em todo item com
        // descricao local.
        ...(item.description !== undefined
          ? {
              description:
                typeof item.description === 'string' && item.description.trim()
                  ? item.description
                  : null,
            }
          : {}),
        // Foto segue a MESMA convencao da descricao. A listagem devolve `""`
        // para item sem foto — string vazia afirma "sem foto la" e vira null;
        // quando ha foto, vem a URL completa de CDN (que termina com o caminho
        // relativo devolvido pelo upload — e por esse sufixo que o cache local
        // reconhece a propria foto).
        ...(item.imagePath !== undefined
          ? {
              imagePath:
                typeof item.imagePath === 'string' && item.imagePath.trim()
                  ? item.imagePath
                  : null,
            }
          : {}),
        // Grupos de complementos: presentes na listagem com as opcoes
        // completas (nome, preco, status), o suficiente para o planejador
        // dizer UNCHANGED com honestidade. Campo que nao veio como lista fica
        // AUSENTE ("nao contei"), nunca lista vazia inventada — lista vazia
        // afirmaria "item sem grupos" sobre um item que pode te-los.
        ...(Array.isArray(item.optionGroups)
          ? {
              optionGroups: (
                item.optionGroups as Array<Record<string, unknown>>
              ).map((group) => ({
                id: String(group.id ?? ''),
                name: String(group.name ?? ''),
                // `Number` cru de proposito: min/max fora do formato viram NaN,
                // e NaN nunca e igual a nada — o planejador cai em UPDATE
                // conservador em vez de fingir que comparou.
                min: Number(group.min),
                max: Number(group.max),
                ...(typeof group.sequence === 'number'
                  ? { sequence: group.sequence }
                  : {}),
                status:
                  group.status === 'UNAVAILABLE'
                    ? ('UNAVAILABLE' as const)
                    : ('AVAILABLE' as const),
                ...(Array.isArray(group.options)
                  ? {
                      options: (
                        group.options as Array<Record<string, unknown>>
                      ).map((option) => ({
                        id: String(option.id ?? ''),
                        productId:
                          typeof option.productId === 'string'
                            ? option.productId
                            : null,
                        ...(typeof option.sequence === 'number'
                          ? { sequence: option.sequence }
                          : {}),
                        name: String(option.name ?? ''),
                        ...(option.imagePath !== undefined
                          ? {
                              imagePath:
                                typeof option.imagePath === 'string' &&
                                option.imagePath.trim()
                                  ? option.imagePath
                                  : null,
                            }
                          : {}),
                        priceCents: monetaryToCents(option.price),
                        status:
                          option.status === 'UNAVAILABLE'
                            ? ('UNAVAILABLE' as const)
                            : ('AVAILABLE' as const),
                      })),
                    }
                  : {}),
              })),
            }
          : {}),
      }));
    });

    return { catalogId, categories, items };
  }

  /**
   * Sobe uma imagem para o repositorio de midia do catalogo.
   *
   * A API exige o corpo `{ image: "data:<mime>;base64,..." }` — o prefixo
   * data-URI faz parte do contrato (provado: base64 puro responde 400
   * "NotABase64"). O retorno e o caminho RELATIVO (`<merchant>/<arquivo>`),
   * que e o valor aceito em `products[].imagePath` no PUT do item; a leitura
   * posterior devolve a URL completa de CDN terminando nesse caminho.
   *
   * Lanca em vez de devolver outcome: quem chama e o pipeline de foto, que ja
   * trata QUALQUER falha como aviso do item — foto e acessorio, preco e
   * essencial, e um throw aqui nunca pode derrubar a publicacao do item.
   */
  async uploadCatalogImage(
    context: AdapterContext,
    input: { base64: string; contentType: string },
  ): Promise<{ imagePath: string }> {
    const merchantId = this.merchantId(context);
    // O parceiro so aceita JPG/PNG; a foto enviada do aparelho chega em WebP.
    // Converte ANTES de pedir token: foto inconvertivel nao gasta chamada.
    const image = await toIfoodAcceptedImage(
      Buffer.from(input.base64, 'base64'),
    );
    const accessToken = await this.accessToken(context);
    const response = await this.http(context).request({
      method: 'POST',
      url: `${IFOOD_BASE_URL}${IMAGE_UPLOAD_PATH(merchantId)}`,
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        image: `data:${image.contentType};base64,${image.bytes.toString('base64')}`,
      }),
    });
    if (response.status < 200 || response.status >= 300) {
      throw new IntegrationAdapterError(
        'IFOOD_IMAGE_UPLOAD_FAILED',
        `Upload de imagem recusado com HTTP ${response.status}: ${describeProviderError(response.body)}`,
        response.status >= 500 || response.status === 429,
      );
    }
    const imagePath =
      response.body && typeof response.body === 'object'
        ? String((response.body as Record<string, unknown>).imagePath ?? '')
        : '';
    if (!imagePath) {
      // Sem o caminho nao ha o que colocar no PUT do item; seguir gravaria um
      // cache de foto apontando para o nada.
      throw new IntegrationAdapterError(
        'IFOOD_IMAGE_PATH_ABSENT',
        'O parceiro aceitou a imagem sem devolver o caminho.',
      );
    }
    return { imagePath };
  }

  /** Cria uma categoria no catalogo e devolve o id do parceiro. */
  async createPartnerCategory(
    context: AdapterContext,
    input: { catalogId: string; name: string; sequence: number },
  ): Promise<{ id: string }> {
    // Escrita no catalogo: o instantaneo dos comandos de item ja nao vale.
    this.forgetCatalogSnapshot(context);
    const merchantId = this.merchantId(context);
    const accessToken = await this.accessToken(context);
    const response = await this.http(context).request({
      method: 'POST',
      url: `${IFOOD_BASE_URL}${CATEGORIES_PATH(merchantId, input.catalogId)}`,
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        name: input.name,
        status: 'AVAILABLE',
        template: 'DEFAULT',
        sequence: input.sequence,
      }),
    });
    if (response.status < 200 || response.status >= 300) {
      // O MOTIVO do parceiro vai junto, como no PUT do item: um 4xx mudo aqui
      // ("recusada com HTTP 409") nao diz se a secao ja existe com outro nome
      // ou se o nome estourou o limite — e sao consertos diferentes.
      throw new IntegrationAdapterError(
        'IFOOD_CATEGORY_CREATE_FAILED',
        `Criacao de categoria recusada com HTTP ${response.status}: ${describeProviderError(response.body)}`,
        response.status >= 500 || response.status === 429,
      );
    }
    const id =
      response.body && typeof response.body === 'object'
        ? String((response.body as Record<string, unknown>).id ?? '')
        : '';
    if (!id) {
      // Sem o id nao ha como vincular item a categoria. Seguir devolveria itens
      // pendurados em categoria nenhuma.
      throw new IntegrationAdapterError(
        'IFOOD_CATEGORY_ID_ABSENT',
        'O parceiro criou a categoria sem devolver o identificador.',
        // `retryable: true` NAO significa "pode tentar de novo": significa que
        // o parceiro NAO provou recusa — ele respondeu 2xx, ou seja, a secao
        // provavelmente EXISTE do outro lado. O default `false` caia em
        // `partnerDefinitelyRefused` e autorizaria a publicacao seguinte a
        // criar a mesma secao outra vez. Mesmo raciocinio (e mesmo modo de
        // falha) do `EXTERNAL_ORDER_WITHOUT_ID` do Sob Demanda.
        true,
      );
    }
    return { id };
  }

  /**
   * Publica UM item. Um por chamada de proposito.
   *
   * O `PUT /items` do iFood nao e transacional em lote: uma lista parcialmente
   * aceita deixaria metade do cardapio publicado sem forma de saber qual
   * metade. Item por item, cada resultado e atribuivel e o que falhou pode ser
   * repetido sozinho.
   */
  async publishPartnerItem(
    context: AdapterContext,
    payload: unknown,
    hooks?: {
      idempotencyKey: string;
      onAccepted: CatalogBatchHooks['onAccepted'];
    },
  ): Promise<CommandOutcome> {
    // Escrita no catalogo: o instantaneo dos comandos de item ja nao vale
    // (antes do PUT, para um PUT que falha no meio tambem derrubar o cache).
    this.forgetCatalogSnapshot(context);
    try {
      const merchantId = this.merchantId(context);
      const accessToken = await this.accessToken(context);
      const response = await this.http(context).request({
        method: 'PUT',
        url: `${IFOOD_BASE_URL}${ITEMS_PATH(merchantId)}`,
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
      });
      if (response.status >= 200 && response.status < 300) {
        // O `PUT /items` TAMBEM e assincrono (03/09/2026): ele responde com
        // `batchId` e processa depois. Ate aqui o 2xx sozinho virava SUCCESS,
        // e e desse SUCCESS que `catalog-publication.service` deriva o
        // `publishedAt` do vinculo — ou seja, o sistema afirmava ao dono que o
        // cardapio estava no ar com base num "recebi". Lote nao confirmado
        // vira UNKNOWN, o item fica com desfecho UNKNOWN no relatorio e
        // NENHUM vinculo e gravado: nao ha `publishedAt` sem prova.
        const body = response.body as Record<string, unknown> | null;
        const receipt: CatalogRemoteReceipt = {
          batchId:
            typeof body?.batchId === 'string' && body.batchId
              ? body.batchId
              : null,
          resourceId: null,
          wholeBatch: true,
          expectedResourceIds: catalogPublicationResourceIds(payload),
          expectedPublication: catalogPublicationExpectation(payload),
        };
        const entry = {
          idempotencyKey: hooks?.idempotencyKey ?? 'publication',
          receipt,
        };
        await hooks?.onAccepted([entry]);
        const [result] = await this.reconcileCatalogBatch(context, [entry]);
        return result.outcome;
      }
      if (response.status >= 500) {
        return { kind: 'UNKNOWN', error: `HTTP ${response.status}` };
      }
      if (response.status === 429) {
        return { kind: 'TRANSIENT', error: `HTTP ${response.status}` };
      }
      // O MOTIVO entra no erro, nao so o status — e a CLASSE da recusa
      // (conflito / nao encontrado / validacao) vai na frente, para a tela
      // traduzir.
      //
      // Um 400 mudo custou uma rodada inteira de diagnostico: a API dizia
      // exatamente qual campo faltava ("item.productId must be a UUID") e o
      // adapter jogava isso fora. Publicacao falha por payload, e payload se
      // corrige lendo a reclamacao.
      return {
        kind: 'PERMANENT',
        error: describePartnerRejection(response.status, response.body),
      };
    } catch (error) {
      // Rejeicao pre-flight (rate limiter/disjuntor) vira TRANSIENT: a
      // requisicao nunca saiu, entao UNKNOWN abriria reconciliacao para um
      // efeito que nao existe. O resto preserva a duvida.
      return commandOutcomeFromError(error, 'ifood publicacao falhou');
    }
  }

  /**
   * Pausa ou retoma um item no catalogo do parceiro.
   *
   * `externalId` do comando e o NOSSO id de produto, que virou `externalCode`
   * na publicacao. Usar o id interno do iFood aqui obrigaria a guardar um
   * segundo identificador que muda quando o item e recriado.
   *
   * O mesmo mapeamento de erro de `postOrderAction`, pelo mesmo motivo: 5xx e
   * 429 sao TRANSIENT porque a proxima tentativa pode dar certo; 4xx e
   * PERMANENT porque tentar de novo daria o mesmo resultado; excecao e UNKNOWN
   * porque nao ha como saber se o parceiro aplicou antes de a conexao cair —
   * EXCETO a rejeicao pre-flight (`neverDispatched`), que e TRANSIENT porque a
   * requisicao comprovadamente nao saiu.
   */
  private async patchItemStatus(
    context: AdapterContext,
    externalCode: string,
    status: 'AVAILABLE' | 'UNAVAILABLE',
  ): Promise<CommandOutcome> {
    try {
      const merchantId = this.merchantId(context);

      // O endpoint exige o `itemId` DO PARCEIRO, singular — nao aceita
      // `externalCode` (provado contra a API real: qualquer corpo sem `itemId`
      // volta 400 "PatchItemStatusDto is not valid"). O comando carrega o nosso
      // id porque e o unico estavel do nosso lado; a traducao para o id do
      // parceiro acontece aqui, lendo o catalogo — e nao numa coluna local, que
      // ficaria obsoleta na primeira recriacao do item la. Instantaneo com
      // cache de 30 s por conexao: N comandos no mesmo drain = 2 GETs + N PATCHes.
      const partner = await this.cachedPartnerCatalog(context);
      const item = partner.items.find(
        (candidate) => candidate.externalCode === externalCode,
      );
      if (!item) {
        return {
          kind: 'PERMANENT',
          error: `IFOOD_ITEM_NOT_IN_CATALOG:${externalCode}`,
        };
      }
      if (item.status === status) {
        // Ja esta como pedido. Repetir o PATCH gastaria cota para nada e um
        // retry de comando ficaria em loop sobre um estado ja correto.
        return { kind: 'SUCCESS', providerRef: `${status}:${item.id}` };
      }

      const response = await this.withFreshTokenOn401(context, (token) =>
        this.http(context).request({
          method: 'PATCH',
          url: `${IFOOD_BASE_URL}${ITEM_STATUS_PATH(merchantId)}`,
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ itemId: item.id, status }),
        }),
      );
      if (response.status >= 200 && response.status < 300) {
        // 2xx e ACEITE, nao aplicacao: quem diz aplicado e o lote
        // (`settleCatalogBatch`). Ate 03/09/2026 esta linha carimbava SUCCESS
        // e mutava o instantaneo aqui — um lote que falhasse do lado do iFood
        // deixava o item vendendo esgotado sem rastro nenhum.
        const settlement = await this.settleCatalogBatch(
          context,
          merchantId,
          response.body,
          item.id,
        );
        if (settlement.kind === 'REFUSED') {
          return { kind: 'PERMANENT', error: settlement.error };
        }
        if (settlement.kind === 'UNCONFIRMED') {
          return { kind: 'UNKNOWN', error: settlement.error };
        }
        // O instantaneo passa a refletir o PATCH CONFIRMADO: o proximo comando
        // sobre o mesmo item (na mesma janela) nao le o estado de antes.
        item.status = status;
        return {
          kind: 'SUCCESS',
          providerRef:
            settlement.kind === 'CONFIRMED'
              ? `${status}:${item.id}:${settlement.batchId}`
              : `${status}:${item.id}`,
        };
      }
      if (response.status >= 500 || response.status === 429) {
        return { kind: 'TRANSIENT', error: `HTTP ${response.status}` };
      }
      // O motivo do parceiro entra no erro (um 400 mudo aqui ja custou uma
      // rodada inteira de diagnostico na publicacao), com a classe da recusa
      // na frente, no mesmo formato do PUT do item.
      return {
        kind: 'PERMANENT',
        error: describePartnerRejection(response.status, response.body),
      };
    } catch (error) {
      // Pre-flight barrado (embargo de 429, disjuntor) = TRANSIENT; o resto
      // continua UNKNOWN porque o PATCH pode ter chegado.
      return commandOutcomeFromError(
        error,
        `ifood item status ${status} falhou`,
      );
    }
  }

  /**
   * Preco de UM item no parceiro (checklist Catalog: PATCH de preco).
   *
   * Mesma mecanica do status: o comando carrega o NOSSO id de produto
   * (`externalCode` do item la) e a traducao para o `itemId` do parceiro
   * acontece aqui, lendo o catalogo. Item ja no preco pedido = SUCCESS sem
   * PATCH (um retry nao pode ficar em loop sobre um estado ja correto).
   * Preco ausente ou invalido no payload e PERMANENT: repetir nao o inventa.
   *
   * O corpo e `{ itemId, price: { value } }`, em reais — o mesmo `price` que
   * o `PUT /items` da publicacao envia. Shape do PATCH vem da doc publica
   * (NAO provado por sonda ate a primeira execucao real); uma recusa 4xx
   * chega classificada (`describePartnerRejection`) para a tela traduzir.
   */
  /**
   * Homologation bulk contract: prices use productId; statuses use item id.
   * A single accepted batch is polled once, then settled by resourceId. Never
   * retry through a different endpoint/payload after an uncertain response.
   */
  async sendCatalogBatch(
    context: AdapterContext,
    commands: readonly AdapterCommand[],
    hooks?: CatalogBatchHooks,
  ): Promise<CatalogCommandOutcome[]> {
    let accepted = false;
    let writeStarted = false;
    const outcomes = new Map<string, CommandOutcome>();
    const receipts = new Map<string, CatalogRemoteReceipt>();
    const finish = () =>
      commands.map((command) => ({
        idempotencyKey: command.idempotencyKey,
        ...(receipts.has(command.idempotencyKey)
          ? { receipt: receipts.get(command.idempotencyKey)! }
          : {}),
        outcome: outcomes.get(command.idempotencyKey) ?? {
          kind: 'UNKNOWN' as const,
          error: 'IFOOD_CATALOG_BATCH_UNCONFIRMED:missing outcome',
        },
      }));
    const settleRemaining = (outcome: CommandOutcome) => {
      for (const command of commands) {
        if (!outcomes.has(command.idempotencyKey))
          outcomes.set(command.idempotencyKey, outcome);
      }
      return finish();
    };
    if (!validCatalogCommandBatch(commands))
      return settleRemaining({
        kind: 'PERMANENT',
        error: 'IFOOD_CATALOG_BATCH_INVALID',
      });

    try {
      const merchantId = this.merchantId(context);
      // The parent PUT may have run on another worker and changed mappings.
      if (
        commands.some(
          (command) =>
            typeof command.payload?.publicationCommandId === 'string',
        )
      )
        this.forgetCatalogSnapshot(context);
      const partner = await this.cachedPartnerCatalog(context);
      const isPrice = commands[0].type === 'UPDATE_CATALOG_ITEM_PRICE';
      const status =
        commands[0].type === 'PAUSE_CATALOG_ITEM' ? 'UNAVAILABLE' : 'AVAILABLE';
      const pending: Array<{
        command: AdapterCommand;
        item: (typeof partner.items)[number];
        resourceId: string;
        priceCents: number;
      }> = [];
      for (const command of commands) {
        const matches = partner.items.filter(
          (item) => item.externalCode === command.externalId,
        );
        const item = matches[0];
        const priceCents = command.payload?.priceCents;
        if (matches.length !== 1 || !item.id) {
          outcomes.set(command.idempotencyKey, {
            kind: 'PERMANENT',
            error: `IFOOD_ITEM_MAPPING_INVALID:${command.externalId}`,
          });
          continue;
        }
        if (
          isPrice &&
          (!Number.isSafeInteger(priceCents) || (priceCents as number) < 0)
        ) {
          outcomes.set(command.idempotencyKey, {
            kind: 'PERMANENT',
            error: `IFOOD_ITEM_PRICE_INVALID:${String(priceCents)}`,
          });
          continue;
        }
        // O recurso e SEMPRE o item do parceiro: o PATCH real valida `itemId`
        // (ver o envio abaixo) e e por esse id que o lote responde.
        const resourceId = item.id;
        if (!resourceId) {
          outcomes.set(command.idempotencyKey, {
            kind: 'PERMANENT',
            error: `IFOOD_ITEM_PRODUCT_ID_MISSING:${item.id}`,
          });
          continue;
        }
        pending.push({
          command,
          item,
          resourceId,
          priceCents: isPrice ? (priceCents as number) : 0,
        });
      }
      const changed = pending.filter((entry) => {
        if (
          pending.filter((other) => other.resourceId === entry.resourceId)
            .length !== 1
        ) {
          outcomes.set(entry.command.idempotencyKey, {
            kind: 'PERMANENT',
            error: `IFOOD_CATALOG_RESOURCE_AMBIGUOUS:${entry.resourceId}`,
          });
          return false;
        }
        // The cache establishes identity only. Another worker or an audited
        // resolution may have changed this resource since the cached read.
        return true;
      });
      if (!changed.length) return finish();
      // UM PATCH POR ITEM, no formato que a API real valida.
      //
      // Medido em 12/11/2026 na loja de teste: o corpo em lista do guia
      // publico (`{ prices: [{ productId }] }` / `{ items: [{ id }] }`) volta
      // 400 "PatchItemPriceDto.itemId itemId must be a UUID" — o mesmo contrato
      // que `patchItemStatus` ja registrava como provado. O lote do NOSSO lado
      // continua existindo (uma reserva, um resultado por recurso); o que muda
      // e que cada recurso sai na propria chamada, com o proprio recibo.
      for (const entry of changed) {
        writeStarted = true;
        const response = await this.withFreshTokenOn401(context, (token) =>
          this.http(context).request({
            method: 'PATCH',
            url: `${IFOOD_BASE_URL}${isPrice ? ITEM_PRICE_PATH(merchantId) : ITEM_STATUS_PATH(merchantId)}`,
            headers: {
              Authorization: `Bearer ${token}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify(
              isPrice
                ? {
                    itemId: entry.resourceId,
                    price: { value: entry.priceCents / 100 },
                  }
                : { itemId: entry.resourceId, status },
            ),
          }),
        );
        if (response.status < 200 || response.status >= 300) {
          outcomes.set(entry.command.idempotencyKey, {
            kind:
              response.status >= 500
                ? 'UNKNOWN'
                : response.status === 429
                  ? 'TRANSIENT'
                  : 'PERMANENT',
            error: describePartnerRejection(response.status, response.body),
          });
          // 5xx/429 dizem respeito ao parceiro, nao a este item: parar aqui
          // evita repetir a mesma falha em cada recurso restante.
          if (response.status >= 500 || response.status === 429)
            return settleRemaining({
              kind: 'TRANSIENT',
              error: `HTTP ${response.status}`,
            });
          continue;
        }
        accepted = true;
        const batchId = readCatalogBatchId(response.body);
        const receipt: CatalogRemoteReceipt = {
          batchId,
          resourceId: entry.resourceId,
          expectedValue: isPrice
            ? { target: 'ITEM', priceCents: entry.priceCents }
            : { target: 'ITEM', status },
        };
        receipts.set(entry.command.idempotencyKey, receipt);
        await hooks?.onAccepted([
          { idempotencyKey: entry.command.idempotencyKey, receipt },
        ]);
        const applied = () => {
          if (isPrice) entry.item.priceCents = entry.priceCents;
          else entry.item.status = status;
        };
        if (!batchId) {
          // 2xx SEM lote: o parceiro aplicou na hora (mesmo comportamento
          // medido no `PUT /items`). Quem prova e a leitura nova do catalogo.
          const [confirmed] = await this.reconcileCatalogBatch(context, [
            { idempotencyKey: entry.command.idempotencyKey, receipt },
          ]);
          if (confirmed.outcome.kind === 'SUCCESS') applied();
          outcomes.set(entry.command.idempotencyKey, confirmed.outcome);
          continue;
        }

        // One immediate read. A still-running batch is resumed by the durable
        // GET-only scheduler, avoiding a burst of polls or another PATCH.
        // A consulta de UM recurso que falha nao pode travar os demais: o
        // PATCH dele ja foi aceito e fica em duvida ate a reconciliacao.
        const result = await this.withFreshTokenOn401(context, (token) =>
          this.http(context).request({
            method: 'GET',
            url: `${IFOOD_BASE_URL}${CATALOG_BATCH_PATH(merchantId, batchId)}`,
            headers: { Authorization: `Bearer ${token}` },
          }),
        ).catch(() => null);
        if (!result || result.status < 200 || result.status >= 300) {
          outcomes.set(entry.command.idempotencyKey, {
            kind: 'UNKNOWN',
            error: `${IFOOD_CATALOG_BATCH_UNCONFIRMED_CODE}:${batchId} ${result ? `HTTP ${result.status}` : 'confirmation unavailable'}`,
          });
          continue;
        }
        const view = readCatalogBatchView(result.body);
        const results = view.results.filter(
          (row) => row.resourceId === entry.resourceId,
        );
        let outcome: CommandOutcome;
        if (
          view.state !== 'COMPLETED' ||
          results.length !== 1 ||
          (!results[0].ok && !results[0].refused)
        ) {
          outcome = {
            kind: 'UNKNOWN',
            error: `${IFOOD_CATALOG_BATCH_UNCONFIRMED_CODE}:${batchId}:${entry.resourceId}`,
          };
        } else if (!results[0].ok) {
          outcome = {
            kind: 'PERMANENT',
            error: `${IFOOD_CATALOG_BATCH_FAILED_CODE}:${batchId} ${results[0].detail}`,
          };
        } else {
          outcome = { kind: 'SUCCESS', providerRef: batchId };
          applied();
        }
        outcomes.set(entry.command.idempotencyKey, outcome);
      }
      return finish();
    } catch (error) {
      const failure = commandOutcomeFromError(
        error,
        'ifood catalog batch falhou',
      );
      return settleRemaining(
        accepted
          ? {
              kind: 'UNKNOWN',
              error: `${IFOOD_CATALOG_BATCH_UNCONFIRMED_CODE}:poll failed after acceptance`,
            }
          : !writeStarted && failure.kind === 'UNKNOWN'
            ? { kind: 'TRANSIENT', error: failure.error }
            : failure,
      );
    }
  }

  /**
   * Le o catalogo ate a prova fechar ou o orcamento curto acabar. Cada leitura
   * e NOVA (o cache nunca prova uma escrita). Devolve o ultimo veredito: quem
   * nao fechou continua em duvida.
   */
  private async proveWithoutBatch(
    context: AdapterContext,
    judge: (
      snapshot: Awaited<ReturnType<IfoodAdapter['fetchPartnerCatalog']>>,
    ) => CatalogCommandOutcome[],
  ): Promise<CatalogCommandOutcome[]> {
    // Em teste nao ha parceiro com atraso para esperar: uma leitura basta.
    const waits =
      (this.config?.get<string>('NODE_ENV') ?? process.env.NODE_ENV) === 'test'
        ? []
        : CATALOG_NO_BATCH_PROOF_BACKOFF_MS;
    for (let attempt = 0; ; attempt++) {
      const verdict = judge(await this.fetchPartnerCatalog(context));
      if (
        verdict.every((entry) => entry.outcome.kind === 'SUCCESS') ||
        attempt >= waits.length
      )
        return verdict;
      await sleep(waits[attempt]);
      this.forgetCatalogSnapshot(context);
    }
  }

  async reconcileCatalogBatch(
    context: AdapterContext,
    receipts: readonly CatalogCommandReceipt[],
    preserveSnapshot = false,
  ): Promise<CatalogCommandOutcome[]> {
    const batchId = receipts[0]?.receipt.batchId;
    const unknown = (error: string): CatalogCommandOutcome[] =>
      receipts.map((entry) => ({
        ...entry,
        outcome: { kind: 'UNKNOWN', error },
      }));
    // `PUT /items` SEM lote (medido na homologacao em 12/11/2026): o parceiro
    // respondeu 200 sem `batchId` e o item ja estava publicado. Nao ha lote a
    // consultar, entao a unica prova aceitavel e a mesma do lote concluido sem
    // linha por recurso: uma leitura NOVA do catalogo que bata, campo a campo,
    // com a projecao enviada. Sem isso a duvida continua.
    if (
      !batchId &&
      receipts.length > 0 &&
      receipts.every(
        (entry) =>
          !entry.receipt.batchId &&
          entry.receipt.wholeBatch === true &&
          entry.receipt.resourceId === null &&
          !!entry.receipt.expectedPublication,
      )
    ) {
      try {
        if (!preserveSnapshot) this.forgetCatalogSnapshot(context);
        return await this.proveWithoutBatch(context, (snapshot) =>
          receipts.map((entry) => ({
            ...entry,
            outcome: matchesCatalogPublication(
              entry.receipt.expectedPublication!,
              snapshot,
            )
              ? {
                  kind: 'SUCCESS' as const,
                  providerRef: `${IFOOD_CATALOG_SYNC_PUBLICATION_REF}:${entry.receipt.expectedPublication!.itemId}`,
                }
              : {
                  kind: 'UNKNOWN' as const,
                  error: `${IFOOD_CATALOG_BATCH_UNCONFIRMED_CODE}:no batch:snapshot diverges`,
                },
          })),
        );
      } catch {
        return unknown(
          `${IFOOD_CATALOG_BATCH_UNCONFIRMED_CODE}:no batch:confirmation unavailable`,
        );
      }
    }
    // PATCH de preco/status SEM lote (medido em 12/11/2026): o parceiro
    // respondeu 2xx sem `batchId`. A prova e a leitura nova do catalogo com o
    // valor pedido para aquele recurso; qualquer diferenca mantem a duvida.
    if (
      !batchId &&
      receipts.length > 0 &&
      receipts.every(
        (entry) =>
          !entry.receipt.batchId &&
          entry.receipt.wholeBatch !== true &&
          !!entry.receipt.resourceId &&
          !!entry.receipt.expectedValue,
      )
    ) {
      try {
        if (!preserveSnapshot) this.forgetCatalogSnapshot(context);
        return await this.proveWithoutBatch(context, (snapshot) =>
          receipts.map((entry) => {
            const expected = entry.receipt.expectedValue!;
            const resourceId = entry.receipt.resourceId!;
            const observed =
              expected.target === 'ITEM'
                ? snapshot.items
                    .filter((item) => item.id === resourceId)
                    .filter((item) => item.publicationStateVerified !== false)
                : this.partnerOptionsById(snapshot, resourceId);
            const proven =
              observed.length > 0 &&
              (expected.target === 'OPTION' || observed.length === 1) &&
              (expected.priceCents !== undefined ||
                expected.status !== undefined) &&
              observed.every(
                (row) =>
                  (expected.priceCents === undefined ||
                    row.priceCents === expected.priceCents) &&
                  (expected.status === undefined ||
                    row.status === expected.status),
              );
            return {
              ...entry,
              outcome: proven
                ? {
                    kind: 'SUCCESS' as const,
                    providerRef: `${IFOOD_CATALOG_SYNC_PATCH_REF}:${resourceId}`,
                  }
                : {
                    kind: 'UNKNOWN' as const,
                    error: `${IFOOD_CATALOG_BATCH_UNCONFIRMED_CODE}:no batch:${resourceId}`,
                  },
            };
          }),
        );
      } catch {
        return unknown(
          `${IFOOD_CATALOG_BATCH_UNCONFIRMED_CODE}:no batch:confirmation unavailable`,
        );
      }
    }
    if (
      !batchId ||
      receipts.some(
        (entry) =>
          entry.receipt.batchId !== batchId ||
          (!entry.receipt.resourceId && entry.receipt.wholeBatch !== true) ||
          (entry.receipt.wholeBatch === true &&
            entry.receipt.resourceId !== null),
      )
    )
      return unknown('IFOOD_CATALOG_BATCH_RECEIPT_INVALID');
    try {
      const merchantId = this.merchantId(context);
      const result = await this.withFreshTokenOn401(context, (token) =>
        this.http(context).request({
          method: 'GET',
          url: `${IFOOD_BASE_URL}${CATALOG_BATCH_PATH(merchantId, batchId)}`,
          headers: { Authorization: `Bearer ${token}` },
        }),
      );
      if (result.status < 200 || result.status >= 300)
        return unknown(
          `${IFOOD_CATALOG_BATCH_UNCONFIRMED_CODE}:${batchId} HTTP ${result.status}`,
        );
      const view = readCatalogBatchView(result.body);
      // A prior cached price/status predates the late remote confirmation.
      if (!preserveSnapshot) this.forgetCatalogSnapshot(context);
      let snapshot: ReturnType<IfoodAdapter['fetchPartnerCatalog']> | undefined;
      return await Promise.all(
        receipts.map(async (entry) => {
          if (entry.receipt.wholeBatch === true) {
            const identities = view.results.map((result) => result.resourceId);
            const expected = entry.receipt.expectedResourceIds;
            const explicit =
              view.results.length > 0 &&
              identities.every(Boolean) &&
              new Set(identities).size === identities.length &&
              view.results.every((result) => result.ok || result.refused);
            let outcome: CommandOutcome = {
              kind: 'UNKNOWN',
              error: `${IFOOD_CATALOG_BATCH_UNCONFIRMED_CODE}:${batchId}:whole batch`,
            };
            if (view.state === 'COMPLETED' && explicit) {
              if (
                view.results.every((result) => result.ok) &&
                view.failureCount === 0
              ) {
                const complete =
                  Array.isArray(expected) &&
                  expected.length > 0 &&
                  expected.every(
                    (id) =>
                      typeof id === 'string' && id && identities.includes(id),
                  );
                // The official batch reference does not promise a row for every
                // nested PUT object. A completed batch plus a full fresh projection
                // can prove that case without making up a response contract.
                if (
                  complete ||
                  (entry.receipt.expectedPublication &&
                    matchesCatalogPublication(
                      entry.receipt.expectedPublication,
                      await (snapshot ??= this.fetchPartnerCatalog(context)),
                    ))
                )
                  outcome = { kind: 'SUCCESS', providerRef: batchId };
              } else if (view.results.some((result) => result.refused))
                outcome = {
                  kind: 'PERMANENT',
                  error: `${IFOOD_CATALOG_BATCH_FAILED_CODE}:${batchId} ${view.results
                    .filter((result) => result.refused)
                    .map((result) => `${result.resourceId}: ${result.detail}`)
                    .join('; ')}`,
                };
            }
            return { ...entry, outcome };
          }
          const matches = view.results.filter(
            (result) => result.resourceId === entry.receipt.resourceId,
          );
          let outcome: CommandOutcome = {
            kind: 'UNKNOWN',
            error: `${IFOOD_CATALOG_BATCH_UNCONFIRMED_CODE}:${batchId}:${entry.receipt.resourceId}`,
          };
          if (view.state === 'COMPLETED' && matches.length === 1) {
            if (matches[0].ok)
              outcome = { kind: 'SUCCESS', providerRef: batchId };
            else if (matches[0].refused)
              outcome = {
                kind: 'PERMANENT',
                error: `${IFOOD_CATALOG_BATCH_FAILED_CODE}:${batchId} ${matches[0].detail}`,
              };
          }
          return { ...entry, outcome };
        }),
      );
    } catch {
      return unknown(
        `${IFOOD_CATALOG_BATCH_UNCONFIRMED_CODE}:${batchId}:confirmation unavailable`,
      );
    }
  }

  private async patchItemPrice(
    context: AdapterContext,
    externalCode: string,
    priceCents: unknown,
  ): Promise<CommandOutcome> {
    if (!Number.isSafeInteger(priceCents) || (priceCents as number) < 0) {
      return {
        kind: 'PERMANENT',
        error: `IFOOD_ITEM_PRICE_INVALID:${String(priceCents)}`,
      };
    }
    const targetCents = priceCents as number;
    try {
      const merchantId = this.merchantId(context);
      // Mesmo instantaneo cacheado do status (ver `catalogSnapshotCache`).
      const partner = await this.cachedPartnerCatalog(context);
      const item = partner.items.find(
        (candidate) => candidate.externalCode === externalCode,
      );
      if (!item) {
        return {
          kind: 'PERMANENT',
          error: `IFOOD_ITEM_NOT_IN_CATALOG:${externalCode}`,
        };
      }
      if (item.priceCents === targetCents) {
        return {
          kind: 'SUCCESS',
          providerRef: `PRICE:${targetCents}:${item.id}`,
        };
      }
      const response = await this.withFreshTokenOn401(context, (token) =>
        this.http(context).request({
          method: 'PATCH',
          url: `${IFOOD_BASE_URL}${ITEM_PRICE_PATH(merchantId)}`,
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            itemId: item.id,
            price: { value: targetCents / 100 },
          }),
        }),
      );
      if (response.status >= 200 && response.status < 300) {
        // Ver o PATCH de status: 2xx e aceite, o lote e quem confirma.
        const settlement = await this.settleCatalogBatch(
          context,
          merchantId,
          response.body,
          item.id,
        );
        if (settlement.kind === 'REFUSED') {
          return { kind: 'PERMANENT', error: settlement.error };
        }
        if (settlement.kind === 'UNCONFIRMED') {
          return { kind: 'UNKNOWN', error: settlement.error };
        }
        item.priceCents = targetCents;
        return {
          kind: 'SUCCESS',
          providerRef:
            settlement.kind === 'CONFIRMED'
              ? `PRICE:${targetCents}:${item.id}:${settlement.batchId}`
              : `PRICE:${targetCents}:${item.id}`,
        };
      }
      if (response.status >= 500 || response.status === 429) {
        return { kind: 'TRANSIENT', error: `HTTP ${response.status}` };
      }
      return {
        kind: 'PERMANENT',
        error: describePartnerRejection(response.status, response.body),
      };
    } catch (error) {
      return commandOutcomeFromError(error, 'ifood item price falhou');
    }
  }

  /**
   * ===========================================================================
   * O PATCH DE CATALOGO E ASSINCRONO (03/09/2026)
   * ===========================================================================
   *
   * O DEFEITO. Ate aqui qualquer 2xx do PATCH virava SUCCESS: o comando ficava
   * SUCCEEDED no diario e o instantaneo local de 30 s passava a AFIRMAR que o
   * item ja estava no estado pedido — entao o comando seguinte nem tentava o
   * PATCH ("ja esta como pedido"). Se o lote falhasse do lado do iFood, o item
   * continuava vendendo esgotado e nada acusava ate alguem rodar a
   * reconciliacao de catalogo. E o pior tipo de falha: silenciosa, e ela apaga
   * o rastro que permitiria descobri-la.
   *
   * O QUE O PARCEIRO FAZ. As CINCO escritas de catalogo — os quatro PATCH
   * (items/status, items/price, options/status, options/price) e o
   * `PUT /items` da publicacao — respondem com um `batchId` e processam
   * DEPOIS. A doc publica e literal: consulte o
   * `GET /catalog/v2.0/merchants/{merchantId}/batch/{batchId}` ate o status
   * COMPLETED antes de considerar as mudancas aplicadas, e registre as falhas
   * individuais de `results[]` (`resourceId` + `result`). O 2xx significa
   * ACEITO PARA PROCESSAR, nunca APLICADO.
   *
   * A LEITURA ESCOLHIDA, conservadora em cada bifurcacao:
   *
   * - Corpo 2xx SEM `batchId` -> `NO_BATCH`, e o chamador mantem a leitura
   *   antiga (aplicado). Nao ha lote a consultar, e transformar isso em duvida
   *   pararia o "86" em todo ambiente que responde 204 sem corpo.
   * - Lote COMPLETED com o NOSSO recurso entre os sucessos -> CONFIRMED. So
   *   AQUI o instantaneo local pode ser mutado.
   * - Lote COMPLETED com o nosso recurso entre as falhas, ou `failureCount`
   *   sem lista de resultados -> REFUSED: o lote processou e recusou.
   * - Lote COMPLETED que NAO cita o nosso recurso -> UNCONFIRMED. Afirmar
   *   "aplicado" aqui seria exatamente o defeito que este bloco fecha.
   * - Lote ainda processando quando o orcamento acaba, ou GET do lote
   *   recusado -> UNCONFIRMED: o PATCH saiu e o efeito e DESCONHECIDO.
   *
   * UNCONFIRMED vira `UNKNOWN` no chamador, e isso NAO perde a virada: os
   * quatro comandos de catalogo sao REPLAY_SAFE (estado e preco ABSOLUTOS),
   * entao `nextCommandState` reagenda com backoff e, esgotadas as tentativas,
   * para em FAILED com `requiresReconciliation` — o oposto do sucesso
   * silencioso de antes. Na PUBLICACAO o mesmo UNKNOWN vira o desfecho
   * `UNKNOWN` do item no relatorio, e `linkPublishedItems` so grava vinculo
   * (com o `publishedAt` dentro) para `PUBLISHED`/`UNCHANGED`: nenhuma data de
   * publicacao nasce de um lote que ninguem confirmou.
   */
  private async settleCatalogBatch(
    context: AdapterContext,
    merchantId: string,
    acceptedBody: unknown,
    /**
     * O recurso cuja LINHA decide, ou `null` quando o lote inteiro e nosso.
     *
     * Os quatro PATCH levam UM recurso e o lote do parceiro pode falar de
     * outros: la a resposta esta na linha do nosso `resourceId`. O `PUT /items`
     * e o oposto — um PUT por item, mas o payload leva o item, os grupos e
     * TODAS as opcoes dele, e os ids que o lote devolve sao os que o parceiro
     * escolheu nomear. Procurar um id ali recusaria toda publicacao por
     * "lote fechou sem citar o recurso"; com `null` o veredito e do lote
     * inteiro, que e exatamente o que aquele PUT enviou.
     */
    resourceId: string | null,
  ): Promise<CatalogBatchSettlement> {
    const batchId = readCatalogBatchId(acceptedBody);
    if (!batchId) return { kind: 'NO_BATCH' };

    let view: CatalogBatchView;
    for (let attempt = 0; ; attempt += 1) {
      const response = await this.withFreshTokenOn401(context, (token) =>
        this.http(context).request({
          method: 'GET',
          url: `${IFOOD_BASE_URL}${CATALOG_BATCH_PATH(merchantId, batchId)}`,
          headers: { Authorization: `Bearer ${token}` },
        }),
      );
      if (response.status < 200 || response.status >= 300) {
        // Inclui o 404 do lote que ainda nao apareceu na leitura: nao e prova
        // de recusa, e chamar de sucesso seria inventar.
        return {
          kind: 'UNCONFIRMED',
          error: `${IFOOD_CATALOG_BATCH_UNCONFIRMED_CODE}:${batchId} (GET do lote respondeu HTTP ${response.status})`,
        };
      }
      view = readCatalogBatchView(response.body);
      if (view.state !== 'PROCESSING') break;
      if (attempt >= CATALOG_BATCH_POLL_BACKOFF_MS.length) break;
      await sleep(CATALOG_BATCH_POLL_BACKOFF_MS[attempt]);
    }

    if (view.state === 'PROCESSING') {
      return {
        kind: 'UNCONFIRMED',
        error: `${IFOOD_CATALOG_BATCH_UNCONFIRMED_CODE}:${batchId} (lote ainda ${view.rawStatus} apos ${CATALOG_BATCH_POLL_MAX_WAIT_MS} ms de espera)`,
      };
    }
    if (view.state === 'FAILED') {
      return {
        kind: 'REFUSED',
        error: `${IFOOD_CATALOG_BATCH_FAILED_CODE}:${batchId} (lote ${view.rawStatus})`,
      };
    }

    if (resourceId === null) {
      // O lote inteiro e nosso: QUALQUER linha recusada e recusa da
      // publicacao. E o erro parcial que a homologacao descreve — item aceito,
      // complemento recusado —, e chamar isso de publicado gravaria
      // `publishedAt` num cardapio que o parceiro so aceitou pela metade.
      const failed = view.results.filter((entry) => !entry.ok);
      if (failed.length > 0) {
        return {
          kind: 'REFUSED',
          error: `${IFOOD_CATALOG_BATCH_FAILED_CODE}:${batchId} ${failed
            .map((entry) => `${entry.resourceId || 'sem id'} ${entry.detail}`)
            .join(' | ')}`,
        };
      }
      if (view.failureCount > 0) {
        return {
          kind: 'REFUSED',
          error: `${IFOOD_CATALOG_BATCH_FAILED_CODE}:${batchId} (${view.failureCount} falha(s) no lote)`,
        };
      }
      return { kind: 'CONFIRMED', batchId };
    }

    const mine = view.results.find((entry) => entry.resourceId === resourceId);
    if (mine) {
      return mine.ok
        ? { kind: 'CONFIRMED', batchId }
        : {
            kind: 'REFUSED',
            error: `${IFOOD_CATALOG_BATCH_FAILED_CODE}:${batchId} ${mine.detail}`,
          };
    }
    if (view.results.length > 0) {
      return {
        kind: 'UNCONFIRMED',
        error: `${IFOOD_CATALOG_BATCH_UNCONFIRMED_CODE}:${batchId} (o lote fechou sem citar o recurso ${resourceId})`,
      };
    }
    // Sem lista de resultados o contador e o unico sinal, e o lote tem UM
    // recurso: uma falha nele e a falha do nosso.
    if (view.failureCount > 0) {
      return {
        kind: 'REFUSED',
        error: `${IFOOD_CATALOG_BATCH_FAILED_CODE}:${batchId} (${view.failureCount} falha(s) no lote)`,
      };
    }
    return { kind: 'CONFIRMED', batchId };
  }

  /**
   * Todas as aparicoes de UMA opcao no instantaneo do catalogo.
   *
   * O MESMO complemento ("Adicionar bacon") aparece dentro de todo item que
   * carrega o grupo dele, e o `optionId` no parceiro e o NOSSO id de
   * `Modifier` — entao um unico PATCH alcanca todas as aparicoes. A lista
   * existe para que a mutacao otimista do instantaneo corrija TODAS elas: com
   * uma so, o comando seguinte na mesma janela de 30 s leria o estado velho
   * pelo outro item e concluiria "ja esta como pedido" sobre um complemento
   * que ninguem pausou.
   */
  private partnerOptionsById(
    partner: Awaited<ReturnType<IfoodAdapter['fetchPartnerCatalog']>>,
    optionId: string,
  ) {
    const found: Array<{
      id: string;
      name: string;
      priceCents: number;
      status: 'AVAILABLE' | 'UNAVAILABLE';
    }> = [];
    for (const item of partner.items) {
      for (const group of item.optionGroups ?? []) {
        for (const option of group.options ?? []) {
          if (option.id === optionId) found.push(option);
        }
      }
    }
    return found;
  }

  /**
   * Pausa ou retoma um COMPLEMENTO no catalogo do parceiro.
   *
   * Criterio nomeado da homologacao do Catalogo, e o buraco operacional que o
   * "86" do item deixava aberto: acabou o bacon, o "X-Bacon" pausa certo e
   * "Adicionar bacon" continua vendavel dentro de todos os outros lanches.
   *
   * Mesma mecanica de `patchItemStatus`, com uma diferenca de identidade: o
   * comando carrega o nosso id de `Modifier` e ele JA E o `optionId` do
   * parceiro (a publicacao envia `options[].id = localModifierId`), entao a
   * traducao e uma busca no instantaneo — que existe para provar que a opcao
   * esta publicada la e para nao gastar cota com um PATCH ja aplicado.
   */
  private async patchOptionStatus(
    context: AdapterContext,
    optionId: string,
    status: 'AVAILABLE' | 'UNAVAILABLE',
    idempotencyKey: string,
    hooks?: CatalogBatchHooks,
  ): Promise<CommandOutcome> {
    let writeStarted = false;
    let accepted = false;
    try {
      const merchantId = this.merchantId(context);
      const partner = await this.cachedPartnerCatalog(context);
      const options = this.partnerOptionsById(partner, optionId);
      if (options.length === 0) {
        // Pode ser opcao nunca publicada OU item cujo parceiro nao devolveu
        // `optionGroups`. Nos dois casos o PATCH nao teria alvo conhecido e
        // repetir daria o mesmo resultado — recusa definitiva, com o id no
        // erro para a tela nomear o complemento.
        return {
          kind: 'PERMANENT',
          error: `IFOOD_OPTION_NOT_IN_CATALOG:${optionId}`,
        };
      }
      // Identity may be cached; value/status is never proof of a no-op.
      writeStarted = true;
      const response = await this.withFreshTokenOn401(context, (token) =>
        this.http(context).request({
          method: 'PATCH',
          url: `${IFOOD_BASE_URL}${OPTION_STATUS_PATH(merchantId)}`,
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ optionId, status }),
        }),
      );
      if (response.status >= 200 && response.status < 300) {
        accepted = true;
        const receipt = {
          batchId: readCatalogBatchId(response.body),
          resourceId: optionId,
          expectedValue: { target: 'OPTION', status },
        } satisfies CatalogRemoteReceipt;
        await hooks?.onAccepted([{ idempotencyKey, receipt }]);
        const [result] = await this.reconcileCatalogBatch(
          context,
          [{ idempotencyKey, receipt }],
          // Sem lote a prova e uma leitura NOVA: o cache nao serve.
          !!receipt.batchId,
        );
        if (result.outcome.kind === 'SUCCESS') {
          for (const option of options) option.status = status;
        }
        return result.outcome;
      }
      if (response.status >= 500 || response.status === 429) {
        return {
          kind: response.status >= 500 ? 'UNKNOWN' : 'TRANSIENT',
          error: `HTTP ${response.status}`,
        };
      }
      return {
        kind: 'PERMANENT',
        error: describePartnerRejection(response.status, response.body),
      };
    } catch (error) {
      const failure = commandOutcomeFromError(
        error,
        'ifood option mutation falhou',
      );
      if (accepted)
        return {
          kind: 'UNKNOWN',
          error: 'IFOOD_CATALOG_BATCH_UNCONFIRMED:accepted option',
        };
      return !writeStarted && failure.kind === 'UNKNOWN'
        ? { kind: 'TRANSIENT', error: failure.error }
        : failure;
    }
  }

  /**
   * Preco de UM complemento no parceiro (o segundo criterio nomeado).
   *
   * Mesma mecanica do preco do item: valor ABSOLUTO em unidade monetaria,
   * convertido de centavos so aqui; preco ja aplicado e SUCCESS sem PATCH;
   * payload sem centavo inteiro e recusa definitiva, porque repetir nao o
   * inventa.
   */
  private async patchOptionPrice(
    context: AdapterContext,
    optionId: string,
    priceCents: unknown,
    idempotencyKey: string,
    hooks?: CatalogBatchHooks,
  ): Promise<CommandOutcome> {
    if (!Number.isSafeInteger(priceCents) || (priceCents as number) < 0) {
      return {
        kind: 'PERMANENT',
        error: `IFOOD_OPTION_PRICE_INVALID:${String(priceCents)}`,
      };
    }
    const targetCents = priceCents as number;
    let writeStarted = false;
    let accepted = false;
    try {
      const merchantId = this.merchantId(context);
      const partner = await this.cachedPartnerCatalog(context);
      const options = this.partnerOptionsById(partner, optionId);
      if (options.length === 0) {
        return {
          kind: 'PERMANENT',
          error: `IFOOD_OPTION_NOT_IN_CATALOG:${optionId}`,
        };
      }
      // Identity may be cached; value/status is never proof of a no-op.
      writeStarted = true;
      const response = await this.withFreshTokenOn401(context, (token) =>
        this.http(context).request({
          method: 'PATCH',
          url: `${IFOOD_BASE_URL}${OPTION_PRICE_PATH(merchantId)}`,
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            optionId,
            price: { value: targetCents / 100 },
          }),
        }),
      );
      if (response.status >= 200 && response.status < 300) {
        accepted = true;
        const receipt = {
          batchId: readCatalogBatchId(response.body),
          resourceId: optionId,
          expectedValue: { target: 'OPTION', priceCents: targetCents },
        } satisfies CatalogRemoteReceipt;
        await hooks?.onAccepted([{ idempotencyKey, receipt }]);
        const [result] = await this.reconcileCatalogBatch(
          context,
          [{ idempotencyKey, receipt }],
          !!receipt.batchId,
        );
        if (result.outcome.kind === 'SUCCESS') {
          for (const option of options) option.priceCents = targetCents;
        }
        return result.outcome;
      }
      if (response.status >= 500 || response.status === 429) {
        return {
          kind: response.status >= 500 ? 'UNKNOWN' : 'TRANSIENT',
          error: `HTTP ${response.status}`,
        };
      }
      return {
        kind: 'PERMANENT',
        error: describePartnerRejection(response.status, response.body),
      };
    } catch (error) {
      const failure = commandOutcomeFromError(
        error,
        'ifood option mutation falhou',
      );
      if (accepted)
        return {
          kind: 'UNKNOWN',
          error: 'IFOOD_CATALOG_BATCH_UNCONFIRMED:accepted option',
        };
      return !writeStarted && failure.kind === 'UNKNOWN'
        ? { kind: 'TRANSIENT', error: failure.error }
        : failure;
    }
  }

  /**
   * O corte de 8 horas aplicado a um COMANDO. `null` = pode enviar.
   *
   * A referencia e o horario de ENTREGA aprendido na leitura do detalhe e
   * guardado no livro-caixa. Tres casos, e os tres sao decisoes escritas:
   *
   * 1. Entrega conhecida e a janela venceu -> PERMANENT. Nao e TRANSIENT: o
   *    tempo nao volta e reagendar so gastaria tentativas contra um pedido
   *    que o parceiro nao aceita mais atualizar. A linha do diario fica
   *    REJECTED com este codigo, e a tela do pedido mostra o motivo.
   * 2. Entrega conhecida e dentro da janela -> segue.
   * 3. ENTREGA DESCONHECIDA -> SEGUE. E o caso do comando enfileirado antes
   *    de qualquer leitura do detalhe (auto-aceite no mesmo ciclo, por
   *    exemplo) e do livro-caixa que expirou. Bloquear por uma idade que nao
   *    sabemos calcular travaria confirmacao de pedido NOVO — que custa
   *    cancelamento 901 na homologacao. Ler o detalhe so para descobrir a
   *    idade seria pior ainda: gastaria do orcamento de 10 leituras para
   *    responder uma pergunta sobre economia de leituras.
   */
  private async refuseIfOutsidePartnerWindow(
    context: AdapterContext,
    externalId: string,
    commandType: string,
  ): Promise<CommandOutcome | null> {
    const orderId = typeof externalId === 'string' ? externalId.trim() : '';
    if (!orderId) return null;
    const state = await this.orderReads.get(context.connectionId, orderId);
    const nowMs = Date.now();
    if (!isOutsidePartnerOrderWindow(state, nowMs)) return null;
    const overdueMs =
      nowMs -
      ((state.deliveryAtMs ?? nowMs) + IFOOD_ORDER_STALE_AFTER_DELIVERY_MS);
    const hours = Math.floor(overdueMs / 3_600_000);
    return {
      kind: 'PERMANENT',
      error: `${IFOOD_ORDER_WINDOW_EXPIRED_CODE}: ${commandType} recusado — o pedido ${orderId} passou das 8 horas do horario de entrega (ha ${hours} h alem do corte). A politica do iFood proibe atualizar o pedido a partir daqui.`,
    };
  }

  private async postOrderAction(
    context: AdapterContext,
    orderId: string,
    action: 'confirm' | 'startPreparation' | 'dispatch' | 'readyToPickup',
    // Corpo do contrato por acao. confirm, startPreparation e readyToPickup
    // nao tem corpo na doc (vai `{}`, como sempre foi); dispatch leva
    // deliveredBy.
    body: Record<string, string> = {},
  ): Promise<CommandOutcome> {
    try {
      const response = await this.withFreshTokenOn401(context, (accessToken) =>
        this.http(context).request({
          method: 'POST',
          url: `${IFOOD_BASE_URL}${ORDER_PATH(encodeURIComponent(orderId))}/${action}`,
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(body),
        }),
      );
      if (response.status >= 200 && response.status < 300) {
        return { kind: 'SUCCESS', providerRef: `${action}:${orderId}` };
      }
      if (response.status >= 500 || response.status === 429) {
        return { kind: 'TRANSIENT', error: `HTTP ${response.status}` };
      }
      // A reclamacao do parceiro vai junto: 'HTTP 400' sozinho no diario e na
      // pendencia CRITICAL nao diz se o confirm/dispatch foi recusado por
      // corpo, por estado do pedido ou por prazo.
      return {
        kind: 'PERMANENT',
        error: `HTTP ${response.status}: ${describeProviderError(response.body)}`,
      };
    } catch (error) {
      // Comando de DINHEIRO: a distincao importa dobrado. Pre-flight barrado
      // (embargo de 429 na lane de escrita) e TRANSIENT — o diario reagenda —
      // e nunca UNKNOWN, que ao esgotar tentativas abriria reconciliacao
      // humana para um POST que nunca existiu.
      return commandOutcomeFromError(error, `ifood ${action} falhou`);
    }
  }

  /**
   * Uma pagina do polling de eventos do marketplace, ja saneada.
   *
   * PUBLICO porque o `pull` nao e o unico interessado: os eventos DELIVERY
   * (ASSIGN_DRIVER, DELIVERY_PICKUP_CODE_REQUESTED...) nao sao estado de
   * pedido e nao viram registro canonico, mas alimentam a logistica do
   * vinculo. Quem consumir por fora deve saber que o polling e uma FILA
   * compartilhada com o `pull`: a via sem corrida e `channelEvents` na pagina
   * do proprio `pull`.
   */
  async pollEvents(context: AdapterContext): Promise<IfoodPolledEvent[]> {
    const merchantId = this.merchantId(context);
    const poll = async (forceRefresh: boolean) => {
      const accessToken = await this.accessToken(context, forceRefresh);
      return this.http(context).request({
        method: 'GET',
        url: `${IFOOD_BASE_URL}${EVENTS_PATH}`,
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'x-polling-merchants': merchantId,
        },
      });
    };
    // 401 com token dentro do prazo = token revogado/rotacionado do lado do
    // parceiro. Sem a releitura, o cache envenenado derrubava o polling (e a
    // loja, que so fica online enquanto ele roda) por ate 6 h.
    //
    // 29/08/2026: a releitura saiu DAQUI e passou a ser feita pelo envoltorio
    // de transporte (`http()`), que agora a aplica a TODA chamada com Bearer.
    // Fazer as duas produziria dois tokens e duas requisicoes por 401 — e
    // cada resposta 401 conta na taxa de erro de 1% que o parceiro mede neste
    // endpoint. O parametro `forceRefresh` do `poll` permanece porque o
    // `testConnection` e a rotacao deliberada ainda o usam.
    const response = await poll(false);
    // 204 = sem eventos novos: pagina vazia, nunca erro.
    if (response.status === 204) return [];
    // 403 numa conexao cuja sonda de merchants foi recusada POR MODULO: o app
    // nao tem como listar a loja, entao a unica leitura possivel da recusa e
    // "a loja nao autorizou o app no Portal do Parceiro". Conexao sem esse
    // desfecho gravado segue no codigo generico de sempre — o comportamento
    // existente nao muda para quem provou a posse pela lista.
    if (
      response.status === 403 &&
      context.ifoodMerchantProbe === 'MODULE_REFUSED'
    ) {
      throw new IntegrationAdapterError(
        IFOOD_MERCHANT_NOT_AUTHORIZED,
        'Polling de eventos recusado com HTTP 403: a loja nao autorizou o aplicativo no Portal do Parceiro.',
      );
    }
    if (response.status < 200 || response.status >= 300) {
      throw new IntegrationAdapterError(
        'IFOOD_EVENT_POLL_FAILED',
        `Polling de eventos recusado com HTTP ${response.status}.`,
        response.status >= 500 || response.status === 429,
      );
    }
    if (!Array.isArray(response.body)) {
      throw new IntegrationAdapterError(
        'IFOOD_EVENTS_INVALID',
        'Resposta de eventos nao e uma lista.',
      );
    }
    const events = response.body.map((entry) => normalizeIfoodEvent(entry));
    return this.isProduction()
      ? events.filter((event) => event.merchantId === merchantId)
      : events;
  }

  /**
   * Confirma ao iFood que os eventos ja foram consumidos.
   *
   * Sem ack, o polling devolve o mesmo evento indefinidamente: o UPSERT
   * idempotente absorve a repeticao, mas o custo por ciclo nunca cai e a fila
   * do parceiro nunca drena. E a unica ESCRITA que o modo read-only permite,
   * porque nao altera o pedido — apenas reconhece a leitura.
   */
  async sendCommand(
    context: AdapterContext,
    command: {
      type: ProviderCommandType;
      externalId: string;
      idempotencyKey: string;
      payload?: Record<string, unknown>;
    },
    hooks?: CatalogBatchHooks,
  ): Promise<CommandOutcome> {
    if (
      isCatalogMutationCommand(command.type) &&
      typeof command.payload?.publicationCommandId === 'string'
    )
      this.forgetCatalogSnapshot(context);
    // ===== CORTE DE 8 HORAS, LADO DA ESCRITA (29/08/2026) =====
    //
    // "Nao consulte nem ATUALIZE pedidos apos 8 horas do horario de entrega."
    // A leitura ja tinha guarda dentro de `fetchOrder`; a escrita nao tinha
    // nenhuma. O caso real que isto fecha: um `dispatch` (ou um relato de
    // logistica) que ficou represado por um kill switch, por uma conexao
    // PAUSED ou por reconciliacao humana e escoa dias depois — o diario o
    // reenviaria alegremente para um pedido que o parceiro ja arquivou.
    //
    // Cobre so os comandos que falam de um PEDIDO. Catalogo (86, preco,
    // secao), avaliacao e acknowledgment nao tem horario de entrega e ficam
    // de fora — a chave `externalId` deles nem e um pedido.
    if (ORDER_SCOPED_COMMANDS.has(command.type)) {
      const refused = await this.refuseIfOutsidePartnerWindow(
        context,
        command.externalId,
        command.type,
      );
      if (refused) return refused;
    }
    if (command.type === 'ACCEPT_ORDER') {
      return this.postOrderAction(context, command.externalId, 'confirm');
    }
    if (command.type === 'START_PREPARATION') {
      return this.postOrderAction(
        context,
        command.externalId,
        'startPreparation',
      );
    }
    if (command.type === 'DISPATCH_ORDER') {
      // Contrato da doc do Order (Endpoints > Despachar pedido): o corpo e
      // `{"deliveredBy": "MERCHANT"}`. Ate 11/09/2026 ia `{}`: o sandbox
      // aceitava e mudava o status, e o wizard de homologacao zerou o
      // cenario "Pedido Despachado Imediato". Despacho so existe para frota
      // propria, entao o valor e fixo; o do diario so vale se for o mesmo.
      return this.postOrderAction(context, command.externalId, 'dispatch', {
        deliveredBy: 'MERCHANT',
      });
    }
    // Comparacao por string: READY_TO_PICKUP entra no enum pela migration
    // `homologation_wave1` — antes do client regenerar o literal nao pertence
    // ao tipo (mesmo padrao dos REPORT_*). Rota POST /readyToPickup provada
    // por sonda no sandbox (202) em 2026-07-31; obrigatoria em TAKEOUT
    // (notifica o cliente) e permitida em DELIVERY como aviso de pronto.
    if ((command.type as string) === 'READY_TO_PICKUP') {
      return this.postOrderAction(context, command.externalId, 'readyToPickup');
    }
    if (command.type === 'REQUEST_CANCELLATION') {
      return this.requestCancellation(context, command);
    }
    // Resposta ao cancelamento pedido pelo cliente. Comparacao por string: os
    // literais entram no enum pela migration `consumer_cancellation_commands`.
    if ((command.type as string) === 'ACCEPT_CONSUMER_CANCELLATION') {
      return this.decideConsumerCancellation(
        context,
        command.externalId,
        'acceptCancellation',
      );
    }
    if ((command.type as string) === 'DENY_CONSUMER_CANCELLATION') {
      return this.decideConsumerCancellation(
        context,
        command.externalId,
        'denyCancellation',
      );
    }

    if (
      command.type === 'PAUSE_CATALOG_ITEM' ||
      command.type === 'RESUME_CATALOG_ITEM'
    ) {
      return this.patchItemStatus(
        context,
        command.externalId,
        command.type === 'PAUSE_CATALOG_ITEM' ? 'UNAVAILABLE' : 'AVAILABLE',
      );
    }
    // Preco alterado no cadastro. Lookup por string: o literal entra no enum
    // pela migration `catalog_item_price_command` (mesmo padrao dos REPORT_*).
    if ((command.type as string) === 'UPDATE_CATALOG_ITEM_PRICE') {
      return this.patchItemPrice(
        context,
        command.externalId,
        command.payload?.priceCents,
      );
    }
    // O "86" do COMPLEMENTO. Lookup por string pelo mesmo motivo: os literais
    // so pertencem ao enum depois da migration `o_86_do_complemento`.
    if (
      (command.type as string) === 'PAUSE_CATALOG_OPTION' ||
      (command.type as string) === 'RESUME_CATALOG_OPTION'
    ) {
      return this.patchOptionStatus(
        context,
        command.externalId,
        (command.type as string) === 'PAUSE_CATALOG_OPTION'
          ? 'UNAVAILABLE'
          : 'AVAILABLE',
        command.idempotencyKey,
        hooks,
      );
    }
    if ((command.type as string) === 'UPDATE_CATALOG_OPTION_PRICE') {
      return this.patchOptionPrice(
        context,
        command.externalId,
        command.payload?.priceCents,
        command.idempotencyKey,
        hooks,
      );
    }

    // Logistica reversa (frota propria reportada ao iFood). Lookup por string
    // porque os tres valores entram no enum via migration — comparar contra o
    // literal antes de o client regenerar nao compilaria.
    if (REPORT_LOGISTICS_PATHS[command.type as string]) {
      return this.postLogisticsReport(context, command);
    }

    // Onda 3. Lookup por string pelo mesmo motivo dos REPORT_*: os literais
    // so pertencem ao enum depois da migration `reviews_and_shipping`.
    if ((command.type as string) === 'ANSWER_REVIEW') {
      return this.runCommand(command, () =>
        this.answerReview(
          context,
          command.externalId,
          typeof command.payload?.text === 'string' ? command.payload.text : '',
        ),
      );
    }
    if ((command.type as string) === 'REQUEST_DRIVER') {
      return this.runCommand(command, () =>
        this.requestDriver(
          context,
          command.externalId,
          typeof command.payload?.quoteId === 'string'
            ? command.payload.quoteId
            : '',
        ),
      );
    }
    if ((command.type as string) === 'CANCEL_DRIVER_REQUEST') {
      return this.runCommand(command, async () => {
        const result = await this.cancelRequestDriver(
          context,
          command.externalId,
          typeof command.payload?.reason === 'string'
            ? command.payload.reason
            : undefined,
        );
        if (!result.ok) {
          // Estado que nao aceita cancelamento nao e falha de infraestrutura:
          // repetir daria o mesmo. PERMANENT com o motivo do parceiro.
          throw new IntegrationAdapterError(
            'IFOOD_CANCEL_DRIVER_NOT_APPLICABLE',
            result.reason ?? 'Pedido nao aceita cancelamento de entregador.',
          );
        }
      });
    }

    if (command.type !== 'ACKNOWLEDGE_EVENTS') {
      // Nao lanca: devolver PERMANENT deixa o diario registrar a recusa em vez
      // de transformar capability ausente em erro de infraestrutura.
      return {
        kind: 'PERMANENT',
        error: `IFOOD_COMMAND_UNSUPPORTED:${command.type}`,
      };
    }

    const eventIds = Array.isArray(command.payload?.eventIds)
      ? (command.payload.eventIds as unknown[]).filter(
          (value): value is string => typeof value === 'string' && !!value,
        )
      : [];
    if (eventIds.length === 0) {
      return { kind: 'PERMANENT', error: 'IFOOD_ACK_WITHOUT_EVENT_IDS' };
    }

    try {
      const accessToken = await this.accessToken(context);
      // O iFood aceita no maximo 2000 ids por requisicao de ack. Uma fila
      // acumulada depois de uma indisponibilidade longa passa disso, e um
      // POST unico voltaria 4xx — com TODOS os eventos seguindo sem ack,
      // reentregues a cada 30 s e contando strike.
      for (let start = 0; start < eventIds.length; start += IFOOD_MAX_ACK_IDS) {
        const chunk = eventIds.slice(start, start + IFOOD_MAX_ACK_IDS);
        const response = await this.http(context).request({
          method: 'POST',
          url: `${IFOOD_BASE_URL}${ACKNOWLEDGMENT_PATH}`,
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(chunk.map((id) => ({ id }))),
        });
        if (response.status >= 200 && response.status < 300) continue;
        // 5xx e 429 sao indisponibilidade: o iFood recusou na porta, entao
        // nada deste lote foi confirmado e repetir e seguro. Os lotes ja
        // confirmados nao voltam; os seguintes voltam no proximo polling.
        if (response.status >= 500 || response.status === 429) {
          return { kind: 'TRANSIENT', error: `HTTP ${response.status}` };
        }
        return { kind: 'PERMANENT', error: `HTTP ${response.status}` };
      }
      return { kind: 'SUCCESS', providerRef: command.idempotencyKey };
    } catch (error) {
      // Timeout / socket cortado: a requisicao pode ter chegado. `UNKNOWN`
      // preserva essa duvida ate a reconciliacao — colapsar em TRANSIENT
      // afirmaria que nada aconteceu, o que nao sabemos. A UNICA excecao e a
      // rejeicao pre-flight (`neverDispatched`): ali "nada aconteceu" e fato.
      return commandOutcomeFromError(error, 'ifood ack falhou');
    }
  }

  /**
   * Ponte entre um metodo que LANCA (a forma dos metodos publicos deste
   * adapter) e o `CommandOutcome` que o diario entende.
   *
   * O mapa preserva a duvida: `IntegrationAdapterError` com `retryable` vira
   * TRANSIENT (o parceiro nao processou), sem `retryable` vira PERMANENT (a
   * recusa se repetiria), e qualquer OUTRO erro — timeout, socket cortado,
   * JSON ilegivel — vira UNKNOWN, porque a requisicao PODE ter chegado.
   * Colapsar isso em TRANSIENT afirmaria que nada aconteceu; num comando que
   * mobiliza entregador ou publica texto no app do cliente, essa afirmacao
   * errada gera efeito duplicado.
   */
  private async runCommand(
    command: { idempotencyKey: string; externalId: string },
    run: () => Promise<unknown>,
  ): Promise<CommandOutcome> {
    try {
      await run();
      return { kind: 'SUCCESS', providerRef: command.idempotencyKey };
    } catch (error) {
      if (error instanceof IntegrationAdapterError) {
        return {
          kind: error.retryable ? 'TRANSIENT' : 'PERMANENT',
          error: `${error.code}: ${error.message}`,
        };
      }
      return {
        kind: 'UNKNOWN',
        error: error instanceof Error ? error.message : 'ifood comando falhou',
      };
    }
  }

  /**
   * Uma pagina de avaliacoes da loja (modulo Review **v2.0** — a v1 responde
   * 410 Gone; ver `REVIEWS_PATH`).
   *
   * O que esta comprovado e o ENVELOPE: rota, paginacao e contagem. O
   * conteudo de cada item nao (loja de teste com zero avaliacoes), por isso
   * `parseReview` e tolerante e nada e inventado — ver
   * `IFOOD_REVIEW_ITEM_SHAPE`.
   *
   * `size` do chamador vira o parametro `pageSize` do parceiro: mandar `size`
   * e ser ignorado em silencio (a resposta volta com 10 sempre), e uma
   * paginacao que anda de 25 em 25 sobre paginas de 10 PULA avaliacoes.
   */
  async fetchReviews(
    context: AdapterContext,
    options: {
      page?: number;
      size?: number;
      dateFrom?: string;
      dateTo?: string;
      /**
       * true = a janela de 90 dias e cobrada pelo PARCEIRO (400 com a regra
       * escrita), nao aqui. Caminho da consulta ao vivo da tela; a varredura
       * do espelho continua recusando antes da rede.
       */
      partnerValidatesWindow?: boolean;
      /**
       * true = o `size` vai CRU ao parceiro (inteiro >= 1, so com o teto de
       * sanidade) e quem recusa acima de 50 e ELE: `pageSize=100` -> 400
       * `pageSize must be <= 50`. E o cenario "teste de limite (100)" da
       * homologacao. Sem a opcao (varredura do espelho) o teto de 50 segue
       * aplicado aqui.
       */
      partnerValidatesPageSize?: boolean;
    } = {},
  ): Promise<IfoodReviewsPage> {
    const merchantId = this.merchantId(context);
    const page =
      Number.isFinite(options.page) && Number(options.page) >= 1
        ? Math.floor(Number(options.page))
        : 1;
    // Capado em 50 ANTES da rede no caminho do espelho: acima disso o
    // parceiro recusa com 400 e a varredura perderia a rodada inteira.
    const sizeCap = options.partnerValidatesPageSize
      ? IFOOD_REVIEW_PAGE_SIZE_SANITY_MAX
      : IFOOD_REVIEW_PAGE_SIZE_MAX;
    const size =
      Number.isFinite(options.size) && Number(options.size) >= 1
        ? Math.min(sizeCap, Math.floor(Number(options.size)))
        : 10;
    const params = new URLSearchParams({
      page: String(page),
      pageSize: String(size),
      // Sem isto nao vem `total`/`pageCount`, e "tem proxima pagina?" so
      // poderia ser adivinhado pelo tamanho da pagina cheia.
      addCount: 'true',
    });
    const from = reviewWindowInstant(options.dateFrom, 'dateFrom');
    const to = reviewWindowInstant(options.dateTo, 'dateTo');
    if (from) {
      const oldest =
        Date.now() - IFOOD_REVIEW_MAX_WINDOW_DAYS * 24 * 60 * 60 * 1000;
      if (!options.partnerValidatesWindow && Date.parse(from) < oldest) {
        // Recusar aqui, com a regra do parceiro escrita, e melhor que gastar
        // a chamada para receber `date filters can't exceed 90 days ago` — e
        // MUITO melhor que encolher a janela em silencio, que devolveria
        // menos avaliacoes do que o chamador pediu sem ninguem perceber.
        throw new IntegrationAdapterError(
          'IFOOD_REVIEW_WINDOW_TOO_OLD',
          `O iFood so aceita filtro de data dentro de ${IFOOD_REVIEW_MAX_WINDOW_DAYS} dias.`,
        );
      }
      params.set('dateFrom', from);
    }
    if (to) params.set('dateTo', to);

    const accessToken = await this.accessToken(context);
    const response = await this.http(context).request({
      method: 'GET',
      url: `${IFOOD_BASE_URL}${REVIEWS_PATH(merchantId)}?${params.toString()}`,
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (response.status === 403) {
      throw withHttpStatus(
        new IntegrationAdapterError(
          'IFOOD_REVIEWS_FORBIDDEN',
          'O modulo de avaliacoes nao esta habilitado para esta credencial (403 do parceiro).',
        ),
        403,
      );
    }
    if (response.status === 204) {
      return {
        items: [],
        page,
        size,
        requestedSize: size,
        hasNextPage: false,
        total: null,
        pageCount: null,
      };
    }
    if (response.status < 200 || response.status >= 300) {
      // 400 aqui carrega o texto do parceiro (`pageSize must be <= 50`,
      // `date filters can't exceed 90 days ago`) e o status: a tela ao vivo
      // mostra a recusa dele, nao uma traducao nossa.
      throw withHttpStatus(
        new IntegrationAdapterError(
          'IFOOD_REVIEWS_FAILED',
          `Avaliacoes recusadas com HTTP ${response.status}: ${describeReviewError(response.body)}`,
          response.status >= 500 || response.status === 429,
        ),
        response.status,
      );
    }
    if (
      !response.body ||
      typeof response.body !== 'object' ||
      Array.isArray(response.body)
    ) {
      // 2xx com HTML de proxy viraria "a loja nao tem avaliacao nenhuma" — e
      // o sync marcaria tudo como lido. Recusar e mais honesto.
      throw new IntegrationAdapterError(
        'IFOOD_REVIEWS_MALFORMED',
        'Resposta de avaliacoes nao e um objeto JSON.',
      );
    }
    const body = response.body as Record<string, unknown>;
    const list = Array.isArray(body.reviews)
      ? (body.reviews as unknown[])
      : Array.isArray(body.items)
        ? (body.items as unknown[])
        : [];
    const items = list
      .map((entry) => parseReview(entry))
      .filter((review): review is IfoodReview => review !== null);
    const total = finiteNumber(body.total);
    const pageCount = finiteNumber(body.pageCount);
    const echoedPage = finiteNumber(body.page) ?? page;
    const echoedSize = finiteNumber(body.size) ?? size;
    return {
      items,
      page: echoedPage,
      // O `size` ECOADO manda: se o parceiro capar a pagina, quem pagina
      // precisa saber do tamanho real, nao do que foi pedido.
      size: echoedSize,
      requestedSize: size,
      hasNextPage:
        pageCount !== null
          ? echoedPage < pageCount
          : // Sem contagem: pagina cheia sugere que ha mais. Nunca "false"
            // por otimismo — parar cedo perderia avaliacao sem responder.
            items.length >= echoedSize && items.length > 0,
      total,
      pageCount,
    };
  }

  /**
   * UMA avaliacao, lida AO VIVO no parceiro (`GET .../reviews/{id}`).
   *
   * Existe para a tela conferir o estado no iFood sem esperar a proxima
   * varredura do espelho: "ja foi respondida la?", "o texto publicado e o
   * nosso?". 404 vira `IFOOD_REVIEW_NOT_FOUND` (avaliacao removida ou id
   * alheio), 403 o mesmo erro tipado da lista. O item passa por `parseReview`
   * — mesmo parser, mesma tolerancia de shape.
   */
  async fetchReview(
    context: AdapterContext,
    reviewId: string,
  ): Promise<IfoodReview> {
    const id = typeof reviewId === 'string' ? reviewId.trim() : '';
    if (!id) {
      throw new IntegrationAdapterError(
        'IFOOD_REVIEW_ID_INVALID',
        'Avaliacao sem identificador: nada para ler.',
      );
    }
    const merchantId = this.merchantId(context);
    const accessToken = await this.accessToken(context);
    const response = await this.http(context).request({
      method: 'GET',
      url: `${IFOOD_BASE_URL}${REVIEW_DETAIL_PATH(merchantId, encodeURIComponent(id))}`,
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (response.status === 404) {
      // Com o status anexado: o id inexistente da homologacao
      // (00000000-0000-0000-0000-000000000000) tem que chegar a tela como o
      // 404 do parceiro, legivel.
      throw withHttpStatus(
        new IntegrationAdapterError(
          'IFOOD_REVIEW_NOT_FOUND',
          'O iFood nao encontrou esta avaliacao (ela pode ter sido removida).',
        ),
        404,
      );
    }
    if (response.status === 403) {
      throw withHttpStatus(
        new IntegrationAdapterError(
          'IFOOD_REVIEWS_FORBIDDEN',
          'O modulo de avaliacoes nao esta habilitado para esta credencial (403 do parceiro).',
        ),
        403,
      );
    }
    if (response.status < 200 || response.status >= 300) {
      throw withHttpStatus(
        new IntegrationAdapterError(
          'IFOOD_REVIEW_FETCH_FAILED',
          `Avaliacao recusada com HTTP ${response.status}: ${describeReviewError(response.body)}`,
          response.status >= 500 || response.status === 429,
        ),
        response.status,
      );
    }
    const review = parseReview(response.body);
    if (!review) {
      throw new IntegrationAdapterError(
        'IFOOD_REVIEW_MALFORMED',
        'Resposta da avaliacao nao e um objeto com id.',
      );
    }
    return review;
  }

  /**
   * Media, contagem e distribuicao das notas.
   *
   * 404 e ESTADO ("Summary not found" — loja sem avaliacao), nao erro: a rota
   * existe (merchant alheio no mesmo caminho responde 403, e rota inexistente
   * no gateway responderia "no Route matched"). O shape do 200 nao esta
   * confirmado — ver `parseReviewSummary`.
   */
  async fetchReviewSummary(
    context: AdapterContext,
  ): Promise<IfoodReviewSummaryResult> {
    const merchantId = this.merchantId(context);
    const accessToken = await this.accessToken(context);
    const response = await this.http(context).request({
      method: 'GET',
      url: `${IFOOD_BASE_URL}${REVIEW_SUMMARY_PATH(merchantId)}`,
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (response.status === 404 || response.status === 204) {
      return { unavailable: true, reason: 'NO_SUMMARY' };
    }
    if (response.status === 403) {
      throw new IntegrationAdapterError(
        'IFOOD_REVIEW_SUMMARY_FORBIDDEN',
        'O modulo de avaliacoes nao esta habilitado para esta credencial (403 do parceiro).',
      );
    }
    if (response.status < 200 || response.status >= 300) {
      throw new IntegrationAdapterError(
        'IFOOD_REVIEW_SUMMARY_FAILED',
        `Resumo de avaliacoes recusado com HTTP ${response.status}: ${describeReviewError(response.body)}`,
        response.status >= 500 || response.status === 429,
      );
    }
    return parseReviewSummary(response.body);
  }

  /**
   * Publica a resposta da loja numa avaliacao.
   *
   * O campo do corpo e `text` — provado por sonda, e CONTRA o que o texto do
   * erro do parceiro sugere (ele chama o campo de "reply"). Os limites 10-300
   * tambem sao do parceiro; a checagem local existe para o operador receber a
   * regra ANTES de gastar a chamada, nao para reescrever o texto dele: nada e
   * truncado (cortar a resposta publicaria uma frase pela metade no app do
   * cliente).
   *
   * `extra` passa CRU para o corpo — se o parceiro exigir um campo novo
   * (ex.: identificador de pesquisa), da para atender sem mudar assinatura.
   */
  async answerReview(
    context: AdapterContext,
    reviewId: string,
    text: string,
    extra?: Record<string, unknown>,
    options: {
      /**
       * true = o texto vai ao parceiro mesmo fora de 10..300 e quem recusa e
       * ELE (400 com a regra escrita). E o caminho da tela ao vivo usada na
       * homologacao: o avaliador confere que a regra e aplicada pelo iFood e
       * que a recusa dele aparece na tela. Texto vazio continua barrado
       * aqui — nao ha o que enviar.
       */
      partnerValidatesLength?: boolean;
    } = {},
  ): Promise<{ ok: boolean }> {
    const id = typeof reviewId === 'string' ? reviewId.trim() : '';
    if (!id) {
      throw new IntegrationAdapterError(
        'IFOOD_REVIEW_ANSWER_INVALID',
        'Avaliacao sem identificador: nada para responder.',
      );
    }
    const answer = typeof text === 'string' ? text.trim() : '';
    if (!answer) {
      throw new IntegrationAdapterError(
        'IFOOD_REVIEW_ANSWER_TOO_SHORT',
        `O iFood exige no minimo ${IFOOD_REVIEW_ANSWER_MIN_LENGTH} caracteres na resposta.`,
      );
    }
    if (
      !options.partnerValidatesLength &&
      answer.length < IFOOD_REVIEW_ANSWER_MIN_LENGTH
    ) {
      throw new IntegrationAdapterError(
        'IFOOD_REVIEW_ANSWER_TOO_SHORT',
        `O iFood exige no minimo ${IFOOD_REVIEW_ANSWER_MIN_LENGTH} caracteres na resposta.`,
      );
    }
    if (
      !options.partnerValidatesLength &&
      answer.length > IFOOD_REVIEW_ANSWER_MAX_LENGTH
    ) {
      throw new IntegrationAdapterError(
        'IFOOD_REVIEW_ANSWER_TOO_LONG',
        `O iFood aceita no maximo ${IFOOD_REVIEW_ANSWER_MAX_LENGTH} caracteres na resposta.`,
      );
    }
    const merchantId = this.merchantId(context);
    const accessToken = await this.accessToken(context);
    const response = await this.http(context).request({
      method: 'POST',
      url: `${IFOOD_BASE_URL}${REVIEW_ANSWER_PATH(
        merchantId,
        encodeURIComponent(id),
      )}`,
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ ...(extra ?? {}), text: answer }),
    });
    if (response.status >= 200 && response.status < 300) {
      return { ok: true };
    }
    // Toda recusa abaixo leva o status do parceiro (`httpStatus`): a tela ao
    // vivo mostra o 400/404/409/422 dele, nao uma traducao nossa.
    if (response.status === 403) {
      throw withHttpStatus(
        new IntegrationAdapterError(
          'IFOOD_REVIEW_ANSWER_FORBIDDEN',
          'O modulo de avaliacoes nao esta habilitado para esta credencial (403 do parceiro).',
        ),
        403,
      );
    }
    if (response.status === 404) {
      throw withHttpStatus(
        new IntegrationAdapterError(
          'IFOOD_REVIEW_NOT_FOUND',
          'O iFood nao encontrou esta avaliacao (ela pode ter sido removida).',
        ),
        404,
      );
    }
    if (response.status === 409 || response.status === 422) {
      const partnerMessage = describeReviewError(response.body);
      // Contrato do Review v2: avaliacao fora de NOT_REPLIED (PUBLISHED,
      // DISCARDED, ...) responde 409 OU 422 com `Review must have status
      // NOT_REPLIED to receive an answer`. Isso NAO e "ja respondida": a
      // avaliacao PUBLISHED nunca teve resposta e nunca vai aceitar uma.
      // Codigo proprio para a tela dizer a verdade; nao repetivel porque o
      // estado so muda pelo lado do parceiro.
      if (
        /NOT_REPLIED|PUBLISHED|DISCARDED|status.*(?:review|answer)|review.*status/i.test(
          partnerMessage,
        )
      ) {
        throw withHttpStatus(
          new IntegrationAdapterError(
            'IFOOD_REVIEW_STATUS_NOT_ANSWERABLE',
            `O iFood nao aceita resposta nesta avaliacao (HTTP ${response.status}): ${partnerMessage}`,
            false,
          ),
          response.status,
        );
      }
      if (response.status === 409) {
        // O parceiro aceita UMA resposta por avaliacao. 409 sem a regra de
        // status e "ja existe resposta publicada" — repetir o POST nunca vai
        // mudar isso, e o consumidor do comando precisa marcar a avaliacao
        // como respondida em vez de oferecer "envie de novo". Por isso NAO
        // repetivel e com codigo proprio (o generico viraria REJECTED
        // recuperavel na tela).
        throw withHttpStatus(
          new IntegrationAdapterError(
            /already\s+(?:answered|replied)|ja.*respondid/i.test(partnerMessage)
              ? 'IFOOD_REVIEW_ALREADY_ANSWERED'
              : 'IFOOD_REVIEW_STATUS_NOT_ANSWERABLE',
            `O iFood recusou a resposta pelo estado da avaliacao (HTTP 409): ${partnerMessage}`,
            false,
          ),
          409,
        );
      }
      // 422 sem a regra de status: o parceiro recusou o CONTEUDO (texto
      // improprio). Repetir o mesmo texto da o mesmo 422; quem resolve e o
      // operador reescrevendo.
      throw withHttpStatus(
        new IntegrationAdapterError(
          'IFOOD_REVIEW_ANSWER_UNPROCESSABLE',
          `O iFood recusou o conteudo da resposta (HTTP 422): ${partnerMessage}`,
          false,
        ),
        422,
      );
    }
    throw withHttpStatus(
      new IntegrationAdapterError(
        'IFOOD_REVIEW_ANSWER_FAILED',
        `Resposta a avaliacao recusada com HTTP ${response.status}: ${describeReviewError(response.body)}`,
        response.status >= 500 || response.status === 429,
      ),
      response.status,
    );
  }

  /**
   * Cotacao de entrega com entregador do iFood (Sob Demanda).
   *
   * Duas origens, mesma resposta: `{orderId}` cota um pedido que JA existe no
   * iFood; `{latitude, longitude}` cota um destino qualquer a partir da loja
   * — e este e o caminho do pedido do NOSSO canal.
   *
   * Fora de area NAO e erro: `DeliveryDistanceTooHigh` e `ServiceAreaMismatch`
   * (os dois codigos provados por sonda) viram `NO_COVERAGE`, porque "o iFood
   * nao entrega ai" e uma resposta legitima que a tela precisa mostrar sem
   * parecer defeito.
   */
  async fetchDeliveryQuote(
    context: AdapterContext,
    input: { orderId: string } | { latitude: number; longitude: number },
  ): Promise<IfoodDeliveryQuoteResult> {
    let path: string;
    if ('orderId' in input) {
      const orderId =
        typeof input.orderId === 'string' ? input.orderId.trim() : '';
      if (!orderId) {
        throw new IntegrationAdapterError(
          'IFOOD_QUOTE_INVALID',
          'Cotacao por pedido sem identificador.',
        );
      }
      path = SHIPPING_ORDER_QUOTE_PATH(encodeURIComponent(orderId));
    } else {
      const { latitude, longitude } = input;
      // 0,0 e o Golfo da Guine: cotar de la devolveria "fora de area" e o
      // operador leria isso como recusa do iFood, nao como coordenada faltando.
      if (
        !Number.isFinite(latitude) ||
        !Number.isFinite(longitude) ||
        (latitude === 0 && longitude === 0)
      ) {
        throw new IntegrationAdapterError(
          'IFOOD_QUOTE_COORDINATES_INVALID',
          'Cotacao exige latitude e longitude do destino.',
        );
      }
      const merchantId = this.merchantId(context);
      const params = new URLSearchParams({
        latitude: String(latitude),
        longitude: String(longitude),
      });
      path = `${SHIPPING_MERCHANT_QUOTE_PATH(merchantId)}?${params.toString()}`;
    }

    const accessToken = await this.accessToken(context);
    const response = await this.http(context).request({
      method: 'GET',
      url: `${IFOOD_BASE_URL}${path}`,
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (response.status === 403) {
      throw new IntegrationAdapterError(
        'IFOOD_SHIPPING_FORBIDDEN',
        'O modulo Sob Demanda nao esta habilitado para esta credencial (403 do parceiro).',
      );
    }
    if (response.status < 200 || response.status >= 300) {
      const unavailable = shippingUnavailableReason(response.body);
      if (unavailable) return unavailable;
      throw new IntegrationAdapterError(
        'IFOOD_QUOTE_FAILED',
        `Cotacao recusada com HTTP ${response.status}: ${describeProviderError(response.body)}`,
        response.status >= 500 || response.status === 429,
      );
    }
    if (
      !response.body ||
      typeof response.body !== 'object' ||
      Array.isArray(response.body)
    ) {
      throw new IntegrationAdapterError(
        'IFOOD_QUOTE_MALFORMED',
        'Resposta de cotacao nao e um objeto JSON.',
      );
    }
    const body = response.body as Record<string, unknown>;
    const quoteId = nullableText(body.id) ?? nullableText(body.quoteId);
    if (!quoteId) {
      // Sem quoteId nao da para pedir entregador: devolver a cotacao mesmo
      // assim mostraria preco e ETA num botao que falharia no clique.
      throw new IntegrationAdapterError(
        'IFOOD_QUOTE_WITHOUT_ID',
        `Cotacao 2xx sem identificador: ${describeProviderError(response.body)}`,
      );
    }
    const quote =
      body.quote && typeof body.quote === 'object' && !Array.isArray(body.quote)
        ? (body.quote as Record<string, unknown>)
        : {};
    const deliveryTime =
      body.deliveryTime &&
      typeof body.deliveryTime === 'object' &&
      !Array.isArray(body.deliveryTime)
        ? (body.deliveryTime as Record<string, unknown>)
        : {};
    const etaMin = secondsToMinutes(deliveryTime.min);
    const etaMax = secondsToMinutes(deliveryTime.max);
    return {
      unavailable: false,
      quoteId,
      // `netValue` (ja com desconto/acrescimo) e o que a loja paga; ausencia
      // continua null — `0` seria "entrega de graca".
      feeCents: this.cents(quote.netValue ?? quote.grossValue ?? body.price),
      etaMinutes: etaMax ?? etaMin,
      etaMinMinutes: etaMin,
      etaMaxMinutes: etaMax,
      distanceMeters: finiteNumber(body.distance),
      expiresAt:
        flexibleText(body.expirationAt) ?? flexibleText(body.expiresAt),
    };
  }

  /**
   * Pede um entregador do iFood para um pedido, usando um `quoteId` valido.
   *
   * O `accepted: true` significa **202 Accepted**, nao "entregador a caminho".
   * O parceiro confirma (ou desiste) por evento: REQUEST_DRIVER_SUCCESS ou
   * REQUEST_DRIVER_FAILED. Quem chama NAO pode marcar ASSIGNED aqui — a tela
   * mostraria um entregador que talvez nunca apareca.
   */
  async requestDriver(
    context: AdapterContext,
    orderId: string,
    quoteId: string,
  ): Promise<{ accepted: true }> {
    const order = typeof orderId === 'string' ? orderId.trim() : '';
    const quote = typeof quoteId === 'string' ? quoteId.trim() : '';
    if (!order || !quote) {
      throw new IntegrationAdapterError(
        'IFOOD_REQUEST_DRIVER_INVALID',
        'Pedido de entregador exige o pedido e a cotacao.',
      );
    }
    const accessToken = await this.accessToken(context);
    const response = await this.http(context).request({
      method: 'POST',
      url: `${IFOOD_BASE_URL}${SHIPPING_REQUEST_DRIVER_PATH(
        encodeURIComponent(order),
      )}`,
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ quoteId: quote }),
    });
    if (response.status >= 200 && response.status < 300) {
      return { accepted: true };
    }
    if (response.status === 403) {
      throw new IntegrationAdapterError(
        'IFOOD_SHIPPING_FORBIDDEN',
        'O modulo Sob Demanda nao esta habilitado para esta credencial (403 do parceiro).',
      );
    }
    throw new IntegrationAdapterError(
      'IFOOD_REQUEST_DRIVER_FAILED',
      `Pedido de entregador recusado com HTTP ${response.status}: ${describeProviderError(response.body)}`,
      response.status >= 500 || response.status === 429,
    );
  }

  /**
   * Dispensa o entregador SEM cancelar o pedido.
   *
   * `ok: false` e reservado ao 400 `OrderStatusInvalid` provado por sonda —
   * "nao ha entregador nesse estado para cancelar". E um nao-evento, nao uma
   * falha: lancar ali encheria o diario de erro vermelho para uma situacao em
   * que o mundo ja esta como o operador queria.
   */
  async cancelRequestDriver(
    context: AdapterContext,
    orderId: string,
    reason?: string,
  ): Promise<{ ok: boolean; reason?: string }> {
    const order = typeof orderId === 'string' ? orderId.trim() : '';
    if (!order) {
      throw new IntegrationAdapterError(
        'IFOOD_CANCEL_DRIVER_INVALID',
        'Cancelamento de entregador sem identificador do pedido.',
      );
    }
    const trimmedReason =
      typeof reason === 'string' && reason.trim() ? reason.trim() : null;
    const accessToken = await this.accessToken(context);
    const response = await this.http(context).request({
      method: 'POST',
      url: `${IFOOD_BASE_URL}${SHIPPING_CANCEL_DRIVER_PATH(
        encodeURIComponent(order),
      )}`,
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(trimmedReason ? { reason: trimmedReason } : {}),
    });
    if (response.status >= 200 && response.status < 300) {
      return { ok: true };
    }
    if (response.status === 403) {
      throw new IntegrationAdapterError(
        'IFOOD_SHIPPING_FORBIDDEN',
        'O modulo Sob Demanda nao esta habilitado para esta credencial (403 do parceiro).',
      );
    }
    if (providerErrorCode(response.body) === 'OrderStatusInvalid') {
      return {
        ok: false,
        reason: describeProviderError(response.body),
      };
    }
    throw new IntegrationAdapterError(
      'IFOOD_CANCEL_DRIVER_FAILED',
      `Cancelamento de entregador recusado com HTTP ${response.status}: ${describeProviderError(response.body)}`,
      response.status >= 500 || response.status === 429,
    );
  }

  /**
   * NAO MOVER PARA CIMA DE `requestDriver`. O contrato textual da tela
   * (`apps/web/src/lib/channel-shipping-contract.test.mjs`) recorta este
   * arquivo de `async fetchDeliveryQuote(` ate `async requestDriver(` para
   * listar os codigos de erro que a COTACAO emite. Um metodo de outro fluxo
   * dentro desse recorte faz a tela ser cobrada por um codigo que ela nunca
   * vai receber ali.
   *
   * Monta o corpo do registro de pedido externo. PURO — delega para a funcao
   * exportada de mesmo nome. Existe como metodo porque o core consome o
   * adapter por duck-typing (`typeof adapter.buildShippingExternalOrderPayload
   * === 'function'`), e existe como funcao porque o spec precisa provar o
   * corpo sem instanciar Nest nem tocar na rede.
   */
  buildShippingExternalOrderPayload(
    input: ShippingExternalOrderInput,
  ): ShippingExternalOrderPayload {
    return buildShippingExternalOrderPayload(input);
  }

  /**
   * CRIA o pedido no iFood. Esta e a unica chamada desta feature que produz um
   * pedido de verdade do outro lado — e, logo depois, um entregador de verdade
   * na porta do cliente.
   *
   * Por isso ela e o mais burra possivel: recebe um corpo JA montado e JA
   * recusado localmente pelo builder, manda, e le a resposta. Nenhuma
   * normalizacao acontece aqui — normalizar na beira da rede esconderia do
   * builder (que e testavel sem rede) a decisao que importa.
   *
   * O QUE A SONDA NAO PODE CONFIRMAR, e esta honesto no parser: a resposta
   * 2xx. Confirma-la exigiria criar o pedido. Entao o parser aceita as
   * variantes plausiveis de identificador (`id` / `orderId`) e de rastreio
   * (`trackingUrl` / `tracking.url` / `trackingURL`), NAO inventa a URL a
   * partir do id, e devolve `trackingUrl: null` quando o parceiro nao mandar —
   * um link montado por nos que abrisse 404 seria pior que nenhum link.
   * 2xx sem identificador vira erro tipado: o pedido pode existir la, e seguir
   * como se nada tivesse acontecido registraria o MESMO cliente duas vezes na
   * proxima tentativa.
   */
  async createShippingExternalOrder(
    context: AdapterContext,
    payload: ShippingExternalOrderPayload,
  ): Promise<IfoodExternalOrderResult | { unavailable: true; reason: string }> {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      throw new IntegrationAdapterError(
        'SHIPPING_EXTERNAL_ORDER_INCOMPLETE',
        'Registro de pedido externo sem corpo montado.',
      );
    }
    const merchantId = this.merchantId(context);
    const accessToken = await this.accessToken(context);
    const response = await this.http(context).request({
      method: 'POST',
      url: `${IFOOD_BASE_URL}${SHIPPING_EXTERNAL_ORDER_PATH(merchantId)}`,
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    });
    if (response.status === 403) {
      throw new IntegrationAdapterError(
        'IFOOD_SHIPPING_FORBIDDEN',
        'O modulo Sob Demanda nao esta habilitado para esta credencial (403 do parceiro).',
      );
    }
    if (response.status < 200 || response.status >= 300) {
      // Fora de area no momento do registro continua sendo ESTADO, nao defeito:
      // o mesmo `ServiceAreaMismatch`/`DeliveryDistanceTooHigh` da cotacao.
      const unavailable = shippingUnavailableReason(response.body);
      if (unavailable) {
        return { unavailable: true, reason: unavailable.detail };
      }
      throw new IntegrationAdapterError(
        'IFOOD_EXTERNAL_ORDER_FAILED',
        `Registro de pedido recusado com HTTP ${response.status}: ${describeProviderError(response.body)}`,
        // 5xx e 429 NAO provam recusa: podem ter criado o pedido sem a resposta
        // chegar. `retryable: true` e o sinal que o core le para NAO liberar uma
        // segunda tentativa cega (`RESPOSTA_NAO_CONFIRMADA_REGISTRO`).
        response.status >= 500 || response.status === 429,
      );
    }
    if (
      !response.body ||
      typeof response.body !== 'object' ||
      Array.isArray(response.body)
    ) {
      throw new IntegrationAdapterError(
        'IFOOD_EXTERNAL_ORDER_WITHOUT_ID',
        'Registro de pedido respondeu 2xx sem corpo JSON com identificador.',
        // Mesma logica do 5xx: o pedido pode existir la.
        true,
      );
    }
    const body = response.body as Record<string, unknown>;
    const externalOrderId =
      nullableText(body.id) ?? nullableText(body.orderId) ?? null;
    if (!externalOrderId) {
      throw new IntegrationAdapterError(
        'IFOOD_EXTERNAL_ORDER_WITHOUT_ID',
        `Registro de pedido respondeu 2xx sem identificador: ${describeProviderError(response.body)}`,
        true,
      );
    }
    const tracking =
      body.tracking &&
      typeof body.tracking === 'object' &&
      !Array.isArray(body.tracking)
        ? (body.tracking as Record<string, unknown>)
        : null;
    return {
      externalOrderId,
      trackingUrl:
        nullableText(body.trackingUrl) ??
        nullableText(body.trackingURL) ??
        nullableText(tracking?.url) ??
        null,
    };
  }

  /**
   * Score de seguranca da entrega (Safe Delivery).
   *
   * A sonda mediu 200 com corpo **`null`** em todos os pedidos do espelho: um
   * 2xx sem score. Tratar `null` como objeto vazio produziria um painel de
   * seguranca com campos em branco fingindo informacao; aqui vira
   * `{unavailable: true, reason: 'NO_SCORE'}` e a tela diz a verdade.
   */
  async fetchSafeDeliveryScore(
    context: AdapterContext,
    orderId: string,
  ): Promise<IfoodSafeDeliveryResult> {
    const order = typeof orderId === 'string' ? orderId.trim() : '';
    if (!order) {
      throw new IntegrationAdapterError(
        'IFOOD_SAFE_DELIVERY_INVALID',
        'Score de seguranca sem identificador do pedido.',
      );
    }
    const accessToken = await this.accessToken(context);
    const response = await this.http(context).request({
      method: 'GET',
      url: `${IFOOD_BASE_URL}${SHIPPING_SAFE_DELIVERY_PATH(
        encodeURIComponent(order),
      )}`,
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (response.status === 404) {
      return { unavailable: true, reason: 'NOT_FOUND' };
    }
    if (response.status === 403) {
      throw new IntegrationAdapterError(
        'IFOOD_SHIPPING_FORBIDDEN',
        'O modulo Sob Demanda nao esta habilitado para esta credencial (403 do parceiro).',
      );
    }
    if (response.status < 200 || response.status >= 300) {
      throw new IntegrationAdapterError(
        'IFOOD_SAFE_DELIVERY_FAILED',
        `Score de seguranca recusado com HTTP ${response.status}: ${describeProviderError(response.body)}`,
        response.status >= 500 || response.status === 429,
      );
    }
    if (
      !response.body ||
      typeof response.body !== 'object' ||
      Array.isArray(response.body)
    ) {
      // Inclui o `null` literal provado por sonda e o 204 sem corpo.
      return { unavailable: true, reason: 'NO_SCORE' };
    }
    const body = response.body as Record<string, unknown>;
    const score =
      finiteNumber(body.score) ??
      finiteNumber(body.safeDeliveryScore) ??
      finiteNumber(body.value);
    const rules = Array.isArray(body.rules)
      ? (body.rules as unknown[])
      : Array.isArray(body.validations)
        ? (body.validations as unknown[])
        : null;
    if (score === null && rules === null) {
      // 2xx com objeto que nao carrega nem score nem regras nao e score.
      return { unavailable: true, reason: 'NO_SCORE' };
    }
    return { unavailable: false, score, rules };
  }

  /**
   * Evento de webhook JA AUTENTICADO -> registro canonico.
   *
   * Sem este metodo o `receiveWebhook` recusa a conexao inteira
   * (`O provider nao oferece parser de webhook.`) ANTES de gravar o recibo:
   * a rota do parceiro respondia 202, o iFood marcava a entrega como bem
   * sucedida e nunca reenviava, e o evento sumia sem rastro. Por isso ele
   * existe aqui e nao numa camada acima.
   *
   * O corpo do webhook tem a MESMA forma do item da fila de eventos
   * (`{id, code, fullCode, orderId, metadata}`) — e por isso passa pelo mesmo
   * saneador do polling. O detalhe do pedido continua vindo do GET
   * autenticado: o corpo do webhook nao carrega o pedido, e materializar a
   * partir do que chegou pela rede aberta seria confiar no remetente para
   * escrever o pedido.
   *
   * Evento que NAO e de estado de pedido (DELIVERY, HANDSHAKE, KEEPALIVE) nao
   * vira registro canonico — mas SEGUE em `channelEvents`, pelo MESMO canal
   * que o polling usa.
   *
   * Devolver so a lista vazia era perda de dado com recibo PROCESSED: o
   * controller responde 202, o iFood trata 202 como confirmacao definitiva e
   * NUNCA reentrega. Um HANDSHAKE_DISPUTE com 20 minutos de prazo, um
   * ASSIGN_DRIVER com o nome do motoboy, um REQUEST_DRIVER_SUCCESS do Sob
   * Demanda — todos sumiam sem rastro assim que a frente do webhook era
   * ligada, que e exatamente o modo que ela existe para habilitar. O evento
   * saneado vai inteiro (metadata integral) para que as tres pontes do
   * `persistPage` gravem antes do ack.
   */
  async handleWebhook(
    context: AdapterContext,
    request: AdapterWebhookRequest,
  ): Promise<AdapterWebhookResult> {
    const event = normalizeIfoodEvent(request.body);
    // O evento CRU sempre viaja: quem sabe o que fazer com cada fullCode sao
    // as pontes do sync, nao este parser.
    const channelEvents = [event];
    if (!ORDER_EVENT_CODES.has(event.code) || !event.orderId) {
      return { records: [], channelEvents };
    }
    // ===== A-05 NO WEBHOOK (29/08/2026) =====
    //
    // O polling ja tinha esta economia: evento de STATUS de pedido conhecido
    // NAO rele o detalhe, porque o detalhe do iFood nao carrega status (o
    // evento e a unica fonte) e o sync aplica CFM/RTP/DSP/CON/CAN a partir do
    // proprio evento (`applyChannelOrderStatusEvents`, que roda nos DOIS
    // caminhos). O webhook nao tinha: ele relia o detalhe para TODO codigo.
    //
    // Com as duas frentes ligadas, o MESMO pedido era lido pelas duas vias.
    // A regra do parceiro e mais dura que a nossa economia: "Consulte os
    // detalhes do pedido apenas UMA VEZ. Os detalhes sao imutaveis."
    //
    // O criterio aqui e o livro-caixa (`reads > 0` = ja lemos o corpo deste
    // pedido) em vez de `knownExternalIds`, porque `handleWebhook` nao recebe
    // o conjunto de vinculos do sync — e, sendo o detalhe imutavel, "ja li"
    // responde a mesma pergunta sem precisar do contrato do sync.
    //
    // A DIFERENCA RESIDUAL, dita por inteiro: o polling pula quando o pedido
    // esta VINCULADO; aqui pulamos quando ele foi LIDO. Um pedido lido cuja
    // materializacao falhou cai nessa fresta — o evento viaja em
    // `channelEvents` e e gravado, mas `applyChannelOrderStatusEvents` nao tem
    // vinculo para aplicar. Quem cobre e o proprio polling, que continua
    // relendo o detalhe de pedido nao vinculado e materializa na proxima
    // janela. Fechar a fresta exigiria passar `knownExternalIds` ao webhook,
    // ou seja, mudar o contrato do adapter — nao vale o preco, porque a
    // alternativa (reler sempre) e a infracao que este bloco existe para
    // impedir.
    const ledger = await this.orderReads.get(
      context.connectionId,
      event.orderId,
    );
    if (event.code !== 'PLC' && ledger.reads > 0) {
      return { records: [], channelEvents };
    }
    const accessToken = await this.accessToken(context);
    const outcome = await this.fetchOrder(
      context,
      accessToken,
      event.orderId,
      event.code,
      parseInstant(event.createdAt),
    );
    if (outcome.kind === 'RECORD') {
      return { records: [outcome.record], channelEvents };
    }
    if (outcome.kind === 'NOT_FOUND') {
      // 404 no detalhe logo depois do evento e a consistencia eventual
      // documentada do parceiro (ver ORDER_DETAIL_404_RETRY_DELAY_MS). Antes
      // isto devolvia `records: []` e o recibo fechava PROCESSED em silencio:
      // um PLC confirmado ao parceiro cujo pedido o PDV nunca viu. Agora e
      // erro RETRYABLE: o processador assincrono do recibo reagenda (1 s,
      // 2 s, 4 s) e, persistindo, deixa o recibo FAILED com este codigo para
      // o polling — que nao confirma o evento ate ler o detalhe — resolver.
      throw new IntegrationAdapterError(
        ORDER_DETAIL_UNAVAILABLE_CODE,
        `Detalhe do pedido ${event.orderId} respondeu 404 ao evento ${event.code}.`,
        true,
      );
    }
    // As duas recusas NOSSAS (orcamento estourado, 8 h da entrega) sao
    // PERMANENTES de proposito: marcadas como retentaveis, o processador de
    // recibos reagendaria 1 s / 2 s / 4 s e cada tentativa bateria na mesma
    // recusa — gastando exatamente o que a guarda existe para poupar.
    throw new IntegrationAdapterError(
      outcome.kind === 'BUDGET_EXHAUSTED'
        ? IFOOD_ORDER_READ_BUDGET_CODE
        : IFOOD_ORDER_WINDOW_EXPIRED_CODE,
      outcome.kind === 'BUDGET_EXHAUSTED'
        ? `Pedido ${event.orderId} ja consumiu as ${IFOOD_ORDER_DETAIL_READ_BUDGET} leituras permitidas pela politica do iFood; o evento ${event.code} nao releu o detalhe.`
        : `Pedido ${event.orderId} passou das 8 horas do horario de entrega; a politica do iFood proibe consultar ou atualizar o pedido a partir daqui.`,
      false,
    );
  }

  /**
   * O webhook recebido veio mesmo do iFood?
   *
   * HMAC SHA256 do corpo **CRU** com o clientSecret desta conexao, comparado
   * em tempo constante. Tres decisoes que valem mais que o algoritmo:
   *
   * 1. O corpo tem que ser o BYTE A BYTE recebido. Reserializar o JSON
   *    (`JSON.stringify(req.body)`) muda espacos e ordem de chaves e a
   *    assinatura NUNCA fecha — todo webhook legitimo seria rejeitado.
   * 2. A comparacao passa pelo `timingSafeEqual` sobre digests de tamanho
   *    FIXO (sha256 dos dois lados). Comparar as strings com `===` vaza,
   *    pelo tempo de resposta, quantos caracteres iniciais o atacante
   *    acertou — e o comprimento diferente nem chegaria ao `timingSafeEqual`.
   * 3. Assinatura ausente e `false`, jamais "sem assinatura entao aceita".
   *
   * Aceita a assinatura em hex e em base64 porque o formato exato do header
   * `X-IFood-Signature` nao foi possivel confirmar por sonda (webhook exige
   * URL publica HTTPS e allowlist de IP — parede de producao); as duas
   * comparacoes sao feitas com o mesmo cuidado de tempo constante.
   *
   * E `Promise` porque o clientSecret vive fora do banco, atras do resolvedor
   * de segredos — resolver isso e assincrono por natureza.
   */
  async verifyWebhookSignature(
    context: AdapterContext,
    input: {
      rawBody: string | Buffer | Uint8Array;
      signature?: string | null;
      headers?: Record<string, string | string[] | undefined>;
    },
  ): Promise<boolean> {
    const signature =
      nullableText(input.signature) ??
      headerValue(input.headers, 'x-ifood-signature');
    if (!signature) return false;
    let clientSecret: string;
    try {
      ({ clientSecret } = await this.resolveCredentials(context));
    } catch {
      // Credencial ilegivel nao autoriza ninguem. Sem detalhar o motivo: a
      // resposta do webhook nao pode virar oraculo de configuracao.
      return false;
    }
    return ifoodWebhookSignatureMatches(input.rawBody, signature, clientSecret);
  }

  /**
   * Reporta ao iFood um marco da entrega feita pela NOSSA frota.
   *
   * Caminhos confirmados por sonda (ver `LOGISTICS_ORDER_PATH`). O outcome
   * segue o mapa dos demais comandos, com o MOTIVO do parceiro no PERMANENT —
   * a licao do 400 mudo: erro de payload se corrige lendo a reclamacao.
   */
  private async postLogisticsReport(
    context: AdapterContext,
    command: {
      type: ProviderCommandType;
      externalId: string;
      payload?: Record<string, unknown>;
    },
  ): Promise<CommandOutcome> {
    const action = REPORT_LOGISTICS_PATHS[command.type as string];
    try {
      const accessToken = await this.accessToken(context);
      const body =
        action === 'assignDriver'
          ? JSON.stringify(assignDriverBody(command.payload))
          : '{}';
      const response = await this.http(context).request({
        method: 'POST',
        url: `${IFOOD_BASE_URL}${LOGISTICS_ORDER_PATH(
          encodeURIComponent(command.externalId),
        )}/${action}`,
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body,
      });
      if (response.status >= 200 && response.status < 300) {
        return {
          kind: 'SUCCESS',
          providerRef: `${action}:${command.externalId}`,
        };
      }
      if (response.status >= 500 || response.status === 429) {
        return { kind: 'TRANSIENT', error: `HTTP ${response.status}` };
      }
      // 409 incluso: o pedido ja passou desse marco — repetir nao muda nada.
      return {
        kind: 'PERMANENT',
        error: `HTTP ${response.status}: ${describeProviderError(response.body)}`,
      };
    } catch (error) {
      // Pre-flight barrado = TRANSIENT (nada saiu); o resto segue UNKNOWN.
      return commandOutcomeFromError(error, `ifood ${action} falhou`);
    }
  }

  /**
   * Motivos de cancelamento validos AGORA para este pedido.
   *
   * A lista e dinamica por estado (um pedido despachado nao aceita os mesmos
   * codigos de um recem-colocado) e a homologacao REPROVA lista fixa: o que a
   * UI oferece ao operador tem que ser exatamente o que este GET devolveu.
   * Sem cache no adapter — quem chama decide (o contrato dos endpoints limita
   * a 60s).
   *
   * Shape tolerante: o codigo ja apareceu como `cancelCodeId` e como `code`
   * em versoes da doc; a descricao como `description`/`reason`. Entrada sem
   * codigo e descartada — um motivo sem codigo nao tem como ser enviado de
   * volta no `requestCancellation`.
   */
  async fetchCancellationReasons(
    context: AdapterContext,
    externalId: string,
  ): Promise<IfoodCancellationReason[]> {
    const response = await this.withFreshTokenOn401(context, (accessToken) =>
      this.http(context).request({
        method: 'GET',
        url: `${IFOOD_BASE_URL}${CANCELLATION_REASONS_PATH(
          encodeURIComponent(externalId),
        )}`,
        headers: { Authorization: `Bearer ${accessToken}` },
      }),
    );
    // 204 provado por sonda no sandbox (2026-07-31): pedido sem motivo valido
    // AGORA responde sem corpo. E lista vazia legitima — "nenhum motivo
    // aceito neste estado" — nunca erro nem shape malformado.
    if (response.status === 204) return [];
    if (response.status < 200 || response.status >= 300) {
      throw new IntegrationAdapterError(
        'IFOOD_CANCELLATION_REASONS_FAILED',
        `Motivos de cancelamento recusados com HTTP ${response.status}: ${describeProviderError(response.body)}`,
        response.status >= 500 || response.status === 429,
      );
    }
    if (!Array.isArray(response.body)) {
      // 2xx que nao e lista (HTML de proxy) viraria "pedido sem motivos" — e
      // sem motivo o operador nao consegue recusar. Recusar a leitura e mais
      // honesto que um modal vazio.
      throw new IntegrationAdapterError(
        'IFOOD_CANCELLATION_REASONS_MALFORMED',
        'Resposta de motivos de cancelamento nao e uma lista.',
      );
    }
    return (response.body as unknown[])
      .map((entry) => {
        const reason = (entry ?? {}) as Record<string, unknown>;
        const code =
          nullableText(reason.cancelCodeId) ??
          nullableText(reason.code) ??
          nullableText(reason.cancellationCode) ??
          (typeof reason.cancelCodeId === 'number'
            ? String(reason.cancelCodeId)
            : null);
        const description =
          nullableText(reason.description) ?? nullableText(reason.reason);
        return code ? { code, description: description ?? code } : null;
      })
      .filter((reason): reason is IfoodCancellationReason => reason !== null);
  }

  /**
   * Pede o cancelamento do pedido no parceiro.
   *
   * Body confirmado por sonda no sandbox (2026-07-31, pedidos reais do
   * espelho): `{reason, cancellationCode}` responde 202 e `{cancellationCode}`
   * sozinho tambem; `{reason}` sem codigo responde 400 "Field
   * 'cancellationCode' is required". Ou seja: o CODIGO e obrigatorio, o texto
   * acompanha. O payload do comando chega no canonico `{code, description}` e
   * a traducao acontece aqui.
   *
   * O 202 NAO e cancelamento: o veredito chega como evento CANCELLED ou
   * CANCELLATION_REQUEST_FAILED no polling. 4xx e PERMANENT com a reclamacao
   * descrita (a licao do 400 mudo); sem codigo no payload nem chamada de rede
   * — o parceiro recusaria e a cota e paga.
   */
  private async requestCancellation(
    context: AdapterContext,
    command: {
      externalId: string;
      payload?: Record<string, unknown>;
    },
  ): Promise<CommandOutcome> {
    const code = nullableText(command.payload?.code);
    const description = nullableText(command.payload?.description);
    if (!code) {
      return {
        kind: 'PERMANENT',
        error: 'IFOOD_CANCELLATION_WITHOUT_CODE',
      };
    }
    try {
      const response = await this.withFreshTokenOn401(context, (accessToken) =>
        this.http(context).request({
          method: 'POST',
          url: `${IFOOD_BASE_URL}${REQUEST_CANCELLATION_PATH(
            encodeURIComponent(command.externalId),
          )}`,
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
          },
          // A DOC MENTE AQUI, E A MEDICAO DESMENTIU DUAS VEZES.
          //
          // A pagina "Endpoints > Solicitar cancelamento" mostra
          // `{"reason": "501"}` e nada mais. Em 11/09/2026 troquei o corpo por
          // esse, passando por cima do que a sonda desta casa ja tinha provado.
          // Na homologacao de 12/09 as 23:00 a API respondeu, palavra por
          // palavra: HTTP 400 "Invalid cancellation request: Field
          // 'cancellationCode' is required", e "Pedido Cancelado" foi o UNICO
          // cenario a zerar num relatorio de 50/60.
          //
          // O corpo que o parceiro ACEITA (202) leva os DOIS campos — provado
          // pela sonda e em campo no pedido 1173. Doc contra medicao: vence a
          // medicao.
          body: JSON.stringify({
            reason: description ?? code,
            cancellationCode: code,
          }),
        }),
      );
      if (response.status >= 200 && response.status < 300) {
        return {
          kind: 'SUCCESS',
          providerRef: `requestCancellation:${command.externalId}`,
        };
      }
      if (response.status >= 500 || response.status === 429) {
        return { kind: 'TRANSIENT', error: `HTTP ${response.status}` };
      }
      return {
        kind: 'PERMANENT',
        error: `HTTP ${response.status}: ${describeProviderError(response.body)}`,
      };
    } catch (error) {
      // Pre-flight barrado = TRANSIENT (nada saiu); o resto segue UNKNOWN.
      return commandOutcomeFromError(error, 'ifood requestCancellation falhou');
    }
  }

  /**
   * Aceita ou nega o cancelamento pedido pelo CLIENTE
   * (CONSUMER_CANCELLATION_REQUESTED). Ver `CONSUMER_CANCELLATION_DECISION_PATH`.
   *
   * 202 = SUCCESS (o desfecho chega como evento). 5xx/429 = TRANSIENT. 409 =
   * PERMANENT com codigo proprio (`IFOOD_CONSUMER_CANCELLATION_ALREADY_DECIDED`):
   * o parceiro ja decidiu — pela loja, antes, ou sozinho por decurso de prazo.
   * E PERMANENT (nao SUCCESS) de proposito: a nossa decisao NAO foi aplicada,
   * e o diario precisa dizer isso para a tela nao afirmar "aceito" sobre um
   * cancelamento que o iFood negou sozinho. Demais 4xx = PERMANENT com a
   * reclamacao descrita.
   */
  private async decideConsumerCancellation(
    context: AdapterContext,
    orderId: string,
    action: 'acceptCancellation' | 'denyCancellation',
  ): Promise<CommandOutcome> {
    try {
      const response = await this.withFreshTokenOn401(context, (accessToken) =>
        this.http(context).request({
          method: 'POST',
          url: `${IFOOD_BASE_URL}${CONSUMER_CANCELLATION_DECISION_PATH(
            encodeURIComponent(orderId),
            action,
          )}`,
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
          },
          body: '{}',
        }),
      );
      if (response.status >= 200 && response.status < 300) {
        return { kind: 'SUCCESS', providerRef: `${action}:${orderId}` };
      }
      if (response.status >= 500 || response.status === 429) {
        return { kind: 'TRANSIENT', error: `HTTP ${response.status}` };
      }
      if (response.status === 409) {
        return {
          kind: 'PERMANENT',
          error: `IFOOD_CONSUMER_CANCELLATION_ALREADY_DECIDED: ${describeProviderError(response.body)}`,
        };
      }
      return {
        kind: 'PERMANENT',
        error: `HTTP ${response.status}: ${describeProviderError(response.body)}`,
      };
    } catch (error) {
      // Pre-flight barrado = TRANSIENT (nada saiu); o resto segue UNKNOWN.
      return commandOutcomeFromError(error, `ifood ${action} falhou`);
    }
  }

  /**
   * Responde uma disputa da Plataforma de Negociacao ANTES do `expiresAt`.
   *
   * Caminhos e shapes confirmados por sonda (ver `DISPUTE_RESPONSE_PATH`).
   * Lanca (em vez de outcome) porque quem chama e o endpoint sincrono de
   * resposta — o operador esta na tela com o prazo correndo e precisa do
   * motivo na hora, nao de um comando enfileirado. DISPUTE_NOT_FOUND e
   * disputa expirada chegam como 400 do parceiro e viram o erro tipado NAO
   * repetivel com a reclamacao descrita.
   */
  async respondDispute(
    context: AdapterContext,
    disputeId: string,
    response: IfoodDisputeResponse,
  ): Promise<{ ok: boolean; raw: unknown }> {
    let path: string;
    let body: string;
    if (response.kind === 'ALTERNATIVE') {
      const { alternativeId, ...rest } = response.body;
      const alternative = nullableText(alternativeId);
      if (!alternative) {
        // A rota da contraproposta e POR alternativa
        // (/disputes/{id}/alternatives/{alternativeId}); sem o id nao ha
        // para onde enviar — e chutar um caminho gastaria o prazo da disputa
        // com um 404 do parceiro.
        throw new IntegrationAdapterError(
          'IFOOD_DISPUTE_RESPOND_FAILED',
          'Contraproposta sem alternativeId: o metadata do HANDSHAKE_DISPUTE carrega as alternativas validas.',
        );
      }
      path = DISPUTE_ALTERNATIVE_PATH(
        encodeURIComponent(disputeId),
        encodeURIComponent(alternative),
      );
      body = JSON.stringify(rest);
    } else {
      path = DISPUTE_RESPONSE_PATH(
        encodeURIComponent(disputeId),
        response.kind === 'ACCEPT' ? 'accept' : 'reject',
      );
      // ACCEPT e REJECT levam o corpo do chamador quando ele existe; sem
      // corpo, `'{}'` (o accept sem lista de motivos e assim mesmo).
      body = response.body ? JSON.stringify(response.body) : '{}';
    }
    const accessToken = await this.accessToken(context);
    const result = await this.http(context).request({
      method: 'POST',
      url: `${IFOOD_BASE_URL}${path}`,
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body,
    });
    if (result.status < 200 || result.status >= 300) {
      throw new IntegrationAdapterError(
        'IFOOD_DISPUTE_RESPOND_FAILED',
        `Resposta de disputa (${response.kind}) recusada com HTTP ${result.status}: ${describeProviderError(result.body)}`,
        result.status >= 500 || result.status === 429,
      );
    }
    return { ok: true, raw: result.body ?? null };
  }

  /**
   * Posicao do entregador quando a logistica e DO IFOOD.
   *
   * 404 `TrackNotFound` NAO e erro: e o estado "ninguem alocado" — acontece
   * antes do ASSIGN_DRIVER e em toda entrega propria. Provado por sonda no
   * sandbox (que nunca mobiliza entregador fisico): todos os pedidos do
   * espelho respondem 404 ali, e a UI degrada com honestidade em vez de
   * fingir rastreio.
   */
  async fetchDeliveryTracking(
    context: AdapterContext,
    externalId: string,
  ): Promise<IfoodDeliveryTrackingResult> {
    const accessToken = await this.accessToken(context);
    const response = await this.http(context).request({
      method: 'GET',
      url: `${IFOOD_BASE_URL}${TRACKING_PATH(encodeURIComponent(externalId))}`,
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (response.status === 404) {
      return { unavailable: true, reason: 'NOT_ALLOCATED' };
    }
    if (response.status < 200 || response.status >= 300) {
      throw new IntegrationAdapterError(
        'IFOOD_TRACKING_FAILED',
        `Rastreio recusado com HTTP ${response.status}: ${describeProviderError(response.body)}`,
        response.status >= 500 || response.status === 429,
      );
    }
    if (
      !response.body ||
      typeof response.body !== 'object' ||
      Array.isArray(response.body)
    ) {
      // 2xx com HTML de proxy viraria "rastreio sem nenhum dado" — um mapa
      // vazio confiante. Recusar e mais honesto.
      throw new IntegrationAdapterError(
        'IFOOD_TRACKING_MALFORMED',
        'Resposta de rastreio nao e um objeto JSON.',
      );
    }
    const body = response.body as Record<string, unknown>;
    const latitude = Number(body.latitude);
    const longitude = Number(body.longitude);
    // Mesma regra do endereco: 0,0 e o Golfo da Guine, nao um entregador.
    const usable =
      Number.isFinite(latitude) &&
      Number.isFinite(longitude) &&
      !(latitude === 0 && longitude === 0);
    return {
      unavailable: false,
      latitude: usable ? latitude : null,
      longitude: usable ? longitude : null,
      // Shape parcial confirmado na doc: cada campo e opcional e a ausencia
      // vira null — nunca um chute.
      expectedDelivery: flexibleText(body.expectedDelivery),
      trackDate: flexibleText(body.trackDate),
      pickupEtaStart: flexibleText(body.pickupEtaStart),
      deliveryEtaEnd: flexibleText(body.deliveryEtaEnd),
    };
  }

  /**
   * Codigo de COLETA (o entregador dita, o restaurante confere).
   *
   * So faz sentido remotamente quando um DELIVERY_PICKUP_CODE_REQUESTED com
   * HANDSHAKE_VALIDATION_TYPE=CODE foi visto — com VISUAL o contrato e so
   * exibir, e chamar o endpoint seria escrever onde o parceiro pediu leitura.
   * Essa guarda mora em quem chama (que tem o historico de eventos); aqui
   * fica a chamada crua e a leitura tolerante do resultado.
   */
  async validatePickupCode(
    context: AdapterContext,
    externalId: string,
    code: string,
  ): Promise<{ valid: boolean }> {
    return this.postCodeValidation(
      context,
      VALIDATE_PICKUP_CODE_PATH(encodeURIComponent(externalId)),
      code,
      'IFOOD_PICKUP_CODE_VALIDATION_FAILED',
    );
  }

  /**
   * Codigo de ENTREGA na porta (o cliente dita). Apos o sucesso o proprio
   * iFood conclui o pedido — quem chama NAO deve disparar conclusao em cima.
   */
  async verifyDeliveryCode(
    context: AdapterContext,
    externalId: string,
    code: string,
  ): Promise<{ valid: boolean }> {
    return this.postCodeValidation(
      context,
      VERIFY_DELIVERY_CODE_PATH(encodeURIComponent(externalId)),
      code,
      'IFOOD_DELIVERY_CODE_VERIFY_FAILED',
    );
  }

  /**
   * POST do codigo + leitura do veredito.
   *
   * A doc oficial diverge entre `valid` e `success` no corpo do 200 — o
   * parser aceita OS DOIS. Qualquer outro shape lanca com o corpo descrito:
   * inventar `true` validaria codigo errado, inventar `false` negaria uma
   * coleta legitima na porta.
   */
  private async postCodeValidation(
    context: AdapterContext,
    path: string,
    code: string,
    errorCode: string,
  ): Promise<{ valid: boolean }> {
    const trimmed = typeof code === 'string' ? code.trim() : '';
    if (!trimmed) {
      // Sem assumir comprimento fixo (a doc nao garante): vazio e o unico
      // formato que da para recusar sem chutar.
      throw new IntegrationAdapterError(
        errorCode,
        'Codigo vazio: nada para validar no parceiro.',
      );
    }
    const accessToken = await this.accessToken(context);
    const response = await this.http(context).request({
      method: 'POST',
      url: `${IFOOD_BASE_URL}${path}`,
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ code: trimmed }),
    });
    if (response.status < 200 || response.status >= 300) {
      throw new IntegrationAdapterError(
        errorCode,
        `HTTP ${response.status}: ${describeProviderError(response.body)}`,
        response.status >= 500 || response.status === 429,
      );
    }
    if (
      response.body &&
      typeof response.body === 'object' &&
      !Array.isArray(response.body)
    ) {
      const verdict = response.body as Record<string, unknown>;
      if (typeof verdict.valid === 'boolean') {
        return { valid: verdict.valid };
      }
      if (typeof verdict.success === 'boolean') {
        return { valid: verdict.success };
      }
    }
    throw new IntegrationAdapterError(
      errorCode,
      `Resposta 2xx sem 'valid' nem 'success': ${describeProviderError(response.body)}`,
    );
  }

  /**
   * Uma pagina crua do Financial v3 (comissao REAL por pedido).
   *
   * Modulo com homologacao propria: 404 (e 403) significam "esta credencial
   * nao alcanca o financeiro" — no sandbox isso e o DOCUMENTADO — e viram o
   * erro tipado `FINANCIAL_UNAVAILABLE` com `retryable=false`, que o job de
   * conciliacao trata como execucao pulada com motivo, sem barulho.
   *
   * O intervalo maximo aceito pela API e de 33 dias; quem pagina e o chamador.
   */
  async fetchFinancialEvents(
    context: AdapterContext,
    range: {
      beginDate: string;
      endDate: string;
      page?: number;
      size?: number;
    },
  ): Promise<IfoodFinancialEventsPage> {
    const merchantId = this.merchantId(context);
    const accessToken = await this.accessToken(context);
    const query = new URLSearchParams({
      beginDate: range.beginDate,
      endDate: range.endDate,
    });
    if (range.page !== undefined) query.set('page', String(range.page));
    if (range.size !== undefined) query.set('size', String(range.size));
    const response = await this.http(context).request({
      method: 'GET',
      url: `${IFOOD_BASE_URL}${FINANCIAL_EVENTS_PATH(merchantId)}?${query.toString()}`,
      headers: {
        Authorization: `Bearer ${accessToken}`,
        ...financialHomologationHeader(),
      },
    });
    if (response.status === 404 || response.status === 403) {
      throw new IntegrationAdapterError(
        'FINANCIAL_UNAVAILABLE',
        `Financial v3 indisponivel para esta credencial (HTTP ${response.status}). ` +
          'Esperado no sandbox: o modulo exige homologacao propria com CNPJ.',
        false,
      );
    }
    if (response.status < 200 || response.status >= 300) {
      throw new IntegrationAdapterError(
        'IFOOD_FINANCIAL_EVENTS_FAILED',
        `Eventos financeiros recusados com HTTP ${response.status}: ${describeProviderError(response.body)}`,
        response.status >= 500 || response.status === 429,
      );
    }
    if (
      !response.body ||
      typeof response.body !== 'object' ||
      Array.isArray(response.body)
    ) {
      // 2xx sem objeto (HTML de proxy) viraria "dia sem eventos" — e um dia
      // sem eventos e conciliacao que afirma "nada a corrigir". Recusar.
      throw new IntegrationAdapterError(
        'IFOOD_FINANCIAL_EVENTS_MALFORMED',
        'Resposta de eventos financeiros nao e um objeto JSON.',
      );
    }
    const body = response.body as Record<string, unknown>;
    const list = Array.isArray(body.financialEvents)
      ? (body.financialEvents as Array<Record<string, unknown>>)
      : [];
    return {
      page: Number.isFinite(Number(body.page))
        ? Number(body.page)
        : (range.page ?? 1),
      size: Number.isFinite(Number(body.size))
        ? Number(body.size)
        : (range.size ?? list.length),
      hasNextPage: body.hasNextPage === true,
      financialEvents: list.map((entry) => {
        const event = entry ?? {};
        const amount = (event.amount ?? {}) as Record<string, unknown>;
        const billing = (event.billing ?? {}) as Record<string, unknown>;
        const reference = (event.reference ?? {}) as Record<string, unknown>;
        const settlement = (event.settlement ?? {}) as Record<string, unknown>;
        const period = (event.period ?? {}) as Record<string, unknown>;
        const payment = (event.payment ?? {}) as Record<string, unknown>;
        return {
          name: nullableText(event.name),
          description: nullableText(event.description),
          product: nullableText(event.product),
          trigger: nullableText(event.trigger),
          competence: nullableText(event.competence),
          period: {
            beginDate: flexibleText(period.beginDate),
            endDate: flexibleText(period.endDate),
            balanceId: flexibleText(period.idSaldo),
          },
          payment: {
            method: nullableText(payment.method),
            liability: nullableText(payment.liability),
          },
          // STRING com sinal, intocada ("-11.52"): converter aqui esconderia
          // sinal e arredondamento de quem concilia centavos.
          amount: { value: decimalString(amount.value) },
          billing: {
            baseValue: decimalString(billing.baseValue),
            feePercentage: decimalString(billing.feePercentage),
          },
          reference: {
            type: nullableText(reference.type),
            id:
              reference.id === null || reference.id === undefined
                ? null
                : String(reference.id).trim() || null,
            date: flexibleText(reference.date),
          },
          hasTransferImpact:
            typeof event.hasTransferImpact === 'boolean'
              ? event.hasTransferImpact
              : null,
          settlement: { expectedDate: flexibleText(settlement.expectedDate) },
        };
      }),
    };
  }

  /**
   * Vendas do Financial v3 (`GET /sales`), uma pagina.
   *
   * Janela maxima de 8 dias (o parceiro responde 400 acima disso — provado
   * por sonda); quem precisa de mais fatia em janelas e chama varias vezes.
   * 404/403 viram `FINANCIAL_UNAVAILABLE` (credencial sem o modulo), como nos
   * eventos. Corpo 2xx que nao e objeto e malformed, nunca "sem vendas".
   */
  async fetchSales(
    context: AdapterContext,
    range: { beginDate: string; endDate: string; page?: number },
  ): Promise<IfoodSalesPage> {
    assertFinancialWindow(range, IFOOD_SALES_MAX_WINDOW_DAYS, 'sales');
    const merchantId = this.merchantId(context);
    const accessToken = await this.accessToken(context);
    const query = new URLSearchParams({
      beginSalesDate: range.beginDate,
      endSalesDate: range.endDate,
      page: String(range.page ?? 1),
    });
    const response = await this.http(context).request({
      method: 'GET',
      url: `${IFOOD_BASE_URL}${FINANCIAL_SALES_PATH(merchantId)}?${query.toString()}`,
      headers: {
        Authorization: `Bearer ${accessToken}`,
        ...financialHomologationHeader(),
      },
    });
    const body = this.financialBody(response, 'IFOOD_SALES');
    const list = Array.isArray(body.sales)
      ? (body.sales as Array<Record<string, unknown>>)
      : [];
    return {
      page: finiteNumber(body.page) ?? range.page ?? 1,
      size: finiteNumber(body.size) ?? list.length,
      total: finiteNumber(body.total),
      pageCount: finiteNumber(body.pageCount),
      beginSalesDate: flexibleText(body.beginSalesDate),
      endSalesDate: flexibleText(body.endSalesDate),
      sales: list.flatMap((entry) => {
        const sale = parseIfoodSale(entry);
        return sale ? [sale] : [];
      }),
    };
  }

  /**
   * Arquivo de conciliacao MENSAL (`GET /reconciliation?competence`).
   * 404 = o mes ainda nao tem arquivo (erro tipado, nao repetivel agora).
   */
  async fetchReconciliationFile(
    context: AdapterContext,
    competence: string,
  ): Promise<IfoodReconciliationFile> {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/u.test(competence)) {
      throw new IntegrationAdapterError(
        'IFOOD_RECONCILIATION_COMPETENCE_INVALID',
        'Competencia deve ser YYYY-MM.',
      );
    }
    const merchantId = this.merchantId(context);
    const accessToken = await this.accessToken(context);
    const response = await this.http(context).request({
      method: 'GET',
      url: `${IFOOD_BASE_URL}${FINANCIAL_RECONCILIATION_PATH(merchantId)}?competence=${competence}`,
      headers: {
        Authorization: `Bearer ${accessToken}`,
        ...financialHomologationHeader(),
      },
    });
    if (response.status === 404) {
      throw new IntegrationAdapterError(
        'IFOOD_RECONCILIATION_FILE_NOT_FOUND',
        `O parceiro ainda nao gerou o arquivo de conciliacao de ${competence}.`,
      );
    }
    const body = this.financialBody(response, 'IFOOD_RECONCILIATION');
    const downloadPath = nullableText(body.downloadPath);
    if (!downloadPath || !/^https:\/\//u.test(downloadPath)) {
      throw new IntegrationAdapterError(
        'IFOOD_RECONCILIATION_MALFORMED',
        'Resposta da conciliacao sem downloadPath https.',
      );
    }
    return {
      competence,
      downloadPath,
      createdAt: flexibleText(body.createdAt),
    };
  }

  /**
   * Pede a conciliacao SOB DEMANDA de um periodo (POST, 202). O parceiro
   * devolve um `requestId` para consultar; a doc fala em 409 quando ja existe
   * pedido igual em andamento, reaproveitando o id — o sandbox devolveu 202
   * com id novo no re-POST, entao os dois caminhos sao aceitos.
   */
  async requestOnDemandReconciliation(
    context: AdapterContext,
    range: { beginDate: string; endDate: string },
  ): Promise<IfoodOnDemandReconciliation> {
    assertFinancialWindow(
      range,
      IFOOD_FINANCIAL_EVENTS_MAX_WINDOW_DAYS,
      'on-demand',
    );
    const merchantId = this.merchantId(context);
    const accessToken = await this.accessToken(context);
    const query = new URLSearchParams({
      beginDate: range.beginDate,
      endDate: range.endDate,
    });
    const response = await this.http(context).request({
      method: 'POST',
      url: `${IFOOD_BASE_URL}${FINANCIAL_ON_DEMAND_PATH(merchantId)}?${query.toString()}`,
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
        ...financialHomologationHeader(),
      },
    });
    const accepted =
      (response.status >= 200 && response.status < 300) ||
      response.status === 409;
    if (!accepted)
      this.financialBody(response, 'IFOOD_RECONCILIATION_ON_DEMAND');
    const body = (
      response.body && typeof response.body === 'object' ? response.body : {}
    ) as Record<string, unknown>;
    const requestId = nullableText(body.requestId) ?? nullableText(body.id);
    if (!requestId) {
      if (response.status === 409) {
        // "Ja existe pedido igual em andamento" SEM o ponteiro: nao e corpo
        // malformado, e estado do parceiro. Tipado a parte para o servico
        // reaproveitar o ultimo pedido persistido do mesmo periodo.
        throw new IntegrationAdapterError(
          'IFOOD_RECONCILIATION_ON_DEMAND_EXISTING',
          'O parceiro ja tem um pedido de conciliacao igual em andamento e nao devolveu o requestId.',
          false,
        );
      }
      throw new IntegrationAdapterError(
        'IFOOD_RECONCILIATION_ON_DEMAND_MALFORMED',
        `Pedido de conciliacao sem requestId (HTTP ${response.status}).`,
      );
    }
    return {
      requestId,
      status:
        nullableText(body.status) ??
        (response.status === 409 ? 'existing' : 'created'),
      competence: nullableText(body.competence),
      downloadPath: nullableText(body.downloadPath),
    };
  }

  /** Situacao de um pedido sob demanda; `downloadPath` so quando pronto. */
  async fetchOnDemandReconciliation(
    context: AdapterContext,
    requestId: string,
  ): Promise<IfoodOnDemandReconciliation> {
    const merchantId = this.merchantId(context);
    const accessToken = await this.accessToken(context);
    const response = await this.http(context).request({
      method: 'GET',
      url: `${IFOOD_BASE_URL}${FINANCIAL_ON_DEMAND_PATH(merchantId)}/${encodeURIComponent(requestId)}`,
      headers: {
        Authorization: `Bearer ${accessToken}`,
        ...financialHomologationHeader(),
      },
    });
    if (response.status === 404) {
      throw new IntegrationAdapterError(
        'IFOOD_RECONCILIATION_ON_DEMAND_NOT_FOUND',
        'O parceiro nao encontrou este pedido de conciliacao.',
      );
    }
    const body = this.financialBody(response, 'IFOOD_RECONCILIATION_ON_DEMAND');
    return {
      requestId:
        nullableText(body.id) ?? nullableText(body.requestId) ?? requestId,
      status: nullableText(body.status),
      competence: nullableText(body.competence),
      downloadPath: nullableText(body.downloadPath),
    };
  }

  /** Liquidacoes por data de PAGAMENTO. */
  fetchSettlements(
    context: AdapterContext,
    range: { beginDate: string; endDate: string },
  ): Promise<IfoodSettlementsPage> {
    return this.fetchSettlementLike(
      context,
      FINANCIAL_SETTLEMENTS_PATH,
      { beginPaymentDate: range.beginDate, endPaymentDate: range.endDate },
      'IFOOD_SETTLEMENTS',
    );
  }

  /** Antecipacoes por data de CALCULO (o par de pagamento responde 400). */
  fetchAnticipations(
    context: AdapterContext,
    range: { beginDate: string; endDate: string },
  ): Promise<IfoodSettlementsPage> {
    return this.fetchSettlementLike(
      context,
      FINANCIAL_ANTICIPATIONS_PATH,
      {
        beginCalculationDate: range.beginDate,
        endCalculationDate: range.endDate,
      },
      'IFOOD_ANTICIPATIONS',
    );
  }

  private async fetchSettlementLike(
    context: AdapterContext,
    path: (merchantId: string) => string,
    query: Record<string, string>,
    codePrefix: string,
  ): Promise<IfoodSettlementsPage> {
    const merchantId = this.merchantId(context);
    const accessToken = await this.accessToken(context);
    const response = await this.http(context).request({
      method: 'GET',
      url: `${IFOOD_BASE_URL}${path(merchantId)}?${new URLSearchParams(query).toString()}`,
      headers: {
        Authorization: `Bearer ${accessToken}`,
        ...financialHomologationHeader(),
      },
    });
    const body = this.financialBody(response, codePrefix);
    const list = Array.isArray(body.settlements)
      ? (body.settlements as unknown[])
      : Array.isArray(body.anticipations)
        ? (body.anticipations as unknown[])
        : [];
    return {
      beginDate: flexibleText(body.beginDate),
      endDate: flexibleText(body.endDate),
      balanceCents: moneyCents(body.balance),
      merchantId: nullableText(body.merchantId),
      settlements: list.flatMap(parseSettlementEntries),
    };
  }

  /**
   * Tratamento comum das respostas do Financial v3: 404/403 = modulo
   * indisponivel para a credencial (esperado fora de homologacao), outros
   * nao-2xx = erro tipado com o motivo, 2xx sem objeto = malformed.
   */
  private financialBody(
    response: { status: number; body: unknown },
    codePrefix: string,
  ): Record<string, unknown> {
    if (response.status === 404 || response.status === 403) {
      throw new IntegrationAdapterError(
        'FINANCIAL_UNAVAILABLE',
        `Financial v3 indisponivel para esta credencial (HTTP ${response.status}). ` +
          'No sandbox exige o header de homologacao; em producao, o modulo homologado.',
        false,
      );
    }
    if (response.status < 200 || response.status >= 300) {
      throw new IntegrationAdapterError(
        `${codePrefix}_FAILED`,
        `Financial recusou com HTTP ${response.status}: ${describeProviderError(response.body)}`,
        response.status >= 500 || response.status === 429,
      );
    }
    if (
      !response.body ||
      typeof response.body !== 'object' ||
      Array.isArray(response.body)
    ) {
      throw new IntegrationAdapterError(
        `${codePrefix}_MALFORMED`,
        'Resposta do Financial nao e um objeto JSON.',
      );
    }
    return response.body as Record<string, unknown>;
  }

  /**
   * Merchants que a credencial ENXERGA (checklist Merchant, item 1).
   *
   * `GET /merchants?page&size`, shape da doc publica `[{id, name,
   * corporateName}]` — NAO confirmado por sonda (o `testConnection` so conta
   * a lista). Tolerante a campo ausente: entrada sem `id` e descartada, nome
   * e razao social viram `null`. Lista vazia (204, `[]` ou corpo nulo) e uma
   * resposta legitima — uma credencial recem-criada pode nao ter loja
   * vinculada — e NUNCA lanca.
   *
   * 401/403 e 404 sao erros tipados NAO repetiveis (credencial sem escopo ou
   * rota que o parceiro nao reconhece: repetir da o mesmo); 5xx/429 sao
   * repetiveis.
   */
  async listMerchants(
    context: AdapterContext,
    options: { page?: number; size?: number } = {},
  ): Promise<IfoodMerchantListing[]> {
    const page =
      Number.isSafeInteger(options.page) && (options.page as number) >= 1
        ? (options.page as number)
        : 1;
    const size =
      Number.isSafeInteger(options.size) && (options.size as number) >= 1
        ? Math.min(options.size as number, MERCHANTS_LIST_MAX_SIZE)
        : 50;
    const accessToken = await this.accessToken(context);
    const response = await this.http(context).request({
      method: 'GET',
      url: `${IFOOD_BASE_URL}${MERCHANTS_LIST_PATH(page, size)}`,
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (response.status === 204) return [];
    if (response.status === 401 || response.status === 403) {
      throw new IntegrationAdapterError(
        'IFOOD_MERCHANT_FORBIDDEN',
        `A credencial nao tem acesso ao modulo Merchant (HTTP ${response.status} do parceiro).`,
      );
    }
    if (response.status < 200 || response.status >= 300) {
      throw new IntegrationAdapterError(
        'IFOOD_MERCHANTS_LIST_FAILED',
        `Lista de merchants recusada com HTTP ${response.status}: ${describeProviderError(response.body)}`,
        response.status >= 500 || response.status === 429,
      );
    }
    // Corpo nulo/vazio no 2xx e lista vazia; objeto que nao e lista (HTML de
    // proxy) e malformed — "nenhuma loja" seria a leitura errada dele.
    if (response.body === null || response.body === undefined) return [];
    if (!Array.isArray(response.body)) {
      throw new IntegrationAdapterError(
        'IFOOD_MERCHANTS_MALFORMED',
        'Resposta da lista de merchants nao e uma lista.',
      );
    }
    return (response.body as unknown[]).flatMap((entry) => {
      const merchant = (entry ?? {}) as Record<string, unknown>;
      const id = nullableText(merchant.id);
      if (!id) return [];
      return [
        {
          id,
          name: nullableText(merchant.name),
          corporateName: nullableText(merchant.corporateName),
        },
      ];
    });
  }

  /**
   * Detalhe do merchant DA CONEXAO (checklist Merchant, item 1).
   *
   * `GET /merchants/{merchantId}`, shape da doc publica — NAO confirmado por
   * sonda. Devolve so o que veio: nome, razao social, operacoes declaradas
   * no cadastro e endereco; campo ausente e `null`, endereco sem nenhum campo
   * legivel e `null`. Nada e inventado para a tela parecer completa.
   *
   * 404 e `IFOOD_MERCHANT_NOT_FOUND` (nao repetivel): o merchantId da conexao
   * nao existe para esta credencial — e um erro de CADASTRO nosso, e repetir
   * so devolve o mesmo 404. 401/403 idem (escopo). 5xx/429 repetiveis.
   */
  async fetchMerchantDetails(
    context: AdapterContext,
  ): Promise<IfoodMerchantDetails> {
    const merchantId = this.merchantId(context);
    const accessToken = await this.accessToken(context);
    const response = await this.http(context).request({
      method: 'GET',
      url: `${IFOOD_BASE_URL}${MERCHANT_DETAILS_PATH(encodeURIComponent(merchantId))}`,
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (response.status === 404) {
      throw new IntegrationAdapterError(
        'IFOOD_MERCHANT_NOT_FOUND',
        'O iFood nao encontrou o merchant desta conexao (confira o merchantId).',
      );
    }
    if (response.status === 401 || response.status === 403) {
      throw new IntegrationAdapterError(
        'IFOOD_MERCHANT_FORBIDDEN',
        `A credencial nao tem acesso a este merchant (HTTP ${response.status} do parceiro).`,
      );
    }
    if (response.status < 200 || response.status >= 300) {
      throw new IntegrationAdapterError(
        'IFOOD_MERCHANT_DETAILS_FAILED',
        `Detalhe do merchant recusado com HTTP ${response.status}: ${describeProviderError(response.body)}`,
        response.status >= 500 || response.status === 429,
      );
    }
    const body = response.body;
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      // 2xx sem objeto viraria um cadastro "sem nome, sem endereco" — que a
      // tela de homologacao leria como dado real do parceiro.
      throw new IntegrationAdapterError(
        'IFOOD_MERCHANT_DETAILS_MALFORMED',
        'Resposta do detalhe do merchant nao e um objeto.',
      );
    }
    const merchant = body as Record<string, unknown>;
    return {
      // O id do CORPO manda quando vem; sem ele, o da conexao — e o mesmo
      // identificador que a requisicao acabou de usar.
      id: nullableText(merchant.id) ?? merchantId,
      name: nullableText(merchant.name),
      corporateName: nullableText(merchant.corporateName),
      description: nullableText(merchant.description),
      type: nullableText(merchant.type),
      status: nullableText(merchant.status),
      ...merchantDetailExtras(merchant),
      operations: merchantOperations(merchant.operations),
      address: merchantAddress(merchant.address),
    };
  }

  /**
   * Status operacional da loja, por operacao (Onda 2).
   *
   * Shape provado por sonda (ver `MERCHANT_STATUS_PATH`). Sem cache aqui — o
   * TTL de 30s pertence a quem chama (o proprio parceiro reavalia a validation
   * `is-connected` em janelas de ~30s; cachear mais que isso mostraria uma
   * loja "conectada" que ja parou de pollar).
   *
   * ATENCAO — o status NAO e o indicador de pausa. Com uma interruption ATIVA
   * criada por nos, o status foi observado por 102s seguidos como
   * `state=OK / "Loja aberta"`, sem nenhuma validation `unavailabilities`
   * (loja de teste, 2026-07-31). Quem monta a tela deriva "pausada" da lista
   * de interruptions (`start <= agora < end`), nunca daqui — senao o dono
   * pausa a loja, ve "Loja aberta" e pausa de novo.
   *
   * `reopenable` so tem sentido em estado FECHADO: na loja aberta ele vem
   * `false` (observado junto de `state=OK`), entao tratar `false` como
   * "penalidade, nao da para reabrir" fora de um estado fechado inventa um
   * alarme que nao existe.
   */
  async fetchMerchantStatus(
    context: AdapterContext,
  ): Promise<IfoodMerchantOperationStatus[]> {
    const merchantId = this.merchantId(context);
    const response = await this.withFreshTokenOn401(context, (accessToken) =>
      this.http(context).request({
        method: 'GET',
        url: `${IFOOD_BASE_URL}${MERCHANT_STATUS_PATH(merchantId)}`,
        headers: { Authorization: `Bearer ${accessToken}` },
      }),
    );
    if (response.status < 200 || response.status >= 300) {
      throw new IntegrationAdapterError(
        'IFOOD_MERCHANT_STATUS_FAILED',
        `Status da loja recusado com HTTP ${response.status}: ${describeProviderError(response.body)}`,
        response.status >= 500 || response.status === 429,
      );
    }
    if (!Array.isArray(response.body)) {
      // 2xx que nao e lista (HTML de proxy) viraria "loja sem nenhuma
      // operacao" — que a tela leria como saudavel. Recusar e mais honesto.
      throw new IntegrationAdapterError(
        'IFOOD_MERCHANT_STATUS_MALFORMED',
        'Resposta de status da loja nao e uma lista.',
      );
    }
    return (response.body as unknown[]).map((entry) => {
      const status = (entry ?? {}) as Record<string, unknown>;
      const reopenableRaw = status.reopenable;
      return {
        // UNKNOWN em vez de inventar: entrada sem operation/state nao ganha
        // "delivery"/"OK" de brinde — a UI trata UNKNOWN como atencao.
        operation: nullableText(status.operation) ?? 'UNKNOWN',
        salesChannel: nullableText(status.salesChannel),
        state: nullableText(status.state) ?? 'UNKNOWN',
        available:
          typeof status.available === 'boolean' ? status.available : null,
        // `{reopenable: boolean}` provado; boolean cru tolerado (doc antiga).
        reopenable:
          typeof reopenableRaw === 'boolean'
            ? reopenableRaw
            : reopenableRaw &&
                typeof reopenableRaw === 'object' &&
                typeof (reopenableRaw as Record<string, unknown>).reopenable ===
                  'boolean'
              ? ((reopenableRaw as Record<string, unknown>)
                  .reopenable as boolean)
              : null,
        title: messageTitle(status.message),
        validations: Array.isArray(status.validations)
          ? (status.validations as unknown[]).map((raw) => {
              const validation = (raw ?? {}) as Record<string, unknown>;
              return {
                id: nullableText(validation.id) ?? 'unknown',
                state: nullableText(validation.state) ?? 'UNKNOWN',
                message: messageTitle(validation.message),
              };
            })
          : [],
      };
    });
  }

  /**
   * Pausas programadas da loja (Onda 2).
   *
   * DOIS vereditos de sonda que quem exibe esta lista precisa respeitar:
   *
   * 1. A lista NAO e "pausas ativas": pausas ja expiradas continuam nela por
   *    tempo indefinido (medido: duas pausas encerradas as 20:42 e 20:52 UTC
   *    ainda vinham na lista as 22:27 UTC, ~1h45 depois). Quem exibe FILTRA
   *    por `end > agora` — sem o filtro a tela anuncia loja pausada, com
   *    botao "Reabrir agora", enquanto a loja esta aberta e vendendo.
   * 2. A lista e EVENTUALMENTE CONSISTENTE: logo apos criar, a pausa nova
   *    ainda nao aparece, e logo apos remover, a removida ainda aparece
   *    (medido: ~5-6s para aparecer, ~5-15s para sumir). Re-listar na hora
   *    para "confirmar" a acao mostra o contrario do que acabou de acontecer
   *    — quem chama confia no retorno de create/delete e reconcilia depois.
   */
  async listInterruptions(
    context: AdapterContext,
  ): Promise<IfoodMerchantInterruption[]> {
    const merchantId = this.merchantId(context);
    const response = await this.withFreshTokenOn401(context, (accessToken) =>
      this.http(context).request({
        method: 'GET',
        url: `${IFOOD_BASE_URL}${INTERRUPTIONS_PATH(merchantId)}`,
        headers: { Authorization: `Bearer ${accessToken}` },
      }),
    );
    if (response.status === 204) return [];
    if (response.status < 200 || response.status >= 300) {
      // Retryable em 5xx/429: a sonda viu um 503 transitorio de proxy aqui.
      throw new IntegrationAdapterError(
        'IFOOD_INTERRUPTIONS_LIST_FAILED',
        `Lista de pausas recusada com HTTP ${response.status}: ${describeProviderError(response.body)}`,
        response.status >= 500 || response.status === 429,
      );
    }
    if (!Array.isArray(response.body)) {
      // 2xx nao-lista viraria "loja sem pausa" — e a UI ofereceria pausar de
      // novo uma loja que ja esta pausada.
      throw new IntegrationAdapterError(
        'IFOOD_INTERRUPTIONS_MALFORMED',
        'Resposta de pausas nao e uma lista.',
      );
    }
    return (
      (response.body as unknown[])
        .map((entry) => {
          const interruption = (entry ?? {}) as Record<string, unknown>;
          const id = nullableText(interruption.id);
          if (!id) return null;
          return {
            id,
            description: nullableText(interruption.description),
            // Normalizado para UTC explicito: ver `interruptionInstant`.
            start: interruptionInstant(interruption.start),
            end: interruptionInstant(interruption.end),
          };
        })
        // Sem id nao ha DELETE possivel; a entrada e descartada porque o
        // contrato da UI e "cada pausa listada tem Reabrir agora" — e a loja
        // pausada continua visivel pela validation `unavailabilities` do status.
        .filter(
          (interruption): interruption is IfoodMerchantInterruption =>
            interruption !== null,
        )
    );
  }

  /**
   * Cria uma pausa programada (Onda 2). 201 com {id} provado por sonda.
   *
   * Janela IDENTICA a uma existente responde 201 com o MESMO id (idempotencia
   * do parceiro); o 409 e sobreposicao real e vira o erro tipado
   * `IFOOD_INTERRUPTION_OVERLAP` — nao repetivel: repetir daria o mesmo 409
   * ate alguem remover a pausa que sobrepoe.
   */
  async createInterruption(
    context: AdapterContext,
    input: { description: string; start: string; end: string },
  ): Promise<{ id: string }> {
    const description =
      typeof input.description === 'string' ? input.description.trim() : '';
    if (!description) {
      // Fail-fast sem rede: o parceiro exige description (<=255) e uma pausa
      // sem motivo tambem e inaceitavel para a nossa auditoria.
      throw new IntegrationAdapterError(
        'IFOOD_INTERRUPTION_INVALID',
        'Pausa sem motivo: description e obrigatoria.',
      );
    }
    const merchantId = this.merchantId(context);
    const response = await this.withFreshTokenOn401(context, (accessToken) =>
      this.http(context).request({
        method: 'POST',
        url: `${IFOOD_BASE_URL}${INTERRUPTIONS_PATH(merchantId)}`,
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          description,
          start: input.start,
          end: input.end,
        }),
      }),
    );
    if (response.status === 409) {
      throw new IntegrationAdapterError(
        'IFOOD_INTERRUPTION_OVERLAP',
        `Pausa sobrepoe outra existente: ${describeProviderError(response.body)}`,
        false,
      );
    }
    if (response.status < 200 || response.status >= 300) {
      throw new IntegrationAdapterError(
        'IFOOD_INTERRUPTION_CREATE_FAILED',
        `Criacao de pausa recusada com HTTP ${response.status}: ${describeProviderError(response.body)}`,
        response.status >= 500 || response.status === 429,
      );
    }
    const id =
      response.body && typeof response.body === 'object'
        ? nullableText((response.body as Record<string, unknown>).id)
        : null;
    if (!id) {
      // O 2xx sem id significa que a pausa PODE existir sem termos como
      // exibi-la nem remove-la. Lancar aqui manda quem chama RE-LISTAR antes
      // de repetir — repetir as cegas com janela identica e absorvido pela
      // idempotencia do parceiro, mas janela deslocada duplicaria a pausa.
      throw new IntegrationAdapterError(
        'IFOOD_INTERRUPTION_ID_ABSENT',
        'O parceiro aceitou a pausa sem devolver o id; re-listar antes de repetir.',
      );
    }
    return { id };
  }

  /**
   * Remove uma pausa — "Reabrir agora" (Onda 2). 204 provado por sonda.
   *
   * 404 `InterruptionNotFound` NAO lanca: a pausa ja nao existe (expirou ou
   * outro operador removeu) e o objetivo — loja sem esta pausa — esta
   * atingido. 409 `RecentlyCreatedInterruption` e RETRYABLE de proposito:
   * provado que o MESMO delete respondeu 204 ~70s depois da criacao.
   *
   * O RETORNO distingue os dois desfechos (`{removed:true}` = 204, o parceiro
   * tirou a pausa; `{removed:false}` = 404, ela nao existia): enquanto este
   * metodo devolvia `void`, quem chama registrava na auditoria uma reabertura
   * que nunca aconteceu e a tela dizia "Loja reaberta" para um clique sem
   * efeito nenhum.
   */
  async deleteInterruption(
    context: AdapterContext,
    interruptionId: string,
  ): Promise<{ removed: boolean }> {
    const id = typeof interruptionId === 'string' ? interruptionId.trim() : '';
    if (!id) {
      throw new IntegrationAdapterError(
        'IFOOD_INTERRUPTION_INVALID',
        'Remocao de pausa sem id.',
      );
    }
    const merchantId = this.merchantId(context);
    const response = await this.withFreshTokenOn401(context, (accessToken) =>
      this.http(context).request({
        method: 'DELETE',
        url: `${IFOOD_BASE_URL}${INTERRUPTION_PATH(
          merchantId,
          encodeURIComponent(id),
        )}`,
        headers: { Authorization: `Bearer ${accessToken}` },
      }),
    );
    if (response.status === 404) return { removed: false };
    if (response.status === 409) {
      throw new IntegrationAdapterError(
        'IFOOD_INTERRUPTION_TOO_RECENT',
        `Pausa recem-criada ainda nao pode ser removida: ${describeProviderError(response.body)}`,
        true,
      );
    }
    if (response.status < 200 || response.status >= 300) {
      throw new IntegrationAdapterError(
        'IFOOD_INTERRUPTION_DELETE_FAILED',
        `Remocao de pausa recusada com HTTP ${response.status}: ${describeProviderError(response.body)}`,
        response.status >= 500 || response.status === 429,
      );
    }
    return { removed: true };
  }

  /**
   * Horarios de funcionamento como estao no iFood (Onda 2).
   *
   * Turno ilegivel LANCA em vez de ser descartado: quem le este retorno edita
   * e SALVA a semana inteira (o PUT substitui tudo) — um turno silenciosamente
   * sumido aqui viraria dia FECHADO na proxima gravacao.
   */
  async fetchOpeningHours(context: AdapterContext): Promise<IfoodOpeningHours> {
    const merchantId = this.merchantId(context);
    const response = await this.withFreshTokenOn401(context, (accessToken) =>
      this.http(context).request({
        method: 'GET',
        url: `${IFOOD_BASE_URL}${OPENING_HOURS_PATH(merchantId)}`,
        headers: { Authorization: `Bearer ${accessToken}` },
      }),
    );
    if (response.status < 200 || response.status >= 300) {
      throw new IntegrationAdapterError(
        'IFOOD_OPENING_HOURS_FAILED',
        `Leitura de horarios recusada com HTTP ${response.status}: ${describeProviderError(response.body)}`,
        response.status >= 500 || response.status === 429,
      );
    }
    if (
      !response.body ||
      typeof response.body !== 'object' ||
      Array.isArray(response.body)
    ) {
      throw new IntegrationAdapterError(
        'IFOOD_OPENING_HOURS_MALFORMED',
        'Resposta de horarios nao e um objeto JSON.',
      );
    }
    const body = response.body as Record<string, unknown>;
    if (!Array.isArray(body.shifts)) {
      // Sem a lista nao ha semana para editar; um `[]` inventado aqui seria
      // lido como "loja sem horario" e o proximo PUT fecharia tudo.
      throw new IntegrationAdapterError(
        'IFOOD_OPENING_HOURS_MALFORMED',
        'Resposta de horarios sem lista de turnos.',
      );
    }
    const shifts = (body.shifts as unknown[]).map((raw) => {
      const shift = (raw ?? {}) as Record<string, unknown>;
      const dayOfWeek = nullableText(shift.dayOfWeek);
      const start = nullableText(shift.start);
      const duration = Number(shift.duration);
      if (!dayOfWeek || !start || !Number.isFinite(duration)) {
        throw new IntegrationAdapterError(
          'IFOOD_OPENING_HOURS_MALFORMED',
          'Turno sem dayOfWeek/start/duration legiveis.',
        );
      }
      return { dayOfWeek, start, duration };
    });
    return { storeId: nullableText(body.storeId), shifts };
  }

  /**
   * Grava os horarios — SEMPRE a semana inteira (Onda 2). 201 provado por
   * sonda re-enviando exatamente o que o GET devolveu.
   *
   * O corpo sai so com {dayOfWeek, start, duration}: o PUT recria os turnos
   * com ids NOVOS (provado), entao mandar o id antigo nao preserva nada — e
   * campo extra e superficie para 400.
   */
  async putOpeningHours(
    context: AdapterContext,
    input: {
      storeId?: string | null;
      shifts: IfoodOpeningHoursShift[];
    },
  ): Promise<void> {
    const merchantId = this.merchantId(context);
    if (!Array.isArray(input.shifts) || input.shifts.length === 0) {
      // PUT substitui a semana INTEIRA e dia omitido = FECHADO: lista vazia
      // fecharia a loja os 7 dias em silencio. Fechar de verdade tem
      // ferramenta propria (interruptions) — recusar aqui e mais barato que
      // uma loja morta sem aviso.
      throw new IntegrationAdapterError(
        'IFOOD_OPENING_HOURS_EMPTY',
        'PUT de horarios sem nenhum turno fecharia a loja a semana inteira.',
      );
    }
    const response = await this.withFreshTokenOn401(context, (accessToken) =>
      this.http(context).request({
        method: 'PUT',
        url: `${IFOOD_BASE_URL}${OPENING_HOURS_PATH(merchantId)}`,
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          storeId: nullableText(input.storeId) ?? merchantId,
          shifts: input.shifts.map((shift) => ({
            dayOfWeek: shift.dayOfWeek,
            start: shift.start,
            duration: shift.duration,
          })),
        }),
      }),
    );
    if (response.status < 200 || response.status >= 300) {
      throw new IntegrationAdapterError(
        'IFOOD_OPENING_HOURS_PUT_FAILED',
        `Gravacao de horarios recusada com HTTP ${response.status}: ${describeProviderError(response.body)}`,
        response.status >= 500 || response.status === 429,
      );
    }
  }

  /**
   * O FUNIL UNICO do `GET /orders/{id}` — e, por isso, o unico lugar onde as
   * duas guardas da politica do parceiro precisam existir (29/08/2026).
   *
   * Ele e chamado pelo polling E pelo webhook. Colocar as guardas aqui, e nao
   * em cada chamador, e o que impede o proximo caminho novo de nascer sem
   * elas — que e exatamente como o webhook nasceu sem debitar o orcamento.
   *
   * GUARDA 1 — CORTE DE 8 HORAS. "Nao consulte nem atualize pedidos apos 8
   * horas do horario de entrega. A API nao e um backup de dados."
   * GUARDA 2 — ORCAMENTO. "Consultar mais de 10 vezes o mesmo pedido" e
   * infracao; o debito e compartilhado entre polling e webhook.
   *
   * O desfecho e um objeto DISCRIMINADO, e nao `CanonicalRecord | null`: o
   * chamador precisa distinguir "o parceiro ainda nao tem o pedido" (404,
   * retentavel) de "nos nos recusamos a perguntar" (idade/orcamento, nunca
   * retentavel). Colapsar os tres em `null` faria a releitura de 404 martelar
   * um pedido que nao pode mais ser lido.
   */
  private async fetchOrder(
    context: AdapterContext,
    accessToken: string,
    orderId: string,
    eventCode?: string,
    eventCreatedAtMs?: number | null,
  ): Promise<IfoodOrderDetailOutcome> {
    const nowMs = Date.now();
    const state = await this.orderReads.get(context.connectionId, orderId);
    if (isOutsidePartnerOrderWindow(state, nowMs)) {
      return { kind: 'TOO_OLD', deliveryAtMs: state.deliveryAtMs as number };
    }
    const spend = await this.orderReads.spend(
      context.connectionId,
      orderId,
      nowMs,
    );
    if (!spend.allowed) return { kind: 'BUDGET_EXHAUSTED', reads: spend.reads };

    const response = await this.http(context).request({
      method: 'GET',
      url: `${IFOOD_BASE_URL}${ORDER_PATH(encodeURIComponent(orderId))}`,
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (response.status === 404) return { kind: 'NOT_FOUND' };
    if (response.status < 200 || response.status >= 300) {
      const failure = new IntegrationAdapterError(
        'IFOOD_ORDER_FETCH_FAILED',
        `Detalhe do pedido recusado com HTTP ${response.status}.`,
        response.status >= 500 || response.status === 429,
      );
      failure.httpStatus = response.status;
      throw failure;
    }
    if (this.isProduction()) {
      const merchant =
        response.body && typeof response.body === 'object'
          ? (response.body as Record<string, unknown>).merchant
          : null;
      if (
        !merchant ||
        typeof merchant !== 'object' ||
        (merchant as Record<string, unknown>).id !== this.merchantId(context)
      )
        throw new IfoodProductionDenied(
          'IFOOD_PRODUCTION_ORDER_MERCHANT_MISMATCH',
        );
    }
    const record = this.toCanonical(orderId, response.body, context, eventCode);
    // Aprende o horario de entrega da UNICA leitura que a politica autoriza.
    // Sem isto o corte de 8 h nunca teria referencia — e a referencia e a
    // ENTREGA, nao a criacao (um agendado nasce dias antes).
    await this.orderReads.noteDeliveryAt(
      context.connectionId,
      orderId,
      resolveOrderDeliveryInstant(response.body, eventCreatedAtMs ?? null),
    );
    return { kind: 'RECORD', record };
  }

  private toCanonical(
    orderId: string,
    body: unknown,
    context: AdapterContext,
    eventCode?: string,
  ): CanonicalRecord {
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw new IntegrationAdapterError(
        'IFOOD_ORDER_INVALID',
        'Detalhe do pedido nao e um objeto JSON.',
      );
    }
    const order = body as Record<string, unknown>;
    const externalId =
      typeof order.id === 'string' && order.id.trim() ? order.id.trim() : null;
    if (!externalId || externalId !== orderId) {
      throw new IntegrationAdapterError(
        'IFOOD_ORDER_INVALID',
        'O id retornado nao corresponde ao pedido solicitado.',
      );
    }
    const displayId =
      typeof order.displayId === 'string' ? order.displayId : externalId;
    const createdAt =
      typeof order.createdAt === 'string' ? order.createdAt : null;
    // O codigo do EVENTO vence: e a unica fonte de estado que o iFood publica
    // para o pedido. Os campos do corpo ficam como reserva porque outros
    // canais (e versoes futuras da API) podem traze-los.
    const providerStatus =
      eventCode ??
      (typeof order.orderStatus === 'string'
        ? order.orderStatus
        : typeof order.status === 'string'
          ? order.status
          : 'UNKNOWN');
    const items = Array.isArray(order.items) ? order.items : [];
    const totalCents = this.totalCents(order);

    return {
      entityType: 'ORDER',
      externalId,
      reference: displayId,
      operation: 'UPSERT',
      schemaVersion: 1,
      // NORMALIZADO, nao cru: o contrato canonico exige round-trip ISO estrito
      // (`toISOString()` identico), e o parceiro emite carimbos sem
      // milissegundos ("...T12:00:00Z"). Repassar o cru envenenava a PAGINA
      // inteira no sync (`parseCanonicalRecord` na ingestao lanca e o ciclo
      // falha), descoberto pela matriz do harness de provider. O cru segue
      // integro em `payload.createdAt`.
      sourceUpdatedAt: normalizeIsoTimestamp(createdAt),
      payload: {
        channel: 'IFOOD',
        providerStatus,
        status: STATUS_BY_CODE[providerStatus] ?? providerStatus,
        displayId,
        createdAt,
        totalCents,
        itemCount: items.length,
        ...this.customerFields(order),
        ...this.deliveryFields(order),
        ...this.paymentFields(order),
        ...this.scheduleFields(order),
        // Observacao do PEDIDO (`extraInfo`, raiz do pedido): o que o cliente
        // escreveu para a LOJA ("sem talher", "cortar em 8"). Diferente de
        // `delivery.observations` (para o entregador). Ate 22/08/2026 o campo
        // nao era lido e a cozinha nunca via o pedido do cliente.
        orderObservations: nullableText(order.extraInfo),
        benefits: this.benefitEntries(order),
        fiscalContext: captureIfoodFiscalSnapshot(order, context),
        items: items.slice(0, 100).map((entry) => {
          const item = (entry ?? {}) as Record<string, unknown>;
          return {
            // Referencia ESTAVEL do produto no parceiro. Sem ela o mapeamento
            // para o produto local so poderia ser por nome — que muda com
            // promocao, acentuacao e reescrita de cardapio, e vincularia o
            // pedido ao produto errado sem ninguem perceber.
            //
            // `externalCode` vem primeiro porque e o campo que o restaurante
            // controla (o SKU dele no iFood); `id` e o identificador interno do
            // parceiro e serve de reserva.
            externalRef:
              typeof item.externalCode === 'string' && item.externalCode.trim()
                ? item.externalCode.trim()
                : typeof item.id === 'string' && item.id.trim()
                  ? item.id.trim()
                  : null,
            name: typeof item.name === 'string' ? item.name : 'Item',
            quantity: Number(item.quantity) || 1,
            unitPriceCents: this.cents(item.unitPrice ?? item.price),
            // ===== Complementos do pedido =====
            //
            // `unitPrice` do iFood e o preco do item BASE, sem complemento. Ler
            // so ele fazia duas coisas erradas ao mesmo tempo: a cozinha
            // recebia o item sem a personalizacao ("bacon extra", "sem
            // cebola") e o dinheiro do adicional sobrava como divergencia de
            // total no fim do pedido. Os dois vinham do MESMO campo ignorado.
            //
            // `optionsPrice` (soma que o parceiro declara) e `totalPrice`
            // (total da linha) viajam junto de proposito: sao a aritmetica do
            // PROPRIO parceiro, e e ela que o materializer usa para nao ter de
            // adivinhar se um numero e por unidade ou por linha.
            optionsPriceCents: this.cents(item.optionsPrice),
            totalPriceCents: this.cents(item.totalPrice),
            // Texto livre que o cliente digitou no item ("sem cebola",
            // "bem passado"). E personalizacao tanto quanto uma opcao marcada,
            // e tambem estava sendo descartado.
            observations: nullableText(item.observations),
            options: this.itemOptions(item),
          };
        }),
      },
    };
  }

  /**
   * Complementos de um item do pedido, achatados numa lista.
   *
   * ===== O shape NAO foi confirmado por sonda =====
   * Os espelhos deste ambiente nao tinham pedido com complemento e o banco
   * local estava fora do ar quando este parser foi escrito, entao ele segue a
   * documentacao do Order v1.0 (`options[]` com
   * `name/quantity/unitPrice/price/externalCode/groupName/customizations`) e e
   * TOLERANTE por decisao: aceita `options`, `customizations` e `subItems` como
   * porta de entrada, aceita preco em `unitPrice` ou `price`, e guarda o objeto
   * CRU de cada opcao em `raw`. O raw e o que permite consertar o parser depois
   * sem esperar um pedido novo — o payload canonico e o unico lugar onde o
   * corpo do parceiro sobrevive, e um campo que a gente nao leu hoje ficaria
   * perdido para sempre.
   *
   * ACHATA o aninhamento em vez de preserva-lo: a comanda e uma lista de
   * linhas, e uma arvore de complementos impressa como arvore nao ajuda a
   * cozinha. O `groupName` do pai desce para o filho quando o filho nao traz o
   * proprio, que e o que mantem "Ponto da carne: Mal passado" legivel.
   *
   * O achatamento pode duplicar dinheiro se o `price` do pai ja embutir o do
   * filho — nao ha sonda que diga. Por isso o materializer soma as opcoes
   * apenas como ULTIMO recurso: quando o parceiro declara `optionsPrice` no
   * item, e o numero dele que vale, e qualquer erro nosso sobra como
   * divergencia visivel em vez de virar cobranca a mais.
   */
  private itemOptions(item: Record<string, unknown>) {
    const flat: Array<{
      externalRef: string | null;
      name: string | null;
      quantity: number;
      unitPriceCents: number | null;
      groupName: string | null;
      raw: Record<string, unknown>;
    }> = [];

    const walk = (
      list: unknown,
      inheritedGroup: string | null,
      depth: number,
    ) => {
      if (!Array.isArray(list) || depth > MAX_OPTION_DEPTH) return;
      for (const entry of list) {
        if (flat.length >= MAX_ITEM_OPTIONS) return;
        if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
          continue;
        }
        const option = entry as Record<string, unknown>;
        const group = (option.group ?? {}) as Record<string, unknown>;
        const groupName =
          nullableText(option.groupName) ??
          nullableText(group.name) ??
          inheritedGroup;
        const quantity = Number(option.quantity) || 1;
        // `unitPrice` e o preco de UMA unidade da opcao; `price` no iFood e o
        // total dela (unitPrice x quantity). Derivar o unitario a partir do
        // total so quando divide EXATO: um centavo arredondado aqui viraria
        // uma conta que nao fecha, e null ("nao informado") aparece como
        // divergencia — que e visivel — em vez de virar centavo inventado.
        const declaredUnit = this.cents(option.unitPrice);
        const declaredTotal = this.cents(option.price ?? option.addition);
        const unitPriceCents =
          declaredUnit ??
          (declaredTotal !== null &&
          quantity > 0 &&
          declaredTotal % quantity === 0
            ? declaredTotal / quantity
            : null);
        flat.push({
          // Mesma ordem do item: `externalCode` e o codigo que o restaurante
          // controla (a publicacao de complementos sobe o id local nele), `id`
          // e a reserva interna do parceiro.
          externalRef:
            nullableText(option.externalCode) ?? nullableText(option.id),
          name: nullableText(option.name),
          quantity,
          unitPriceCents,
          groupName,
          raw: option,
        });
        walk(
          option.customizations ?? option.options ?? option.subItems,
          groupName,
          depth + 1,
        );
      }
    };

    walk(item.options ?? item.customizations ?? item.subItems, null, 1);
    return flat;
  }

  /**
   * Cliente. O telefone do iFood e um LOCALIZADOR temporario (`0800...` com
   * `localizer`), nao o numero real do consumidor — a plataforma intermedia a
   * ligacao. Guardar como se fosse contato direto criaria uma base de telefones
   * que expiram sem aviso.
   */
  private customerFields(order: Record<string, unknown>) {
    const customer = (order.customer ?? {}) as Record<string, unknown>;
    const phone = (customer.phone ?? {}) as Record<string, unknown>;
    return {
      customerName:
        typeof customer.name === 'string' ? customer.name.trim() : null,
      customerPhone:
        typeof phone.number === 'string' ? phone.number.trim() : null,
      customerPhoneLocalizer:
        typeof phone.localizer === 'string' ? phone.localizer.trim() : null,
      // CPF/CNPJ quando o cliente pediu nota fiscal. Exibir e criterio de
      // homologacao; ausencia e null — nunca string vazia nem documento
      // inventado.
      customerDocument: nullableText(customer.documentNumber),
    };
  }

  /**
   * Agendamento. `orderTiming` distingue IMMEDIATE de SCHEDULED; num agendado
   * o `schedule` traz a janela de entrega (`deliveryDateTimeStart/End`) e
   * `preparationStartDateTime` diz QUANDO comecar o preparo — o SLA de
   * confirmacao de agendado conta 8min a partir DELE, e iniciar preparo antes
   * da hora e violacao de homologacao. Ausencia vira null: um IMMEDIATE nao
   * ganha janela inventada.
   */
  private scheduleFields(order: Record<string, unknown>) {
    const schedule = (order.schedule ?? {}) as Record<string, unknown>;
    return {
      orderTiming: nullableText(order.orderTiming),
      scheduledTo: flexibleText(schedule.deliveryDateTimeStart),
      scheduledToEnd: flexibleText(schedule.deliveryDateTimeEnd),
      preparationStartAt: flexibleText(
        order.preparationStartDateTime ?? schedule.preparationStartDateTime,
      ),
    };
  }

  /**
   * Beneficios (cupom/desconto) COM patrocinador — exibir quem paga (IFOOD ou
   * LOJA) e criterio de homologacao: um cupom do iFood nao sai do caixa do
   * restaurante, e soma-lo como desconto proprio distorce o fechamento.
   *
   * O payload traz `benefits[]` com `value` e `sponsorshipValues[]` (rateio
   * por patrocinador). Cada patrocinador com valor vira UMA entrada; sem
   * rateio, o beneficio inteiro vira uma entrada com patrocinador null —
   * nunca inventado. Valor 0 e real e permanece (gotcha: null nunca vira 0).
   */
  private benefitEntries(order: Record<string, unknown>) {
    if (!Array.isArray(order.benefits)) return [];
    const entries: Array<{
      valueCents: number;
      sponsor: string | null;
      description: string | null;
    }> = [];
    for (const raw of (order.benefits as unknown[]).slice(0, 20)) {
      const benefit = (raw ?? {}) as Record<string, unknown>;
      const description =
        nullableText(benefit.description) ?? nullableText(benefit.target);
      const sponsorships = Array.isArray(benefit.sponsorshipValues)
        ? (benefit.sponsorshipValues as Array<Record<string, unknown>>)
        : [];
      let split = false;
      for (const sponsorship of sponsorships) {
        const cents = this.cents((sponsorship ?? {}).value);
        if (cents === null) continue;
        split = true;
        entries.push({
          valueCents: cents,
          sponsor: nullableText((sponsorship ?? {}).name),
          description:
            nullableText((sponsorship ?? {}).description) ?? description,
        });
      }
      if (!split) {
        const cents = this.cents(benefit.value);
        if (cents === null) continue;
        entries.push({ valueCents: cents, sponsor: null, description });
      }
    }
    return entries;
  }

  /**
   * Entrega. `deliveredBy` decide de quem e a logistica: `MERCHANT` significa
   * frota propria e o pedido precisa entrar na central de entregas; `IFOOD`
   * significa que o entregador e deles e criar uma corrida aqui duplicaria a
   * operacao.
   *
   * As coordenadas vem como `0,0` no sandbox. Publicamos como `null` em vez de
   * zero: `0,0` e uma coordenada valida no Golfo da Guine, e um pedido plotado
   * no meio do Atlantico e pior que um pedido sem mapa.
   */
  private deliveryFields(order: Record<string, unknown>) {
    const delivery = (order.delivery ?? {}) as Record<string, unknown>;
    const address = (delivery.deliveryAddress ?? {}) as Record<string, unknown>;
    const coordinates = (address.coordinates ?? {}) as Record<string, unknown>;
    const latitude = Number(coordinates.latitude);
    const longitude = Number(coordinates.longitude);
    const usable =
      Number.isFinite(latitude) &&
      Number.isFinite(longitude) &&
      !(latitude === 0 && longitude === 0);

    return {
      orderType: typeof order.orderType === 'string' ? order.orderType : null,
      deliveredBy:
        typeof delivery.deliveredBy === 'string' ? delivery.deliveredBy : null,
      deliveryObservations:
        typeof delivery.observations === 'string'
          ? delivery.observations
          : null,
      pickupCode:
        typeof delivery.pickupCode === 'string' ? delivery.pickupCode : null,
      deliveryAddress: {
        formatted: nullableText(address.formattedAddress),
        street: nullableText(address.streetName),
        number: nullableText(address.streetNumber),
        complement: nullableText(address.complement),
        neighborhood: nullableText(address.neighborhood),
        city: nullableText(address.city),
        state: nullableText(address.state),
        postalCode: nullableText(address.postalCode),
        reference: nullableText(address.reference),
        latitude: usable ? latitude : null,
        longitude: usable ? longitude : null,
      },
    };
  }

  /**
   * Pagamento. O que decide a operacao e `pending`: zero significa que o
   * marketplace ja recebeu do cliente e o restaurante NAO cobra na porta.
   * Tratar tudo como a receber faria o entregador pedir dinheiro de um pedido
   * ja pago.
   */
  private paymentFields(order: Record<string, unknown>) {
    const payments = (order.payments ?? {}) as Record<string, unknown>;
    const total = (order.total ?? {}) as Record<string, unknown>;
    return {
      prepaidCents: this.cents(payments.prepaid),
      pendingCents: this.cents(payments.pending),
      deliveryFeeCents: this.cents(total.deliveryFee),
      benefitsCents: this.cents(total.benefits),
      // subTotal e additionalFees fecham a conta do parceiro:
      // orderAmount = subTotal + deliveryFee + additionalFees - benefits.
      // Sem os dois, qualquer taxa de servico/embalagem virava "divergencia"
      // na nota do pedido — e o analista da homologacao le isso como erro.
      subTotalCents: this.cents(total.subTotal),
      additionalFeesCents: this.cents(total.additionalFees),
      paymentMethods: Array.isArray(payments.methods)
        ? payments.methods.slice(0, 10).map((entry) => {
            const method = (entry ?? {}) as Record<string, unknown>;
            return {
              method: nullableText(method.method),
              type: nullableText(method.type),
              // TRI-estado por contrato: ausencia e `null` ("nao sei"), nunca
              // `false` — false afirma "cobrar na entrega" e mandaria o
              // entregador cobrar na porta um pedido ja pago no app.
              prepaid:
                typeof method.prepaid === 'boolean' ? method.prepaid : null,
              valueCents: this.cents(method.value),
            };
          })
        : [],
      // Detalhe por metodo para a homologacao: BANDEIRA do cartao
      // (`card.brand`) e TROCO do dinheiro (`cash.changeFor`) sao exibicao
      // OBRIGATORIA. `changeForCents` null significa "sem troco informado";
      // 0 nunca e inventado a partir de ausencia (cents() preserva null).
      paymentMethodsDetail: Array.isArray(payments.methods)
        ? payments.methods.slice(0, 10).map((entry) => {
            const method = (entry ?? {}) as Record<string, unknown>;
            const card = (method.card ?? {}) as Record<string, unknown>;
            const cash = (method.cash ?? {}) as Record<string, unknown>;
            return {
              method: nullableText(method.method),
              brand: nullableText(card.brand),
              // Mesma regra do `changeForCents` ao lado: campo ausente e null
              // LEGITIMO. `prepaid` colapsado em false viraria o selo "Cobrar
              // na entrega" na tela — cobranca dupla de um pedido pago no app.
              prepaid:
                typeof method.prepaid === 'boolean' ? method.prepaid : null,
              changeForCents: this.cents(cash.changeFor),
            };
          })
        : [],
      isTest: order.isTest === true,
    };
  }

  private totalCents(order: Record<string, unknown>): number | null {
    const total = order.total as Record<string, unknown> | undefined;
    const candidate =
      total && typeof total === 'object'
        ? total.orderAmount
        : order.orderAmount;
    return this.cents(candidate);
  }

  private cents(value: unknown): number | null {
    // `Number(null) === 0` e `Number('') === 0`: uma ausencia explicita no
    // JSON do parceiro viraria R$ 0,00 — valor monetario VALIDO — e passaria
    // pelo guard `finite()` do materializer, que so ve o payload JA
    // normalizado daqui. `pending: 0` significa "ja pago no app"; null
    // significa "nao informado" — confundir os dois manda o entregador embora
    // sem cobrar, e `total: 0` congelaria uma venda real como pedido gratis.
    if (value === null || value === undefined) return null;
    if (typeof value === 'string' && value.trim() === '') return null;
    const amount = Number(value);
    if (!Number.isFinite(amount) || amount < 0) return null;
    return Math.round(amount * 100);
  }

  private merchantId(context: AdapterContext): string {
    const merchantId =
      typeof context.config.merchantId === 'string'
        ? context.config.merchantId.trim()
        : '';
    if (!merchantId || merchantId.length > 191) {
      throw new IntegrationAdapterError(
        'IFOOD_CONFIG_INVALID',
        'merchantId do iFood ausente ou invalido na conexao.',
      );
    }
    return merchantId;
  }

  private tokenCacheKey(context: AdapterContext) {
    const clientId =
      typeof context.config.clientId === 'string'
        ? context.config.clientId
        : '';
    return `${context.tenantId}:${context.branchId}:${context.connectionId}:${context.executionRevision ?? 0}:${context.adapterVersion ?? this.contractVersion}:${clientId}:${context.secretRef}`;
  }

  /**
   * Envia com o token do cache. A renovacao no 401 MUDOU DE LUGAR em
   * 29/08/2026: ela agora acontece no envoltorio de transporte (`http()`), o
   * que a torna universal em vez de por metodo.
   *
   * HISTORIA, para ninguem reintroduzir a releitura aqui: ate 28/08 este
   * metodo fazia `send(token)` e, no 401, `send(await accessToken(force))`.
   * Isso cobria ~12 dos ~25 pontos de chamada — o proprio comentario dizia
   * "nao cobre a familia financeira/avaliacoes" — e deixava de fora o GET do
   * DETALHE DO PEDIDO, cujo limite de erro do parceiro (2% em 24 h) e o que
   * mais importa. Repetir a releitura aqui AGORA seria pior que inutil: com o
   * envoltorio ja repetindo, daria dois tokens novos e duas requisicoes extras
   * por 401 — e cada uma delas conta na mesma taxa de erro.
   *
   * O metodo permanece (em vez de sumir com os call sites) porque ele nomeia a
   * intencao no ponto de uso e porque os specs que contam tokens por comando
   * apontam para ele.
   */
  private async withFreshTokenOn401(
    context: AdapterContext,
    send: (accessToken: string) => Promise<HttpResponse>,
  ): Promise<HttpResponse> {
    return send(await this.accessToken(context));
  }

  private async accessToken(context: AdapterContext, forceRefresh = false) {
    if (!this.secrets || !context.secretRef) {
      throw new IntegrationAdapterError(
        'IFOOD_CREDENTIALS_DISABLED',
        'Credenciais iFood nao foram configuradas.',
      );
    }
    const cacheKey = this.tokenCacheKey(context);
    if (forceRefresh) this.tokenCache.delete(cacheKey);
    const cached = this.tokenCache.get(cacheKey);
    // "Solicite novo token apenas quando o atual estiver PRESTES A EXPIRAR"
    // (Melhores Praticas do iFood). A margem e a do PROPRIO token, calculada
    // do TTL que o parceiro devolveu — ver `ifoodTokenRefreshMarginMs`.
    if (cached && cached.expiresAt > Date.now() + cached.refreshMarginMs) {
      return cached.accessToken;
    }
    const inFlight = this.tokenRequests.get(cacheKey);
    if (inFlight) return inFlight;
    const request = this.requestAccessToken(context, cacheKey);
    this.tokenRequests.set(cacheKey, request);
    try {
      return await request;
    } finally {
      this.tokenRequests.delete(cacheKey);
    }
  }

  /**
   * clientId/clientSecret desta conexao, nos DOIS formatos aceitos (JSON com
   * os dois campos, ou segredo cru com o clientId na config).
   *
   * Extraido do fluxo de token porque a verificacao de assinatura de webhook
   * precisa do MESMO clientSecret sem pedir um token — e duplicar o parsing
   * criaria duas verdades sobre onde a credencial mora.
   *
   * NUNCA logar/retornar isto para fora do adapter.
   */
  private async resolveCredentials(
    context: AdapterContext,
  ): Promise<{ clientId: string; clientSecret: string }> {
    if (!this.secrets || !context.secretRef) {
      throw new IntegrationAdapterError(
        'IFOOD_CREDENTIALS_DISABLED',
        'Credenciais iFood nao foram configuradas.',
      );
    }
    const rawSecret = await this.secrets.resolve(context.secretRef, {
      tenantId: context.tenantId,
      branchId: context.branchId,
      provider: this.provider,
    });
    try {
      return readIfoodCredentials(rawSecret, context.config);
    } catch {
      throw new IntegrationAdapterError(
        'IFOOD_SECRET_INVALID',
        'clientId/clientSecret do iFood ausentes.',
      );
    }
  }

  private isProduction() {
    return (
      (this.config?.get<string>('NODE_ENV') ?? process.env.NODE_ENV) ===
      'production'
    );
  }

  private async requestAccessToken(context: AdapterContext, cacheKey: string) {
    const { clientId, clientSecret } = await this.resolveCredentials(context);

    const response = await this.http(context).request({
      method: 'POST',
      url: `${IFOOD_BASE_URL}${TOKEN_PATH}`,
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grantType: 'client_credentials',
        clientId,
        clientSecret,
      }).toString(),
    });
    if (response.status < 200 || response.status >= 300) {
      throw new IntegrationAdapterError(
        'IFOOD_AUTH_FAILED',
        `Autenticacao iFood recusada com HTTP ${response.status}.`,
        response.status >= 500 || response.status === 429,
      );
    }
    const bodyObject = (response.body ?? {}) as Record<string, unknown>;
    const accessToken =
      typeof bodyObject.accessToken === 'string'
        ? bodyObject.accessToken
        : typeof bodyObject.access_token === 'string'
          ? bodyObject.access_token
          : '';
    if (!accessToken) {
      throw new IntegrationAdapterError(
        'IFOOD_AUTH_INVALID',
        'Resposta de token sem accessToken.',
      );
    }
    const expiresIn = Number(bodyObject.expiresIn ?? bodyObject.expires_in);
    // Piso de 60 s quando o parceiro nao diz quanto vale o token. Ele e a
    // razao de `ifoodTokenRefreshMarginMs` recortar a margem em METADE do
    // TTL: com a margem de 10 min de Analytics/Shipping, um token de 60 s
    // nasceria vencido e o adapter pediria token novo a cada requisicao —
    // a infracao que o modulo Order proibe literalmente.
    const boundedSeconds =
      Number.isFinite(expiresIn) && expiresIn > 0
        ? Math.min(6 * 60 * 60, Math.max(60, Math.floor(expiresIn)))
        : 60;
    const ttlMs = boundedSeconds * 1000;
    this.tokenCache.set(cacheKey, {
      accessToken,
      expiresAt: Date.now() + ttlMs,
      refreshMarginMs: ifoodTokenRefreshMarginMs(ttlMs),
    });
    return accessToken;
  }

  /**
   * Transporte da chamada, com TRES envoltorios, nesta ordem de dentro para
   * fora: gravador de uso indevido, cronometro e renovacao reativa de token.
   *
   * 1. GRAVADOR (uso indevido): so OBSERVA — resposta e erro seguem
   *    identicos, e uma falha do proprio gravador e engolida, porque a
   *    metrica nunca pode derrubar o polling que ela mede. Rejeicao pre-flight
   *    (`neverDispatched`: limiter/disjuntor) nao vira amostra, porque o
   *    parceiro nunca viu a requisicao e a politica dele nao a conta.
   *
   * 2. CRONOMETRO (29/08/2026): mede a duracao de TODA chamada ao parceiro —
   *    ver `IFOOD_SLOW_CALL_THRESHOLD_MS`. Antes desta data nenhuma duracao
   *    era medida em lugar nenhum do adapter.
   *
   * 3. RENOVACAO REATIVA NO 401 (29/08/2026): 401 numa requisicao que levava
   *    `Authorization: Bearer` significa token revogado/rotacionado do lado do
   *    parceiro com o cache ainda "no prazo". O token e renovado UMA vez e a
   *    requisicao repetida com o novo.
   *
   *    POR QUE AQUI, E NAO EM CADA METODO. Ate 29/08/2026 isso existia em dois
   *    lugares (`pollEvents`, a mao, e `withFreshTokenOn401`, para uma parte
   *    das escritas) e o proprio comentario de `withFreshTokenOn401` admitia:
   *    "nao cobre a familia financeira/avaliacoes". Eram ~25 pontos de chamada
   *    e so 12 cobertos — os descobertos incluiam o GET do DETALHE DO PEDIDO,
   *    justamente o endpoint com o limite de erro mais apertado que importa
   *    (2% em 24 h). Estendendo metodo a metodo, a proxima rota nova nasceria
   *    descoberta de novo. Aqui, a cobertura e por construcao.
   *
   *    O CUSTO DE NAO FAZER, alem da conformidade (Logistics exige as duas
   *    renovacoes, proativa E reativa): cada 401 conta na taxa de erro que o
   *    iFood mede nas ultimas 24 h e que bloqueia a integracao.
   *
   *    Nunca entra em laco: a requisicao do PROPRIO token nao leva header
   *    `Authorization`, e a repeticao acontece no maximo uma vez.
   */
  private http(context?: AdapterContext): IntegrationHttpTransport {
    const transport = this.configuredHttp ?? new FetchHttpTransport();
    const sink = this.misuse;
    const connectionId = context?.connectionId;

    const send = async (request: HttpRequest): Promise<HttpResponse> => {
      if (this.isProduction()) {
        if (!context || !this.productionAuthorization)
          throw new IfoodProductionDenied('IFOOD_PRODUCTION_GRANT_REQUIRED');
        await this.productionAuthorization.assertRequest(
          context,
          await this.resolveCredentials(context),
          request,
        );
      }
      const startedAtMs = Date.now();
      try {
        const response = await transport.request(request);
        this.observeDuration(
          connectionId,
          request,
          Date.now() - startedAtMs,
          false,
        );
        if (sink && connectionId) {
          this.observeMisuse(sink, {
            connectionId,
            // A hora da SAIDA, nao a da resposta: e o intervalo entre pedidos
            // que o iFood mede. Pela resposta, a latencia de cada chamada
            // encurtava ou alongava o intervalo (09/11/2026: 27 s medidos com
            // as consultas saindo a 30 s).
            atMs: startedAtMs,
            method: request.method,
            url: request.url,
            status: response.status,
            requestBody: request.body ?? null,
            responseBody: response.body,
          });
        }
        return response;
      } catch (error) {
        const neverDispatched = requestNeverDispatched(error);
        // Pre-flight barrado nao mede latencia do PARCEIRO: o limiter
        // recusou aqui dentro e o relogio media a nossa fila, nao a dele.
        if (!neverDispatched) {
          this.observeDuration(
            connectionId,
            request,
            Date.now() - startedAtMs,
            isDeadlineExceeded(error),
          );
          if (sink && connectionId) {
            this.observeMisuse(sink, {
              connectionId,
              atMs: startedAtMs,
              method: request.method,
              url: request.url,
              status: 0,
              requestBody: request.body ?? null,
            });
          }
        }
        throw error;
      }
    };

    return {
      request: async (request) => {
        const response = await send(request);
        if (response.status !== 401) return response;
        if (!context?.secretRef || !this.secrets) return response;
        if (!bearerHeaderName(request.headers)) return response;
        const refreshed = await this.accessToken(context, true);
        return send(withBearerToken(request, refreshed));
      },
    };
  }

  /**
   * Cronometro por conexao. Guarda uma janela curta de duracoes (teto de
   * memoria, nao estatistica de verdade) e conta o que passou do limiar.
   */
  private observeDuration(
    connectionId: string | undefined,
    request: HttpRequest,
    durationMs: number,
    timedOut: boolean,
  ) {
    if (!connectionId) return;
    let entry = this.latency.get(connectionId);
    if (!entry) {
      entry = {
        durations: [],
        slowCalls: 0,
        timeouts: 0,
        slowestUrl: null,
        lastSlowAtMs: null,
      };
      this.latency.set(connectionId, entry);
    }
    entry.durations.push(durationMs);
    if (entry.durations.length > IFOOD_LATENCY_SAMPLE_LIMIT) {
      entry.durations.shift();
    }
    if (timedOut) entry.timeouts += 1;
    if (durationMs >= IFOOD_SLOW_CALL_THRESHOLD_MS || timedOut) {
      entry.slowCalls += 1;
      entry.slowestUrl = urlWithoutQuery(request.url);
      entry.lastSlowAtMs = Date.now();
      // O alerta e de outro modulo; o log e a evidencia que o processo de
      // homologacao do Shipping pede ("fornecer exemplos de logs de operacoes
      // criticas"). Sem URL com query: a politica do parceiro proibe
      // credencial em URL e um log nao pode ser a excecao.
      this.logger.warn(
        `ifood_slow_call connection=${connectionId} method=${request.method} url=${urlWithoutQuery(request.url)} durationMs=${durationMs} thresholdMs=${IFOOD_SLOW_CALL_THRESHOLD_MS} timedOut=${timedOut}`,
      );
    }
  }

  /**
   * O RETRATO QUE O MOTOR DE ALERTAS DEVE LER (criterio Shipping: "atraso
   * anormal de endpoints"). Sem amostra devolve `calls: 0` — que e "ninguem
   * chamou", nao "esta rapido".
   */
  latencyReport(connectionId: string): IfoodCallLatencyReport {
    const entry = this.latency.get(connectionId);
    const durations = [...(entry?.durations ?? [])].sort((a, b) => a - b);
    const p95 =
      durations.length === 0
        ? 0
        : durations[
            Math.min(durations.length - 1, Math.floor(durations.length * 0.95))
          ];
    return {
      connectionId,
      calls: durations.length,
      slowCalls: entry?.slowCalls ?? 0,
      timeouts: entry?.timeouts ?? 0,
      maxDurationMs: durations.length ? durations[durations.length - 1] : 0,
      p95DurationMs: p95,
      thresholdMs: IFOOD_SLOW_CALL_THRESHOLD_MS,
      transportTimeoutMs: INTEGRATION_HTTP_DEFAULT_TIMEOUT_MS,
      slowestUrl: entry?.slowestUrl ?? null,
      lastSlowAtMs: entry?.lastSlowAtMs ?? null,
    };
  }

  /** Todas as conexoes com amostra neste processo. */
  latencyReports(): IfoodCallLatencyReport[] {
    return [...this.latency.keys()].map((connectionId) =>
      this.latencyReport(connectionId),
    );
  }

  private observeMisuse(
    sink: IfoodMisuseMetricsSink,
    observation: IfoodRequestObservation,
  ) {
    try {
      sink.record(observation);
    } catch {
      // Ver `http()`: o gravador nunca derruba a chamada observada.
    }
  }
}

/** Nome real do header de autorizacao (o contrato nao normaliza a caixa). */
function bearerHeaderName(
  headers: Record<string, string> | undefined,
): string | null {
  if (!headers) return null;
  for (const name of Object.keys(headers)) {
    if (
      name.toLowerCase() === 'authorization' &&
      typeof headers[name] === 'string' &&
      headers[name].startsWith('Bearer ')
    ) {
      return name;
    }
  }
  return null;
}

/** Copia a requisicao trocando SO o token — corpo e demais headers intactos. */
function withBearerToken(
  request: HttpRequest,
  accessToken: string,
): HttpRequest {
  const name = bearerHeaderName(request.headers) ?? 'Authorization';
  return {
    ...request,
    headers: { ...(request.headers ?? {}), [name]: `Bearer ${accessToken}` },
  };
}

/** A requisicao estourou o tempo limite do transporte? */
function isDeadlineExceeded(error: unknown): boolean {
  return (
    error instanceof IntegrationAdapterError &&
    error.code === 'INTEGRATION_HTTP_DEADLINE_EXCEEDED'
  );
}

/** URL sem query: credencial em URL e infracao, e log nao e excecao. */
function urlWithoutQuery(url: string): string {
  const cut = url.indexOf('?');
  return cut === -1 ? url : url.slice(0, cut);
}

/** Janela de datas do Financial: ISO `YYYY-MM-DD`, ordenada, dentro do teto. */
function assertFinancialWindow(
  range: { beginDate: string; endDate: string },
  maxDays: number,
  api: string,
) {
  const iso = /^\d{4}-\d{2}-\d{2}$/u;
  if (!iso.test(range.beginDate) || !iso.test(range.endDate)) {
    throw new IntegrationAdapterError(
      'IFOOD_FINANCIAL_WINDOW_INVALID',
      `Datas de ${api} devem ser YYYY-MM-DD.`,
    );
  }
  const begin = Date.parse(`${range.beginDate}T00:00:00Z`);
  const end = Date.parse(`${range.endDate}T00:00:00Z`);
  if (!Number.isFinite(begin) || !Number.isFinite(end) || end < begin) {
    throw new IntegrationAdapterError(
      'IFOOD_FINANCIAL_WINDOW_INVALID',
      `Janela de ${api} invalida (fim antes do inicio).`,
    );
  }
  const days = Math.round((end - begin) / 86_400_000) + 1;
  if (days > maxDays) {
    throw new IntegrationAdapterError(
      'IFOOD_FINANCIAL_WINDOW_TOO_LONG',
      `Janela de ${api} de ${days} dias excede o teto de ${maxDays} do parceiro.`,
    );
  }
}

/** Reais (numero ou string) -> centavos com sinal; ausente/invalido = null. */
function moneyCents(value: unknown): number | null {
  const parsed = finiteNumber(value);
  return parsed === null ? null : Math.round(parsed * 100);
}

function parseIfoodSale(entry: unknown): IfoodSale | null {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return null;
  const sale = entry as Record<string, unknown>;
  const id = nullableText(sale.id);
  if (!id) return null;
  const merchant = (sale.merchant ?? {}) as Record<string, unknown>;
  const gross = (sale.saleGrossValue ?? {}) as Record<string, unknown>;
  const benefits = (sale.benefits ?? {}) as Record<string, unknown>;
  const delivery = (sale.delivery ?? {}) as Record<string, unknown>;
  const deliveryParameters = (delivery.deliveryParameters ?? {}) as Record<
    string,
    unknown
  >;
  const deliveryPrices = (delivery.prices ?? {}) as Record<string, unknown>;
  const payments = (sale.payments ?? {}) as Record<string, unknown>;
  const billing = (sale.billingSummary ?? {}) as Record<string, unknown>;
  const list = (value: unknown) => (Array.isArray(value) ? value : []);
  const record = (value: unknown) =>
    (value && typeof value === 'object' ? value : {}) as Record<
      string,
      unknown
    >;
  return {
    id,
    shortId: flexibleText(sale.shortId),
    createdAt: flexibleText(sale.createdAt),
    type: nullableText(sale.type),
    category: nullableText(sale.category),
    salesChannel: nullableText(sale.salesChannel),
    currentStatus: nullableText(sale.currentStatus),
    merchantId: nullableText(merchant.id),
    gross: {
      bagCents: moneyCents(gross.bag),
      deliveryFeeCents: moneyCents(gross.deliveryFee),
      serviceFeeCents: moneyCents(gross.serviceFee),
    },
    benefits: {
      totalCents: moneyCents(benefits.totalValue),
      entries: list(benefits.benefits).map((item) => {
        const benefit = record(item);
        return {
          target: nullableText(benefit.target),
          valueCents: moneyCents(benefit.value),
          sponsorships: list(benefit.sponsorships).map((sponsor) => {
            const sponsorship = record(sponsor);
            return {
              name: nullableText(sponsorship.name),
              valueCents: moneyCents(sponsorship.value),
            };
          }),
        };
      }),
    },
    delivery: {
      type: nullableText(delivery.type),
      logisticProvider: nullableText(deliveryParameters.logisticProvider),
      deliveryProduct: nullableText(deliveryParameters.deliveryProduct),
      schedulingType: nullableText(deliveryParameters.schedulingType),
      grossCents: moneyCents(deliveryPrices.grossValue),
      discountCents: moneyCents(deliveryPrices.discount),
      netCents: moneyCents(deliveryPrices.netValue),
    },
    payments: list(payments.methods).map((item) => {
      const method = record(item);
      return {
        method: nullableText(method.method),
        type: nullableText(method.type),
        valueCents: moneyCents(method.value),
        liability: nullableText(method.liability),
        currency: nullableText(method.currency),
      };
    }),
    statusHistory: list(sale.orderStatusHistory).map((item) => {
      const status = record(item);
      return {
        value: nullableText(status.value),
        createdAt: flexibleText(status.createdAt),
      };
    }),
    billing: {
      saleBalanceCents: moneyCents(billing.saleBalance),
      entries: list(billing.billingEntries).map((item) => {
        const entryRecord = record(item);
        return {
          name: nullableText(entryRecord.name),
          valueCents: moneyCents(entryRecord.value),
        };
      }),
    },
  };
}

/**
 * Liquidacoes: o envelope traz `settlements[]`, cada um com `closingItems[]`
 * (doc publica) — ou entradas chatas. Os dois sao aceitos. Dados bancarios
 * NUNCA saem inteiros: so banco e os 4 ultimos digitos da conta.
 */
function parseSettlementEntries(entry: unknown): IfoodSettlementItem[] {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return [];
  const settlement = entry as Record<string, unknown>;
  const items = Array.isArray(settlement.closingItems)
    ? (settlement.closingItems as unknown[])
    : [settlement];
  // A JANELA DE APURACAO MORA NO SETTLEMENT, NAO NO ITEM (03/09/2026). A doc
  // publica `startDateCalculation`/`endDateCalculation` um nivel ACIMA do
  // closingItem; lidos no item (como estavam) os dois campos saiam sempre
  // null nos DOIS relatorios. Os nomes antigos ficam como ultimo recurso
  // porque um dialeto que os traga no item nao custa nada aceitar.
  const calculationStart = flexibleText(
    settlement.startDateCalculation ?? settlement.calculationStartDate,
  );
  const calculationEnd = flexibleText(
    settlement.endDateCalculation ?? settlement.calculationEndDate,
  );
  return items.flatMap((item) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return [];
    const closing = item as Record<string, unknown>;
    const account =
      closing.accountDetails && typeof closing.accountDetails === 'object'
        ? (closing.accountDetails as Record<string, unknown>)
        : null;
    const accountNumber = account
      ? flexibleText(account.account ?? account.accountNumber ?? account.number)
      : null;
    return [
      {
        id: flexibleText(closing.id),
        type: nullableText(closing.type),
        product: nullableText(closing.product),
        status: nullableText(closing.status),
        // ANTECIPACAO PRIMEIRO (03/09/2026). A API de Antecipação publica o
        // dinheiro em `anticipatedPaymentAmount`/`anticipatedPaymentDate` —
        // nomes que NAO existiam em nenhuma linha deste repositorio. O parser
        // lia so `amount ?? value` e `paymentDate ?? date` (os nomes da doc de
        // Settlement, corretos LA), entao numa loja com plano de antecipacao
        // contratado a tabela "Antecipações" mostrava Valor "—" e Pagamento
        // "—" em toda linha, e a taxa da antecipacao nao era lida. Os nomes
        // de Settlement seguem no fallback: e o MESMO envelope para os dois
        // relatorios.
        amountCents: moneyCents(
          closing.anticipatedPaymentAmount ?? closing.amount ?? closing.value,
        ),
        paymentDate: flexibleText(
          closing.anticipatedPaymentDate ?? closing.paymentDate ?? closing.date,
        ),
        account: account
          ? {
              bank: flexibleText(
                account.bank ?? account.bankName ?? account.bankCode,
              ),
              suffix: accountNumber ? accountNumber.slice(-4) : null,
            }
          : null,
        // ALLOWLIST, nunca o objeto cru: ate 22/08/2026 o item inteiro (menos
        // accountDetails) seguia em `raw` ate o navegador, e qualquer campo
        // novo do parceiro (documento, chave Pix, agencia fora de
        // accountDetails) iria junto sem ninguem decidir. So o que a tela usa
        // e o que a sonda provou inofensivo passa.
        // A JANELA e procurada NOS DOIS NIVEIS: a doc publica
        // `startDateCalculation`/`endDateCalculation` no envelope do
        // settlement, mas descreve os dois como parte do relatorio de
        // antecipacao sem fixar a altura. Ler so um nivel foi exatamente o
        // defeito anterior (lida no item, saia sempre null); ler os dois, com
        // o item vencendo por ser o mais especifico, nao custa nada e nao
        // pode errar.
        calculationStartDate:
          flexibleText(
            closing.startDateCalculation ?? closing.calculationStartDate,
          ) ?? calculationStart,
        calculationEndDate:
          flexibleText(
            closing.endDateCalculation ?? closing.calculationEndDate,
          ) ?? calculationEnd,
        // O CUSTO DA ANTECIPACAO, que a loja pagou e nunca viu na tela.
        // Liquidacao comum nao traz nenhum destes: sai null (ilegivel) e o
        // painel nem mostra as colunas.
        originalAmountCents: moneyCents(closing.originalPaymentAmount),
        feeCents: moneyCents(closing.feeAmount),
        feePercentage: finiteNumber(closing.feePercentage),
        originalPaymentDate: flexibleText(closing.originalPaymentDate),
      },
    ];
  });
}

/**
 * Campos de um item de liquidacao que podem sair para a tela. Exportado para
 * o spec provar que NADA alem disto atravessa o adapter.
 */
export const IFOOD_SETTLEMENT_ITEM_FIELDS = Object.freeze([
  'id',
  'type',
  'product',
  'status',
  'amountCents',
  'paymentDate',
  'account',
  'calculationStartDate',
  'calculationEndDate',
  'originalAmountCents',
  'feeCents',
  'feePercentage',
  'originalPaymentDate',
] as const);

/** Texto do provedor: vazio e ausencia, nao string vazia. */
function nullableText(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

/**
 * Os ids de loja que a CREDENCIAL declara como seus, lidos da resposta de
 * `GET /merchant/v1.0/merchants` (a mesma que o `testConnection` ja fazia
 * para contar).
 *
 * PURA e sem excecao: resposta que nao e lista, ou entrada sem `id` legivel,
 * simplesmente nao contribui id nenhum — quem chama trata a lista vazia como
 * "a credencial nao declara esta loja", que e a leitura conservadora.
 */
export function ownedMerchantIds(body: unknown): string[] {
  if (!Array.isArray(body)) return [];
  return body.flatMap((entry) => {
    const id = nullableText((entry as Record<string, unknown> | null)?.id);
    return id ? [id] : [];
  });
}

/**
 * Operacoes do CADASTRO do merchant, nos dois dialetos que a doc publica ja
 * mostrou: `{name, salesChannels[]}` e `{type, salesChannel}`. Shape NAO
 * confirmado por sonda; entrada sem nome legivel e descartada (uma operacao
 * "sem nome" na tela de homologacao nao diz nada a ninguem).
 */
function merchantOperations(raw: unknown): IfoodMerchantOperation[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((entry) => {
    // String crua ("DELIVERY") tambem e aceita: e o dialeto mais antigo.
    if (typeof entry === 'string') {
      const name = nullableText(entry);
      return name ? [{ name, salesChannels: [] }] : [];
    }
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return [];
    const operation = entry as Record<string, unknown>;
    const name = nullableText(operation.name) ?? nullableText(operation.type);
    if (!name) return [];
    const channels = Array.isArray(operation.salesChannels)
      ? operation.salesChannels
      : operation.salesChannel !== undefined
        ? [operation.salesChannel]
        : [];
    return [
      {
        name,
        ...merchantSalesChannels(channels),
      },
    ];
  });
}

/**
 * Endereco do cadastro: so o que veio. Todos os campos `null` = endereco
 * ausente (`null`), para a tela dizer "o iFood nao informou endereco" em vez
 * de renderizar uma linha de virgulas.
 */
function merchantAddress(raw: unknown): IfoodMerchantAddress | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const address = raw as Record<string, unknown>;
  const coordinate = (value: unknown): number | null => {
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    if (typeof value === 'string' && value.trim()) {
      const parsed = Number(value);
      return Number.isFinite(parsed) ? parsed : null;
    }
    return null;
  };
  const result: IfoodMerchantAddress = {
    street: nullableText(address.street) ?? nullableText(address.streetName),
    // `number` pode vir numerico na doc; a tela so exibe texto.
    number:
      nullableText(address.number) ??
      nullableText(address.streetNumber) ??
      (typeof address.number === 'number' ? String(address.number) : null),
    complement: nullableText(address.complement),
    neighborhood:
      nullableText(address.district) ?? nullableText(address.neighborhood),
    city: nullableText(address.city),
    state: nullableText(address.state),
    postalCode:
      nullableText(address.postalCode) ?? nullableText(address.zipCode),
    country: nullableText(address.country),
    latitude: coordinate(address.latitude),
    longitude: coordinate(address.longitude),
  };
  return Object.values(result).some((value) => value !== null) ? result : null;
}

/**
 * Carimbo do provedor -> ISO canonico (round-trip estrito) ou null.
 *
 * Ilegivel vira null em vez de lancar: um carimbo quebrado nao pode custar o
 * pedido inteiro — sem `sourceUpdatedAt` o registro continua materializavel,
 * so perde o desempate de ordenacao.
 */
function normalizeIsoTimestamp(value: string | null): string | null {
  if (!value) return null;
  const parsed = new Date(value);
  return Number.isFinite(parsed.getTime()) ? parsed.toISOString() : null;
}

/**
 * Campo de shape nao 100% garantido (ETAs do rastreio): aceita string ou
 * numero e devolve texto; qualquer outra coisa e ausencia. Tolerante de
 * proposito — o shape do tracking so esta parcialmente confirmado na doc.
 */
function flexibleText(value: unknown): string | null {
  if (typeof value === 'string') return value.trim() || null;
  if (typeof value === 'number' && Number.isFinite(value)) {
    return String(value);
  }
  return null;
}

/**
 * Instante de uma pausa (interruption) normalizado para ISO-8601 UTC.
 *
 * O parceiro devolve UTC **sem sufixo de fuso** ("2026-07-31T22:25:05.452").
 * Provado por sonda em 2026-07-31: a pausa criada com
 * `start=2026-07-31T22:25:05.452Z` voltou como `2026-07-31T22:25:05.452` com o
 * relogio local em 19:25 (BRT, UTC-3) — o texto e UTC, so falta o `Z`.
 *
 * Sem esta normalizacao, `new Date(end)` em JS interpreta a string nua como
 * horario LOCAL: no Brasil a pausa parece terminar 3 HORAS depois do que
 * termina. O estrago e duplo e ja observado: a tela mostra a janela 3h
 * adiantada, e o filtro "esta ativa?" mantem pausa vencida como ativa (as
 * sondas encerradas as 20:42 UTC ainda apareciam "ativas" as 22:27 UTC).
 * Normalizar aqui — na fronteira que fala com o parceiro — deixa todo
 * consumidor usar `new Date(x)` sem saber deste detalhe.
 *
 * String que JA traz fuso (`Z` ou `±HH:MM`) passa intacta: quem ja e explicito
 * nao e reinterpretado.
 */
function interruptionInstant(value: unknown): string | null {
  const text = flexibleText(value);
  if (!text) return null;
  // Data-hora nua (sem Z e sem ±HH:MM no fim) => UTC implicito, provado.
  if (/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(text)) {
    return `${text.replace(' ', 'T')}Z`;
  }
  return text;
}

/**
 * `message` do merchant/status: a API real devolve OBJETO
 * `{title, subtitle, description, priority}` (provado por sonda) e versoes da
 * doc mostram string pura — aceita os dois e devolve o texto do title.
 * Qualquer outro shape e ausencia, nunca um chute.
 */
function messageTitle(value: unknown): string | null {
  if (typeof value === 'string') return value.trim() || null;
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return nullableText((value as Record<string, unknown>).title);
  }
  return null;
}

/**
 * Valor decimal do financeiro como STRING, preservando o sinal.
 *
 * A API devolve `amount.value` como string ("-11.52"); se algum campo vier
 * numerico, vira string sem passar por arredondamento. Nunca converte para
 * centavos aqui: essa conversao pertence a quem concilia.
 */
function decimalString(value: unknown): string | null {
  if (typeof value === 'string') return value.trim() || null;
  if (typeof value === 'number' && Number.isFinite(value)) {
    return String(value);
  }
  return null;
}

/**
 * Corpo do assignDriver da logistica reversa.
 *
 * Regras provadas por sonda (2026-07-31): `workerPhone` precisa de 9-13
 * caracteres — telefone com mascara ("+55 (11) 9...") responde 400
 * InvalidParameter. Digitos puros resolvem o caso comum; se ainda assim sair
 * da faixa, a chamada vai e a reclamacao do parceiro volta descrita no
 * outcome (payload se corrige lendo a reclamacao, nunca truncando telefone).
 *
 * Exportado para o spec provar a normalizacao sem rede.
 */
export function assignDriverBody(payload: Record<string, unknown> | undefined) {
  const name =
    typeof payload?.workerName === 'string' && payload.workerName.trim()
      ? payload.workerName.trim().slice(0, 120)
      : // Generico e melhor que comando morto: o reporte e informativo (o
        // cliente ve quem entrega), nao financeiro.
        'Entregador da casa';
  const rawDigits =
    typeof payload?.workerPhone === 'string'
      ? payload.workerPhone.replace(/\D/g, '')
      : '';
  // O parceiro exige 9 a 13 digitos e responde 400 "Field 'workerPhone'"
  // para menos (visto no sandbox em 22/08 com um cadastro "123"). Telefone
  // fora da faixa sai do corpo em vez de derrubar o reporte inteiro: o nome
  // e o veiculo ainda chegam ao cliente. O cadastro do entregador valida a
  // faixa na entrada; isto aqui e a rede para dado antigo.
  const digits =
    rawDigits.length >= 9 && rawDigits.length <= 13 ? rawDigits : '';
  const vehicle =
    typeof payload?.workerVehicleType === 'string' &&
    payload.workerVehicleType.trim()
      ? payload.workerVehicleType.trim().toUpperCase()
      : 'MOTORCYCLE';
  return {
    workerName: name,
    ...(digits ? { workerPhone: digits } : {}),
    workerVehicleType: vehicle,
  };
}

/**
 * Preco do iFood (unidade monetaria) para centavos.
 *
 * `Math.round` e obrigatorio: `19.99 * 100` da `1998.9999...` em ponto
 * flutuante, e truncar produziria R$ 19,98 num item de R$ 19,99 — uma
 * divergencia de um centavo por item que so aparece no fechamento do caixa.
 *
 * Formato ausente ou nao numerico devolve 0 em vez de NaN: NaN contaminaria
 * toda comparacao de preco do plano de publicacao silenciosamente.
 */
export function monetaryToCents(price: unknown): number {
  const source =
    price && typeof price === 'object'
      ? (price as Record<string, unknown>).value
      : price;
  const parsed = Number(source);
  if (!Number.isFinite(parsed)) return 0;
  return Math.round(parsed * 100);
}

/** Numero utilizavel do provedor; `null` para ausente/NaN/infinito. */
function finiteNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim()) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

/**
 * `deliveryTime.min/max` do Shipping vem em SEGUNDOS (provado por sonda:
 * 1200/1800 na porta da loja, 3847/4447 a 10,5km). Converter aqui evita que
 * cada consumidor redescubra a unidade — e ler 1800 como minutos anunciaria
 * "entrega em 30 horas".
 */
function secondsToMinutes(value: unknown): number | null {
  const seconds = finiteNumber(value);
  if (seconds === null || seconds < 0) return null;
  return Math.round(seconds / 60);
}

/**
 * Instante para os filtros de data das avaliacoes.
 *
 * O parceiro EXIGE ISO com fuso: `2026-07-01` e `2026-07-01T00:00:00`
 * respondem 400 com corpo VAZIO — o pior erro possivel, porque nao explica
 * nada. Normalizar aqui transforma "400 mudo" em uma chamada que funciona.
 */
function reviewWindowInstant(value: unknown, field: string): string | null {
  const text = nullableText(value);
  if (!text) return null;
  const parsed = Date.parse(text);
  if (!Number.isFinite(parsed)) {
    throw new IntegrationAdapterError(
      'IFOOD_REVIEW_WINDOW_INVALID',
      `Filtro ${field} nao e uma data valida.`,
    );
  }
  return new Date(parsed).toISOString();
}

/**
 * O `code` que o provedor pos no corpo do erro, quando existe.
 *
 * Formatos conhecidos: `{code, message, details}` do Shipping,
 * `{ error: { code } }` do Catalog, `{ errorType }` do Review v2 e
 * `{ title }` do Spring. E o sinal que separa "Conflict" de "BadRequest"
 * quando o status HTTP sozinho nao conta (o iFood devolve 400 para os dois em
 * alguns endpoints).
 */
function providerErrorCode(body: unknown): string | null {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  const source = body as Record<string, unknown>;
  const nested =
    source.error && typeof source.error === 'object'
      ? (source.error as Record<string, unknown>)
      : null;
  return (
    nullableText(source.code) ??
    nullableText(nested?.code) ??
    nullableText(source.errorType) ??
    nullableText(nested?.errorType) ??
    nullableText(source.title) ??
    nullableText(nested?.title)
  );
}

/**
 * Recusa do Shipping que e ESTADO, nao erro.
 *
 * Fora de area (`DeliveryDistanceTooHigh`, `ServiceAreaMismatch`) e pedido em
 * estado que nao aceita entregador (`OrderStatusInvalid`,
 * `RequestDriverUnavailable`) sao respostas legitimas do parceiro — todos os
 * quatro codigos medidos por sonda. Lancar neles pintaria de vermelho uma
 * pergunta que foi respondida.
 */
function shippingUnavailableReason(body: unknown): {
  unavailable: true;
  reason: 'NO_COVERAGE' | 'ORDER_STATUS_INVALID';
  detail: string;
} | null {
  const code = providerErrorCode(body);
  if (!code) return null;
  if (code === 'DeliveryDistanceTooHigh' || code === 'ServiceAreaMismatch') {
    return {
      unavailable: true,
      reason: 'NO_COVERAGE',
      detail: describeProviderError(body),
    };
  }
  if (code === 'OrderStatusInvalid' || code === 'RequestDriverUnavailable') {
    return {
      unavailable: true,
      reason: 'ORDER_STATUS_INVALID',
      detail: describeProviderError(body),
    };
  }
  return null;
}

/** Anexa o status HTTP do parceiro ao erro (quem traduz para a tela usa). */
function withHttpStatus(
  error: IntegrationAdapterError,
  status: number,
): IntegrationAdapterError {
  error.httpStatus = status;
  return error;
}

/** Header sem depender de caixa nem de valor repetido. */
function headerValue(
  headers: Record<string, string | string[] | undefined> | undefined,
  name: string,
): string | null {
  if (!headers) return null;
  const wanted = name.toLowerCase();
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() !== wanted) continue;
    const first = Array.isArray(value) ? value[0] : value;
    return nullableText(first);
  }
  return null;
}

/** Objeto JSON (nao lista, nao primitivo) ou null. */
function plainObject(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/**
 * `replies[]{text, from, createdAt}` do contrato. Entrada sem texto e
 * descartada: uma "resposta" vazia na tela afirmaria que a loja disse algo.
 * `from` segue CRU (MERCHANT/CUSTOMER) — quem compara ignora a caixa.
 */
function parseReviewReplies(value: unknown): IfoodReviewReply[] {
  if (!Array.isArray(value)) return [];
  const replies: IfoodReviewReply[] = [];
  for (const item of value as unknown[]) {
    const reply = plainObject(item);
    if (!reply) continue;
    const text = nullableText(reply.text) ?? nullableText(reply.message);
    if (!text) continue;
    replies.push({
      text,
      from: nullableText(reply.from),
      createdAt: flexibleText(reply.createdAt),
    });
  }
  return replies;
}

/** `order{id, shortId, createdAt}`; objeto sem nenhum dos tres vira null. */
function parseReviewOrder(
  order: Record<string, unknown> | null,
): IfoodReviewOrderRef | null {
  if (!order) return null;
  const ref: IfoodReviewOrderRef = {
    id: flexibleText(order.id),
    // `shortId` e o numero que o cliente ve no app ("#1234"): pode vir
    // numerico, entao vira texto sem perder o zero a esquerda de uma string.
    shortId: flexibleText(order.shortId),
    createdAt: flexibleText(order.createdAt),
  };
  return ref.id || ref.shortId || ref.createdAt ? ref : null;
}

/** `questions[]{id, type, title, answers[]{id, title}}` do contrato. */
function parseReviewQuestions(value: unknown): IfoodReviewQuestion[] {
  if (!Array.isArray(value)) return [];
  const questions: IfoodReviewQuestion[] = [];
  for (const item of value as unknown[]) {
    const question = plainObject(item);
    if (!question) continue;
    const answers = Array.isArray(question.answers)
      ? (question.answers as unknown[])
          .map((answer) => plainObject(answer))
          .filter((answer): answer is Record<string, unknown> => !!answer)
          .map((answer) => ({
            id: flexibleText(answer.id),
            title: nullableText(answer.title),
          }))
      : [];
    questions.push({
      id: flexibleText(question.id),
      type: nullableText(question.type),
      title: nullableText(question.title),
      answers,
    });
  }
  return questions;
}

/**
 * Uma avaliacao crua do parceiro, lida com tolerancia.
 *
 * Os nomes do CONTRATO oficial (`status`, `visibility`, `version`,
 * `replies[]`, `order{id, shortId, createdAt}`, `questions[]`, `score`,
 * `comment`, `customerName`, `surveyId`) sao lidos primeiro. As variantes
 * antigas ficam como reserva porque a loja de teste tem ZERO avaliacoes e
 * nenhum nome foi visto em dado real (ver `IFOOD_REVIEW_ITEM_SHAPE`). O que
 * este parser NAO faz e inventar: campo nao reconhecido vira `null` (ou lista
 * vazia), e o objeto inteiro segue em `raw` para que a primeira avaliacao de
 * verdade sirva de evidencia.
 *
 * Entrada sem id e DESCARTADA: sem identificador nao ha como deduplicar por
 * `(connectionId, externalId)` nem como responder — guardar viraria uma
 * avaliacao fantasma que se duplica a cada sync.
 */
export function parseReview(entry: unknown): IfoodReview | null {
  const review = plainObject(entry);
  if (!review) return null;
  const id =
    nullableText(review.id) ??
    nullableText(review.reviewId) ??
    nullableText(review.uuid);
  if (!id) return null;

  const nested = (key: string) => plainObject(review[key]);
  const customer = nested('customer') ?? nested('consumer');
  const order = nested('order');
  const orderRef = parseReviewOrder(order);
  const replies = parseReviewReplies(review.replies);
  // A resposta da loja e a ULTIMA mensagem MERCHANT da conversa (a edicao
  // dentro dos 10 minutos chega como mensagem nova, na ordem do parceiro).
  const merchantReply =
    [...replies]
      .reverse()
      .find((reply) => reply.from?.toUpperCase() === 'MERCHANT') ?? null;
  const status = nullableText(review.status);
  const answerRaw = nested('answer') ?? nested('reply');
  const answerText =
    nullableText(answerRaw?.text) ??
    nullableText(answerRaw?.message) ??
    nullableText(review.answerText) ??
    nullableText(review.replyText) ??
    // Resposta como string pura no lugar do objeto.
    (typeof review.answer === 'string' ? nullableText(review.answer) : null) ??
    (typeof review.reply === 'string' ? nullableText(review.reply) : null);
  const answered =
    typeof review.answered === 'boolean'
      ? review.answered
      : typeof review.hasAnswer === 'boolean'
        ? review.hasAnswer
        : // Sem flag: mensagem MERCHANT, estado REPLIED ou o texto da
          // resposta sao a evidencia. Assumir "nao respondida" ofereceria
          // responder de novo por cima.
          merchantReply !== null ||
          status?.toUpperCase() === 'REPLIED' ||
          answerText !== null;
  const answer: IfoodReviewAnswer | null = merchantReply
    ? { text: merchantReply.text, createdAt: merchantReply.createdAt }
    : answerText
      ? {
          text: answerText,
          createdAt:
            flexibleText(answerRaw?.createdAt) ??
            flexibleText(answerRaw?.moment) ??
            flexibleText(review.answeredAt),
        }
      : null;

  return {
    id,
    rating:
      finiteNumber(review.score) ??
      finiteNumber(review.rating) ??
      finiteNumber(review.stars),
    comment:
      nullableText(review.comment) ??
      nullableText(review.text) ??
      nullableText(review.message) ??
      nullableText(review.description),
    customerName:
      nullableText(review.customerName) ??
      nullableText(customer?.name) ??
      nullableText(review.consumerName) ??
      nullableText(review.author),
    orderId:
      nullableText(review.orderId) ??
      orderRef?.id ??
      nullableText(review.orderUuid),
    createdAt:
      flexibleText(review.createdAt) ??
      flexibleText(review.publishedAt) ??
      flexibleText(review.moment) ??
      flexibleText(review.createdDate),
    answered,
    answer,
    surveyId:
      nullableText(review.surveyId) ?? nullableText(review.questionnaireId),
    status,
    visibility:
      typeof review.visibility === 'boolean'
        ? String(review.visibility)
        : flexibleText(review.visibility),
    version: flexibleText(review.version),
    replies,
    order: orderRef,
    questions: parseReviewQuestions(review.questions),
    raw: review,
  };
}

/**
 * Resumo das notas. O contrato oficial e `{totalReviewsCount,
 * validReviewsCount, score}`; a loja de teste ainda responde 404 `Summary not
 * found`, entao os nomes do contrato sao lidos primeiro e as variantes
 * antigas ficam como reserva.
 *
 * A distribuicao (fora do contrato) aceita as duas formas plausiveis — mapa
 * `{"5": 12}` e lista `[{score: 5, count: 12}]` — e vira `null` quando nao
 * reconhece. `null` aqui significa "nao sei", e a tela nao pode desenhar um
 * grafico zerado por cima disso: grafico zerado afirma que ninguem deu nota,
 * o que e outra coisa.
 */
export function parseReviewSummary(body: unknown): IfoodReviewSummary {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { average: null, count: null, validCount: null, distribution: null };
  }
  const source = body as Record<string, unknown>;
  const rawDistribution =
    source.distribution ?? source.scores ?? source.ratings ?? source.histogram;
  let distribution: Record<string, number> | null = null;
  if (
    rawDistribution &&
    typeof rawDistribution === 'object' &&
    !Array.isArray(rawDistribution)
  ) {
    const entries = Object.entries(rawDistribution as Record<string, unknown>)
      .map(([key, value]) => [key, finiteNumber(value)] as const)
      .filter((pair): pair is readonly [string, number] => pair[1] !== null);
    distribution = entries.length ? Object.fromEntries(entries) : null;
  } else if (Array.isArray(rawDistribution)) {
    const entries = (rawDistribution as unknown[])
      .map((item) => {
        if (!item || typeof item !== 'object') return null;
        const row = item as Record<string, unknown>;
        const key =
          nullableText(row.score) ??
          nullableText(row.rating) ??
          (finiteNumber(row.score) !== null
            ? String(finiteNumber(row.score))
            : null) ??
          (finiteNumber(row.rating) !== null
            ? String(finiteNumber(row.rating))
            : null);
        const count = finiteNumber(row.count) ?? finiteNumber(row.total);
        return key && count !== null ? ([key, count] as const) : null;
      })
      .filter((pair): pair is readonly [string, number] => pair !== null);
    distribution = entries.length ? Object.fromEntries(entries) : null;
  }
  return {
    average:
      finiteNumber(source.score) ??
      finiteNumber(source.average) ??
      finiteNumber(source.averageScore) ??
      finiteNumber(source.rating),
    count:
      finiteNumber(source.totalReviewsCount) ??
      finiteNumber(source.count) ??
      finiteNumber(source.total) ??
      finiteNumber(source.totalReviews) ??
      finiteNumber(source.reviewsCount),
    validCount: finiteNumber(source.validReviewsCount),
    distribution,
  };
}

/**
 * Entrada do nosso dominio -> corpo do `POST /shipping/v1.0/merchants/{m}/orders`.
 *
 * PURA e sem rede DE PROPOSITO: e aqui que o pedido pode ser recusado sem
 * nenhum efeito do outro lado. Depois desta funcao existe exatamente uma
 * chamada, e ela cria um pedido de verdade.
 *
 * REGRA DA FEATURE: campo sem reclamacao do parceiro nao entra. Cada linha do
 * corpo abaixo cita a reclamacao literal que a exigiu (indice completo em
 * `IFOOD_EXTERNAL_ORDER_EVIDENCE`).
 *
 * UNIDADE — a parte mais facil de errar. A entrada e em CENTAVOS INTEIROS
 * (moeda do nosso lado inteiro); o parceiro cobra UNIDADE MONETARIA COM
 * DECIMAIS. Duas provas independentes:
 * 1. `merchantFee: 1.5` desserializou (a reclamacao voltou sem falar de
 *    MerchantFee), enquanto `quantity: 1.5` NAO desserializou — ou seja,
 *    dinheiro e float e quantidade e inteiro. Centavo inteiro num campo float
 *    passaria na validacao e cobraria CEM VEZES o valor certo.
 * 2. Um pedido REAL do espelho da loja de teste devolve
 *    `{"unitPrice":5,"price":5,"totalPrice":5}` com `total.orderAmount: 27` —
 *    reais, nao centavos.
 *
 * DOIS CAMPOS DA ENTRADA NAO VIRAM CORPO, e isso e deliberado:
 * - `delivery.address.formatted`: a sonda testou `deliveryAddress.
 *   formattedAddress` e o parceiro IGNOROU a chave (o corpo desserializou e a
 *   reclamacao voltou identica). Ele remonta a linha a partir de
 *   `streetName`/`streetNumber`. Nao ha onde por, entao nao vai — enfiar a
 *   linha livre em `reference` (que e "ponto de referencia" nos pedidos reais)
 *   entregaria endereco duplicado ao entregador.
 * - `totalCents`: `total`, `delivery.orderAmount` e `delivery.deliveryFee`
 *   foram testados e IGNORADOS. O parceiro deriva o valor dos itens. O total
 *   continua na auditoria do core, que e onde ele tem dono.
 *
 * `payments` EXISTE (`Field Methods length must be 1.` -> `Method is a
 * required field`, `Field Value must be greater than 0.`) e NAO e
 * obrigatorio. Fica de fora: mandar um valor a cobrar que ninguem pediu
 * poderia fazer o entregador cobrar de novo um pedido ja pago.
 */
export function buildShippingExternalOrderPayload(
  input: ShippingExternalOrderInput,
): ShippingExternalOrderPayload {
  const missing: string[] = [];
  const require_ = <T>(value: T | null, field: string): T | null => {
    if (value === null) missing.push(field);
    return value;
  };

  const source = (input ?? {}) as Partial<ShippingExternalOrderInput>;
  const reference =
    source.reference ?? ({} as { deliveryOrderId?: string; code?: string });
  const customer =
    source.customer ?? ({} as ShippingExternalOrderInput['customer']);
  const phone =
    customer.phone ??
    ({} as { countryCode?: string; areaCode?: string; number?: string });
  const address =
    source.delivery?.address ??
    ({} as ShippingExternalOrderInput['delivery']['address']);

  // Semente do id de item. Precisa ser UUID porque o item herda o formato dele.
  const deliveryOrderId = require_(
    uuidText(reference.deliveryOrderId),
    'reference.deliveryOrderId',
  );
  // `QuoteID must be a valid UUID`: formato conferido AQUI porque um quoteId
  // torto so seria descoberto pelo 400 — e um 400 no registro ja e um pedido
  // que o operador viu falhar sem entender.
  const quoteId = require_(uuidText(source.quoteId), 'quoteId');
  const customerName = require_(nullableText(customer.name), 'customer.name');
  const phoneParts = require_(normalizePhoneParts(phone), 'customer.phone');

  const streetName = require_(
    nullableText(address.street),
    'delivery.address.street',
  );
  const streetNumber = require_(
    nullableText(address.number),
    'delivery.address.number',
  );
  // `Neighborhood is a required field` — o parceiro EXIGE bairro, e a entrega
  // daqui permite bairro nulo. Recusar local e a unica saida honesta: inventar
  // um bairro mandaria o entregador para a rua certa do bairro errado.
  const neighborhood = require_(
    nullableText(address.district),
    'delivery.address.district',
  );
  const city = require_(nullableText(address.city), 'delivery.address.city');
  const state = require_(nullableText(address.state), 'delivery.address.state');
  const postalCode = require_(
    digitsOnly(address.postalCode),
    'delivery.address.postalCode',
  );
  // `Field Country length must be 2.` — 'BRA' foi recusado com esse texto.
  const country = nullableText(address.country)?.toUpperCase() ?? 'BR';
  if (country.length !== 2) missing.push('delivery.address.country');

  const latitude = finiteNumber(address.latitude);
  const longitude = finiteNumber(address.longitude);
  // 0,0 e o Golfo da Guine e e o valor que sobra quando a entrega nasceu sem
  // geocodificacao (a coluna e Float NOT NULL). O parceiro ACEITA 0,0 — os
  // pedidos de teste dele mesmo vem assim — entao quem tem de barrar somos
  // nos: um entregador despachado para 0,0 e um entregador perdido.
  if (
    latitude === null ||
    longitude === null ||
    (latitude === 0 && longitude === 0)
  ) {
    missing.push('delivery.address.coordinates');
  }

  // `Field MerchantFee must be 0 or greater.` — 0 e legitimo (frete gratis),
  // negativo nao. Ausente tambem nao: null virando 0 diria "frete gratis".
  const merchantFeeCents = require_(
    nonNegativeCents(source.merchantFeeCents),
    'merchantFeeCents',
  );

  const rawItems = Array.isArray(source.items) ? source.items : [];
  // `Field Items min length is 1.`
  if (rawItems.length === 0) missing.push('items');
  const items = rawItems.map((entry, index) => {
    const item = entry ?? {};
    const name = require_(nullableText(item.name), `items[${index}].name`);
    // `Quantity is a required field` veio de `quantity: 0` (zero e ausencia
    // para o parceiro) e `Field Quantity must be greater than 0.` de `-1`.
    // Fracao NAO passa: `quantity: 1.5` nao desserializou.
    const quantity = require_(
      positiveInteger(item.quantity),
      `items[${index}].quantity`,
    );
    const unitPriceCents = require_(
      nonNegativeCents(item.unitPriceCents),
      `items[${index}].unitPriceCents`,
    );
    const lineCents = nonNegativeCents(item.totalCents);
    // `ID must be a valid UUID`. A entrega daqui guarda os itens como
    // `[{name, qty}]` — sem id. Derivar do (deliveryOrderId, indice) mantem o
    // corpo IDENTICO numa retentativa; `randomUUID()` faria a segunda
    // tentativa parecer outro pedido para quem estivesse conferindo.
    const id =
      uuidText(item.id) ??
      (deliveryOrderId
        ? derivedUuid(`${deliveryOrderId}:item:${index}`)
        : null);
    return {
      id,
      name,
      quantity,
      // `Field UnitPrice must be 0 or greater.`
      unitPrice: unitPriceCents === null ? null : centsToAmount(unitPriceCents),
      // `Field TotalPrice must be 0 or greater.` Sem total da linha, o produto
      // unitario x quantidade — que e o que os pedidos reais do parceiro
      // mostram para item sem opcionais.
      totalPrice:
        lineCents !== null
          ? centsToAmount(lineCents)
          : unitPriceCents !== null && quantity !== null
            ? centsToAmount(unitPriceCents * quantity)
            : null,
      // `Unmarshal type error: ... field=items.externalCode` — existe, e string
      // e e opcional. So vai quando a casa tem SKU.
      externalCode: nullableText(item.externalCode),
    };
  });

  if (missing.length > 0) {
    // ANTES da rede, com a lista dos campos. "Pedido incompleto" sozinho faria
    // o dono adivinhar qual dos treze campos o parceiro quer.
    throw new IntegrationAdapterError(
      'SHIPPING_EXTERNAL_ORDER_INCOMPLETE',
      `Faltam dados obrigatorios para registrar o pedido no parceiro: ${missing.join(', ')}.`,
    );
  }

  const complement = nullableText(address.complement);
  const displayId = shortDisplayId(reference.code);
  return {
    // `Unmarshal type error: ... field=displayId` (existe, e string, e
    // opcional) + `Field DisplayID max length is 4` (o nosso "#D-1042" inteiro
    // foi recusado por tamanho). Vai encurtado — ver `shortDisplayId`.
    ...(displayId ? { displayId } : {}),
    delivery: {
      quoteId,
      merchantFee: centsToAmount(merchantFeeCents!),
      deliveryAddress: {
        coordinates: { latitude, longitude },
        postalCode,
        streetName,
        streetNumber,
        neighborhood,
        ...(complement ? { complement } : {}),
        city,
        state,
        country,
      },
    },
    customer: {
      name: customerName,
      phone: phoneParts,
    },
    items: items.map((item) => ({
      id: item.id,
      name: item.name,
      quantity: item.quantity,
      unitPrice: item.unitPrice,
      totalPrice: item.totalPrice,
      ...(item.externalCode ? { externalCode: item.externalCode } : {}),
    })),
  };
}

/**
 * Centavos inteiros -> unidade monetaria com no maximo 2 casas.
 *
 * O `toFixed(2)` nao e enfeite: `1_000_000_001 / 100` em ponto flutuante e
 * `10000000.01` mas `2_00 / 100 * 3` ja vira `6.000000000000001`, e um corpo
 * JSON com dizima seria recusado ou cobrado a mais no centavo.
 */
function centsToAmount(cents: number): number {
  return Number((Math.round(cents) / 100).toFixed(2));
}

/** Centavos inteiros >= 0. Negativo e ilegivel viram `null`, NUNCA 0. */
function nonNegativeCents(value: unknown): number | null {
  const parsed = finiteNumber(value);
  if (parsed === null) return null;
  const rounded = Math.round(parsed);
  return rounded >= 0 ? rounded : null;
}

/** Quantidade: inteiro > 0 (fracao nao desserializa do lado do parceiro). */
function positiveInteger(value: unknown): number | null {
  const parsed = finiteNumber(value);
  if (parsed === null || !Number.isInteger(parsed) || parsed <= 0) return null;
  return parsed;
}

/** So digitos; vazio vira ausencia. */
function digitsOnly(value: unknown): string | null {
  const digits = (typeof value === 'string' ? value : '').replace(/\D+/g, '');
  return digits || null;
}

/**
 * Codigo da entrega ("#D-1042") -> `displayId` de no maximo 4 caracteres.
 *
 * O limite saiu de uma reclamacao literal do parceiro na sonda de verificacao:
 * `Field DisplayID max length is 4`. O campo e OPCIONAL, entao caber era
 * negociavel — o que nao era e mandar o codigo inteiro e ver o registro do
 * pedido morrer por causa de um enfeite.
 *
 * Fica com o FIM e nao com o comeco porque o comeco e prefixo constante
 * ("#D-") e o fim e o numero que muda: "#D-1042" -> "1042". Cortar pela
 * frente daria "D104" em toda entrega, que nao distingue nada.
 * Sem alfanumerico nenhum, devolve `null` e a chave nao entra no corpo.
 */
function shortDisplayId(value: unknown): string | null {
  const text = nullableText(value);
  if (!text) return null;
  const compact = text.replace(/[^0-9A-Za-z]+/g, '');
  return compact ? compact.slice(-4) : null;
}

/** Texto que e um UUID; qualquer outra coisa e ausencia. */
function uuidText(value: unknown): string | null {
  const text = nullableText(value);
  if (!text) return null;
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
    text,
  )
    ? text.toLowerCase()
    : null;
}

/**
 * UUID DERIVADO (nao sorteado) de um texto.
 *
 * Os bits de versao (4) e variante (RFC 4122) sao ajustados porque o
 * validador do parceiro pode ser o estrito (`uuid4`), e o texto continua
 * valido para o frouxo (`uuid`). O valor NAO e aleatorio: e SHA-256 do texto,
 * entao o mesmo item da mesma entrega produz sempre o mesmo id e uma
 * retentativa manda o corpo identico.
 */
function derivedUuid(seed: string): string {
  const bytes = createHash('sha256').update(seed).digest().subarray(0, 16);
  const buffer = Buffer.from(bytes);
  buffer[6] = (buffer[6] & 0x0f) | 0x40;
  buffer[8] = (buffer[8] & 0x3f) | 0x80;
  const hex = buffer.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/**
 * Telefone -> `{countryCode, areaCode, number}` so com digitos.
 *
 * O parceiro cobra as tres partes SEPARADAS (`CountryCode`, `AreaCode`,
 * `Number` sao tres reclamacoes distintas) e recusa mascara: `(11) 99999-9999`
 * respondeu `Number must be a valid numeric value`, enquanto `11999999999`
 * passou.
 *
 * A funcao aceita o telefone ja repartido (como o core manda) e tambem o
 * numero corrido, porque uma funcao exportada nao pode confiar em quem chama.
 * `countryCode` ausente vira `55`: a integracao inteira e brasileira (CEP de 8
 * digitos, UF, DDD) e o parceiro exige um valor numerico ali — deixar em
 * branco seria trocar um dado obvio por um 400.
 */
function normalizePhoneParts(source: {
  countryCode?: string;
  areaCode?: string;
  number?: string;
}): { countryCode: string; areaCode: string; number: string } | null {
  const countryCode = digitsOnly(source?.countryCode) ?? '55';
  let areaCode = digitsOnly(source?.areaCode);
  let number = digitsOnly(source?.number);
  if (!number) return null;
  if (!areaCode) {
    // Numero corrido: o DDI so sai quando o que sobra ainda tem tamanho de
    // telefone — um fixo de 10 digitos com DDD 55 (Rio Grande do Sul) nao pode
    // perder o proprio DDD.
    if (number.length > 11 && number.startsWith('55')) number = number.slice(2);
    if (number.length !== 10 && number.length !== 11) return null;
    areaCode = number.slice(0, 2);
    number = number.slice(2);
  }
  if (!areaCode || !number) return null;
  return { countryCode, areaCode, number };
}

/**
 * HMAC SHA256 do corpo CRU comparado em tempo constante.
 *
 * PURO de proposito: o spec prova a verificacao com um vetor gerado
 * localmente, sem rede e sem nenhum segredo real. O `clientSecret` entra por
 * parametro e nao e logado, comparado por igualdade direta nem devolvido.
 *
 * O `createHash` dos dois lados antes do `timingSafeEqual` existe para que os
 * buffers tenham SEMPRE o mesmo tamanho: `timingSafeEqual` LANCA com
 * comprimentos diferentes, e tratar essa excecao com um `return false`
 * precoce reintroduziria justamente o vazamento de tempo que ele evita.
 */
export function ifoodWebhookSignatureMatches(
  rawBody: string | Buffer | Uint8Array,
  signature: string | null | undefined,
  clientSecret: string,
): boolean {
  const provided = typeof signature === 'string' ? signature.trim() : '';
  if (!provided || !clientSecret) return false;
  const body = Buffer.isBuffer(rawBody)
    ? rawBody
    : typeof rawBody === 'string'
      ? Buffer.from(rawBody, 'utf8')
      : Buffer.from(rawBody);
  const digest = createHmac('sha256', clientSecret).update(body).digest();
  // Formato do header nao confirmado por sonda (webhook exige URL publica e
  // allowlist de IP): hex e base64 sao aceitos.
  //
  // A caixa e normalizada SO no hex, onde ela nao carrega informacao. Baixar
  // a caixa do base64 tambem aceitaria assinaturas que so diferem em
  // maiusculas/minusculas — entropia jogada fora de graca num campo cuja
  // unica funcao e ser dificil de adivinhar.
  const candidates: Array<[string, string]> = [
    [digest.toString('hex'), provided.toLowerCase()],
    [digest.toString('base64'), provided],
  ];
  let matched = false;
  for (const [expected, actual] of candidates) {
    // O sha256 dos dois lados garante buffers de tamanho FIXO: o
    // `timingSafeEqual` LANCA com comprimentos diferentes, e tratar isso com
    // um `return false` precoce devolveria o vazamento de tempo que ele evita.
    const left = createHash('sha256').update(expected).digest();
    const right = createHash('sha256').update(actual).digest();
    // Sem `break`: o laco roda os dois formatos sempre, para que acerto e
    // erro custem o mesmo tempo.
    matched = timingSafeEqual(left, right) || matched;
  }
  return matched;
}

/**
 * Resume a reclamacao do provedor numa linha para o diario de comandos.
 *
 * Achatado de proposito: o diario guarda uma string, e um JSON inteiro ali
 * viraria uma parede que ninguem le. O que importa e QUAL campo o provedor
 * recusou.
 *
 * Limitado em tamanho porque o corpo de erro nao e confiavel — um provedor
 * devolvendo HTML de proxy encheria a coluna com pagina de erro.
 */
export function describeProviderError(body: unknown): string {
  if (!body || typeof body !== 'object') {
    return String(body ?? 'sem corpo').slice(0, 200);
  }
  const error = (body as Record<string, unknown>).error;
  const source = (error && typeof error === 'object' ? error : body) as Record<
    string,
    unknown
  >;

  // `errorMessage` e a forma do modulo Review v2 (`{status, errorType,
  // errorMessage, path}`) e `detail` a do Spring (`{title, detail}`): sem
  // estes dois fallbacks, um 400 explicadissimo do parceiro chegava ao
  // operador como "erro sem mensagem".
  const message =
    typeof source.message === 'string'
      ? source.message
      : typeof source.errorMessage === 'string'
        ? source.errorMessage
        : typeof source.detail === 'string'
          ? source.detail
          : 'erro sem mensagem';
  const details = Array.isArray(source.details)
    ? (source.details as unknown[])
        .map((detail) =>
          // O Shipping manda `details` como lista de STRINGS ("Field
          // 'Latitude' is required."); o Catalog manda objetos com
          // `field`/`message`. Ler so o objeto jogava fora exatamente o
          // campo recusado, que e o que resolve o problema.
          typeof detail === 'string'
            ? detail
            : detail && typeof detail === 'object'
              ? [
                  (detail as Record<string, unknown>).field,
                  (detail as Record<string, unknown>).message,
                ]
                  .filter(Boolean)
                  .join(' ')
              : '',
        )
        .filter(Boolean)
        .join('; ')
    : '';
  return `${message}${details ? ` (${details})` : ''}`.slice(0, 400);
}

/**
 * Recusa 4xx do catalogo num formato que a tela sabe traduzir.
 *
 * `CommandOutcome` so carrega uma string, entao a classe (CONFLICT / NOT_FOUND
 * / VALIDATION / REJECTED) viaja dentro dela, no formato de
 * `formatPartnerRejection` — o servico de publicacao a recupera com
 * `parsePartnerRejection` e o operador le "conflito no parceiro" em vez de
 * `FullItemDto is not valid`. O motivo original continua no fim da string.
 */
export function describePartnerRejection(status: number, body: unknown) {
  const detail = describeProviderError(body);
  return formatPartnerRejection(
    status,
    classifyPartnerRejection({
      status,
      code: providerErrorCode(body),
      message: detail,
    }),
    detail,
  );
}

/** Review also returns a plain `error` string rather than `message`. */
export function describeReviewError(body: unknown): string {
  if (body && typeof body === 'object' && !Array.isArray(body)) {
    const source = body as Record<string, unknown>;
    if (
      typeof source.error === 'string' &&
      !source.message &&
      !source.errorMessage &&
      !source.detail
    ) {
      return source.error.trim().slice(0, 400) || 'erro sem mensagem';
    }
  }
  return describeProviderError(body);
}

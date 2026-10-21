/**
 * PORTA DA API DE ORDERS — a maquininha COM TELA (Point Smart 1/2, Pro 2/3).
 *
 * Irma de `point-terminal.port.ts`, que continua servindo o trilho legado
 * (`payment-intents`). As duas convivem: a escolha e por aparelho
 * (`PaymentTerminal.apiVersion`), e o legado nao muda uma linha por causa desta.
 * A Point Mini nao passa por aqui: ela nao recebe valor de sistema nenhum e e
 * vinculada depois, pelo pagamento (`card-machine-payments.service.ts`).
 *
 * O que muda da porta legada, e por que cada coisa e TIPO aqui:
 *
 * 1. O VALOR VAI EM REAIS, COMO TEXTO. `CreatePointOrder.amountCents` continua
 *    em centavos (a unidade da casa inteira); quem converte e o adapter, por
 *    `point-orders.money.ts`, e so ali.
 *
 * 2. O RETRATO E O DO PROVEDOR. `PointOrderSnapshot.status` e o vocabulario da
 *    order, sem traducao para o vocabulario antigo; quem decide a fase da
 *    cobranca e `terminal-charge-machine.ts`. Estado fora do mapa nao vira
 *    "desconhecido": derruba a leitura como `TRANSIENT`.
 *
 * 3. CANCELAR E ESTORNAR TEM DESFECHOS, NAO BOOLEANOS. O 202 do cancelamento em
 *    `at_terminal` NAO e cancelado (so o aviso ou a consulta dizem), e o 425 do
 *    estorno NAO e recusa (e "ainda nao"). Cada um tem valor proprio.
 *
 * 4. TODO ERRO DO PROVEDOR TEM UM DOS DEZ `kind` (secao 6.12 da especificacao).
 *    Nenhum erro de rede, de corpo ou de HTTP escapa cru do adapter, e
 *    `traduzErroDaMaquininha` leva qualquer um deles a `{ status, code, reason }`
 *    sem 500. O corpo do provedor nunca e ecoado: so o codigo sanitizado.
 *
 * Comentario sem acento de proposito (catraca de i18n).
 */

import { IntegrationAdapterError } from '../integrations/contracts/integration-adapter';
import type { CardMachinePayment } from './mercadopago-card-machine.client';
import type { PixOnlineEnvironment } from './pix-online-provider.port';
import {
  PointTerminalUnavailableError,
  type PointScope,
  type PointUnavailableReason,
} from './point-terminal.port';

/**
 * Os estados da order, como a referencia os nomeia. Sem balde de "outros": um
 * estado novo do provedor derruba a leitura em vez de cair numa espera eterna
 * ou numa recusa inventada.
 */
export const POINT_ORDER_STATUSES = Object.freeze([
  'created',
  'at_terminal',
  'processed',
  'failed',
  'canceled',
  'expired',
  'action_required',
  'refunded',
] as const);

export type PointOrderStatus = (typeof POINT_ORDER_STATUSES)[number];

export type PointOrderSnapshot = {
  /** `ORD` + 26 na documentacao. O adapter nao recusa outro comprimento. */
  orderId: string;
  status: PointOrderStatus;
  /** `status_detail` da ORDER (`check_on_terminal` no `action_required`). */
  statusDetail: string | null;
  /** `data.version` do aviso (inferencia: so o aviso traz; o GET nao). */
  version: number | null;
  /** O nosso id da cobranca, devolvido pelo provedor. */
  externalReference: string;
  /** `config.point.terminal_id`; o aviso nao traz `config`. */
  terminalId: string | null;
  /** `created_date` normalizado para ISO com milissegundos. */
  createdAt: string | null;
  /**
   * `created_date + expiration_time`. A order nao traz o instante do
   * vencimento; ele e derivado dos dois campos que ela traz. Nulo quando um
   * deles falta ou e ilegivel.
   */
  expiresAt: string | null;
  payment: {
    /** `PAY...`: o id da TRANSACAO da order, nao o do `/v1/payments`. */
    transactionId: string;
    /**
     * O id numerico do `/v1/payments` (`reference_id` no GET, `reference.id`
     * no aviso). E ele que vai para `providerChargeId`: liquidacao, estorno,
     * chargeback e D+1 dependem do numero, nao do `PAY...`.
     */
    referenceId: string | null;
    amountCents: number;
    paidCents: number | null;
    refundedCents: number | null;
    /** `processed`, `failed`, `canceled`... o estado da transacao. */
    status: string | null;
    /**
     * O MOTIVO mora aqui, e nao na order: `rejected_by_issuer`,
     * `canceled_on_terminal`, `cancellation_requested`, `accredited`.
     */
    statusDetail: string | null;
    /** `visa`, `debmaster`... */
    methodId: string | null;
    /** `debit_card`, `credit_card`, `prepaid_card`, `voucher_card`, `qr`... */
    methodType: string | null;
    installments: number | null;
    /** So os ultimos quatro; o comeco do cartao nunca e lido. */
    last4: string | null;
  } | null;
};

/**
 * O desfecho do cancelamento:
 *  - `CANCELED`: 200 cujo corpo e a MESMA order em `canceled` (estava
 *    `created` e morreu na hora). Um 2xx com outro estado ou corpo ilegivel e
 *    `UNKNOWN`;
 *  - `CANCEL_REQUESTED`: 202, a order continua `at_terminal` e so o aviso ou a
 *    consulta dizem se cancelou (o aparelho pode priorizar o pagamento);
 *  - `CANCEL_ON_DEVICE`: 409 `cannot_cancel_order`, aparelho sem cancelamento
 *    remoto (Pro) ou order fora de `created`/`at_terminal`: a tela vira
 *    instrucao e a consulta resolve;
 *  - `ALREADY_FINAL`: 409 `order_already_canceled`;
 *  - `UNKNOWN`: sem resposta legivel. A linha fica aberta e a consulta resolve.
 */
export type PointCancelOutcome =
  | 'CANCELED'
  | 'CANCEL_REQUESTED'
  | 'CANCEL_ON_DEVICE'
  | 'ALREADY_FINAL'
  | 'UNKNOWN';

/**
 * O desfecho do estorno total pela order:
 *  - `REFUND_REQUESTED`: 201, o desfecho chega pelo aviso `order.refunded`;
 *  - `NOT_YET_ENABLED`: 425 (ou 409 `movement_operations_pending`): ainda nao;
 *  - `INSUFFICIENT_BALANCE`: 428, falta saldo na conta do lojista;
 *  - `PERIOD_EXCEEDED`: 409 `refund_period_exceeded` (cartao: 90 dias);
 *  - `IN_PROGRESS`: 409 `refund_in_progress`;
 *  - `ALREADY_REFUNDED`: 409 `order_already_refunded`;
 *  - `UNKNOWN`: sem resposta legivel. Repetir com a MESMA chave e seguro.
 */
export type PointRefundOutcome =
  | 'REFUND_REQUESTED'
  | 'NOT_YET_ENABLED'
  | 'INSUFFICIENT_BALANCE'
  | 'PERIOD_EXCEEDED'
  | 'IN_PROGRESS'
  | 'ALREADY_REFUNDED'
  | 'UNKNOWN';

/**
 * O tipo que a order pre-escolhe na maquininha (`default_type`):
 *  - `debit` e `credit`: o tipo vai no corpo e o aparelho pula a escolha. E a
 *    cobranca NA MAO (Mesa, Conta, Vender), onde quem cobra ja escolheu na tela;
 *  - `any`: SEM `default_type`, e o cliente escolhe na propria maquininha
 *    (debito, credito, Pix, vale). So a cobranca da FILA, e so com a D-20 (ate
 *    la a fila manda `debit`). Parcela sempre 1: as parcelas, se houver, o
 *    cliente escolhe no aparelho. Quem lanca le o tipo REAL do pagamento
 *    (`payment.methodType`, S60), nunca este campo.
 */
export type PointOrderKind = 'debit' | 'credit' | 'any';

/**
 * A familia do aparelho decide dois recursos: parcela pre-escolhida so na Pro
 * 2/3, cancelamento remoto em `at_terminal` so na Smart 1/2. Nulo = nao sei, e
 * nao sei nunca liga recurso nenhum.
 */
export type PointTerminalFamily = 'SMART' | 'PRO';

/**
 * O ALVO DA COBRANCA, como aparece no extrato do lojista. Tipo FECHADO, e nao
 * texto: o rotulo que a tela mostra para uma parte de conta dividida e o NOME
 * da pessoa ("Cobrar proxima - Joao"), e nome de pagador nao vai para o
 * provedor (secao 6.1: `description` sem PII).
 *  - `TABLE`: `RestaurantTable.code` ("12", "A3"). O adapter so escreve o codigo
 *    quando ele tem cara de codigo de mesa (curto, com algum digito, sem
 *    espaco); fora disso sai so "Mesa", e um apelido torto nunca chega ao
 *    extrato;
 *  - `BILL`: conta sem mesa (balcao, Vender, entrega). Sai "Conta" com os seis
 *    primeiros caracteres do id da conta, que nao dizem nada de ninguem.
 * Parte de conta dividida usa o alvo da conta: QUEM paga a parte nunca entra.
 */
export type PointOrderTarget =
  { kind: 'TABLE'; code: string } | { kind: 'BILL'; billId: string };

/**
 * O pedido de criar a order.
 *
 * TODAS AS ENTRADAS SAO CONGELADAS NA RESERVA. O corpo e canonico: a repeticao
 * do POST dentro da janela de 90 s (resposta perdida, S26) so acha a order ja
 * criada se o corpo for o MESMO byte a byte; com qualquer diferenca o provedor
 * responde `409 idempotency_key_already_used`, a transicao 10 fecha a linha
 * como NOT_SENT:REJECTED e a order fica viva no aparelho sem vigia. Por isso
 * quem chama (PK-07) monta este objeto UMA vez, na reserva (RESERVED), e a cada
 * repeticao rele os mesmos valores da linha da cobranca, e NUNCA da
 * configuracao viva: o nome da filial, o codigo da mesa, `printOnTerminal` e
 * `family` (os dois ultimos mudam pelo PATCH de Configuracoes) podem mudar no
 * meio da janela.
 */
export interface CreatePointOrder {
  /** O id da `PaymentCharge`: vira `external_reference` E `X-Idempotency-Key`. */
  chargeId: string;
  /** CENTAVOS. O adapter converte para reais em texto. */
  amountCents: number;
  kind: PointOrderKind;
  /** Debito e `any` exigem 1; credito de 1 a 12. */
  installments: number;
  /**
   * `expiration_time` da order: duracao ISO 8601 de `PT30S` a `PT3H`, sem zero
   * a esquerda nem componente zerado ("PT15M", "PT1H30M"). Omitido = o prazo
   * da cobranca na mao, `POINT_ORDER_EXPIRATION` (`PT5M`); a fila manda `PT15M`
   * (D-23: o garcom ainda anda ate a mesa). Entra no corpo canonico, entao e
   * congelado na reserva como o resto: omitir numa tentativa e mandar `PT5M`
   * na outra da o mesmo corpo, mas trocar de prazo no meio da janela nao.
   */
  expiration?: string;
  /** `TIPO__SERIAL`, exatamente como a listagem de terminais devolve. */
  deviceId: string;
  family: PointTerminalFamily | null;
  /** `PaymentTerminal.printOnTerminal`: via do vendedor ou nenhuma. */
  printOnTerminal: boolean;
  /** Frozen integrator identity; null explicitly omits integration_data.
   * Undefined is only for legacy callers, never proof of an identical retry. */
  platformId?: string | null;
  /**
   * O que aparece no extrato do lojista: o adapter monta "MaWall <filial>
   * <mesa ou conta>". `branch` e o nome da filial (o nome do negocio, que ja e
   * publico); o alvo e `PointOrderTarget`, fechado, e por isso nome de cliente
   * nao tem onde entrar.
   */
  description: { branch: string; target: PointOrderTarget };
}

/** O modo do aparelho. `UNDEFINED` e o que a listagem diz de quem nunca foi configurado. */
export type PointOperatingMode = 'PDV' | 'STANDALONE' | 'UNDEFINED';

export type PointTerminalRow = {
  /** `TIPO__SERIAL`. */
  id: string;
  posId: string | null;
  storeId: string | null;
  externalPosId: string | null;
  /** Modo fora do vocabulario vira `UNDEFINED`: nunca e lido como PDV. */
  operatingMode: PointOperatingMode;
};

/** Loja do Mercado Pago (uma por filial), exigida para criar o caixa. */
export interface EnsureStore {
  /** Id nosso, ate 60 caracteres. */
  externalId: string;
  name: string;
  location: {
    streetName: string;
    streetNumber: string;
    cityName: string;
    stateName: string;
    latitude: number;
    longitude: number;
    reference?: string;
  };
}

/** Caixa do Mercado Pago (um por aparelho em PDV). */
export interface EnsurePos {
  storeId: string;
  /** Alfanumerico, ate 40, unico por conta. */
  externalId: string;
  /** Ate 45 caracteres. */
  name: string;
}

/**
 * Um pagamento achado pela busca do `/v1/payments`. E o MESMO retrato que a
 * Mini usa: o crivo (conta, `live_mode`, moeda, valor, janela) e um so.
 */
export type PointPaymentHit = CardMachinePayment;

/** O que o simulador aceita em `POST /v1/orders/{id}/events` (so credencial de teste). */
export interface PointSimulatedEvent {
  status:
    | 'processed'
    | 'failed'
    | 'canceled'
    | 'expired'
    | 'refunded'
    | 'action_required';
  paymentMethodType?: 'debit_card' | 'credit_card' | 'qr' | 'voucher_card';
  /** So com credito. */
  installments?: number;
  /** So com `processed` ou `failed`. */
  paymentMethodId?: string;
  /** `accredited` ou um motivo de falha. */
  statusDetail?: string;
}

/**
 * OS DEZ TIPOS DE ERRO (secao 6.12). Cada um tem uma saida diferente na tela, e
 * por isso nenhum deles e "outros":
 *  - `BUSY_EXTERNAL`: 409 `already_queued_order_for_terminal` — o aparelho ja
 *    tem uma order (nossa ou de outro sistema) esperando;
 *  - `OTHER_OWNER`: 403 `forbidden_checking_terminal_owner`, ou 403 sem codigo
 *    legivel ao CRIAR — o aparelho nao e desta conta;
 *  - `REVOKED`: 401 (e o `422 unprocessable_entity` do caixa) — o vinculo da
 *    conta caiu; refazer o vinculo resolve;
 *  - `MIN_AMOUNT`: 400 `minimum_amount_not_met` — abaixo do minimo do plano;
 *  - `INSTALLMENTS`: os cinco codigos de parcelamento mal configurado;
 *  - `REJECTED`: 400 de corpo, 403 fora da criacao, 409 e 422 sem codigo
 *    conhecido — so acontece com defeito nosso ou configuracao que a tela nao
 *    conserta;
 *  - `IDEMPOTENCY_CONFLICT`: a mesma chave com outro corpo — defeito no corpo
 *    canonico. DOIS CASOS que nao se confundem: o `409
 *    idempotency_key_already_used` (sem order: a transicao 10, NOT_SENT) e o
 *    eco errado de um 2xx (`origin = ECHO_MISMATCH`, com `order` preenchido: a
 *    order EXISTE e esta viva no aparelho, e NUNCA e NOT_SENT; ver
 *    `orderVivaDoEco`);
 *  - `NOT_FOUND`: 404 — order, transacao ou loja inexistente nesta conta;
 *  - `CANNOT_CANCEL`: 409 `cannot_cancel_order`;
 *  - `TRANSIENT`: 5xx, `500 idempotency_validation_failed`, 429, transporte,
 *    corpo ilegivel, estado fora do mapa. O efeito do outro lado e
 *    desconhecido; repetir com a MESMA chave e o caminho.
 */
export const POINT_ORDER_ERROR_KINDS = Object.freeze([
  'BUSY_EXTERNAL',
  'OTHER_OWNER',
  'REVOKED',
  'MIN_AMOUNT',
  'INSTALLMENTS',
  'REJECTED',
  'IDEMPOTENCY_CONFLICT',
  'NOT_FOUND',
  'CANNOT_CANCEL',
  'TRANSIENT',
] as const);

export type PointOrderErrorKind = (typeof POINT_ORDER_ERROR_KINDS)[number];

/**
 * Por que o adapter chegou ao `kind` quando a causa nao foi um status HTTP:
 *  - `TRANSPORT`: a rede falhou (prazo, conexao, disjuntor);
 *  - `MALFORMED`: resposta 2xx fora do contrato;
 *  - `UNKNOWN_STATE`: estado de order fora de `POINT_ORDER_STATUSES`;
 *  - `ECHO_MISMATCH`: a criacao respondeu 2xx (a order EXISTE no provedor) e o
 *    eco nao bate com o pedido (referencia, valor ou aparelho). Vem sempre com
 *    `order`: e o unico jeito de alguem cancelar a order viva;
 *  - `PREFLIGHT`: recusado antes da rede (entrada invalida, simulador em
 *    producao).
 */
export type PointOrderErrorOrigin =
  'TRANSPORT' | 'MALFORMED' | 'UNKNOWN_STATE' | 'ECHO_MISMATCH' | 'PREFLIGHT';

export type PointOrderErrorDetail = {
  /** Status HTTP da resposta, quando houve resposta. */
  httpStatus?: number | null;
  /** Codigo do provedor ja sanitizado (`[a-z0-9_]`), nunca a mensagem. */
  providerCode?: string | null;
  origin?: PointOrderErrorOrigin;
  /** Verdadeiro so quando o pedido comprovadamente nao saiu do processo. */
  neverDispatched?: boolean;
  /**
   * O retrato JA LIDO da order que o provedor criou, quando a recusa veio de
   * uma resposta 2xx (`ECHO_MISMATCH`). E o retrato do adapter (o mesmo tipo
   * que `getOrder` devolve), nunca o corpo cru.
   */
  order?: PointOrderSnapshot | null;
};

export class PointOrderError extends IntegrationAdapterError {
  readonly providerCode: string | null;
  readonly origin: PointOrderErrorOrigin | null;
  /** Ver `PointOrderErrorDetail.order`. Nulo em toda recusa sem order criada. */
  readonly order: PointOrderSnapshot | null;

  constructor(
    readonly kind: PointOrderErrorKind,
    detalhe: PointOrderErrorDetail = {},
  ) {
    super(
      `MERCADOPAGO_POINT_ORDER_${kind}`,
      PointOrderError.mensagem(kind, detalhe),
      kind === 'TRANSIENT',
      detalhe.neverDispatched ?? false,
    );
    this.name = 'PointOrderError';
    if (typeof detalhe.httpStatus === 'number') {
      this.httpStatus = detalhe.httpStatus;
    }
    this.providerCode = detalhe.providerCode ?? null;
    this.origin = detalhe.origin ?? null;
    this.order = detalhe.order ?? null;
  }

  /**
   * A mensagem so carrega o que o adapter produziu: status, codigo sanitizado,
   * origem e o id da order criada (ja validado pelo leitor; e o que o log
   * precisa para achar a order viva). Nunca o corpo do provedor (dado do
   * pagador) nem o token.
   */
  private static mensagem(
    kind: PointOrderErrorKind,
    detalhe: PointOrderErrorDetail,
  ): string {
    const partes = [`Maquininha (Orders): ${kind}`];
    if (typeof detalhe.httpStatus === 'number') {
      partes.push(`HTTP ${detalhe.httpStatus}`);
    }
    if (detalhe.providerCode) partes.push(detalhe.providerCode);
    if (detalhe.origin) partes.push(detalhe.origin);
    if (detalhe.order) partes.push(`order ${detalhe.order.orderId}`);
    return `${partes.join(' / ')}.`;
  }
}

/**
 * A ORDER VIVA ATRAS DE UMA RECUSA. Devolve o retrato quando o erro e o eco
 * errado de uma criacao que deu 2xx, e nulo em qualquer outro caso.
 *
 * Quem trata a falha da criacao (PK-07) pergunta ISTO antes de aplicar a
 * transicao 10: um `IDEMPOTENCY_CONFLICT` com order viva nao e "nao chegou ao
 * aparelho". A order esta la pelo prazo dela (5 min na mao, 15 na fila), e o
 * cliente pode pagar. O caminho:
 *  - `order.externalReference === chargeId`: a order e DESTA cobranca. Grava o
 *    `orderId`, cancela pela API (`chaveDeCancelamento`) e poe a linha sob
 *    vigia, como a transicao 18 (CANCELLED:UNCONFIRMED_DISPATCH), com alerta;
 *  - referencia diferente: a order NAO e desta cobranca (pode ser de outra
 *    linha nossa) e nao se cancela; alerta com o `orderId` e vigia do mesmo
 *    jeito, porque o aparelho recebeu ALGUMA coisa por esta chave.
 */
export function orderVivaDoEco(error: unknown): PointOrderSnapshot | null {
  return error instanceof PointOrderError && error.origin === 'ECHO_MISMATCH'
    ? error.order
    : null;
}

export interface PointOrdersProvider {
  readonly provider: string;
  readonly environment: PixOnlineEnvironment;
  /** `collector_id` da conta da filial. Nao e segredo. */
  readonly accountRef: string;

  /**
   * Cria a order. O corpo e CANONICO: a mesma cobranca gera o mesmo corpo,
   * byte a byte, em toda repeticao — e o que faz o provedor devolver a order
   * ja criada quando a resposta se perdeu, em vez de `409`.
   */
  createOrder(input: CreatePointOrder): Promise<PointOrderSnapshot>;
  /** Consulta AUTORITATIVA. O aviso nunca decide. */
  getOrder(orderId: string): Promise<PointOrderSnapshot>;
  cancelOrder(input: {
    orderId: string;
    idempotencyKey: string;
    /** Manda `x-allow-cancelable-status: at_terminal` (so Smart, so em `at_terminal`). */
    atTerminal: boolean;
  }): Promise<PointCancelOutcome>;
  /** Estorno TOTAL pela order. */
  refundOrder(input: {
    orderId: string;
    idempotencyKey: string;
  }): Promise<PointRefundOutcome>;
  /** Uma pagina de terminais (o provedor devolve no maximo 50). */
  listTerminals(page: {
    offset: number;
  }): Promise<{ terminals: PointTerminalRow[]; total: number }>;
  /** Um terminal por requisicao; o aparelho so obedece depois de reiniciar. */
  setOperatingMode(
    terminalId: string,
    mode: 'PDV' | 'STANDALONE',
  ): Promise<void>;
  ensureStore(input: EnsureStore): Promise<{ storeId: string }>;
  ensurePos(input: EnsurePos): Promise<{ posId: string }>;
  /** Pagamentos da conta com este `external_reference` (busca de prova). */
  searchPaymentsByExternalReference(ref: string): Promise<PointPaymentHit[]>;
  /** So credencial de teste. Em producao recusa antes da rede. */
  simulate(orderId: string, event: PointSimulatedEvent): Promise<void>;
}

export const POINT_ORDERS_REGISTRY = Symbol('POINT_ORDERS_REGISTRY');

export interface PointOrdersRegistry {
  /**
   * O provedor ja amarrado a conta da filial. NUNCA dentro da transacao do
   * kernel: abrir a credencial pode renovar o token pela rede.
   */
  for(scope: PointScope): Promise<PointOrdersProvider>;
}

/**
 * O vocabulario de motivo que a tela conhece: o de `POINT_UNAVAILABLE_REASONS`
 * (`web/lib/point-terminal.js`) ampliado pela especificacao (secao 6.12).
 */
export type CardTerminalReason =
  | PointUnavailableReason
  | 'BUSY'
  | 'BUSY_EXTERNAL'
  | 'MIN_AMOUNT'
  | 'INSTALLMENTS'
  | 'NOT_READY'
  | 'NEEDS_RESTART'
  | 'BRANCH_NOT_RELEASED';

export type CardTerminalErrorTranslation = {
  status: number;
  code: string;
  reason: CardTerminalReason;
};

/**
 * Cada `kind` e o que a tela recebe. O `Record` fechado faz um `kind` novo
 * reprovar no typecheck antes de cair num 500.
 *
 * `REJECTED`, `IDEMPOTENCY_CONFLICT`, `NOT_FOUND` e `TRANSIENT` dividem o motivo
 * `PROVIDER_UNREACHABLE` de proposito: para quem esta na mesa a frase e a mesma
 * ("nada foi alterado; tente de novo") e nenhum deles se conserta na tela. O
 * `code` e o que os separa para o alerta e para o log.
 */
const TRADUCAO: Readonly<
  Record<PointOrderErrorKind, CardTerminalErrorTranslation>
> = Object.freeze({
  BUSY_EXTERNAL: {
    status: 409,
    code: 'TERMINAL_BUSY_EXTERNAL',
    reason: 'BUSY_EXTERNAL',
  },
  // Aparelho de outra conta: quem resolve e o pareamento, como no "nao pronto".
  OTHER_OWNER: {
    status: 409,
    code: 'TERMINAL_OTHER_OWNER',
    reason: 'NOT_READY',
  },
  // A tabela de rotas (secao 6.4) nomeia este 503 `TERMINAL_ACCOUNT_REVOKED`.
  REVOKED: {
    status: 503,
    code: 'TERMINAL_ACCOUNT_REVOKED',
    reason: 'ACCOUNT_REVOKED',
  },
  MIN_AMOUNT: {
    status: 422,
    code: 'TERMINAL_MIN_AMOUNT',
    reason: 'MIN_AMOUNT',
  },
  INSTALLMENTS: {
    status: 422,
    code: 'TERMINAL_INSTALLMENTS',
    reason: 'INSTALLMENTS',
  },
  REJECTED: {
    status: 502,
    code: 'TERMINAL_ORDER_REJECTED',
    reason: 'PROVIDER_UNREACHABLE',
  },
  IDEMPOTENCY_CONFLICT: {
    status: 409,
    code: 'TERMINAL_IDEMPOTENCY_CONFLICT',
    reason: 'PROVIDER_UNREACHABLE',
  },
  NOT_FOUND: {
    status: 502,
    code: 'TERMINAL_ORDER_NOT_FOUND',
    reason: 'PROVIDER_UNREACHABLE',
  },
  // A order ja esta no aparelho: quem cancela e a pessoa, nele.
  CANNOT_CANCEL: {
    status: 409,
    code: 'TERMINAL_CANNOT_CANCEL',
    reason: 'BUSY',
  },
  TRANSIENT: {
    status: 503,
    code: 'POINT_TERMINAL_UNAVAILABLE',
    reason: 'PROVIDER_UNREACHABLE',
  },
});

/**
 * Qualquer erro de uma chamada ao provedor -> `{ status, code, reason }`, e
 * nunca 500.
 *
 *  - `PointOrderError`: pela tabela acima;
 *  - `PointTerminalUnavailableError` (a abertura da conta no registry): 503
 *    com o motivo que ele ja traz;
 *  - qualquer outro: 503 `PROVIDER_UNREACHABLE`. Quem chama loga o original;
 *    a tela recebe uma frase que diz o que fazer.
 *
 * DISPATCHING (resposta perdida no envio) NAO passa por aqui: e sucesso, 201
 * com a fase, decidido por quem chama.
 */
export function traduzErroDaMaquininha(
  error: unknown,
): CardTerminalErrorTranslation {
  if (error instanceof PointOrderError) return { ...TRADUCAO[error.kind] };
  if (error instanceof PointTerminalUnavailableError) {
    return { status: 503, code: error.code, reason: error.reason };
  }
  return { ...TRADUCAO.TRANSIENT };
}

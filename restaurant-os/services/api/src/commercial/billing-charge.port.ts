/**
 * BILL-SAAS-001 — porta de saida de cobranca de assinatura, DEFAULT-OFF.
 *
 * A porta e SO transporte de cobranca: quem decide QUANDO cobrar, quanto e o
 * que fazer com o resultado e o SubscriptionLifecycleService. O provider real
 * esta atras de BLK-BILLING-001 (decisao de negocio do dono); ate la existem
 * apenas `disabled` (default, falha alto) e `fake` (dev/teste, memoria).
 *
 * Contrato de idempotencia: `idempotencyKey` e deterministica por
 * fatura+tentativa. O provider NUNCA pode executar duas cobrancas para a mesma
 * chave — replays devolvem o MESMO desfecho da primeira execucao. E assim que
 * providers reais (Stripe/Pagar.me) funcionam e e o que torna o tick do
 * relogio seguro contra corrida e contra retry pos-crash.
 */

import { Injectable } from '@nestjs/common';

export const BILLING_CHARGE_PROVIDER = Symbol('BILLING_CHARGE_PROVIDER');

export interface BillingChargeRequest {
  tenantId: string;
  subscriptionId: string;
  /** Id externo deterministico da fatura de ciclo/pro-rata (prefixo slc). */
  externalInvoiceId: string;
  amountCents: number;
  currency: string;
  /**
   * Numero da tentativa contra ESTA fatura (BillingInvoice.chargeAttempts+1).
   * O contador e por fatura e nunca reseta: 1 = primeira tentativa, 2..n =
   * retentativas — independente do degrau de dunning da assinatura.
   */
  attempt: number;
  /** Chave deterministica fatura+tentativa. Mesma chave nunca cobra duas vezes. */
  idempotencyKey: string;
}

/**
 * O QUE O CLIENTE PRECISA RECEBER PARA CONSEGUIR PAGAR.
 *
 * Uma cobranca de cartao nao produz artefato nenhum — ela ja aconteceu. Pix e
 * boleto produzem: sem o copia-e-cola ou a linha digitavel nas maos de alguem,
 * a cobranca existe no provedor e nao existe para o pagador.
 *
 * Discriminado por `kind` e nao um saco de campos opcionais: "boleto com qrText
 * nulo" e um estado que nao deveria ser representavel, e um `string | null`
 * para cada meio deixaria quatro combinacoes invalidas de pe.
 */
export type BillingChargeArtifact =
  | { kind: 'PIX'; qrText: string; qrImageUrl: string | null }
  | { kind: 'BOLETO'; digitableLine: string; url: string | null };

/**
 * TRES DESFECHOS, e o terceiro entrou em 25/08/2026 com a decisao do dono de
 * manter Pix e boleto ao lado do cartao.
 *
 * Ate aqui so havia SUCCEEDED e FAILED, e isso nao era descuido: o contrato
 * pressupunha autorizacao SINCRONA, que e como cartao funciona — ou o emissor
 * aprovou, ou recusou, em dois segundos.
 *
 * Pix e boleto nao cabiam nessa forma, e o modo como NAO cabiam vale escrito.
 * Uma cobranca Pix nasce criada e esperando; um adapter sem terceiro desfecho
 * teria de escolher entre duas mentiras:
 *
 *  - devolver algo que o tick lesse como "nao sei" — e ai cada passagem do
 *    relogio emitiria um QR novo, um por hora, todos validos ao mesmo tempo;
 *  - devolver FAILED — e ai o cliente com um boleto valido na mao viraria
 *    inadimplente no mesmo instante, com a regua de 30 dias correndo contra ele.
 *
 * `AWAITING_PAYMENT` e a verdade que faltava: a cobranca EXISTE, ninguem falhou,
 * e o desfecho chega depois — por webhook assinado ou pelo reconciliador.
 */
export type BillingChargeOutcome =
  | { status: 'SUCCEEDED'; externalPaymentId: string }
  | {
      status: 'AWAITING_PAYMENT';
      /** Id da cobranca EMITIDA (nao do pagamento, que ainda nao existe). */
      externalChargeId: string;
      /**
       * Quando ela deixa de valer no provedor. Obrigatorio: sem prazo, uma
       * cobranca esperando fica esperando para sempre e a fatura nunca volta a
       * ser cobravel — o cliente ficaria com um boleto vencido e o sistema
       * achando que ainda ha algo em voo.
       */
      expiresAt: Date;
      artifact: BillingChargeArtifact;
    }
  | { status: 'FAILED'; failureCode: string };

/** Consulta do desfecho de UMA tentativa ja enviada (mesma chave da cobranca). */
export interface BillingChargeQuery {
  tenantId: string;
  externalInvoiceId: string;
  idempotencyKey: string;
}

/**
 * Resultado da consulta. `UNKNOWN` e o unico jeito honesto de dizer "o
 * provider nunca viu esta chave": nao existe desfecho nulo que o chamador
 * possa confundir com recusa.
 */
export type BillingChargeLookup = BillingChargeOutcome | { status: 'UNKNOWN' };

/**
 * Estorno de uma cobranca ja aprovada. `amountCents` e sempre inteiro
 * positivo em centavos e nunca pode exceder o valor cobrado.
 */
export interface BillingRefundRequest {
  tenantId: string;
  externalPaymentId: string;
  amountCents: number;
  reason: string;
  /** Chave deterministica do estorno. Mesma chave nunca estorna duas vezes. */
  idempotencyKey: string;
}

export type BillingRefundOutcome =
  | { status: 'REFUNDED'; externalRefundId: string; amountCents: number }
  | { status: 'REJECTED'; failureCode: string };

export interface BillingChargeProviderPort {
  readonly provider: string;
  readonly enabled: boolean;
  charge(request: BillingChargeRequest): Promise<BillingChargeOutcome>;
  /** Consulta o desfecho de uma tentativa. NUNCA cobra. */
  getCharge(query: BillingChargeQuery): Promise<BillingChargeLookup>;
  /** Devolve dinheiro de uma cobranca aprovada. Idempotente por chave. */
  refund(request: BillingRefundRequest): Promise<BillingRefundOutcome>;
}

/**
 * Classe de falha da porta — o chamador decide o que fazer SEM ler mensagem.
 * `TIMEOUT`/`UNAVAILABLE` sao desfecho DESCONHECIDO (retentavel com a mesma
 * chave); `MALFORMED`/`NOT_FOUND`/`DISABLED` nao adianta retentar.
 *
 * `retryable` responde "adianta retentar?" e NUNCA "houve efeito?". As duas
 * perguntas so coincidem quando a resposta do provider foi LEGIVEL:
 *
 *  - `NOT_FOUND`/`DISABLED`: recusa estruturada (ou chamada que nem saiu) —
 *    prova que nenhuma cobranca nasceu;
 *  - `MALFORMED`: 200 com corpo ilegivel e AMBIGUO — o pedido foi processado e
 *    o cartao pode estar capturado; so a consulta pela mesma chave desempata.
 *
 * Quem LE esses campos e `chargeErrorDisposition` em
 * subscription-lifecycle.service.ts: retentavel volta pela mesma chave (com
 * consulta antes), ambiguo reconcilia ANTES de queimar a tentativa, e so a
 * falha que prova ausencia de efeito vira degrau de dunning direto. Campo
 * declarado sem leitor e enfeite — este aqui dirige dinheiro.
 */
export type BillingChargeFailureClass =
  'TIMEOUT' | 'UNAVAILABLE' | 'MALFORMED' | 'NOT_FOUND' | 'DISABLED';

/**
 * Erro tipado da porta de cobranca.
 *
 * A mensagem e FIXA por classe: nunca ecoa payload, identidade de tenant,
 * chave idempotente nem credencial do provider — quem escreve log ou audit
 * copia `message` sem virar vazamento. O detalhe do transporte fica com o
 * adapter, nao sobe pela porta.
 */
export abstract class BillingChargeError extends Error {
  abstract readonly code: string;
  abstract readonly failureClass: BillingChargeFailureClass;
  abstract readonly retryable: boolean;
}

export class BillingChargeTimeoutError extends BillingChargeError {
  readonly code = 'BILLING_CHARGE_TIMEOUT';
  readonly failureClass = 'TIMEOUT' as const;
  readonly retryable = true;

  constructor() {
    super('Provider de cobranca nao respondeu dentro do prazo.');
    this.name = 'BillingChargeTimeoutError';
  }
}

export class BillingChargeUnavailableError extends BillingChargeError {
  readonly code = 'BILLING_CHARGE_UNAVAILABLE';
  readonly failureClass = 'UNAVAILABLE' as const;
  readonly retryable = true;

  constructor() {
    super('Provider de cobranca indisponivel.');
    this.name = 'BillingChargeUnavailableError';
  }
}

export class BillingChargeProtocolError extends BillingChargeError {
  readonly code = 'BILLING_CHARGE_MALFORMED_RESPONSE';
  readonly failureClass = 'MALFORMED' as const;
  readonly retryable = false;

  constructor() {
    super('Resposta do provider de cobranca fora do contrato.');
    this.name = 'BillingChargeProtocolError';
  }
}

export class BillingChargeNotFoundError extends BillingChargeError {
  readonly code = 'BILLING_CHARGE_NOT_FOUND';
  readonly failureClass = 'NOT_FOUND' as const;
  readonly retryable = false;

  constructor() {
    super('Cobranca inexistente no provider.');
    this.name = 'BillingChargeNotFoundError';
  }
}

export class BillingChargeInvalidRequestError extends BillingChargeError {
  readonly code = 'BILLING_CHARGE_INVALID_REQUEST';
  readonly failureClass = 'MALFORMED' as const;
  readonly retryable = false;

  constructor(message: string) {
    super(message);
    this.name = 'BillingChargeInvalidRequestError';
  }
}

export class BillingChargeProviderDisabledError extends BillingChargeError {
  readonly code = 'BILLING_CHARGE_PROVIDER_DISABLED';
  readonly failureClass = 'DISABLED' as const;
  readonly retryable = false;

  constructor() {
    super(
      'Provider de cobranca de assinatura desabilitado (BLK-BILLING-001): ' +
        'nenhuma cobranca automatica e executada sem decisao explicita.',
    );
    this.name = 'BillingChargeProviderDisabledError';
  }
}

/**
 * Fallback deliberado: nunca simula cobranca aprovada. O erro sai como
 * REJEICAO de Promise, nunca como throw sincrono — a interface promete
 * Promise<T> e chamador que encadeia (.catch/Promise.all) precisa receber a
 * rejeicao, nao uma explosao antes de existir promise (mesma licao do
 * DisabledTefPaymentAdapter em src/payments/regulated-payment-rail.ts).
 */
@Injectable()
export class DisabledBillingChargeProvider implements BillingChargeProviderPort {
  readonly provider = 'disabled';
  readonly enabled = false;

  charge(): Promise<BillingChargeOutcome> {
    return Promise.reject(new BillingChargeProviderDisabledError());
  }

  getCharge(): Promise<BillingChargeLookup> {
    return Promise.reject(new BillingChargeProviderDisabledError());
  }

  refund(): Promise<BillingRefundOutcome> {
    return Promise.reject(new BillingChargeProviderDisabledError());
  }
}

/**
 * Selecao por BILLING_CHARGE_PROVIDER. Qualquer valor NAO RECONHECIDO —
 * inclusive ausencia e inclusive erro de digitacao — cai no provider
 * desabilitado: default-off por construcao, igual ao selectMailer de MAIL-001.
 *
 * `real` e opcional porque o adapter do Mercado Pago injeta transporte HTTP,
 * cofre e banco, e nem todo chamador desta funcao tem os tres em maos (os
 * specs da porta, por exemplo). Ausente significa DESLIGADO, nunca "usa o
 * proximo da lista" — um fallback silencioso aqui cobraria a mensalidade pelo
 * caminho errado sem ninguem escolher.
 */
export function selectBillingChargeProvider(
  code: string | undefined,
  fake: BillingChargeProviderPort,
  disabled: BillingChargeProviderPort,
  real?: BillingChargeProviderPort,
): BillingChargeProviderPort {
  if (code === 'fake') return fake;
  if (code === 'mercadopago') return real ?? disabled;
  return disabled;
}

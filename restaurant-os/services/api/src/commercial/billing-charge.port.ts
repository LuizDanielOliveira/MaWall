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

export type BillingChargeOutcome =
  | { status: 'SUCCEEDED'; externalPaymentId: string }
  | { status: 'FAILED'; failureCode: string };

export interface BillingChargeProviderPort {
  readonly provider: string;
  readonly enabled: boolean;
  charge(request: BillingChargeRequest): Promise<BillingChargeOutcome>;
}

export class BillingChargeProviderDisabledError extends Error {
  readonly code = 'BILLING_CHARGE_PROVIDER_DISABLED';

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
}

/**
 * Selecao por BILLING_CHARGE_PROVIDER. Qualquer valor que nao seja `fake`
 * (inclusive ausencia) cai no provider desabilitado — default-off por
 * construcao, igual ao selectMailer de MAIL-001.
 */
export function selectBillingChargeProvider(
  code: string | undefined,
  fake: BillingChargeProviderPort,
  disabled: BillingChargeProviderPort,
): BillingChargeProviderPort {
  return code === 'fake' ? fake : disabled;
}

import { Injectable } from '@nestjs/common';
import {
  BillingChargeInvalidRequestError,
  BillingChargeNotFoundError,
  BillingChargeProtocolError,
  BillingChargeTimeoutError,
  BillingChargeUnavailableError,
  type BillingChargeLookup,
  type BillingChargeOutcome,
  type BillingChargeProviderPort,
  type BillingChargeQuery,
  type BillingChargeRequest,
  type BillingRefundOutcome,
  type BillingRefundRequest,
} from './billing-charge.port';

/** Falhas de TRANSPORTE que o roteiro do fake sabe injetar. */
export type FakeBillingFaultKind = 'TIMEOUT' | 'UNAVAILABLE' | 'MALFORMED';

interface ScriptedFault {
  kind: FakeBillingFaultKind;
  /**
   * true = a falha acontece DEPOIS do efeito no provider (resposta perdida).
   * E o caso caro: o chamador ve erro, o dinheiro ja moveu, e so a mesma
   * idempotencyKey impede a segunda cobranca.
   */
  afterEffect: boolean;
}

/**
 * Provider de cobranca FAKE (BILLING_CHARGE_PROVIDER=fake) — dev e teste.
 *
 * Guarda as cobrancas em memoria e permite roteirizar falhas por assinatura
 * para provar trial->inadimplencia, degraus de dunning e reativacao sem tocar
 * rede. Implementa a MESMA idempotencia que um provider real: a primeira
 * execucao de uma idempotencyKey registra a cobranca e fixa o desfecho;
 * replays devolvem o desfecho gravado sem cobrar de novo. `calls` conta toda
 * invocacao (replays inclusive) e `charges` so as execucoes reais — e a
 * diferenca entre os dois que os testes de corrida usam como prova.
 *
 * A janela de replay NAO e infinita: `expireIdempotencyKey` fecha a janela de
 * uma chave (provider real expira em 24h) mantendo o desfecho consultavel. E
 * o cenario caro que separa "achar que a chave protege para sempre" de
 * reconciliar por consulta antes de retentar.
 *
 * Alem de cobrar, cumpre os outros dois verbos da porta: consultar o desfecho
 * de uma tentativa (sem nunca cobrar) e estornar uma cobranca aprovada (uma
 * vez por pagamento, replay devolve o mesmo estorno).
 */
@Injectable()
export class FakeBillingChargeProvider implements BillingChargeProviderPort {
  readonly provider = 'fake-charge';
  readonly enabled = true;

  private invocationCount = 0;
  private lookupCount = 0;
  private refundCount = 0;
  private readonly outcomes = new Map<string, BillingChargeOutcome>();
  private readonly expiredKeys = new Set<string>();
  private readonly executed: Array<{
    request: BillingChargeRequest;
    outcome: BillingChargeOutcome;
  }> = [];
  private readonly refundsByKey = new Map<string, BillingRefundOutcome>();
  private readonly refundsByPayment = new Map<string, BillingRefundOutcome>();
  private readonly executedRefunds: BillingRefundOutcome[] = [];
  private readonly scriptedFailures = new Map<string, string[]>();
  private readonly chargeFaults = new Map<string, ScriptedFault[]>();
  private readonly lookupFaults: FakeBillingFaultKind[] = [];
  private readonly refundFaults: FakeBillingFaultKind[] = [];
  private defaultFailureCode: string | null = null;

  charge(request: BillingChargeRequest): Promise<BillingChargeOutcome> {
    this.invocationCount += 1;
    const fault = dequeueFor(this.chargeFaults, request.subscriptionId);
    if (fault && !fault.afterEffect) {
      return Promise.reject(faultError(fault.kind));
    }
    const replay = this.expiredKeys.has(request.idempotencyKey)
      ? undefined
      : this.outcomes.get(request.idempotencyKey);
    if (replay) {
      return fault
        ? Promise.reject(faultError(fault.kind))
        : Promise.resolve(replay);
    }
    if (
      !Number.isSafeInteger(request.amountCents) ||
      request.amountCents <= 0
    ) {
      return Promise.reject(
        new BillingChargeInvalidRequestError(
          'FakeBillingChargeProvider: valor de cobranca invalido.',
        ),
      );
    }
    const queue = this.scriptedFailures.get(request.subscriptionId);
    const scripted = queue && queue.length > 0 ? queue.shift()! : null;
    const failureCode = scripted ?? this.defaultFailureCode;
    // O id externo do pagamento e derivado da idempotencyKey: deterministico
    // (replay devolve o mesmo id) e globalmente unico, como num provider real.
    const outcome: BillingChargeOutcome = failureCode
      ? { status: 'FAILED', failureCode }
      : {
          status: 'SUCCEEDED',
          externalPaymentId: `fake-pay:${request.idempotencyKey}`,
        };
    this.outcomes.set(request.idempotencyKey, outcome);
    this.executed.push({ request: { ...request }, outcome });
    // Efeito gravado e resposta perdida: o chamador recebe erro tipado.
    return fault
      ? Promise.reject(faultError(fault.kind))
      : Promise.resolve(outcome);
  }

  /** Consulta pura: nunca cria cobranca, nunca muda desfecho gravado. */
  getCharge(query: BillingChargeQuery): Promise<BillingChargeLookup> {
    this.lookupCount += 1;
    const fault = this.lookupFaults.shift();
    if (fault) return Promise.reject(faultError(fault));
    return Promise.resolve(
      this.outcomes.get(query.idempotencyKey) ?? { status: 'UNKNOWN' },
    );
  }

  refund(request: BillingRefundRequest): Promise<BillingRefundOutcome> {
    this.refundCount += 1;
    const fault = this.refundFaults.shift();
    if (fault) return Promise.reject(faultError(fault));
    const replay = this.refundsByKey.get(request.idempotencyKey);
    if (replay) return Promise.resolve(replay);
    // Estado terminal: pagamento ja estornado (mesmo por outra chave) devolve
    // o estorno existente — reexecutar e no-op, nunca dinheiro em dobro.
    const settled = this.refundsByPayment.get(request.externalPaymentId);
    if (settled) {
      this.refundsByKey.set(request.idempotencyKey, settled);
      return Promise.resolve(settled);
    }
    const charged = this.executed.find(
      (entry) =>
        entry.outcome.status === 'SUCCEEDED' &&
        entry.outcome.externalPaymentId === request.externalPaymentId,
    );
    if (!charged) return Promise.reject(new BillingChargeNotFoundError());
    if (
      !Number.isSafeInteger(request.amountCents) ||
      request.amountCents <= 0
    ) {
      return Promise.reject(
        new BillingChargeInvalidRequestError(
          'FakeBillingChargeProvider: valor de estorno invalido.',
        ),
      );
    }
    if (request.amountCents > charged.request.amountCents) {
      return Promise.resolve({
        status: 'REJECTED',
        failureCode: 'refund_exceeds_charge',
      });
    }
    const outcome: BillingRefundOutcome = {
      status: 'REFUNDED',
      externalRefundId: `fake-refund:${request.idempotencyKey}`,
      amountCents: request.amountCents,
    };
    this.refundsByKey.set(request.idempotencyKey, outcome);
    this.refundsByPayment.set(request.externalPaymentId, outcome);
    this.executedRefunds.push(outcome);
    return Promise.resolve(outcome);
  }

  /** Cobrancas realmente executadas (replays NAO contam). */
  get charges(): ReadonlyArray<{
    request: BillingChargeRequest;
    outcome: BillingChargeOutcome;
  }> {
    return this.executed;
  }

  /** Estornos realmente executados (replays NAO contam). */
  get refunds(): ReadonlyArray<BillingRefundOutcome> {
    return this.executedRefunds;
  }

  /** Toda invocacao de cobranca, incluindo replays idempotentes. */
  get calls(): number {
    return this.invocationCount;
  }

  /** Toda consulta de desfecho. */
  get lookups(): number {
    return this.lookupCount;
  }

  /** Toda invocacao de estorno, incluindo replays idempotentes. */
  get refundCalls(): number {
    return this.refundCount;
  }

  /** Roteiriza a proxima cobranca da assinatura para falhar com o codigo dado. */
  failNextFor(subscriptionId: string, failureCode: string) {
    const queue = this.scriptedFailures.get(subscriptionId) ?? [];
    queue.push(failureCode);
    this.scriptedFailures.set(subscriptionId, queue);
  }

  /**
   * Roteiriza falha de TRANSPORTE na proxima cobranca da assinatura.
   * `afterEffect` decide se o provider ja tinha executado quando caiu.
   */
  failNextChargeWith(
    subscriptionId: string,
    kind: FakeBillingFaultKind,
    afterEffect = false,
  ) {
    const queue = this.chargeFaults.get(subscriptionId) ?? [];
    queue.push({ kind, afterEffect });
    this.chargeFaults.set(subscriptionId, queue);
  }

  /** Roteiriza falha de transporte na proxima consulta. */
  failNextLookupWith(kind: FakeBillingFaultKind) {
    this.lookupFaults.push(kind);
  }

  /**
   * Fecha a JANELA de idempotencia da chave, como um provider real faz depois
   * do prazo (Stripe: 24h). A cobranca continua existindo e consultavel — o
   * que morre e o replay: um novo `charge` com a MESMA chave executa DE NOVO e
   * cobra o cartao duas vezes. E por isso que reconciliar por `getCharge`
   * antes de retentar nao e luxo.
   */
  expireIdempotencyKey(idempotencyKey: string) {
    this.expiredKeys.add(idempotencyKey);
  }

  /** Roteiriza falha de transporte no proximo estorno. */
  failNextRefundWith(kind: FakeBillingFaultKind) {
    this.refundFaults.push(kind);
  }

  /** Toda cobranca nova falha com o codigo dado ate clearDefaultFailure(). */
  failAlwaysWith(failureCode: string) {
    this.defaultFailureCode = failureCode;
  }

  clearDefaultFailure() {
    this.defaultFailureCode = null;
  }

  reset() {
    this.invocationCount = 0;
    this.lookupCount = 0;
    this.refundCount = 0;
    this.outcomes.clear();
    this.expiredKeys.clear();
    this.executed.length = 0;
    this.refundsByKey.clear();
    this.refundsByPayment.clear();
    this.executedRefunds.length = 0;
    this.scriptedFailures.clear();
    this.chargeFaults.clear();
    this.lookupFaults.length = 0;
    this.refundFaults.length = 0;
    this.defaultFailureCode = null;
  }
}

function dequeueFor(
  queues: Map<string, ScriptedFault[]>,
  subscriptionId: string,
): ScriptedFault | null {
  const queue = queues.get(subscriptionId);
  if (!queue || queue.length === 0) return null;
  return queue.shift() ?? null;
}

function faultError(kind: FakeBillingFaultKind) {
  if (kind === 'TIMEOUT') return new BillingChargeTimeoutError();
  if (kind === 'UNAVAILABLE') return new BillingChargeUnavailableError();
  return new BillingChargeProtocolError();
}

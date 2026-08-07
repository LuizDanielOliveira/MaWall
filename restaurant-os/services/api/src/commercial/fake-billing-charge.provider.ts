import { Injectable } from '@nestjs/common';
import type {
  BillingChargeOutcome,
  BillingChargeProviderPort,
  BillingChargeRequest,
} from './billing-charge.port';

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
 */
@Injectable()
export class FakeBillingChargeProvider implements BillingChargeProviderPort {
  readonly provider = 'fake-charge';
  readonly enabled = true;

  private invocationCount = 0;
  private readonly outcomes = new Map<string, BillingChargeOutcome>();
  private readonly executed: Array<{
    request: BillingChargeRequest;
    outcome: BillingChargeOutcome;
  }> = [];
  private readonly scriptedFailures = new Map<string, string[]>();
  private defaultFailureCode: string | null = null;

  charge(request: BillingChargeRequest): Promise<BillingChargeOutcome> {
    this.invocationCount += 1;
    const replay = this.outcomes.get(request.idempotencyKey);
    if (replay) return Promise.resolve(replay);
    if (
      !Number.isSafeInteger(request.amountCents) ||
      request.amountCents <= 0
    ) {
      return Promise.reject(
        new Error('FakeBillingChargeProvider: valor de cobranca invalido.'),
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
    return Promise.resolve(outcome);
  }

  /** Cobrancas realmente executadas (replays NAO contam). */
  get charges(): ReadonlyArray<{
    request: BillingChargeRequest;
    outcome: BillingChargeOutcome;
  }> {
    return this.executed;
  }

  /** Toda invocacao, incluindo replays idempotentes. */
  get calls(): number {
    return this.invocationCount;
  }

  /** Roteiriza a proxima cobranca da assinatura para falhar com o codigo dado. */
  failNextFor(subscriptionId: string, failureCode: string) {
    const queue = this.scriptedFailures.get(subscriptionId) ?? [];
    queue.push(failureCode);
    this.scriptedFailures.set(subscriptionId, queue);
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
    this.outcomes.clear();
    this.executed.length = 0;
    this.scriptedFailures.clear();
    this.defaultFailureCode = null;
  }
}

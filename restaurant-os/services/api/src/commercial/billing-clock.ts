/**
 * BILL-SAAS-001 — relogio INJETADO do lifecycle de cobranca.
 *
 * Nenhuma transicao de assinatura le Date.now() direto: todo tick captura um
 * unico instante do relogio injetado e decide TUDO a partir dele. Isso torna
 * cada transicao reproduzivel em teste (relogio fixo), elimina drift dentro de
 * um mesmo tick e transforma "rodar o relogio duas vezes" numa operacao
 * provadamente idempotente — a invariante de dinheiro do dominio.
 */

export const BILLING_CLOCK = Symbol('BILLING_CLOCK');

export interface BillingClock {
  now(): Date;
}

/** Producao: relogio do sistema. Unico lugar do lifecycle que toca Date. */
export class SystemBillingClock implements BillingClock {
  now(): Date {
    return new Date();
  }
}

/**
 * Relogio deterministico para testes: o tempo so anda quando o teste manda.
 * Retorna sempre uma copia para que nenhum chamador mute o instante interno.
 */
export class FixedBillingClock implements BillingClock {
  private current: Date;

  constructor(start: Date) {
    this.current = new Date(start.getTime());
  }

  now(): Date {
    return new Date(this.current.getTime());
  }

  set(next: Date) {
    this.current = new Date(next.getTime());
  }

  advanceDays(days: number) {
    this.current = new Date(this.current.getTime() + days * 24 * 60 * 60_000);
  }
}

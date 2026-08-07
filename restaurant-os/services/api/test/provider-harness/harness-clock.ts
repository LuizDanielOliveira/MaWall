/**
 * Relogio controlavel do harness de provider.
 *
 * Envolve os fake timers modernos do jest para que um cenario avance o tempo
 * de forma explicita — expiracao de token, backoff, janela de dedupe — sem
 * `setTimeout` real nem sleep. Sob `install()`, `Date.now()` e os timers do
 * adapter passam a obedecer este relogio.
 *
 * Uso tipico:
 *
 *   const clock = new HarnessClock(new Date('2026-08-06T12:00:00.000Z'));
 *   afterEach(() => clock.uninstall());
 *   it('...', async () => {
 *     clock.install();
 *     // ... primeira interacao
 *     clock.advance(2 * 60 * 60 * 1000); // duas horas depois
 *     // ... o adapter ve o token expirado
 *   });
 *
 * `uninstall()` e idempotente de proposito: chamado em `afterEach`, restaura o
 * relogio real mesmo quando o teste falhou no meio.
 */
export class HarnessClock {
  private active = false;

  constructor(
    private readonly start: Date = new Date('2026-01-01T12:00:00.000Z'),
  ) {}

  install(): this {
    jest.useFakeTimers({ now: this.start });
    this.active = true;
    return this;
  }

  /** Agora corrente. Sob fake timers, e o tempo do harness. */
  now(): Date {
    return new Date();
  }

  /** Avanca o relogio e dispara timers vencidos no caminho. */
  advance(ms: number): void {
    if (!this.active) {
      throw new Error('HarnessClock: chame install() antes de advance().');
    }
    jest.advanceTimersByTime(ms);
  }

  /** Salta para um instante absoluto sem disparar timers. */
  set(date: Date): void {
    if (!this.active) {
      throw new Error('HarnessClock: chame install() antes de set().');
    }
    jest.setSystemTime(date);
  }

  uninstall(): void {
    if (!this.active) return;
    jest.useRealTimers();
    this.active = false;
  }
}

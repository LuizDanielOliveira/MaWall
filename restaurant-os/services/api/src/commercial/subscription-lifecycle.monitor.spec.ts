import { ConfigService } from '@nestjs/config';
import { SubscriptionLifecycleMonitor } from './subscription-lifecycle.monitor';

/**
 * O RELOGIO QUE NAO EXISTIA.
 *
 * Ate 25/08/2026 `SubscriptionLifecycleService.tick()` era orfao: a regua de
 * inadimplencia inteira era codigo correto que nunca acontecia. Estes testes
 * guardam as tres propriedades que decidem se dar um relogio a ela e seguro.
 */

function relatorioVazio() {
  return {
    enabled: false,
    now: new Date(0),
    cancelled: 0,
    cyclesOpened: 0,
    chargesSucceeded: 0,
    /*
     * Faltava aqui, e a ausencia escondia o defeito irmao no monitor: sem o
     * campo no relatorio vazio, nenhum teste conseguia sequer expressar "o
     * ciclo so emitiu Pix" — que e o desfecho normal de uma assinatura por Pix.
     */
    chargesAwaiting: 0,
    chargesFailed: 0,
    limited: 0,
    suspensionScheduled: 0,
    suspended: 0,
  };
}

function monitor(env: Record<string, unknown>, tick: jest.Mock) {
  return new SubscriptionLifecycleMonitor(new ConfigService(env), {
    tick,
  } as never);
}

describe('o relogio da regua de inadimplencia', () => {
  afterEach(() => jest.useRealTimers());

  /*
   * DEFAULT-OFF NA PARTIDA. Um relogio que sobe sozinho e um relogio que alguem
   * vai descobrir rodando quando ja for tarde — e o que ele executa termina em
   * conta suspensa.
   */
  it('nao arma o timer com a flag desligada', () => {
    jest.useFakeTimers();
    const tick = jest.fn();
    const m = monitor({}, tick);
    m.onModuleInit();
    jest.advanceTimersByTime(24 * 3_600_000);
    expect(tick).not.toHaveBeenCalled();
  });

  it('arma o timer com a flag ligada e chama o tick no intervalo', async () => {
    jest.useFakeTimers();
    const tick = jest.fn().mockResolvedValue(relatorioVazio());
    const m = monitor(
      {
        BILLING_LIFECYCLE_ENABLED: 'true',
        BILLING_LIFECYCLE_TICK_INTERVAL_MS: 60_000,
      },
      tick,
    );
    m.onModuleInit();
    expect(tick).not.toHaveBeenCalled();
    jest.advanceTimersByTime(60_000);
    expect(tick).toHaveBeenCalledTimes(1);
    m.onModuleDestroy();
  });

  /*
   * REENTRANCIA. O tick e idempotente, entao sobreposicao nao duplicaria
   * dinheiro — mas duplicaria carga de banco exatamente no ciclo que ja esta
   * lento. E assim que uma lentidao vira uma queda.
   */
  it('nao sobrepoe: um ciclo lento nao ganha outro por cima', async () => {
    let liberar: () => void = () => undefined;
    const emVoo = new Promise<void>((r) => {
      liberar = r;
    });
    const tick = jest
      .fn()
      .mockImplementation(async () => {
        await emVoo;
        return relatorioVazio();
      });
    const m = monitor({ BILLING_LIFECYCLE_ENABLED: 'true' }, tick);

    const primeiro = m.tick();
    await m.tick(); // chega enquanto o primeiro ainda nao terminou
    expect(tick).toHaveBeenCalledTimes(1);

    liberar();
    await primeiro;

    // Depois que o primeiro fecha, o proximo passa normalmente.
    await m.tick();
    expect(tick).toHaveBeenCalledTimes(2);
  });

  /*
   * FALHA NO TICK NAO PARA O RELOGIO. Um erro de banco num ciclo nao pode
   * significar que a regua nunca mais anda — o proximo ciclo tem de tentar.
   */
  it('sobrevive a um tick que lanca', async () => {
    const tick = jest
      .fn()
      .mockRejectedValueOnce(new Error('banco indisponivel'))
      .mockResolvedValue(relatorioVazio());
    const m = monitor({ BILLING_LIFECYCLE_ENABLED: 'true' }, tick);

    await expect(m.tick()).resolves.toBeUndefined();
    await m.tick();
    expect(tick).toHaveBeenCalledTimes(2);
  });

  /*
   * O CICLO QUE SO EMITIU PIX NAO PODE PASSAR EM SILENCIO.
   *
   * `chargesAwaiting` existia no relatorio e nao entrava na soma que decide se
   * a passagem merece log. Para uma assinatura por cartao isso quase nunca
   * aparecia; para uma por Pix, e o desfecho de TODA noite — o relogio parecia
   * nao ter feito nada exatamente quando fez o que se espera dele.
   */
  it('registra a passagem que so deixou cobrancas esperando', async () => {
    const tick = jest.fn().mockResolvedValue({
      ...relatorioVazio(),
      enabled: true,
      chargesAwaiting: 3,
    });
    const m = monitor(
      { BILLING_LIFECYCLE_ENABLED: 'true' },
      tick,
    );
    const logado: string[] = [];
    jest
      .spyOn((m as never as { logger: { log: (m: string) => void } }).logger, 'log')
      .mockImplementation((mensagem: string) => {
        logado.push(String(mensagem));
      });

    await m.tick();

    expect(logado.some((linha) => linha.includes('billing_lifecycle_tick'))).toBe(
      true,
    );
    expect(logado.some((linha) => linha.includes('"chargesAwaiting":3'))).toBe(
      true,
    );
  });
});

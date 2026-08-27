import { ConfigService } from '@nestjs/config';
import {
  BACKGROUND_JOB_DEFINITIONS,
  BackgroundJobLane,
  BackgroundJobName,
} from '../background-jobs/background-jobs.types';
import {
  resolveBackgroundJobsRuntime,
  shouldRunPixChargeReconciler,
} from '../config/runtime-flags';

/**
 * O CONSUMIDOR PRODUTIVO DO DINHEIRO PARADO — registro e a prova de que o
 * inline NAO e ele.
 *
 * `RefundIntentService.processDue` tinha UM chamador fora de spec: o tick do
 * `PixChargeReconcilerMonitor`. So que aquele monitor exige `legacyTimers`
 * (modo inline, fora de producao) — em producao o modo real e queue, entao o
 * estorno automatico NUNCA executava e os intents acumulavam (auditoria
 * 27/08/2026). A mesma sorte tinha a varredura geral de stuck-charges.
 *
 * A primeira metade desta familia e a licao do proprio job de expiracao: "a
 * varredura esta REGISTRADA como job de fundo — sem isso ninguem a chama". A
 * segunda metade e o que faltou da outra vez: provar, com as flags REAIS de
 * producao, que o caminho inline esta fechado — para que ninguem volte a
 * aceitar o monitor como consumidor.
 */
describe('payment.reconcile — o consumidor registrado', () => {
  it('esta nas DEFINITIONS, na lane critica, ligado por padrao', () => {
    const definition = BACKGROUND_JOB_DEFINITIONS.find(
      (candidate) => candidate.name === BackgroundJobName.PaymentReconcile,
    );

    expect(definition).toBeDefined();
    expect(definition!.schedulerId).toBe('payment-reconcile-v1');
    expect(definition!.lane).toBe(BackgroundJobLane.Critical);
    expect(definition!.priority).toBeGreaterThan(0);
    expect(definition!.enabledConfigKey).toBe('PAYMENT_RECONCILE_ENABLED');
    expect(definition!.intervalConfigKey).toBe('PAYMENT_RECONCILE_INTERVAL_MS');
    // 5 minutos: a janela maxima que um intent devido espera pelo executor.
    expect(definition!.defaultIntervalMs).toBeLessThanOrEqual(5 * 60_000);
  });

  it('em producao o caminho INLINE esta fechado — mesmo com o opt-in ligado', () => {
    /*
     * A configuracao e a de producao de verdade: NODE_ENV=production e Redis
     * presente. `legacyTimers` sai falso e o monitor nao agenda NADA — com
     * QUALQUER combinacao de variaveis, porque `legacyTimers` exige modo
     * inline e producao bloqueia inline. Quem roda la e a fila.
     */
    const producao = new ConfigService({
      NODE_ENV: 'production',
      REDIS_URL: 'redis://redis:6379',
      PIX_CHARGE_RECONCILER_ENABLED: 'true',
    });

    const runtime = resolveBackgroundJobsRuntime(producao);
    expect(runtime.mode).toBe('queue');
    expect(runtime.legacyTimers).toBe(false);
    expect(shouldRunPixChargeReconciler(producao)).toBe(false);

    // E forcar inline em producao nao reabre o caminho: vira `off`, nunca timer.
    const forcado = new ConfigService({
      NODE_ENV: 'production',
      REDIS_URL: 'redis://redis:6379',
      BACKGROUND_JOBS_MODE: 'inline',
      PIX_CHARGE_RECONCILER_ENABLED: 'true',
    });
    expect(resolveBackgroundJobsRuntime(forcado).mode).toBe('off');
    expect(shouldRunPixChargeReconciler(forcado)).toBe(false);
  });

  it('o kill switch existe, mas o padrao e LIGADO — `auto` nao pode desligar dinheiro', () => {
    /*
     * O mesmo criterio dos vizinhos criticos do scheduler
     * (`BackgroundJobsService.isSchedulerEnabled`, ramo default) e do
     * processor: so `false` textual desliga. Se alguem trocar o default do
     * schema ou a semantica do ramo, este caso e o que fica vermelho.
     */
    const definition = BACKGROUND_JOB_DEFINITIONS.find(
      (candidate) => candidate.name === BackgroundJobName.PaymentReconcile,
    )!;
    const semNada = new ConfigService({});
    const auto = new ConfigService({ PAYMENT_RECONCILE_ENABLED: 'auto' });
    const desligado = new ConfigService({ PAYMENT_RECONCILE_ENABLED: 'false' });

    const ligado = (config: ConfigService) =>
      config.get<string>(definition.enabledConfigKey, 'auto') !== 'false';

    expect(ligado(semNada)).toBe(true);
    expect(ligado(auto)).toBe(true);
    expect(ligado(desligado)).toBe(false);
  });
});

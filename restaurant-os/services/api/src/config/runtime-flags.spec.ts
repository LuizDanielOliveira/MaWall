import type { ConfigService } from '@nestjs/config';
import { resolveBackgroundJobsRuntime } from './runtime-flags';

/**
 * A decisao de modo aqui manda em TODOS os jobs de fundo. Errar para o lado
 * silencioso — declarar que nao ha Redis quando ha — nao gera erro: gera um
 * sistema que aceita trabalho e nunca o executa. Foi o que aconteceu em
 * desenvolvimento: `REDIS_HOST` configurado, `REDIS_URL` ausente, sync de
 * integracao parado em PENDING sem uma linha de log apontando a causa.
 */
function configWith(values: Record<string, string>): ConfigService {
  return {
    get: (key: string, fallback?: unknown) => values[key] ?? fallback,
  } as unknown as ConfigService;
}

describe('resolveBackgroundJobsRuntime', () => {
  /**
   * Documenta a INCONSISTENCIA, nao a endossa.
   *
   * `connectionOptions()` cai para `REDIS_HOST`/`REDIS_PORT` quando `REDIS_URL`
   * falta — logo, um ambiente com apenas `REDIS_HOST` sabe conectar e ainda
   * assim e classificado como "sem Redis". O resultado e modo `inline`, no qual
   * NENHUM job roda, e trabalho enfileirado fica PENDING sem erro.
   *
   * Uniformizar muda quando os jobs rodam em todo ambiente que hoje depende do
   * fallback (o de teste inclusive, onde `queue` passa a exigir
   * `REALTIME_REDIS_ADAPTER_ENABLED`). Este teste existe para que a mudanca,
   * quando vier, seja consciente — e nao um efeito colateral silencioso.
   */
  it('hoje IGNORA REDIS_HOST, mesmo sendo suficiente para conectar', () => {
    const runtime = resolveBackgroundJobsRuntime(
      configWith({ NODE_ENV: 'development', REDIS_HOST: 'localhost' }),
    );

    expect(runtime.mode).toBe('inline');
    expect(runtime.reason).toBe('development-fallback');
  });

  it('so REDIS_URL habilita a fila', () => {
    const runtime = resolveBackgroundJobsRuntime(
      configWith({
        NODE_ENV: 'development',
        REDIS_URL: 'redis://localhost:6379',
      }),
    );

    expect(runtime.mode).toBe('queue');
  });

  it('desliga em producao quando nao ha Redis', () => {
    const runtime = resolveBackgroundJobsRuntime(
      configWith({ NODE_ENV: 'production' }),
    );

    expect(runtime.mode).toBe('off');
    expect(runtime.reason).toBe('production-missing-redis');
  });

  it('cai para inline em desenvolvimento quando nao ha Redis algum', () => {
    const runtime = resolveBackgroundJobsRuntime(
      configWith({ NODE_ENV: 'development' }),
    );

    expect(runtime.mode).toBe('inline');
    expect(runtime.reason).toBe('development-fallback');
  });

  it('respeita o modo pedido explicitamente', () => {
    expect(
      resolveBackgroundJobsRuntime(
        configWith({
          NODE_ENV: 'development',
          REDIS_HOST: 'localhost',
          BACKGROUND_JOBS_MODE: 'off',
        }),
      ).mode,
    ).toBe('off');
  });

  it('nunca deixa producao usar o fallback inline nem com pedido explicito', () => {
    const runtime = resolveBackgroundJobsRuntime(
      configWith({ NODE_ENV: 'production', BACKGROUND_JOBS_MODE: 'inline' }),
    );

    expect(runtime.mode).toBe('off');
    expect(runtime.reason).toBe('production-inline-blocked');
  });
});

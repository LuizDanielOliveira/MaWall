import type { ConfigService } from '@nestjs/config';
import {
  resolveBackgroundJobsRuntime,
  shouldUseRealtimeRedis,
} from './runtime-flags';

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
  it('reconhece REDIS_HOST/REDIS_PORT como uma configuracao completa', () => {
    const runtime = resolveBackgroundJobsRuntime(
      configWith({
        NODE_ENV: 'development',
        REDIS_HOST: 'localhost',
        REDIS_PORT: '6379',
      }),
    );

    expect(runtime.mode).toBe('queue');
    expect(runtime.reason).toBe('queue-configured');
  });

  it('REDIS_URL habilita a fila', () => {
    const runtime = resolveBackgroundJobsRuntime(
      configWith({
        NODE_ENV: 'development',
        REDIS_URL: 'redis://localhost:6379',
      }),
    );

    expect(runtime.mode).toBe('queue');
  });

  it('usa o mesmo contrato Redis no modo auto do realtime', () => {
    expect(
      shouldUseRealtimeRedis(
        configWith({ REDIS_HOST: 'localhost', REDIS_PORT: '6379' }),
      ),
    ).toBe(true);
    expect(shouldUseRealtimeRedis(configWith({}))).toBe(false);
  });

  it('falha fechado para configuracao Redis parcial ou conflitante', () => {
    expect(() =>
      resolveBackgroundJobsRuntime(
        configWith({ NODE_ENV: 'development', REDIS_HOST: 'localhost' }),
      ),
    ).toThrow('REDIS_HOST e REDIS_PORT');
    expect(() =>
      resolveBackgroundJobsRuntime(
        configWith({
          NODE_ENV: 'development',
          REDIS_URL: 'redis://redis-a:6379',
          REDIS_HOST: 'redis-b',
          REDIS_PORT: '6379',
        }),
      ),
    ).toThrow('divergem');
  });

  it('nao deixa queue explicito esconder Redis ausente em producao', () => {
    const runtime = resolveBackgroundJobsRuntime(
      configWith({
        NODE_ENV: 'production',
        BACKGROUND_JOBS_MODE: 'queue',
      }),
    );

    expect(runtime.mode).toBe('off');
    expect(runtime.reason).toBe('production-missing-redis');
    expect(runtime.producer).toBe(false);
    expect(runtime.consumer).toBe(false);
  });

  it('realtime explicitamente ligado exige endpoint Redis', () => {
    expect(() =>
      shouldUseRealtimeRedis(
        configWith({ REALTIME_REDIS_ADAPTER_ENABLED: 'true' }),
      ),
    ).toThrow('Redis nao configurado');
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
          REDIS_PORT: '6379',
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

import { NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { PrismaService } from '../database/prisma.service';
import type { OutboxObservabilityService } from '../domain-events/outbox-observability.service';
import {
  MetricsService,
  type OutboxReadinessStatus,
} from '../observability/metrics.service';
import { HealthController } from './health.controller';

describe('HealthController', () => {
  const config = {
    get: (_key: string, fallback: number) => fallback,
  } as ConfigService;

  function outboxFixture(
    status: OutboxReadinessStatus = {
      enabled: false,
      ready: true,
      reason: 'disabled',
      snapshotAgeSeconds: 0,
    },
  ) {
    const refreshNow = jest.fn(() => Promise.resolve());
    const getReadiness = jest.fn(() => status);
    return {
      refreshNow,
      getReadiness,
      service: {
        refreshNow,
        getReadiness,
      } as unknown as OutboxObservabilityService,
    };
  }

  it('registra disponibilidade e latência do banco no readiness', async () => {
    const prisma = {
      $queryRaw: jest.fn().mockResolvedValue([{ '?column?': 1 }]),
    } as unknown as PrismaService;
    const metrics = new MetricsService();
    const outbox = outboxFixture();
    const controller = new HealthController(
      prisma,
      metrics,
      config,
      outbox.service,
    );

    const result = await controller.ready();

    expect(result.status).toBe('ok');
    expect(result.database).toBe('connected');
    expect(result.checks.database.status).toBe('up');
    expect(result.checks.database.durationMs).toBeGreaterThanOrEqual(0);
    expect(outbox.refreshNow).not.toHaveBeenCalled();
    expect(metrics.renderPrometheus()).toContain(
      'restaurant_os_dependency_ready{dependency="database"} 1',
    );
  });

  it('publica o último estado indisponível e responde 503', async () => {
    const prisma = {
      $queryRaw: jest.fn().mockRejectedValue(new Error('offline')),
    } as unknown as PrismaService;
    const metrics = new MetricsService();
    const outbox = outboxFixture();
    const controller = new HealthController(
      prisma,
      metrics,
      config,
      outbox.service,
    );

    await expect(controller.ready()).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    expect(metrics.renderPrometheus()).toContain(
      'restaurant_os_dependency_ready{dependency="database"} 0',
    );
    expect(outbox.refreshNow).not.toHaveBeenCalled();
  });

  it('responde 503 enquanto existir publisher em quarentena distribuida', async () => {
    const prisma = {
      $queryRaw: jest.fn().mockResolvedValue([{ '?column?': 1 }]),
    } as unknown as PrismaService;
    const metrics = new MetricsService();
    const outbox = outboxFixture({
      enabled: true,
      ready: false,
      reason: 'publisher_quarantined',
      snapshotAgeSeconds: 0,
    });
    const controller = new HealthController(
      prisma,
      metrics,
      config,
      outbox.service,
    );

    let failure: unknown;
    try {
      await controller.outboxOperations();
    } catch (error) {
      failure = error;
    }

    expect(failure).toBeInstanceOf(ServiceUnavailableException);
    const response = (failure as ServiceUnavailableException).getResponse();
    expect(response).toHaveProperty('status', 'error');
    expect(response).toHaveProperty('component', 'outbox');
    expect(response).toHaveProperty('outbox', 'unavailable');
    expect(response).toHaveProperty('reason', 'publisher_quarantined');
    expect(metrics.renderPrometheus()).toContain(
      'restaurant_os_dependency_ready{dependency="outbox"} 0',
    );
  });

  /**
   * A rota de outbox e a unica de health que EXECUTA trabalho (refreshNow
   * agrega sobre OutboxEvent). Aberta, virava amplificacao barata e revelava o
   * estado do pipeline. Passou a exigir o mesmo METRICS_TOKEN das metricas.
   */
  describe('autorizacao da rota operacional de outbox', () => {
    function controllerWith(environment: Record<string, string>) {
      const prisma = {
        $queryRaw: jest.fn().mockResolvedValue([{ '?column?': 1 }]),
      } as unknown as PrismaService;
      const outbox = outboxFixture();
      const scopedConfig = {
        get: (key: string, fallback: unknown) => environment[key] ?? fallback,
      } as unknown as ConfigService;
      return {
        controller: new HealthController(
          prisma,
          new MetricsService(),
          scopedConfig,
          outbox.service,
        ),
        outbox,
      };
    }

    it('some em producao quando METRICS_TOKEN nao esta configurado', async () => {
      const { controller, outbox } = controllerWith({ NODE_ENV: 'production' });

      await expect(
        controller.outboxOperations(undefined),
      ).rejects.toBeInstanceOf(NotFoundException);
      // Falha fechada ANTES de tocar o banco.
      expect(outbox.refreshNow).not.toHaveBeenCalled();
    });

    it('recusa token errado sem revelar que a rota existe', async () => {
      const { controller, outbox } = controllerWith({
        NODE_ENV: 'production',
        METRICS_TOKEN: 'a'.repeat(40),
      });

      await expect(
        controller.outboxOperations('Bearer token-errado'),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(outbox.refreshNow).not.toHaveBeenCalled();
    });

    it('aceita o token correto', async () => {
      const token = 'b'.repeat(40);
      const { controller, outbox } = controllerWith({
        NODE_ENV: 'production',
        METRICS_TOKEN: token,
      });

      const response = await controller.outboxOperations(`Bearer ${token}`);
      expect(response).toHaveProperty('status', 'ok');
      expect(outbox.refreshNow).toHaveBeenCalledTimes(1);
    });

    it('permanece aberta em desenvolvimento sem token', async () => {
      const { controller } = controllerWith({ NODE_ENV: 'development' });
      await expect(
        controller.outboxOperations(undefined),
      ).resolves.toHaveProperty('status', 'ok');
    });
  });

  /**
   * Rastreabilidade de release. O valor desta rota depende inteiramente de ela
   * nao mentir: uma procedencia inventada e pior que procedencia nenhuma,
   * porque a sonda de deploy passaria a aprovar promocoes sem base.
   */
  describe('identidade do artefato publicado', () => {
    function controllerWith(environment: Record<string, string>) {
      const scopedConfig = {
        get: (key: string, fallback: unknown) => environment[key] ?? fallback,
      } as unknown as ConfigService;
      return new HealthController(
        {} as unknown as PrismaService,
        new MetricsService(),
        scopedConfig,
        outboxFixture().service,
      );
    }

    it('some em producao quando METRICS_TOKEN nao esta configurado', () => {
      const controller = controllerWith({ NODE_ENV: 'production' });
      expect(() => controller.version(undefined)).toThrow(NotFoundException);
    });

    it('recusa token errado sem revelar que a rota existe', () => {
      const controller = controllerWith({
        NODE_ENV: 'production',
        METRICS_TOKEN: 'a'.repeat(40),
        APP_GIT_SHA: 'c'.repeat(40),
      });
      expect(() => controller.version('Bearer token-errado')).toThrow(
        NotFoundException,
      );
    });

    it('encurta o commit e declara de onde ele veio', () => {
      const controller = controllerWith({
        NODE_ENV: 'development',
        APP_GIT_SHA: '4fdbbbf561cd6db5883cace22fc64d494e1df585',
        APP_BUILD_AT: '2026-07-28T12:00:00.000Z',
      });

      const result = controller.version(undefined);

      expect(result.commit).toBe('4fdbbbf561cd');
      expect(result.commitSource).toBe('APP_GIT_SHA');
      expect(result.builtAt).toBe('2026-07-28T12:00:00.000Z');
    });

    it('usa o commit da Railway quando APP_GIT_SHA nao foi declarado', () => {
      const controller = controllerWith({
        NODE_ENV: 'development',
        RAILWAY_GIT_COMMIT_SHA: 'abcdef0123456789abcdef0123456789abcdef01',
      });

      const result = controller.version(undefined);

      expect(result.commit).toBe('abcdef012345');
      expect(result.commitSource).toBe('RAILWAY_GIT_COMMIT_SHA');
    });

    it('deixa APP_GIT_SHA vencer a variavel da plataforma', () => {
      const controller = controllerWith({
        NODE_ENV: 'development',
        APP_GIT_SHA: '1111111111111111111111111111111111111111',
        RAILWAY_GIT_COMMIT_SHA: '2222222222222222222222222222222222222222',
      });

      const result = controller.version(undefined);

      expect(result.commit).toBe('111111111111');
      expect(result.commitSource).toBe('APP_GIT_SHA');
    });

    it('admite nao saber em vez de inventar procedencia', () => {
      const controller = controllerWith({ NODE_ENV: 'development' });

      const result = controller.version(undefined);

      // `null` e nao `'unknown'`: a sonda precisa conseguir distinguir build
      // sem procedencia de um commit que por acaso se chamasse assim.
      expect(result.commit).toBeNull();
      expect(result.commitSource).toBeNull();
      expect(result.builtAt).toBeNull();
    });

    it('ignora espaco em branco vindo do painel de variaveis', () => {
      const controller = controllerWith({
        NODE_ENV: 'development',
        APP_GIT_SHA: '   ',
        RAILWAY_GIT_COMMIT_SHA: 'fedcba9876543210fedcba9876543210fedcba98',
      });

      const result = controller.version(undefined);

      expect(result.commit).toBe('fedcba987654');
      expect(result.commitSource).toBe('RAILWAY_GIT_COMMIT_SHA');
    });

    it('publica o fingerprint da configuracao nao-secreta', () => {
      const result = controllerWith({
        NODE_ENV: 'development',
        BACKGROUND_JOBS_MODE: 'queue',
      }).version(undefined);

      expect(result.configFingerprint).toMatch(/^[0-9a-f]{16}$/);
    });

    it('fingerprint muda com configuracao e ignora segredo', () => {
      const baseline = controllerWith({
        NODE_ENV: 'development',
        BACKGROUND_JOBS_MODE: 'queue',
      }).version(undefined).configFingerprint;

      const withOtherConfig = controllerWith({
        NODE_ENV: 'development',
        BACKGROUND_JOBS_MODE: 'inline',
      }).version(undefined).configFingerprint;

      // Segredos trocados, configuracao identica: o hash NAO pode se mover —
      // se movesse, ele seria um oraculo sobre o valor do segredo.
      const withSecrets = controllerWith({
        NODE_ENV: 'development',
        BACKGROUND_JOBS_MODE: 'queue',
        DATABASE_URL: 'postgresql://app@host:5432/restaurant_os',
        METRICS_TOKEN: '',
        JWT_ACCESS_SECRET: 'x'.repeat(40),
      }).version(undefined).configFingerprint;

      expect(withOtherConfig).not.toBe(baseline);
      expect(withSecrets).toBe(baseline);
    });
  });
});

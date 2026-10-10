import { NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { Response } from 'express';
import type { BackgroundJobsService } from '../background-jobs/background-jobs.service';
import type { PrismaService } from '../database/prisma.service';
import type { OutboxObservabilityService } from '../domain-events/outbox-observability.service';
import {
  FLEET_ROSTER,
  type FleetMember,
  type FleetProcessRole,
  fleetCapabilitySnapshot,
} from '../observability/fleet-registry';
import type {
  FleetRegistryService,
  FleetRegistrySnapshot,
} from '../observability/fleet-registry.service';
import {
  MetricsService,
  type OutboxReadinessStatus,
} from '../observability/metrics.service';
import type { WebPushTransport } from '../operational-alerts/alert-push.transport';
import { HealthController } from './health.controller';

/**
 * `expect.stringContaining` dentro de um objeto e `any`, e `any` num literal e
 * exatamente o que o orcamento de `no-unsafe-assignment` conta. O detalhe do
 * problema e uma string: comparar string com string nao precisa de matcher.
 */
function detalhesDosProblemas(
  problems: ReadonlyArray<{ detail?: string }>,
): string {
  return problems.map((problem) => problem.detail ?? '').join(' | ');
}

function asRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object') {
    throw new TypeError('Expected health response object.');
  }
  return value as Record<string, unknown>;
}

async function readinessFailure(
  controller: HealthController,
): Promise<Record<string, unknown>> {
  try {
    await controller.ready();
  } catch (error) {
    if (!(error instanceof ServiceUnavailableException)) throw error;
    return asRecord(error.getResponse());
  }
  throw new Error('Expected readiness to fail.');
}

describe('HealthController', () => {
  const config = {
    get: (_key: string, fallback: number) => fallback,
  } as ConfigService;

  /**
   * Registro de frota vazio: os testes abaixo julgam readiness e outbox, e para
   * eles a frota e so uma dependencia do construtor. Os testes que julgam a
   * frota de verdade passam o proprio dublê.
   */
  function fleetFixture(
    snapshot: {
      configured: boolean;
      members: FleetMember[];
      error: FleetRegistrySnapshot['error'];
    } = { configured: false, members: [], error: null },
  ) {
    return {
      readFleet: jest.fn(() => Promise.resolve(snapshot)),
    } as unknown as FleetRegistryService;
  }

  /**
   * O canal de aviso do restaurante, como a sonda o enxerga.
   *
   * O default e PRONTO porque a maioria dos testes desta suite fala de outra
   * coisa; os que falam do canal passam o estado explicitamente.
   */
  function alertPushFixture(
    diagnostico: {
      estado: 'PRONTO' | 'SEM_CHAVE' | 'CHAVE_INVALIDA';
      ausentes: string[];
    } = { estado: 'PRONTO', ausentes: [] },
  ): WebPushTransport {
    return {
      nome: 'WEB_PUSH',
      configurado: diagnostico.estado === 'PRONTO',
      diagnostico: () => ({
        ...diagnostico,
        configurado: diagnostico.estado === 'PRONTO',
      }),
    } as unknown as WebPushTransport;
  }

  function backgroundJobsFixture(
    overrides: Record<string, unknown> = {},
  ): BackgroundJobsService {
    const status = {
      ready: true,
      mode: 'queue',
      role: 'api',
      topology: 'lanes',
      reason: 'queue-configured',
      producer: {
        enabled: true,
        state: 'up',
        schedulersSyncedAt: new Date().toISOString(),
        queues: ['background-critical-v1'],
      },
      worker: {
        enabled: false,
        state: 'not-applicable',
        ownedLanes: [],
        queues: [],
      },
      operational: {
        state: 'up',
        ready: true,
        heartbeatAgeSeconds: 2,
        oldestPendingAgeSeconds: 7,
        schedulerLagSeconds: {
          'public-order.expire': 0,
          'outbox.relay': 3,
        },
      },
      ...overrides,
    };
    return {
      status: jest.fn(() => status),
    } as unknown as BackgroundJobsService;
  }

  function responseFixture() {
    const status = jest.fn();
    return {
      response: { status } as unknown as Response,
      status,
    };
  }

  const ROLE_BY_COMPONENT: Record<string, FleetProcessRole> = {
    api: 'api',
    'worker-critical': 'critical',
    'worker-outbound': 'outbound',
    'worker-analytics': 'analytics',
    'kafka-consumer': 'kafka',
  };

  function healthyFleetMembers(now = new Date()): FleetMember[] {
    return FLEET_ROSTER.map((entry, index) => ({
      component: entry.component,
      role: ROLE_BY_COMPONENT[entry.component],
      instance: `healthy-${index}`,
      commit: '8dcc130b0f5a4c1e7d2b9a6e3f8c4d1b2a7e5c90',
      commitSource: 'RAILWAY_GIT_COMMIT_SHA',
      builtAt: '2026-08-08T22:00:00.000Z',
      configFingerprint: 'abc123def4567890',
      migrationHead: '20260811180000_desistencia_do_cliente',
      schemaFingerprint: 'sha256:1234567890abcdef',
      startedAt: '2026-08-08T22:30:00.000Z',
      seenAt: now.toISOString(),
    }));
  }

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
      probeReadiness: jest.fn().mockResolvedValue([{ '?column?': 1 }]),
    } as unknown as PrismaService;
    const metrics = new MetricsService();
    const outbox = outboxFixture();
    const controller = new HealthController(
      prisma,
      metrics,
      config,
      outbox.service,
      fleetFixture(),
      backgroundJobsFixture(),
      alertPushFixture(),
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

  /**
   * O CANAL DE AVISO FICA VISIVEL — sem derrubar o conteiner.
   *
   * Ate 15/08/2026 a unica forma de descobrir que as chaves VAPID nunca
   * existiram em producao era ler o codigo: o transporte nascia desligado em
   * silencio e nenhuma rota respondia "o restaurante consegue avisar alguem?".
   *
   * E ele NAO reprova a readiness de proposito. Um canal de aviso desligado nao
   * impede ninguem de vender; derrubar o processo por causa dele trocaria
   * "ninguem e avisado" por "ninguem e atendido" — que e um estrago maior, e
   * numa sexta a noite.
   */
  it('publica o canal de aviso desligado sem reprovar a readiness', async () => {
    const prisma = {
      probeReadiness: jest.fn().mockResolvedValue([{ '?column?': 1 }]),
    } as unknown as PrismaService;
    const controller = new HealthController(
      prisma,
      new MetricsService(),
      config,
      outboxFixture().service,
      fleetFixture(),
      backgroundJobsFixture(),
      alertPushFixture({
        estado: 'SEM_CHAVE',
        ausentes: ['VAPID_PUBLIC_KEY', 'VAPID_PRIVATE_KEY', 'VAPID_SUBJECT'],
      }),
    );

    const result = await controller.ready();

    expect(result.status).toBe('ok');
    expect(result.checks.alertChannel).toEqual({
      status: 'down',
      state: 'SEM_CHAVE',
      missing: ['VAPID_PUBLIC_KEY', 'VAPID_PRIVATE_KEY', 'VAPID_SUBJECT'],
    });
  });

  it('reporta o canal de aviso pronto quando as chaves existem', async () => {
    const prisma = {
      probeReadiness: jest.fn().mockResolvedValue([{ '?column?': 1 }]),
    } as unknown as PrismaService;
    const controller = new HealthController(
      prisma,
      new MetricsService(),
      config,
      outboxFixture().service,
      fleetFixture(),
      backgroundJobsFixture(),
      alertPushFixture(),
    );

    const result = await controller.ready();

    expect(result.checks.alertChannel).toEqual({
      status: 'up',
      state: 'PRONTO',
      missing: [],
    });
  });

  it('publica o último estado indisponível e responde 503', async () => {
    const prisma = {
      probeReadiness: jest.fn().mockRejectedValue(new Error('offline')),
    } as unknown as PrismaService;
    const metrics = new MetricsService();
    const outbox = outboxFixture();
    const controller = new HealthController(
      prisma,
      metrics,
      config,
      outbox.service,
      fleetFixture(),
      backgroundJobsFixture(),
      alertPushFixture(),
    );

    await expect(controller.ready()).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    expect(metrics.renderPrometheus()).toContain(
      'restaurant_os_dependency_ready{dependency="database"} 0',
    );
    expect(outbox.refreshNow).not.toHaveBeenCalled();
  });

  it('mantem a API viva com worker morto: /health e /health/live nao tocam dependencias', () => {
    const prisma = {
      probeReadiness: jest.fn(() => {
        throw new Error('liveness nao pode tocar o banco');
      }),
    } as unknown as PrismaService;
    const fleet = fleetFixture();
    const jobs = backgroundJobsFixture();
    const probeReadiness = jest.spyOn(prisma, 'probeReadiness');
    const readFleet = jest.spyOn(fleet, 'readFleet');
    const jobsStatus = jest.spyOn(jobs, 'status');
    const controller = new HealthController(
      prisma,
      new MetricsService(),
      config,
      outboxFixture().service,
      fleet,
      jobs,
      alertPushFixture(),
    );

    expect(controller.check()).toMatchObject({ status: 'ok' });
    expect(controller.live()).toMatchObject({ status: 'ok' });
    expect(probeReadiness).not.toHaveBeenCalled();
    expect(readFleet).not.toHaveBeenCalled();
    expect(jobsStatus).not.toHaveBeenCalled();
  });

  /**
   * `producer.state` oscila com o Redis (`client.on('close')` -> down). Nada no
   * caminho da requisicao usa o producer, entao ele nao reprova a readiness;
   * a metrica continua medindo o pipeline inteiro, e `/health/fleet` reprova.
   */
  it('producer de jobs caido nao reprova readiness, mas a metrica e /health/fleet acusam', async () => {
    const prisma = {
      probeReadiness: jest.fn().mockResolvedValue([{ '?column?': 1 }]),
    } as unknown as PrismaService;
    const metrics = new MetricsService();
    const scopedConfig = {
      get: (key: string, fallback: unknown) =>
        key === 'NODE_ENV'
          ? 'production'
          : key === 'METRICS_TOKEN'
            ? 'certo'
            : fallback,
    } as unknown as ConfigService;
    const controller = new HealthController(
      prisma,
      metrics,
      scopedConfig,
      outboxFixture().service,
      fleetFixture({
        configured: true,
        members: healthyFleetMembers(),
        error: null,
      }),
      backgroundJobsFixture({
        ready: false,
        producer: { enabled: true, state: 'down' },
      }),
      alertPushFixture(),
    );
    const http = responseFixture();

    await expect(controller.ready()).resolves.toMatchObject({
      status: 'ok',
      checks: { backgroundJobs: { status: 'up', producerState: 'down' } },
    });
    expect(metrics.renderPrometheus()).toContain(
      'restaurant_os_dependency_ready{dependency="background_jobs"} 0',
    );
    const frota = await controller.fleet('Bearer certo', http.response);
    expect(http.status).toHaveBeenCalledWith(503);
    expect(frota.problems).toContainEqual(
      expect.objectContaining({ kind: 'jobs-unready' }),
    );
    // "A FILA NAO ESTA PRONTA" NAO E UM DIAGNOSTICO. Aqui a topologia esta
    // correta e o que caiu foi o produtor (Redis): `mode=` e `reason=`
    // continuariam dizendo `queue` e `queue-configured` — a configuracao que
    // esta CERTA. Sem `causa=`, um episodio destes chega ao dono como uma
    // frase que serve para cinco problemas diferentes, e foi o que aconteceu
    // num alerta de 55 minutos as 23:00 em 08/09/2026.
    expect(detalhesDosProblemas(frota.problems)).toContain(
      'causa=producer-down',
    );
  });

  it('reprova readiness e fleet quando jobs estao mode=off', async () => {
    const prisma = {
      probeReadiness: jest.fn().mockResolvedValue([{ '?column?': 1 }]),
    } as unknown as PrismaService;
    const scopedConfig = {
      get: (key: string, fallback: unknown) =>
        key === 'NODE_ENV'
          ? 'production'
          : key === 'METRICS_TOKEN'
            ? 'certo'
            : fallback,
    } as unknown as ConfigService;
    const controller = new HealthController(
      prisma,
      new MetricsService(),
      scopedConfig,
      outboxFixture().service,
      fleetFixture({
        configured: true,
        members: healthyFleetMembers(),
        error: null,
      }),
      backgroundJobsFixture({
        ready: false,
        mode: 'off',
        reason: 'explicitly-disabled',
        producer: { enabled: false, state: 'not-applicable' },
      }),
      alertPushFixture(),
    );
    const http = responseFixture();

    await expect(controller.ready()).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    const fleet = await controller.fleet('Bearer certo', http.response);
    expect(fleet.ok).toBe(false);
    expect(
      fleet.problems.some((problem) => problem.kind === 'jobs-unready'),
    ).toBe(true);
    // Aqui a causa e a topologia, e ela precisa se distinguir do Redis caido:
    // uma se resolve no painel, a outra na infraestrutura.
    expect(detalhesDosProblemas(fleet.problems)).toContain(
      'causa=mode-not-queue',
    );
    expect(http.status).toHaveBeenCalledWith(503);
  });

  /**
   * Frota incompleta NAO reprova a readiness — reprova `/health/fleet`.
   * Ate 02/09/2026 este teste afirmava o contrario (e era ele que congelava o
   * P0: worker morto derrubava a loja). A frota tem rota propria e vigia.
   */
  it('frota incompleta reprova /health/fleet, e a readiness da API segue aprovada', async () => {
    const prisma = {
      probeReadiness: jest.fn().mockResolvedValue([{ '?column?': 1 }]),
    } as unknown as PrismaService;
    const metrics = new MetricsService();
    const scopedConfig = {
      get: (key: string, fallback: unknown) =>
        key === 'NODE_ENV'
          ? 'production'
          : key === 'METRICS_TOKEN'
            ? 'certo'
            : fallback,
    } as unknown as ConfigService;
    const incomplete = healthyFleetMembers().filter(
      (member) => member.role !== 'critical',
    );
    const controller = new HealthController(
      prisma,
      metrics,
      scopedConfig,
      outboxFixture().service,
      fleetFixture({ configured: true, members: incomplete, error: null }),
      backgroundJobsFixture(),
      alertPushFixture(),
    );
    const http = responseFixture();

    await expect(controller.ready()).resolves.toMatchObject({ status: 'ok' });
    const frota = await controller.fleet('Bearer certo', http.response);
    expect(http.status).toHaveBeenCalledWith(503);
    expect(frota.problems).toContainEqual(
      expect.objectContaining({
        kind: 'missing',
        component: 'worker-critical',
      }),
    );
    // A metrica da frota mudou de casa junto com o julgamento.
    expect(metrics.renderPrometheus()).toContain(
      'restaurant_os_dependency_ready{dependency="fleet"} 0',
    );
  });

  it('heartbeat expirado do worker-critical aparece em /health/fleet, nao na readiness', async () => {
    const prisma = {
      probeReadiness: jest.fn().mockResolvedValue([{ '?column?': 1 }]),
    } as unknown as PrismaService;
    const scopedConfig = {
      get: (key: string, fallback: unknown) =>
        key === 'NODE_ENV'
          ? 'production'
          : key === 'METRICS_TOKEN'
            ? 'certo'
            : fallback,
    } as unknown as ConfigService;
    const stale = healthyFleetMembers();
    stale[1] = {
      ...stale[1],
      seenAt: new Date(Date.now() - 5 * 60_000).toISOString(),
    };
    const controller = new HealthController(
      prisma,
      new MetricsService(),
      scopedConfig,
      outboxFixture().service,
      fleetFixture({ configured: true, members: stale, error: null }),
      backgroundJobsFixture(),
      alertPushFixture(),
    );
    const http = responseFixture();

    await expect(controller.ready()).resolves.toMatchObject({ status: 'ok' });
    const frota = await controller.fleet('Bearer certo', http.response);
    expect(http.status).toHaveBeenCalledWith(503);
    expect(frota.problems).toContainEqual(
      expect.objectContaining({ kind: 'stale', component: 'worker-critical' }),
    );
  });

  it('capacidades de release divergentes entre API e workers reprovam /health/fleet com a chave nomeada', async () => {
    const prisma = {
      probeReadiness: jest.fn().mockResolvedValue([{ '?column?': 1 }]),
    } as unknown as PrismaService;
    const metrics = new MetricsService();
    const scopedConfig = {
      get: (key: string, fallback: unknown) =>
        key === 'NODE_ENV'
          ? 'production'
          : key === 'METRICS_TOKEN'
            ? 'certo'
            : fallback,
    } as unknown as ConfigService;
    // A leitura de 26/09/2026: PUBLIC_DELIVERY true so na API.
    const members = healthyFleetMembers().map((member) => ({
      ...member,
      releaseCapabilities: fleetCapabilitySnapshot({
        PUBLIC_DELIVERY: member.component === 'api' ? 'true' : 'false',
        PUBLIC_ADDRESS_MAP: 'true',
      }),
    }));
    const controller = new HealthController(
      prisma,
      metrics,
      scopedConfig,
      outboxFixture().service,
      fleetFixture({ configured: true, members, error: null }),
      backgroundJobsFixture(),
      alertPushFixture(),
    );
    const http = responseFixture();

    const frota = await controller.fleet('Bearer certo', http.response);
    expect(http.status).toHaveBeenCalledWith(503);
    expect(frota.ok).toBe(false);
    expect(frota.capabilityDrift).toEqual([
      {
        key: 'PUBLIC_DELIVERY',
        values: [
          {
            value: 'false',
            components: [
              'kafka-consumer',
              'worker-analytics',
              'worker-critical',
              'worker-outbound',
            ],
          },
          { value: 'true', components: ['api'] },
        ],
      },
    ]);
    expect(frota.problems).toContainEqual(
      expect.objectContaining({ kind: 'capability-drift', component: '*' }),
    );
    const impressoes = new Set(
      frota.members.map((member) => member.capabilityFingerprint),
    );
    expect(impressoes.size).toBe(2);
    // Nenhum nome de capacidade vira CHAVE do corpo: so valor de `key`.
    expect(Object.keys(frota.members[0])).not.toContain('PUBLIC_ADDRESS_MAP');
    // Deriva de capacidade nao e indisponibilidade: a metrica fica em 1.
    expect(metrics.renderPrometheus()).toContain(
      'restaurant_os_dependency_ready{dependency="fleet"} 1',
    );
  });

  it('aprova readiness de producao com DB e topologia de jobs, sem frota no corpo', async () => {
    const prisma = {
      probeReadiness: jest.fn().mockResolvedValue([{ '?column?': 1 }]),
    } as unknown as PrismaService;
    const metrics = new MetricsService();
    const scopedConfig = {
      get: (key: string, fallback: unknown) =>
        key === 'NODE_ENV' ? 'production' : fallback,
    } as unknown as ConfigService;
    const controller = new HealthController(
      prisma,
      metrics,
      scopedConfig,
      outboxFixture().service,
      fleetFixture({
        configured: true,
        members: healthyFleetMembers(),
        error: null,
      }),
      backgroundJobsFixture(),
      alertPushFixture(),
    );

    const result = await controller.ready();

    expect(result).toMatchObject({
      status: 'ok',
      checks: {
        database: { status: 'up' },
        backgroundJobs: { status: 'up' },
      },
    });
    expect(result.checks).not.toHaveProperty('fleet');
    expect(metrics.renderPrometheus()).not.toContain('dependency="fleet"');
  });

  /**
   * A PERGUNTA DA READINESS E "ESTE PROCESSO CONSEGUE SERVIR HTTP?" — E SO ELA.
   *
   * Ate 02/09/2026 `/api/health/ready` (healthcheckPath da Railway) exigia os
   * cinco processos do FLEET_ROSTER vivos E o snapshot operacional dos jobs
   * (heartbeat de TODAS as lanes de worker, lag, DLQ recente). Um
   * worker-analytics em OOM — que nao participa de nenhum pedido — derrubava
   * a readiness da API que estava gravando pedidos com banco em 2 ms
   * (CACE-01). A saude da frota continua existindo, em `/health/fleet`.
   */
  it('worker morto nao derruba a loja: readiness aprova com worker-analytics ausente e snapshot dos jobs reprovado', async () => {
    const prisma = {
      probeReadiness: jest.fn().mockResolvedValue([{ '?column?': 1 }]),
    } as unknown as PrismaService;
    const scopedConfig = {
      get: (key: string, fallback: unknown) =>
        key === 'NODE_ENV'
          ? 'production'
          : key === 'METRICS_TOKEN'
            ? 'certo'
            : fallback,
    } as unknown as ConfigService;
    const semAnalytics = healthyFleetMembers().filter(
      (member) => member.role !== 'analytics',
    );
    const controller = new HealthController(
      prisma,
      new MetricsService(),
      scopedConfig,
      outboxFixture().service,
      fleetFixture({ configured: true, members: semAnalytics, error: null }),
      backgroundJobsFixture({
        // `ready` agrega heartbeat das lanes: sem o worker, ele reprova.
        ready: false,
        operational: {
          state: 'up',
          ready: false,
          heartbeatAgeSeconds: 400,
          oldestPendingAgeSeconds: 900,
          schedulerLagSeconds: {},
        },
      }),
      alertPushFixture(),
    );
    const http = responseFixture();

    await expect(controller.ready()).resolves.toMatchObject({
      status: 'ok',
      database: 'connected',
      checks: { database: { status: 'up' }, backgroundJobs: { status: 'up' } },
    });
    // A frota continua reprovando ONDE ela e julgada.
    const frota = await controller.fleet('Bearer certo', http.response);
    expect(http.status).toHaveBeenCalledWith(503);
    expect(frota.problems).toContainEqual(
      expect.objectContaining({
        kind: 'missing',
        component: 'worker-analytics',
      }),
    );
    expect(frota.problems).toContainEqual(
      expect.objectContaining({ kind: 'jobs-unready' }),
    );
  });

  /**
   * Redis piscando nao e "a API nao consegue servir". O registro de frota mora
   * no MESMO Redis do BullMQ (87k chaves em producao, SCAN de ate 200 rodadas
   * com deadline de 2 s): um failover de 5 s no pico do almoco virava 503 no
   * healthcheckPath (CACE-06). A readiness nem le o registro — o SCAN custa e
   * nao responde a pergunta dela.
   */
  it('Redis da frota mudo nao reprova readiness, e a readiness nem le o registro', async () => {
    const prisma = {
      probeReadiness: jest.fn().mockResolvedValue([{ '?column?': 1 }]),
    } as unknown as PrismaService;
    const scopedConfig = {
      get: (key: string, fallback: unknown) =>
        key === 'NODE_ENV' ? 'production' : fallback,
    } as unknown as ConfigService;
    const fleet = fleetFixture({
      configured: true,
      members: [],
      error: {
        errorType: 'Error',
        errorCode: 'FLEET_REGISTRY_TIMEOUT',
        errorFingerprint: 'a'.repeat(64),
      },
    });
    const readFleet = jest.spyOn(fleet, 'readFleet');
    const controller = new HealthController(
      prisma,
      new MetricsService(),
      scopedConfig,
      outboxFixture().service,
      fleet,
      backgroundJobsFixture(),
      alertPushFixture(),
    );

    await expect(controller.ready()).resolves.toMatchObject({ status: 'ok' });
    expect(readFleet).not.toHaveBeenCalled();
  });

  /**
   * O corpo do 503 e PUBLICO (o balanceador sonda antes de existir sessao).
   * Ele nao pode carregar o inventario dos cinco processos, o que cada um faz
   * e o nome do servico Railway correspondente — isso e `/health/fleet`, que
   * exige METRICS_TOKEN exatamente por esse motivo (CACE-10).
   */
  it('corpo publico do 503 nao expoe topologia interna nem nomes de servico Railway', async () => {
    const prisma = {
      probeReadiness: jest.fn().mockResolvedValue([{ '?column?': 1 }]),
    } as unknown as PrismaService;
    const scopedConfig = {
      get: (key: string, fallback: unknown) =>
        key === 'NODE_ENV' ? 'production' : fallback,
    } as unknown as ConfigService;
    const incompleta = healthyFleetMembers().filter(
      (member) => member.role !== 'critical',
    );
    const controller = new HealthController(
      prisma,
      new MetricsService(),
      scopedConfig,
      outboxFixture().service,
      fleetFixture({ configured: true, members: incompleta, error: null }),
      backgroundJobsFixture({
        ready: false,
        mode: 'off',
        reason: 'explicitly-disabled',
        producer: { enabled: false, state: 'not-applicable' },
      }),
      alertPushFixture(),
    );

    const corpo = JSON.stringify(await readinessFailure(controller));

    expect(corpo).not.toContain('Railway');
    expect(corpo).not.toContain('railwayService');
    expect(corpo).not.toContain('worker-critical');
    expect(corpo).not.toContain('kafka-consumer');
    expect(corpo).not.toContain('detail');
  });

  it('responde 503 enquanto existir publisher em quarentena distribuida', async () => {
    const prisma = {
      probeReadiness: jest.fn().mockResolvedValue([{ '?column?': 1 }]),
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
      fleetFixture(),
      backgroundJobsFixture(),
      alertPushFixture(),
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
        probeReadiness: jest.fn().mockResolvedValue([{ '?column?': 1 }]),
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
          fleetFixture(),
          backgroundJobsFixture(),
          alertPushFixture(),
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
        fleetFixture(),
        backgroundJobsFixture(),
        alertPushFixture(),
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

      expect(result.commit).toBe('4fdbbbf561cd6db5883cace22fc64d494e1df585');
      expect(result.commitSource).toBe('APP_GIT_SHA');
      expect(result.builtAt).toBe('2026-07-28T12:00:00.000Z');
    });

    it('usa o commit da Railway quando APP_GIT_SHA nao foi declarado', () => {
      const controller = controllerWith({
        NODE_ENV: 'development',
        RAILWAY_GIT_COMMIT_SHA: 'abcdef0123456789abcdef0123456789abcdef01',
      });

      const result = controller.version(undefined);

      expect(result.commit).toBe('abcdef0123456789abcdef0123456789abcdef01');
      expect(result.commitSource).toBe('RAILWAY_GIT_COMMIT_SHA');
    });

    it('deixa APP_GIT_SHA vencer a variavel da plataforma', () => {
      const controller = controllerWith({
        NODE_ENV: 'development',
        APP_GIT_SHA: '1111111111111111111111111111111111111111',
        RAILWAY_GIT_COMMIT_SHA: '2222222222222222222222222222222222222222',
      });

      const result = controller.version(undefined);

      expect(result.commit).toBe('1111111111111111111111111111111111111111');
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

      expect(result.commit).toBe('fedcba9876543210fedcba9876543210fedcba98');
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

  /**
   * A FROTA. Esta rota responde por CINCO processos de uma vez, e por isso a
   * politica de acesso dela nao pode ser mais frouxa que a de /health/version —
   * uma resposta descreve a topologia inteira do parque, nao a versao de um
   * container.
   */
  describe('rota da frota', () => {
    const COMMIT = '8dcc130b0f5a4c1e7d2b9a6e3f8c4d1b2a7e5c90';
    const TODOS = [
      'api',
      'worker-critical',
      'worker-outbound',
      'worker-analytics',
      'kafka-consumer',
    ];

    const membro = (component: string, commit: string): FleetMember => ({
      component,
      role: ROLE_BY_COMPONENT[component],
      instance: `i-${component}`,
      commit,
      commitSource: 'RAILWAY_GIT_COMMIT_SHA',
      builtAt: '2026-08-08T22:00:00.000Z',
      configFingerprint: 'abc123def4567890',
      migrationHead: '20260811180000_desistencia_do_cliente',
      schemaFingerprint: 'sha256:1234567890abcdef',
      tenantGuardMode: 'enforce',
      tenantGuardScopeHash: `sha256:${'ab'.repeat(32)}`,
      startedAt: '2026-08-08T22:30:00.000Z',
      seenAt: new Date().toISOString(),
    });

    function controllerComFrota(
      environment: Record<string, string>,
      snapshot: {
        configured: boolean;
        members: FleetMember[];
        error: string | null;
      },
      jobs: BackgroundJobsService = backgroundJobsFixture(),
    ) {
      const prisma = {
        probeReadiness: jest.fn().mockResolvedValue([{ '?column?': 1 }]),
      } as unknown as PrismaService;
      const scopedConfig = {
        get: (key: string, fallback: unknown) => environment[key] ?? fallback,
      } as unknown as ConfigService;
      return new HealthController(
        prisma,
        new MetricsService(),
        scopedConfig,
        outboxFixture().service,
        fleetFixture(snapshot),
        jobs,
        alertPushFixture(),
      );
    }

    it('em producao sem METRICS_TOKEN a rota SOME, como /health/version', async () => {
      const controller = controllerComFrota(
        { NODE_ENV: 'production', METRICS_TOKEN: 'certo' },
        { configured: true, members: [], error: null },
      );

      await expect(controller.fleet(undefined)).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });

    it('token errado responde 404, nao 401 — o alvo nao se revela', async () => {
      const controller = controllerComFrota(
        { NODE_ENV: 'production', METRICS_TOKEN: 'certo' },
        { configured: true, members: [], error: null },
      );

      await expect(controller.fleet('Bearer errado')).rejects.toBeInstanceOf(
        NotFoundException,
      );
      await expect(controller.fleet('Bearer certo')).resolves.toMatchObject({
        service: 'restaurant-os-api',
      });
    });

    it('expoe o modo do tenant guard e o hash do escopo de CADA membro, e nada mais do escopo', async () => {
      /*
       * "Frota inteira em enforce" (fase 2 do runbook do canario) so era
       * verificavel abrindo o painel servico a servico: o registro guardava o
       * modo e a rota o deixava cair. O harness GO-TOOL-06 le daqui antes de
       * sondar. Publicaveis sao SO o modo e o hash canonico — o JSON de
       * escopo e qualquer ID de cliente nunca passam por esta rota.
       */
      const controller = controllerComFrota(
        { NODE_ENV: 'development' },
        {
          configured: true,
          members: TODOS.map((component, index) => ({
            ...membro(component, COMMIT),
            tenantGuardMode: index === 4 ? 'log' : 'enforce',
          })),
          error: null,
        },
        backgroundJobsFixture(),
      );
      const http = responseFixture();

      const resposta = await controller.fleet('Bearer certo', http.response);

      expect(resposta.members.map((member) => member.tenantGuardMode)).toEqual([
        'enforce',
        'enforce',
        'enforce',
        'enforce',
        'log',
      ]);
      for (const member of resposta.members) {
        expect(member.tenantGuardScopeHash).toMatch(/^sha256:[a-f0-9]{64}$/);
        expect(JSON.stringify(member)).not.toMatch(/tenant_id|scopes/);
      }
    });

    it('frota completa responde 200 com SHA completo, role, heartbeat, oldest pending e lag', async () => {
      const controller = controllerComFrota(
        { NODE_ENV: 'development' },
        {
          configured: true,
          members: TODOS.map((component) => membro(component, COMMIT)),
          error: null,
        },
        backgroundJobsFixture(),
      );
      const http = responseFixture();

      const resposta = await controller.fleet('Bearer certo', http.response);

      expect(http.status).toHaveBeenCalledWith(200);
      expect(resposta.ok).toBe(true);
      expect(resposta.commit).toBe(COMMIT);
      expect(resposta.problems).toEqual([]);
      expect(resposta.members).toHaveLength(5);
      expect(resposta.members[0].commit).toHaveLength(40);
      expect(resposta.members[0].role).toBe('api');
      expect(resposta.members[0].heartbeatAgeSeconds).toBeGreaterThanOrEqual(0);
      expect(resposta.oldestPendingAgeSeconds).toBe(7);
      expect(resposta.schedulerLagSeconds).toEqual({
        'public-order.expire': 0,
        'outbox.relay': 3,
      });
    });

    it('ambiente sem registro nao e frota derivada — a distincao e a resposta', async () => {
      const controller = controllerComFrota(
        { NODE_ENV: 'development' },
        { configured: false, members: [], error: null },
      );

      const resposta = await controller.fleet(undefined);

      // `ok: false` com cinco ausencias, lido sozinho, faria o `pnpm dev`
      // parecer producao quebrada. O que separa os dois casos e este campo, e e
      // por ele que a sonda decide entre "nao ha registro" e "frota derivada".
      expect(resposta.registryConfigured).toBe(false);
      expect(resposta.registryError).toBeNull();
      expect(resposta.ok).toBe(false);
    });

    it('registro ilegivel nunca vira frota vazia silenciosa', async () => {
      const controller = controllerComFrota(
        { NODE_ENV: 'development' },
        {
          configured: true,
          members: [],
          error: {
            errorType: 'Error',
            errorCode: 'ECONNREFUSED',
            errorFingerprint: 'f'.repeat(64),
          },
        },
      );

      const resposta = await controller.fleet(undefined);

      expect(resposta.ok).toBe(false);
      expect(resposta.registryError).toEqual({
        errorType: 'Error',
        errorCode: 'ECONNREFUSED',
        errorFingerprint: 'f'.repeat(64),
      });
      expect(JSON.stringify(resposta)).not.toContain('10.0.0.2');
    });

    it('responde HTTP 503 preservando o diagnostico quando a frota e invalida', async () => {
      const controller = controllerComFrota(
        { NODE_ENV: 'development' },
        {
          configured: true,
          members: TODOS.filter(
            (component) => component !== 'worker-critical',
          ).map((component) => membro(component, COMMIT)),
          error: null,
        },
      );
      const http = responseFixture();

      const resposta = await controller.fleet(undefined, http.response);

      expect(http.status).toHaveBeenCalledWith(503);
      expect(resposta.ok).toBe(false);
      expect(resposta.problems).toContainEqual(
        expect.objectContaining({
          kind: 'missing',
          component: 'worker-critical',
        }),
      );
    });

    it('deriva entre processos aparece como problema nomeado', async () => {
      const outro = 'aaaa1111bbbb2222cccc3333dddd4444eeee5555';
      const controller = controllerComFrota(
        { NODE_ENV: 'development' },
        {
          configured: true,
          members: TODOS.map((component, index) =>
            membro(component, index === 2 ? outro : COMMIT),
          ),
          error: null,
        },
      );

      const resposta = await controller.fleet(undefined);

      expect(resposta.ok).toBe(false);
      expect(resposta.commit).toBeNull();
      expect(resposta.commits).toHaveLength(2);
      expect(resposta.problems).toContainEqual(
        expect.objectContaining({ kind: 'commit-drift' }),
      );
    });

    it('mantem readiness durante rollout, mas fleet 503 ate os SHAs convergirem', async () => {
      const outro = 'aaaa1111bbbb2222cccc3333dddd4444eeee5555';
      const controller = controllerComFrota(
        { NODE_ENV: 'production', METRICS_TOKEN: 'certo' },
        {
          configured: true,
          members: [
            ...TODOS.map((component) => membro(component, COMMIT)),
            { ...membro('worker-critical', outro), instance: 'replica-nova' },
          ],
          error: null,
        },
      );
      const http = responseFixture();

      await expect(controller.ready()).resolves.toMatchObject({
        status: 'ok',
      });
      const resposta = await controller.fleet('Bearer certo', http.response);

      expect(http.status).toHaveBeenCalledWith(503);
      expect(resposta.ok).toBe(false);
      expect(resposta.problems).toContainEqual(
        expect.objectContaining({ kind: 'commit-drift' }),
      );
    });
  });
});

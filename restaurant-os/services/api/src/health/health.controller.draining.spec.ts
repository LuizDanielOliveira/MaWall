import { ServiceUnavailableException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { BackgroundJobsService } from '../background-jobs/background-jobs.service';
import type { PrismaService } from '../database/prisma.service';
import type { OutboxObservabilityService } from '../domain-events/outbox-observability.service';
import type { FleetRegistryService } from '../observability/fleet-registry.service';
import { MetricsService } from '../observability/metrics.service';
import type { WebPushTransport } from '../operational-alerts/alert-push.transport';
import { createShutdownState } from '../telemetry/shutdown-state';
import { HealthController } from './health.controller';

/**
 * ESTADO `draining`: a readiness reprova ANTES de o socket fechar.
 *
 * Ate 02/09/2026 o SIGTERM ia direto para `application.close()`: nao existia
 * um instante em que `/api/health/ready` dissesse "estou saindo" enquanto as
 * requisicoes em voo terminavam. Num restart fora da malha de roteamento
 * (OOM seguido de SIGTERM, `railway restart`), um POST de pedido que chegasse
 * entre o sinal e o fechamento do listener recebia connection reset em vez de
 * uma recusa explicita que o balanceador entende (CACE-13).
 */
describe('HealthController em draining', () => {
  const config = {
    get: (_key: string, fallback: unknown) => fallback,
  } as ConfigService;

  function controllerCom(
    shutdownState: ReturnType<typeof createShutdownState>,
  ) {
    // Os `jest.fn()` ficam em variaveis proprias para as asserções nao
    // passarem metodo desacoplado (regra unbound-method, orcamento zero).
    const probeReadiness = jest.fn().mockResolvedValue([{ '?column?': 1 }]);
    const readFleet = jest.fn(() =>
      Promise.resolve({ configured: false, members: [], error: null }),
    );
    const status = jest.fn(() => ({
      ready: true,
      mode: 'queue',
      role: 'api',
      reason: 'queue-configured',
      producer: { enabled: true, state: 'up' },
      worker: { enabled: false, state: 'not-applicable' },
      operational: { ready: true, oldestPendingAgeSeconds: 0 },
    }));
    const prisma = { probeReadiness } as unknown as PrismaService;
    const fleet = { readFleet } as unknown as FleetRegistryService;
    const jobs = { status } as unknown as BackgroundJobsService;
    const alertPush = {
      diagnostico: () => ({ estado: 'PRONTO', ausentes: [] }),
    } as unknown as WebPushTransport;
    const outbox = {
      refreshNow: jest.fn(),
      getReadiness: jest.fn(),
    } as unknown as OutboxObservabilityService;
    const controller = new HealthController(
      prisma,
      new MetricsService(),
      config,
      outbox,
      fleet,
      jobs,
      alertPush,
      shutdownState,
    );
    return { controller, probeReadiness, readFleet, status };
  }

  it('responde 503 {status: draining} sem tocar banco, jobs nem frota', async () => {
    const state = createShutdownState();
    const { controller, probeReadiness, readFleet, status } =
      controllerCom(state);
    state.beginDraining(new Date('2026-09-02T12:00:00.000Z'));

    let failure: unknown;
    try {
      await controller.ready();
    } catch (error) {
      failure = error;
    }

    expect(failure).toBeInstanceOf(ServiceUnavailableException);
    const corpo = (failure as ServiceUnavailableException).getResponse();
    expect(corpo).toEqual({
      status: 'draining',
      service: 'restaurant-os-api',
      drainingSince: '2026-09-02T12:00:00.000Z',
    });
    expect(probeReadiness).not.toHaveBeenCalled();
    expect(readFleet).not.toHaveBeenCalled();
    expect(status).not.toHaveBeenCalled();
  });

  it('liveness continua 200 em draining: o processo esta vivo, so nao quer trafego novo', () => {
    const state = createShutdownState();
    const { controller } = controllerCom(state);
    state.beginDraining();

    expect(controller.live()).toMatchObject({ status: 'ok' });
    expect(controller.check()).toMatchObject({ status: 'ok' });
  });

  it('volta a aprovar quando o estado nao esta em draining', async () => {
    const state = createShutdownState();
    const { controller, probeReadiness } = controllerCom(state);

    await expect(controller.ready()).resolves.toMatchObject({ status: 'ok' });
    expect(probeReadiness).toHaveBeenCalledTimes(1);
  });
});

import { Logger } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import {
  FLEET_ROSTER,
  type FleetMember,
  type FleetProcessRole,
} from './fleet-registry';
import type {
  FleetRegistryService,
  FleetRegistrySnapshot,
} from './fleet-registry.service';
import {
  FLEET_OBSERVER_FIRST_DELAY_MS,
  FLEET_OBSERVER_INTERVAL_MS,
  FleetHealthObserver,
} from './fleet-health-observer';
import { MetricsService } from './metrics.service';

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
    tenantGuardMode: 'enforce',
    tenantGuardScopeHash: null,
    startedAt: '2026-08-08T22:30:00.000Z',
    seenAt: now.toISOString(),
  }));
}

function config(values: Record<string, unknown>) {
  return {
    get: (key: string, fallback?: unknown) =>
      key in values ? values[key] : fallback,
  } as unknown as ConfigService;
}

const PRODUCTION_API = { NODE_ENV: 'production', FLEET_PROCESS_ROLE: 'api' };

/**
 * O registro como o observador o enxerga. `readFleet` fica numa variavel
 * propria para as assercoes nao passarem metodo desacoplado (unbound-method).
 */
function registryFixture(
  snapshot: FleetRegistrySnapshot = {
    configured: true,
    members: healthyFleetMembers(),
    error: null,
  },
  options: {
    configured?: boolean;
    read?: () => Promise<FleetRegistrySnapshot>;
  } = {},
) {
  const readFleet = jest.fn(options.read ?? (() => Promise.resolve(snapshot)));
  const registry = {
    readFleet,
    registryConfigured: () => options.configured ?? snapshot.configured,
  } as unknown as FleetRegistryService;
  return { registry, readFleet };
}

function fleetGauge(metrics: MetricsService): string | null {
  const line = metrics
    .renderPrometheus()
    .split('\n')
    .find((entry) =>
      entry.startsWith('restaurant_os_dependency_ready{dependency="fleet"}'),
    );
  return line ?? null;
}

describe('FleetHealthObserver', () => {
  let log: jest.SpyInstance;
  let warn: jest.SpyInstance;
  // As linhas de log capturadas como texto: o spy e `any` por dentro, e ler
  // `mock.calls[0][0]` custaria um ponto no orcamento de no-unsafe-member-access.
  let warnLines: string[];

  beforeEach(() => {
    warnLines = [];
    log = jest.spyOn(Logger.prototype, 'log').mockImplementation();
    warn = jest
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation((message: unknown) => {
        warnLines.push(String(message));
      });
  });

  afterEach(() => {
    jest.useRealTimers();
    log.mockRestore();
    warn.mockRestore();
  });

  /**
   * A serie precisa existir SEM que ninguem chame `/health/fleet`. Ate
   * 02/09/2026 ela nascia no healthcheck da Railway (boot) e era renovada pelo
   * blackbox a cada 15 s; ao sair da readiness, passou a depender de uma
   * sonda externa de 5 min — e `or vector(0)` no alerta le a ausencia como
   * frota doente. Depois de cada deploy da API o SEV1 tocava em falso.
   */
  it('publica dependency_ready{fleet}=1 a partir do registro, sem sonda HTTP', async () => {
    const metrics = new MetricsService();
    const { registry, readFleet } = registryFixture();
    const observer = new FleetHealthObserver(
      registry,
      metrics,
      config(PRODUCTION_API),
    );

    await observer.observe();

    expect(readFleet).toHaveBeenCalledTimes(1);
    expect(fleetGauge(metrics)).toBe(
      'restaurant_os_dependency_ready{dependency="fleet"} 1',
    );
  });

  it('vai a 0 quando um membro do elenco esta ausente', async () => {
    const metrics = new MetricsService();
    const semCritical = healthyFleetMembers().filter(
      (member) => member.component !== 'worker-critical',
    );
    const { registry } = registryFixture({
      configured: true,
      members: semCritical,
      error: null,
    });
    const observer = new FleetHealthObserver(
      registry,
      metrics,
      config(PRODUCTION_API),
    );

    await observer.observe();

    expect(fleetGauge(metrics)).toBe(
      'restaurant_os_dependency_ready{dependency="fleet"} 0',
    );
  });

  it('vai a 0 quando o registro esta configurado mas ilegivel', async () => {
    const metrics = new MetricsService();
    const { registry } = registryFixture({
      configured: true,
      members: [],
      error: {
        errorType: 'Error',
        errorCode: 'FLEET_REGISTRY_TIMEOUT',
        errorFingerprint: 'a'.repeat(64),
      },
    });
    const observer = new FleetHealthObserver(
      registry,
      metrics,
      config(PRODUCTION_API),
    );

    await observer.observe();

    expect(fleetGauge(metrics)).toBe(
      'restaurant_os_dependency_ready{dependency="fleet"} 0',
    );
  });

  /**
   * Deriva de commit e o estado NORMAL de um rollout (dois builds por ate
   * TTL+drain). A metrica operacional nao pode ir a 0 por isso — senao todo
   * deploy tocaria o SEV1 que este observador existe para tornar confiavel.
   */
  it('deriva de commit NAO zera a metrica operacional', async () => {
    const metrics = new MetricsService();
    const members = healthyFleetMembers();
    members[1] = {
      ...members[1],
      commit: '1111111111111111111111111111111111111111',
    };
    const { registry } = registryFixture({
      configured: true,
      members,
      error: null,
    });
    const observer = new FleetHealthObserver(
      registry,
      metrics,
      config(PRODUCTION_API),
    );

    await observer.observe();

    expect(fleetGauge(metrics)).toBe(
      'restaurant_os_dependency_ready{dependency="fleet"} 1',
    );
  });

  /**
   * A cadencia: primeira leitura ~10 s depois do boot (o registro ainda
   * esta recebendo as primeiras batidas; ler no instante zero acusaria a
   * propria frota que esta subindo) e depois a cada 60 s — quatro vezes mais
   * barato que o blackbox de 15 s que renovava a serie ate 02/09/2026.
   */
  it('em producao na API le o registro apos o atraso inicial e depois a cada intervalo', async () => {
    jest.useFakeTimers();
    const metrics = new MetricsService();
    const { registry, readFleet } = registryFixture();
    const observer = new FleetHealthObserver(
      registry,
      metrics,
      config(PRODUCTION_API),
    );

    observer.onModuleInit();
    expect(readFleet).not.toHaveBeenCalled();
    expect(fleetGauge(metrics)).toBeNull();

    await jest.advanceTimersByTimeAsync(FLEET_OBSERVER_FIRST_DELAY_MS);
    expect(readFleet).toHaveBeenCalledTimes(1);
    expect(fleetGauge(metrics)).toBe(
      'restaurant_os_dependency_ready{dependency="fleet"} 1',
    );

    await jest.advanceTimersByTimeAsync(FLEET_OBSERVER_INTERVAL_MS - 1);
    expect(readFleet).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(1);
    expect(readFleet).toHaveBeenCalledTimes(2);
    await jest.advanceTimersByTimeAsync(FLEET_OBSERVER_INTERVAL_MS);
    expect(readFleet).toHaveBeenCalledTimes(3);

    observer.onModuleDestroy();
    await jest.advanceTimersByTimeAsync(FLEET_OBSERVER_INTERVAL_MS * 3);
    expect(readFleet).toHaveBeenCalledTimes(3);
  });

  it('onModuleDestroy antes da primeira leitura cancela o atraso inicial', async () => {
    jest.useFakeTimers();
    const { registry, readFleet } = registryFixture();
    const observer = new FleetHealthObserver(
      registry,
      new MetricsService(),
      config(PRODUCTION_API),
    );

    observer.onModuleInit();
    observer.onModuleDestroy();
    await jest.advanceTimersByTimeAsync(
      FLEET_OBSERVER_FIRST_DELAY_MS + FLEET_OBSERVER_INTERVAL_MS,
    );

    expect(readFleet).not.toHaveBeenCalled();
  });

  /**
   * Um SCAN que demora mais que o intervalo nao pode empilhar leituras: a
   * proxima batida encontra a anterior em voo e passa a vez.
   */
  it('nao empilha leituras quando a anterior ainda esta em voo', async () => {
    const metrics = new MetricsService();
    let release!: (snapshot: FleetRegistrySnapshot) => void;
    const pending = new Promise<FleetRegistrySnapshot>((resolve) => {
      release = resolve;
    });
    const { registry, readFleet } = registryFixture(undefined, {
      configured: true,
      read: () => pending,
    });
    const observer = new FleetHealthObserver(
      registry,
      metrics,
      config(PRODUCTION_API),
    );

    const first = observer.observe();
    const second = observer.observe();
    expect(readFleet).toHaveBeenCalledTimes(1);

    release({ configured: true, members: healthyFleetMembers(), error: null });
    await Promise.all([first, second]);
    expect(fleetGauge(metrics)).toBe(
      'restaurant_os_dependency_ready{dependency="fleet"} 1',
    );
  });

  /**
   * Um SCAN a cada 60 s nao pode virar uma linha de log a cada 60 s: so as
   * TRANSICOES sao registradas, com campos da allowlist do structured logger
   * (`fleetStatus`, `reason`) e sem instancia, host ou URL.
   */
  it('registra so as transicoes de estado, com kinds e sem identificadores', async () => {
    const metrics = new MetricsService();
    let members = healthyFleetMembers();
    const { registry } = registryFixture(undefined, {
      configured: true,
      read: () => Promise.resolve({ configured: true, members, error: null }),
    });
    const observer = new FleetHealthObserver(
      registry,
      metrics,
      config(PRODUCTION_API),
    );

    await observer.observe();
    await observer.observe();
    expect(log).toHaveBeenCalledTimes(1);
    expect(warn).not.toHaveBeenCalled();

    members = members.filter((member) => member.component !== 'kafka-consumer');
    await observer.observe();
    await observer.observe();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(JSON.parse(warnLines[0])).toEqual({
      event: 'fleet_observer_state_changed',
      fleetStatus: 'down',
      reason: 'missing',
    });
    expect(JSON.stringify(warnLines)).not.toContain('healthy-');
  });

  it.each([
    [
      'fora de producao',
      { NODE_ENV: 'development', FLEET_PROCESS_ROLE: 'api' },
    ],
    ['num worker', { NODE_ENV: 'production', FLEET_PROCESS_ROLE: 'critical' }],
    [
      'no consumer Kafka',
      { NODE_ENV: 'production', FLEET_PROCESS_ROLE: 'kafka' },
    ],
  ])('nao abre timer %s', async (_label, values) => {
    jest.useFakeTimers();
    const { registry, readFleet } = registryFixture();
    const observer = new FleetHealthObserver(
      registry,
      new MetricsService(),
      config(values),
    );

    observer.onModuleInit();
    await jest.advanceTimersByTimeAsync(
      FLEET_OBSERVER_FIRST_DELAY_MS + FLEET_OBSERVER_INTERVAL_MS,
    );

    expect(readFleet).not.toHaveBeenCalled();
    observer.onModuleDestroy();
  });

  it('nao abre timer sem registro configurado (ambiente sem Redis)', async () => {
    jest.useFakeTimers();
    const { registry, readFleet } = registryFixture(
      { configured: false, members: [], error: null },
      { configured: false },
    );
    const observer = new FleetHealthObserver(
      registry,
      new MetricsService(),
      config(PRODUCTION_API),
    );

    observer.onModuleInit();
    await jest.advanceTimersByTimeAsync(
      FLEET_OBSERVER_FIRST_DELAY_MS + FLEET_OBSERVER_INTERVAL_MS,
    );

    expect(readFleet).not.toHaveBeenCalled();
    observer.onModuleDestroy();
  });

  /**
   * Uma leitura que LANCA (bug, Redis devolvendo lixo) nao pode derrubar o
   * timer nem deixar a serie com o valor antigo: a metrica vai a 0, que e o
   * unico valor honesto para "nao consegui provar a frota".
   */
  it('uma leitura que lanca zera a metrica e nao interrompe o observador', async () => {
    const metrics = new MetricsService();
    let calls = 0;
    const { registry, readFleet } = registryFixture(undefined, {
      configured: true,
      read: () => {
        calls += 1;
        return calls === 1
          ? Promise.reject(new Error('redis://user:secret@host'))
          : Promise.resolve({
              configured: true,
              members: healthyFleetMembers(),
              error: null,
            });
      },
    });
    const observer = new FleetHealthObserver(
      registry,
      metrics,
      config(PRODUCTION_API),
    );

    await observer.observe();
    expect(fleetGauge(metrics)).toBe(
      'restaurant_os_dependency_ready{dependency="fleet"} 0',
    );

    await observer.observe();
    expect(readFleet).toHaveBeenCalledTimes(2);
    expect(fleetGauge(metrics)).toBe(
      'restaurant_os_dependency_ready{dependency="fleet"} 1',
    );
  });
});

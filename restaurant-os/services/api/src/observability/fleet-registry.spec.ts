import type { ConfigService } from '@nestjs/config';
import {
  FLEET_CAPABILITY_KEYS,
  FLEET_KEY_PREFIX,
  FLEET_ROSTER,
  type FleetMember,
  MEMBER_TTL_SECONDS,
  fleetCapabilityFingerprint,
  fleetCapabilitySnapshot,
  fleetMemberKey,
  fleetOperationalReady,
  fleetVerdict,
  parseFleetMember,
  sameCommit,
  serializeFleetMember,
} from './fleet-registry';
import { RELEASE_CAPABILITY_KEYS } from '../config/release-capabilities';
import {
  FleetRegistryService,
  resolveComponent,
  resolveFleetRole,
} from './fleet-registry.service';

const AGORA = new Date('2026-08-08T23:00:00.000Z');
const COMMIT = '8dcc130b0f5a4c1e7d2b9a6e3f8c4d1b2a7e5c90';

function membro(overrides: Partial<FleetMember> = {}): FleetMember {
  return {
    component: 'api',
    role: 'api',
    instance: 'i-1',
    commit: COMMIT,
    commitSource: 'RAILWAY_GIT_COMMIT_SHA',
    builtAt: '2026-08-08T22:00:00.000Z',
    configFingerprint: 'abc123def4567890',
    migrationHead: '20260811180000_desistencia_do_cliente',
    schemaFingerprint: 'sha256:1234567890abcdef',
    tenantGuardMode: 'enforce',
    tenantGuardScopeHash: null,
    startedAt: '2026-08-08T22:30:00.000Z',
    seenAt: AGORA.toISOString(),
    ...overrides,
  };
}

/** A frota inteira viva e no mesmo commit — o caso que precisa passar. */
function frotaSaudavel(): FleetMember[] {
  return FLEET_ROSTER.map((entry, index) =>
    membro({
      component: entry.component,
      role: entry.role,
      instance: `i-${index}`,
    }),
  );
}

describe('veredito da frota', () => {
  it('frota completa, fresca e no mesmo commit passa', () => {
    const verdict = fleetVerdict({ members: frotaSaudavel(), now: AGORA });

    expect(verdict.ok).toBe(true);
    expect(verdict.problems).toEqual([]);
    expect(verdict.commit).toBe(COMMIT);
    expect(verdict.commits).toHaveLength(1);
  });

  it('processo ausente REPROVA — silencio nao pode virar aprovacao', () => {
    const semAnalytics = frotaSaudavel().filter(
      (member) => member.component !== 'worker-analytics',
    );

    const verdict = fleetVerdict({ members: semAnalytics, now: AGORA });

    expect(verdict.ok).toBe(false);
    expect(verdict.problems).toEqual([
      expect.objectContaining({
        kind: 'missing',
        component: 'worker-analytics',
      }),
    ]);
    // O commit continua unico: a frota que sobrou concorda. A reprovacao vem da
    // AUSENCIA, e essa e a distincao que o teste existe para travar.
    expect(verdict.commit).toBe(COMMIT);
  });

  it('deriva de commit entre processos REPROVA e nomeia os dois lados', () => {
    const outro = 'aaaa1111bbbb2222cccc3333dddd4444eeee5555';
    const frota = frotaSaudavel();
    frota[1] = { ...frota[1], commit: outro };

    const verdict = fleetVerdict({ members: frota, now: AGORA });

    expect(verdict.ok).toBe(false);
    expect(verdict.commit).toBeNull();
    expect(verdict.commits).toHaveLength(2);
    const drift = verdict.problems.find((p) => p.kind === 'commit-drift');
    expect(drift?.detail).toContain('worker-critical=aaaa1111bbbb');
    expect(drift?.detail).toContain('api=8dcc130b0f5a');
  });

  it('commit truncado reprova: prefixo nao e identidade de release', () => {
    const frota = frotaSaudavel();
    // A rota HTTP publica 12 caracteres; a variavel da plataforma traz 40. Dois
    // processos do MESMO build responderiam strings diferentes.
    frota[2] = { ...frota[2], commit: COMMIT.slice(0, 12) };

    const verdict = fleetVerdict({ members: frota, now: AGORA });

    expect(verdict.ok).toBe(false);
    expect(verdict.commits).toHaveLength(1);
    expect(verdict.problems).toEqual(
      expect.arrayContaining([expect.objectContaining({ kind: 'no-commit' })]),
    );
  });

  it('declaracao mais velha que o TTL e descartada e vira problema', () => {
    const frota = frotaSaudavel();
    frota[0] = {
      ...frota[0],
      seenAt: new Date(
        AGORA.getTime() - (MEMBER_TTL_SECONDS + 30) * 1000,
      ).toISOString(),
    };

    const verdict = fleetVerdict({ members: frota, now: AGORA });

    expect(verdict.ok).toBe(false);
    // Duas reprovacoes, e as duas importam: o membro velho foi descartado
    // (stale) e, por ter sido descartado, o componente ficou ausente.
    expect(verdict.problems.map((p) => p.kind).sort()).toEqual([
      'missing',
      'stale',
    ]);
    expect(verdict.members).toHaveLength(FLEET_ROSTER.length - 1);
  });

  it('processo vivo sem procedencia de build REPROVA', () => {
    const frota = frotaSaudavel();
    frota[3] = { ...frota[3], commit: null, commitSource: null };

    const verdict = fleetVerdict({ members: frota, now: AGORA });

    expect(verdict.ok).toBe(false);
    expect(verdict.problems).toEqual([
      expect.objectContaining({ kind: 'no-commit' }),
    ]);
    // Sem commit ele nao entra na contagem de commits distintos — senao um
    // `null` viraria um "segundo commit" e o diagnostico apontaria deriva onde
    // o defeito e outro.
    expect(verdict.commits).toHaveLength(1);
  });

  it('role divergente do componente reprova em vez de ser inferido silenciosamente', () => {
    const frota = frotaSaudavel();
    frota[1] = { ...frota[1], role: 'outbound' };

    const verdict = fleetVerdict({ members: frota, now: AGORA });

    expect(verdict.ok).toBe(false);
    expect(verdict.problems).toContainEqual(
      expect.objectContaining({
        kind: 'role-mismatch',
        component: 'worker-critical',
      }),
    );
  });

  it('predecessor em drenagem com role legado NAO reprova quando o slot esta coberto', () => {
    // Handover de deploy: a Railway mantem o container antigo vivo ate o novo
    // passar no healthcheck. O build anterior bate heartbeat sem role; se isso
    // fosse role-mismatch operacional, nenhum deploy completaria (medido em
    // producao em 14/08/2026).
    const frota = [
      ...frotaSaudavel(),
      membro({
        component: 'api',
        instance: 'i-predecessor',
        role: undefined as never,
      }),
    ];

    const verdict = fleetVerdict({ members: frota, now: AGORA });

    expect(verdict.problems).not.toContainEqual(
      expect.objectContaining({ kind: 'role-mismatch' }),
    );
    expect(verdict.problems).toContainEqual(
      expect.objectContaining({
        kind: 'unexpected',
        component: 'api',
        detail: expect.stringContaining('predecessor em drenagem'),
      }),
    );
  });

  it('componente fora do elenco aparece como inesperado, nao como silencio', () => {
    const frota = [
      ...frotaSaudavel(),
      membro({ component: 'worker-relatorios', instance: 'i-9' }),
    ];

    const verdict = fleetVerdict({ members: frota, now: AGORA });

    expect(verdict.ok).toBe(false);
    expect(verdict.problems).toEqual([
      expect.objectContaining({
        kind: 'unexpected',
        component: 'worker-relatorios',
      }),
    ]);
  });

  it('duas replicas do mesmo componente sao uma frota valida', () => {
    const frota = [
      ...frotaSaudavel(),
      membro({
        component: 'worker-critical',
        role: 'critical',
        instance: 'i-replica-2',
      }),
    ];

    const verdict = fleetVerdict({ members: frota, now: AGORA });

    expect(verdict.ok).toBe(true);
    expect(verdict.members).toHaveLength(FLEET_ROSTER.length + 1);
  });

  it('deriva de configuracao entre replicas do mesmo componente reprova', () => {
    const frota = [
      ...frotaSaudavel(),
      membro({
        component: 'worker-critical',
        role: 'critical',
        instance: 'i-replica-2',
        configFingerprint: 'ffffffffffffffff',
      }),
    ];
    const verdict = fleetVerdict({ members: frota, now: AGORA });
    expect(verdict.ok).toBe(false);
    expect(verdict.problems).toContainEqual(
      expect.objectContaining({
        kind: 'config-drift',
        component: 'worker-critical',
      }),
    );
  });

  it('processo sem schema ou com schema divergente reprova', () => {
    const ausente = frotaSaudavel();
    ausente[0] = {
      ...ausente[0],
      migrationHead: null,
      schemaFingerprint: null,
    };
    expect(
      fleetVerdict({ members: ausente, now: AGORA }).problems,
    ).toContainEqual(expect.objectContaining({ kind: 'no-schema' }));

    const divergente = frotaSaudavel();
    divergente[1] = {
      ...divergente[1],
      migrationHead: '20260812120000_outro_schema',
      schemaFingerprint: 'sha256:ffffffffffffffff',
    };
    expect(
      fleetVerdict({ members: divergente, now: AGORA }).problems,
    ).toContainEqual(expect.objectContaining({ kind: 'schema-drift' }));
  });

  it('frota vazia reprova por elenco inteiro, nao por engano de leitura', () => {
    const verdict = fleetVerdict({ members: [], now: AGORA });

    expect(verdict.ok).toBe(false);
    expect(verdict.problems).toHaveLength(FLEET_ROSTER.length);
    expect(verdict.commit).toBeNull();
  });
});

describe('capacidades de release na frota (26/09/2026: API true, workers false)', () => {
  // A env de producao lida em 26/09 (owner-reports-2026-09-26-sessao-local.md,
  // A6), reduzida ao que importa: os quatro PUBLIC_* em true so na API.
  const envDaApi = {
    PUBLIC_DELIVERY: 'true',
    PUBLIC_ADDRESS_MAP: 'true',
    PUBLIC_CARD_ONLINE: 'true',
    PUBLIC_PIX_ONLINE: 'true',
    PUBLIC_STOREFRONT: 'true',
    PUBLIC_STORE_ENABLED: 'true',
    DELIVERY_ENABLED: 'true',
    AI_MODE: 'read-only',
  };
  const envDosWorkers = {
    ...envDaApi,
    PUBLIC_DELIVERY: 'false',
    PUBLIC_ADDRESS_MAP: 'false',
    PUBLIC_CARD_ONLINE: 'false',
    PUBLIC_PIX_ONLINE: 'false',
  };

  function frotaCom(
    envPorComponente: (component: string) => Record<string, unknown>,
  ): FleetMember[] {
    return frotaSaudavel().map((member) => ({
      ...member,
      releaseCapabilities: fleetCapabilitySnapshot(
        envPorComponente(member.component),
      ),
    }));
  }

  it('cobre o catalogo inteiro de capacidades e o pre-requisito da vitrine', () => {
    expect([...FLEET_CAPABILITY_KEYS].sort()).toEqual(
      [...RELEASE_CAPABILITY_KEYS, 'PUBLIC_STORE_ENABLED'].sort(),
    );
  });

  it('frota com as mesmas capacidades pedidas passa e publica a mesma impressao', () => {
    const frota = frotaCom(() => envDaApi);
    const verdict = fleetVerdict({ members: frota, now: AGORA });

    expect(verdict.ok).toBe(true);
    expect(verdict.capabilityDrift).toEqual([]);
    const impressoes = new Set(
      frota.map((member) =>
        fleetCapabilityFingerprint(member.releaseCapabilities),
      ),
    );
    expect(impressoes.size).toBe(1);
    expect([...impressoes][0]).toMatch(/^sha256:[0-9a-f]{16}$/);
  });

  it('a leitura de 26/09 REPROVA a frota e nomeia chave, valor e processo', () => {
    const verdict = fleetVerdict({
      members: frotaCom((component) =>
        component === 'api' ? envDaApi : envDosWorkers,
      ),
      now: AGORA,
    });

    expect(verdict.ok).toBe(false);
    const workers = [
      'kafka-consumer',
      'worker-analytics',
      'worker-critical',
      'worker-outbound',
    ];
    expect(verdict.capabilityDrift).toEqual(
      [
        'PUBLIC_ADDRESS_MAP',
        'PUBLIC_CARD_ONLINE',
        'PUBLIC_DELIVERY',
        'PUBLIC_PIX_ONLINE',
      ].map((key) => ({
        key,
        values: [
          { value: 'false', components: workers },
          { value: 'true', components: ['api'] },
        ],
      })),
    );
    const problema = verdict.problems.find(
      (problem) => problem.kind === 'capability-drift',
    );
    expect(problema).toEqual(
      expect.objectContaining({ kind: 'capability-drift', component: '*' }),
    );
    expect(problema?.detail).toContain(
      'PUBLIC_DELIVERY kafka-consumer+worker-analytics+worker-critical+worker-outbound=false api=true',
    );
    // Deriva de capacidade reprova a PROMOCAO, nao a operacao: a metrica de
    // frota (alerta MaWallFleetUnhealthy) nao cai por uma troca de variavel
    // em andamento — mesma regra da deriva de commit.
    expect(
      fleetOperationalReady({
        configured: true,
        error: null,
        problems: verdict.problems,
      }),
    ).toBe(true);
  });

  it('ausente num processo e false noutro tambem e divergencia', () => {
    const semAChave = { ...envDaApi } as Record<string, unknown>;
    delete semAChave.PUBLIC_TABLE;
    const verdict = fleetVerdict({
      members: frotaCom((component) =>
        component === 'worker-outbound'
          ? semAChave
          : { ...envDaApi, PUBLIC_TABLE: 'false' },
      ),
      now: AGORA,
    });
    expect(verdict.capabilityDrift).toEqual([
      {
        key: 'PUBLIC_TABLE',
        values: [
          { value: 'ausente', components: ['worker-outbound'] },
          {
            value: 'false',
            components: [
              'api',
              'kafka-consumer',
              'worker-analytics',
              'worker-critical',
            ],
          },
        ],
      },
    ]);
  });

  it('processo de build anterior, sem fotografia, fica fora da comparacao', () => {
    const frota = frotaCom(() => envDaApi);
    const legado = { ...frota[1] };
    delete legado.releaseCapabilities;
    frota[1] = legado;
    const verdict = fleetVerdict({ members: frota, now: AGORA });
    expect(verdict.capabilityDrift).toEqual([]);
    expect(verdict.ok).toBe(true);
  });

  it('a fotografia le so o catalogo, normaliza invalido e nunca carrega segredo', () => {
    const snapshot = fleetCapabilitySnapshot({
      ...envDaApi,
      PUBLIC_PICKUP: 'TRUE',
      AI_MODE: 'turbo',
      DATABASE_URL: 'postgresql://app@db:5432/app',
      JWT_ACCESS_SECRET: 'segredo',
    });
    expect(Object.keys(snapshot).sort()).toEqual([...FLEET_CAPABILITY_KEYS]);
    expect(snapshot.PUBLIC_PICKUP).toBe('invalido');
    expect(snapshot.AI_MODE).toBe('invalido');
    expect(snapshot.PUBLIC_DELIVERY).toBe('true');
    expect(snapshot.COURIER_LINK).toBe('ausente');
    expect(JSON.stringify(snapshot)).not.toMatch(/secret|segredo|postgresql/);
  });

  it('AI_MODE=confirm (producao desde 12/10/2026) e valor valido, nao invalido', () => {
    const snapshot = fleetCapabilitySnapshot({
      ...envDaApi,
      AI_MODE: 'confirm',
    });
    expect(snapshot.AI_MODE).toBe('confirm');
  });

  it('o codec preserva a fotografia e descarta valor fora do vocabulario', () => {
    const original = membro({
      releaseCapabilities: fleetCapabilitySnapshot(envDaApi),
    });
    expect(parseFleetMember(serializeFleetMember(original))).toEqual(original);

    const adulterado = JSON.parse(serializeFleetMember(original)) as {
      releaseCapabilities: Record<string, string>;
    };
    adulterado.releaseCapabilities.PUBLIC_DELIVERY = 'talvez';
    adulterado.releaseCapabilities.CHAVE_DE_BUILD_NOVO = 'true';
    const lido = parseFleetMember(JSON.stringify(adulterado));
    expect(lido?.releaseCapabilities?.PUBLIC_DELIVERY).toBeUndefined();
    expect(lido?.releaseCapabilities?.CHAVE_DE_BUILD_NOVO).toBeUndefined();
    expect(lido?.releaseCapabilities?.PUBLIC_PIX_ONLINE).toBe('true');
  });

  it('o processo declara as capacidades da propria env crua no heartbeat', () => {
    const anterior = process.env.PUBLIC_DELIVERY;
    process.env.PUBLIC_DELIVERY = 'false';
    try {
      const config = {
        get: jest.fn((_key: string, fallback?: unknown) => fallback),
      } as unknown as ConfigService;
      const self = new FleetRegistryService(config).describeSelf();
      expect(self.releaseCapabilities?.PUBLIC_DELIVERY).toBe('false');
      expect(Object.keys(self.releaseCapabilities ?? {}).sort()).toEqual([
        ...FLEET_CAPABILITY_KEYS,
      ]);
    } finally {
      if (anterior === undefined) delete process.env.PUBLIC_DELIVERY;
      else process.env.PUBLIC_DELIVERY = anterior;
    }
  });
});

describe('igualdade de commit', () => {
  it('aceita somente dois SHAs completos do mesmo commit', () => {
    expect(sameCommit(COMMIT, COMMIT.slice(0, 7))).toBe(false);
    expect(sameCommit(COMMIT, COMMIT.slice(0, 12))).toBe(false);
    expect(sameCommit(COMMIT.toUpperCase(), COMMIT)).toBe(true);
    expect(sameCommit(COMMIT, COMMIT.slice(0, 6))).toBe(false);
    expect(sameCommit(COMMIT, 'aaaa1111bbbb')).toBe(false);
  });
});

describe('codec do registro', () => {
  it('ida e volta preserva o membro', () => {
    const original = membro();
    expect(parseFleetMember(serializeFleetMember(original))).toEqual(original);
  });

  it('lixo no Redis vira null, nunca um membro com campos vazios', () => {
    expect(parseFleetMember(null)).toBeNull();
    expect(parseFleetMember('')).toBeNull();
    expect(parseFleetMember('nao é json')).toBeNull();
    expect(parseFleetMember('"texto"')).toBeNull();
    expect(parseFleetMember('{"component":"api"}')).toBeNull();
    expect(parseFleetMember('{"component":"api","instance":"i-1"}')).toBeNull();
  });

  it('a chave carrega componente e instancia sob o prefixo da aplicacao', () => {
    const key = fleetMemberKey('worker-critical', 'i-1');
    expect(key).toBe(`${FLEET_KEY_PREFIX}worker-critical:i-1`);
    expect(key.startsWith(FLEET_KEY_PREFIX)).toBe(true);
  });
});

describe('cliente Redis do registro de frota', () => {
  function serviceWithRedis(redis: Record<string, unknown>) {
    const config = {
      get: jest.fn((_key: string, fallback?: unknown) => fallback),
    } as unknown as ConfigService;
    const service = new FleetRegistryService(config);
    (service as unknown as { redis: Record<string, unknown> }).redis = redis;
    return service;
  }

  it('devolve somente descritor seguro quando Redis inclui segredo no erro', async () => {
    const secretUrl = new URL('redis://redis.internal:6379');
    secretUrl.username = 'operator';
    secretUrl.password = 'super-secret';
    const secret = secretUrl.toString();
    const redis = {
      status: 'ready',
      scan: jest
        .fn()
        .mockRejectedValue(Object.assign(new Error(secret), { code: 'EPIPE' })),
    };

    const snapshot = await serviceWithRedis(redis).readFleet();

    expect(snapshot.error).toMatchObject({
      errorType: 'Error',
      errorCode: 'EPIPE',
      errorFingerprint: expect.stringMatching(/^[a-f0-9]{64}$/),
    });
    expect(JSON.stringify(snapshot)).not.toContain('super-secret');
    expect(JSON.stringify(snapshot)).not.toContain('redis.internal');
  });

  it('limita a leitura inteira mesmo quando um comando conectado nunca responde', async () => {
    jest.useFakeTimers();
    try {
      const redis = {
        status: 'ready',
        scan: jest.fn(() => new Promise(() => undefined)),
      };
      const reading = serviceWithRedis(redis).readFleet();

      await jest.advanceTimersByTimeAsync(2_001);

      await expect(reading).resolves.toMatchObject({
        configured: true,
        members: [],
        error: {
          errorType: 'FleetRegistryTimeoutError',
          errorCode: 'FLEET_REGISTRY_TIMEOUT',
        },
      });
    } finally {
      jest.useRealTimers();
    }
  });

  it('libera a promessa de conexao depois do sucesso para permitir reconectar', async () => {
    const redis = {
      status: 'wait',
      connect: jest.fn().mockResolvedValue(undefined),
      scan: jest.fn().mockResolvedValue(['0', []]),
    };
    const service = serviceWithRedis(redis);

    await expect(service.readFleet()).resolves.toMatchObject({ error: null });
    await expect(service.readFleet()).resolves.toMatchObject({ error: null });

    expect(redis.connect).toHaveBeenCalledTimes(2);
  });
});

describe('identidade do processo', () => {
  it('aceita apenas as cinco roles operacionais declaradas', () => {
    expect(resolveFleetRole({ FLEET_PROCESS_ROLE: 'critical' })).toBe(
      'critical',
    );
    expect(() =>
      resolveFleetRole({ FLEET_PROCESS_ROLE: 'worker-critical' }),
    ).toThrow('FLEET_PROCESS_ROLE invalido');
  });

  it('cada startCommand da Railway produz o componente do elenco', () => {
    // Os valores vem dos `startCommand` reais em deploy/railway/*/railway.json.
    expect(resolveComponent({})).toBe('api');
    expect(
      resolveComponent({
        BACKGROUND_JOBS_ROLE: 'worker',
        BACKGROUND_JOBS_WORKER_LANES: 'critical',
      }),
    ).toBe('worker-critical');
    expect(
      resolveComponent({
        BACKGROUND_JOBS_ROLE: 'worker',
        BACKGROUND_JOBS_WORKER_LANES: 'outbound',
      }),
    ).toBe('worker-outbound');
    expect(
      resolveComponent({
        BACKGROUND_JOBS_ROLE: 'worker',
        BACKGROUND_JOBS_WORKER_LANES: 'analytics',
      }),
    ).toBe('worker-analytics');
    expect(
      resolveComponent({
        BACKGROUND_JOBS_ROLE: 'worker',
        KAFKA_CONSUMER_ENABLED: 'true',
      }),
    ).toBe('kafka-consumer');
  });

  it('todo componente derivado existe no elenco — nenhum nasce invisivel', () => {
    const doElenco = new Set(FLEET_ROSTER.map((entry) => entry.component));
    for (const environment of [
      {},
      {
        BACKGROUND_JOBS_ROLE: 'worker',
        BACKGROUND_JOBS_WORKER_LANES: 'critical',
      },
      {
        BACKGROUND_JOBS_ROLE: 'worker',
        BACKGROUND_JOBS_WORKER_LANES: 'outbound',
      },
      {
        BACKGROUND_JOBS_ROLE: 'worker',
        BACKGROUND_JOBS_WORKER_LANES: 'analytics',
      },
      { BACKGROUND_JOBS_ROLE: 'worker', KAFKA_CONSUMER_ENABLED: 'true' },
    ]) {
      expect(doElenco).toContain(resolveComponent(environment));
    }
  });

  it('a API nao se disfarca de consumidor por causa de uma variavel de Kafka', () => {
    // `KAFKA_CONSUMER_ENABLED` e variavel de servico e pode acabar ligada na
    // API. Sem a exigencia de BACKGROUND_JOBS_ROLE=worker, a frota ficaria com
    // dois consumidores e nenhuma API — sem nada acusando.
    expect(resolveComponent({ KAFKA_CONSUMER_ENABLED: 'true' })).toBe('api');
  });

  it('lanes multiplas viram um nome estavel, independente da ordem escrita', () => {
    const a = resolveComponent({
      BACKGROUND_JOBS_ROLE: 'worker',
      BACKGROUND_JOBS_WORKER_LANES: 'outbound,analytics',
    });
    const b = resolveComponent({
      BACKGROUND_JOBS_ROLE: 'worker',
      BACKGROUND_JOBS_WORKER_LANES: 'analytics, outbound',
    });
    expect(a).toBe(b);
    // E ele NAO esta no elenco de proposito: uma topologia nova precisa passar
    // pelo cadastro, e o veredito a marca como `unexpected` ate que passe.
    expect(FLEET_ROSTER.map((entry) => entry.component)).not.toContain(a);
  });
});

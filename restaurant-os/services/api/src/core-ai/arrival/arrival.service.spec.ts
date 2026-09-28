import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import {
  fromHaversineEstimate,
  mergeProviderBlocks,
} from '../routing/directional-matrix';
import * as runPlanner from '../routing/run-planner';
import { PLAN_TTL_SEC } from '../routing/run-planner';
import {
  ArrivalDataService,
  type ArrivalBranchSnapshot,
  type ArrivalCourierSnapshot,
  type ArrivalStopSnapshot,
} from './arrival-data.service';
import {
  ArrivalService,
  deriveSuggestion,
  isCourierPresent,
  runBlockedBy,
  SINAPSE_ARRIVAL_ACTOR,
  SINAPSE_ARRIVAL_DECISION_TYPE,
  SINAPSE_ARRIVAL_MODE_ENV,
  SINAPSE_PLAN_EXPIRED,
  SINAPSE_STOPS_ALREADY_ACCEPTED,
  withArcProvenance,
  withQualityWarnings,
} from './arrival.service';
import { isPiiKey, type DecisionRecord } from './decision-log';
import {
  profileIdOf,
  type EffectiveQualityProfile,
} from './arrival-quality-profile';

const NOW = new Date('2026-09-26T12:00:00.000Z');
const NOW_ISO = NOW.toISOString();
const TENANT = 'tenant-sinapse';
const BRANCH = 'branch-sinapse';
const ORIGIN = { lat: -23.55, lng: -46.63 };

const at = (minutes: number): string =>
  new Date(NOW.getTime() + minutes * 60_000).toISOString();

/** Parada sem regra de qualidade (o caso de antes de 8.5). */
const NO_QUALITY: ArrivalStopSnapshot['quality'] = {
  packagingIds: [],
  qualityLimitSec: null,
  loadTags: [],
  incompatibleLoadTags: [],
  incompatibleInStop: [],
};

function stop(
  id: string,
  partial: Partial<ArrivalStopSnapshot> = {},
): ArrivalStopSnapshot {
  return {
    id,
    orderId: `order-${id}`,
    position: { lat: -23.551, lng: -46.631 },
    readyAt: at(-5),
    readyBasis: 'observed',
    forecastExpired: false,
    promisedAt: at(40),
    units: 1,
    categoryIds: ['cat-pizza'],
    quality: NO_QUALITY,
    providerLeg: null,
    notes: [],
    ...partial,
  };
}

function courier(
  id: string,
  partial: Partial<ArrivalCourierSnapshot> = {},
): ArrivalCourierSnapshot {
  return {
    id,
    status: 'AVAILABLE',
    availableAt: NOW_ISO,
    availableBasis: 'now',
    capacityUnits: 6,
    maxStops: 4,
    capacitySource: 'SYSTEM',
    maxStopsSource: 'SYSTEM',
    ...partial,
  };
}

function snapshot(
  stops: ArrivalStopSnapshot[],
  couriers: ArrivalCourierSnapshot[],
  partial: Partial<ArrivalBranchSnapshot> = {},
): ArrivalBranchSnapshot {
  const origin = partial.origin === undefined ? ORIGIN : partial.origin;
  return {
    origin,
    // Sem fuso por padrao: as horas legiveis saem em UTC, como o servico
    // anota. Os testes de fuso passam `timeZone` explicitamente.
    timeZone: null,
    stops,
    couriers,
    matrix: origin
      ? fromHaversineEstimate([origin, ...stops.map((s) => s.position)], {
          speedKmh: 25,
          detourFactor: 1.3,
          computedAt: NOW_ISO,
        })
      : null,
    qualityProfiles: [],
    matrixProvider: {
      status: 'DISABLED',
      disabledBy: 'BRANCH',
      until: null,
      oldestCellAgeSec: null,
      profile: 'driving',
    },
    missing: [],
    notes: ['nota de teste'],
    ...partial,
  };
}

interface StoredRow {
  id: string;
  createdAt: Date;
  decisionData: unknown;
  decidedBy: string | null;
}

/** O filtro JSON `{ path: ['operatorAction'], equals }` do Postgres, no falso. */
function jsonPathEquals(data: unknown, filter: unknown): boolean {
  if (!filter || typeof filter !== 'object') return true;
  const { path, equals } = filter as { path?: string[]; equals?: unknown };
  let value: unknown = data;
  for (const key of path ?? []) {
    value =
      value && typeof value === 'object'
        ? (value as Record<string, unknown>)[key]
        : undefined;
  }
  return value === equals;
}

/**
 * Prisma falso tipado no que o servico usa: `aiDecisionLog.findFirst`,
 * `findMany`, `create` e `updateMany`, mais `$transaction` (o mesmo cliente
 * como `tx`) e `$queryRaw` (a trava). Guarda as linhas para o dedupe ser
 * testado de verdade, e registra os `where` para provar o recorte por filial.
 */
/** As camadas de modo que o falso responde (8.3): chave do tenant e filial. */
interface ModeSeed {
  tenantAssist: boolean;
  branchMode: 'OFF' | 'OBSERVE' | 'ASSIST' | null;
  /** Regras da filial gravadas (8.3); ausentes, os padroes. */
  rules?: Record<string, unknown>;
}

/** A linha de configuracao com os padroes da migration. */
const BRANCH_CONFIG_DEFAULTS = {
  id: 'cfg-1',
  tenantId: 'tenant-sinapse',
  branchId: 'branch-sinapse',
  revision: 1,
  waitAtStoreForReadyMaxSec: 900,
  serviceSec: 180,
  pickupSlackSec: 120,
  returnToStore: true,
  stationParallelism: 2,
  prepFallbackMinutes: 15,
  estimateSpeedKmh: 25,
  defaultCapacityUnits: 6,
  defaultMaxStops: 4,
  qualityLimitPolicy: 'WARN',
  loadCompatibilityPolicy: 'WARN',
  updatedBy: null,
  createdAt: new Date('2026-09-26T00:00:00.000Z'),
  updatedAt: new Date('2026-09-26T00:00:00.000Z'),
};

function fakePrisma(
  seed: StoredRow[] = [],
  modeSeed: ModeSeed = { tenantAssist: true, branchMode: 'ASSIST' },
) {
  const rows: StoredRow[] = [...seed];
  const wheres: unknown[] = [];
  const tenantWheres: Array<Record<string, unknown>> = [];
  let sequence = 0;
  const aiDecisionLog = {
    findMany: jest.fn(
      (args: {
        where: Record<string, unknown>;
      }): Promise<Array<Pick<StoredRow, 'id' | 'decisionData'>>> => {
        wheres.push(args.where);
        const notId = (args.where.id as { not?: string } | undefined)?.not;
        const after = (args.where.createdAt as { gt?: Date } | undefined)?.gt;
        return Promise.resolve(
          rows
            .filter(
              (r) =>
                (notId === undefined || r.id !== notId) &&
                (after === undefined || r.createdAt > after) &&
                jsonPathEquals(r.decisionData, args.where.decisionData),
            )
            .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
            .map((r) => ({ id: r.id, decisionData: r.decisionData })),
        );
      },
    ),
    findFirst: jest.fn(
      async (args: {
        where: Record<string, unknown>;
        orderBy?: unknown;
      }): Promise<StoredRow | null> => {
        wheres.push(args.where);
        const candidates = rows
          .filter(
            (r) =>
              (args.where.id === undefined || r.id === args.where.id) &&
              (args.where.decisionType === undefined ||
                SINAPSE_ARRIVAL_DECISION_TYPE === args.where.decisionType),
          )
          .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
        return candidates[0] ?? null;
      },
    ),
    create: jest.fn(
      async (args: {
        data: {
          decisionData: unknown;
          decidedBy: string;
          createdAt: Date;
          tenantId: string;
          branchId: string;
          decisionType: string;
        };
      }) => {
        sequence += 1;
        const row: StoredRow = {
          id: `log-${sequence}`,
          createdAt: args.data.createdAt,
          decisionData: args.data.decisionData,
          decidedBy: args.data.decidedBy,
        };
        rows.push(row);
        return { id: row.id };
      },
    ),
    updateMany: jest.fn(
      async (args: {
        where: { id: string; tenantId: string; branchId: string };
        data: { decisionData: unknown; decidedBy: string };
      }) => {
        wheres.push(args.where);
        const row = rows.find((r) => r.id === args.where.id);
        if (!row) return { count: 0 };
        row.decisionData = args.data.decisionData;
        row.decidedBy = args.data.decidedBy;
        return { count: 1 };
      },
    ),
  };
  // A trava consultiva da transacao, no falso: uma transacao por vez, na
  // ordem de chegada (o Postgres faz isso com `pg_advisory_xact_lock`).
  let lockChain: Promise<unknown> = Promise.resolve();
  const prisma = {
    aiDecisionLog,
    tenantFeatureFlagEvent: {
      findFirst: jest.fn((args: { where: Record<string, unknown> }) => {
        // A chave e do TENANT: escopo de tenant, sem filial.
        tenantWheres.push(args.where);
        return Promise.resolve(
          modeSeed.tenantAssist ? { afterEnabled: true } : null,
        );
      }),
    },
    sinapseArrivalBranchConfig: {
      findFirst: jest.fn((args: { where: Record<string, unknown> }) => {
        wheres.push(args.where);
        return Promise.resolve(
          modeSeed.branchMode === null
            ? null
            : {
                ...BRANCH_CONFIG_DEFAULTS,
                mode: modeSeed.branchMode,
                ...(modeSeed.rules ?? {}),
              },
        );
      }),
    },
    $queryRaw: jest.fn(() => Promise.resolve([{ locked: false }])),
    $transaction: jest.fn(<T>(fn: (tx: unknown) => Promise<T>): Promise<T> => {
      const run = lockChain.then(() => fn(prisma));
      lockChain = run.catch(() => undefined);
      return run;
    }),
  };
  return { rows, wheres, tenantWheres, prisma };
}

function config(mode: string | undefined): ConfigService {
  return {
    get: jest.fn((key: string) =>
      key === SINAPSE_ARRIVAL_MODE_ENV ? mode : undefined,
    ),
  } as unknown as ConfigService;
}

/**
 * `mode: null` = variavel de ambiente ausente. Com o ambiente em ASSIST as
 * outras duas camadas (8.3) tambem ficam em ASSIST por padrao — o que estes
 * testes chamam de "modo ASSIST" e o modo EFETIVO; `modeSeed` muda isso.
 */
function build(
  snap: ArrivalBranchSnapshot,
  mode: string | null = 'ASSIST',
  seed: StoredRow[] = [],
  modeSeed?: ModeSeed,
) {
  const fake = fakePrisma(seed, modeSeed);
  const loadSnapshot = jest.fn().mockResolvedValue(snap);
  const data = {
    loadBranchSnapshot: loadSnapshot,
  } as unknown as ArrivalDataService;
  const service = new ArrivalService(
    fake.prisma as never,
    data,
    config(mode ?? undefined),
  );
  return { ...fake, data, loadSnapshot, service };
}

function collectKeys(value: unknown, out: Set<string>): void {
  if (Array.isArray(value)) {
    for (const item of value) collectKeys(item, out);
    return;
  }
  if (value && typeof value === 'object') {
    for (const [key, inner] of Object.entries(value)) {
      out.add(key);
      collectKeys(inner, out);
    }
  }
}

describe('ArrivalService — regra da sugestao', () => {
  it('DEPART_NOW quando toda parada da primeira corrida esta pronta e o entregador esta disponivel agora', async () => {
    const { service } = build(
      snapshot([stop('a'), stop('b')], [courier('k1')]),
    );
    const out = await service.departures(TENANT, BRANCH, NOW);
    expect(out.mode).toBe('ASSIST');
    expect(out.plan?.status).toBe('FEASIBLE');
    expect(out.suggestion).toMatchObject({
      kind: 'DEPART_NOW',
      courierId: 'k1',
      departAt: NOW_ISO,
      waitingForStopIds: [],
    });
    expect([...(out.suggestion?.stopIds ?? [])].sort()).toEqual(['a', 'b']);
    expect(out.stops.map((s) => s.quality)).toEqual(['UNKNOWN', 'UNKNOWN']);
  });

  it('WAIT_FOR_READY com departAt e waitingForStopIds quando uma parada e prevista para daqui a 6 min', async () => {
    const { service } = build(
      snapshot(
        [stop('a'), stop('b', { readyAt: at(6), readyBasis: 'forecast' })],
        [courier('k1')],
      ),
    );
    const out = await service.departures(TENANT, BRANCH, NOW);
    expect(out.suggestion).toMatchObject({
      kind: 'WAIT_FOR_READY',
      courierId: 'k1',
      departAt: at(6),
      waitingForStopIds: ['b'],
    });
    expect(out.suggestion?.reasons.join(' ')).toContain(
      'aguardando prontidao de b',
    );
  });

  it('prontidao desconhecida nao vira "pronta": entra em waitingForStopIds com motivo', async () => {
    const { service } = build(
      snapshot(
        [stop('a'), stop('b', { readyAt: null, readyBasis: 'unknown' })],
        [courier('k1')],
      ),
    );
    const out = await service.departures(TENANT, BRANCH, NOW);
    expect(out.suggestion?.kind).toBe('WAIT_FOR_READY');
    expect(out.suggestion?.waitingForStopIds).toEqual(['b']);
    expect(out.suggestion?.reasons).toContain('prontidao de b desconhecida');
    expect(out.stops.find((s) => s.id === 'b')).toMatchObject({
      readyAt: null,
      readyBasis: 'unknown',
    });
  });

  it('entregador que so volta depois: WAIT_FOR_READY sem paradas esperando, motivo nomeia o entregador', async () => {
    const { service } = build(
      snapshot(
        [stop('a')],
        [
          courier('k1', {
            status: 'ON_ROUTE',
            availableAt: at(8),
            availableBasis: 'run.returnDueAt',
          }),
        ],
      ),
    );
    const out = await service.departures(TENANT, BRANCH, NOW);
    expect(out.suggestion).toMatchObject({
      kind: 'WAIT_FOR_READY',
      courierId: 'k1',
      departAt: at(8),
      waitingForStopIds: [],
    });
    expect(out.suggestion?.reasons.join(' ')).toContain(
      `entregador k1 disponivel em ${at(8)}`,
    );
  });

  it('M1 (26/09/2026): entregador NA RUA com retorno previsto vencido NUNCA e DEPART_NOW — WAIT_FOR_READY, sem parada esperando, motivo diz que a previsao venceu', async () => {
    const { service, rows } = build(
      snapshot(
        [stop('a'), stop('b')],
        [
          courier('k1', {
            status: 'ON_ROUTE',
            // returnDueAt 11:53, agora 12:00: sete minutos vencidos.
            availableAt: at(-7),
            availableBasis: 'run.returnDueAt',
          }),
        ],
      ),
    );
    const out = await service.departures(TENANT, BRANCH, NOW);
    expect(out.plan?.status).toBe('FEASIBLE');
    // O planner calcula a saida a partir de agora (nao inventa atraso)...
    expect(out.plan?.runs[0].departAt).toBe(NOW_ISO);
    expect(out.plan?.runs[0].reasons.join(' ')).toContain(
      'retorno previsto de k1 (11:53) vencido',
    );
    // ...mas a sugestao nao afirma presenca: previsao nao virou fato.
    expect(out.suggestion).toMatchObject({
      kind: 'WAIT_FOR_READY',
      courierId: 'k1',
      departAt: NOW_ISO,
      waitingForStopIds: [],
    });
    expect(out.suggestion?.reasons).toContain(
      'retorno previsto (11:53) vencido; entregador k1 ainda em rota',
    );
    expect(out.suggestion?.reasons.join(' ')).not.toContain('disponivel agora');
    // O registro guarda a mesma sugestao.
    const record = rows[0].decisionData as DecisionRecord;
    expect(
      (record.recommendation as { suggestion: { kind: string } }).suggestion
        .kind,
    ).toBe('WAIT_FOR_READY');
    // O fallback pela parada despachada (stop.returnDueAt) e a mesma coisa.
    const { service: pelaParada } = build(
      snapshot(
        [stop('a')],
        [
          courier('k1', {
            status: 'ON_ROUTE',
            availableAt: at(-1),
            availableBasis: 'stop.returnDueAt',
          }),
        ],
      ),
    );
    const outParada = await pelaParada.departures(TENANT, BRANCH, NOW);
    expect(outParada.suggestion?.kind).toBe('WAIT_FOR_READY');
    expect(outParada.suggestion?.reasons.join(' ')).toContain(
      'retorno previsto (11:59) vencido',
    );
  });

  it('M2 (26/09/2026): com o fuso da filial as horas dos motivos saem no relogio da parede; sem fuso, UTC', async () => {
    const stops = [
      stop('a'),
      stop('b', { readyAt: at(6), readyBasis: 'forecast' }),
    ];
    const naRua = courier('k1', {
      status: 'ON_ROUTE',
      availableAt: at(-7),
      availableBasis: 'run.returnDueAt',
    });
    const { service: sp } = build(
      snapshot(stops, [naRua], { timeZone: 'America/Sao_Paulo' }),
    );
    const outSp = await sp.departures(TENANT, BRANCH, NOW);
    // 12:06Z = 09:06 em Sao Paulo; 11:53Z = 08:53.
    expect(outSp.plan?.runs[0].reasons.join(' ')).toContain('(09:06)');
    expect(outSp.suggestion?.reasons.join(' ')).toContain(
      'retorno previsto (08:53) vencido',
    );
    expect(outSp.suggestion?.reasons.join(' ')).not.toContain('11:53');
    const { service: utc } = build(snapshot(stops, [naRua]));
    const outUtc = await utc.departures(TENANT, BRANCH, NOW);
    expect(outUtc.plan?.runs[0].reasons.join(' ')).toContain('(12:06)');
    expect(outUtc.suggestion?.reasons.join(' ')).toContain(
      'retorno previsto (11:53) vencido',
    );
  });

  it('NO_COURIER quando o plano nao atribuiu por falta de entregador', async () => {
    const { service } = build(snapshot([stop('a'), stop('b')], []));
    const out = await service.departures(TENANT, BRANCH, NOW);
    expect(out.plan?.status).toBe('INFEASIBLE');
    expect(out.suggestion).toMatchObject({
      kind: 'NO_COURIER',
      courierId: null,
      departAt: null,
      waitingForStopIds: [],
    });
    expect([...(out.suggestion?.stopIds ?? [])].sort()).toEqual(['a', 'b']);
  });

  it('entregador sem hora de disponibilidade fica FORA do plano (null nao vira agora) e o nome vai em missing', async () => {
    const snap = snapshot(
      [stop('a')],
      [
        courier('k1', {
          status: 'ON_ROUTE',
          availableAt: null,
          availableBasis: null,
        }),
      ],
      { missing: ['courier:k1:availableAt'] },
    );
    const { service, rows } = build(snap);
    const out = await service.departures(TENANT, BRANCH, NOW);
    expect(out.suggestion?.kind).toBe('NO_COURIER');
    expect(out.missing).toContain('courier:k1:availableAt');
    const record = rows[0].decisionData as DecisionRecord;
    expect(record.dataQuality).toMatchObject({ couriersWithoutAvailableAt: 1 });
  });
});

describe('ArrivalService — modo, registro e dedupe', () => {
  it('OBSERVE devolve suggestion null mas registra a decisao com mode OBSERVE', async () => {
    const { service, rows, prisma } = build(
      snapshot([stop('a')], [courier('k1')]),
      null,
    );
    const out = await service.departures(TENANT, BRANCH, NOW);
    expect(out.mode).toBe('OBSERVE');
    expect(out.suggestion).toBeNull();
    expect(out.plan?.runs).toHaveLength(1);
    expect(prisma.aiDecisionLog.create).toHaveBeenCalledTimes(1);
    expect(out.decisionId).toBe(rows[0].id);
    const record = rows[0].decisionData as DecisionRecord;
    expect(record).toMatchObject({
      kind: 'RUN_PLAN',
      mode: 'OBSERVE',
      tenantId: TENANT,
      branchId: BRANCH,
      operatorAction: null,
    });
    expect(rows[0].decidedBy).toBe(SINAPSE_ARRIVAL_ACTOR);
    expect(prisma.aiDecisionLog.create.mock.calls[0][0].data).toMatchObject({
      tenantId: TENANT,
      branchId: BRANCH,
      decisionType: SINAPSE_ARRIVAL_DECISION_TYPE,
    });
    // Em OBSERVE o registro guarda a sugestao que NAO foi mostrada: e o que
    // permite medir depois se ela acertaria.
    expect(
      (record.recommendation as { suggestion: { kind: string } }).suggestion
        .kind,
    ).toBe('DEPART_NOW');
  });

  it('qualquer valor que nao seja ASSIST e OBSERVE (nunca AUTO)', () => {
    const snap = snapshot([], []);
    expect(build(snap, 'AUTO').service.resolveMode()).toBe('OBSERVE');
    expect(build(snap, 'assist ').service.resolveMode()).toBe('ASSIST');
    expect(build(snap, '').service.resolveMode()).toBe('OBSERVE');
  });

  it('dedupe: mesmo inputsDigest dentro do TTL reutiliza o registro; expirado grava outro', async () => {
    const snap = snapshot([stop('a'), stop('b')], [courier('k1')]);
    const { service, rows, prisma, data } = build(snap);
    const first = await service.departures(TENANT, BRANCH, NOW);
    // Como o ArrivalDataService faz: o entregador AVAILABLE carrega o relogio
    // da chamada em `availableAt`. O digest nao pode mudar por isso.
    const secondNow = new Date(NOW.getTime() + 30_000);
    (data.loadBranchSnapshot as jest.Mock).mockResolvedValueOnce(
      snapshot(
        [stop('a'), stop('b')],
        [courier('k1', { availableAt: secondNow.toISOString() })],
      ),
    );
    const second = await service.departures(TENANT, BRANCH, secondNow);
    expect(second.decisionId).toBe(first.decisionId);
    expect(prisma.aiDecisionLog.create).toHaveBeenCalledTimes(1);
    expect(rows).toHaveLength(1);

    const later = new Date(NOW.getTime() + (PLAN_TTL_SEC + 1) * 1000);
    const third = await service.departures(TENANT, BRANCH, later);
    expect(third.decisionId).not.toBe(first.decisionId);
    expect(rows).toHaveLength(2);
    expect((rows[0].decisionData as DecisionRecord).inputsDigest).toBe(
      (rows[1].decisionData as DecisionRecord).inputsDigest,
    );
  });

  it('B5 (26/09/2026): ao reutilizar o registro, a resposta e o plano e a sugestao GRAVADOS — nunca um recalculo com o decisionId antigo', async () => {
    const snap = snapshot([stop('a'), stop('b')], [courier('k1')]);
    const { service, rows } = build(snap);
    const first = await service.departures(TENANT, BRANCH, NOW);
    expect(rows).toHaveLength(1);
    // Marca o registro como a busca local com orcamento poderia ter feito:
    // outra ordem, outro motivo. O que o operador ve tem de ser ISTO.
    const record = rows[0].decisionData as DecisionRecord & {
      recommendation: {
        plan: { runs: Array<{ reasons: string[]; stops: unknown[] }> };
        suggestion: { reasons: string[]; stopIds: string[] };
      };
    };
    record.recommendation.plan.runs[0].reasons = ['ordem do registro'];
    record.recommendation.plan.runs[0].stops = [
      ...record.recommendation.plan.runs[0].stops,
    ].reverse();
    record.recommendation.suggestion.reasons = ['motivo do registro'];
    record.recommendation.suggestion.stopIds = ['b', 'a'];

    const second = await service.departures(
      TENANT,
      BRANCH,
      new Date(NOW.getTime() + 30_000),
    );
    expect(second.decisionId).toBe(first.decisionId);
    expect(rows).toHaveLength(1);
    expect(second.plan?.runs[0].reasons).toEqual(['ordem do registro']);
    expect(second.plan?.runs[0].stops.map((s) => s.id)).toEqual(
      [...first.plan!.runs[0].stops.map((s) => s.id)].reverse(),
    );
    expect(second.suggestion).toMatchObject({
      reasons: ['motivo do registro'],
      stopIds: ['b', 'a'],
    });
    // A validade da resposta e a do registro: expira quando ele expira.
    expect(second.expiresAt).toBe(first.expiresAt);
    expect(second.computedAt).toBe(first.computedAt);
    // Registro de outra forma (versao antiga sem `recommendation.plan`): o
    // recem-calculado vale, e o id continua o do registro.
    (rows[0].decisionData as { recommendation: unknown }).recommendation = {
      legado: true,
    };
    const third = await service.departures(
      TENANT,
      BRANCH,
      new Date(NOW.getTime() + 40_000),
    );
    expect(third.decisionId).toBe(first.decisionId);
    expect(third.plan?.runs[0].stops).toHaveLength(2);
    expect(third.suggestion?.kind).toBe('DEPART_NOW');
  });

  it('dedupe: entrada diferente (parada nova) grava um registro novo mesmo dentro do TTL', async () => {
    const { service, rows, data } = build(
      snapshot([stop('a')], [courier('k1')]),
    );
    await service.departures(TENANT, BRANCH, NOW);
    (data.loadBranchSnapshot as jest.Mock).mockResolvedValue(
      snapshot([stop('a'), stop('b')], [courier('k1')]),
    );
    await service.departures(TENANT, BRANCH, new Date(NOW.getTime() + 10_000));
    expect(rows).toHaveLength(2);
  });

  it('sem origem: plan null, decisionId null, missing nomeia o que faltou e nada e gravado', async () => {
    const { service, prisma } = build(
      snapshot([stop('a')], [courier('k1')], {
        origin: null,
        missing: ['origin'],
      }),
    );
    const out = await service.departures(TENANT, BRANCH, NOW);
    expect(out.plan).toBeNull();
    expect(out.suggestion).toBeNull();
    expect(out.decisionId).toBeNull();
    expect(out.missing).toEqual(['origin']);
    expect(out.stops).toHaveLength(1);
    expect(prisma.aiDecisionLog.create).not.toHaveBeenCalled();
  });

  it('sem parada: nada a decidir, nada gravado, expiresAt = now + TTL', async () => {
    const { service, prisma } = build(snapshot([], [courier('k1')]));
    const out = await service.departures(TENANT, BRANCH, NOW);
    expect(out.plan).toBeNull();
    expect(out.decisionId).toBeNull();
    expect(out.expiresAt).toBe(at(PLAN_TTL_SEC / 60));
    expect(prisma.aiDecisionLog.create).not.toHaveBeenCalled();
  });

  it('decisionData nao carrega PII nem coordenadas: so ids, horas e numeros', async () => {
    const { service, rows } = build(
      snapshot([stop('a'), stop('b')], [courier('k1')]),
    );
    await service.departures(TENANT, BRANCH, NOW);
    const keys = new Set<string>();
    collectKeys(rows[0].decisionData, keys);
    const pii = [...keys].filter((k) => isPiiKey(k));
    expect(pii).toEqual([]);
    expect(keys.has('lat')).toBe(false);
    expect(keys.has('lng')).toBe(false);
    expect(keys.has('position')).toBe(false);
    const json = JSON.stringify(rows[0].decisionData);
    expect(json).not.toContain('-23.55');
    expect(json).not.toContain('-46.63');
    expect(json).toContain('"a"');
  });

  it('toda consulta ao registro leva tenantId e branchId no where', async () => {
    const { service, wheres, tenantWheres } = build(
      snapshot([stop('a')], [courier('k1')]),
    );
    const out = await service.departures(TENANT, BRANCH, NOW);
    await service.recordAction(
      TENANT,
      BRANCH,
      out.decisionId!,
      'ACCEPTED',
      undefined,
      'u1',
      NOW,
    );
    expect(wheres.length).toBeGreaterThan(0);
    for (const where of wheres) {
      expect(where).toMatchObject({ tenantId: TENANT, branchId: BRANCH });
    }
    // 8.3: a chave do tenant e lida pelo tenant e pela chave, e so.
    expect(tenantWheres.length).toBeGreaterThan(0);
    for (const where of tenantWheres) {
      expect(where).toEqual({
        tenantId: TENANT,
        key: 'SINAPSE_ARRIVAL_ASSIST_ENABLED',
      });
    }
  });
});

describe('ArrivalService — acao do operador', () => {
  it('grava operatorAction e decidedBy; repetir a mesma acao devolve o mesmo estado', async () => {
    const { service, rows } = build(snapshot([stop('a')], [courier('k1')]));
    const out = await service.departures(TENANT, BRANCH, NOW);
    const once = await service.recordAction(
      TENANT,
      BRANCH,
      out.decisionId!,
      'ACCEPTED',
      undefined,
      'user-1',
      NOW,
    );
    expect(once).toEqual({
      decisionId: out.decisionId,
      operatorAction: 'ACCEPTED',
      overrideReason: null,
    });
    const twice = await service.recordAction(
      TENANT,
      BRANCH,
      out.decisionId!,
      'ACCEPTED',
      undefined,
      'user-1',
      new Date(NOW.getTime() + 5_000),
    );
    expect(twice).toEqual(once);
    expect(rows[0].decidedBy).toBe('user-1');
    expect(rows[0].decisionData).toMatchObject({
      operatorAction: 'ACCEPTED',
      overrideReason: null,
      inputsDigest: expect.any(String),
    });
  });

  it('OVERRIDDEN exige motivo e o guarda; IGNORED limpa o motivo', async () => {
    const { service, rows } = build(snapshot([stop('a')], [courier('k1')]));
    const out = await service.departures(TENANT, BRANCH, NOW);
    await expect(
      service.recordAction(
        TENANT,
        BRANCH,
        out.decisionId!,
        'OVERRIDDEN',
        '  ',
        'u',
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    const overridden = await service.recordAction(
      TENANT,
      BRANCH,
      out.decisionId!,
      'OVERRIDDEN',
      'cliente pediu para esperar',
      'u',
    );
    expect(overridden.overrideReason).toBe('cliente pediu para esperar');
    const ignored = await service.recordAction(
      TENANT,
      BRANCH,
      out.decisionId!,
      'IGNORED',
      'sobra',
      'u',
    );
    expect(ignored).toMatchObject({
      operatorAction: 'IGNORED',
      overrideReason: null,
    });
    expect(rows[0].decisionData).toMatchObject({ operatorAction: 'IGNORED' });
  });

  it('404 quando a decisao nao existe nesta filial', async () => {
    const { service } = build(snapshot([stop('a')], [courier('k1')]));
    await expect(
      service.recordAction(
        TENANT,
        BRANCH,
        'nao-existe',
        'ACCEPTED',
        undefined,
        'u',
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('ArrivalService — dicas para a cozinha', () => {
  it('OBSERVE: hints vazio, mesmo com plano', async () => {
    const { service } = build(
      snapshot([stop('a')], [courier('k1')]),
      'OBSERVE',
    );
    const out = await service.departureHints(TENANT, BRANCH, NOW);
    expect(out.hints).toEqual([]);
    expect(out.basedOnNow).toBe(NOW_ISO);
  });

  it('ASSIST: uma dica por parada com pedido AINDA NA COZINHA, readyBy = saida - folga, blocking na parada que segura a saida', async () => {
    /*
     * 26/09/2026 (B4): a parada `a` tem prontidao OBSERVADA — ja saiu do
     * forno — e deixou de ganhar dica: nao ha o que pedir a cozinha. Ate
     * aqui este teste esperava `['a', 'b']`; a mudanca e a intencao.
     */
    const { service } = build(
      snapshot(
        [
          stop('a'),
          stop('b', { readyAt: at(6), readyBasis: 'forecast' }),
          stop('c', { orderId: null, readyAt: null, readyBasis: 'unknown' }),
        ],
        [courier('k1')],
      ),
    );
    const out = await service.departureHints(TENANT, BRANCH, NOW);
    expect(out.hints.map((h) => h.deliveryId)).toEqual(['b']);
    const b = out.hints.find((h) => h.deliveryId === 'b')!;
    expect(b).toMatchObject({
      orderId: 'order-b',
      courierId: 'k1',
      departAt: at(6),
      readyBy: at(4),
      runStopCount: 3,
      blocking: true,
    });
  });

  it('quando tudo ja esta pronto (observado) a cozinha nao recebe dica nenhuma', async () => {
    // 26/09/2026 (B4): eram duas dicas com `blocking: false`; pronta e
    // pronta, e "pronto ate 11:58" as 12:00 nao e pedido, e prazo vencido.
    const { service } = build(
      snapshot([stop('a'), stop('b')], [courier('k1')]),
    );
    const out = await service.departureHints(TENANT, BRANCH, NOW);
    expect(out.hints).toEqual([]);
  });

  it('M3 (26/09/2026): blocking e o MESMO conjunto que a doca mostra em waitingForStopIds — prontidao desconhecida segura a saida nas duas telas', async () => {
    const { service } = build(
      snapshot(
        [
          stop('a', { readyAt: null, readyBasis: 'unknown' }),
          stop('b'),
          stop('c', { readyAt: at(6), readyBasis: 'forecast' }),
        ],
        [courier('k1')],
      ),
    );
    const doca = await service.departures(TENANT, BRANCH, NOW);
    expect(doca.suggestion?.kind).toBe('WAIT_FOR_READY');
    expect([...(doca.suggestion?.waitingForStopIds ?? [])].sort()).toEqual([
      'a',
      'c',
    ]);
    const cozinha = await service.departureHints(TENANT, BRANCH, NOW);
    const byId = new Map(cozinha.hints.map((h) => [h.deliveryId, h]));
    // `a` sem hora: a doca espera por ela; a cozinha tem de dizer o mesmo.
    // Antes, `blocking` exigia `readyAt !== null` e `a` saia como "nao
    // segura nada" enquanto a doca dizia "aguardando a".
    expect(byId.get('a')?.blocking).toBe(true);
    // `c` e a prontidao mais tardia da corrida: segura.
    expect(byId.get('c')?.blocking).toBe(true);
    // `b` esta pronta (observada): sem dica.
    expect(byId.has('b')).toBe(false);
    // Subconjunto: toda dica `blocking` esta em waitingForStopIds.
    for (const hint of cozinha.hints) {
      if (hint.blocking) {
        expect(doca.suggestion?.waitingForStopIds).toContain(hint.deliveryId);
      }
    }
  });

  it('M3: quando e o ENTREGADOR que chega depois da prontidao, a parada prevista nao "segura" a saida', async () => {
    const { service } = build(
      snapshot(
        [stop('a', { readyAt: at(6), readyBasis: 'forecast' })],
        [
          courier('k1', {
            status: 'ON_ROUTE',
            availableAt: at(10),
            availableBasis: 'run.returnDueAt',
          }),
        ],
      ),
    );
    const doca = await service.departures(TENANT, BRANCH, NOW);
    expect(doca.suggestion?.waitingForStopIds).toEqual(['a']);
    expect(doca.suggestion?.departAt).toBe(at(10));
    const cozinha = await service.departureHints(TENANT, BRANCH, NOW);
    const a = cozinha.hints.find((h) => h.deliveryId === 'a')!;
    // A doca espera a prontidao de `a`, mas quem segura a SAIDA (10 min) e o
    // entregador: a cozinha nao ouve que o pedido dela atrasa a moto.
    expect(a.blocking).toBe(false);
    expect(a.departAt).toBe(at(10));
    expect(a.readyBy).toBe(at(8));
  });

  it('B4 (26/09/2026): readyBy nunca fica no passado — saida agora pede "pronto ate agora", nao "ha dois minutos"', async () => {
    const { service } = build(
      snapshot(
        [stop('a', { readyAt: at(1), readyBasis: 'forecast' })],
        [courier('k1')],
      ),
    );
    const out = await service.departureHints(TENANT, BRANCH, NOW);
    const a = out.hints.find((h) => h.deliveryId === 'a')!;
    // Saida 12:01 menos a folga de 2 min daria 11:59: preso em 12:00.
    expect(a.departAt).toBe(at(1));
    expect(a.readyBy).toBe(NOW_ISO);
    expect(Date.parse(a.readyBy)).toBeGreaterThanOrEqual(NOW.getTime());
    expect(a.blocking).toBe(true);
  });
});

async function conflictBody(
  pending: Promise<unknown>,
): Promise<Record<string, unknown>> {
  try {
    await pending;
  } catch (error) {
    expect(error).toBeInstanceOf(ConflictException);
    return (error as ConflictException).getResponse() as Record<
      string,
      unknown
    >;
  }
  throw new Error('esperava 409');
}

describe('ArrivalService — R2-B6 motivos como codigo (27/09/2026)', () => {
  it('DEPART_NOW: codigo com entregador e contagem; corrida sem motivo tem reasonCodes vazio', async () => {
    const { service } = build(
      snapshot([stop('a'), stop('b')], [courier('k1')]),
    );
    const out = await service.departures(TENANT, BRANCH, NOW);
    expect(out.suggestion?.reasonCodes).toEqual([
      { code: 'DEPART_NOW', params: { courierId: 'k1', count: 2 } },
    ]);
    expect(out.plan?.runs[0].reasons).toEqual([]);
    expect(out.plan?.runs[0].reasonCodes).toEqual([]);
  });

  it('WAIT_FOR_READY: WAIT_READY com a hora em ISO (uma vez, mesmo dita pela corrida e pela sugestao) e READY_UNKNOWN', async () => {
    const { service } = build(
      snapshot(
        [
          stop('a'),
          stop('b', { readyAt: at(6), readyBasis: 'forecast' }),
          stop('c', { readyAt: null, readyBasis: 'unknown' }),
        ],
        [courier('k1')],
        { timeZone: 'America/Sao_Paulo' },
      ),
    );
    const out = await service.departures(TENANT, BRANCH, NOW);
    const run = out.plan!.runs[0];
    // Na corrida: paralelo a `reasons`.
    expect(run.reasonCodes).toEqual([
      { code: 'WAIT_READY', params: { stopId: 'b', readyAt: at(6) } },
    ]);
    expect(run.reasons[0]).toContain('(09:06)');
    // Na sugestao: sem repeticao.
    const codes = out.suggestion!.reasonCodes;
    expect(codes).toHaveLength(2);
    expect(codes).toEqual(
      expect.arrayContaining([
        { code: 'WAIT_READY', params: { stopId: 'b', readyAt: at(6) } },
        { code: 'READY_UNKNOWN', params: { stopId: 'c' } },
      ]),
    );
    expect(out.suggestion!.reasons).toHaveLength(3);
  });

  it('WAIT_COURIER quando o entregador so volta depois; COURIER_RETURN_OVERDUE (uma vez) quando o retorno previsto venceu', async () => {
    const { service: depois } = build(
      snapshot(
        [stop('a')],
        [
          courier('k1', {
            status: 'ON_ROUTE',
            availableAt: at(8),
            availableBasis: 'run.returnDueAt',
          }),
        ],
      ),
    );
    const later = await depois.departures(TENANT, BRANCH, NOW);
    expect(later.suggestion?.reasonCodes).toEqual([
      { code: 'WAIT_COURIER', params: { courierId: 'k1', availableAt: at(8) } },
    ]);

    const { service: vencido } = build(
      snapshot(
        [stop('a')],
        [
          courier('k1', {
            status: 'ON_ROUTE',
            availableAt: at(-7),
            availableBasis: 'run.returnDueAt',
          }),
        ],
      ),
    );
    const overdue = await vencido.departures(TENANT, BRANCH, NOW);
    expect(overdue.plan?.runs[0].reasonCodes).toEqual([
      {
        code: 'COURIER_RETURN_OVERDUE',
        params: { courierId: 'k1', returnDueAt: at(-7) },
      },
    ]);
    expect(overdue.suggestion?.reasons).toHaveLength(2);
    expect(overdue.suggestion?.reasonCodes).toEqual([
      {
        code: 'COURIER_RETURN_OVERDUE',
        params: { courierId: 'k1', returnDueAt: at(-7) },
      },
    ]);
  });

  it('NO_COURIER sem parametros; espera sem corrida nomeia a restricao em STOP_UNPLACED', async () => {
    const { service: semFrota } = build(snapshot([stop('a'), stop('b')], []));
    const none = await semFrota.departures(TENANT, BRANCH, NOW);
    expect(none.suggestion?.reasonCodes).toEqual([
      { code: 'NO_COURIER', params: {} },
    ]);

    const { service: grande } = build(
      snapshot([stop('a', { units: 10 })], [courier('k1')]),
    );
    const tooBig = await grande.departures(TENANT, BRANCH, NOW);
    expect(tooBig.plan?.runs).toEqual([]);
    expect(tooBig.suggestion?.kind).toBe('WAIT_FOR_READY');
    // 8.4: com a carga da parada e o maior limite da frota, na unidade.
    expect(tooBig.suggestion?.reasonCodes).toEqual([
      {
        code: 'STOP_UNPLACED',
        params: {
          violation: 'CAPACITY',
          stopId: 'a',
          unit: 'ITEMS_APPROX',
          units: 10,
          limit: 6,
        },
      },
    ]);
  });

  it('registro gravado antes dos codigos: reutilizado, a resposta traz reasonCodes vazio (o painel cai para reasons)', async () => {
    const { service, rows } = build(
      snapshot(
        [stop('a'), stop('b', { readyAt: at(6), readyBasis: 'forecast' })],
        [courier('k1')],
      ),
    );
    await service.departures(TENANT, BRANCH, NOW);
    const record = rows[0].decisionData as {
      recommendation: {
        plan: { runs: Array<{ reasonCodes?: unknown }> };
        suggestion: { reasonCodes?: unknown };
      };
    };
    delete record.recommendation.plan.runs[0].reasonCodes;
    delete record.recommendation.suggestion.reasonCodes;
    const again = await service.departures(
      TENANT,
      BRANCH,
      new Date(NOW.getTime() + 10_000),
    );
    expect(again.plan?.runs[0].reasonCodes).toEqual([]);
    expect(again.suggestion?.reasonCodes).toEqual([]);
    expect(again.suggestion?.reasons.length).toBeGreaterThan(0);
  });
});

describe('ArrivalService — R3-M7 computacao compartilhada (27/09/2026)', () => {
  afterEach(() => jest.restoreAllMocks());

  it('o segundo departures dentro do TTL nao planeja de novo: o registro e procurado antes do plano', async () => {
    const planSpy = jest.spyOn(runPlanner, 'planRuns');
    const { service, prisma } = build(
      snapshot([stop('a'), stop('b')], [courier('k1')]),
    );
    const first = await service.departures(TENANT, BRANCH, NOW);
    const second = await service.departures(
      TENANT,
      BRANCH,
      new Date(NOW.getTime() + 30_000),
    );
    expect(planSpy).toHaveBeenCalledTimes(1);
    expect(prisma.aiDecisionLog.create).toHaveBeenCalledTimes(1);
    expect(second.decisionId).toBe(first.decisionId);
    expect(second.plan).toEqual(first.plan);
    expect(second.suggestion).toEqual(first.suggestion);
  });

  it('as dicas da cozinha reaproveitam a computacao da doca (sem novo plano nem novo registro)', async () => {
    const planSpy = jest.spyOn(runPlanner, 'planRuns');
    const { service, prisma } = build(
      snapshot(
        [stop('a'), stop('b', { readyAt: at(6), readyBasis: 'forecast' })],
        [courier('k1')],
      ),
    );
    const doca = await service.departures(TENANT, BRANCH, NOW);
    const cozinha = await service.departureHints(
      TENANT,
      BRANCH,
      new Date(NOW.getTime() + 10_000),
    );
    expect(planSpy).toHaveBeenCalledTimes(1);
    expect(prisma.aiDecisionLog.create).toHaveBeenCalledTimes(1);
    expect(cozinha.expiresAt).toBe(doca.expiresAt);
    expect(cozinha.hints.map((h) => h.departAt)).toEqual([
      doca.plan!.runs[0].departAt,
    ]);
  });

  it('chamadas simultaneas da doca e da cozinha: UM retrato, UM plano; terminada, a proxima computa de novo', async () => {
    const planSpy = jest.spyOn(runPlanner, 'planRuns');
    const { service, loadSnapshot } = build(
      snapshot(
        [stop('a'), stop('b', { readyAt: at(6), readyBasis: 'forecast' })],
        [courier('k1')],
      ),
    );
    const [doca, cozinha] = await Promise.all([
      service.departures(TENANT, BRANCH, NOW),
      service.departureHints(TENANT, BRANCH, NOW),
    ]);
    expect(loadSnapshot).toHaveBeenCalledTimes(1);
    expect(planSpy).toHaveBeenCalledTimes(1);
    expect(cozinha.hints[0].departAt).toBe(doca.plan!.runs[0].departAt);
    // Outra filial nao compartilha.
    await Promise.all([
      service.departures(TENANT, BRANCH, NOW),
      service.departures(TENANT, 'outra-filial', NOW),
    ]);
    expect(loadSnapshot).toHaveBeenCalledTimes(3);
  });

  it('com o servico de dados de verdade: o segundo departures no TTL nao repete as consultas pesadas da cozinha', async () => {
    const planSpy = jest.spyOn(runPlanner, 'planRuns');
    const fake = fakePrisma();
    const statusIn = (where: Record<string, unknown>): unknown[] =>
      (where.status as { in?: unknown[] } | undefined)?.in ?? [];
    const dt = (minutes: number) => new Date(at(minutes));
    const stopRow = (id: string, lat: number) => ({
      id,
      orderId: `order-${id}`,
      placedAt: dt(-20),
      latitude: lat,
      longitude: -46.631,
      items: null,
      routeSeq: null,
      routeDurationSec: null,
      routeSource: null,
      plannedLegMeters: null,
      distanceMeters: null,
      promisedAt: null,
      promisedDeadlineAt: dt(40),
      order: {
        items: [
          {
            id: `${id}-i1`,
            quantity: 1,
            kitchenStationId: 'st-forno',
            product: {
              categoryId: 'cat-pizza',
              kitchenStationId: 'st-forno',
              preparationTimeMinutes: 10,
            },
          },
        ],
        kitchenTickets: [
          {
            id: `t-${id}`,
            status: 'READY',
            kitchenStationId: 'st-forno',
            createdAt: dt(-20),
            startedAt: dt(-15),
            readyAt: dt(-5),
            deliveredAt: null,
          },
        ],
        channelLink: null,
      },
    });
    const prisma = {
      ...fake.prisma,
      branch: {
        findFirst: jest.fn(() =>
          Promise.resolve({
            latitude: -23.55,
            longitude: -46.63,
            timezone: null,
            settings: null,
          }),
        ),
      },
      deliveryOrder: {
        findMany: jest.fn((args: { where: Record<string, unknown> }) =>
          Promise.resolve(
            statusIn(args.where).includes('PENDING')
              ? [stopRow('a', -23.551), stopRow('b', -23.552)]
              : [],
          ),
        ),
      },
      courier: {
        findMany: jest.fn(() =>
          Promise.resolve([{ id: 'k1', status: 'AVAILABLE' }]),
        ),
      },
      deliveryRun: { findMany: jest.fn(() => Promise.resolve([])) },
      kitchenStation: {
        findMany: jest.fn(() => Promise.resolve([{ id: 'st-forno' }])),
      },
      // Fila ativa vazia e uma comanda terminada na amostra: o que se conta
      // aqui e QUANTAS VEZES cada leitura acontece.
      kitchenTicket: {
        findMany: jest.fn((args: { where: Record<string, unknown> }) =>
          Promise.resolve(
            statusIn(args.where).includes('READY')
              ? [
                  {
                    kitchenStationId: 'st-forno',
                    startedAt: dt(-60),
                    readyAt: dt(-50),
                    items: [],
                  },
                ]
              : [],
          ),
        ),
      },
      publicOrderTicket: { findMany: jest.fn(() => Promise.resolve([])) },
      // Sem regra de qualidade na filial (8.5).
      sinapseQualityRule: { findMany: jest.fn(() => Promise.resolve([])) },
      sinapsePackagingProfile: {
        findMany: jest.fn(() => Promise.resolve([])),
      },
    };
    const service = new ArrivalService(
      prisma as never,
      new ArrivalDataService(prisma as never),
      config('ASSIST'),
    );
    const heavyCalls = () =>
      prisma.kitchenTicket.findMany.mock.calls.filter(([args]) =>
        statusIn(args.where).includes('READY'),
      ).length;

    const first = await service.departures(TENANT, BRANCH, NOW);
    const second = await service.departures(
      TENANT,
      BRANCH,
      new Date(NOW.getTime() + 30_000),
    );
    expect(first.suggestion?.kind).toBe('DEPART_NOW');
    expect(second.decisionId).toBe(first.decisionId);
    expect(heavyCalls()).toBe(1);
    expect(prisma.kitchenStation.findMany).toHaveBeenCalledTimes(1);
    expect(planSpy).toHaveBeenCalledTimes(1);
    expect(fake.prisma.aiDecisionLog.create).toHaveBeenCalledTimes(1);
    // E as dicas no mesmo minuto tambem nao.
    await service.departureHints(
      TENANT,
      BRANCH,
      new Date(NOW.getTime() + 40_000),
    );
    expect(heavyCalls()).toBe(1);
    expect(planSpy).toHaveBeenCalledTimes(1);
  });
});

describe('ArrivalService — E05 plano expirado e reserva do roteiro (27/09/2026)', () => {
  const ttlMs = PLAN_TTL_SEC * 1000;

  it('ACCEPTED de plano expirado e 409 SINAPSE_PLAN_EXPIRED e nada e gravado; OVERRIDDEN e IGNORED continuam aceitos', async () => {
    const { service, rows, prisma } = build(
      snapshot([stop('a')], [courier('k1')]),
    );
    const out = await service.departures(TENANT, BRANCH, NOW);
    const body = await conflictBody(
      service.recordAction(
        TENANT,
        BRANCH,
        out.decisionId!,
        'ACCEPTED',
        undefined,
        'u1',
        new Date(NOW.getTime() + ttlMs),
      ),
    );
    expect(body).toMatchObject({
      code: SINAPSE_PLAN_EXPIRED,
      decisionId: out.decisionId,
      expiredAt: out.expiresAt,
    });
    expect(prisma.aiDecisionLog.updateMany).not.toHaveBeenCalled();
    expect((rows[0].decisionData as DecisionRecord).operatorAction).toBeNull();

    // Um segundo antes de expirar ainda aceita.
    const { service: aTempo } = build(snapshot([stop('a')], [courier('k1')]));
    const fresh = await aTempo.departures(TENANT, BRANCH, NOW);
    await expect(
      aTempo.recordAction(
        TENANT,
        BRANCH,
        fresh.decisionId!,
        'ACCEPTED',
        undefined,
        'u1',
        new Date(NOW.getTime() + ttlMs - 1_000),
      ),
    ).resolves.toMatchObject({ operatorAction: 'ACCEPTED' });

    // Registro nao e uso: sobrescrever ou ignorar plano velho e aceito.
    const later = new Date(NOW.getTime() + 10 * ttlMs);
    await expect(
      service.recordAction(
        TENANT,
        BRANCH,
        out.decisionId!,
        'OVERRIDDEN',
        'sai com outro entregador',
        'u1',
        later,
      ),
    ).resolves.toMatchObject({ operatorAction: 'OVERRIDDEN' });
    await expect(
      service.recordAction(
        TENANT,
        BRANCH,
        out.decisionId!,
        'IGNORED',
        undefined,
        'u1',
        later,
      ),
    ).resolves.toMatchObject({ operatorAction: 'IGNORED' });
  });

  it('duas decisoes diferentes com paradas em comum: a segunda aceitacao e 409 SINAPSE_STOPS_ALREADY_ACCEPTED; a reserva vale so enquanto a aceita vale', async () => {
    const { service, rows, data } = build(
      snapshot([stop('a'), stop('b')], [courier('k1')]),
    );
    const d1 = await service.departures(TENANT, BRANCH, NOW);
    (data.loadBranchSnapshot as jest.Mock).mockResolvedValue(
      snapshot([stop('a'), stop('b'), stop('c')], [courier('k1')]),
    );
    const d2 = await service.departures(
      TENANT,
      BRANCH,
      new Date(NOW.getTime() + 10_000),
    );
    expect(d2.decisionId).not.toBe(d1.decisionId);
    expect(rows).toHaveLength(2);

    await service.recordAction(
      TENANT,
      BRANCH,
      d1.decisionId!,
      'ACCEPTED',
      undefined,
      'u1',
      new Date(NOW.getTime() + 20_000),
    );
    const body = await conflictBody(
      service.recordAction(
        TENANT,
        BRANCH,
        d2.decisionId!,
        'ACCEPTED',
        undefined,
        'u2',
        new Date(NOW.getTime() + 25_000),
      ),
    );
    expect(body).toMatchObject({
      code: SINAPSE_STOPS_ALREADY_ACCEPTED,
      decisionId: d2.decisionId,
      acceptedDecisionId: d1.decisionId,
    });
    expect([...(body.stopIds as string[])].sort()).toEqual(['a', 'b']);
    const second = rows.find((r) => r.id === d2.decisionId)!;
    expect((second.decisionData as DecisionRecord).operatorAction).toBeNull();

    // A aceita de d1 expira em NOW + TTL; d2 (criada 10 s depois) ainda vale.
    await expect(
      service.recordAction(
        TENANT,
        BRANCH,
        d2.decisionId!,
        'ACCEPTED',
        undefined,
        'u2',
        new Date(NOW.getTime() + ttlMs + 1_000),
      ),
    ).resolves.toMatchObject({ operatorAction: 'ACCEPTED' });
  });

  it('a mesma decisao aceita duas vezes devolve o mesmo resultado e grava uma vez so', async () => {
    const { service, prisma } = build(snapshot([stop('a')], [courier('k1')]));
    const out = await service.departures(TENANT, BRANCH, NOW);
    const [one, two] = await Promise.all([
      service.recordAction(
        TENANT,
        BRANCH,
        out.decisionId!,
        'ACCEPTED',
        undefined,
        'u1',
        NOW,
      ),
      service.recordAction(
        TENANT,
        BRANCH,
        out.decisionId!,
        'ACCEPTED',
        undefined,
        'u2',
        NOW,
      ),
    ]);
    expect(two).toEqual(one);
    expect(one).toEqual({
      decisionId: out.decisionId,
      operatorAction: 'ACCEPTED',
      overrideReason: null,
    });
    expect(prisma.aiDecisionLog.updateMany).toHaveBeenCalledTimes(1);
    expect(prisma.$queryRaw).toHaveBeenCalledTimes(2);
  });

  it('sugestao sem entregador (NO_COURIER) aceita nao reserva parada', async () => {
    const { service, data } = build(snapshot([stop('a')], []));
    const semFrota = await service.departures(TENANT, BRANCH, NOW);
    expect(semFrota.suggestion?.kind).toBe('NO_COURIER');
    await service.recordAction(
      TENANT,
      BRANCH,
      semFrota.decisionId!,
      'ACCEPTED',
      undefined,
      'u1',
      NOW,
    );
    (data.loadBranchSnapshot as jest.Mock).mockResolvedValue(
      snapshot([stop('a')], [courier('k1')]),
    );
    const comFrota = await service.departures(
      TENANT,
      BRANCH,
      new Date(NOW.getTime() + 5_000),
    );
    await expect(
      service.recordAction(
        TENANT,
        BRANCH,
        comFrota.decisionId!,
        'ACCEPTED',
        undefined,
        'u1',
        new Date(NOW.getTime() + 6_000),
      ),
    ).resolves.toMatchObject({ operatorAction: 'ACCEPTED' });
  });
});

describe('ArrivalService — 8.1 DEPART_NOW so com prontidao OBSERVADA (V3-AI04)', () => {
  /**
   * O retrato prende a previsao vencida em `ceilToMinute(max(previsao,
   * agora))`. Com `agora` exatamente na virada do minuto, `readyAt == agora`
   * e a regra antiga ("readyAt observado OU previsto <= agora") via a parada
   * como pronta: DEPART_NOW sobre uma PREVISAO — a comanda ainda em preparo.
   */
  function boundaryPlan(stops: ArrivalStopSnapshot[]) {
    const snap = snapshot(stops, [courier('k1')]);
    const plan = runPlanner.planRuns({
      now: NOW_ISO,
      origin: ORIGIN,
      stops: stops.map((s) => ({
        id: s.id,
        readyAt: s.readyAt,
        promisedAt: s.promisedAt,
        serviceSec: 180,
        units: s.units,
      })),
      couriers: [
        {
          id: 'k1',
          availableAt: NOW_ISO,
          availableBasis: 'now',
          capacityUnits: 6,
          maxStops: 4,
        },
      ],
      matrix: snap.matrix!,
      config: {
        timeBudgetMs: 1_000,
        waitAtStoreForReadyMaxSec: 900,
        returnToStore: true,
        seed: 1,
      },
      clock: () => 0,
    });
    return { snap, plan };
  }

  it('previsao presa exatamente em agora (virada do minuto) NUNCA e DEPART_NOW: WAIT_FOR_READY, bloqueio KITCHEN_FORECAST_EXPIRED, applicable false', () => {
    expect(NOW.getTime() % 60_000).toBe(0);
    const stops = [
      stop('a'),
      stop('b', { readyAt: NOW_ISO, readyBasis: 'forecast' }),
    ];
    const { snap, plan } = boundaryPlan(stops);
    // O planejador sai agora: pela conta dele b "esta pronta" as 12:00.
    expect(plan.runs[0].departAt).toBe(NOW_ISO);

    const suggestion = deriveSuggestion(
      plan,
      snap.stops,
      snap.couriers,
      NOW_ISO,
      { mode: 'ASSIST' },
    );
    expect(suggestion).toMatchObject({
      kind: 'WAIT_FOR_READY',
      courierId: 'k1',
      waitingForStopIds: ['b'],
      applicable: false,
      blockers: [
        { kind: 'KITCHEN_FORECAST_EXPIRED', stopId: 'b', at: NOW_ISO },
      ],
    });
    expect(suggestion?.reasonCodes.map((c) => c.code)).not.toContain(
      'DEPART_NOW',
    );
  });

  it('pela rota inteira: a doca espera a previsao vencida e a cozinha ouve que ela segura a saida', async () => {
    const { service, rows } = build(
      snapshot(
        [stop('a'), stop('b', { readyAt: NOW_ISO, readyBasis: 'forecast' })],
        [courier('k1')],
      ),
    );
    const doca = await service.departures(TENANT, BRANCH, NOW);
    expect(doca.suggestion).toMatchObject({
      kind: 'WAIT_FOR_READY',
      waitingForStopIds: ['b'],
      applicable: false,
      blockers: [
        { kind: 'KITCHEN_FORECAST_EXPIRED', stopId: 'b', at: NOW_ISO },
      ],
    });
    // Codigo do catalogo que a doca ja traduz; a frase diz que venceu.
    expect(doca.suggestion?.reasonCodes).toEqual([
      { code: 'WAIT_READY', params: { stopId: 'b', readyAt: NOW_ISO } },
    ]);
    expect(doca.suggestion?.reasons.join(' ')).toContain(
      'previsao de prontidao de b vencida',
    );
    // O registro guarda a mesma sugestao, com o bloqueio.
    const record = rows[0].decisionData as DecisionRecord;
    expect(
      (record.recommendation as { suggestion: { blockers: unknown[] } })
        .suggestion.blockers,
    ).toEqual([{ kind: 'KITCHEN_FORECAST_EXPIRED', stopId: 'b', at: NOW_ISO }]);

    const cozinha = await service.departureHints(TENANT, BRANCH, NOW);
    const b = cozinha.hints.find((h) => h.deliveryId === 'b');
    // Antes de 8.1 a previsao presa em "agora" empatava com o entregador
    // (tambem "agora") e saia `blocking: false` — enquanto a doca esperava.
    expect(b?.blocking).toBe(true);
    expect(doca.suggestion?.waitingForStopIds).toContain(b?.deliveryId);
  });

  it('DEPART_NOW com tudo observado e entregador na loja: applicable so em ASSIST; em OBSERVE o registro guarda applicable false', async () => {
    const { service: assist } = build(
      snapshot([stop('a'), stop('b')], [courier('k1')]),
    );
    const out = await assist.departures(TENANT, BRANCH, NOW);
    expect(out.suggestion).toMatchObject({
      kind: 'DEPART_NOW',
      applicable: true,
      blockers: [],
    });

    const { service: observe, rows } = build(
      snapshot([stop('a'), stop('b')], [courier('k1')]),
      'OBSERVE',
    );
    const quiet = await observe.departures(TENANT, BRANCH, NOW);
    expect(quiet.suggestion).toBeNull();
    const record = rows[0].decisionData as DecisionRecord;
    expect(
      (record.recommendation as { suggestion: Record<string, unknown> })
        .suggestion,
    ).toMatchObject({ kind: 'DEPART_NOW', applicable: false, blockers: [] });

    // Pura, sem modo: nao autoriza aplicar nada.
    const { snap, plan } = boundaryPlan([stop('a'), stop('b')]);
    expect(
      deriveSuggestion(plan, snap.stops, snap.couriers, NOW_ISO),
    ).toMatchObject({ kind: 'DEPART_NOW', applicable: false });
    // Plano vencido tambem nao.
    expect(
      deriveSuggestion(
        { ...plan, expiresAt: NOW_ISO },
        snap.stops,
        snap.couriers,
        NOW_ISO,
        { mode: 'ASSIST' },
      ),
    ).toMatchObject({ kind: 'DEPART_NOW', applicable: false });
  });

  it('blockers por fonte: previsao futura, sem hora, retorno previsto, retorno vencido, entregador sem hora', () => {
    const stops = [
      stop('a'),
      stop('b', { readyAt: at(6), readyBasis: 'forecast' }),
      stop('c', { readyAt: null, readyBasis: 'unknown' }),
    ];
    const { snap, plan } = boundaryPlan(stops);
    const run = plan.runs[0];
    const order = run.stops.map((s) => s.id).filter((id) => id !== 'a');
    const kitchen = order.map((id) =>
      id === 'b'
        ? { kind: 'KITCHEN_FORECAST', stopId: 'b', at: at(6) }
        : { kind: 'KITCHEN_UNKNOWN', stopId: 'c' },
    );
    const derive = (k: ArrivalCourierSnapshot[]) =>
      deriveSuggestion(plan, snap.stops, k, NOW_ISO, { mode: 'ASSIST' });

    // Entregador na loja: so a cozinha segura, na ordem das paradas.
    expect(derive([courier('k1')])?.blockers).toEqual(kitchen);
    // Na rua, voltando as 12:08.
    expect(
      derive([
        courier('k1', {
          status: 'ON_ROUTE',
          availableAt: at(8),
          availableBasis: 'run.returnDueAt',
        }),
      ])?.blockers,
    ).toEqual([
      ...kitchen,
      { kind: 'COURIER_RETURN_FORECAST', courierId: 'k1', at: at(8) },
    ]);
    // Na rua, devia ter voltado as 11:53.
    expect(
      derive([
        courier('k1', {
          status: 'ON_ROUTE',
          availableAt: at(-7),
          availableBasis: 'stop.returnDueAt',
        }),
      ])?.blockers,
    ).toEqual([
      ...kitchen,
      { kind: 'COURIER_RETURN_OVERDUE', courierId: 'k1', at: at(-7) },
    ]);
    // Entregador da corrida fora da lista (sem hora): nao se afirma nada.
    const semHora = derive([]);
    expect(semHora?.blockers).toEqual([
      ...kitchen,
      { kind: 'COURIER_UNKNOWN', courierId: 'k1' },
    ]);
    expect(semHora?.applicable).toBe(false);
  });

  it('sem corrida (NO_COURIER, espera por restricao): applicable false e blockers vazio — a restricao vai em reasonCodes', async () => {
    const { service: semFrota } = build(snapshot([stop('a')], []));
    const none = await semFrota.departures(TENANT, BRANCH, NOW);
    expect(none.suggestion).toMatchObject({
      kind: 'NO_COURIER',
      applicable: false,
      blockers: [],
    });
    const { service: grande } = build(
      snapshot([stop('a', { units: 10 })], [courier('k1')]),
    );
    const tooBig = await grande.departures(TENANT, BRANCH, NOW);
    expect(tooBig.suggestion).toMatchObject({
      kind: 'WAIT_FOR_READY',
      courierId: null,
      applicable: false,
      blockers: [],
    });
  });

  it('registro gravado antes de 8.1 (sem applicable nem blockers), reutilizado: applicable false e blockers vazio — nunca inventado', async () => {
    const { service, rows } = build(
      snapshot([stop('a'), stop('b')], [courier('k1')]),
    );
    const first = await service.departures(TENANT, BRANCH, NOW);
    expect(first.suggestion?.applicable).toBe(true);
    const record = rows[0].decisionData as {
      recommendation: { suggestion: Record<string, unknown> };
    };
    delete record.recommendation.suggestion.applicable;
    delete record.recommendation.suggestion.blockers;
    const again = await service.departures(
      TENANT,
      BRANCH,
      new Date(NOW.getTime() + 10_000),
    );
    expect(again.decisionId).toBe(first.decisionId);
    expect(again.suggestion).toMatchObject({
      kind: 'DEPART_NOW',
      applicable: false,
      blockers: [],
    });
  });

  it('ARC_ESTIMATED: com rotulo por celula, cada corrida conta os trechos estimados nas duas listas; sem rotulo, nada muda', async () => {
    const stops = [
      stop('a'),
      stop('b', { position: { lat: -23.56, lng: -46.64 } }),
    ];
    const points = [ORIGIN, ...stops.map((s) => s.position)];
    const estimate = fromHaversineEstimate(points, {
      speedKmh: 25,
      detourFactor: 1.3,
      computedAt: NOW_ISO,
    });
    // O provedor mediu so a linha da loja (loja -> a, loja -> b).
    const labelled = mergeProviderBlocks(estimate, [
      {
        sources: [0],
        destinations: [1, 2],
        durations: [[240, 600]],
        computedAt: NOW_ISO,
      },
    ]);
    const { service } = build(
      snapshot(stops, [courier('k1')], { matrix: labelled }),
    );
    const out = await service.departures(TENANT, BRANCH, NOW);
    const run = out.plan!.runs[0];
    expect(run.stops).toHaveLength(2);
    // loja -> 1a parada: provedor; 1a -> 2a: estimativa; volta: estimativa.
    expect(run.reasonCodes).toEqual([
      { code: 'ARC_ESTIMATED', params: { count: 2 } },
    ]);
    expect(run.reasons).toHaveLength(1);
    expect(run.reasons[0]).toContain(
      '2 trecho(s) desta corrida com tempo estimado',
    );
    expect(out.suggestion?.reasonCodes).toEqual([
      { code: 'DEPART_NOW', params: { courierId: 'k1', count: 2 } },
      { code: 'ARC_ESTIMATED', params: { count: 2 } },
    ]);

    // A funcao pura: sem rotulo, o plano volta como veio (mesmo objeto).
    const { plan } = boundaryPlan([stop('a')]);
    expect(withArcProvenance(plan, estimate, ['a'])).toBe(plan);
    // Tudo medido: nenhum trecho estimado, nenhum codigo.
    const measured = mergeProviderBlocks(
      fromHaversineEstimate([ORIGIN, stop('a').position], {
        speedKmh: 25,
        detourFactor: 1.3,
      }),
      [
        {
          sources: [0, 1],
          destinations: [0, 1],
          durations: [
            [0, 200],
            [210, 0],
          ],
        },
      ],
    );
    const same = withArcProvenance(plan, measured, ['a']);
    expect(same.runs[0].reasonCodes).toEqual(plan.runs[0].reasonCodes);
  });
});

describe('ArrivalService — 8.2 fiacao de dados do AI04', () => {
  const OFF_MINUTE = new Date(NOW.getTime() + 30_000);

  it('forecastExpired do retrato FORA da virada do minuto: a previsao presa no proximo minuto e bloqueio KITCHEN_FORECAST_EXPIRED, e o DTO diz que venceu', async () => {
    // Retrato das 12:00:30: a previsao venceu, e o retrato a prende em
    // ceil(max(previsao, agora)) = 12:01 — pela hora ela ainda seria futura.
    const { service } = build(
      snapshot(
        [
          stop('a'),
          stop('b', {
            readyAt: at(1),
            readyBasis: 'forecast',
            forecastExpired: true,
          }),
        ],
        [courier('k1', { availableAt: OFF_MINUTE.toISOString() })],
      ),
    );
    const out = await service.departures(TENANT, BRANCH, OFF_MINUTE);
    expect(out.suggestion).toMatchObject({
      kind: 'WAIT_FOR_READY',
      waitingForStopIds: ['b'],
      applicable: false,
      blockers: [{ kind: 'KITCHEN_FORECAST_EXPIRED', stopId: 'b', at: at(1) }],
    });
    expect(out.stops.find((s) => s.id === 'b')?.forecastExpired).toBe(true);
    expect(out.stops.find((s) => s.id === 'a')?.forecastExpired).toBe(false);
    const hints = await service.departureHints(TENANT, BRANCH, OFF_MINUTE);
    expect(hints.hints.find((h) => h.deliveryId === 'b')).toMatchObject({
      blocking: true,
      blockedBy: 'KITCHEN',
    });
  });

  it('presenca pela corrida devolvida (returned) conta como na loja: DEPART_NOW aplicavel em ASSIST', async () => {
    expect(isCourierPresent({ availableBasis: 'returned' })).toBe(true);
    expect(isCourierPresent({ availableBasis: 'now' })).toBe(true);
    expect(isCourierPresent({ availableBasis: 'run.returnDueAt' })).toBe(false);
    expect(isCourierPresent({ availableBasis: null })).toBe(false);
    const { service } = build(
      snapshot(
        [stop('a'), stop('b')],
        [
          courier('k1', {
            status: 'ON_ROUTE',
            availableAt: NOW_ISO,
            availableBasis: 'returned',
          }),
        ],
      ),
    );
    const out = await service.departures(TENANT, BRANCH, NOW);
    expect(out.suggestion).toMatchObject({
      kind: 'DEPART_NOW',
      courierId: 'k1',
      applicable: true,
      blockers: [],
    });
    expect(out.suggestion?.reasons[0]).toContain('retorno registrado');
  });

  it('previsao vencida E entregador com retorno vencido: WAIT com os dois bloqueios; a cozinha ouve que quem segura e o ENTREGADOR', async () => {
    const { service } = build(
      snapshot(
        [
          stop('a', {
            readyAt: at(1),
            readyBasis: 'forecast',
            forecastExpired: true,
          }),
        ],
        [
          courier('k1', {
            status: 'ON_ROUTE',
            availableAt: at(-5),
            availableBasis: 'run.returnDueAt',
          }),
        ],
      ),
    );
    const out = await service.departures(TENANT, BRANCH, OFF_MINUTE);
    expect(out.suggestion?.kind).toBe('WAIT_FOR_READY');
    expect(out.suggestion?.applicable).toBe(false);
    expect(out.suggestion?.blockers.map((b) => b.kind)).toEqual([
      'KITCHEN_FORECAST_EXPIRED',
      'COURIER_RETURN_OVERDUE',
    ]);
    const hints = await service.departureHints(TENANT, BRANCH, OFF_MINUTE);
    expect(hints.hints).toHaveLength(1);
    expect(hints.hints[0].blockedBy).toBe('COURIER');
  });

  it('blockedBy, tabela pura: presente -> KITCHEN; ausente com volta vencida ou sem hora -> COURIER; volta prevista vs cozinha -> quem e mais tardio; sem hora comparavel -> UNKNOWN', () => {
    const run = (ids: string[]) =>
      ({
        courierId: 'k1',
        stops: ids.map((id, i) => ({ id, sequence: i + 1 })),
      }) as unknown as Parameters<typeof runBlockedBy>[0];
    const nowMs = NOW.getTime();
    const cases: Array<{
      name: string;
      stops: ArrivalStopSnapshot[];
      courier: ArrivalCourierSnapshot | undefined;
      expected: 'KITCHEN' | 'COURIER' | 'UNKNOWN';
    }> = [
      {
        name: 'presente, cozinha prevista',
        stops: [stop('a', { readyAt: at(6), readyBasis: 'forecast' })],
        courier: courier('k1'),
        expected: 'KITCHEN',
      },
      {
        name: 'volta registrada, cozinha sem hora',
        stops: [stop('a', { readyAt: null, readyBasis: 'unknown' })],
        courier: courier('k1', { availableBasis: 'returned' }),
        expected: 'KITCHEN',
      },
      {
        name: 'volta vencida',
        stops: [stop('a', { readyAt: at(6), readyBasis: 'forecast' })],
        courier: courier('k1', {
          status: 'ON_ROUTE',
          availableAt: at(-5),
          availableBasis: 'run.returnDueAt',
        }),
        expected: 'COURIER',
      },
      {
        name: 'sem hora de volta',
        stops: [stop('a', { readyAt: at(6), readyBasis: 'forecast' })],
        courier: courier('k1', {
          status: 'ON_ROUTE',
          availableAt: null,
          availableBasis: null,
        }),
        expected: 'COURIER',
      },
      {
        name: 'volta 12:20 depois da cozinha 12:06',
        stops: [stop('a', { readyAt: at(6), readyBasis: 'forecast' })],
        courier: courier('k1', {
          status: 'ON_ROUTE',
          availableAt: at(20),
          availableBasis: 'run.returnDueAt',
        }),
        expected: 'COURIER',
      },
      {
        name: 'volta 12:03 antes da cozinha 12:06',
        stops: [stop('a', { readyAt: at(6), readyBasis: 'forecast' })],
        courier: courier('k1', {
          status: 'ON_ROUTE',
          availableAt: at(3),
          availableBasis: 'stop.returnDueAt',
        }),
        expected: 'KITCHEN',
      },
      {
        name: 'volta prevista e cozinha sem hora',
        stops: [stop('a', { readyAt: null, readyBasis: 'unknown' })],
        courier: courier('k1', {
          status: 'ON_ROUTE',
          availableAt: at(10),
          availableBasis: 'run.returnDueAt',
        }),
        expected: 'UNKNOWN',
      },
      {
        name: 'volta prevista e previsao vencida',
        stops: [
          stop('a', {
            readyAt: at(1),
            readyBasis: 'forecast',
            forecastExpired: true,
          }),
        ],
        courier: courier('k1', {
          status: 'ON_ROUTE',
          availableAt: at(10),
          availableBasis: 'run.returnDueAt',
        }),
        expected: 'UNKNOWN',
      },
    ];
    for (const c of cases) {
      const byId = new Map(c.stops.map((s) => [s.id, s]));
      const waiting = new Set(c.stops.map((s) => s.id));
      expect({
        name: c.name,
        blockedBy: runBlockedBy(
          run(c.stops.map((s) => s.id)),
          byId,
          c.courier,
          waiting,
          nowMs,
        ),
      }).toEqual({ name: c.name, blockedBy: c.expected });
    }
  });
});

describe('ArrivalService — 8.3 modo em tres camadas e regras da filial (V3-AI09)', () => {
  it('ambiente OFF: nada lido alem do modo, nada gravado, doca e cozinha vazias', async () => {
    const { service, rows, loadSnapshot, prisma } = build(
      snapshot([stop('a')], [courier('k1')]),
      'OFF',
    );
    const out = await service.departures(TENANT, BRANCH, NOW);
    expect(out).toMatchObject({
      mode: 'OFF',
      plan: null,
      suggestion: null,
      decisionId: null,
      stops: [],
      missing: ['sinapse:off'],
    });
    const hints = await service.departureHints(TENANT, BRANCH, NOW);
    expect(hints.hints).toEqual([]);
    expect(loadSnapshot).not.toHaveBeenCalled();
    expect(prisma.aiDecisionLog.create).not.toHaveBeenCalled();
    expect(prisma.sinapseArrivalBranchConfig.findFirst).not.toHaveBeenCalled();
    expect(rows).toHaveLength(0);
  });

  it('filial em OFF com o ambiente em ASSIST: OFF, nenhum registro', async () => {
    const { service, rows, loadSnapshot } = build(
      snapshot([stop('a')], [courier('k1')]),
      'ASSIST',
      [],
      { tenantAssist: true, branchMode: 'OFF' },
    );
    const out = await service.departures(TENANT, BRANCH, NOW);
    expect(out.mode).toBe('OFF');
    expect(loadSnapshot).not.toHaveBeenCalled();
    expect(rows).toHaveLength(0);
  });

  it('PD6: ambiente ASSIST sem a chave do tenant e sem linha da filial cai para OBSERVE — registra, nao mostra', async () => {
    const { service, rows } = build(
      snapshot([stop('a')], [courier('k1')]),
      'ASSIST',
      [],
      { tenantAssist: false, branchMode: null },
    );
    const out = await service.departures(TENANT, BRANCH, NOW);
    expect(out.mode).toBe('OBSERVE');
    expect(out.suggestion).toBeNull();
    expect(rows).toHaveLength(1);
    expect((rows[0].decisionData as DecisionRecord).mode).toBe('OBSERVE');
  });

  it('/action: com a Sinapse desligada e 409 SINAPSE_MODE_OFF; decisao registrada em OBSERVE e 409 SINAPSE_DECISION_NOT_SHOWN — nada gravado', async () => {
    const seedObserve = build(
      snapshot([stop('a')], [courier('k1')]),
      'OBSERVE',
    );
    const observed = await seedObserve.service.departures(TENANT, BRANCH, NOW);
    expect(observed.decisionId).toEqual(expect.any(String));
    // A mesma decisao OBSERVE, agora com a filial em ASSIST.
    const assist = build(
      snapshot([stop('a')], [courier('k1')]),
      'ASSIST',
      seedObserve.rows,
    );
    for (const action of ['ACCEPTED', 'OVERRIDDEN', 'IGNORED'] as const) {
      const pending = assist.service.recordAction(
        TENANT,
        BRANCH,
        observed.decisionId!,
        action,
        action === 'OVERRIDDEN' ? 'cozinha atrasada' : undefined,
        'u1',
        NOW,
      );
      await expect(pending).rejects.toBeInstanceOf(ConflictException);
      await pending.catch((error: ConflictException) =>
        expect(error.getResponse()).toMatchObject({
          code: 'SINAPSE_DECISION_NOT_SHOWN',
          mode: 'OBSERVE',
        }),
      );
    }
    expect(assist.prisma.aiDecisionLog.updateMany).not.toHaveBeenCalled();

    const off = build(
      snapshot([stop('a')], [courier('k1')]),
      'OFF',
      seedObserve.rows,
    );
    const refused = off.service.recordAction(
      TENANT,
      BRANCH,
      observed.decisionId!,
      'IGNORED',
      undefined,
      'u1',
      NOW,
    );
    await expect(refused).rejects.toMatchObject({
      response: { code: 'SINAPSE_MODE_OFF', limitedBy: 'ENV' },
    });
    expect(off.prisma.$transaction).not.toHaveBeenCalled();
  });

  it('as regras da filial entram no calculo: atendimento, espera e volta no plano; folga de coleta na dica; paralelismo, fallback e velocidade no retrato', async () => {
    const stops = [
      stop('a'),
      stop('b', { readyAt: at(10), readyBasis: 'forecast' }),
    ];
    const padrao = build(snapshot(stops, [courier('k1')]));
    const antes = await padrao.service.departures(TENANT, BRANCH, NOW);
    const custom = build(snapshot(stops, [courier('k1')]), 'ASSIST', [], {
      tenantAssist: true,
      branchMode: 'ASSIST',
      rules: {
        serviceSec: 600,
        returnToStore: false,
        pickupSlackSec: 300,
        stationParallelism: 4,
        prepFallbackMinutes: 9,
        estimateSpeedKmh: 30,
      },
    });
    const depois = await custom.service.departures(TENANT, BRANCH, NOW);
    expect(custom.loadSnapshot).toHaveBeenCalledWith(
      TENANT,
      BRANCH,
      NOW,
      expect.objectContaining({
        stationParallelism: 4,
        prepFallbackMinutes: 9,
        estimateSpeedKmh: 30,
      }),
    );
    // Sem volta: a corrida nao tem hora de retorno. Atendimento maior: a
    // segunda parada sai mais tarde que no padrao.
    expect(antes.plan?.runs[0].returnAt).not.toBeNull();
    expect(depois.plan?.runs[0].returnAt).toBeNull();
    const segunda = (dto: typeof antes) =>
      Date.parse(dto.plan!.runs[0].stops[1].arriveAt!);
    expect(segunda(depois)).toBeGreaterThan(segunda(antes));
    // Regras diferentes, pergunta diferente: outro registro, outro digest.
    const digest = (row: StoredRow) =>
      (row.decisionData as DecisionRecord).inputsDigest;
    expect(digest(custom.rows[0])).not.toBe(digest(padrao.rows[0]));
    // A folga de coleta da filial: pronto ate saida - 5 min.
    const hints = await custom.service.departureHints(TENANT, BRANCH, NOW);
    const dica = hints.hints.find((h) => h.deliveryId === 'b')!;
    expect(Date.parse(dica.departAt) - Date.parse(dica.readyBy)).toBe(300_000);
  });
});

describe('ArrivalService — 8.5 qualidade na chegada (V3-AI05 / V3-AI06)', () => {
  afterEach(() => jest.restoreAllMocks());

  const profile = (
    limitMinutes: number | null,
    tags: string[],
    incompatibleTags: string[] = [],
  ): EffectiveQualityProfile => ({
    id: profileIdOf(limitMinutes, tags, incompatibleTags),
    limitMinutes,
    tags,
    incompatibleTags,
  });
  const withProfile = (p: EffectiveQualityProfile) => ({
    packagingIds: [p.id],
    qualityLimitSec: p.limitMinutes === null ? null : p.limitMinutes * 60,
    loadTags: p.tags,
    incompatibleLoadTags: p.incompatibleTags,
    incompatibleInStop: [],
  });

  it('AI06: sem regra da loja o risco e UNKNOWN, fonte NONE, sem limite e sem taxa — nunca numero inventado', async () => {
    const { service, rows } = build(snapshot([stop('a')], [courier('k1')]));
    const res = await service.departures(TENANT, BRANCH, NOW);
    expect(res.stops[0].quality).toBe('UNKNOWN');
    const { minutesAfterReady, ...rest } = res.stops[0].qualityDetail;
    expect(typeof minutesAfterReady).toBe('number');
    expect(rest).toEqual({
      level: 'UNKNOWN',
      source: 'NONE',
      confidence: 'INSUFFICIENT',
      limitMinutes: null,
      sampleSize: 0,
      minSamples: 20,
      observedIssueRate: null,
      incompatibleTags: [],
    });
    const record = rows[0].decisionData as DecisionRecord;
    expect(record.inputsVersion).toBe('sinapse.arrival.run-plan.v5');
    expect(record.dataQuality).toMatchObject({
      quality: {
        profiles: 0,
        stopsWithProfile: 0,
        limitPolicy: 'WARN',
        loadPolicy: 'WARN',
      },
    });
  });

  it('AI05: regra de 3 min com a parada pronta ha 5: risco ALTO pela regra (sem taxa), e WARN anota a corrida sem mudar o plano', async () => {
    const hot = profile(3, ['QUENTE']);
    const planSpy = jest.spyOn(runPlanner, 'planRuns');
    const { service, rows } = build(
      snapshot([stop('a', { quality: withProfile(hot) })], [courier('k1')], {
        qualityProfiles: [hot],
      }),
    );
    const res = await service.departures(TENANT, BRANCH, NOW);
    expect(res.stops[0].qualityDetail).toMatchObject({
      level: 'HIGH',
      source: 'CONFIG',
      confidence: 'RULE',
      limitMinutes: 3,
      sampleSize: 0,
      minSamples: 20,
      observedIssueRate: null,
    });
    expect(res.stops[0].qualityDetail.minutesAfterReady).toBeGreaterThan(3);
    // O planejador recebeu a regra, mas sem trava (WARN).
    const input = planSpy.mock.calls[0][0];
    expect(input.stops[0]).toMatchObject({
      qualityLimitSec: 180,
      loadTags: ['QUENTE'],
      incompatibleLoadTags: [],
    });
    expect(input.config.enforceQualityLimit).toBe(false);
    expect(input.config.separateIncompatibleLoads).toBe(false);
    // O plano segue com a parada, e a corrida diz por que ela preocupa.
    const run = res.plan!.runs[0];
    expect(run.stops.map((x) => x.id)).toEqual(['a']);
    const warn = run.reasonCodes.find((r) => r.code === 'QUALITY_LIMIT_WARN');
    expect(warn?.params).toMatchObject({ stopId: 'a', limitMinutes: 3 });
    expect(Number(warn?.params.minutesAfterReady)).toBeGreaterThan(3);
    expect(run.reasons).toHaveLength(run.reasonCodes.length);
    expect(res.suggestion?.reasonCodes).toContainEqual(warn);
    expect((rows[0].decisionData as DecisionRecord).dataQuality).toMatchObject({
      quality: { profiles: 1, stopsWithProfile: 1 },
    });
  });

  it('AI05: ENFORCE muda o plano — a parada que ja passou do limite fica de fora com STOP_UNPLACED QUALITY_LIMIT e o limite', async () => {
    const hot = profile(3, ['QUENTE']);
    const planSpy = jest.spyOn(runPlanner, 'planRuns');
    const { service } = build(
      snapshot([stop('a', { quality: withProfile(hot) })], [courier('k1')], {
        qualityProfiles: [hot],
      }),
      'ASSIST',
      [],
      {
        tenantAssist: true,
        branchMode: 'ASSIST',
        rules: { qualityLimitPolicy: 'ENFORCE' },
      },
    );
    const res = await service.departures(TENANT, BRANCH, NOW);
    expect(planSpy.mock.calls[0][0].config.enforceQualityLimit).toBe(true);
    expect(res.plan!.runs).toEqual([]);
    expect(res.plan!.unassigned.map((u) => u.id)).toEqual(['a']);
    expect(res.suggestion?.reasonCodes).toContainEqual({
      code: 'STOP_UNPLACED',
      params: { violation: 'QUALITY_LIMIT', stopId: 'a', limitMinutes: 3 },
    });
    expect(res.plan!.violations.some((v) => v.code === 'QUALITY_LIMIT')).toBe(
      true,
    );
  });

  it('AI05: QUENTE e CONGELADO na mesma corrida — WARN anota; SEPARATE separa (com um entregador, uma fica de fora nomeada)', async () => {
    const hot = profile(null, ['QUENTE'], ['CONGELADO']);
    const cold = profile(null, ['CONGELADO'], ['QUENTE']);
    const stops = [
      stop('a', { quality: withProfile(hot) }),
      stop('b', {
        quality: withProfile(cold),
        position: { lat: -23.552, lng: -46.632 },
      }),
    ];
    const snap = snapshot(stops, [courier('k1')], {
      qualityProfiles: [hot, cold],
    });
    const warn = await build(snap).service.departures(TENANT, BRANCH, NOW);
    expect(warn.plan!.runs).toHaveLength(1);
    expect(warn.plan!.runs[0].stops).toHaveLength(2);
    const clash = warn.plan!.runs[0].reasonCodes.find(
      (r) => r.code === 'LOAD_INCOMPATIBLE_WARN',
    );
    expect(clash?.params.tags).toBe('CONGELADO,QUENTE');

    const separate = await build(snap, 'ASSIST', [], {
      tenantAssist: true,
      branchMode: 'ASSIST',
      rules: { loadCompatibilityPolicy: 'SEPARATE' },
    }).service.departures(TENANT, BRANCH, NOW);
    const planned = separate.plan!.runs.flatMap((r) =>
      r.stops.map((x) => x.id),
    );
    expect(planned).toHaveLength(1);
    expect(separate.plan!.unassigned).toHaveLength(1);
    expect(
      separate.plan!.violations.some((v) => v.code === 'LOAD_INCOMPATIBLE'),
    ).toBe(true);
    expect(
      separate.plan!.runs.flatMap((r) => r.reasonCodes).map((r) => r.code),
    ).not.toContain('LOAD_INCOMPATIBLE_WARN');
  });

  it('a regra que muda, muda a pergunta: outro digest, outro registro', async () => {
    const three = profile(3, ['QUENTE']);
    const four = profile(4, ['QUENTE']);
    const a = build(
      snapshot([stop('a', { quality: withProfile(three) })], [courier('k1')], {
        qualityProfiles: [three],
      }),
    );
    const b = build(
      snapshot([stop('a', { quality: withProfile(four) })], [courier('k1')], {
        qualityProfiles: [four],
      }),
    );
    await a.service.departures(TENANT, BRANCH, NOW);
    await b.service.departures(TENANT, BRANCH, NOW);
    const digest = (row: StoredRow) =>
      (row.decisionData as DecisionRecord).inputsDigest;
    expect(digest(a.rows[0])).not.toBe(digest(b.rows[0]));
  });

  it('withQualityWarnings puro: sem limite, sem prontidao ou sem chegada nao se mede; ENFORCE/SEPARATE nao anotam', () => {
    const hot = profile(3, ['QUENTE'], ['CONGELADO']);
    const cold = profile(null, ['CONGELADO']);
    const plan = {
      runs: [
        {
          courierId: 'k1',
          departAt: at(0),
          stops: [
            { id: 'a', arriveAt: at(10) },
            { id: 'b', arriveAt: null },
            { id: 'c', arriveAt: at(12) },
          ],
          reasons: [],
          reasonCodes: [],
        },
      ],
    } as never;
    const stops = [
      stop('a', { readyAt: at(0), quality: withProfile(hot) }),
      stop('b', { readyAt: at(0), quality: withProfile(hot) }),
      stop('c', { readyAt: null, quality: withProfile(cold) }),
    ];
    const warned = withQualityWarnings(plan, stops, {
      qualityLimitPolicy: 'WARN',
      loadCompatibilityPolicy: 'WARN',
    }) as unknown as { runs: Array<{ reasonCodes: unknown[] }> };
    expect(warned.runs[0].reasonCodes).toEqual([
      {
        code: 'QUALITY_LIMIT_WARN',
        params: { stopId: 'a', minutesAfterReady: 10, limitMinutes: 3 },
      },
      {
        code: 'LOAD_INCOMPATIBLE_WARN',
        params: { stopId: 'c', otherStopId: 'a', tags: 'CONGELADO' },
      },
      {
        code: 'LOAD_INCOMPATIBLE_WARN',
        params: { stopId: 'c', otherStopId: 'b', tags: 'CONGELADO' },
      },
    ]);
    expect(
      withQualityWarnings(plan, stops, {
        qualityLimitPolicy: 'ENFORCE',
        loadCompatibilityPolicy: 'SEPARATE',
      }),
    ).toBe(plan);
  });
});

describe('ArrivalService — 8.7 a atribuicao manual vale e o registro guarda as versoes (V3-AI07/AI08)', () => {
  it('PD5: a parada ATRIBUIDA a outro entregador nunca entra na corrida de quem esta livre', async () => {
    // k2 esta na rua sem hora de volta: fica fora do plano. Sem o pino, a
    // parada dele iria para k1.
    const { service } = build(
      snapshot(
        [
          stop('a'),
          stop('b', { status: 'ASSIGNED', version: 4, pinnedCourierId: 'k2' }),
        ],
        [
          courier('k1'),
          courier('k2', {
            status: 'ON_ROUTE',
            availableAt: null,
            availableBasis: null,
          }),
        ],
      ),
    );
    const out = await service.departures(TENANT, BRANCH, NOW);
    const deK1 = out.plan?.runs.find((run) => run.courierId === 'k1');
    expect(deK1?.stops.map((s) => s.id)).toEqual(['a']);
    expect(out.plan?.unassigned.map((u) => u.id)).toContain('b');
  });

  it('o registro guarda, por parada, a versao, o estado e o pino que a aplicacao vai conferir — sem dado pessoal', async () => {
    const { service, rows } = build(
      snapshot(
        [
          stop('a', { status: 'PENDING', version: 2, pinnedCourierId: null }),
          stop('b', { status: 'ASSIGNED', version: 5, pinnedCourierId: 'k1' }),
        ],
        [courier('k1')],
      ),
    );
    await service.departures(TENANT, BRANCH, NOW);
    const record = rows[0].decisionData as DecisionRecord & {
      recommendation: { stops: unknown[] };
    };
    expect(record.inputsVersion).toBe('sinapse.arrival.run-plan.v5');
    expect(record.recommendation.stops).toEqual([
      {
        id: 'a',
        status: 'PENDING',
        version: 2,
        pinnedCourierId: null,
        readyAt: at(-5),
        readyBasis: 'observed',
        forecastExpired: false,
        // A faixa P80 so existe na previsao (8.8).
        readyAtP80: null,
        units: 1,
      },
      {
        id: 'b',
        status: 'ASSIGNED',
        version: 5,
        pinnedCourierId: 'k1',
        readyAt: at(-5),
        readyBasis: 'observed',
        forecastExpired: false,
        // A faixa P80 so existe na previsao (8.8).
        readyAtP80: null,
        units: 1,
      },
    ]);
    const keys = new Set<string>();
    collectKeys(record, keys);
    expect([...keys].filter((k) => isPiiKey(k))).toEqual([]);
  });

  it('uma escrita na parada (versao nova) muda a pergunta: decisao nova, nunca a velha com versao velha', async () => {
    const first = build(snapshot([stop('a', { version: 1 })], [courier('k1')]));
    await first.service.departures(TENANT, BRANCH, NOW);
    const again = build(
      snapshot([stop('a', { version: 2 })], [courier('k1')]),
      'ASSIST',
      first.rows,
    );
    await again.service.departures(TENANT, BRANCH, NOW);
    // O registro velho (versao 1) nao serve: um novo e gravado.
    expect(again.prisma.aiDecisionLog.create).toHaveBeenCalledTimes(1);
    expect(again.rows).toHaveLength(2);
  });

  it('PD2: parada atribuida a ele que ficou fora da corrida — DEPART_NOW nao aplicavel, com o bloqueio e o motivo', () => {
    const plan = runPlanner.planRuns({
      now: NOW_ISO,
      origin: ORIGIN,
      stops: [
        {
          id: 'a',
          readyAt: at(-5),
          promisedAt: at(40),
          serviceSec: 180,
          units: 1,
        },
      ],
      couriers: [
        {
          id: 'k1',
          availableAt: NOW_ISO,
          availableBasis: 'now',
          capacityUnits: 6,
          maxStops: 4,
        },
      ],
      matrix: snapshot([stop('a')], [courier('k1')]).matrix!,
      config: {
        timeBudgetMs: 1_000,
        waitAtStoreForReadyMaxSec: 900,
        returnToStore: true,
        seed: 1,
      },
      clock: () => 0,
    });
    const suggestion = deriveSuggestion(
      plan,
      [
        stop('a'),
        stop('z', { status: 'ASSIGNED', version: 1, pinnedCourierId: 'k1' }),
      ],
      [courier('k1')],
      NOW_ISO,
      { mode: 'ASSIST' },
    );
    expect(suggestion).toMatchObject({
      kind: 'DEPART_NOW',
      courierId: 'k1',
      stopIds: ['a'],
      applicable: false,
      blockers: [{ kind: 'QUEUE_OUTSIDE_RUN', stopId: 'z', courierId: 'k1' }],
    });
    expect(suggestion?.reasonCodes).toContainEqual({
      code: 'QUEUE_OUTSIDE_RUN',
      params: { courierId: 'k1', stopId: 'z' },
    });
  });
});

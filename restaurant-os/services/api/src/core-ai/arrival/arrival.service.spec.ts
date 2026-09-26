import { BadRequestException, NotFoundException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { fromHaversineEstimate } from '../routing/directional-matrix';
import { PLAN_TTL_SEC } from '../routing/run-planner';
import type {
  ArrivalBranchSnapshot,
  ArrivalCourierSnapshot,
  ArrivalDataService,
  ArrivalStopSnapshot,
} from './arrival-data.service';
import {
  ArrivalService,
  SINAPSE_ARRIVAL_ACTOR,
  SINAPSE_ARRIVAL_DECISION_TYPE,
  SINAPSE_ARRIVAL_MODE_ENV,
} from './arrival.service';
import { isPiiKey, type DecisionRecord } from './decision-log';

const NOW = new Date('2026-09-26T12:00:00.000Z');
const NOW_ISO = NOW.toISOString();
const TENANT = 'tenant-sinapse';
const BRANCH = 'branch-sinapse';
const ORIGIN = { lat: -23.55, lng: -46.63 };

const at = (minutes: number): string =>
  new Date(NOW.getTime() + minutes * 60_000).toISOString();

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
    promisedAt: at(40),
    units: 1,
    categoryIds: ['cat-pizza'],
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
    stops,
    couriers,
    matrix: origin
      ? fromHaversineEstimate([origin, ...stops.map((s) => s.position)], {
          speedKmh: 25,
          detourFactor: 1.3,
          computedAt: NOW_ISO,
        })
      : null,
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

/**
 * Prisma falso tipado no que o servico usa: `aiDecisionLog.findFirst`,
 * `create` e `updateMany`. Guarda as linhas para o dedupe ser testado de
 * verdade, e registra os `where` para provar o recorte por filial.
 */
function fakePrisma(seed: StoredRow[] = []) {
  const rows: StoredRow[] = [...seed];
  const wheres: unknown[] = [];
  let sequence = 0;
  const aiDecisionLog = {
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
  return { rows, wheres, prisma: { aiDecisionLog } };
}

function config(mode: string | undefined): ConfigService {
  return {
    get: jest.fn((key: string) =>
      key === SINAPSE_ARRIVAL_MODE_ENV ? mode : undefined,
    ),
  } as unknown as ConfigService;
}

/** `mode: null` = variavel de ambiente ausente. */
function build(
  snap: ArrivalBranchSnapshot,
  mode: string | null = 'ASSIST',
  seed: StoredRow[] = [],
) {
  const fake = fakePrisma(seed);
  const data = {
    loadBranchSnapshot: jest.fn().mockResolvedValue(snap),
  } as unknown as ArrivalDataService;
  const service = new ArrivalService(
    fake.prisma as never,
    data,
    config(mode ?? undefined),
  );
  return { ...fake, data, service };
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
    const { service, wheres } = build(snapshot([stop('a')], [courier('k1')]));
    const out = await service.departures(TENANT, BRANCH, NOW);
    await service.recordAction(
      TENANT,
      BRANCH,
      out.decisionId!,
      'ACCEPTED',
      undefined,
      'u1',
    );
    expect(wheres.length).toBeGreaterThan(0);
    for (const where of wheres) {
      expect(where).toMatchObject({ tenantId: TENANT, branchId: BRANCH });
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

  it('ASSIST: uma dica por parada com pedido, readyBy = saida - folga, blocking na parada que segura a saida', async () => {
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
    expect(out.hints.map((h) => h.deliveryId).sort()).toEqual(['a', 'b']);
    const b = out.hints.find((h) => h.deliveryId === 'b')!;
    expect(b).toMatchObject({
      orderId: 'order-b',
      courierId: 'k1',
      departAt: at(6),
      readyBy: at(4),
      runStopCount: 3,
      blocking: true,
    });
    expect(out.hints.find((h) => h.deliveryId === 'a')?.blocking).toBe(false);
  });

  it('quando tudo ja esta pronto nenhuma parada segura a saida', async () => {
    const { service } = build(
      snapshot([stop('a'), stop('b')], [courier('k1')]),
    );
    const out = await service.departureHints(TENANT, BRANCH, NOW);
    expect(out.hints).toHaveLength(2);
    expect(out.hints.every((h) => h.blocking === false)).toBe(true);
  });
});

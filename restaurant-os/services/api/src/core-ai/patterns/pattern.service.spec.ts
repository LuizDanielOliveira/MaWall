import {
  buildProfile,
  daypartOf,
  expectedStayMin,
  median,
  PatternService,
  PROFILE_STATE_KEY,
  sizeBandOf,
  MIN_SAMPLE,
  PROFILE_VERSION,
} from './pattern.service';

/** Sessão sintética: aberta em `openedAt`, durando `minutes`. */
function session(openedAt: Date, minutes: number, partySize = 4) {
  return {
    openedAt,
    closedAt: new Date(openedAt.getTime() + minutes * 60_000),
    partySize,
  };
}

/** Quinta-feira 20h (jantar). */
function thursdayDinner(offsetDays = 0): Date {
  const date = new Date(Date.UTC(2026, 5, 25, 20, 0, 0)); // 2026-06-25 é quinta
  date.setUTCDate(date.getUTCDate() + offsetDays * 7);
  return date;
}

describe('pattern.service (núcleo puro)', () => {
  it('median: vazio → null; ímpar/par corretos', () => {
    expect(median([])).toBeNull();
    expect(median([10, 30, 20])).toBe(20);
    expect(median([10, 20, 30, 40])).toBe(25);
  });

  it('daypart e faixa de grupo classificam como o plano', () => {
    expect(daypartOf(new Date(Date.UTC(2026, 0, 1, 12)), 'UTC')).toBe('almoco');
    expect(daypartOf(new Date(Date.UTC(2026, 0, 1, 20)), 'UTC')).toBe('jantar');
    expect(daypartOf(new Date(Date.UTC(2026, 0, 1, 2)), 'UTC')).toBe('noite');
    expect(sizeBandOf(2)).toBe('1-2');
    expect(sizeBandOf(4)).toBe('3-4');
    expect(sizeBandOf(6)).toBe('5+');
  });

  it('buildProfile: mediana por bucket + corte de outliers (>12h e <2min)', () => {
    const sessions = [
      // 6 jantares de quinta, grupo 3-4: medianas devem sair de [60..110]
      ...Array.from({ length: 6 }, (_, index) =>
        session(thursdayDinner(-index), 60 + index * 10),
      ),
      // outliers: sessão de 20h (seed antigo) e de 1min — descartadas
      session(thursdayDinner(-1), 20 * 60),
      session(thursdayDinner(-2), 1),
    ];

    const profile = buildProfile({
      timeZone: 'UTC',
      now: new Date(Date.UTC(2026, 5, 26)),
      windowDays: 60,
      sessions,
      statusHistory: [],
      prepTimes: [],
      closedBills: [],
    });

    expect(profile.version).toBe(PROFILE_VERSION);
    expect(profile.sessionsSampled).toBe(6);
    const bucket = profile.stayByBucket['4|jantar|3-4']; // quinta = 4
    expect(bucket).toBeDefined();
    expect(bucket.sample).toBe(6);
    expect(bucket.medianMin).toBe(85); // mediana de 60..110
    expect(profile.stayOverallMin).toBe(85);
  });

  it('expectedStayMin: cadeia de fallback honesta (bucket → any → global → null)', () => {
    const openedAt = thursdayDinner();
    const profile = buildProfile({
      timeZone: 'UTC',
      now: new Date(Date.UTC(2026, 5, 26)),
      windowDays: 60,
      sessions: Array.from({ length: MIN_SAMPLE }, (_, index) =>
        session(thursdayDinner(-index), 90),
      ),
      statusHistory: [],
      prepTimes: [],
      closedBills: [],
    });

    // bucket exato tem amostra suficiente
    expect(expectedStayMin(profile, openedAt, 4)).toBe(90);
    // grupo sem amostra no bucket → cai para a mediana global
    expect(expectedStayMin(profile, openedAt, 8)).toBe(90);
    // sem perfil → null (chamador usa o fallback fixo)
    expect(expectedStayMin(null, openedAt, 4)).toBeNull();
  });

  it('limpeza e espera de pagamento saem do pareamento do TableStatusHistory', () => {
    const base = new Date(Date.UTC(2026, 5, 25, 20, 0, 0));
    const at = (minutes: number) => new Date(base.getTime() + minutes * 60_000);
    const profile = buildProfile({
      timeZone: 'UTC',
      now: new Date(Date.UTC(2026, 5, 26)),
      windowDays: 60,
      sessions: [],
      statusHistory: [
        // Mesa A: suja às 0min, limpa às 8min → limpeza 8min
        {
          tableId: 'a',
          fromStatus: 'OCCUPIED',
          toStatus: 'DIRTY',
          createdAt: at(0),
        },
        {
          tableId: 'a',
          fromStatus: 'DIRTY',
          toStatus: 'AVAILABLE',
          createdAt: at(8),
        },
        // Mesa B: pagamento às 10min, liberou às 22min → espera 12min
        {
          tableId: 'b',
          fromStatus: 'OCCUPIED',
          toStatus: 'WAITING_PAYMENT',
          createdAt: at(10),
        },
        {
          tableId: 'b',
          fromStatus: 'WAITING_PAYMENT',
          toStatus: 'DIRTY',
          createdAt: at(22),
        },
      ],
      prepTimes: [],
      closedBills: [],
    });

    expect(profile.cleaningMedianMin).toBe(8);
    expect(profile.paymentMedianMin).toBe(12);
  });

  it('curva de ocupação: sessão de 2h cobre duas horas observadas completas', () => {
    const profile = buildProfile({
      timeZone: 'UTC',
      now: new Date(Date.UTC(2026, 5, 26)),
      windowDays: 60,
      observedWindows: [session(thursdayDinner(), 120)],
      sessions: [session(thursdayDinner(), 120)], // 20h→22h de quinta
      statusHistory: [],
      prepTimes: [],
      closedBills: [],
    });

    expect(profile.occupancyCurve['4|20']).toEqual({ avgActive: 1, sample: 1 });
    expect(profile.occupancyCurve['4|21']).toEqual({ avgActive: 1, sample: 1 });
  });
});

describe('PatternService (persistência singleton)', () => {
  it('faz upsert pela chave durável tenant+branch+stateKey', async () => {
    let storedData: unknown;
    type UpsertInput = {
      where: {
        tenantId_branchId_stateKey: {
          tenantId: string;
          branchId: string;
          stateKey: string;
        };
      };
      create: { data: unknown; stateKey: string; createdAt: Date };
      update: { createdAt: Date };
    };
    const upsert = jest.fn((args: UpsertInput) => {
      storedData = args.create.data;
      return { id: 'profile' };
    });
    const findUnique = jest.fn(() =>
      Promise.resolve(storedData ? { data: storedData } : null),
    );
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ locked: true }]),
      aiInsight: { findUnique, upsert },
    };
    const sessions = jest.fn().mockResolvedValue([]);
    const prisma = {
      branch: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'branch-a',
          tenantId: 'tenant-a',
          timezone: 'UTC',
          currency: 'BRL',
          locale: 'pt-BR',
        }),
      },
      shift: { findMany: jest.fn().mockResolvedValue([]) },
      $transaction: jest.fn(
        (callback: (client: typeof tx) => Promise<unknown>) => callback(tx),
      ),
      tableSession: { findMany: sessions },
      tableStatusHistory: { findMany: jest.fn().mockResolvedValue([]) },
      kitchenTicket: { findMany: jest.fn().mockResolvedValue([]) },
      bill: { findMany: jest.fn().mockResolvedValue([]) },
      aiInsight: {
        findUnique,
      },
    };
    const service = new PatternService(prisma as never);
    const now = new Date('2026-07-13T21:00:00.000Z');

    const first = await service.computeAndStore('tenant-a', 'branch-a', now);
    const retry = await service.computeAndStore('tenant-a', 'branch-a', now);
    const outOfOrder = await service.computeAndStore(
      'tenant-a',
      'branch-a',
      new Date('2026-07-13T20:00:00.000Z'),
    );

    expect(upsert).toHaveBeenCalledTimes(1);
    const call = upsert.mock.calls[0][0];
    expect(call.where.tenantId_branchId_stateKey).toEqual({
      tenantId: 'tenant-a',
      branchId: 'branch-a',
      stateKey: PROFILE_STATE_KEY,
    });
    expect(call.create.stateKey).toBe(PROFILE_STATE_KEY);
    expect(call.create.createdAt).toEqual(now);
    expect(call.update.createdAt).toEqual(now);
    expect(retry).toEqual(first);
    expect(outOfOrder).toEqual(first);
    expect(sessions).toHaveBeenCalledTimes(1);
    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
  });

  it('relê sob lock e não deixa cálculo antigo sobrescrever estado novo', async () => {
    const newerProfile = buildProfile({
      timeZone: 'UTC',
      now: new Date('2026-07-13T22:00:00.000Z'),
      windowDays: 60,
      sessions: [],
      statusHistory: [],
      prepTimes: [],
      closedBills: [],
    });
    const upsert = jest.fn();
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ locked: true }]),
      aiInsight: {
        findUnique: jest.fn().mockResolvedValue({ data: newerProfile }),
        upsert,
      },
    };
    const sessions = jest.fn().mockResolvedValue([]);
    const prisma = {
      branch: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'branch-a',
          tenantId: 'tenant-a',
          timezone: 'UTC',
          currency: 'BRL',
          locale: 'pt-BR',
        }),
      },
      shift: { findMany: jest.fn().mockResolvedValue([]) },
      $transaction: jest.fn(
        (callback: (client: typeof tx) => Promise<unknown>) => callback(tx),
      ),
      tableSession: { findMany: sessions },
      tableStatusHistory: { findMany: jest.fn().mockResolvedValue([]) },
      kitchenTicket: { findMany: jest.fn().mockResolvedValue([]) },
      bill: { findMany: jest.fn().mockResolvedValue([]) },
      // Simula a leitura otimista anterior ao commit de um job mais novo.
      aiInsight: { findUnique: jest.fn().mockResolvedValue(null) },
    };
    const service = new PatternService(prisma as never);

    const result = await service.computeAndStore(
      'tenant-a',
      'branch-a',
      new Date('2026-07-13T21:00:00.000Z'),
    );

    expect(result).toEqual(newerProfile);
    expect(sessions).toHaveBeenCalledTimes(1);
    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
    expect(upsert).not.toHaveBeenCalled();
  });

  it('peekProfile reads without recomputing or writing', async () => {
    const persisted = buildProfile({
      timeZone: 'UTC',
      now: new Date('2026-06-01T12:00:00.000Z'),
      windowDays: 60,
      sessions: [],
      statusHistory: [],
      prepTimes: [],
      closedBills: [],
    });
    const upsert = jest.fn();
    const transaction = jest.fn();
    const findUnique = jest.fn().mockResolvedValue({ data: persisted });
    const service = new PatternService({
      aiInsight: { findUnique, upsert },
      $transaction: transaction,
    } as never);

    await expect(service.peekProfile('tenant-a', 'branch-a')).resolves.toEqual(
      persisted,
    );

    expect(findUnique).toHaveBeenCalledWith({
      where: {
        tenantId_branchId_stateKey: {
          tenantId: 'tenant-a',
          branchId: 'branch-a',
          stateKey: PROFILE_STATE_KEY,
        },
      },
      select: { data: true },
    });
    expect(upsert).not.toHaveBeenCalled();
    expect(transaction).not.toHaveBeenCalled();
  });
});

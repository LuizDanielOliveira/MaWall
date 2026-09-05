import {
  buildOccupancyForecast,
  FALLBACK_STAY_MIN,
  ForecastService,
  occupancyForecastSlot,
} from './forecast.service';
import type { OperatingProfile } from './pattern.service';

/** Quinta-feira 20h. */
const NOW = new Date('2026-06-25T20:00:00.000Z');

function profileWith(over: Partial<OperatingProfile> = {}): OperatingProfile {
  return {
    version: 2,
    timeZone: 'UTC',
    occupancyMeta: {
      method: 'duration-weighted',
      coverage: 'closed-shift-hours',
      truncated: false,
      sampleDates: {},
    },
    computedAt: NOW.toISOString(),
    windowDays: 60,
    sessionsSampled: 100,
    stayByBucket: {
      'any|jantar|3-4': { medianMin: 60, sample: 20 },
    },
    stayOverallMin: 60,
    cleaningMedianMin: 6,
    paymentMedianMin: 10,
    prepByStation: {},
    ticketByDaypart: {},
    occupancyCurve: {},
    ...over,
  };
}

function activeSession(elapsedMin: number, partySize = 4) {
  return {
    openedAt: new Date(NOW.getTime() - elapsedMin * 60_000),
    partySize,
  };
}

describe('forecast.service (núcleo puro)', () => {
  it('sem perfil: usa fallback de permanência e confiança baixa', () => {
    const forecast = buildOccupancyForecast({
      now: NOW,
      totalTables: 10,
      activeSessions: [activeSession(FALLBACK_STAY_MIN + 10)],
      reservations: [],
      profile: null,
    });

    // sessão já além do esperado → sai na primeira janela
    expect(forecast.windows[0].departures).toBe(1);
    expect(forecast.confidence).toBeLessThan(0.3);
    expect(forecast.fillsInMin).toBeNull();
  });

  it('saídas previstas seguem o perfil: sessão de 30min com mediana 60 sai em ~30min', () => {
    const forecast = buildOccupancyForecast({
      now: NOW,
      totalTables: 10,
      activeSessions: [activeSession(30)],
      reservations: [],
      profile: profileWith(),
    });

    expect(forecast.windows.find((w) => w.atMin === 30)?.departures).toBe(1);
    expect(forecast.activeNow).toBe(1);
  });

  it('sessão zumbi continua ocupando mesa, mas não vira liberação iminente', () => {
    const forecast = buildOccupancyForecast({
      now: NOW,
      totalTables: 10,
      activeSessions: [activeSession(13 * 60)],
      reservations: [],
      profile: profileWith(),
    });

    expect(forecast.activeNow).toBe(1);
    expect(forecast.staleSessions).toBe(1);
    expect(forecast.windows.every((window) => window.departures === 0)).toBe(
      true,
    );
    expect(forecast.confidence).toBeLessThan(0.3);
  });

  it('reservas confirmadas na janela contam como chegada', () => {
    const forecast = buildOccupancyForecast({
      now: NOW,
      totalTables: 4,
      activeSessions: [activeSession(5), activeSession(5), activeSession(5)],
      reservations: [
        { startsAt: new Date(NOW.getTime() + 20 * 60_000) },
        { startsAt: new Date(NOW.getTime() + 50 * 60_000) },
      ],
      profile: profileWith(),
    });

    const at30 = forecast.windows.find((w) => w.atMin === 30)!;
    expect(at30.reservations).toBe(1);
    // 3 ativas − 0 saídas + 1 reserva = 4 de 4 → lota em 30min
    expect(forecast.fillsInMin).toBe(30);
  });

  it('walk-in vem do delta da curva histórica (amostra mínima 3)', () => {
    const curve: OperatingProfile['occupancyCurve'] = {
      '4|20': { avgActive: 4, sample: 5 },
      '4|21': { avgActive: 8, sample: 5 },
    };
    const forecast = buildOccupancyForecast({
      now: NOW,
      totalTables: 20,
      activeSessions: [activeSession(5)],
      reservations: [],
      profile: profileWith({ occupancyCurve: curve }),
    });

    const at60 = forecast.windows.find((w) => w.atMin === 60)!;
    expect(at60.walkins).toBe(4); // 8 − 4 do padrão
  });

  it('previsão nunca excede o total de mesas nem fica negativa', () => {
    const forecast = buildOccupancyForecast({
      now: NOW,
      totalTables: 2,
      activeSessions: [activeSession(5), activeSession(5)],
      reservations: [
        { startsAt: new Date(NOW.getTime() + 10 * 60_000) },
        { startsAt: new Date(NOW.getTime() + 10 * 60_000) },
      ],
      profile: profileWith(),
    });

    for (const window of forecast.windows) {
      expect(window.expectedActive).toBeGreaterThanOrEqual(0);
      expect(window.expectedActive).toBeLessThanOrEqual(2);
    }
  });
});

describe('ForecastService (slot idempotente)', () => {
  it('normaliza todo o cálculo e o upsert para o mesmo slot de 10 minutos', async () => {
    let persistedPrediction: unknown;
    type UpsertInput = {
      where: {
        tenantId_branchId_targetType_slotStartsAt: {
          tenantId: string;
          branchId: string;
          targetType: string;
          slotStartsAt: Date;
        };
      };
      create: {
        prediction: unknown;
        slotStartsAt: Date;
        startsAt: Date;
      };
      update: Record<string, never>;
      select: { prediction: boolean };
    };
    const upsert = jest.fn((args: UpsertInput) => {
      persistedPrediction ??= args.create.prediction;
      return { prediction: persistedPrediction };
    });
    const prisma = {
      // O estado muda antes do retry; first-writer-wins ainda deve devolver a
      // previsão persistida no primeiro processamento do slot.
      restaurantTable: {
        count: jest.fn().mockResolvedValueOnce(10).mockResolvedValueOnce(20),
      },
      tableSession: { findMany: jest.fn().mockResolvedValue([]) },
      reservation: { findMany: jest.fn().mockResolvedValue([]) },
      aiForecast: { upsert },
    };
    const patterns = { getProfile: jest.fn().mockResolvedValue(null) };
    const service = new ForecastService(prisma as never, patterns as never);
    const firstNow = new Date('2026-07-13T20:01:10.000Z');
    const retryNow = new Date('2026-07-13T20:09:59.999Z');
    const slot = new Date('2026-07-13T20:00:00.000Z');

    const first = await service.computeAndStore(
      'tenant-a',
      'branch-a',
      firstNow,
    );
    const retry = await service.computeAndStore(
      'tenant-a',
      'branch-a',
      retryNow,
    );

    expect(occupancyForecastSlot(firstNow)).toEqual(slot);
    expect(occupancyForecastSlot(retryNow)).toEqual(slot);
    expect(first).toEqual(retry);
    expect(first.generatedAt).toBe(slot.toISOString());
    expect(patterns.getProfile).toHaveBeenNthCalledWith(
      1,
      'tenant-a',
      'branch-a',
      slot,
    );
    expect(patterns.getProfile).toHaveBeenNthCalledWith(
      2,
      'tenant-a',
      'branch-a',
      slot,
    );
    for (const [call] of upsert.mock.calls) {
      expect(call.where.tenantId_branchId_targetType_slotStartsAt).toEqual({
        tenantId: 'tenant-a',
        branchId: 'branch-a',
        targetType: 'occupancy',
        slotStartsAt: slot,
      });
      expect(call.create.slotStartsAt).toEqual(slot);
      expect(call.create.startsAt).toEqual(slot);
      expect(call.update).toEqual({});
      expect(call.select).toEqual({ prediction: true });
    }
  });

  it('usa insercao sem excecao e leitura cercada no caminho da fila', async () => {
    const persisted = buildOccupancyForecast({
      now: new Date('2026-07-13T20:00:00.000Z'),
      totalTables: 10,
      activeSessions: [],
      reservations: [],
      profile: null,
    });
    const tx = {
      aiForecast: {
        createMany: jest.fn().mockResolvedValue({ count: 0 }),
        findUnique: jest.fn().mockResolvedValue({ prediction: persisted }),
      },
    };
    const prisma = {
      restaurantTable: { count: jest.fn().mockResolvedValue(10) },
      tableSession: { findMany: jest.fn().mockResolvedValue([]) },
      reservation: { findMany: jest.fn().mockResolvedValue([]) },
      $transaction: jest.fn(
        (operation: (client: typeof tx) => Promise<unknown>) => operation(tx),
      ),
    };
    const execution = {
      leaseName: 'sinapse.pattern.refresh',
      fence: 2n,
      signal: new AbortController().signal,
      assertOwnedWithin: jest.fn().mockResolvedValue(undefined),
    };
    const service = new ForecastService(
      prisma as never,
      { getProfile: jest.fn().mockResolvedValue(null) } as never,
    );

    await expect(
      service.computeAndStore(
        'tenant-a',
        'branch-a',
        new Date('2026-07-13T20:01:00.000Z'),
        execution,
      ),
    ).resolves.toEqual(persisted);

    expect(execution.assertOwnedWithin).toHaveBeenCalledWith(tx);
    expect(tx.aiForecast.createMany).toHaveBeenCalledWith(
      expect.objectContaining({ skipDuplicates: true }),
    );
    expect(tx.aiForecast.findUnique).toHaveBeenCalledTimes(1);
  });

  it('peekLatest reads without recomputing or writing', async () => {
    const persisted = buildOccupancyForecast({
      now: new Date('2026-06-01T12:00:00.000Z'),
      totalTables: 10,
      activeSessions: [],
      reservations: [],
      profile: null,
    });
    const upsert = jest.fn();
    const findFirst = jest.fn().mockResolvedValue({ prediction: persisted });
    const service = new ForecastService(
      { aiForecast: { findFirst, upsert } } as never,
      { getProfile: jest.fn() } as never,
    );

    await expect(service.peekLatest('tenant-a', 'branch-a')).resolves.toEqual(
      persisted,
    );

    expect(findFirst).toHaveBeenCalledWith({
      where: {
        tenantId: 'tenant-a',
        branchId: 'branch-a',
        targetType: 'occupancy',
      },
      orderBy: { startsAt: 'desc' },
      select: { prediction: true },
    });
    expect(upsert).not.toHaveBeenCalled();
  });
});

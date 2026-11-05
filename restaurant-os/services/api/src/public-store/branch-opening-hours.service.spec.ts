import { readPublicStoreStatus } from './branch-opening-hours.service';

const SCOPE = { tenantId: 'tenant-1', branchId: 'branch-1' };
const NOW = new Date('2026-08-10T21:30:00.000Z');

function database(overrides: { branch?: unknown; windows?: unknown[] } = {}) {
  return {
    branch: {
      findUnique: jest
        .fn()
        .mockResolvedValue(
          overrides.branch === undefined
            ? { timezone: 'America/Sao_Paulo' }
            : overrides.branch,
        ),
    },
    branchSettings: {
      findFirst: jest.fn().mockResolvedValue({ publicStorePausedUntil: null }),
    },
    branchOpeningHours: {
      findMany: jest
        .fn()
        .mockResolvedValue(
          overrides.windows ?? [
            { weekday: 1, opensAt: '18:00', closesAt: '23:00' },
          ],
        ),
    },
    branchOpeningException: { findMany: jest.fn().mockResolvedValue([]) },
    shift: { count: jest.fn().mockResolvedValue(0) },
    brand: { findFirst: jest.fn().mockResolvedValue(null) },
  };
}

describe('readPublicStoreStatus', () => {
  it('a pausa SO da loja principal fecha a loja sem marca e nao a da marca', async () => {
    const aberto = new Date('2026-08-10T21:30:00.000Z');
    const prisma = database();
    prisma.branchSettings.findFirst.mockResolvedValue({
      publicStorePausedUntil: null,
      mainStorePausedUntil: new Date(aberto.getTime() + 40 * 60_000),
    });
    const principal = await readPublicStoreStatus(
      prisma as never,
      SCOPE,
      aberto,
    );
    expect(principal.reason).toBe('CLOSED_BY_PAUSE');
    const daMarca = await readPublicStoreStatus(
      prisma as never,
      { ...SCOPE, brandId: 'marca-1' },
      aberto,
    );
    expect(daMarca.open).toBe(true);
  });

  it('a pausa da MARCA fecha a loja dela por cima da filial aberta; a loja da filial nao a le', async () => {
    // Segunda-feira 18:30 em Sao Paulo: dentro da janela 18:00-23:00.
    const aberto = new Date('2026-08-10T21:30:00.000Z');
    const prisma = database();
    prisma.brand.findFirst.mockResolvedValue({
      publicPausedUntil: new Date(aberto.getTime() + 40 * 60_000),
    });
    const daMarca = await readPublicStoreStatus(
      prisma as never,
      { ...SCOPE, brandId: 'marca-1' },
      aberto,
    );
    expect(daMarca.open).toBe(false);
    expect(daMarca.reason).toBe('CLOSED_BY_PAUSE');
    expect(prisma.brand.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { tenantId: 'tenant-1', branchId: 'branch-1', id: 'marca-1' },
      }),
    );
    prisma.brand.findFirst.mockClear();
    const daFilial = await readPublicStoreStatus(
      prisma as never,
      SCOPE,
      aberto,
    );
    expect(daFilial.open).toBe(true);
    expect(prisma.brand.findFirst).not.toHaveBeenCalled();
  });

  it('devolve o contrato fechado com relogio e frescor autoritativos', async () => {
    const prisma = database();

    await expect(
      readPublicStoreStatus(prisma as never, SCOPE, NOW),
    ).resolves.toEqual({
      open: true,
      reason: null,
      nextOpenAt: null,
      serverNow: '2026-08-10T21:30:00.000Z',
      staleAfter: '2026-08-10T21:30:25.000Z',
    });
    expect(prisma.shift.count).not.toHaveBeenCalled();
  });

  it('filial sem autoridade conhecida falha fechado', async () => {
    await expect(
      readPublicStoreStatus(database({ branch: null }) as never, SCOPE, NOW),
    ).rejects.toThrow('PUBLIC_STORE_BRANCH_NOT_FOUND');
  });

  it('erro ao ler a agenda nao e convertido em open', async () => {
    const prisma = database();
    prisma.branchOpeningHours.findMany.mockRejectedValueOnce(
      new Error('database unavailable'),
    );

    await expect(
      readPublicStoreStatus(prisma as never, SCOPE, NOW),
    ).rejects.toThrow('database unavailable');
  });
});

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
  };
}

describe('readPublicStoreStatus', () => {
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

import type { JwtPayload } from '../auth/auth.types';
import type { PrismaService } from '../database/prisma.service';
import { ReportsService } from './reports.service';

/**
 * MONEY-01 — a fronteira de DIA do fechamento de caixa e o dia da FILIAL.
 *
 * O fechamento e carimbado por instante UTC (`CashRegister.closedAt`) e o
 * relatorio de caixa recorta o periodo com `resolveBranchDateRange` sobre o
 * timeZone vindo da regionalizacao da filial. O caso que este spec fixa: um
 * caixa fechado 23:30 de 10/08 em America/Sao_Paulo vira 02:30Z de 11/08 —
 * dia SEGUINTE em UTC — e mesmo assim precisa contar no dia local 10/08, e
 * nunca no 11/08. Provado sem Postgres: o predicado `closedAt` enviado ao
 * banco e inspecionado direto no mock.
 */

const USER: JwtPayload = {
  sub: 'u1',
  tenantId: 't1',
  branchId: 'b1',
  email: 'owner@example.test',
};

/** 23:30 de 10/08/2026 em America/Sao_Paulo (UTC-3) = 11/08 02:30Z. */
const FECHAMENTO_2330_SP = new Date('2026-08-11T02:30:00.000Z');

function registroFechado(closedAt: Date) {
  return {
    id: 'reg-1',
    openedBy: 'u-op',
    closedBy: 'u-op',
    openedAt: new Date('2026-08-10T20:00:00.000Z'),
    closedAt,
    openingAmountCents: 10_000,
    expectedCashCents: 25_000,
    closingAmountCents: 25_000,
    differenceCents: 0,
    movements: [],
  };
}

function subject(options: {
  timezone: string;
  registers?: ReturnType<typeof registroFechado>[];
}) {
  const findMany = jest.fn().mockResolvedValue(options.registers ?? []);
  const prisma = {
    paymentReversal: { findMany: jest.fn().mockResolvedValue([]) },
    branch: {
      findUnique: jest.fn().mockResolvedValue({
        id: USER.branchId,
        tenantId: USER.tenantId,
        locale: 'pt-BR',
        currency: 'BRL',
        timezone: options.timezone,
      }),
    },
    cashRegister: { findMany },
    user: {
      findMany: jest
        .fn()
        .mockResolvedValue([{ id: 'u-op', name: 'Operadora' }]),
    },
  } as unknown as PrismaService;
  return { service: new ReportsService(prisma), findMany };
}

function closedAtWindow(findMany: jest.Mock): { gte: Date; lt: Date } {
  const args = findMany.mock.calls[0][0] as {
    where: { closedAt: { gte: Date; lt: Date } };
  };
  return args.where.closedAt;
}

describe('relatorio de caixa — fronteira de dia da filial (MONEY-01)', () => {
  it('fechamento 23:30 local (dia seguinte em UTC) conta no dia LOCAL do caixa', async () => {
    const { service, findMany } = subject({
      timezone: 'America/Sao_Paulo',
      registers: [registroFechado(FECHAMENTO_2330_SP)],
    });

    const report = await service.cash(USER, {
      from: '2026-08-10',
      to: '2026-08-10',
    });

    // O dia local 10/08 da filial vai de 03:00Z (meia-noite local) ate
    // 03:00Z exclusivo do dia seguinte — e nao de 00:00Z a 24:00Z.
    const window = closedAtWindow(findMany);
    expect(window.gte.toISOString()).toBe('2026-08-10T03:00:00.000Z');
    expect(window.lt.toISOString()).toBe('2026-08-11T03:00:00.000Z');

    // O instante 02:30Z de 11/08 cabe dentro do predicado do dia local 10/08.
    expect(window.gte.getTime()).toBeLessThanOrEqual(
      FECHAMENTO_2330_SP.getTime(),
    );
    expect(FECHAMENTO_2330_SP.getTime()).toBeLessThan(window.lt.getTime());

    expect(report.period).toEqual({ from: '2026-08-10', to: '2026-08-10' });
    expect(report.summary.closedCount).toBe(1);
    expect(report.registers[0].closedAt).toEqual(FECHAMENTO_2330_SP);
  });

  it('o mesmo fechamento NAO vaza para o dia local seguinte', async () => {
    const { service, findMany } = subject({ timezone: 'America/Sao_Paulo' });

    await service.cash(USER, { from: '2026-08-11', to: '2026-08-11' });

    const window = closedAtWindow(findMany);
    expect(window.gte.toISOString()).toBe('2026-08-11T03:00:00.000Z');
    expect(window.lt.toISOString()).toBe('2026-08-12T03:00:00.000Z');
    // 02:30Z de 11/08 fica ANTES da meia-noite local de 11/08: fora do dia.
    expect(FECHAMENTO_2330_SP.getTime()).toBeLessThan(window.gte.getTime());
  });

  it('a fronteira segue o fuso DA FILIAL, nao uma constante do processo', async () => {
    // Em Manaus (UTC-4) a meia-noite local cai as 04:00Z: 03:30Z de 11/08
    // ainda e 23:30 do dia 10 — um fuso hardcoded de Sao Paulo empurraria
    // este fechamento para o dia 11.
    const fechamentoManaus = new Date('2026-08-11T03:30:00.000Z');
    const { service, findMany } = subject({
      timezone: 'America/Manaus',
      registers: [registroFechado(fechamentoManaus)],
    });

    const report = await service.cash(USER, {
      from: '2026-08-10',
      to: '2026-08-10',
    });

    const window = closedAtWindow(findMany);
    expect(window.gte.toISOString()).toBe('2026-08-10T04:00:00.000Z');
    expect(window.lt.toISOString()).toBe('2026-08-11T04:00:00.000Z');
    expect(fechamentoManaus.getTime()).toBeLessThan(window.lt.getTime());
    expect(report.summary.closedCount).toBe(1);
  });
});

import type { JwtPayload } from '../auth/auth.types';
import type { PrismaService } from '../database/prisma.service';
import type { ReportQueryDto } from './dto/report-query.dto';
import { ReportsService } from './reports.service';

const USER: JwtPayload = {
  sub: 'u1',
  tenantId: 't1',
  branchId: 'b1',
  email: 'owner@example.test',
};
const QUERY: ReportQueryDto = { from: '2026-07-01', to: '2026-07-31' };

type TicketFixture = {
  status: string;
  createdAt: Date;
  startedAt: Date | null;
  readyAt: Date | null;
  deliveredAt: Date | null;
  readyHow: string | null;
  kitchenStation: { name: string } | null;
};

type FindManyArgs = {
  where: Record<string, unknown>;
  select: Record<string, unknown>;
};

const base = new Date('2026-07-10T15:00:00.000Z');
const at = (minutes: number) => new Date(base.getTime() + minutes * 60_000);

function ticket(
  readyHow: string | null,
  prepMinutes: number | null,
  deliveredAfter: number | null = null,
): TicketFixture {
  return {
    status: prepMinutes === null ? 'IN_PREPARATION' : 'READY',
    createdAt: at(0),
    startedAt: at(2),
    readyAt: prepMinutes === null ? null : at(2 + prepMinutes),
    deliveredAt: deliveredAfter === null ? null : at(deliveredAfter),
    readyHow,
    kitchenStation: { name: 'Cozinha' },
  };
}

function subject(tickets: TicketFixture[]) {
  const findMany = jest
    .fn<Promise<TicketFixture[]>, [FindManyArgs]>()
    .mockResolvedValue(tickets);
  const prisma = {
    branch: {
      findUnique: jest.fn().mockResolvedValue({
        id: USER.branchId,
        tenantId: USER.tenantId,
        locale: 'pt-BR',
        currency: 'BRL',
        timezone: 'America/Sao_Paulo',
      }),
    },
    kitchenTicket: { findMany },
  } as unknown as PrismaService;
  return { service: new ReportsService(prisma), findMany };
}

/**
 * PRONTO PELO TEMPO (15/11/2026) no relatorio de producao.
 *
 * A media de preparo e o tempo de cozinha medido. O pronto confirmado pelo
 * tempo (`TIME_CONFIRMED`) e o marcado antes do tempo (`EARLY`) dizem quando
 * alguem confirmou, nao quando a comida ficou pronta: ficam fora das medias
 * do pronto e aparecem so em `readyHowCounts`. O NULL e o legado (comanda de
 * antes da coluna) e CONTA: o filtro nunca pode ser "diferente de EARLY", que
 * no banco deixaria o NULL de fora.
 */
describe('ReportsService.production com readyHow', () => {
  it('a media conta o pronto NULL (legado) e o KITCHEN; o EARLY e o TIME_CONFIRMED ficam fora', async () => {
    const { service, findMany } = subject([
      ticket(null, 10, 20),
      ticket('KITCHEN', 14),
      ticket('EARLY', 2),
      ticket('TIME_CONFIRMED', 45, 50),
      // Ainda em preparo: `readyHow` NULL, mas nao e legado.
      ticket(null, null),
    ]);

    const report = await service.production(USER, QUERY);

    const [consulta] = findMany.mock.calls[0];
    expect(consulta.where).toMatchObject({
      tenantId: USER.tenantId,
      branchId: USER.branchId,
    });
    expect(consulta.select).toMatchObject({ readyHow: true });

    expect(report.summary.ticketsCreated).toBe(5);
    // (10 + 14) / 2 = 12. Com o EARLY e o TIME_CONFIRMED dentro seria 17,8.
    expect(report.summary.avgPrepMinutes).toBe(12);
    expect(report.summary.prepSampleCount).toBe(2);
    // So a comanda em preparo fica de fora da amostra por falta de hora.
    expect(report.summary.prepExcludedCount).toBe(1);
    // Criacao -> pronto: (12 + 16) / 2 = 14.
    expect(report.summary.avgToReadyMinutes).toBe(14);
    expect(report.summary.toReadySampleCount).toBe(2);

    // O tamanho de cada amostra do pronto, so entre as comandas prontas.
    expect(report.readyHowCounts).toEqual({
      kitchen: 1,
      timeConfirmed: 1,
      early: 1,
      legacy: 1,
    });

    // A entrega e um toque proprio: segue contando todas as comandas.
    expect(report.summary.toDeliverSampleCount).toBe(2);
    expect(report.summary.avgToDeliverMinutes).toBe(35);
  });

  it('so com pronto confirmado pelo tempo, a media do pronto fica nula e a contagem diz por que', async () => {
    const { service } = subject([
      ticket('TIME_CONFIRMED', 40),
      ticket('EARLY', 5),
    ]);

    const report = await service.production(USER, QUERY);

    expect(report.summary.ticketsCreated).toBe(2);
    expect(report.summary.avgPrepMinutes).toBeNull();
    expect(report.summary.prepSampleCount).toBe(0);
    expect(report.summary.prepExcludedCount).toBe(0);
    expect(report.readyHowCounts).toEqual({
      kitchen: 0,
      timeConfirmed: 1,
      early: 1,
      legacy: 0,
    });
  });
});

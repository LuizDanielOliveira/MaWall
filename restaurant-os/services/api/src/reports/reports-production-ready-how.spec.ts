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

/**
 * `summary.lateTickets` (app do dono, 20/11/2026): quantas comandas do periodo
 * passaram do limite de atraso, pelo MESMO criterio do aviso
 * (`AlertsEngineService.checkLateTickets`): fora a comanda com prazo da loja,
 * na fila da criacao ate pronta/entregue/cancelada (ou ate o fim da janela
 * observada), minutos inteiros >= `lateOrderThresholdMinutes` da filial.
 */
describe('ReportsService.production com lateTickets', () => {
  type LateFixture = TicketFixture & {
    cancelledAt?: Date | null;
    updatedAt?: Date;
    readyDeadlineAt?: Date | null;
    branch?: { settings: { lateOrderThresholdMinutes: number } | null };
  };
  const late = (
    overrides: Partial<LateFixture>,
    threshold: number | null = 15,
  ): LateFixture => ({
    status: 'READY',
    createdAt: at(0),
    startedAt: at(1),
    readyAt: null,
    deliveredAt: null,
    readyHow: 'KITCHEN',
    kitchenStation: { name: 'Cozinha' },
    cancelledAt: null,
    readyDeadlineAt: null,
    branch: {
      settings:
        threshold === null ? null : { lateOrderThresholdMinutes: threshold },
    },
    ...overrides,
  });

  it('conta pelo limite da filial, no minuto inteiro, ate o primeiro de pronto, entregue ou cancelada', async () => {
    const { service, findMany } = subject([
      // Pronta aos 15:00 cravados: chegou ao limite (>=), conta.
      late({ readyAt: at(15) }),
      // Pronta aos 14:59: o minuto inteiro e 14, nao conta.
      late({ readyAt: new Date(at(15).getTime() - 1_000) }),
      // Entregue aos 10 sem pronto registrado: saiu da fila aos 10.
      late({ status: 'DELIVERED', deliveredAt: at(10) }),
      // Pronta aos 5 e entregue aos 40: o que vale e o pronto.
      late({ readyAt: at(5), deliveredAt: at(40) }),
      // Cancelada aos 30, ainda na fila: atrasou antes de sair.
      late({ status: 'CANCELLED', cancelledAt: at(30) }),
      // Ainda na fila no fim da janela observada: conta.
      late({ status: 'IN_PREPARATION' }),
    ] as TicketFixture[]);

    const report = await service.production(USER, QUERY);

    expect(report.summary.lateTickets).toBe(3);
    const [consulta] = findMany.mock.calls[0];
    expect(consulta.select).toMatchObject({
      cancelledAt: true,
      readyDeadlineAt: true,
      branch: {
        select: { settings: { select: { lateOrderThresholdMinutes: true } } },
      },
    });
  });

  it('a comanda com prazo da loja fica fora, como no aviso (ela e vigiada pelo prazo dela)', async () => {
    const { service } = subject([
      late({ status: 'IN_PREPARATION', readyDeadlineAt: at(60) }),
      late({ readyAt: at(50), readyDeadlineAt: at(40) }),
      late({ readyAt: at(50) }),
    ] as TicketFixture[]);

    const report = await service.production(USER, QUERY);

    expect(report.summary.lateTickets).toBe(1);
  });

  it('o limite e o da filial: com 30 min a comanda de 20 nao atrasou; sem configuracao vale o padrao de 20', async () => {
    const comTrinta = subject([
      late({ readyAt: at(20) }, 30),
    ] as TicketFixture[]);
    expect(
      (await comTrinta.service.production(USER, QUERY)).summary.lateTickets,
    ).toBe(0);

    const semLinha = subject([
      late({ readyAt: at(20) }, null),
      late({ readyAt: at(19) }, null),
    ] as TicketFixture[]);
    expect(
      (await semLinha.service.production(USER, QUERY)).summary.lateTickets,
    ).toBe(1);
  });

  it('o evento depois do fim da janela observada nao encurta nem alonga: conta ate o fim da janela', async () => {
    // Criada 20 min antes do fim do periodo (01/08 00:00 em SP) e pronta 1 h
    // depois: dentro do periodo ela ficou 20 min na fila.
    const fim = new Date('2026-08-01T03:00:00.000Z');
    const { service } = subject([
      late(
        {
          createdAt: new Date(fim.getTime() - 20 * 60_000),
          readyAt: new Date(fim.getTime() + 60 * 60_000),
        },
        25,
      ),
      late(
        {
          createdAt: new Date(fim.getTime() - 30 * 60_000),
          readyAt: new Date(fim.getTime() + 60 * 60_000),
        },
        25,
      ),
    ] as TicketFixture[]);

    expect((await service.production(USER, QUERY)).summary.lateTickets).toBe(1);
  });

  it('cancelada pelo parceiro SEM cancelledAt nao vira atrasada ate o fim da janela: vale o updatedAt, e sem carimbo fica fora (defeito 7)', async () => {
    const { service, findMany } = subject([
      // O cancelamento do parceiro grava so o status: o `updatedAt` aos 5 min
      // e o carimbo de verdade. Antes ela contava ate o fim da janela.
      late({ status: 'CANCELLED', updatedAt: at(5) }),
      // Cancelada sem nenhum carimbo: nao ha como medir, fica fora.
      late({ status: 'CANCELLED' }),
      // Cancelada pelo parceiro DEPOIS de passar do limite na fila: conta.
      late({ status: 'CANCELLED', updatedAt: at(40) }),
      // Com `cancelledAt`, ele manda, e nao o `updatedAt` (tocada depois).
      late({
        status: 'CANCELLED',
        cancelledAt: at(3),
        updatedAt: at(50),
      }),
    ] as TicketFixture[]);

    const report = await service.production(USER, QUERY);

    expect(report.summary.lateTickets).toBe(1);
    const [consulta] = findMany.mock.calls[0];
    expect(consulta.select).toMatchObject({ updatedAt: true });
  });

  it('periodo sem comanda: zero, sem ler configuracao', async () => {
    const { service } = subject([]);
    expect((await service.production(USER, QUERY)).summary.lateTickets).toBe(0);
  });
});

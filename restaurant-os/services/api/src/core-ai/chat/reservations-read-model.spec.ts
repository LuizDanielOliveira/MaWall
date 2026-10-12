import { resolveToolRange } from './business-read-model';
import {
  MAX_RESERVATION_DAYS,
  readReservations,
} from './reservations-read-model';

// Domingo, 11/10/2026, 19:42 em Sao Paulo (UTC-3).
const NOW = new Date('2026-10-11T22:42:00.000Z');
const at = (localIso: string) => new Date(`${localIso}-03:00`);

const reservation = (
  localIso: string,
  partySize: number,
  status: string,
  table: { name: string | null; code: string } | null = null,
) => ({ startsAt: at(localIso), partySize, status, table });

function prismaWith(rows: unknown[]) {
  return { reservation: { findMany: jest.fn().mockResolvedValue(rows) } };
}

describe('reservas para a Sinapse', () => {
  it('sem datas: hoje e os proximos 6 dias, por dia, por horario e as proximas', async () => {
    const prisma = prismaWith([
      reservation('2026-10-11T20:00:00', 4, 'CONFIRMED', {
        name: null,
        code: '12',
      }),
      reservation('2026-10-11T12:30:00', 2, 'SEATED'),
      reservation('2026-10-13T20:30:00', 9, 'PENDING'),
      reservation('2026-10-13T20:00:00', 3, 'CANCELLED'),
      reservation('2026-10-11T13:00:00', 5, 'NO_SHOW'),
    ]);
    const data = await readReservations(prisma as never, {
      tenantId: 'tenant-1',
      branchId: 'branch-1',
      timeZone: 'America/Sao_Paulo',
      now: NOW,
      range: null,
    });

    expect(data.ref).toBe('reservations:branch-1:2026-10-11:2026-10-17');
    expect(data.periodo).toEqual({
      de: '2026-10-11',
      ate: '2026-10-17',
      dias: 7,
      descricao: 'hoje e os próximos 6 dias',
    });
    expect(data).toMatchObject({
      reservas: 5,
      ativas: 3,
      pessoas: 15,
      porStatus: {
        pendentes: 1,
        confirmadas: 1,
        sentadas: 1,
        canceladas: 1,
        naoCompareceram: 1,
      },
      maiorGrupo: 9,
      tamanhoDosGrupos: { ate2: 1, de3a4: 1, de5a8: 0, acimaDe8: 1 },
      // 1 nao compareceu de 2 que tinham hora para chegar.
      naoComparecimentoPct: 50,
    });
    expect(data.porDia).toHaveLength(7);
    expect(data.porDia[0]).toEqual({
      dia: 'dom 11/10',
      reservas: 2,
      pessoas: 6,
    });
    expect(data.porDia[2]).toEqual({
      dia: 'ter 13/10',
      reservas: 1,
      pessoas: 9,
    });
    expect(data.porHorario).toEqual([
      { horario: '12h', reservas: 1, pessoas: 2 },
      { horario: '20h', reservas: 2, pessoas: 13 },
    ]);
    expect(data.proximas).toEqual([
      {
        quando: 'dom 11/10 20:00',
        pessoas: 4,
        status: 'confirmada',
        mesa: 'Mesa 12',
      },
      { quando: 'ter 13/10 20:30', pessoas: 9, status: 'pendente', mesa: null },
    ]);
  });

  it('nunca le nome, telefone, cliente nem observacao da reserva', async () => {
    const prisma = prismaWith([]);
    await readReservations(prisma as never, {
      tenantId: 'tenant-1',
      branchId: 'branch-1',
      timeZone: 'America/Sao_Paulo',
      now: NOW,
      range: { from: '2026-10-17', to: '2026-10-17' },
    });
    const [[query]] = prisma.reservation.findMany.mock.calls as Array<
      [{ select: Record<string, unknown>; where: Record<string, unknown> }]
    >;
    expect(Object.keys(query.select).sort()).toEqual([
      'partySize',
      'startsAt',
      'status',
      'table',
    ]);
    expect(query.where).toMatchObject({
      tenantId: 'tenant-1',
      branchId: 'branch-1',
      startsAt: {
        gte: at('2026-10-17T00:00:00'),
        lt: at('2026-10-18T00:00:00'),
      },
    });
  });

  it('a agenda aceita datas no futuro e cobre uma semana sem "ate"', () => {
    const today = '2026-10-11';
    expect(
      resolveToolRange('2026-10-17', null, today, MAX_RESERVATION_DAYS, true),
    ).toEqual({ from: '2026-10-17', to: '2026-10-23' });
    expect(
      resolveToolRange(
        '2026-10-17',
        '2026-10-17',
        today,
        MAX_RESERVATION_DAYS,
        true,
      ),
    ).toEqual({ from: '2026-10-17', to: '2026-10-17' });
    expect(
      resolveToolRange(
        '2026-10-01',
        '2026-12-31',
        today,
        MAX_RESERVATION_DAYS,
        true,
      ),
    ).toHaveProperty('problem');
  });
});

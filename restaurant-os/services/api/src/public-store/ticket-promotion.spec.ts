import type { JwtPayload } from '../auth/auth.types';
import { PublicOrderInboxService } from './public-order-inbox.service';
import { ticketPromotesAt } from './ticket-promotion';

/**
 * "ABRE AS 20:55" (Onda 2, D5): o ticket agendado do link diz quando volta
 * para a fila de agora, com o MESMO preparo da filial que separa as filas.
 */

const OPERADOR = {
  sub: 'operador-1',
  tenantId: 'tenant-1',
  branchId: 'branch-1',
  email: 'operador@loja.invalid',
} as unknown as JwtPayload;

function montar(linhas: unknown[], preparoMax: number | null) {
  const findMany = jest.fn().mockResolvedValue(linhas);
  const configuracao =
    preparoMax === null
      ? null
      : {
          publicStorePrepMinutesMin: 10,
          publicStorePrepMinutesMax: preparoMax,
        };
  const prisma = {
    publicOrderTicket: { findMany },
    branchSettings: {
      findFirst: jest.fn().mockResolvedValue(configuracao),
    },
  };
  const service = new PublicOrderInboxService(
    prisma as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
  );
  return { service, findMany };
}

function ticket(id: string, scheduledFor: Date | null) {
  return {
    id,
    status: 'PENDING_REVIEW',
    sourceIpHash: null,
    trackingTokenHash: null,
    brandId: null,
    tableId: null,
    tableQrTokenHash: null,
    customerPhone: null,
    createdAt: new Date(),
    scheduledFor,
  };
}

describe('promotesAt do ticket do link', () => {
  it('e a hora marcada menos o preparo maximo; sem hora marcada, null', () => {
    expect(ticketPromotesAt(new Date('2026-11-13T00:30:00.000Z'), 35)).toBe(
      '2026-11-12T23:55:00.000Z',
    );
    expect(ticketPromotesAt(null, 35)).toBeNull();
  });

  it('a fila de agendados devolve promotesAt com o preparo da filial, e ele bate com a separacao das filas', async () => {
    const agendado = new Date(Date.now() + 3 * 60 * 60_000);
    const { service, findMany } = montar(
      [ticket('t-1', agendado), ticket('t-2', null)],
      55,
    );

    const fila = (await service.list(
      OPERADOR,
      undefined,
      'scheduled',
    )) as Array<{ id: string; promotesAt: string | null }>;

    expect(fila[0].promotesAt).toBe(
      new Date(agendado.getTime() - 55 * 60_000).toISOString(),
    );
    expect(fila[1].promotesAt).toBeNull();
    // A fronteira das filas usa o MESMO preparo: o ticket so sai de
    // "agendados" quando agora + 55 min passa da hora marcada, isto e,
    // exatamente quando agora passa de promotesAt.
    const [[consulta]] = findMany.mock.calls as unknown as Array<
      [{ where: { scheduledFor: { gt: Date } } }]
    >;
    const fronteira = consulta.where.scheduledFor.gt;
    const agoraDaConsulta = fronteira.getTime() - 55 * 60_000;
    expect(Math.abs(agoraDaConsulta - Date.now())).toBeLessThan(5_000);
  });

  it('filial sem configuracao usa o mesmo padrao de 40 min da fila', async () => {
    const agendado = new Date('2027-01-01T20:00:00.000Z');
    const { service } = montar([ticket('t-1', agendado)], null);

    const fila = (await service.list(OPERADOR, undefined, 'now')) as Array<{
      promotesAt: string | null;
    }>;

    expect(fila[0].promotesAt).toBe('2027-01-01T19:20:00.000Z');
  });
});

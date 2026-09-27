import { ConflictException } from '@nestjs/common';
import type { CourierRunContext } from './courier-link.guard';
import { CourierLinkService } from './courier-link.service';

/**
 * "CHEGUEI" FORA DE ORDEM — o relato que sumia com 200 OK.
 *
 * O dono tocou "Cheguei" e disse "nada aconteceu". Estava certo: quando a
 * parada ja tinha "Entreguei" relatado, `reportArrived` caia fora do `if`,
 * nao gravava, nao avisava a Central e ainda assim devolvia 200 com a vista.
 * Nada no painel (nao havia evento) e nada no celular (a resposta era
 * sucesso). Estes casos separam as DUAS situacoes que aquele `if` unico
 * confundia:
 *
 *   - chegada JA gravada  -> repeticao legitima, sucesso (`already-applied`;
 *     a vista, desde 27/09/2026, e lida pelo controller DEPOIS do commit);
 *   - entrega JA relatada -> contradicao, 409 com codigo proprio, como
 *     `reportReturn` ja faz com `COURIER_RUN_STOPS_PENDING`.
 *
 * O toque duplo por rede lenta NAO cai aqui: a chave do portal e
 * deterministica (`courier.arrived.<deliveryId>`, em `apps/menu/src/courier/
 * api.ts`) e o kernel de idempotencia responde o replay sem chamar o handler.
 */
const CORRIDA: CourierRunContext = {
  linkId: 'run-1',
  tenantId: 'tenant-1',
  branchId: 'branch-1',
  courierId: 'courier-1',
};

const PARADA = 'delivery-1';
const VISTA = { run: { stops: [] } };

type Parada = {
  status: string;
  arrivedAt: Date | null;
  courierReportedDeliveredAt: Date | null;
};

function montar(parada: Parada) {
  const prisma = {
    deliveryOrder: {
      findFirst: jest.fn().mockResolvedValue({
        id: PARADA,
        returnRouteDurationSec: 600,
        ...parada,
      }),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      count: jest.fn().mockResolvedValue(0),
    },
    courierRunToken: {
      findFirst: jest
        .fn()
        .mockResolvedValue({ lastLatitude: null, lastLongitude: null }),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
  };
  const announceCourierReport = jest.fn();
  const service = new CourierLinkService(
    prisma as never,
    {} as never,
    {} as never,
    {} as never,
    { announceCourierReport } as never,
  );
  // O comando NAO le a vista (Entregas V3 3.1): quem a le e o controller,
  // depois do commit. O duble fica para provar que ninguem o chamou.
  const readRun = jest
    .spyOn(service, 'readRun')
    .mockResolvedValue(VISTA as never);
  return { service, prisma, announceCourierReport, readRun };
}

describe('"Cheguei" fora de ordem', () => {
  it.each([
    null,
    new Date('2026-09-22T10:00:00Z'),
    new Date('2026-09-22T13:00:00Z'),
  ])(
    'nao atribui a chegada uma posicao antiga, ausente ou futura (%s)',
    async (lastPositionAt) => {
      const { service, prisma } = montar({
        status: 'DISPATCHED',
        arrivedAt: null,
        courierReportedDeliveredAt: null,
      });
      prisma.courierRunToken.findFirst.mockResolvedValue({
        lastLatitude: -23.55,
        lastLongitude: -46.62,
        lastPositionAt,
      });
      await service.reportArrived(
        CORRIDA,
        PARADA,
        new Date('2026-09-22T12:00:00Z'),
      );
      expect(prisma.deliveryOrder.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: {
            arrivedAt: new Date('2026-09-22T12:00:00Z'),
            arrivedLatitude: null,
            arrivedLongitude: null,
          },
        }),
      );
    },
  );

  it('mantem a chegada manual e grava somente a posicao recente conhecida', async () => {
    const { service, prisma } = montar({
      status: 'DISPATCHED',
      arrivedAt: null,
      courierReportedDeliveredAt: null,
    });
    prisma.courierRunToken.findFirst.mockResolvedValue({
      lastLatitude: -23.55,
      lastLongitude: -46.62,
      lastPositionAt: new Date('2026-09-22T11:59:00Z'),
    });
    await service.reportArrived(
      CORRIDA,
      PARADA,
      new Date('2026-09-22T12:00:00Z'),
    );
    expect(prisma.deliveryOrder.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: {
          arrivedAt: new Date('2026-09-22T12:00:00Z'),
          arrivedLatitude: -23.55,
          arrivedLongitude: -46.62,
        },
      }),
    );
  });

  it('depois de "Entreguei" recusa com codigo proprio, em vez de 200 mudo', async () => {
    const { service, prisma, announceCourierReport } = montar({
      status: 'DISPATCHED',
      arrivedAt: null,
      courierReportedDeliveredAt: new Date('2026-09-18T18:00:00.000Z'),
    });

    const erro = await service
      .reportArrived(CORRIDA, PARADA)
      .then(() => null)
      .catch((cause: unknown) => cause);

    expect(erro).toBeInstanceOf(ConflictException);
    expect((erro as ConflictException).getStatus()).toBe(409);
    expect((erro as ConflictException).getResponse()).toMatchObject({
      code: 'COURIER_RUN_STOP_ALREADY_REPORTED',
    });
    // E nada foi gravado nem anunciado por baixo do 409.
    expect(prisma.deliveryOrder.updateMany).not.toHaveBeenCalled();
    expect(announceCourierReport).not.toHaveBeenCalled();
  });

  it('com a chegada JA gravada continua respondendo sucesso, sem regravar', async () => {
    const { service, prisma, announceCourierReport, readRun } = montar({
      status: 'DISPATCHED',
      arrivedAt: new Date('2026-09-18T17:50:00.000Z'),
      courierReportedDeliveredAt: null,
    });

    await expect(service.reportArrived(CORRIDA, PARADA)).resolves.toEqual({
      outcome: 'already-applied',
    });
    expect(readRun).not.toHaveBeenCalled();
    expect(prisma.deliveryOrder.updateMany).not.toHaveBeenCalled();
    expect(announceCourierReport).not.toHaveBeenCalled();
  });

  it('chegada gravada E entrega relatada e repeticao, nao contradicao', async () => {
    // A vista do celular atrasou e o dedo repetiu o "Cheguei" que ja valeu:
    // isso e idempotencia, e um 409 aqui seria erro visivel em uso normal.
    const { service, prisma, readRun } = montar({
      status: 'DISPATCHED',
      arrivedAt: new Date('2026-09-18T17:50:00.000Z'),
      courierReportedDeliveredAt: new Date('2026-09-18T18:00:00.000Z'),
    });

    await expect(service.reportArrived(CORRIDA, PARADA)).resolves.toEqual({
      outcome: 'already-applied',
    });
    expect(readRun).not.toHaveBeenCalled();
    expect(prisma.deliveryOrder.updateMany).not.toHaveBeenCalled();
  });

  it('a primeira chegada de uma parada despachada grava e anuncia', async () => {
    const { service, prisma, announceCourierReport, readRun } = montar({
      status: 'DISPATCHED',
      arrivedAt: null,
      courierReportedDeliveredAt: null,
    });

    await expect(service.reportArrived(CORRIDA, PARADA)).resolves.toEqual({
      outcome: 'applied',
    });
    expect(readRun).not.toHaveBeenCalled();
    expect(prisma.deliveryOrder.updateMany).toHaveBeenCalledTimes(1);
    expect(announceCourierReport).toHaveBeenCalledWith(
      CORRIDA.tenantId,
      CORRIDA.branchId,
      PARADA,
    );
  });
});

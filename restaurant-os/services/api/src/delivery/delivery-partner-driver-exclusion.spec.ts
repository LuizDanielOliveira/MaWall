import { CourierStatus, DeliveryStatus } from '@prisma/client';
import { DeliveryService } from './delivery.service';

/**
 * EXCLUSAO MUTUA entre o entregador da CASA e o entregador do PARCEIRO.
 *
 * Os dois caminhos ficam lado a lado na Central de Rotas ("Atribuir" e
 * "Chamar entregador iFood") e nenhum dos dois via o outro: um tablet
 * atribuia o Joao enquanto o outro chamava o iFood para o MESMO endereco. As
 * duas motos chegam, a casa paga o frete do parceiro por uma entrega que a
 * propria equipe levou, e ninguem cancela nada porque ninguem viu.
 *
 * Este spec cobre o lado da atribuicao; o lado do parceiro esta em
 * channel-shipping.service.spec.ts (`CHANNEL_SHIPPING_OWN_COURIER_ASSIGNED`).
 */

type AnyRecord = Record<string, any>;

const DELIVERY = {
  id: 'delivery-1',
  tenantId: 'tenant-1',
  branchId: 'branch-1',
  status: DeliveryStatus.PENDING,
  courierId: null,
};

const COURIER = {
  id: 'courier-1',
  tenantId: 'tenant-1',
  branchId: 'branch-1',
  isActive: true,
  status: CourierStatus.AVAILABLE,
};

function buildService(driverRequest: AnyRecord | null) {
  // A atribuicao escreve por `updateMany` com o status esperado no WHERE: ela
  // tambem e uma reivindicacao, nao um carimbo. O duplo precisa devolver a
  // contagem, porque e `count !== 1` que o servico le como "perdi a corrida".
  const update = jest.fn(async () => ({ count: 1 }));
  const prisma: AnyRecord = {
    deliveryOrder: {
      findFirst: jest.fn(async () => DELIVERY),
      updateMany: update,
      findMany: jest.fn(async () => []),
    },
    courier: { findFirst: jest.fn(async () => COURIER) },
    channelDriverRequest: { findFirst: jest.fn(async () => driverRequest) },
  };
  const audit: AnyRecord = { create: jest.fn(async () => undefined) };
  const service = new DeliveryService(
    prisma as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    audit as never,
    // A atribuicao avisa a Central pos-commit; aqui o duplo so precisa nao
    // explodir. Que a emissao acontece, e depois do commit, esta provado em
    // `delivery-realtime.spec.ts`.
    { emitToBranch: jest.fn() } as never,
    // Atribuicao de entregador nao fecha conta: o fechamento canonico nao e
    // exercitado por este caminho.
    {} as never,
  );
  return { service, prisma, update };
}

describe('atribuir entregador da casa x Sob Demanda do parceiro', () => {
  it.each(['REQUESTED', 'ASSIGNED'])(
    'recusa a atribuicao com pedido do parceiro em %s',
    async (status) => {
      const h = buildService({ status });

      await expect(
        h.service.assign('tenant-1', 'branch-1', 'delivery-1', 'courier-1'),
      ).rejects.toMatchObject({
        response: { code: 'DELIVERY_PARTNER_DRIVER_LIVE' },
      });

      expect(h.update).not.toHaveBeenCalled();
    },
  );

  it('so olha os estados VIVOS do pedido de entregador', async () => {
    // Cotado, falhado ou cancelado nao mobilizaram ninguem: bloquear neles
    // deixaria a entrega sem entregador nenhum depois de uma cotacao que o
    // operador nem confirmou.
    const h = buildService(null);

    await h.service
      .assign('tenant-1', 'branch-1', 'delivery-1', 'courier-1')
      .catch(() => undefined);

    expect(
      h.prisma.channelDriverRequest.findFirst.mock.calls[0][0].where,
    ).toMatchObject({
      tenantId: 'tenant-1',
      branchId: 'branch-1',
      deliveryOrderId: 'delivery-1',
      status: { in: ['REQUESTED', 'ASSIGNED'] },
    });
    expect(h.update).toHaveBeenCalled();
  });
});

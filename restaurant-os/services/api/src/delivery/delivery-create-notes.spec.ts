import { BadRequestException } from '@nestjs/common';
import type { JwtPayload } from '../auth/auth.types';
import type {
  DirectOrderInput,
  DirectOrderService,
} from '../orders/direct-order.service';
import { DeliveryController } from './delivery.controller';
import type { CreateDeliveryDto } from './delivery.dto';
import { DeliveryService } from './delivery.service';
import { DEFAULT_DELIVERY_CONFIG } from './delivery-zones';

/**
 * AS OBSERVACOES DA ENTREGA DO PAINEL ATRAVESSAM A PORTA (08/11/2026).
 *
 * A do item vai para `OrderItem.notes` (pelo `DirectOrderService`); a livre do
 * pedido entra em `Order.fulfillmentNote` DEPOIS do endereco, que antes
 * escrevia por cima de tudo. Este spec observa o objeto que o servico de
 * venda recebe; a gravacao e a impressao estao provadas contra o banco em
 * `delivery-note.integration.spec.ts` e `direct-order-item-notes.integration
 * .spec.ts`.
 */
const USER = { tenantId: 't', branchId: 'b', sub: 'u' } as JwtPayload;
const ADDRESS = 'Rua da Prova, 123B — Sorocaba/SP';
const PIN = { lat: -23.5011, lng: -47.4577 };

function setup(options: { routeMeters?: number } = {}) {
  const branch =
    options.routeMeters === undefined
      ? { latitude: null, longitude: null, deliveryConfig: null }
      : {
          latitude: -23.5,
          longitude: -47.45,
          deliveryConfig: DEFAULT_DELIVERY_CONFIG,
        };
  const routing = {
    route: () =>
      Promise.resolve({
        source: 'osrm',
        distanceMeters: options.routeMeters ?? 0,
        durationSec: 600,
        geometry: [],
      }),
  };
  const received: DirectOrderInput[] = [];
  const directOrders = {
    create: async (
      _actor: JwtPayload,
      input: DirectOrderInput,
      extend: (tx: never, order: never) => Promise<unknown>,
    ) => {
      received.push(input);
      return {
        extension: await extend(
          {
            deliveryOrder: {
              create: (args: { data: unknown }) => Promise.resolve(args.data),
            },
          } as never,
          {
            orderId: 'o',
            code: '#D-1',
            totalCents: 100,
            paymentIntent: null,
            lines: [{ name: 'Produto', quantity: 1 }],
          } as never,
        ),
      };
    },
  } as unknown as DirectOrderService;
  const service = new DeliveryService(
    { branch: { findFirst: () => Promise.resolve(branch) } } as never,
    routing as never,
    {} as never,
    {} as never,
    directOrders,
    {} as never,
    {} as never,
    {} as never,
  );
  return { service, received };
}

describe('DeliveryService.create: observacoes', () => {
  it('repassa a observacao de cada item ao pedido, e so de quem tem', async () => {
    const { service, received } = setup();
    await service.create(USER, {
      customerName: 'Cliente',
      address: ADDRESS,
      ...PIN,
      items: [
        { productId: 'p1', qty: 1, notes: 'sem cebola' },
        { productId: 'p2', qty: 2 },
      ],
    });

    expect(received[0].items).toEqual([
      { productId: 'p1', quantity: 1, notes: 'sem cebola' },
      { productId: 'p2', quantity: 2 },
    ]);
  });

  it('a observacao livre entra depois do endereco, que continua primeiro', async () => {
    const { service, received } = setup();
    await service.create(USER, {
      customerName: 'Cliente',
      address: ADDRESS,
      ...PIN,
      note: 'deixar na portaria',
      items: [{ productId: 'p1', qty: 1 }],
    });

    expect(received[0].fulfillmentNote).toBe(
      `${ADDRESS} · Obs.: deixar na portaria`,
    );
    // O endereco do cliente na agenda continua sendo so o endereco.
    expect(received[0].customerAddress?.label).toBe(ADDRESS);
  });

  it('sem observacao, a nota continua sendo so o endereco (como antes)', async () => {
    const { service, received } = setup();
    await service.create(USER, {
      customerName: 'Cliente',
      address: ADDRESS,
      ...PIN,
      items: [{ productId: 'p1', qty: 1 }],
    });

    expect(received[0].fulfillmentNote).toBe(ADDRESS);
  });

  it('fora do raio liberado: endereco, motivo e observacao, nessa ordem', async () => {
    // 15 km com teto de 10 km na configuracao padrao.
    const { service, received } = setup({ routeMeters: 15_000 });
    await service.create(USER, {
      customerName: 'Cliente',
      address: ADDRESS,
      ...PIN,
      outOfRangeReason: 'cliente fiel',
      note: 'tocar o interfone',
      items: [{ productId: 'p1', qty: 1 }],
    });

    expect(received[0].fulfillmentNote).toBe(
      `${ADDRESS} · Fora do raio liberado: cliente fiel · Obs.: tocar o interfone`,
    );
  });

  it('o servico segura os tetos da porta para quem chamar sem o DTO', async () => {
    const { service, received } = setup();
    await expect(
      service.create(USER, {
        customerName: 'Cliente',
        address: ADDRESS,
        ...PIN,
        items: [{ productId: 'p1', qty: 1, notes: 'a'.repeat(141) }],
      }),
    ).rejects.toThrow(BadRequestException);
    await expect(
      service.create(USER, {
        customerName: 'Cliente',
        address: ADDRESS,
        ...PIN,
        note: 'b'.repeat(201),
        items: [{ productId: 'p1', qty: 1 }],
      }),
    ).rejects.toThrow(BadRequestException);
    expect(received).toHaveLength(0);
  });
});

describe('DeliveryController.create: observacoes', () => {
  it('repassa a observacao livre e os itens com a observacao de cada um', async () => {
    const calls: Array<Parameters<DeliveryService['create']>[1]> = [];
    const delivery = {
      create: (
        _user: JwtPayload,
        input: Parameters<DeliveryService['create']>[1],
      ) => {
        calls.push(input);
        return Promise.resolve({ id: 'd' });
      },
    };
    const controller = new DeliveryController(delivery as never);
    const body: CreateDeliveryDto = {
      customerName: 'Cliente',
      address: ADDRESS,
      ...PIN,
      note: 'deixar na portaria',
      items: [{ productId: 'p1', qty: 1, notes: 'sem cebola' }],
    };

    await controller.create(USER, body);

    expect(calls[0].note).toBe('deixar na portaria');
    expect(calls[0].items).toEqual([
      { productId: 'p1', qty: 1, notes: 'sem cebola' },
    ]);
  });

  it('sem observacao livre, o campo nem chega ao servico', async () => {
    const calls: Array<Parameters<DeliveryService['create']>[1]> = [];
    const delivery = {
      create: (
        _user: JwtPayload,
        input: Parameters<DeliveryService['create']>[1],
      ) => {
        calls.push(input);
        return Promise.resolve({ id: 'd' });
      },
    };
    const controller = new DeliveryController(delivery as never);

    await controller.create(USER, {
      customerName: 'Cliente',
      address: ADDRESS,
      ...PIN,
      items: [{ productId: 'p1', qty: 1 }],
    });

    expect('note' in calls[0]).toBe(false);
  });
});

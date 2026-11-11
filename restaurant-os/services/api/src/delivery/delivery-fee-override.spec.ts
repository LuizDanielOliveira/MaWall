import type { JwtPayload } from '../auth/auth.types';
import type {
  DirectOrderInput,
  DirectOrderService,
} from '../orders/direct-order.service';
import { DeliveryService } from './delivery.service';
import { DEFAULT_DELIVERY_CONFIG, feeForDistance } from './delivery-zones';

/**
 * A TAXA TROCADA NO PAINEL (10/11/2026). A cotacao fica guardada, a conta e o
 * motoboy usam a taxa nova, o motivo e quem aprovou vao para a entrega, e a
 * aprovacao roda DENTRO da transacao do pedido (no `extend`), com o id do
 * pedido que nasce.
 */
const USER = { tenantId: 't', branchId: 'b', sub: 'u' } as JwtPayload;
const PIN = { lat: -23.5011, lng: -47.4577 };
const ROUTE_METERS = 2_400;
const QUOTED = feeForDistance(
  ROUTE_METERS / 1000,
  DEFAULT_DELIVERY_CONFIG,
).feeCents;

function setup() {
  const branch = {
    latitude: -23.5,
    longitude: -47.45,
    deliveryConfig: DEFAULT_DELIVERY_CONFIG,
  };
  const routing = {
    route: () =>
      Promise.resolve({
        source: 'osrm',
        distanceMeters: ROUTE_METERS,
        durationSec: 600,
        geometry: [],
      }),
  };
  const received: DirectOrderInput[] = [];
  const written: Array<Record<string, unknown>> = [];
  const trail: Array<Record<string, unknown>> = [];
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
              create: (args: { data: Record<string, unknown> }) => {
                written.push(args.data);
                return Promise.resolve(args.data);
              },
            },
            // A trilha da taxa trocada (revisao do #527).
            auditLog: {
              create: (args: { data: Record<string, unknown> }) => {
                trail.push(args.data);
                return Promise.resolve(args.data);
              },
            },
          } as never,
          {
            orderId: 'order-1',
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
    // A trilha passa pela redacao (`AuditLogService.createWithin`): o duble
    // grava na transacao como o servico real.
    {
      createWithin: (
        tx: { auditLog: { create: (args: unknown) => unknown } },
        input: Record<string, unknown>,
      ) => tx.auditLog.create({ data: input }),
    } as never,
    {} as never,
    {} as never,
  );
  return { service, received, written, trail };
}

const BASE = {
  customerName: 'Cliente',
  address: 'Rua da Prova, 123',
  ...PIN,
  items: [{ productId: 'p1', qty: 1 }],
};

describe('DeliveryService.create: taxa trocada no painel', () => {
  it('a cotacao existe e e diferente de zero (pre-condicao da prova)', () => {
    expect(QUOTED).toBeGreaterThan(0);
  });

  it('sem troca, a taxa e a cotada e nada de motivo', async () => {
    const { service, received, written } = setup();
    await service.create(USER, BASE);
    expect(received[0].extraFeeCents).toBe(QUOTED);
    expect(written[0]).toMatchObject({
      deliveryFeeCents: QUOTED,
      quotedFeeCents: QUOTED,
      feeOverrideReason: null,
      feeApprovedByName: null,
    });
  });

  it('a taxa nova vai para a conta e para a entrega; a cotada fica guardada', async () => {
    const { service, received, written, trail } = setup();
    const authorize = jest
      .fn()
      .mockResolvedValue({ id: 'gerente-1', name: 'Marcos' });
    await service.create(USER, {
      ...BASE,
      feeOverride: {
        cents: 0,
        reason: 'CORTESIA',
        note: null,
        authorize,
      },
    });
    expect(received[0].extraFeeCents).toBe(0);
    expect(authorize).toHaveBeenCalledWith(expect.anything(), 0, 'order-1');
    expect(written[0]).toMatchObject({
      deliveryFeeCents: 0,
      quotedFeeCents: QUOTED,
      feeOverrideReason: 'CORTESIA',
      feeOverrideNote: null,
      feeApprovedById: 'gerente-1',
      feeApprovedByName: 'Marcos',
    });
    // A trilha da taxa trocada: a cotada, a cobrada, o motivo e quem aprovou.
    expect(trail).toEqual([
      expect.objectContaining({
        action: 'order.delivery_fee_overridden',
        entityId: 'order-1',
        metadata: {
          quotedFeeCents: QUOTED,
          chargedFeeCents: 0,
          reason: 'CORTESIA',
          note: null,
          // So o id: o nome copiado nao vai para a trilha (LGPD).
          approvedById: 'gerente-1',
        },
      }),
    ]);
  });

  it('a mesma taxa da cotacao nao e troca: nao pede gerente nem motivo', async () => {
    const { service, written } = setup();
    const authorize = jest.fn();
    await service.create(USER, {
      ...BASE,
      feeOverride: { cents: QUOTED, reason: null, note: null, authorize },
    });
    expect(authorize).not.toHaveBeenCalled();
    expect(written[0]).toMatchObject({
      deliveryFeeCents: QUOTED,
      feeOverrideReason: null,
    });
  });

  it('troca sem motivo e recusada antes de criar o pedido', async () => {
    const { service, received } = setup();
    await expect(
      service.create(USER, {
        ...BASE,
        feeOverride: {
          cents: 100,
          reason: null,
          note: null,
          authorize: jest.fn(),
        },
      }),
    ).rejects.toThrow('Escolha o motivo do ajuste.');
    expect(received).toHaveLength(0);
  });

  it('taxa acima de R$ 500,00 e recusada', async () => {
    const { service } = setup();
    await expect(
      service.create(USER, {
        ...BASE,
        feeOverride: {
          cents: 50_001,
          reason: 'OUTRO',
          note: 'longe',
          authorize: jest.fn(),
        },
      }),
    ).rejects.toThrow('Taxa de entrega inválida.');
  });

  it('o desconto e o acrescimo seguem para o servico de venda', async () => {
    const { service, received } = setup();
    const panelAdjustments = {
      discount: { discountCents: 500, reason: 'CORTESIA' },
      surcharges: [{ name: 'Embalagem', amountCents: 200 }],
    };
    await service.create(USER, { ...BASE, panelAdjustments });
    expect(received[0].panelAdjustments).toBe(panelAdjustments);
  });
});

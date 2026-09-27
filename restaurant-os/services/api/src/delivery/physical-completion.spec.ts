import { OrderItemStatus, OrderStatus, type Prisma } from '@prisma/client';
import type { DomainActor } from '../auth/domain-actor';
import {
  DeliveryPhysicalCompletion,
  type PhysicalEffectsOutcome,
} from './physical-completion';

/**
 * O NUCLEO DA CONCLUSAO FISICA, SEM BANCO (V3, incremento 2).
 *
 * A integracao contra o Postgres mora em `physical-completion.integration.spec.ts`
 * (e nas suites de concorrencia e de reparo). Aqui ficam as regras que cabem
 * numa tabela: quem tem autoridade para concluir por origem, a politica de
 * falha (recusa da regra vira pendencia; falha tecnica sobe) e o adiamento
 * dos avisos para depois do commit.
 */

const TENANT = 'tenant-1';
const BRANCH = 'branch-1';
const DELIVERY = 'delivery-1';
const PORTA = new Date('2026-09-27T20:05:00.000Z');
const MOTOBOY: DomainActor = {
  kind: 'COURIER',
  sub: 'courier:c-1',
  tenantId: TENANT,
  branchId: BRANCH,
};

type Origem = 'PUBLIC_LINK' | 'INTERNAL' | 'IFOOD';
type Canal = 'DELIVERY' | 'TAKEAWAY';

function cenario(
  options: {
    origin?: Origem | null;
    channel?: Canal;
    orderStatus?: OrderStatus;
    deliveryStatus?: string;
    deliveredAt?: Date | null;
    shortages?: Array<{
      ingredientId: string;
      ingredientName: string;
      required: string;
      available: string | null;
    }>;
    consumeFalha?: Error;
    ambient?: boolean;
  } = {},
) {
  const escritas: string[] = [];
  const eventos: string[] = [];
  const emitidos: string[] = [];
  const adiados: Array<() => void> = [];
  // A trava de transacao do alerta e o alerta, na ordem em que acontecem.
  const travasDoAlerta: Prisma.Sql[] = [];
  const faseDoAlerta: string[] = [];
  const origin = options.origin === undefined ? 'PUBLIC_LINK' : options.origin;
  const tx = {
    $queryRaw: jest.fn((sql: Prisma.Sql) => {
      travasDoAlerta.push(sql);
      faseDoAlerta.push('trava');
      return Promise.resolve([{ locked: false }]);
    }),
    deliveryOrder: {
      findFirst: jest.fn().mockResolvedValue({
        id: DELIVERY,
        code: '#D-1',
        status: options.deliveryStatus ?? 'DELIVERED',
        deliveredAt:
          options.deliveredAt === undefined ? PORTA : options.deliveredAt,
        runId: 'run-1',
        orderId: origin ? 'order-1' : null,
        order: origin
          ? {
              id: 'order-1',
              origin,
              channel: options.channel ?? 'DELIVERY',
              status: options.orderStatus ?? OrderStatus.READY,
            }
          : null,
      }),
    },
    kitchenTicket: {
      findMany: jest.fn().mockResolvedValue([
        { id: 'ticket-k', kitchenStation: { type: 'GRILL' } },
        { id: 'ticket-b', kitchenStation: { type: 'BAR' } },
      ]),
      updateMany: jest.fn(() => {
        escritas.push('comandas');
        return Promise.resolve({ count: 2 });
      }),
    },
    orderItem: {
      findMany: jest.fn((args: { where: { status: string } }) =>
        Promise.resolve(
          args.where.status === OrderItemStatus.READY
            ? [{ id: 'item-1' }]
            : [{ id: 'item-1' }],
        ),
      ),
      updateMany: jest.fn(() => {
        escritas.push('itens');
        return Promise.resolve({ count: 1 });
      }),
    },
    order: {
      findFirst: jest.fn().mockResolvedValue({
        status: options.orderStatus ?? OrderStatus.READY,
        items: [{ status: OrderItemStatus.DELIVERED }],
      }),
      updateMany: jest.fn(() => {
        escritas.push('pedido');
        return Promise.resolve({ count: 1 });
      }),
    },
  };
  const stock = {
    lockPendingIngredientsWithin: jest.fn(() => {
      escritas.push('pre-trava');
      return Promise.resolve(['carne']);
    }),
    planOrderItemsAtTimingWithin: jest.fn(
      (_tx: unknown, _actor: unknown, ids: string[]) =>
        Promise.resolve({
          dueItemIds: ids,
          enforceFloor: true,
          shortages: options.shortages ?? [],
        }),
    ),
    consumeOrderItemsAtTiming: jest.fn(() => {
      if (options.consumeFalha) return Promise.reject(options.consumeFalha);
      escritas.push('baixa');
      return Promise.resolve([
        {
          ingredientId: 'carne',
          ingredientName: 'Carne',
          unit: 'KG',
          previousStock: 1,
          currentStock: 0.8,
          minimumStock: 0,
          quantity: 0.2,
          movementId: 'mov-1',
        },
      ]);
    }),
    auditConsumption: jest.fn().mockResolvedValue(undefined),
  };
  const domainEvents = {
    appendWithin: jest.fn((_tx: unknown, event: { eventType: string }) => {
      eventos.push(event.eventType);
      return Promise.resolve(null);
    }),
  };
  const alerts = {
    createOrUpdate: jest.fn(() => {
      faseDoAlerta.push('alerta');
      return Promise.resolve({ id: 'alerta-1' });
    }),
    resolveByReference: jest.fn().mockResolvedValue(0),
    publishUpsert: jest.fn(() => emitidos.push('alerta')),
    publishResolvedStale: jest.fn(() => emitidos.push('alerta-resolvido')),
  };
  const realtime = {
    emitToBranch: jest.fn(
      (_t: string, _b: string, event: string, data: Record<string, unknown>) =>
        emitidos.push(`${event}:${JSON.stringify(data)}`),
    ),
  };
  const prisma = {
    deferAfterCommit: jest.fn((operation: () => void) => {
      if (options.ambient ?? true) adiados.push(operation);
      else operation();
    }),
  };
  const core = new DeliveryPhysicalCompletion(
    prisma as never,
    domainEvents as never,
    realtime as never,
    stock as never,
    alerts as never,
  );
  const aplicar = (actor: DomainActor = MOTOBOY) =>
    core.applyEffectsWithin(tx as never, {
      tenantId: TENANT,
      branchId: BRANCH,
      deliveryId: DELIVERY,
      actor,
      source: 'COURIER_LINK',
    });
  return {
    core,
    tx,
    stock,
    alerts,
    realtime,
    prisma,
    escritas,
    eventos,
    emitidos,
    adiados,
    travasDoAlerta,
    faseDoAlerta,
    aplicar,
  };
}

describe('quem conclui: a matriz do passe decide, por origem', () => {
  it('loja publica com entrega: conclui, baixa e registra — na ordem das travas', async () => {
    const h = cenario();
    const outcome = await h.aplicar();

    expect(outcome.authority).toBe('ROUTE_OWNS_CONCLUSION');
    expect(outcome.skipped).toBeNull();
    // Insumos (pre-trava) ANTES de comanda -> itens -> pedido; a baixa depois.
    expect(h.escritas).toEqual([
      'pre-trava',
      'comandas',
      'itens',
      'pedido',
      'baixa',
    ]);
    // Sem pendencia nao nasce alerta — e nao se pede a trava dele.
    expect(h.travasDoAlerta).toEqual([]);
    expect(outcome.concludedTickets).toEqual([
      { id: 'ticket-k', scope: 'kitchen' },
      { id: 'ticket-b', scope: 'bar' },
    ]);
    expect(outcome.orderStatusChange).toEqual({
      from: OrderStatus.READY,
      to: OrderStatus.DELIVERED,
    });
    expect(outcome.consumedItemIds).toEqual(['item-1']);
    expect(h.eventos).toEqual([
      'order.item.delivered',
      'order.status.changed',
      'delivery.physical_effects.applied',
    ]);
    // A hora gravada e a FISICA.
    expect(h.tx.orderItem.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { status: OrderItemStatus.DELIVERED, deliveredAt: PORTA },
      }),
    );
    // O autor da baixa e o ator estreito do motoboy.
    expect(h.stock.consumeOrderItemsAtTiming).toHaveBeenCalledWith(
      h.tx,
      MOTOBOY,
      ['item-1'],
      'ON_ITEM_DELIVERED',
    );
    // Sem pendencia: a pendencia antiga desta entrega, se houver, se resolve.
    expect(h.alerts.resolveByReference).toHaveBeenCalledWith(
      TENANT,
      BRANCH,
      ['DELIVERY_PHYSICAL_EFFECT_PENDING'],
      'DeliveryOrder',
      DELIVERY,
      h.tx,
      false,
    );
  });

  it.each([
    ['iFood entrega', 'IFOOD', 'DELIVERY', 'CHANNEL_OWNS_CONCLUSION'],
    ['pedido interno (balcao/telefone)', 'INTERNAL', 'DELIVERY', 'FLOOR'],
    ['loja publica retirada', 'PUBLIC_LINK', 'TAKEAWAY', 'CUSTOMER_PICKUP'],
  ] as const)(
    '%s: so o fato — nada de pedido, comanda, item, estoque ou evento',
    async (_caso, origin, channel, verdict) => {
      const h = cenario({ origin, channel });
      const outcome = await h.aplicar();

      expect(outcome.authority).toBe(verdict);
      expect(outcome.skipped).toBe('OUT_OF_AUTHORITY');
      expect(h.escritas).toEqual([]);
      expect(h.eventos).toEqual([]);
      expect(h.tx.kitchenTicket.findMany).not.toHaveBeenCalled();
      expect(h.tx.orderItem.findMany).not.toHaveBeenCalled();
      expect(h.stock.planOrderItemsAtTimingWithin).not.toHaveBeenCalled();
      expect(h.alerts.createOrUpdate).not.toHaveBeenCalled();
    },
  );

  it('entrega sem pedido: so o fato', async () => {
    const h = cenario({ origin: null });
    const outcome = await h.aplicar();
    expect(outcome.skipped).toBe('NO_ORDER');
    expect(h.escritas).toEqual([]);
    expect(h.eventos).toEqual([]);
  });

  it('pedido cancelado: nada conclui, nada baixa, e a pendencia antiga se resolve', async () => {
    const h = cenario({ orderStatus: OrderStatus.CANCELLED });
    const outcome = await h.aplicar();
    expect(outcome.skipped).toBe('ORDER_CANCELLED');
    expect(h.escritas).toEqual([]);
    expect(h.eventos).toEqual([]);
    expect(h.alerts.resolveByReference).toHaveBeenCalledTimes(1);
  });
});

describe('o nucleo nunca inventa o fato', () => {
  it.each([
    ['entrega ainda em rota', { deliveryStatus: 'DISPATCHED' }],
    ['entrega sem hora fisica', { deliveredAt: null }],
  ] as const)('%s: falha tecnica, sem escrita', async (_caso, options) => {
    const h = cenario(options);
    await expect(h.aplicar()).rejects.toMatchObject({
      name: 'PHYSICAL_FACT_REQUIRED',
    });
    expect(h.escritas).toEqual([]);
  });

  it('ator de outra filial: falha tecnica antes de ler a entrega', async () => {
    const h = cenario();
    await expect(
      h.aplicar({ ...MOTOBOY, branchId: 'outra-filial' }),
    ).rejects.toMatchObject({ name: 'PHYSICAL_ACTOR_SCOPE_MISMATCH' });
    expect(h.tx.deliveryOrder.findFirst).not.toHaveBeenCalled();
  });
});

describe('a politica de falha (V3-PHY05)', () => {
  it('recusa DETERMINISTICA do estoque: conclui, NAO baixa, grava pendencia e alerta sem PII', async () => {
    const falta = {
      ingredientId: 'carne',
      ingredientName: 'Carne',
      required: '0.2',
      available: '0',
    };
    const h = cenario({ shortages: [falta] });
    const outcome = await h.aplicar();

    expect(h.escritas).toEqual(['pre-trava', 'comandas', 'itens', 'pedido']);
    expect(h.stock.consumeOrderItemsAtTiming).not.toHaveBeenCalled();
    expect(outcome.pending).toEqual({
      reason: 'STOCK_FLOOR',
      shortages: [falta],
    });
    expect(h.eventos.at(-1)).toBe('delivery.physical_effects.pending');
    expect(h.alerts.createOrUpdate).toHaveBeenCalledTimes(1);
    const [input, db, publicar] = h.alerts.createOrUpdate.mock.calls[0] as [
      Record<string, unknown>,
      unknown,
      boolean,
    ];
    expect(db).toBe(h.tx);
    expect(publicar).toBe(false);
    expect(input).toMatchObject({
      type: 'DELIVERY_PHYSICAL_EFFECT_PENDING',
      severity: 'CRITICAL',
      entity: 'DeliveryOrder',
      entityId: DELIVERY,
    });
    // Sem dado pessoal: o texto cita o CODIGO da entrega, nunca cliente.
    expect(JSON.stringify(input)).not.toMatch(/customer|telefone|phone/i);
    expect(outcome.alert?.record).toEqual({ id: 'alerta-1' });
    // A CRIACAO E SERIALIZADA COM A VARREDURA, por entrega: a trava de
    // transacao vem logo antes do alerta (e depois de todas as escritas de
    // linha), com a identidade estavel da entrega.
    expect(h.faseDoAlerta).toEqual(['trava', 'alerta']);
    expect(h.travasDoAlerta).toHaveLength(1);
    expect(h.travasDoAlerta[0].strings.join('?')).toBe(
      'SELECT pg_advisory_xact_lock(hashtextextended(?, 0)) IS NULL AS "locked"',
    );
    expect(h.travasDoAlerta[0].values).toEqual([
      `delivery-physical-effect-pending:${TENANT}:${BRANCH}:${DELIVERY}`,
    ]);
  });

  it('insumo ausente na filial vira INGREDIENT_UNAVAILABLE', async () => {
    const h = cenario({
      shortages: [
        {
          ingredientId: 'x',
          ingredientName: 'X',
          required: '1',
          available: null,
        },
      ],
    });
    const outcome = await h.aplicar();
    expect(outcome.pending?.reason).toBe('INGREDIENT_UNAVAILABLE');
  });

  it('falha TECNICA sobe sem catch: nada de pendencia, alerta ou evento de sucesso', async () => {
    const h = cenario({ consumeFalha: new Error('connection reset') });
    await expect(h.aplicar()).rejects.toThrow('connection reset');
    expect(h.eventos).not.toContain('delivery.physical_effects.applied');
    expect(h.eventos).not.toContain('delivery.physical_effects.pending');
    expect(h.alerts.createOrUpdate).not.toHaveBeenCalled();
    expect(h.alerts.resolveByReference).not.toHaveBeenCalled();
    expect(h.travasDoAlerta).toEqual([]);
  });
});

describe('os avisos saem DEPOIS do commit', () => {
  it('dentro de uma transacao ambiente, `announce` so pendura: nada e emitido antes do commit', async () => {
    const h = cenario({ ambient: true });
    const outcome = await h.aplicar();

    h.core.announce(outcome);
    expect(h.prisma.deferAfterCommit).toHaveBeenCalledTimes(1);
    expect(h.emitidos).toEqual([]);

    // O "commit": o kernel roda o que ficou pendurado.
    for (const operation of h.adiados) operation();
    expect(h.emitidos).toEqual([
      'kitchen.ticket.delivered:{"ticketId":"ticket-k","orderId":"order-1","deliveryId":"delivery-1","status":"DELIVERED"}',
      'bar.ticket.delivered:{"ticketId":"ticket-b","orderId":"order-1","deliveryId":"delivery-1","status":"DELIVERED"}',
      'order.updated:{"orderId":"order-1","status":"DELIVERED"}',
    ]);
  });

  it('no-op nao emite nada', () => {
    const h = cenario();
    const vazio: PhysicalEffectsOutcome = {
      tenantId: TENANT,
      branchId: BRANCH,
      deliveryId: DELIVERY,
      orderId: 'order-1',
      runId: null,
      physicalDeliveredAt: PORTA,
      source: 'OPERATOR_SETTLE',
      actor: MOTOBOY,
      authority: 'ROUTE_OWNS_CONCLUSION',
      skipped: null,
      concludedTickets: [],
      concludedItemIds: [],
      orderStatus: OrderStatus.DELIVERED,
      orderStatusChange: null,
      consumedItemIds: [],
      stockChanges: [],
      pending: null,
      alert: null,
      alertResolved: false,
    };
    h.core.announce(vazio);
    h.core.announce(null);
    expect(h.prisma.deferAfterCommit).not.toHaveBeenCalled();
  });

  it('a pendencia avisa pelo servico de alertas, depois do commit', async () => {
    const h = cenario({
      shortages: [
        {
          ingredientId: 'carne',
          ingredientName: 'Carne',
          required: '1',
          available: '0',
        },
      ],
    });
    const outcome = await h.aplicar();
    h.core.announce(outcome);
    expect(h.alerts.publishUpsert).not.toHaveBeenCalled();
    for (const operation of h.adiados) operation();
    expect(h.alerts.publishUpsert).toHaveBeenCalledTimes(1);
  });

  it('a trilha de estoque usa o ator do fato e a entrega como referencia', async () => {
    const h = cenario();
    const outcome = await h.aplicar();
    await h.core.recordStockAudit(outcome);
    expect(h.stock.auditConsumption).toHaveBeenCalledWith(
      MOTOBOY,
      outcome.stockChanges,
      { deliveryId: DELIVERY, scope: 'delivery' },
    );
  });
});

describe('o toque desfeito (R1): retractWithin', () => {
  function retract(options: { orderStatus?: OrderStatus; origin?: Origem }) {
    const eventos: Array<{ eventType: string; payload: unknown }> = [];
    const tx = {
      order: {
        findFirst: jest.fn().mockResolvedValue({
          status: options.orderStatus ?? OrderStatus.DELIVERED,
          origin: options.origin ?? 'PUBLIC_LINK',
          channel: 'DELIVERY',
        }),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      kitchenTicket: {
        findMany: jest
          .fn()
          .mockResolvedValue([
            { id: 'ticket-k', kitchenStation: { type: 'KITCHEN' } },
          ]),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      orderItem: {
        findMany: jest
          .fn()
          .mockResolvedValue([{ id: 'item-1', stockConsumedAt: PORTA }]),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
    };
    const domainEvents = {
      appendWithin: jest.fn(
        (_tx: unknown, event: { eventType: string; payload: unknown }) => {
          eventos.push({ eventType: event.eventType, payload: event.payload });
          return Promise.resolve(null);
        },
      ),
    };
    const alerts = {
      resolveByReference: jest.fn().mockResolvedValue(1),
    };
    const core = new DeliveryPhysicalCompletion(
      { deferAfterCommit: jest.fn() } as never,
      domainEvents as never,
      { emitToBranch: jest.fn() } as never,
      undefined,
      alerts as never,
    );
    const run = () =>
      core.retractWithin(tx as never, {
        tenantId: TENANT,
        branchId: BRANCH,
        deliveryId: DELIVERY,
        orderId: 'order-1',
        physicalDeliveredAt: PORTA,
        actor: {
          kind: 'USER',
          sub: 'gerente-1',
          tenantId: TENANT,
          branchId: BRANCH,
        },
        reason: 'UNASSIGN',
      });
    return { tx, eventos, alerts, run };
  }

  it('volta para PRONTO so o que tem a hora EXATA do fato, e o estoque FICA', async () => {
    const h = retract({});
    const outcome = await h.run();

    // So linhas com a hora fisica exata do fato.
    expect(h.tx.kitchenTicket.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ deliveredAt: PORTA }) as unknown,
      }),
    );
    expect(h.tx.orderItem.updateMany).toHaveBeenCalledWith({
      where: {
        id: { in: ['item-1'] },
        tenantId: TENANT,
        branchId: BRANCH,
        status: OrderItemStatus.DELIVERED,
        deliveredAt: PORTA,
      },
      // `stockConsumedAt` NAO e tocado: a baixa fica.
      data: { status: OrderItemStatus.READY, deliveredAt: null },
    });
    expect(outcome).toMatchObject({
      revertedItemIds: ['item-1'],
      revertedTickets: [{ id: 'ticket-k', scope: 'kitchen' }],
      orderStatusChange: {
        from: OrderStatus.DELIVERED,
        to: OrderStatus.READY,
      },
      keptConsumedItemIds: ['item-1'],
      alertResolved: true,
    });
    expect(h.eventos.map((evento) => evento.eventType)).toEqual([
      'order.item.ready',
      'order.status.changed',
      'delivery.physical_fact.retracted',
    ]);
  });

  it('pedido de outra origem nao e tocado', async () => {
    const h = retract({ origin: 'IFOOD' });
    await expect(h.run()).resolves.toBeNull();
    expect(h.tx.kitchenTicket.findMany).not.toHaveBeenCalled();
    expect(h.eventos).toEqual([]);
  });
});

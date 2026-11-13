import { OrderStatus } from '@prisma/client';
import {
  loadListConsumerCancellations,
  loadPendingConsumerCancellationOrderIds,
} from './order-list-consumer-cancellation';
import { OrdersService } from './orders.service';

/**
 * O CANCELAMENTO DO CLIENTE NA LISTA (Onda 2, S4), sem banco: o estado vem da
 * MESMA funcao da logistica, a pagina custa um numero FIXO de consultas, e a
 * linha do tempo nunca sai na resposta. A prova com Postgres (o `@>` no jsonb)
 * esta em `orders-queue-view.integration.spec.ts`.
 */

const scope = { tenantId: 'tenant-1', branchId: 'branch-1' };
const NOW = new Date('2026-11-12T23:00:00.000Z');

function request(at: string, expiresAt?: string) {
  return {
    fullCode: 'CONSUMER_CANCELLATION_REQUESTED',
    at,
    metadata: {
      CANCEL_REASON: 'Demorou',
      ...(expiresAt ? { expiresAt } : {}),
    },
  };
}

function link(orderId: string, events: unknown[], externalStatus = 'CFM') {
  return {
    orderId,
    connectionId: 'conn-1',
    externalId: `ext-${orderId}`,
    externalStatus,
    logisticsEvents: events,
  };
}

/** Um no do `where` (so o que as provas leem). */
type WhereNode = {
  orderId?: unknown;
  AND?: WhereNode[];
  OR?: WhereNode[];
  NOT?: WhereNode;
  [key: string]: unknown;
};

/** O 1o argumento da chamada `call` de um jest.fn, tipado (`mock.calls` e any). */
function whereOf(mock: jest.Mock, call = 0): WhereNode {
  return (mock.mock.calls as unknown as Array<[{ where: WhereNode }]>)[call][0]
    .where;
}

function fakePrisma(links: unknown[], commands: unknown[] = []) {
  return {
    channelOrderLink: { findMany: jest.fn().mockResolvedValue(links) },
    providerCommandJournal: { findMany: jest.fn().mockResolvedValue(commands) },
  };
}

describe('cancelamento do cliente na lista', () => {
  it('pendente, decidido, vencido e sem pedido: o estado da logistica', async () => {
    const prisma = fakePrisma(
      [
        link('pendente', [
          { fullCode: 'PLACED', at: '2026-11-12T22:40:00.000Z' },
          request('2026-11-12T22:55:00.000Z', '2026-11-12T23:05:00.000Z'),
        ]),
        link('decidido', [request('2026-11-12T22:50:00.000Z')]),
        link('vencido', [
          request('2026-11-12T22:40:00.000Z', '2026-11-12T22:45:00.000Z'),
        ]),
        link('aceito-pelo-parceiro', [
          request('2026-11-12T22:40:00.000Z'),
          {
            fullCode: 'CONSUMER_CANCELLATION_ACCEPTED',
            at: '2026-11-12T22:41:00.000Z',
          },
        ]),
      ],
      [
        {
          id: 'cmd-1',
          connectionId: 'conn-1',
          externalId: 'ext-decidido',
          type: 'DENY_CONSUMER_CANCELLATION',
          status: 'SUCCEEDED',
          createdAt: new Date('2026-11-12T22:51:00.000Z'),
          lastError: null,
          abandonReason: null,
        },
      ],
    );

    const result = await loadListConsumerCancellations(
      prisma,
      scope,
      ['pendente', 'decidido', 'vencido', 'aceito-pelo-parceiro', 'sem-pedido'],
      NOW,
    );

    expect(result.get('pendente')).toEqual({
      state: 'PENDING',
      pending: true,
      requestedAt: '2026-11-12T22:55:00.000Z',
      expiresAt: '2026-11-12T23:05:00.000Z',
    });
    expect(result.get('decidido')).toMatchObject({
      state: 'DECISION_SENT',
      pending: false,
    });
    expect(result.get('vencido')).toMatchObject({
      state: 'EXPIRED',
      pending: false,
      expiresAt: '2026-11-12T22:45:00.000Z',
    });
    expect(result.get('aceito-pelo-parceiro')).toMatchObject({
      state: 'ACCEPTED',
      pending: false,
    });
    expect(result.has('sem-pedido')).toBe(false);
  });

  it('a pagina custa no maximo duas consultas, escopadas, qualquer que seja o tamanho', async () => {
    const ids = Array.from({ length: 30 }, (_, index) => `pedido-${index}`);
    const links = ids
      .slice(0, 7)
      .map((id) => link(id, [request('2026-11-12T22:55:00.000Z')]));
    const prisma = fakePrisma(links);

    const result = await loadListConsumerCancellations(prisma, scope, ids, NOW);

    expect(result.size).toBe(7);
    expect(prisma.channelOrderLink.findMany).toHaveBeenCalledTimes(1);
    expect(prisma.providerCommandJournal.findMany).toHaveBeenCalledTimes(1);
    const linkWhere = whereOf(prisma.channelOrderLink.findMany);
    expect(linkWhere).toMatchObject({
      ...scope,
      orderId: { in: ids },
      logisticsEvents: {
        array_contains: [{ fullCode: 'CONSUMER_CANCELLATION_REQUESTED' }],
      },
    });
    const journalWhere = whereOf(prisma.providerCommandJournal.findMany);
    expect(journalWhere).toMatchObject(scope);
    expect(journalWhere.OR).toHaveLength(7);
  });

  it('sem vinculo com pedido do cliente: uma consulta; sem pedido de canal: nenhuma', async () => {
    const vazio = fakePrisma([]);
    await loadListConsumerCancellations(vazio, scope, ['a'], NOW);
    expect(vazio.channelOrderLink.findMany).toHaveBeenCalledTimes(1);
    expect(vazio.providerCommandJournal.findMany).not.toHaveBeenCalled();

    const nada = fakePrisma([]);
    await loadListConsumerCancellations(nada, scope, [], NOW);
    expect(nada.channelOrderLink.findMany).not.toHaveBeenCalled();
  });
});

describe('OrdersService.findAll anota channelLink.consumerCancellation', () => {
  it('pedido de canal ganha o campo (ou null), pedido da casa segue igual, e a linha do tempo nao sai', async () => {
    const channelLink = (externalId: string) => ({
      orderTiming: 'IMMEDIATE',
      scheduledTo: null,
      preparationStartAt: null,
      partnerCreatedAt: null,
      externalStatus: 'CFM',
      connectionId: 'conn-1',
      externalId,
    });
    const rows = [
      {
        id: 'ifood-1',
        status: OrderStatus.IN_PREPARATION,
        channelLink: channelLink('ext-ifood-1'),
      },
      {
        id: 'ifood-2',
        status: OrderStatus.SENT,
        channelLink: channelLink('ext-ifood-2'),
      },
      { id: 'casa-1', status: OrderStatus.SENT, channelLink: null },
    ];
    const linkFindMany = jest.fn().mockResolvedValue([
      {
        orderId: 'ifood-1',
        connectionId: 'conn-1',
        externalId: 'ext-ifood-1',
        externalStatus: 'CFM',
        logisticsEvents: [
          request(
            new Date(Date.now() - 60_000).toISOString(),
            new Date(Date.now() + 240_000).toISOString(),
          ),
        ],
      },
    ]);
    const prisma = {
      order: {
        findMany: jest.fn().mockResolvedValue(rows),
        count: jest.fn().mockResolvedValue(3),
      },
      channelOrderLink: { findMany: linkFindMany },
      providerCommandJournal: { findMany: jest.fn().mockResolvedValue([]) },
      $transaction: jest
        .fn()
        .mockImplementation((operations: Array<Promise<unknown>>) =>
          Promise.all(operations),
        ),
    };
    const service = new OrdersService(
      prisma as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );

    const result = await service.findAll(
      { sub: 'u', tenantId: 'tenant-1', branchId: 'branch-1' } as never,
      {} as never,
    );

    // So os pedidos COM vinculo vao a consulta.
    expect(whereOf(linkFindMany).orderId).toEqual({
      in: ['ifood-1', 'ifood-2'],
    });
    const [first, second, third] = result.data as Array<{
      channelLink: Record<string, unknown> | null;
    }>;
    expect(first.channelLink?.consumerCancellation).toMatchObject({
      state: 'PENDING',
      pending: true,
    });
    expect(second.channelLink?.consumerCancellation).toBeNull();
    expect(third.channelLink).toBeNull();
    expect(JSON.stringify(result)).not.toContain('logisticsEvents');
    expect(JSON.stringify(result)).not.toContain('CONSUMER_CANCELLATION');
    // Ordem e total intactos.
    expect(result.data.map((row) => (row as { id: string }).id)).toEqual([
      'ifood-1',
      'ifood-2',
      'casa-1',
    ]);
    expect(result.total).toBe(3);
  });
});

describe('cancelamento do cliente pendente leva o pedido para view=open (B)', () => {
  const pendingLink = (orderId: string) =>
    link(orderId, [
      request(
        new Date(Date.now() - 60_000).toISOString(),
        new Date(Date.now() + 240_000).toISOString(),
      ),
    ]);

  it('so os pendentes do periodo, escopados, em qualquer status', async () => {
    const since = new Date('2026-11-12T03:00:00.000Z');
    const prisma = fakePrisma(
      [pendingLink('entregue-1'), pendingLink('decidido-1')],
      [
        {
          id: 'cmd-1',
          connectionId: 'conn-1',
          externalId: 'ext-decidido-1',
          type: 'ACCEPT_CONSUMER_CANCELLATION',
          status: 'PENDING',
          createdAt: new Date(),
          lastError: null,
          abandonReason: null,
        },
      ],
    );

    const ids = await loadPendingConsumerCancellationOrderIds(
      prisma,
      scope,
      since,
    );

    expect(ids).toEqual(['entregue-1']);
    expect(prisma.channelOrderLink.findMany).toHaveBeenCalledTimes(1);
    expect(prisma.providerCommandJournal.findMany).toHaveBeenCalledTimes(1);
    expect(whereOf(prisma.channelOrderLink.findMany)).toMatchObject({
      ...scope,
      orderId: { not: null },
      order: { is: { ...scope, createdAt: { gte: since } } },
      logisticsEvents: {
        array_contains: [{ fullCode: 'CONSUMER_CANCELLATION_REQUESTED' }],
      },
    });
  });

  it.each([
    ['open', (where: WhereNode) => where.OR],
    ['done', (where: WhereNode) => where.NOT?.OR],
  ] as const)(
    'view=%s: o pedido pendente entra no ramo de open (e sai de done)',
    async (view, branchesOf) => {
      const findMany = jest.fn().mockResolvedValue([]);
      const prisma = {
        order: { findMany, count: jest.fn().mockResolvedValue(0) },
        providerCommandJournal: { findMany: jest.fn().mockResolvedValue([]) },
        channelOrderLink: {
          findMany: jest.fn().mockResolvedValue([pendingLink('entregue-1')]),
        },
        $transaction: jest
          .fn()
          .mockImplementation((operations: Array<Promise<unknown>>) =>
            Promise.all(operations),
          ),
      };
      const service = new OrdersService(
        prisma as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
      );

      await service.findAll(
        { sub: 'u', tenantId: 'tenant-1', branchId: 'branch-1' } as never,
        { view, from: '2026-11-12T03:00:00.000Z' } as never,
      );

      const and = whereOf(findMany).AND ?? [];
      const recorte = and[and.length - 1];
      expect(branchesOf(recorte)).toContainEqual({
        id: { in: ['entregue-1'] },
      });
    },
  );
});

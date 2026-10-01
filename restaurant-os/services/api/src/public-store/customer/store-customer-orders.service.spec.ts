import type { ConfigService } from '@nestjs/config';
import {
  DeliveryStatus,
  OrderChannel,
  OrderStatus,
  PublicOrderTicketStatus,
} from '@prisma/client';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { PrismaService } from '../../database/prisma.service';
import { derivedTrackingToken } from '../public-order.service';
import {
  itemsTextOf,
  ME_ORDERS_LIMIT,
  StoreCustomerOrdersService,
} from './store-customer-orders.service';

const SECRET = 'segredo-do-token-da-loja';
const config = {
  get: jest.fn((key: string, fallback?: unknown) => {
    if (key === 'PUBLIC_STORE_TOKEN_SECRET') return SECRET;
    if (key === 'NODE_ENV') return 'test';
    return fallback;
  }),
} as unknown as ConfigService;

const NOW = new Date('2026-09-29T12:00:00.000Z');

function ticket(overrides: Record<string, unknown>) {
  const id = String(overrides.id);
  return {
    id,
    branchId: 'branch-1',
    status: PublicOrderTicketStatus.PENDING_REVIEW,
    channel: OrderChannel.TAKEAWAY,
    totalCents: 4_580,
    createdAt: NOW,
    reviewedAt: null,
    rejectReason: null,
    orderId: null,
    customerPhone: '98988770142',
    itemsSnapshot: [
      { name: 'Pizza calabresa', quantity: 2 },
      { name: 'Refri 2L', quantity: 1, note: 'sem gelo' },
    ],
    trackingTokenHash: derivedTrackingToken(id, SECRET).hash,
    releasedToStoreAt: NOW,
    scheduledFor: null,
    tableId: null,
    ...overrides,
  };
}

describe('StoreCustomerOrdersService.listForAccount (S-09)', () => {
  const tickets = [
    ticket({
      id: 'ticket-entrega',
      branchId: 'branch-1',
      status: PublicOrderTicketStatus.ACCEPTED,
      channel: OrderChannel.DELIVERY,
      orderId: 'order-1',
      createdAt: new Date(NOW.getTime() + 1_000),
    }),
    ticket({ id: 'ticket-retirada', branchId: 'branch-2' }),
    ticket({
      id: 'ticket-mesa',
      branchId: 'branch-2',
      channel: OrderChannel.DINE_IN,
      tableId: 'mesa-7',
      createdAt: new Date(NOW.getTime() - 1_000),
    }),
  ];

  function fakePrisma() {
    const publicOrderTicket = {
      findMany: jest.fn().mockResolvedValue(tickets),
    };
    const branch = {
      findFirst: jest.fn((args: { where: { id: string } }) =>
        Promise.resolve(
          args.where.id === 'branch-1'
            ? { name: 'Centro', publicStoreLabel: 'Loja Centro' }
            : { name: 'Norte', publicStoreLabel: null },
        ),
      ),
    };
    const branchStorefrontSlug = {
      findFirst: jest.fn((args: { where: { branchId: string } }) =>
        Promise.resolve(
          args.where.branchId === 'branch-1' ? { slug: 'loja-centro' } : null,
        ),
      ),
    };
    const order = {
      findMany: jest
        .fn()
        .mockResolvedValue([
          { id: 'order-1', status: OrderStatus.READY, code: '2534' },
        ]),
    };
    const deliveryOrder = {
      findMany: jest
        .fn()
        .mockResolvedValue([
          { orderId: 'order-1', status: DeliveryStatus.DISPATCHED },
        ]),
    };
    const storeOrderReview = {
      findMany: jest.fn((args: { where: { branchId: string } }) =>
        Promise.resolve(
          args.where.branchId === 'branch-1'
            ? [{ ticketId: 'ticket-entrega', rating: 5 }]
            : [],
        ),
      ),
    };
    return {
      prisma: {
        publicOrderTicket,
        branch,
        branchStorefrontSlug,
        order,
        deliveryOrder,
        storeOrderReview,
      } as unknown as PrismaService,
      publicOrderTicket,
      order,
      deliveryOrder,
      storeOrderReview,
      branch,
    };
  }

  it('le os tickets pelo VINCULO da conta (nunca por telefone), no maximo 20, mais novos primeiro', async () => {
    const { prisma, publicOrderTicket } = fakePrisma();
    const service = new StoreCustomerOrdersService(prisma, config);
    const out = await service.listForAccount({
      tenantId: 'tenant-a',
      accountId: 'conta-1',
    });
    expect(publicOrderTicket.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { tenantId: 'tenant-a', storeCustomerAccountId: 'conta-1' },
        take: ME_ORDERS_LIMIT,
        orderBy: { createdAt: 'desc' },
      }),
    );
    expect(out.map((o) => o.displayCode)).toEqual(['2534', null, null]);
  });

  it('projeta o formato do plano §3.2 com a jornada traduzida, o token derivado e o telefone MASCARADO', async () => {
    const { prisma } = fakePrisma();
    const service = new StoreCustomerOrdersService(prisma, config);
    const [entrega, retirada, mesa] = await service.listForAccount({
      tenantId: 'tenant-a',
      accountId: 'conta-1',
    });

    expect(entrega).toEqual({
      trackingToken: derivedTrackingToken('ticket-entrega', SECRET).token,
      branchSlug: 'loja-centro',
      branchLabel: 'Loja Centro',
      displayCode: '2534',
      placedAt: new Date(NOW.getTime() + 1_000).toISOString(),
      totalCents: 4_580,
      fulfillment: 'DELIVERY',
      serviceMode: null,
      itemsText: '2x Pizza calabresa, 1x Refri 2L',
      lines: null,
      journeyStep: 'SAIU_PARA_ENTREGA',
      rating: 5,
      // O ticket guardou `98988770142` (sem +55): normalizado e mascarado.
      phoneMasked: '+55 98 •••••-0142',
    });
    expect(retirada).toMatchObject({
      branchSlug: null,
      branchLabel: 'Norte',
      fulfillment: 'PICKUP',
      serviceMode: null,
      journeyStep: 'PENDING_REVIEW',
      rating: null,
    });
    expect(mesa).toMatchObject({ fulfillment: 'TABLE', serviceMode: 'TABLE' });
    // Nunca o telefone cru, nem a nota do item.
    const json = JSON.stringify([entrega, retirada, mesa]);
    expect(json).not.toContain('98988770142');
    expect(json).not.toContain('sem gelo');
  });

  it('as consultas complementares sao POR FILIAL, com tenantId + branchId literais', async () => {
    const { prisma, order, deliveryOrder, storeOrderReview, branch } =
      fakePrisma();
    await new StoreCustomerOrdersService(prisma, config).listForAccount({
      tenantId: 'tenant-a',
      accountId: 'conta-1',
    });
    expect(order.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          tenantId: 'tenant-a',
          branchId: 'branch-1',
          id: { in: ['order-1'] },
        },
      }),
    );
    expect(deliveryOrder.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          tenantId: 'tenant-a',
          branchId: 'branch-1',
          orderId: { in: ['order-1'] },
        },
      }),
    );
    // A filial 2 nao tem pedido interno: nem `order` nem `deliveryOrder` sao
    // consultados para ela (o `in: []` nao vai ao banco).
    expect(order.findMany).toHaveBeenCalledTimes(1);
    expect(storeOrderReview.findMany).toHaveBeenCalledTimes(2);
    expect(branch.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { tenantId: 'tenant-a', id: 'branch-2' },
      }),
    );
  });

  it('conta sem pedidos devolve lista vazia sem consultar filial nenhuma', async () => {
    const { prisma, publicOrderTicket, branch } = fakePrisma();
    publicOrderTicket.findMany.mockResolvedValue([]);
    await expect(
      new StoreCustomerOrdersService(prisma, config).listForAccount({
        tenantId: 'tenant-a',
        accountId: 'conta-1',
      }),
    ).resolves.toEqual([]);
    expect(branch.findFirst).not.toHaveBeenCalled();
  });
});

describe('itemsTextOf', () => {
  it('resume as linhas sem a nota e corta em 120 caracteres', () => {
    expect(itemsTextOf([{ name: 'A', quantity: 2 }, { name: 'B' }])).toBe(
      '2x A, 1x B',
    );
    expect(itemsTextOf('lixo')).toBe('');
    expect(itemsTextOf([{ quantity: 3 }, null, { name: '  ' }])).toBe('');
    const longo = itemsTextOf(
      Array.from({ length: 30 }, (_, i) => ({
        name: `Item numero ${i}`,
        quantity: 1,
      })),
    );
    expect(longo.length).toBeLessThanOrEqual(120);
    expect(longo.endsWith('…')).toBe(true);
  });
});

describe('S-09 no codigo', () => {
  it('o servico de "meus pedidos" nao tem customerPhone em nenhum where', () => {
    const source = readFileSync(
      resolve(__dirname, 'store-customer-orders.service.ts'),
      'utf8',
    );
    for (const block of source.match(/where:\s*\{[^}]*\}/gs) ?? []) {
      expect(block).not.toMatch(/customerPhone\s*:/);
    }
    expect(source).toContain('storeCustomerAccountId: input.accountId');
  });
});

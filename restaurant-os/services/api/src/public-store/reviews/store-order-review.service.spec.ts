import { NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import {
  DeliveryStatus,
  OrderChannel,
  OrderStatus,
  Prisma,
  PublicOrderTicketStatus,
} from '@prisma/client';
import type { PrismaService } from '../../database/prisma.service';
import {
  REVIEW_COMMENT_RETENTION_DAYS,
  REVIEW_HOURLY_CAP_PER_BRANCH,
  StoreOrderReviewService,
} from './store-order-review.service';

/**
 * O que estes testes protegem (plano §8 B12 / S-14): a avaliacao so nasce no
 * ENTREGUE e dentro da janela; e uma por pedido (idempotente, inclusive sob
 * corrida); o agregado da loja e materializado na MESMA transacao; a filial
 * com avaliacoes desligadas responde 404 uniforme; o comentario e redigido aos
 * 365 dias sem tocar o agregado.
 */

const AGORA = new Date('2026-10-05T18:00:00.000Z');
const ENTREGUE_EM = new Date('2026-10-04T20:00:00.000Z');
const STORE = { tenantId: 'tenant-a', branchId: 'branch-1' };
const HASH = 'a'.repeat(64);

type Scope = { tenantId: string; branchId: string };

type SettingsRow = Scope & {
  publicReviewsEnabled: boolean;
  publicReviewWindowDays: number;
  publicRatingSum: number;
  publicRatingCount: number;
};

type TicketRow = {
  id: string;
  status: PublicOrderTicketStatus;
  channel: OrderChannel;
  totalCents: number;
  createdAt: Date;
  reviewedAt: Date | null;
  updatedAt: Date;
  orderId: string | null;
  customerPhone: string | null;
  storeCustomerAccountId: string | null;
};

type OrderRow = { status: OrderStatus; updatedAt: Date };

type DeliveryRow = {
  status: DeliveryStatus;
  deliveredAt: Date | null;
  promisedAt: Date | null;
  promisedDeadlineAt: Date | null;
};

/** O que `tx.storeOrderReview.create` recebe em `data` no servico real. */
type ReviewCreateData = Scope & {
  ticketId: string;
  accountId: string | null;
  rating: number;
  tags: string[];
  comment: string | null;
  createdAt: Date;
};

type ReviewRow = Scope & {
  id: string;
  ticketId: string;
  accountId?: string | null;
  rating: number;
  tags: string[];
  comment: string | null;
  commentRedactedAt?: Date | null;
  createdAt: Date;
};

type ReviewCountArgs = { where: Scope & { createdAt: { gte: Date } } };
type ReviewCreateArgs = { data: ReviewCreateData };
type RatingUpdateArgs = {
  data: {
    publicRatingSum: { increment: number };
    publicRatingCount: { increment: number };
  };
};
type TicketFindArgs = { where: { trackingTokenHash: string } };
type ReviewFindArgs = { where: { ticketId: string } };
type ReviewGroupByArgs = { where: { createdAt: { lt: Date } } };
type ReviewRedactArgs = {
  where: Scope & { createdAt: { lt: Date } };
  data: { comment: null; commentRedactedAt: Date };
};

function p2002() {
  return new Prisma.PrismaClientKnownRequestError('Unique', {
    code: 'P2002',
    clientVersion: 'test',
  });
}

function buildWorld(seed: {
  settings?: Partial<SettingsRow> | null;
  ticket?: Partial<TicketRow> | null;
  order?: Partial<OrderRow> | null;
  delivery?: DeliveryRow | null;
  reviews?: ReviewRow[];
  raceOnCreate?: boolean;
  bonusPoints?: number;
}) {
  const settings: SettingsRow | null =
    seed.settings === null
      ? null
      : {
          tenantId: STORE.tenantId,
          branchId: STORE.branchId,
          publicReviewsEnabled: true,
          publicReviewWindowDays: 7,
          publicRatingSum: 0,
          publicRatingCount: 0,
          ...seed.settings,
        };
  const reviews: ReviewRow[] = [...(seed.reviews ?? [])];
  const tx = {
    storeOrderReview: {
      count: jest.fn((args: ReviewCountArgs) =>
        Promise.resolve(
          reviews.filter(
            (r) =>
              r.tenantId === args.where.tenantId &&
              r.branchId === args.where.branchId &&
              r.createdAt >= args.where.createdAt.gte,
          ).length,
        ),
      ),
      create: jest.fn((args: ReviewCreateArgs) => {
        if (seed.raceOnCreate) {
          reviews.push({
            id: 'rev-vencedora',
            ...args.data,
            rating: 3,
            tags: ['RAPIDEZ'],
          });
          return Promise.reject(p2002());
        }
        if (reviews.some((r) => r.ticketId === args.data.ticketId))
          return Promise.reject(p2002());
        const row: ReviewRow = {
          id: `rev-${reviews.length + 1}`,
          ...args.data,
        };
        reviews.push(row);
        return Promise.resolve({
          id: row.id,
          rating: row.rating,
          tags: row.tags,
        });
      }),
    },
    branchSettings: {
      updateMany: jest.fn((args: RatingUpdateArgs) => {
        if (!settings) return Promise.resolve({ count: 0 });
        settings.publicRatingSum += args.data.publicRatingSum.increment;
        settings.publicRatingCount += args.data.publicRatingCount.increment;
        return Promise.resolve({ count: 1 });
      }),
    },
  };
  const prisma = {
    branchSettings: {
      findFirst: jest.fn(() => Promise.resolve(settings)),
      updateMany: tx.branchSettings.updateMany,
    },
    publicOrderTicket: {
      findFirst: jest.fn((args: TicketFindArgs) =>
        Promise.resolve<TicketRow | null>(
          seed.ticket === null || args.where.trackingTokenHash !== HASH
            ? null
            : {
                id: 'tk-1',
                status: PublicOrderTicketStatus.ACCEPTED,
                channel: OrderChannel.TAKEAWAY,
                totalCents: 4_580,
                createdAt: new Date('2026-10-04T19:00:00.000Z'),
                reviewedAt: new Date('2026-10-04T19:05:00.000Z'),
                updatedAt: ENTREGUE_EM,
                orderId: 'ord-1',
                customerPhone: '11987654321',
                storeCustomerAccountId: 'acc-1',
                ...seed.ticket,
              },
        ),
      ),
    },
    order: {
      findFirst: jest.fn(() =>
        Promise.resolve<OrderRow | null>(
          seed.order === null
            ? null
            : {
                status: OrderStatus.DELIVERED,
                updatedAt: ENTREGUE_EM,
                ...seed.order,
              },
        ),
      ),
    },
    deliveryOrder: {
      findFirst: jest.fn(() => Promise.resolve(seed.delivery ?? null)),
    },
    storeOrderReview: {
      findFirst: jest.fn((args: ReviewFindArgs) => {
        const hit = reviews.find((r) => r.ticketId === args.where.ticketId);
        return Promise.resolve(
          hit
            ? {
                id: hit.id,
                accountId: hit.accountId ?? null,
                rating: hit.rating,
                tags: hit.tags,
              }
            : null,
        );
      }),
      groupBy: jest.fn((args: ReviewGroupByArgs) => {
        const hit = reviews.filter(
          (r) =>
            r.comment != null &&
            r.commentRedactedAt == null &&
            r.createdAt < args.where.createdAt.lt,
        );
        const scopes = new Map<string, Scope>();
        for (const r of hit)
          scopes.set(`${r.tenantId}::${r.branchId}`, {
            tenantId: r.tenantId,
            branchId: r.branchId,
          });
        return Promise.resolve([...scopes.values()]);
      }),
      updateMany: jest.fn((args: ReviewRedactArgs) => {
        const hit = reviews.filter(
          (r) =>
            r.tenantId === args.where.tenantId &&
            r.branchId === args.where.branchId &&
            r.comment != null &&
            r.commentRedactedAt == null &&
            r.createdAt < args.where.createdAt.lt,
        );
        for (const r of hit) {
          r.comment = args.data.comment;
          r.commentRedactedAt = args.data.commentRedactedAt;
        }
        return Promise.resolve({ count: hit.length });
      }),
      count: tx.storeOrderReview.count,
    },
    loyaltyLedgerEntry: {
      findFirst: jest.fn(() =>
        Promise.resolve(
          seed.bonusPoints ? { deltaPoints: seed.bonusPoints } : null,
        ),
      ),
    },
    $transaction: jest.fn(async (cb: (t: typeof tx) => Promise<unknown>) => {
      const before = reviews.length;
      const sum = settings?.publicRatingSum;
      const count = settings?.publicRatingCount;
      try {
        return await cb(tx);
      } catch (error) {
        // The race fixture's winner belongs to a different committed TX.
        if (!seed.raceOnCreate) reviews.splice(before);
        if (settings) {
          settings.publicRatingSum = sum ?? 0;
          settings.publicRatingCount = count ?? 0;
        }
        throw error;
      }
    }),
  };
  return {
    prisma: prisma as unknown as PrismaService,
    settings,
    reviews,
    mocks: prisma,
    tx,
  };
}

const dto = {
  rating: 5,
  tags: ['SABOR', 'RAPIDEZ', 'SABOR'],
  comment: '  Chegou quentinho <b>!</b> ',
};

describe('StoreOrderReviewService.eligibility (read only)', () => {
  it('uses the same inclusive delivery window as submit', async () => {
    const world = buildWorld({ settings: { publicReviewWindowDays: 3 } });
    const svc = new StoreOrderReviewService(world.prisma);
    const last = new Date(ENTREGUE_EM.getTime() + 3 * 86_400_000);
    await expect(svc.eligibility(STORE, HASH, last)).resolves.toEqual({
      canReview: true,
      review: null,
    });
    await expect(
      svc.eligibility(STORE, HASH, new Date(last.getTime() + 1)),
    ).resolves.toEqual({ canReview: false, review: null });
    await expect(
      svc.submit(STORE, HASH, dto, new Date(last.getTime() + 1)),
    ).rejects.toMatchObject({ response: { code: 'REVIEW_WINDOW_CLOSED' } });
    expect(world.mocks.$transaction).not.toHaveBeenCalled();
    expect(world.tx.storeOrderReview.create).not.toHaveBeenCalled();
  });

  it('pickup READY is not delivered and cannot be reviewed', async () => {
    const world = buildWorld({ order: { status: OrderStatus.READY } });
    const svc = new StoreOrderReviewService(world.prisma);
    await expect(svc.eligibility(STORE, HASH, AGORA)).resolves.toEqual({
      canReview: false,
      review: null,
    });
    await expect(svc.submit(STORE, HASH, dto, AGORA)).rejects.toMatchObject({
      response: { code: 'REVIEW_NOT_TERMINAL' },
    });
  });

  it('delivery uses deliveredAt before a later order.updatedAt', async () => {
    const world = buildWorld({
      ticket: { channel: OrderChannel.DELIVERY },
      settings: { publicReviewWindowDays: 1 },
      order: { updatedAt: AGORA },
      delivery: {
        status: DeliveryStatus.DELIVERED,
        deliveredAt: new Date(AGORA.getTime() - 2 * 86_400_000),
        promisedAt: null,
        promisedDeadlineAt: null,
      },
    });
    await expect(
      new StoreOrderReviewService(world.prisma).eligibility(STORE, HASH, AGORA),
    ).resolves.toEqual({ canReview: false, review: null });
  });

  it.each([null, { publicReviewsEnabled: false }])(
    'disabled or absent settings are uniform 404 (%p)',
    async (settings) => {
      const world = buildWorld({ settings });
      await expect(
        new StoreOrderReviewService(world.prisma).eligibility(
          STORE,
          HASH,
          AGORA,
        ),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(world.mocks.publicOrderTicket.findFirst).not.toHaveBeenCalled();
    },
  );

  it('missing/rotated token hash is uniform 404 and never writes', async () => {
    const world = buildWorld({ ticket: null });
    await expect(
      new StoreOrderReviewService(world.prisma).eligibility(STORE, HASH, AGORA),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(world.mocks.publicOrderTicket.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          tenantId: STORE.tenantId,
          branchId: STORE.branchId,
          trackingTokenHash: HASH,
        },
      }),
    );
    expect(world.mocks.$transaction).not.toHaveBeenCalled();
  });

  it('legacy read projects only rating; opt-in receipt exposes only the committed review bonus', async () => {
    const world = buildWorld({
      bonusPoints: 17,
      reviews: [
        {
          ...STORE,
          id: 'review-a',
          ticketId: 'tk-1',
          rating: 4,
          tags: ['SABOR'],
          comment: 'private',
          accountId: 'private-account',
          createdAt: AGORA,
        },
      ],
    });
    const result = await new StoreOrderReviewService(world.prisma).eligibility(
      STORE,
      HASH,
      AGORA,
    );
    expect(result).toEqual({ canReview: false, review: { rating: 4 } });
    expect(world.mocks.storeOrderReview.findFirst).toHaveBeenCalledWith({
      where: { ...STORE, ticketId: 'tk-1' },
      select: { id: true, accountId: true, rating: true },
    });
    expect(world.mocks.loyaltyLedgerEntry.findFirst).not.toHaveBeenCalled();
    expect(
      await new StoreOrderReviewService(world.prisma).eligibility(
        STORE,
        HASH,
        AGORA,
        true,
      ),
    ).toEqual({
      canReview: false,
      review: { rating: 4, thanksPoints: 17 },
    });
    expect(world.mocks.loyaltyLedgerEntry.findFirst).toHaveBeenCalledWith({
      where: {
        ...STORE,
        accountId: 'private-account',
        ticketId: 'tk-1',
        reviewId: 'review-a',
        kind: 'EARN_REVIEW',
      },
      select: { deltaPoints: true },
    });
    const select = world.mocks.publicOrderTicket.findFirst.mock
      .calls[0][0] as unknown as { select: Record<string, unknown> };
    for (const key of [
      'customerPhone',
      'customerName',
      'storeCustomerAccountId',
      'addressSnapshot',
      'itemsSnapshot',
    ])
      expect(select.select).not.toHaveProperty(key);
    expect(world.mocks.$transaction).not.toHaveBeenCalled();
    expect(world.mocks.order.findFirst).not.toHaveBeenCalled();
  });

  it('every eligibility lookup keeps the supplied tenant and branch', async () => {
    const world = buildWorld({ ticket: { channel: OrderChannel.DELIVERY } });
    const scope = { tenantId: 'tenant-b', branchId: 'branch-b' };
    await new StoreOrderReviewService(world.prisma).eligibility(
      scope,
      HASH,
      AGORA,
    );
    for (const mock of [
      world.mocks.branchSettings.findFirst,
      world.mocks.publicOrderTicket.findFirst,
      world.mocks.storeOrderReview.findFirst,
      world.mocks.order.findFirst,
      world.mocks.deliveryOrder.findFirst,
    ]) {
      const calls = mock.mock.calls as unknown as Array<
        [{ where: typeof scope }]
      >;
      expect(calls.length).toBeGreaterThan(0);
      for (const [call] of calls) expect(call.where).toMatchObject(scope);
    }
  });
});

describe('StoreOrderReviewService.submit', () => {
  it('grava a avaliacao de um pedido ENTREGUE e materializa a nota na MESMA transacao', async () => {
    const world = buildWorld({});
    const loyalty = {
      lockReviewAccount: jest.fn(() => Promise.resolve('acc-1')),
      creditReviewBonus: jest.fn(() => Promise.resolve(20)),
    };
    const svc = new StoreOrderReviewService(world.prisma, loyalty as never);
    const recibo = await svc.submit(STORE, HASH, dto, AGORA);
    expect(recibo).toEqual({
      rating: 5,
      tags: ['SABOR', 'RAPIDEZ'],
      thanksPoints: 20,
    });
    expect(world.reviews).toHaveLength(1);
    expect(world.reviews[0]).toMatchObject({
      tenantId: STORE.tenantId,
      branchId: STORE.branchId,
      ticketId: 'tk-1',
      accountId: 'acc-1',
      rating: 5,
      tags: ['SABOR', 'RAPIDEZ'],
      comment: 'Chegou quentinho !',
    });
    expect(world.settings).toMatchObject({
      publicRatingSum: 5,
      publicRatingCount: 1,
    });
    expect(world.mocks.$transaction).toHaveBeenCalledTimes(1);
    expect(loyalty.creditReviewBonus).toHaveBeenCalledWith(
      expect.objectContaining({
        ticketId: 'tk-1',
        accountId: 'acc-1',
        customerPhone: '11987654321',
      }),
      world.tx,
    );
    expect(loyalty.lockReviewAccount.mock.invocationCallOrder[0]).toBeLessThan(
      world.tx.storeOrderReview.create.mock.invocationCallOrder[0],
    );
  });

  it('sem clube injetado, thanksPoints e 0 e a avaliacao nasce igual', async () => {
    const world = buildWorld({});
    const recibo = await new StoreOrderReviewService(world.prisma).submit(
      STORE,
      HASH,
      dto,
      AGORA,
    );
    expect(recibo.thanksPoints).toBe(0);
    expect(world.reviews).toHaveLength(1);
  });

  it('filial com avaliacoes DESLIGADAS: 404 uniforme, sem ler o ticket', async () => {
    const world = buildWorld({ settings: { publicReviewsEnabled: false } });
    await expect(
      new StoreOrderReviewService(world.prisma).submit(STORE, HASH, dto, AGORA),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(world.mocks.publicOrderTicket.findFirst).not.toHaveBeenCalled();
  });

  it('token desconhecido: o MESMO 404', async () => {
    const world = buildWorld({});
    await expect(
      new StoreOrderReviewService(world.prisma).submit(
        STORE,
        'b'.repeat(64),
        dto,
        AGORA,
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('pedido ainda nao terminal (em preparo, na rua, recusado): 409 REVIEW_NOT_TERMINAL', async () => {
    for (const cenario of [
      buildWorld({ order: { status: OrderStatus.IN_PREPARATION } }),
      buildWorld({
        ticket: { channel: OrderChannel.DELIVERY },
        order: { status: OrderStatus.READY },
        delivery: {
          status: DeliveryStatus.DISPATCHED,
          deliveredAt: null,
          promisedAt: null,
          promisedDeadlineAt: null,
        },
      }),
      buildWorld({
        ticket: { status: PublicOrderTicketStatus.REJECTED, orderId: null },
        order: null,
      }),
      buildWorld({
        ticket: {
          status: PublicOrderTicketStatus.PENDING_REVIEW,
          orderId: null,
        },
        order: null,
      }),
    ]) {
      await expect(
        new StoreOrderReviewService(cenario.prisma).submit(
          STORE,
          HASH,
          dto,
          AGORA,
        ),
      ).rejects.toMatchObject({
        response: { code: 'REVIEW_NOT_TERMINAL' },
      });
      expect(cenario.reviews).toHaveLength(0);
    }
  });

  it('fora da janela (publicReviewWindowDays): 409 REVIEW_WINDOW_CLOSED', async () => {
    const world = buildWorld({ settings: { publicReviewWindowDays: 3 } });
    const depoisDaJanela = new Date(ENTREGUE_EM.getTime() + 3 * 86_400_000 + 1);
    await expect(
      new StoreOrderReviewService(world.prisma).submit(
        STORE,
        HASH,
        dto,
        depoisDaJanela,
      ),
    ).rejects.toMatchObject({
      response: { code: 'REVIEW_WINDOW_CLOSED' },
    });
    // No limite ainda vale.
    const noLimite = new Date(ENTREGUE_EM.getTime() + 3 * 86_400_000);
    await expect(
      new StoreOrderReviewService(world.prisma).submit(
        STORE,
        HASH,
        dto,
        noLimite,
      ),
    ).resolves.toMatchObject({
      rating: 5,
    });
  });

  it('a janela da ENTREGA conta do deliveredAt da corrida', async () => {
    const entregaAntiga = new Date(AGORA.getTime() - 10 * 86_400_000);
    const world = buildWorld({
      ticket: { channel: OrderChannel.DELIVERY },
      order: { status: OrderStatus.READY, updatedAt: AGORA },
      delivery: {
        status: DeliveryStatus.DELIVERED,
        deliveredAt: entregaAntiga,
        promisedAt: null,
        promisedDeadlineAt: null,
      },
    });
    await expect(
      new StoreOrderReviewService(world.prisma).submit(STORE, HASH, dto, AGORA),
    ).rejects.toMatchObject({
      response: { code: 'REVIEW_WINDOW_CLOSED' },
    });
  });

  it('idempotente por pedido: a segunda chamada devolve a PRIMEIRA, sem segunda linha nem segundo incremento', async () => {
    const world = buildWorld({});
    const svc = new StoreOrderReviewService(world.prisma);
    await svc.submit(STORE, HASH, dto, AGORA);
    const repetida = await svc.submit(
      STORE,
      HASH,
      { rating: 1, tags: ['FRIO'] },
      AGORA,
    );
    expect(repetida).toEqual({
      rating: 5,
      tags: ['SABOR', 'RAPIDEZ'],
      thanksPoints: 0,
    });
    expect(world.reviews).toHaveLength(1);
    expect(world.settings).toMatchObject({
      publicRatingSum: 5,
      publicRatingCount: 1,
    });
  });

  it('corrida entre dois envios do mesmo link: o perdedor do unico recebe a vencedora', async () => {
    const world = buildWorld({ raceOnCreate: true });
    const recibo = await new StoreOrderReviewService(world.prisma).submit(
      STORE,
      HASH,
      dto,
      AGORA,
    );
    expect(recibo).toEqual({ rating: 3, tags: ['RAPIDEZ'], thanksPoints: 0 });
  });

  it('teto por hora por filial: 503 e nada gravado', async () => {
    const cheias = Array.from(
      { length: REVIEW_HOURLY_CAP_PER_BRANCH },
      (_, i) => ({
        id: `r-${i}`,
        tenantId: STORE.tenantId,
        branchId: STORE.branchId,
        ticketId: `outro-${i}`,
        rating: 4,
        tags: [],
        comment: null,
        createdAt: new Date(AGORA.getTime() - 60_000),
      }),
    );
    const world = buildWorld({ reviews: cheias });
    await expect(
      new StoreOrderReviewService(world.prisma).submit(STORE, HASH, dto, AGORA),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(world.reviews).toHaveLength(REVIEW_HOURLY_CAP_PER_BRANCH);
    expect(world.settings).toMatchObject({
      publicRatingSum: 0,
      publicRatingCount: 0,
    });
  });

  it('etiqueta fora do vocabulario e descartada; nota fora da escala e 400', async () => {
    const world = buildWorld({});
    const svc = new StoreOrderReviewService(world.prisma);
    const recibo = await svc.submit(
      STORE,
      HASH,
      { rating: 4, tags: ['SABOR', 'HACK', 'FRIO'] },
      AGORA,
    );
    expect(recibo.tags).toEqual(['SABOR', 'FRIO']);
    const outro = buildWorld({});
    await expect(
      new StoreOrderReviewService(outro.prisma).submit(
        STORE,
        HASH,
        { rating: 9 },
        AGORA,
      ),
    ).rejects.toMatchObject({
      status: 400,
    });
  });

  it('falha tecnica no bonus desfaz review e agregado; retry grava tudo uma vez', async () => {
    const world = buildWorld({});
    const loyalty = {
      lockReviewAccount: jest.fn(() => Promise.resolve('acc-1')),
      creditReviewBonus: jest
        .fn()
        .mockRejectedValueOnce(new Error('clube fora'))
        .mockResolvedValue(20),
    };
    const service = new StoreOrderReviewService(world.prisma, loyalty as never);
    await expect(service.submit(STORE, HASH, dto, AGORA)).rejects.toThrow(
      'clube fora',
    );
    expect(world.reviews).toHaveLength(0);
    expect(world.settings).toMatchObject({
      publicRatingSum: 0,
      publicRatingCount: 0,
    });
    expect(await service.submit(STORE, HASH, dto, AGORA)).toMatchObject({
      rating: 5,
      thanksPoints: 20,
    });
    expect(await service.submit(STORE, HASH, dto, AGORA)).toMatchObject({
      rating: 5,
      thanksPoints: 0,
    });
    expect(world.reviews).toHaveLength(1);
    expect(world.settings).toMatchObject({
      publicRatingSum: 5,
      publicRatingCount: 1,
    });
    expect(loyalty.creditReviewBonus).toHaveBeenCalledTimes(2);
  });

  it('recibo ja salvo nao recalcula bonus quando o programa muda', async () => {
    const world = buildWorld({});
    await new StoreOrderReviewService(world.prisma).submit(
      STORE,
      HASH,
      dto,
      AGORA,
    );
    const loyalty = {
      lockReviewAccount: jest.fn(),
      creditReviewBonus: jest.fn().mockResolvedValue(99),
    };
    const service = new StoreOrderReviewService(world.prisma, loyalty as never);
    expect(await service.submit(STORE, HASH, dto, AGORA)).toMatchObject({
      thanksPoints: 0,
    });
    expect(await service.eligibility(STORE, HASH, AGORA)).toEqual({
      canReview: false,
      review: { rating: 5 },
    });
    expect(loyalty.creditReviewBonus).not.toHaveBeenCalled();
    expect(loyalty.lockReviewAccount).not.toHaveBeenCalled();
  });
});

describe('StoreOrderReviewService.redactExpiredComments (o executor da retencao)', () => {
  const linha = (over: Partial<ReviewRow> & { id: string }): ReviewRow => ({
    id: over.id,
    tenantId: STORE.tenantId,
    branchId: STORE.branchId,
    ticketId: `tk-${over.id}`,
    rating: 4,
    tags: ['SABOR'],
    comment: 'o Joao foi otimo',
    commentRedactedAt: null,
    createdAt: AGORA,
    ...over,
  });

  it('redige aos 365 d, carimba commentRedactedAt, e nao toca a recente nem o agregado', async () => {
    const velha = new Date(
      AGORA.getTime() - (REVIEW_COMMENT_RETENTION_DAYS + 1) * 86_400_000,
    );
    const noLimite = new Date(
      AGORA.getTime() - REVIEW_COMMENT_RETENTION_DAYS * 86_400_000,
    );
    const world = buildWorld({
      settings: { publicRatingSum: 40, publicRatingCount: 9 },
      reviews: [
        linha({ id: 'a', createdAt: velha }),
        linha({ id: 'b', createdAt: noLimite }),
        linha({ id: 'c', createdAt: new Date(AGORA.getTime() - 86_400_000) }),
        linha({ id: 'd', createdAt: velha, comment: null }),
      ],
    });
    const svc = new StoreOrderReviewService(world.prisma);
    await expect(svc.redactExpiredComments(AGORA)).resolves.toEqual({
      branches: 1,
      redacted: 1,
      failed: 0,
    });
    const porId = Object.fromEntries(world.reviews.map((r) => [r.id, r]));
    expect(porId.a).toMatchObject({
      comment: null,
      commentRedactedAt: AGORA,
      rating: 4,
      tags: ['SABOR'],
    });
    expect(porId.b).toMatchObject({
      comment: 'o Joao foi otimo',
      commentRedactedAt: null,
    });
    expect(porId.c).toMatchObject({
      comment: 'o Joao foi otimo',
      commentRedactedAt: null,
    });
    expect(porId.d).toMatchObject({ comment: null, commentRedactedAt: null });
    // A nota da loja e materializada: redigir comentario nao a move.
    expect(world.settings).toMatchObject({
      publicRatingSum: 40,
      publicRatingCount: 9,
    });
    // Segunda passada: idempotente.
    await expect(svc.redactExpiredComments(AGORA)).resolves.toEqual({
      branches: 0,
      redacted: 0,
      failed: 0,
    });
  });
});

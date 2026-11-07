import { BadRequestException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import {
  OrderOrigin,
  OrderStatus,
  StationType,
  KitchenTicketStatus,
} from '@prisma/client';
import type { JwtPayload } from '../auth/auth.types';
import { OpaqueCursorCodec } from '../common/pagination/cursor-page';
import { OrdersController } from './orders.controller';
import {
  type AutoPrintCandidateCursorRow,
  OrdersService,
} from './orders.service';

const CURSOR_SECRET = 'orders-auto-print-cursor-test-secret-32-bytes';

function cursorCodec() {
  return new OpaqueCursorCodec({
    getOrThrow: () => CURSOR_SECRET,
  } as unknown as ConfigService);
}

function user(tenantId = 'tenant-a', branchId = 'branch-a'): JwtPayload {
  return {
    sub: 'user-a',
    tenantId,
    branchId,
    email: 'operator@test.local',
  };
}

function candidate(
  index: number,
  createdAt: Date,
): AutoPrintCandidateCursorRow {
  const ticketId = `ticket-${String(index).padStart(3, '0')}`;
  return {
    ticketId,
    candidateAt: createdAt.toISOString(),
    order: {
      id: `order-${String(index).padStart(3, '0')}`,
      origin: OrderOrigin.IFOOD,
      status: OrderStatus.SENT,
      sentAt: createdAt,
      kitchenTickets: [
        {
          id: ticketId,
          createdAt,
          kitchenStation: { type: StationType.KITCHEN },
        },
      ],
    },
    cursorPosition: { createdAt, id: ticketId },
  };
}

function comesAfter(
  row: AutoPrintCandidateCursorRow,
  after: { createdAt: Date; id: string },
) {
  const time = row.cursorPosition.createdAt.getTime();
  const afterTime = after.createdAt.getTime();
  return (
    time < afterTime || (time === afterTime && row.cursorPosition.id < after.id)
  );
}

describe('OrdersController auto-print cursor contract', () => {
  const base = Date.now() - 10_000;
  let rows: AutoPrintCandidateCursorRow[];
  let service: {
    findAutoPrintCandidatePage: jest.Mock;
  };
  let controller: OrdersController;

  beforeEach(() => {
    rows = Array.from({ length: 101 }, (_, index) =>
      candidate(index, new Date(base - index * 1_000)),
    );
    service = {
      findAutoPrintCandidatePage: jest.fn(
        (
          _user: JwtPayload,
          since: Date,
          request: {
            limit: number;
            asOf: Date;
            after: { createdAt: Date; id: string } | null;
          },
        ) =>
          Promise.resolve(
            rows
              .filter(
                (row) =>
                  row.cursorPosition.createdAt <= request.asOf &&
                  new Date(row.candidateAt) > since &&
                  (!request.after || comesAfter(row, request.after)),
              )
              .slice(0, request.limit + 1),
          ),
      ),
    };
    controller = new OrdersController(
      service as unknown as OrdersService,
      {} as never,
      {} as never,
      cursorCodec(),
    );
  });

  it('pagina mais de 100 tickets sem duplicar e congela inserts no asOf', async () => {
    const since = new Date(base - 200_000).toISOString();
    const first = await controller.autoPrintCandidates(user(), {
      since,
      limit: 100,
    });

    expect(first.items).toHaveLength(100);
    expect(first.hasMore).toBe(true);
    expect(first.nextCursor).toEqual(expect.any(String));
    expect(first.items[0]).not.toHaveProperty('cursorPosition');

    const concurrent = candidate(999, new Date(Date.parse(first.asOf) + 1));
    rows.unshift(concurrent);
    const second = await controller.autoPrintCandidates(user(), {
      since,
      limit: 100,
      cursor: first.nextCursor!,
    });

    const ids = [...first.items, ...second.items].map((item) => item.ticketId);
    expect(second.items).toHaveLength(1);
    expect(second.hasMore).toBe(false);
    expect(new Set(ids).size).toBe(101);
    expect(ids).not.toContain(concurrent.ticketId);
    expect(second.asOf).toBe(first.asOf);
  });

  it('rejeita cursor adulterado e reutilizado por outro tenant', async () => {
    const since = new Date(base - 200_000).toISOString();
    const first = await controller.autoPrintCandidates(user(), {
      since,
      limit: 1,
    });
    const cursor = first.nextCursor!;
    // Adulterar o ULTIMO caractere e loteria: em base64url sem padding os
    // bits excedentes do fim sao descartados na decodificacao, e a troca pode
    // produzir os MESMOS bytes (assinatura segue valida). Um caractere do
    // meio sempre altera os bytes decodificados.
    const at = 10;
    const tampered = `${cursor.slice(0, at)}${cursor[at] === 'x' ? 'y' : 'x'}${cursor.slice(at + 1)}`;

    await expect(
      controller.autoPrintCandidates(user(), {
        since,
        limit: 1,
        cursor: tampered,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      controller.autoPrintCandidates(user('tenant-b'), {
        since,
        limit: 1,
        cursor,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejeita since invalido/futuro e limite acima de 100', async () => {
    await expect(
      controller.autoPrintCandidates(user(), {
        since: 'not-an-instant',
        limit: 10,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      controller.autoPrintCandidates(user(), {
        since: new Date(Date.now() + 60_000).toISOString(),
        limit: 10,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      controller.autoPrintCandidates(user(), {
        since: new Date(base - 200_000).toISOString(),
        limit: 101,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe('OrdersService auto-print candidate query', () => {
  it('usa ticket-root, inclui agendado com sentAt antigo e nao seleciona PII', async () => {
    const since = new Date('2026-08-10T00:00:00.000Z');
    const ticketCreatedAt = new Date('2026-08-10T00:05:00.000Z');
    const sentAt = new Date('2026-08-09T10:00:00.000Z');
    const findMany = jest.fn(() =>
      Promise.resolve([
        {
          id: 'scheduled-ticket',
          createdAt: ticketCreatedAt,
          kitchenStation: { type: StationType.BAR },
          order: {
            id: 'scheduled-order',
            origin: OrderOrigin.IFOOD,
            status: OrderStatus.SENT,
            sentAt,
          },
        },
      ]),
    );
    // A filial tem Central ativa: houve envio nas ultimas 6 h.
    const centralFindFirst = jest.fn().mockResolvedValue({ id: 'dispatch-1' });
    const service = new OrdersService(
      {
        kitchenTicket: { findMany },
        productionPrintDispatch: { findFirst: centralFindFirst },
      } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
    const request = cursorCodec().prepare(
      { limit: 100 },
      {
        tenantId: 'tenant-a',
        branchId: 'branch-a',
        resource: 'orders-auto-print-candidates',
        filters: { since: since.toISOString() },
      },
      new Date('2026-08-10T00:10:00.000Z'),
    );

    const result = await service.findAutoPrintCandidatePage(
      user(),
      since,
      request,
    );
    const query = findMany.mock.calls[0][0] as {
      take: number;
      orderBy: unknown;
      where: { AND: unknown[] };
      select: unknown;
    };

    expect(query.take).toBe(101);
    expect(query.orderBy).toEqual([{ createdAt: 'desc' }, { id: 'desc' }]);
    expect(query.where.AND[0]).toMatchObject({
      tenantId: 'tenant-a',
      branchId: 'branch-a',
      OR: [
        {
          cancelledAt: null,
          status: { not: KitchenTicketStatus.CANCELLED },
          order: {
            is: {
              tenantId: 'tenant-a',
              branchId: 'branch-a',
              status: { notIn: [OrderStatus.DRAFT, OrderStatus.CANCELLED] },
            },
          },
        },
        // O aviso de alteracao (RETIRAR / CANCELADO) nasce cancelado e ainda
        // assim precisa sair no papel — inclusive o do pedido que caiu.
        {
          changeKind: { in: ['REMOVAL', 'CANCELLATION'] },
          order: {
            is: {
              tenantId: 'tenant-a',
              branchId: 'branch-a',
              status: { not: OrderStatus.DRAFT },
            },
          },
        },
      ],
    });
    expect(query.where.AND[0]).not.toHaveProperty('OR.0.order.is.origin');
    expect(query.where.AND[1]).toEqual({
      OR: [
        { createdAt: { gt: since } },
        { order: { is: { sentAt: { gt: since } } } },
      ],
    });
    expect(query.select).toEqual({
      id: true,
      createdAt: true,
      changeKind: true,
      kitchenStation: { select: { type: true } },
      printDispatch: { select: { id: true } },
      order: {
        select: {
          id: true,
          origin: true,
          status: true,
          sentAt: true,
        },
      },
    });
    expect(result[0]).toMatchObject({
      ticketId: 'scheduled-ticket',
      candidateAt: ticketCreatedAt.toISOString(),
      order: {
        id: 'scheduled-order',
        kitchenTickets: [
          {
            id: 'scheduled-ticket',
            // Nenhuma Central pegou ainda, mas a filial tem Central ativa: o
            // navegador espera ela reservar antes de abrir a previa.
            printedByCentral: false,
            centralActive: true,
          },
        ],
      },
    });
    expect(centralFindFirst).toHaveBeenCalledWith({
      where: {
        tenantId: 'tenant-a',
        branchId: 'branch-a',
        claimedAt: { gte: expect.any(Date) },
      },
      select: { id: true },
    });
    expect(result[0].order).not.toHaveProperty('customerName');
  });
});

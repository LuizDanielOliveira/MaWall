import { BadRequestException, ValidationPipe } from '@nestjs/common';
import { OrderStatus, ProviderCommandStatus } from '@prisma/client';
import { OrderQueryDto, OrderSummaryQueryDto } from './dto/order-query.dto';
import {
  loadCancellationProblemTargets,
  orderQueueViewWhere,
  problemTargetsFrom,
} from './order-queue-view';
import { OrdersService } from './orders.service';

/**
 * O RECORTE `view=open|done` (Onda 2, S1) SEM BANCO: a validacao da consulta,
 * o carregador dos cancelamentos com problema e os quatro pontos do servico.
 * A semantica de cada visao sobre linhas de verdade esta no
 * `orders-queue-view.integration.spec.ts` (Postgres).
 */

const user = {
  sub: 'user-1',
  tenantId: 'tenant-1',
  branchId: 'branch-1',
  email: 'op@loja.invalid',
};

/** O mesmo pipe de `api.bootstrap.ts`. */
const pipe = new ValidationPipe({
  whitelist: true,
  forbidNonWhitelisted: true,
  transform: true,
});

function validate(metatype: unknown, value: Record<string, unknown>) {
  return pipe.transform(value, { type: 'query', metatype: metatype as never });
}

describe('view na consulta de pedidos', () => {
  it.each([
    ['GET /orders', OrderQueryDto],
    ['GET /orders/summary', OrderSummaryQueryDto],
  ])('%s aceita open e done e recusa o resto com 400', async (_, dto) => {
    await expect(validate(dto, { view: 'open' })).resolves.toMatchObject({
      view: 'open',
    });
    await expect(validate(dto, { view: 'done' })).resolves.toMatchObject({
      view: 'done',
    });
    await expect(validate(dto, { view: 'all' })).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await expect(validate(dto, { view: '' })).rejects.toBeInstanceOf(
      BadRequestException,
    );
    // Sem view, a consulta de sempre passa e o campo nao aparece.
    const plain = (await validate(dto, {})) as Record<string, unknown>;
    expect(plain.view).toBeUndefined();
  });
});

type JournalRow = {
  id: string;
  connectionId: string;
  externalId: string;
  status: ProviderCommandStatus;
  createdAt: Date;
};

/** Diario falso que responde como o Postgres a `where` dos dois carregadores. */
function fakeJournal(rows: JournalRow[]) {
  const findMany = jest.fn(
    (args: {
      where: {
        status?: { in: ProviderCommandStatus[] };
        createdAt?: { gte: Date };
        OR?: Array<{ connectionId: string; externalId: string }>;
      };
      distinct?: string[];
    }) => {
      const { where } = args;
      let out = rows.filter(
        (row) =>
          (!where.status || where.status.in.includes(row.status)) &&
          (!where.createdAt || row.createdAt >= where.createdAt.gte) &&
          (!where.OR ||
            where.OR.some(
              (target) =>
                target.connectionId === row.connectionId &&
                target.externalId === row.externalId,
            )),
      );
      out = [...out].sort(
        (a, b) => b.createdAt.getTime() - a.createdAt.getTime(),
      );
      if (args.distinct) {
        const seen = new Set<string>();
        out = out.filter((row) => {
          const key = `${row.connectionId}:${row.externalId}`;
          if (seen.has(key)) return false;
          seen.add(key);
          return true;
        });
      }
      return Promise.resolve(out);
    },
  );
  return { providerCommandJournal: { findMany } };
}

const at = (minute: number) => new Date(Date.UTC(2026, 10, 12, 20, minute, 0));

describe('cancelamentos com problema (os que entram em open)', () => {
  it('fica so o pedido cujo ULTIMO comando ainda e problema', async () => {
    const prisma = fakeJournal([
      // recusado e ponto: problema
      {
        id: 'a1',
        connectionId: 'c',
        externalId: 'recusado',
        status: ProviderCommandStatus.REJECTED,
        createdAt: at(1),
      },
      // sem resposta: problema
      {
        id: 'b1',
        connectionId: 'c',
        externalId: 'sem-resposta',
        status: ProviderCommandStatus.FAILED,
        createdAt: at(2),
      },
      // nunca saiu: problema
      {
        id: 'd1',
        connectionId: 'c',
        externalId: 'nao-avisado',
        status: ProviderCommandStatus.ABANDONED,
        createdAt: at(3),
      },
      // recusado e depois repetido com sucesso: NAO e mais problema
      {
        id: 'e1',
        connectionId: 'c',
        externalId: 'repetido',
        status: ProviderCommandStatus.REJECTED,
        createdAt: at(4),
      },
      {
        id: 'e2',
        connectionId: 'c',
        externalId: 'repetido',
        status: ProviderCommandStatus.SUCCEEDED,
        createdAt: at(5),
      },
      // so pedido, sem veredito: nao e candidato
      {
        id: 'f1',
        connectionId: 'c',
        externalId: 'pedido',
        status: ProviderCommandStatus.PENDING,
        createdAt: at(6),
      },
    ]);

    const targets = await loadCancellationProblemTargets(
      prisma as never,
      { tenantId: 'tenant-1', branchId: 'branch-1' },
      null,
    );

    expect(targets.map((t) => t.externalId).sort()).toEqual([
      'nao-avisado',
      'recusado',
      'sem-resposta',
    ]);
    // Duas consultas, qualquer que seja o numero de candidatos, as duas
    // escopadas por tenant e filial.
    expect(prisma.providerCommandJournal.findMany).toHaveBeenCalledTimes(2);
    for (const [args] of prisma.providerCommandJournal.findMany.mock.calls) {
      expect(args.where).toMatchObject({
        tenantId: 'tenant-1',
        branchId: 'branch-1',
        type: 'REQUEST_CANCELLATION',
      });
    }
  });

  it('o inicio do periodo poda os candidatos, e sem candidato e uma consulta so', async () => {
    const prisma = fakeJournal([
      {
        id: 'a1',
        connectionId: 'c',
        externalId: 'de-ontem',
        status: ProviderCommandStatus.REJECTED,
        createdAt: at(1),
      },
    ]);

    const targets = await loadCancellationProblemTargets(
      prisma as never,
      { tenantId: 'tenant-1', branchId: 'branch-1' },
      at(30),
    );

    expect(targets).toEqual([]);
    expect(prisma.providerCommandJournal.findMany).toHaveBeenCalledTimes(1);
  });

  it('problemTargetsFrom ignora candidato sem linha', () => {
    expect(
      problemTargetsFrom([{ connectionId: 'c', externalId: 'x' }], new Map()),
    ).toEqual([]);
  });
});

/** Um no do `where` como o servico o monta (so o que as provas leem). */
type WhereNode = {
  tenantId?: unknown;
  branchId?: unknown;
  AND?: WhereNode[];
  OR?: WhereNode[];
  NOT?: WhereNode;
};
type QueryArgs = {
  where: WhereNode;
  orderBy?: unknown;
  skip?: number;
  take?: number;
};

/** O 1o argumento da chamada `call` de um jest.fn, tipado (`mock.calls` e any). */
function argOf<T>(mock: jest.Mock, call = 0): T {
  return (mock.mock.calls as unknown as T[][])[call][0];
}

function serviceWith(prismaExtra: Record<string, unknown> = {}) {
  const findMany = jest.fn().mockResolvedValue([]);
  const count = jest.fn().mockResolvedValue(0);
  const groupBy = jest.fn().mockResolvedValue([]);
  const journalFindMany = jest.fn().mockResolvedValue([]);
  const linkFindMany = jest.fn().mockResolvedValue([]);
  const prisma = {
    order: { findMany, count, groupBy },
    providerCommandJournal: { findMany: journalFindMany },
    channelOrderLink: { findMany: linkFindMany },
    $transaction: jest
      .fn()
      .mockImplementation((operations: Array<Promise<unknown>>) =>
        Promise.all(operations),
      ),
    ...prismaExtra,
  };
  const service = new OrdersService(
    prisma as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
  );
  return { service, findMany, count, groupBy, journalFindMany };
}

describe('OrdersService com view', () => {
  it('SEM view a consulta e a de sempre: nenhum recorte e nenhuma ida ao diario', async () => {
    const { service, findMany, count, journalFindMany } = serviceWith();

    await service.findAll(user, {
      sort: 'status',
      page: 2,
      limit: 30,
    } as never);

    const args = argOf<QueryArgs>(findMany);
    // O `where` inteiro, chave por chave: escopo e nada mais.
    expect(args.where).toEqual({ tenantId: 'tenant-1', branchId: 'branch-1' });
    expect(args.orderBy).toEqual([{ status: 'asc' }, { createdAt: 'desc' }]);
    expect(args.skip).toBe(30);
    expect(args.take).toBe(30);
    expect(argOf<QueryArgs>(count)).toEqual({ where: args.where });
    expect(journalFindMany).not.toHaveBeenCalled();
  });

  it('com view o recorte entra em AND, ao lado da busca, sem apagar a busca', async () => {
    const { service, findMany, count } = serviceWith();

    await service.findAll(user, {
      view: 'done',
      search: 'ana',
      from: '2026-11-12T03:00:00.000Z',
      page: 1,
      limit: 30,
    } as never);

    const { where } = argOf<QueryArgs>(findMany);
    expect(where.tenantId).toBe('tenant-1');
    expect(where.branchId).toBe('branch-1');
    expect(where.AND).toHaveLength(2);
    expect(where.AND?.[0]?.OR).toEqual(
      expect.arrayContaining([
        { customerName: { contains: 'ana', mode: 'insensitive' } },
      ]),
    );
    // `done` e a negacao de `open`.
    expect(Object.keys(where.AND?.[1] ?? {})).toEqual(['NOT']);
    expect(where.AND?.[1]?.NOT?.OR).toEqual(
      expect.arrayContaining([{ status: OrderStatus.DRAFT }]),
    );
    // A contagem usa o MESMO where: o total e o do recorte.
    expect(argOf<QueryArgs>(count).where).toBe(where);
  });

  it('cursor com view responde 400 sem consultar', async () => {
    const { service, findMany } = serviceWith();

    await expect(
      service.findCursorPage(
        user as never,
        { view: 'open' } as never,
        {
          limit: 30,
          asOf: new Date(),
        } as never,
      ),
    ).rejects.toMatchObject({
      response: { code: 'ORDER_CURSOR_VIEW_UNSUPPORTED' },
    });
    expect(findMany).not.toHaveBeenCalled();
  });

  it('o resumo aplica o recorte a TODAS as contagens, e sem view nada muda', async () => {
    const { service, count, groupBy } = serviceWith();

    await service.summary(user, {});
    expect(argOf<QueryArgs>(groupBy).where.AND).toHaveLength(2);
    expect(argOf<QueryArgs>(count).where.AND).toHaveLength(2);

    await service.summary(user, {
      view: 'open',
      from: '2026-11-12T03:00:00.000Z',
    });
    const groupAnd = argOf<QueryArgs>(groupBy, 1).where.AND ?? [];
    const lateAnd = argOf<QueryArgs>(count, 1).where.AND ?? [];
    expect(groupAnd).toHaveLength(3);
    expect(lateAnd).toHaveLength(3);
    expect(groupAnd[1]?.OR).toEqual(
      expect.arrayContaining([{ status: OrderStatus.DRAFT }]),
    );
    expect(lateAnd[1]).toEqual(groupAnd[1]);
  });
});

describe('escopo das subconsultas do recorte', () => {
  /** Todo filtro de relacao (`is`/`some`) dentro do where, em qualquer nivel. */
  function relationFilters(node: unknown, out: unknown[] = []): unknown[] {
    if (Array.isArray(node)) {
      for (const item of node) relationFilters(item, out);
    } else if (node && typeof node === 'object') {
      for (const [key, value] of Object.entries(node)) {
        if (
          (key === 'is' || key === 'some') &&
          value &&
          typeof value === 'object'
        )
          out.push(value);
        relationFilters(value, out);
      }
    }
    return out;
  }

  it.each(['open', 'done'] as const)(
    'em %s, toda subconsulta a vinculo e disputa carrega tenant e filial',
    (view) => {
      const where = orderQueueViewWhere({
        view,
        scope: { tenantId: 'tenant-1', branchId: 'branch-1' },
        now: new Date(),
        problemTargets: [{ connectionId: 'c', externalId: 'x' }],
        consumerPendingOrderIds: [],
      });
      const filters = relationFilters(where);
      // vinculo concluido, vinculo encerrado, disputa e cancelamento com problema
      expect(filters.length).toBeGreaterThanOrEqual(4);
      for (const filter of filters) {
        expect(filter).toMatchObject({
          tenantId: 'tenant-1',
          branchId: 'branch-1',
        });
      }
    },
  );
});

describe('view exige o inicio do periodo (C)', () => {
  it('lista e resumo com view e sem from respondem 400 sem consultar nada', async () => {
    const { service, findMany, count, groupBy, journalFindMany } =
      serviceWith();

    await expect(
      service.findAll(user as never, { view: 'open' } as never),
    ).rejects.toMatchObject({ response: { code: 'ORDER_VIEW_REQUIRES_FROM' } });
    await expect(
      service.summary(user as never, { view: 'done' } as never),
    ).rejects.toMatchObject({ response: { code: 'ORDER_VIEW_REQUIRES_FROM' } });

    expect(findMany).not.toHaveBeenCalled();
    expect(count).not.toHaveBeenCalled();
    expect(groupBy).not.toHaveBeenCalled();
    expect(journalFindMany).not.toHaveBeenCalled();
  });

  it('sem view, from continua opcional', async () => {
    const { service, findMany } = serviceWith();
    await service.findAll(user, {} as never);
    expect(findMany).toHaveBeenCalledTimes(1);
  });
});

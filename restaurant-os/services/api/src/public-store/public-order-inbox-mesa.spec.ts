import {
  OrderChannel,
  OrderOrigin,
  PublicOrderPaymentIntent,
  PublicOrderTicketStatus,
} from '@prisma/client';
import type { JwtPayload } from '../auth/auth.types';
import { PublicOrderInboxService } from './public-order-inbox.service';
import {
  PUBLIC_TABLE_CLOSED,
  PUBLIC_TABLE_COUPON_REFUSED,
  PUBLIC_TABLE_SESSION_CHANGED,
} from './public-store-error-copy';

/**
 * O ACEITE DO PEDIDO NA MESA (Loja App v5, D5 / S-06) — o outro lado do link.
 *
 * O que este arquivo prova, com o servico REAL e dubles por posicao:
 *
 *   1. um ticket `DINE_IN` NUNCA passa pelo aceite automatico — nem quando a
 *      filial ligou o autoaceite — e o teto do automatico nao o conta;
 *   2. o aceite humano de `DINE_IN` vai por `OrdersService.createSentForSession`
 *      (a conta da MESA aberta), com origem `PUBLIC_LINK`, e NAO por
 *      `DirectOrderService` (que abriria conta nova);
 *   3. o ticket e reivindicado DENTRO da transacao do pedido, com o mesmo CAS
 *      do outro caminho (`PENDING_REVIEW` + `releasedToStoreAt` + prazo);
 *   4. sem sessao ABERTA o aceite recusa com 409 `PUBLIC_TABLE_CLOSED` e nada
 *      e criado; sem `OrdersService` no processo o aceite falha FECHADO (503);
 *   5. (revisao da onda 1c) sessao aberta DEPOIS do pedido — a mesa fechou e
 *      reabriu — recusa com 409 `PUBLIC_TABLE_SESSION_CHANGED` (M2); ticket de
 *      mesa com cupom recusa com 409 `PUBLIC_TABLE_COUPON_REFUSED` (M4); a
 *      fila do operador diz DE QUAL mesa e o ticket e se o QR ainda vale, sem
 *      publicar o hash (M3).
 */

/** O pedido nasceu ha 10 min; a sessao que o recebe foi aberta ha 1 h. */
const PEDIDO_EM = new Date(Date.now() - 10 * 60_000);
const SESSAO_ABERTA_EM = new Date(Date.now() - 60 * 60_000);

const OPERADOR: JwtPayload = {
  sub: 'operador-1',
  tenantId: 'tenant-1',
  branchId: 'branch-1',
  email: 'op@loja.tld',
};

const LINHAS = [
  {
    productId: 'produto-1',
    name: 'Burger',
    quantity: 2,
    unitPriceCents: 3_000,
    note: 'sem cebola',
    modifiers: [],
  },
];

function ticketDeMesa(extra: Record<string, unknown> = {}) {
  return {
    id: 'ticket-mesa-1',
    status: PublicOrderTicketStatus.PENDING_REVIEW,
    expiresAt: new Date(Date.now() + 3_600_000),
    scheduledFor: null,
    channel: OrderChannel.DINE_IN,
    tableId: 'mesa-12',
    createdAt: PEDIDO_EM,
    customerName: 'Cliente',
    customerPhone: '11988887777',
    customerNote: 'aniversario',
    itemsSnapshot: LINHAS,
    totalCents: 6_000,
    addressLabel: null,
    addressDistrict: null,
    latitude: null,
    longitude: null,
    distanceMeters: null,
    deliveryFeeCents: 0,
    discountCents: 0,
    couponId: null,
    paymentIntent: PublicOrderPaymentIntent.CASH_ON_DELIVERY,
    cashTenderedCents: null,
    cashChangeCents: null,
    releasedToStoreAt: new Date(),
    sourceIpHash: 'hash',
    ...extra,
  };
}

type Opcoes = {
  sessaoAberta?: boolean;
  /** Quando a sessao OPEN encontrada foi aberta (default: antes do pedido). */
  sessaoAbertaEm?: Date;
  comOrders?: boolean;
  totalDoPedido?: number;
  autoAccept?: boolean;
  cap?: number;
};

function servico(opcoes: Opcoes = {}) {
  const ticket = ticketDeMesa();
  const claims: Array<Record<string, unknown>> = [];
  const contagens: Array<Record<string, unknown>> = [];

  const tx = {
    publicOrderTicket: {
      updateMany: jest
        .fn()
        .mockImplementation((args: Record<string, unknown>) => {
          claims.push(args);
          return { count: 1 };
        }),
      findFirst: jest.fn().mockResolvedValue({ status: ticket.status }),
    },
  };
  const prisma = {
    publicOrderTicket: {
      findFirst: jest.fn().mockResolvedValue(ticket),
      count: jest
        .fn()
        .mockImplementation((args: { where: Record<string, unknown> }) => {
          contagens.push(args.where);
          return 0;
        }),
    },
    branchSettings: {
      findFirst: jest.fn().mockResolvedValue({
        publicOrderAutoAccept: opcoes.autoAccept ?? false,
        publicOrderAutoAcceptHourlyCap: opcoes.cap ?? 0,
        prepMinutesMax: 40,
      }),
    },
    shift: { count: jest.fn().mockResolvedValue(1) },
    product: {
      findMany: jest.fn().mockResolvedValue([
        {
          id: 'produto-1',
          priceCents: 3_000,
          isActive: true,
          isAvailable: true,
        },
      ]),
    },
    tableSession: {
      findFirst: jest.fn().mockResolvedValue(
        (opcoes.sessaoAberta ?? true)
          ? {
              id: 'sessao-1',
              openedAt: opcoes.sessaoAbertaEm ?? SESSAO_ABERTA_EM,
            }
          : null,
      ),
    },
    deferAfterCommitIfActive: jest.fn().mockReturnValue(false),
  };

  const directOrders = { create: jest.fn() };
  const orders = {
    createSentForSession: jest
      .fn()
      .mockImplementation(
        async (
          _user: JwtPayload,
          _input: unknown,
          extend: (
            tx: unknown,
            created: Record<string, unknown>,
          ) => Promise<unknown>,
        ) => {
          const created = {
            orderId: 'order-1',
            billId: 'bill-1',
            tableSessionId: 'sessao-1',
            tableId: 'mesa-12',
            code: '#M-ORDER1',
            subtotalCents: 6_000,
            totalCents: opcoes.totalDoPedido ?? 6_000,
            lines: [],
          };
          const extension = await extend(tx, created);
          return { order: { id: 'order-1' }, created, extension };
        },
      ),
  };
  const realtime = { emitToBranch: jest.fn() };
  const audit = { createWithin: jest.fn(), create: jest.fn() };
  const events = { appendWithin: jest.fn(), append: jest.fn() };
  const signals = { ticketAccepted: jest.fn(), ticketCreated: jest.fn() };

  const service = new PublicOrderInboxService(
    prisma as never,
    directOrders as never,
    realtime as never,
    audit as never,
    { settleMigratedCharges: jest.fn() } as never,
    signals as never,
    {} as never,
    events as never,
    { get: jest.fn(() => undefined) } as never,
    undefined,
    undefined,
    undefined,
    (opcoes.comOrders ?? true) ? (orders as never) : undefined,
  );

  return {
    service,
    prisma,
    tx,
    directOrders,
    orders,
    realtime,
    audit,
    events,
    signals,
    claims,
    contagens,
    ticket,
  };
}

async function recusa(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (error) {
    const http = error as { getStatus(): number; getResponse(): unknown };
    return { status: http.getStatus(), body: http.getResponse() };
  }
  throw new Error('esperava recusa');
}

describe('aceite do pedido na mesa (D5/S-06)', () => {
  it('o automatico RECUSA o ticket de mesa mesmo com autoaceite ligado, sem tocar no aceite', async () => {
    const { service, orders, directOrders } = servico({ autoAccept: true });
    const aceitarTicket = jest.spyOn(
      service as unknown as { aceitarTicket: () => Promise<unknown> },
      'aceitarTicket',
    );

    const aceito = await service.aceitarAutomaticamente(
      OPERADOR.tenantId,
      OPERADOR.branchId!,
      'ticket-mesa-1',
    );

    expect(aceito).toBe(false);
    expect(aceitarTicket).not.toHaveBeenCalled();
    expect(orders.createSentForSession).not.toHaveBeenCalled();
    expect(directOrders.create).not.toHaveBeenCalled();
  });

  it('o teto do automatico NAO conta tickets de mesa (retirada segue o caminho de sempre)', async () => {
    const { service, prisma, contagens } = servico({
      autoAccept: true,
      cap: 10,
    });
    prisma.publicOrderTicket.findFirst.mockResolvedValue(
      ticketDeMesa({ channel: OrderChannel.TAKEAWAY, tableId: null }),
    );
    jest
      .spyOn(
        service as unknown as { aceitarTicket: () => Promise<unknown> },
        'aceitarTicket',
      )
      .mockResolvedValue({ ticketId: 'ticket-mesa-1', orderId: 'o' });

    const aceito = await service.aceitarAutomaticamente(
      OPERADOR.tenantId,
      OPERADOR.branchId!,
      'ticket-mesa-1',
    );

    expect(aceito).toBe(true);
    const contagemDoTeto = contagens.find(
      (where) => where.reviewedBy === 'auto-accept',
    );
    expect(contagemDoTeto).toMatchObject({
      tenantId: OPERADOR.tenantId,
      branchId: OPERADOR.branchId,
      channel: { not: OrderChannel.DINE_IN },
    });
  });

  it('o aceite humano pendura o pedido na sessao ABERTA via OrdersService e reivindica o ticket na mesma transacao', async () => {
    const {
      service,
      orders,
      directOrders,
      claims,
      audit,
      events,
      realtime,
      signals,
    } = servico();

    const resultado = await service.accept(OPERADOR, 'ticket-mesa-1');

    expect(resultado).toEqual({
      ticketId: 'ticket-mesa-1',
      orderId: 'order-1',
      deliveryCreated: false,
    });
    expect(directOrders.create).not.toHaveBeenCalled();
    expect(orders.createSentForSession).toHaveBeenCalledTimes(1);
    const [user, input] = orders.createSentForSession.mock.calls[0] as [
      JwtPayload,
      Record<string, unknown>,
    ];
    expect(user).toMatchObject({
      tenantId: OPERADOR.tenantId,
      branchId: OPERADOR.branchId,
      sub: OPERADOR.sub,
    });
    expect(input).toMatchObject({
      tableSessionId: 'sessao-1',
      origin: OrderOrigin.PUBLIC_LINK,
      customerName: 'Cliente',
      customerPhone: '11988887777',
      fulfillmentNote: 'aniversario',
      discountCents: 0,
      items: [
        {
          productId: 'produto-1',
          quantity: 2,
          notes: 'sem cebola',
          modifiers: [],
        },
      ],
    });

    // O CAS: o MESMO `where` do aceite de retirada/entrega.
    expect(claims).toHaveLength(1);
    expect(claims[0]).toMatchObject({
      where: {
        tenantId: OPERADOR.tenantId,
        branchId: OPERADOR.branchId,
        id: 'ticket-mesa-1',
        status: PublicOrderTicketStatus.PENDING_REVIEW,
        releasedToStoreAt: { not: null },
        expiresAt: { gt: expect.any(Date) as Date },
      },
      data: {
        status: PublicOrderTicketStatus.ACCEPTED,
        orderId: 'order-1',
        reviewedBy: OPERADOR.sub,
      },
    });
    // Auditoria e evento DENTRO da transacao, com a sessao no rastro.
    expect(audit.createWithin).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        action: 'public_order.accepted',
        metadata: expect.objectContaining({
          orderId: 'order-1',
          tableId: 'mesa-12',
          tableSessionId: 'sessao-1',
        }) as unknown,
      }),
    );
    expect(events.appendWithin).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ eventType: 'public_order.accepted' }),
    );
    expect(signals.ticketAccepted).toHaveBeenCalledTimes(1);
    expect(realtime.emitToBranch).toHaveBeenCalledWith(
      OPERADOR.tenantId,
      OPERADOR.branchId,
      'public_order.accepted',
      { ticketId: 'ticket-mesa-1', orderId: 'order-1', deliveryCreated: false },
    );
  });

  it('sem sessao ABERTA o aceite recusa com 409 PUBLIC_TABLE_CLOSED e nao cria nada', async () => {
    const { service, orders, directOrders, prisma } = servico({
      sessaoAberta: false,
    });
    const r = await recusa(service.accept(OPERADOR, 'ticket-mesa-1'));
    expect(r.status).toBe(409);
    expect(r.body).toMatchObject({ code: PUBLIC_TABLE_CLOSED });
    expect(orders.createSentForSession).not.toHaveBeenCalled();
    expect(directOrders.create).not.toHaveBeenCalled();
    // A sessao e procurada pela MESA do ticket, dentro do escopo.
    expect(prisma.tableSession.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          tenantId: OPERADOR.tenantId,
          branchId: OPERADOR.branchId,
          tableId: 'mesa-12',
          status: 'OPEN',
        },
      }),
    );
  });

  it('total do pedido interno diferente do confirmado derruba a transacao (o extend lanca)', async () => {
    const { service, claims } = servico({ totalDoPedido: 6_100 });
    const r = await recusa(service.accept(OPERADOR, 'ticket-mesa-1'));
    expect(r.status).toBe(409);
    expect(r.body).toMatchObject({
      confirmadoCents: 6_000,
      calculadoCents: 6_100,
    });
    // O CAS ja tinha rodado dentro da transacao — e o `throw` a reverte.
    expect(claims).toHaveLength(1);
  });

  it('sem OrdersService no processo o aceite de mesa falha FECHADO (503), nunca por outro caminho', async () => {
    const { service, directOrders } = servico({ comOrders: false });
    const r = await recusa(service.accept(OPERADOR, 'ticket-mesa-1'));
    expect(r.status).toBe(503);
    expect(directOrders.create).not.toHaveBeenCalled();
  });

  it('M2: mesa fechada e REABERTA depois do pedido recusa com 409 PUBLIC_TABLE_SESSION_CHANGED, sem tocar na conta nova', async () => {
    const { service, orders, directOrders, prisma, claims } = servico({
      // A sessao aberta agora nasceu 5 min DEPOIS do pedido: outro atendimento.
      sessaoAbertaEm: new Date(PEDIDO_EM.getTime() + 5 * 60_000),
    });
    const r = await recusa(service.accept(OPERADOR, 'ticket-mesa-1'));
    expect(r.status).toBe(409);
    expect(r.body).toMatchObject({ code: PUBLIC_TABLE_SESSION_CHANGED });
    expect(orders.createSentForSession).not.toHaveBeenCalled();
    expect(directOrders.create).not.toHaveBeenCalled();
    expect(claims).toHaveLength(0);
    // A comparacao precisa do instante de abertura: ele e LIDO, no escopo.
    expect(prisma.tableSession.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        select: { id: true, openedAt: true },
        where: expect.objectContaining({
          tenantId: OPERADOR.tenantId,
          branchId: OPERADOR.branchId,
        }) as unknown,
      }),
    );
    // E o instante do pedido entra no `select` do aceite.
    expect(prisma.publicOrderTicket.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        select: expect.objectContaining({ createdAt: true }) as unknown,
      }),
    );
  });

  it('M2 (controle): sessao aberta ANTES do pedido segue aceitando normalmente', async () => {
    const { service, orders } = servico({
      sessaoAbertaEm: new Date(PEDIDO_EM.getTime() - 1),
    });
    await expect(
      service.accept(OPERADOR, 'ticket-mesa-1'),
    ).resolves.toMatchObject({
      orderId: 'order-1',
    });
    expect(orders.createSentForSession).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['com couponId', { couponId: 'cupom-1', discountCents: 1_500 }],
    ['com desconto sem couponId (dado torto)', { discountCents: 500 }],
  ])(
    'M4: ticket de mesa %s e recusado no aceite com 409 PUBLIC_TABLE_COUPON_REFUSED',
    async (_nome, extra) => {
      const { service, orders, prisma, claims } = servico();
      prisma.publicOrderTicket.findFirst.mockResolvedValue(ticketDeMesa(extra));
      const r = await recusa(service.accept(OPERADOR, 'ticket-mesa-1'));
      expect(r.status).toBe(409);
      expect(r.body).toMatchObject({ code: PUBLIC_TABLE_COUPON_REFUSED });
      expect(orders.createSentForSession).not.toHaveBeenCalled();
      expect(claims).toHaveLength(0);
      // Recusa ANTES de procurar a sessao: nada do salao foi lido.
      expect(prisma.tableSession.findFirst).not.toHaveBeenCalled();
    },
  );

  it('M3: a fila diz DE QUAL mesa e o ticket e se o QR ainda vale — sem publicar o hash', async () => {
    const HASH_ATIVO = 'a'.repeat(64);
    const HASH_ROTACIONADO = 'b'.repeat(64);
    const { service, prisma } = servico();
    const linha = (extra: Record<string, unknown>) => ({
      id: 't',
      status: PublicOrderTicketStatus.PENDING_REVIEW,
      sourceIpHash: null,
      trackingTokenHash: null,
      channel: OrderChannel.DINE_IN,
      tableId: null,
      tableQrTokenHash: null,
      customerName: 'Cliente',
      customerPhone: '11988887777',
      createdAt: new Date(),
      ...extra,
    });
    const consultas: Array<{ modelo: string; args: Record<string, unknown> }> =
      [];
    Object.assign(prisma.publicOrderTicket, {
      findMany: jest.fn().mockResolvedValue([
        linha({
          id: 'mesa-3',
          tableId: 'mesa-3-id',
          tableQrTokenHash: HASH_ATIVO,
        }),
        linha({
          id: 'mesa-12',
          tableId: 'mesa-12-id',
          tableQrTokenHash: HASH_ROTACIONADO,
        }),
        linha({ id: 'retirada', channel: OrderChannel.TAKEAWAY }),
      ]),
    });
    Object.assign(prisma, {
      restaurantTable: {
        findMany: jest
          .fn()
          .mockImplementation((args: Record<string, unknown>) => {
            consultas.push({ modelo: 'restaurantTable', args });
            return [
              { id: 'mesa-3-id', code: '3', name: null },
              { id: 'mesa-12-id', code: '12', name: 'Varanda 12' },
            ];
          }),
      },
      tableQrToken: {
        findMany: jest
          .fn()
          .mockImplementation((args: Record<string, unknown>) => {
            consultas.push({ modelo: 'tableQrToken', args });
            return [{ tokenHash: HASH_ATIVO }];
          }),
      },
    });

    const fila = await service.list(OPERADOR);

    expect(fila.map((item) => [item.id, item.table])).toEqual([
      ['mesa-3', { tableId: 'mesa-3-id', label: 'Mesa 3', qrActive: true }],
      [
        'mesa-12',
        { tableId: 'mesa-12-id', label: 'Varanda 12', qrActive: false },
      ],
      ['retirada', null],
    ]);
    // O hash do QR NUNCA sai — nem como chave, nem como valor.
    const corpo = JSON.stringify(fila);
    expect(corpo).not.toContain('tableQrTokenHash');
    expect(corpo).not.toContain(HASH_ATIVO);
    expect(corpo).not.toContain(HASH_ROTACIONADO);
    // Uma leitura de cada por PAGINA, com tenant E filial literais.
    expect(consultas).toEqual([
      {
        modelo: 'restaurantTable',
        args: {
          where: {
            tenantId: OPERADOR.tenantId,
            branchId: OPERADOR.branchId,
            id: { in: ['mesa-3-id', 'mesa-12-id'] },
          },
          select: { id: true, code: true, name: true },
        },
      },
      {
        modelo: 'tableQrToken',
        args: {
          where: {
            tenantId: OPERADOR.tenantId,
            branchId: OPERADOR.branchId,
            tokenHash: { in: [HASH_ATIVO, HASH_ROTACIONADO] },
            active: true,
          },
          select: { tokenHash: true },
        },
      },
    ]);
  });

  it('M3: pagina sem pedido de mesa nao faz leitura extra nenhuma', async () => {
    const { service, prisma } = servico();
    Object.assign(prisma.publicOrderTicket, {
      findMany: jest.fn().mockResolvedValue([
        {
          id: 'retirada',
          status: PublicOrderTicketStatus.PENDING_REVIEW,
          sourceIpHash: null,
          trackingTokenHash: null,
          channel: OrderChannel.TAKEAWAY,
          tableId: null,
          tableQrTokenHash: null,
          customerPhone: null,
          createdAt: new Date(),
        },
      ]),
    });
    // Sem `restaurantTable`/`tableQrToken` no duble: se o servico os chamasse,
    // o teste quebraria com "undefined is not a function".
    const fila = await service.list(OPERADOR);
    expect(fila).toHaveLength(1);
    expect(fila[0].table).toBeNull();
  });
});

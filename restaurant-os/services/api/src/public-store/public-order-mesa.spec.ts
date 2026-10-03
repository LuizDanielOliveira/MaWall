import { createHash } from 'node:crypto';
import {
  PublicOrderOnlinePixMode,
  PublicOrderPaymentIntent,
  PublicOrderTicketStatus,
} from '@prisma/client';
import type { CreatePublicOrderDto } from './dto/create-public-order.dto';
import { PublicOrderService } from './public-order.service';
import type { ResolvedStore } from './public-store-resolver.service';
import {
  PUBLIC_COUPON_UNAVAILABLE,
  PUBLIC_FULFILLMENT_UNAVAILABLE,
  PUBLIC_ORDER_SCHEDULE_REFUSED,
  PUBLIC_TABLE_CLOSED,
  PUBLIC_TABLE_NOT_FOUND,
} from './public-store-error-copy';

/**
 * PEDIDO NA MESA PELO QR (Loja App v5, D5 / D26 / D28 / S-06) — a admissao.
 *
 * O que este arquivo prova, com o servico REAL e um Prisma de mentira que
 * grava o que recebe:
 *
 *   1. com a mesa ABERTA o ticket nasce `DINE_IN`, com `tableId` e o SHA-256
 *      do token — nunca o token — e NAO passa pelo aceite automatico;
 *   2. com a mesa FECHADA a recusa e 409 `PUBLIC_TABLE_CLOSED`, antes de
 *      qualquer escrita (uma foto do QR nao pede comida para mesa vazia);
 *   3. token ausente, mal formado ou desconhecido e 404 UNIFORME — o mesmo
 *      status do `GET /table/:token`, para o `POST` nao virar oraculo;
 *   4. `PUBLIC_TABLE` desligada ou `publicOrderAcceptsTable` false e a MESMA
 *      recusa das outras modalidades (`PUBLIC_FULFILLMENT_UNAVAILABLE`);
 *   5. `scheduledFor` com `TABLE` e 400 (D26) e Pix/cartao online com `TABLE`
 *      e 400 (na mesa se paga com o garcom);
 *   6. `tableToken` esta FORA da identidade do pedido: dois tokens, a mesma
 *      impressao digital, e o corpo canonico nao carrega o token;
 *   7. (revisao da onda 1c, M4) cupom NAO vale na mesa: o envelope com
 *      `couponId` e recusado antes de qualquer escrita, com o codigo de cupom
 *      que a tela ja trata.
 */

const STORE: ResolvedStore = {
  tenantId: 'tenant-1',
  branchId: 'branch-1',
  slug: 'loja',
  name: 'Loja',
  logoUrl: null,
  coverUrl: null,
  description: null,
  addressLabel: null,
  contactPhone: null,
  timezone: 'America/Sao_Paulo',
  currency: 'BRL',
};

const PRODUTO = {
  id: 'produto-1',
  name: 'Burger',
  priceCents: 3_000,
  available: true,
  modifierGroups: [],
};

const TOKEN = 'a'.repeat(43);
const sha256 = (value: string) =>
  createHash('sha256').update(value).digest('hex');

function pedido(
  extra: Partial<CreatePublicOrderDto> = {},
): CreatePublicOrderDto {
  return {
    clientRequestId: '5f6f6c3a-4c0f-4d5e-9d6b-2f3a7c1e9b11',
    customerName: 'Cliente Teste',
    customerPhone: '11988887777',
    items: [{ productId: PRODUTO.id, quantity: 1 }],
    fulfillment: 'TABLE',
    tableToken: TOKEN,
    paymentIntent: PublicOrderPaymentIntent.CARD_ON_DELIVERY,
    elapsedMs: 30_000,
    ...extra,
  };
}

type Opcoes = {
  publicTable?: boolean;
  acceptsTable?: boolean;
  qrAtivo?: boolean;
  mesaExiste?: boolean;
  sessoesAbertas?: number;
};

function servico(opcoes: Opcoes = {}) {
  const criados: Array<Record<string, unknown>> = [];
  const consultas: Array<{ modelo: string; where: Record<string, unknown> }> =
    [];

  const prisma: Record<string, unknown> = {
    branch: {
      findUnique: jest.fn().mockResolvedValue({ timezone: STORE.timezone }),
    },
    branchSettings: {
      findFirst: jest.fn().mockResolvedValue({
        publicOrderMaxItems: 30,
        publicOrderMinTotalCents: 0,
        publicOrderMaxTotalCents: 1_000_000,
        publicOrderAcceptsPickup: true,
        publicOrderAcceptsDelivery: false,
        publicOrderAcceptsTable: opcoes.acceptsTable ?? true,
        publicOrderHourlyCap: 0,
        publicOrderMaxChangeCents: 10_000,
        publicOrderChangeHourlyCapCents: 0,
        publicOrderHourlyValueCapCents: 0,
        publicOrderOnlinePixMode: PublicOrderOnlinePixMode.DISABLED,
        publicOrderPrepayAboveCents: 0,
        publicOrderAcceptsCardOnDelivery: true,
        publicOrderAcceptsCashOnDelivery: true,
        publicOrderAcceptsPixOnDelivery: true,
        publicScheduleEnabled: true,
      }),
    },
    shift: { count: jest.fn().mockResolvedValue(1) },
    branchOpeningHours: { findMany: jest.fn().mockResolvedValue([]) },
    branchOpeningException: { findMany: jest.fn().mockResolvedValue([]) },
    tableQrToken: {
      findFirst: jest
        .fn()
        .mockImplementation((args: { where: Record<string, unknown> }) => {
          consultas.push({ modelo: 'tableQrToken', where: args.where });
          return (opcoes.qrAtivo ?? true) ? { tableId: 'mesa-12' } : null;
        }),
    },
    restaurantTable: {
      findFirst: jest
        .fn()
        .mockImplementation((args: { where: Record<string, unknown> }) => {
          consultas.push({ modelo: 'restaurantTable', where: args.where });
          return (opcoes.mesaExiste ?? true) ? { id: 'mesa-12' } : null;
        }),
    },
    tableSession: {
      findFirst: jest
        .fn()
        .mockImplementation((args: { where: Record<string, unknown> }) => {
          consultas.push({ modelo: 'tableSession', where: args.where });
          return (opcoes.sessoesAbertas ?? 1) > 0
            ? { id: 'session-mesa', status: 'OPEN', bill: null }
            : null;
        }),
      count: jest
        .fn()
        .mockImplementation((args: { where: Record<string, unknown> }) => {
          consultas.push({ modelo: 'tableSession', where: args.where });
          return opcoes.sessoesAbertas ?? 1;
        }),
    },
    bill: { findFirst: jest.fn().mockResolvedValue(null) },
    publicOrderTicket: {
      count: jest.fn().mockResolvedValue(0),
      aggregate: jest.fn().mockResolvedValue({ _sum: { totalCents: 0 } }),
      create: jest
        .fn()
        .mockImplementation((args: { data: Record<string, unknown> }) => {
          criados.push(args.data);
          return {
            id: args.data.id,
            status: PublicOrderTicketStatus.PENDING_REVIEW,
            totalCents: args.data.totalCents,
          };
        }),
      findFirst: jest.fn().mockResolvedValue(null),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
  };
  prisma.$queryRaw = jest.fn().mockResolvedValue([{ locked: true }]);
  prisma.$transaction = jest
    .fn()
    .mockImplementation((cb: (tx: unknown) => unknown) => cb(prisma));

  const inbox = {
    aceitarAutomaticamente: jest.fn().mockResolvedValue(true),
  };
  const quotes = { verifyQuoteToken: jest.fn() };
  const coupons = { resolveForOrder: jest.fn() };
  const service = new PublicOrderService(
    prisma as never,
    {
      build: jest.fn().mockResolvedValue({
        etag: 'etag-1',
        categories: [{ id: 'cat', name: 'Cat', items: [PRODUTO] }],
      }),
    } as never,
    { emitToBranch: jest.fn() } as never,
    {
      get: jest.fn((key: string) => {
        if (key === 'NODE_ENV') return 'test';
        if (key === 'PUBLIC_STORE_ENABLED') return 'true';
        if (key === 'PUBLIC_STOREFRONT') return 'true';
        if (key === 'PUBLIC_PICKUP') return 'true';
        if (key === 'PUBLIC_TABLE')
          return opcoes.publicTable === false ? 'false' : 'true';
        if (key === 'PUBLIC_PIX_ONLINE') return 'true';
        return 'segredo-de-teste';
      }),
    } as never,
    quotes as never,
    inbox as never,
    {
      ticketCreated: jest.fn(),
      ticketRejectedByOperator: jest.fn(),
      orderRefusedByCap: jest.fn(),
      deliveryQuoteQuotaExhausted: jest.fn(),
    } as never,
    {
      reserveTicketPixCharge: jest.fn().mockResolvedValue({ id: 'pix-1' }),
      issueTicketPixChargeQr: jest.fn(),
    } as never,
    coupons as never,
  );

  return { service, prisma, criados, consultas, inbox, quotes, coupons };
}

/** O `scheduleAfterCommit` de compatibilidade roda num microtask; espera-o. */
const esperarPosCommit = () =>
  new Promise<void>((resolve) => setImmediate(resolve));

async function recusa(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (error) {
    const http = error as { getStatus(): number; getResponse(): unknown };
    return {
      status: http.getStatus(),
      body: http.getResponse() as Record<string, unknown>,
    };
  }
  throw new Error('esperava recusa');
}

describe('pedido na mesa pelo QR — admissao (D5/S-06)', () => {
  it('com a mesa ABERTA o ticket nasce DINE_IN com a mesa e o HASH do token, e nao passa pelo automatico', async () => {
    const { service, criados, inbox, consultas } = servico();

    const resultado = await service.create(STORE, pedido(), '203.0.113.7');
    await esperarPosCommit();

    expect(resultado.status).toBe(PublicOrderTicketStatus.PENDING_REVIEW);
    expect(criados).toHaveLength(1);
    expect(criados[0]).toMatchObject({
      channel: 'DINE_IN',
      tableId: 'mesa-12',
      tableQrTokenHash: sha256(TOKEN),
      tenantId: STORE.tenantId,
      branchId: STORE.branchId,
    });
    // O token em claro NAO esta em coluna nenhuma do ticket.
    expect(JSON.stringify(criados[0])).not.toContain(TOKEN);
    // Nem endereco nem taxa: a mesa nao tem para onde ir.
    expect(criados[0].deliveryFeeCents ?? 0).toBe(0);
    expect(criados[0].addressLabel ?? null).toBeNull();
    // S-06 (2): a mesa nunca e aceita sozinha.
    expect(inbox.aceitarAutomaticamente).not.toHaveBeenCalled();

    // Admissao e releitura sob trava carregam tenant E filial literais.
    for (const consulta of consultas) {
      expect(consulta.where).toMatchObject({
        tenantId: STORE.tenantId,
        branchId: STORE.branchId,
      });
    }
    expect(consultas.map((c) => c.modelo)).toEqual([
      'tableQrToken',
      'restaurantTable',
      'tableSession',
      'tableSession',
      'tableSession',
      'tableQrToken',
    ]);
    expect(consultas[0].where).toMatchObject({
      tokenHash: sha256(TOKEN),
      active: true,
    });
  });

  it('a retirada continua passando pelo automatico (controle do caso acima)', async () => {
    const { service, inbox } = servico();
    await service.create(
      STORE,
      pedido({ fulfillment: 'PICKUP', tableToken: undefined }),
      '203.0.113.7',
    );
    await esperarPosCommit();
    expect(inbox.aceitarAutomaticamente).toHaveBeenCalledTimes(1);
  });

  it('mesa FECHADA (sem sessao aberta) e 409 PUBLIC_TABLE_CLOSED, sem escrita', async () => {
    const { service, criados } = servico({ sessoesAbertas: 0 });
    const r = await recusa(service.create(STORE, pedido(), '203.0.113.7'));
    expect(r.status).toBe(409);
    expect(r.body.code).toBe(PUBLIC_TABLE_CLOSED);
    // Quem abre a mesa e a EQUIPE, na mesma voz da home da loja
    // (`home.tableClosed`, revisao de UX da R4): antes, "garcom".
    expect(String(r.body.message)).toMatch(/Peça à equipe para abrir a mesa/);
    expect(criados).toHaveLength(0);
  });

  it.each([
    ['token desconhecido/rotacionado', { qrAtivo: false }, pedido()],
    ['mesa apagada', { mesaExiste: false }, pedido()],
    ['token ausente', {}, pedido({ tableToken: undefined })],
    ['token mal formado', {}, pedido({ tableToken: 'curto' })],
    [
      'token com caractere fora do alfabeto',
      {},
      pedido({ tableToken: 'x'.repeat(20) + '!' }),
    ],
  ])(
    '%s e 404 UNIFORME (PUBLIC_TABLE_NOT_FOUND), sem escrita',
    async (_nome, opcoes, dto) => {
      const { service, criados, prisma } = servico(opcoes);
      const r = await recusa(service.create(STORE, dto, '203.0.113.7'));
      expect(r.status).toBe(404);
      expect(r.body.code).toBe(PUBLIC_TABLE_NOT_FOUND);
      expect(criados).toHaveLength(0);
      // Token fora do formato nem chega ao banco: nao ha o que procurar.
      if (dto.tableToken === undefined || dto.tableToken.length < 16) {
        expect(
          (prisma.tableQrToken as { findFirst: jest.Mock }).findFirst,
        ).not.toHaveBeenCalled();
      }
    },
  );

  it('PUBLIC_TABLE desligada e a mesma recusa das outras modalidades, antes de olhar a mesa', async () => {
    const { service, prisma } = servico({ publicTable: false });
    const r = await recusa(service.create(STORE, pedido(), '203.0.113.7'));
    expect(r.status).toBe(409);
    expect(r.body).toMatchObject({
      code: PUBLIC_FULFILLMENT_UNAVAILABLE,
      fulfillment: 'TABLE',
    });
    expect(
      (prisma.tableQrToken as { findFirst: jest.Mock }).findFirst,
    ).not.toHaveBeenCalled();
  });

  it('publicOrderAcceptsTable false na filial recusa com o mesmo codigo', async () => {
    const { service, criados } = servico({ acceptsTable: false });
    const r = await recusa(service.create(STORE, pedido(), '203.0.113.7'));
    expect(r.status).toBe(409);
    expect(r.body).toMatchObject({
      code: PUBLIC_FULFILLMENT_UNAVAILABLE,
      fulfillment: 'TABLE',
    });
    expect(criados).toHaveLength(0);
  });

  it('scheduledFor com TABLE e 400 com o codigo de agendamento (D26)', async () => {
    const { service, criados } = servico();
    const r = await recusa(
      service.create(
        STORE,
        pedido({
          scheduledFor: new Date(Date.now() + 3_600_000).toISOString(),
        }),
        '203.0.113.7',
      ),
    );
    expect(r.status).toBe(400);
    expect(r.body.code).toBe(PUBLIC_ORDER_SCHEDULE_REFUSED);
    expect(criados).toHaveLength(0);
  });

  it.each([
    PublicOrderPaymentIntent.PIX_ONLINE,
    PublicOrderPaymentIntent.CARD_ONLINE,
  ])('%s com TABLE e 400: na mesa se paga com o garcom', async (intent) => {
    const { service, criados, prisma } = servico();
    const r = await recusa(
      service.create(STORE, pedido({ paymentIntent: intent }), '203.0.113.7'),
    );
    expect(r.status).toBe(400);
    expect(String(r.body.message)).toMatch(/garçom/);
    expect(criados).toHaveLength(0);
    // Antes de qualquer leitura de mesa ou de settings.
    expect(
      (prisma.branchSettings as { findFirst: jest.Mock }).findFirst,
    ).not.toHaveBeenCalled();
  });

  it('M4: cupom num pedido de mesa e 409 PUBLIC_COUPON_UNAVAILABLE com fulfillment TABLE, antes de resolver o cupom e sem escrita', async () => {
    const { service, criados, quotes, coupons, prisma } = servico();
    // Um envelope de retirada ASSINADO e valido, carregando um cupom — o que
    // um bundle velho ou uma cotacao de retirada reaproveitada mandaria.
    quotes.verifyQuoteToken.mockReturnValue({
      tenantId: STORE.tenantId,
      branchId: STORE.branchId,
      feeCents: 0,
      withinRange: true,
      couponId: 'cupom-1',
      couponCode: 'BEMVINDO15',
      discountCents: 1_500,
      fulfillment: 'PICKUP',
    });
    const r = await recusa(
      service.create(STORE, pedido({ quoteToken: 'envelope' }), '203.0.113.7'),
    );
    expect(r.status).toBe(409);
    expect(r.body).toMatchObject({
      code: PUBLIC_COUPON_UNAVAILABLE,
      fulfillment: 'TABLE',
    });
    expect(String(r.body.message)).toMatch(/mesa/);
    expect(criados).toHaveLength(0);
    // Nem chega a reler o cupom nem a abrir o cardapio.
    expect(coupons.resolveForOrder).not.toHaveBeenCalled();
    expect(
      (prisma.publicOrderTicket as { count: jest.Mock }).count,
    ).not.toHaveBeenCalled();
  });

  it('M4 (controle): envelope de retirada SEM cupom continua valendo na mesa', async () => {
    const { service, criados, quotes } = servico();
    quotes.verifyQuoteToken.mockReturnValue({
      tenantId: STORE.tenantId,
      branchId: STORE.branchId,
      feeCents: 0,
      withinRange: true,
      couponId: null,
      fulfillment: 'PICKUP',
    });
    await service.create(
      STORE,
      pedido({ quoteToken: 'envelope' }),
      '203.0.113.7',
    );
    expect(criados).toHaveLength(1);
    expect(criados[0]).toMatchObject({ channel: 'DINE_IN', couponId: null });
  });

  it('tableToken esta FORA da identidade do pedido (S-06 (6))', () => {
    const a = pedido({ tableToken: 'a'.repeat(43) });
    const b = pedido({ tableToken: 'b'.repeat(43) });
    expect(PublicOrderService.requestFingerprint(a)).toBe(
      PublicOrderService.requestFingerprint(b),
    );
    const canonico = PublicOrderService.canonicalIdempotencyRequest(a);
    expect(canonico).not.toHaveProperty('tableToken');
    expect(JSON.stringify(canonico)).not.toContain('a'.repeat(43));
    // O que E identidade continua la.
    expect(canonico).toMatchObject({ fulfillment: 'TABLE', items: a.items });
  });
});

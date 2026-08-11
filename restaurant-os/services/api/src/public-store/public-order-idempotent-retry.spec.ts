import { Prisma, PublicOrderPaymentIntent } from '@prisma/client';
import { PublicOrderService, hashTrackingToken } from './public-order.service';
import type { CreatePublicOrderDto } from './dto/create-public-order.dto';
import type { ResolvedStore } from './public-store-resolver.service';

/**
 * RETRY DE IDEMPOTENCIA: o token devolvido tem de RESOLVER.
 *
 * O defeito: na colisao da `@@unique(tenantId, branchId, clientRequestId)` o
 * servico devolvia o token recem-sorteado — aquele cujo hash a transacao
 * abortada nunca chegou a gravar. O cliente recebia 202 com um token de aparencia
 * perfeita que dava 404 em `GET /t/:token`, e o comentario logo acima da linha
 * afirmava "o token nao e reemitido", descrevendo uma intencao que o codigo nao
 * implementava.
 *
 * O teste modela o `GET /t/:token` do jeito que ele realmente funciona: a busca
 * e por `trackingTokenHash === sha256(token)`. Se o hash do token devolvido nao
 * for o hash guardado na linha, o rastreio nao acha nada — e e exatamente isso
 * que este spec recusa.
 */

const STORE: ResolvedStore = {
  tenantId: 'tenant-1',
  branchId: 'branch-1',
  slug: 'loja',
  name: 'Loja',
  logoUrl: null,
  timezone: 'America/Sao_Paulo',
  currency: 'BRL',
};

const PRODUCT = {
  id: 'produto-1',
  name: 'Burger',
  priceCents: 3_000,
  available: true,
  modifierGroups: [],
};

function dto(clientRequestId: string): CreatePublicOrderDto {
  return {
    clientRequestId,
    customerName: 'Cliente Teste',
    customerPhone: '11988887777',
    items: [{ productId: PRODUCT.id, quantity: 1 }],
    fulfillment: 'PICKUP',
    paymentIntent: PublicOrderPaymentIntent.CARD_ON_DELIVERY,
    elapsedMs: 30_000,
  };
}

/**
 * Banco em memoria com UMA linha: a do ticket ja aceito. `create` colide como o
 * Postgres colidiria, e `updateMany` altera o hash guardado — que e a unica
 * coisa que o rastreio consulta.
 */
function buildService(existing: {
  id: string;
  clientRequestId: string;
  trackingTokenHash: string;
  status: 'PENDING_REVIEW';
  totalCents: number;
}) {
  const row = { ...existing };
  const updateCalls: Array<{ where: unknown; data: unknown }> = [];

  const prisma: Record<string, unknown> = {
    branchSettings: {
      findFirst: jest.fn().mockResolvedValue({
        publicOrderMaxItems: 30,
        publicOrderMinTotalCents: 0,
        publicOrderMaxTotalCents: 1_000_000,
        publicOrderAcceptsPickup: true,
        publicOrderAcceptsDelivery: false,
        publicOrderHourlyCap: 0,
        publicOrderMaxChangeCents: 10_000,
        publicOrderChangeHourlyCapCents: 0,
      }),
    },
    shift: { count: jest.fn().mockResolvedValue(1) },
    // C1 — a loja passou a abrir por HORARIO, e a leitura dele acontece em
    // `Promise.all` antes de qualquer teto. Sem estas duas portas o falso
    // estoura no primeiro pedido; com elas vazias a filial cai no modo antigo
    // (sem faixa cadastrada = o turno decide), que e o comportamento que estes
    // testes sempre mediram.
    branchOpeningHours: { findMany: jest.fn().mockResolvedValue([]) },
    branchOpeningException: { findMany: jest.fn().mockResolvedValue([]) },
    publicOrderTicket: {
      count: jest.fn().mockResolvedValue(0),
      aggregate: jest.fn().mockResolvedValue({ _sum: {} }),
      create: jest.fn().mockRejectedValue(
        new Prisma.PrismaClientKnownRequestError('unique violation', {
          code: 'P2002',
          clientVersion: 'test',
        }),
      ),
      findFirst: jest.fn().mockImplementation((args: unknown) => {
        const where = (args as { where: Record<string, unknown> }).where;
        if (where.clientRequestId !== row.clientRequestId) return null;
        if (where.tenantId !== STORE.tenantId) return null;
        if (where.branchId !== STORE.branchId) return null;
        return { ...row };
      }),
      updateMany: jest
        .fn()
        .mockImplementation(
          (args: {
            where: Record<string, unknown>;
            data: Record<string, unknown>;
          }) => {
            updateCalls.push(args);
            if (
              args.where.tenantId !== STORE.tenantId ||
              args.where.branchId !== STORE.branchId
            ) {
              return { count: 0 };
            }
            if (typeof args.data.trackingTokenHash === 'string') {
              row.trackingTokenHash = args.data.trackingTokenHash;
            }
            return { count: 1 };
          },
        ),
    },
  };

  // A escrita virou transacional: trava consultiva por filial, tetos e `create`
  // na mesma transacao. O falso entrega o proprio cliente como `tx`, que e o
  // que o Prisma faz com uma transacao interativa.
  prisma.$queryRaw = jest.fn().mockResolvedValue([{ locked: true }]);
  prisma.$transaction = jest
    .fn()
    .mockImplementation((cb: (tx: unknown) => unknown) => cb(prisma));

  const menu = {
    build: jest.fn().mockResolvedValue({
      etag: 'etag-1',
      categories: [{ id: 'cat', name: 'Cat', items: [PRODUCT] }],
    }),
  };
  const realtime = { emitToBranch: jest.fn() };
  const config = { get: jest.fn().mockReturnValue('segredo-de-teste') };
  const quotes = { verifyQuoteToken: jest.fn() };

  const service = new PublicOrderService(
    prisma as never,
    menu as never,
    realtime as never,
    config as never,
    quotes as never,
    { aceitarAutomaticamente: jest.fn() } as never,
    // A porta de observabilidade: o falso precisa te-la porque o servico a
    // chama de verdade em cada recusa e em cada criacao. Um falso sem ela faria
    // o teste passar por um caminho mais curto que o de producao.
    {
      ticketCreated: jest.fn(),
      ticketRejectedByOperator: jest.fn(),
      orderRefusedByCap: jest.fn(),
      deliveryQuoteQuotaExhausted: jest.fn(),
    } as never,
    // O pre-pagamento Pix. Nenhum destes testes usa `PIX_ONLINE`, mas a porta
    // precisa existir no falso: o servico a chama de verdade e um falso
    // incompleto faria o teste passar por um caminho mais curto que producao.
    { createTicketPixCharge: jest.fn() } as never,
    // O CUPOM (D1). Nenhum caso deste arquivo manda token com cupom, entao o
    // servico nunca e tocado — mas a porta existe no falso pelo mesmo motivo
    // das duas acima: `isolatedModules` nao acusa argumento faltando, e o
    // `undefined` explodiria dentro do servico com a pilha apontando para o
    // lugar errado.
    { resolveForOrder: jest.fn() } as never,
  );

  return {
    service,
    prisma,
    updateCalls,
    /** O que o `GET /t/:token` consultaria hoje. */
    storedHash: () => row.trackingTokenHash,
  };
}

describe('PublicOrderService: retry de idempotencia', () => {
  const originalToken = 'token-original-do-primeiro-envio';

  it('devolve um token que RESOLVE no rastreio', async () => {
    const { service, storedHash } = buildService({
      id: 'ticket-1',
      clientRequestId: 'req-1',
      trackingTokenHash: hashTrackingToken(originalToken),
      status: 'PENDING_REVIEW',
      totalCents: 3_000,
    });

    const accepted = await service.create(STORE, dto('req-1'), '203.0.113.7');

    // A regra do controller: `findFirst({ trackingTokenHash: hash(token) })`.
    // Se estes dois nao baterem, o cliente recebeu 202 e um 404 garantido.
    expect(hashTrackingToken(accepted.trackingToken)).toBe(storedHash());
    expect(accepted.status).toBe('PENDING_REVIEW');
    expect(accepted.totalCents).toBe(3_000);
  });

  it('a reemissao do hash e escopada por tenant, filial e clientRequestId', async () => {
    const { service, updateCalls } = buildService({
      id: 'ticket-1',
      clientRequestId: 'req-1',
      trackingTokenHash: hashTrackingToken(originalToken),
      status: 'PENDING_REVIEW',
      totalCents: 3_000,
    });

    await service.create(STORE, dto('req-1'), '203.0.113.7');

    expect(updateCalls).toHaveLength(1);
    expect(updateCalls[0].where).toMatchObject({
      tenantId: STORE.tenantId,
      branchId: STORE.branchId,
      clientRequestId: 'req-1',
    });
  });

  it('token antigo deixa de valer: a linha guarda UM hash, o do ultimo envio', async () => {
    const { service, storedHash } = buildService({
      id: 'ticket-1',
      clientRequestId: 'req-1',
      trackingTokenHash: hashTrackingToken(originalToken),
      status: 'PENDING_REVIEW',
      totalCents: 3_000,
    });

    const accepted = await service.create(STORE, dto('req-1'), '203.0.113.7');

    expect(accepted.trackingToken).not.toBe(originalToken);
    expect(storedHash()).not.toBe(hashTrackingToken(originalToken));
  });
});

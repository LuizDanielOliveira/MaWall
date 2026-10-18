import { Prisma, PublicOrderPaymentIntent } from '@prisma/client';
import {
  PublicOrderService,
  derivedTrackingToken,
  hashTrackingToken,
} from './public-order.service';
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
  addressLabel: null,
  contactPhone: null,
  coverUrl: null,
  description: null,
  timezone: 'America/Sao_Paulo',
  currency: 'BRL',
  locale: 'pt-BR',
};

const PRODUCT = {
  id: 'produto-1',
  name: 'Burger',
  priceCents: 3_000,
  available: true,
  modifierGroups: [],
};

const OTHER_PRODUCT = {
  ...PRODUCT,
  id: 'produto-2',
  name: 'Outro burger do mesmo valor',
};

const TEST_SECRET = 'segredo-de-teste';
const REQUEST_ID = '253f1258-3b43-4a6d-924c-593c59542ea9';
const TICKET_ID = '934be9be-f756-4c6c-96fe-78adaf4086f7';

function dto(
  clientRequestId: string,
  overrides: Partial<CreatePublicOrderDto> = {},
): CreatePublicOrderDto {
  return {
    clientRequestId,
    customerName: 'Cliente Teste',
    customerPhone: '11988887777',
    items: [{ productId: PRODUCT.id, quantity: 1 }],
    fulfillment: 'PICKUP',
    paymentIntent: PublicOrderPaymentIntent.CARD_ON_DELIVERY,
    elapsedMs: 30_000,
    ...overrides,
  };
}

/**
 * Banco em memoria com UMA linha: a do ticket ja criado. `create` colide como o
 * Postgres colidiria e o teste observa que nenhum retry escreve no hash — a
 * unica credencial que o rastreio consulta.
 */
function buildService(
  existing: {
    id: string;
    clientRequestId: string;
    trackingTokenHash: string;
    status: 'PENDING_REVIEW';
    totalCents: number;
    requestFingerprint: string | null;
  },
  options: {
    secret?: string | null;
    previousSecret?: string;
    nodeEnv?: string;
  } = {},
) {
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
    branch: {
      findUnique: jest.fn().mockResolvedValue({
        timezone: STORE.timezone,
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
        if (where.tenantId !== STORE.tenantId) return null;
        if (where.branchId !== STORE.branchId) return null;
        if (where.id !== undefined && where.id !== row.id) return null;
        if (
          where.clientRequestId !== undefined &&
          where.clientRequestId !== row.clientRequestId
        ) {
          return null;
        }
        return { ...row, scheduledFor: null };
      }),
      updateMany: jest.fn().mockImplementation((args: unknown) => {
        updateCalls.push(args as { where: unknown; data: unknown });
        return { count: 1 };
      }),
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
      categories: [{ id: 'cat', name: 'Cat', items: [PRODUCT, OTHER_PRODUCT] }],
    }),
  };
  const realtime = { emitToBranch: jest.fn() };
  const config = {
    get: jest.fn((key: string) => {
      const releaseValues: Record<string, unknown> = {
        PUBLIC_STORE_ENABLED: 'true',
        PUBLIC_STOREFRONT: 'true',
        PUBLIC_PICKUP: 'true',
        DELIVERY_ENABLED: 'true',
        PUBLIC_DELIVERY: 'true',
        PUBLIC_PIX_ONLINE: 'false',
      };
      if (key in releaseValues) return releaseValues[key];
      if (key === 'PUBLIC_STORE_TOKEN_SECRET') {
        return options.secret === null
          ? undefined
          : (options.secret ?? TEST_SECRET);
      }
      if (key === 'PUBLIC_STORE_TOKEN_SECRET_PREVIOUS') {
        return options.previousSecret;
      }
      if (key === 'NODE_ENV') return options.nodeEnv;
      return undefined;
    }),
  };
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
    {
      /*
       * AS DUAS FASES DO PIX, separadas por um COMMIT.
       *
       * A fase 1 devolve uma linha de cobranca porque ela E chamada aqui: a
       * politica OFERECIDA deixa o cliente escolher Pix online, e o servico
       * reserva a cobranca dentro da transacao. `jest.fn()` cru devolveria
       * `undefined` e o erro apareceria como "cannot read id", com a pilha
       * apontando para o servico em vez de para o falso.
       *
       * A fase 2 nao e chamada por este arquivo — quem a chama e o controller,
       * depois do commit —, mas a porta existe no falso pelo mesmo motivo das
       * irmas: `isolatedModules` nao acusa metodo faltando.
       */
      reserveTicketPixCharge: jest
        .fn()
        .mockResolvedValue({ id: 'cobranca-pix-1' }),
      issueTicketPixChargeQr: jest.fn(),
    } as never,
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
  function exactExisting(request = dto(REQUEST_ID)) {
    const derived = derivedTrackingToken(TICKET_ID, TEST_SECRET);
    return {
      id: TICKET_ID,
      clientRequestId: request.clientRequestId,
      trackingTokenHash: derived.hash,
      requestFingerprint: PublicOrderService.requestFingerprint(request),
      status: 'PENDING_REVIEW' as const,
      totalCents: 3_000,
    };
  }

  it('devolve o mesmo token vivo sem escrever/rotacionar o hash', async () => {
    const request = dto(REQUEST_ID);
    const { service, storedHash, updateCalls } = buildService(
      exactExisting(request),
    );
    const before = storedHash();

    const accepted = await service.create(STORE, request, '203.0.113.7');

    expect(accepted.trackingToken).toBe(
      derivedTrackingToken(TICKET_ID, TEST_SECRET).token,
    );
    expect(hashTrackingToken(accepted.trackingToken)).toBe(storedHash());
    expect(storedHash()).toBe(before);
    expect(updateCalls).toHaveLength(0);
    expect(accepted.status).toBe('PENDING_REVIEW');
    expect(accepted.totalCents).toBe(3_000);
  });

  it('CPF fiscal faz parte do comando: replay identico funciona, documento diferente nao substitui o original', async () => {
    const request = dto(REQUEST_ID, { fiscalRecipientTaxId: '12345678909' });
    const { service, updateCalls } = buildService(exactExisting(request));
    await expect(
      service.create(STORE, request, '203.0.113.7'),
    ).resolves.toMatchObject({ totalCents: 3_000 });
    await expect(
      service.create(
        STORE,
        { ...request, fiscalRecipientTaxId: '11222333000181' },
        '203.0.113.7',
      ),
    ).rejects.toMatchObject({ status: 409 });
    expect(updateCalls).toHaveLength(0);
  });

  it('dois retries concorrentes recebem exatamente o mesmo bearer', async () => {
    const request = dto(REQUEST_ID);
    const { service, storedHash, updateCalls } = buildService(
      exactExisting(request),
    );

    const [left, right] = await Promise.all([
      service.create(STORE, request, '203.0.113.7'),
      service.create(STORE, request, '203.0.113.7'),
    ]);

    expect(left).toEqual(right);
    expect(hashTrackingToken(left.trackingToken)).toBe(storedHash());
    expect(updateCalls).toHaveLength(0);
  });

  it('elapsedMs volatil nao muda a identidade semantica', async () => {
    const original = dto(REQUEST_ID);
    const retry = dto(REQUEST_ID, { elapsedMs: 91_000 });
    const { service } = buildService(exactExisting(original));

    await expect(
      service.create(STORE, retry, '203.0.113.7'),
    ).resolves.toMatchObject({ totalCents: 3_000 });
  });

  it('recusa mesma chave e mesmo total com item diferente', async () => {
    const original = dto(REQUEST_ID);
    const changed = dto(REQUEST_ID, {
      items: [{ productId: OTHER_PRODUCT.id, quantity: 1 }],
    });
    const { service } = buildService(exactExisting(original));

    await expect(
      service.create(STORE, changed, '203.0.113.7'),
    ).rejects.toMatchObject({ status: 409 });
  });

  it('ticket legado sem fingerprint falha fechado', async () => {
    const existing = { ...exactExisting(), requestFingerprint: null };
    const { service } = buildService(existing);

    await expect(
      service.create(STORE, dto(REQUEST_ID), '203.0.113.7'),
    ).rejects.toMatchObject({ status: 409 });
  });

  it('rotacao sem previous falha sem alterar/inutilizar o link anterior', async () => {
    const existing = {
      ...exactExisting(),
      trackingTokenHash: hashTrackingToken('bearer-legado-ainda-vivo'),
    };
    const { service, storedHash, updateCalls } = buildService(existing);
    const before = storedHash();

    await expect(
      service.create(STORE, dto(REQUEST_ID), '203.0.113.7'),
    ).rejects.toMatchObject({ status: 409 });
    expect(storedHash()).toBe(before);
    expect(updateCalls).toHaveLength(0);
  });

  it('keyring current+previous recupera retry antigo sem rotacionar o token', async () => {
    const oldSecret = 'segredo-anterior-de-teste';
    const old = derivedTrackingToken(TICKET_ID, oldSecret);
    const existing = {
      ...exactExisting(),
      trackingTokenHash: old.hash,
    };
    const { service, storedHash, updateCalls } = buildService(existing, {
      secret: 'segredo-novo-de-teste',
      previousSecret: oldSecret,
    });

    await expect(
      service.create(STORE, dto(REQUEST_ID), '203.0.113.7'),
    ).resolves.toMatchObject({ trackingToken: old.token });
    expect(storedHash()).toBe(old.hash);
    expect(updateCalls).toHaveLength(0);
  });

  it('receipt real persiste so referencia e remonta a resposta exata', async () => {
    const request = dto(REQUEST_ID);
    const { service } = buildService(exactExisting(request));
    const accepted = await service.create(STORE, request, '203.0.113.7');
    const receipt = service.serializePublicReceipt(accepted);
    const persisted = JSON.parse(JSON.stringify(receipt)) as unknown;

    expect(Object.keys(receipt)).toEqual([
      'kind',
      'ticketId',
      'trackingTokenHash',
      'synthetic',
      'status',
      'totalCents',
    ]);
    expect(JSON.stringify(receipt)).not.toContain(accepted.trackingToken);
    expect(JSON.stringify(receipt)).not.toContain('"trackingToken":');
    expect(receipt).toMatchObject({
      trackingTokenHash: hashTrackingToken(accepted.trackingToken),
    });
    await expect(
      service.replayPublicReceipt(STORE, persisted),
    ).resolves.toEqual(accepted);
  });

  it('receipt 202 anti-bot nao persiste o decoy e e replayavel', async () => {
    const { service, prisma } = buildService(exactExisting());
    const automated = dto(REQUEST_ID, { elapsedMs: 1 });
    const accepted = await service.create(STORE, automated, '203.0.113.7');
    const receipt = service.serializePublicReceipt(accepted);

    expect(receipt).toMatchObject({
      synthetic: true,
      status: 'PENDING_REVIEW',
      totalCents: 0,
    });
    expect(JSON.stringify(receipt)).not.toContain(accepted.trackingToken);
    await expect(
      service.replayPublicReceipt(
        STORE,
        JSON.parse(JSON.stringify(receipt)) as unknown,
      ),
    ).resolves.toEqual(accepted);
    expect(
      (prisma.publicOrderTicket as { findFirst: jest.Mock }).findFirst,
    ).not.toHaveBeenCalled();
  });

  it('receipt real e anti-bot continuam replayaveis durante rotacao', async () => {
    const originalRequest = dto(REQUEST_ID);
    const originalWorld = buildService(exactExisting(originalRequest));
    const real = await originalWorld.service.create(
      STORE,
      originalRequest,
      '203.0.113.7',
    );
    const realReceipt = originalWorld.service.serializePublicReceipt(real);
    const decoy = await originalWorld.service.create(
      STORE,
      dto(REQUEST_ID, { elapsedMs: 1 }),
      '203.0.113.7',
    );
    const decoyReceipt = originalWorld.service.serializePublicReceipt(decoy);
    const rotatedWorld = buildService(exactExisting(originalRequest), {
      secret: 'segredo-novo-de-teste',
      previousSecret: TEST_SECRET,
    });

    await expect(
      rotatedWorld.service.replayPublicReceipt(STORE, realReceipt),
    ).resolves.toEqual(real);
    await expect(
      rotatedWorld.service.replayPublicReceipt(STORE, decoyReceipt),
    ).resolves.toEqual(decoy);
  });

  it('receipt ausente, parcial ou com chave bearer falha fechado', async () => {
    const { service } = buildService(exactExisting());
    const accepted = await service.create(
      STORE,
      dto(REQUEST_ID, { elapsedMs: 1 }),
      '203.0.113.7',
    );
    const receipt = service.serializePublicReceipt(accepted);

    await expect(service.replayPublicReceipt(STORE, null)).rejects.toThrow(
      'PUBLIC_ORDER_RECEIPT_INVALID',
    );
    await expect(
      service.replayPublicReceipt(STORE, { ...receipt, kind: 'v1' }),
    ).rejects.toThrow('PUBLIC_ORDER_RECEIPT_INVALID');
    await expect(
      service.replayPublicReceipt(STORE, {
        ...receipt,
        trackingToken: accepted.trackingToken,
      }),
    ).rejects.toThrow('PUBLIC_ORDER_RECEIPT_INVALID');
  });

  it('producao sem segredo estavel falha antes de emitir qualquer bearer', async () => {
    const { service } = buildService(exactExisting(), {
      secret: null,
      nodeEnv: 'production',
    });

    await expect(
      service.create(STORE, dto(REQUEST_ID, { elapsedMs: 1 }), '203.0.113.7'),
    ).rejects.toThrow('PUBLIC_STORE_TOKEN_SECRET_REQUIRED');
  });

  it('fingerprint e completo, estavel e nao contem o payload em claro', () => {
    const base = dto(REQUEST_ID);
    const reordered = dto(REQUEST_ID, {
      elapsedMs: 999_000,
      items: [...base.items].reverse(),
    });
    const changed = dto(REQUEST_ID, {
      items: [{ productId: OTHER_PRODUCT.id, quantity: 1 }],
    });

    const fingerprint = PublicOrderService.requestFingerprint(base);
    expect(fingerprint).toMatch(/^[0-9a-f]{64}$/);
    expect(fingerprint).toBe(PublicOrderService.requestFingerprint(reordered));
    expect(fingerprint).not.toBe(
      PublicOrderService.requestFingerprint(changed),
    );
    expect(fingerprint).not.toContain(base.customerPhone);
  });
});

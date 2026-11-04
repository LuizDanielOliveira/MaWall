import { ConflictException, NotFoundException } from '@nestjs/common';
import { DeliveryStatus } from '@prisma/client';
import {
  applyChannelDriverRequestEvents,
  ChannelShippingService,
  normalizeQuote,
  normalizeSafeDelivery,
  normalizeTrackingUrl,
} from './channel-shipping.service';
import {
  IntegrationAdapterError,
  partnerDefinitelyRefused,
} from './contracts/integration-adapter';

type AnyRecord = Record<string, any>;

const USER = {
  sub: 'user-1',
  tenantId: 'tenant-1',
  branchId: 'branch-1',
} as unknown as import('../auth/auth.types').JwtPayload;

const CONNECTION = {
  id: 'conn-1',
  tenantId: 'tenant-1',
  branchId: 'branch-1',
  provider: 'ifood',
  adapterVersion: 1,
  mode: 'READ_ONLY',
  secretRef: null,
  config: { merchantId: 'merchant-1' },
  createdAt: new Date('2026-01-01T00:00:00.000Z'),
};

const DELIVERY = {
  id: 'delivery-1',
  tenantId: 'tenant-1',
  branchId: 'branch-1',
  orderId: 'order-1',
  code: '#D-1042',
  status: DeliveryStatus.PENDING,
  customerName: 'Ana',
  phone: '11999990000',
  addressLine: 'Rua A, 100 - Centro, Sao Paulo - SP, 01234-567',
  neighborhood: 'Centro',
  latitude: -23.5,
  longitude: -46.6,
  totalCents: 4_990,
  deliveryFeeCents: 890,
  // O Json da entrega guarda nome e quantidade, NUNCA preco — o preco de
  // verdade vem do pedido interno (ver ORDER_ITEMS).
  items: [{ name: 'X-Salada', qty: 2 }],
};

const ORDER_ITEMS = [
  {
    orderId: 'order-1',
    tenantId: 'tenant-1',
    branchId: 'branch-1',
    cancelledAt: null,
    quantity: 2,
    unitPriceCents: 2_000,
    product: { name: 'X-Salada', sku: 'SKU-1' },
    modifiers: [{ priceCents: 495, quantity: 1 }],
  },
];

function matches(row: AnyRecord, where: AnyRecord): boolean {
  return Object.entries(where).every(([key, value]) => {
    if (value && typeof value === 'object' && 'in' in value) {
      return (value.in as unknown[]).includes(row[key]);
    }
    if (value && typeof value === 'object' && 'notIn' in value) {
      return !(value.notIn as unknown[]).includes(row[key]);
    }
    return row[key] === value;
  });
}

function buildPrisma(state: {
  requests?: AnyRecord[];
  deliveries?: AnyRecord[];
  links?: AnyRecord[];
  connections?: AnyRecord[];
  orderItems?: AnyRecord[];
  /** Linha ORDER da matriz lida pelo kill switch (default: concede comando). */
  authorityPolicy?: AnyRecord | null;
}) {
  const requests = state.requests ?? [];
  const deliveries = state.deliveries ?? [DELIVERY];
  const links = state.links ?? [];
  const connections = state.connections ?? [CONNECTION];
  const orderItems = state.orderItems ?? ORDER_ITEMS;
  const prisma: AnyRecord = {
    deliveryOrder: {
      findFirst: jest.fn(
        async ({ where }: AnyRecord) =>
          deliveries.find((row) => matches(row, where)) ?? null,
      ),
    },
    orderItem: {
      findMany: jest.fn(async ({ where }: AnyRecord) =>
        orderItems.filter((row) => matches(row, where)),
      ),
    },
    channelOrderLink: {
      findFirst: jest.fn(
        async ({ where }: AnyRecord) =>
          links.find((row) => matches(row, where)) ?? null,
      ),
    },
    order: {
      findFirst: jest.fn(async () => ({ brandId: null })),
    },
    integrationConnection: {
      findFirst: jest.fn(
        async ({ where }: AnyRecord) =>
          connections.find(
            (row) =>
              row.tenantId === where.tenantId &&
              row.branchId === where.branchId &&
              (where.id === undefined || row.id === where.id) &&
              (where.brandId === undefined ||
                (row.brandId ?? null) === where.brandId) &&
              (where.status?.in === undefined ||
                where.status.in.includes(row.status ?? 'ACTIVE')),
          ) ?? null,
      ),
      // Leitura FRESCA do kill switch: devolve o status da conexao eleita.
      findUnique: jest.fn(async ({ where }: AnyRecord) => {
        const row = connections.find((entry) => entry.id === where.id);
        return row ? { status: row.status ?? 'ACTIVE' } : null;
      }),
    },
    // Matriz de autoridade para o kill switch do `request`. Default:
    // ASSISTED_WRITE (concede COMMAND_PROVIDER) — o Sob Demanda existente
    // continua passando; o teste de rebaixamento sobrescreve.
    integrationAuthorityPolicy: {
      findUnique: jest.fn(async () =>
        state.authorityPolicy === undefined
          ? {
              authorityMode: 'ASSISTED_WRITE',
              ownsOrderLifecycle: false,
              ownsStockEffects: false,
              ownsKitchenTickets: false,
              ownsBilling: false,
              ownsFiscal: false,
            }
          : state.authorityPolicy,
      ),
    },
    channelDriverRequest: {
      findFirst: jest.fn(
        async ({ where }: AnyRecord) =>
          requests.find((row) => matches(row, where)) ?? null,
      ),
      findMany: jest.fn(async ({ where }: AnyRecord) =>
        requests.filter((row) => matches(row, where)),
      ),
      create: jest.fn(async ({ data }: AnyRecord) => {
        const row = {
          id: `req-${requests.length + 1}`,
          trackingUrl: null,
          externalOrderId: null,
          quoteExpiresAt: null,
          failureReason: null,
          createdAt: new Date(),
          updatedAt: new Date(),
          ...data,
        };
        requests.push(row);
        return row;
      }),
      update: jest.fn(async ({ where, data }: AnyRecord) => {
        const row = requests.find((entry) => entry.id === where.id);
        Object.assign(row, data);
        return row;
      }),
      updateMany: jest.fn(async ({ where, data }: AnyRecord) => {
        const hits = requests.filter((row) => matches(row, where));
        for (const hit of hits) Object.assign(hit, data);
        return { count: hits.length };
      }),
    },
  };
  return { prisma, requests };
}

function buildService(prisma: AnyRecord, adapter: AnyRecord | null = {}) {
  const connections: AnyRecord = {
    context: jest.fn(() => ({
      tenantId: 'tenant-1',
      branchId: 'branch-1',
      connectionId: 'conn-1',
      secretRef: null,
      config: { merchantId: 'merchant-1' },
    })),
  };
  const registry: AnyRecord = {
    get: jest.fn(() => {
      if (adapter === null) throw new Error('adapter indisponivel');
      return adapter;
    }),
  };
  const emitted: AnyRecord[] = [];
  const realtime: AnyRecord = {
    emitToBranch: jest.fn((tenantId, branchId, event, data) =>
      emitted.push({ tenantId, branchId, event, data }),
    ),
  };
  const audits: AnyRecord[] = [];
  const audit: AnyRecord = {
    create: jest.fn(async (input: AnyRecord) => {
      audits.push(input);
      return input;
    }),
  };
  const service = new ChannelShippingService(
    prisma as any,
    connections as any,
    registry as any,
    realtime as any,
    audit as any,
  );
  return { service, emitted, audits };
}

describe('normalizeQuote', () => {
  it('sem quoteId nao ha cotacao: um preco sem chave nao da para contratar', () => {
    expect(normalizeQuote({ feeCents: 800 })).toEqual({
      unavailable: true,
      reason: 'QUOTE_WITHOUT_ID',
    });
  });

  it('taxa/ETA ausentes ficam null — NUNCA zero', () => {
    expect(normalizeQuote({ quoteId: 'q1' })).toEqual({
      quoteId: 'q1',
      feeCents: null,
      etaMinutes: null,
      expiresAt: null,
    });
  });

  it('zero e valor real e sobrevive (frete gratis existe)', () => {
    expect(normalizeQuote({ quoteId: 'q1', feeCents: 0 }).feeCents).toBe(0);
  });

  it('preserva o motivo de indisponibilidade do adapter', () => {
    expect(
      normalizeQuote({ unavailable: true, reason: 'NO_COVERAGE' }),
    ).toEqual({ unavailable: true, reason: 'NO_COVERAGE' });
  });
});

describe('normalizeTrackingUrl', () => {
  it('aceita so https do ifood — o link vai para o CLIENTE', () => {
    expect(normalizeTrackingUrl('https://meupedido.ifood.com.br/abc')).toBe(
      'https://meupedido.ifood.com.br/abc',
    );
  });

  it.each([
    'http://meupedido.ifood.com.br/abc',
    'https://ifood.com.br.evil.example/abc',
    'https://evil.example/abc',
    'nao-e-url',
  ])('recusa %s', (value) => {
    expect(normalizeTrackingUrl(value)).toBeNull();
  });
});

describe('normalizeSafeDelivery', () => {
  it('score ausente e null, nunca 0 (zero seria "entrega perigosa")', () => {
    expect(normalizeSafeDelivery({})).toEqual({ score: null });
  });
});

describe('ChannelShippingService: entrega de quem tem marca', () => {
  it('pedido proprio usa o iFood da marca dele, nao o mais antigo da filial', async () => {
    const { prisma } = buildPrisma({
      connections: [
        { ...CONNECTION, id: 'da-outra', brandId: 'outra' },
        { ...CONNECTION, id: 'da-marca', brandId: 'marca-1' },
      ],
      deliveries: [{ ...DELIVERY, orderId: 'pedido-1' }],
    });
    prisma.order.findFirst = jest.fn(async () => ({ brandId: 'marca-1' }));
    const fetchDeliveryQuote = jest.fn(async () => ({ quoteId: 'quote-1' }));
    const h = buildService(prisma, { fetchDeliveryQuote });
    await h.service.quote(USER, { deliveryOrderId: 'delivery-1' });
    expect(prisma.integrationConnection.findFirst).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ id: 'da-marca' }),
      }),
    );
  });

  it('pedido da loja principal nao usa o iFood de uma marca', async () => {
    const { prisma } = buildPrisma({
      connections: [{ ...CONNECTION, id: 'da-marca', brandId: 'marca-1' }],
      deliveries: [{ ...DELIVERY, orderId: 'pedido-1' }],
    });
    const h = buildService(prisma, { fetchDeliveryQuote: jest.fn() });
    await expect(
      h.service.quote(USER, { deliveryOrderId: 'delivery-1' }),
    ).rejects.toMatchObject({
      response: { code: 'CHANNEL_SHIPPING_NO_CONNECTION' },
    });
  });

  it('pedido proprio chama pelo iFood da marca dele, e sem conexao recusa', async () => {
    const { prisma } = buildPrisma({
      connections: [],
      deliveries: [{ ...DELIVERY, orderId: 'pedido-1' }],
    });
    prisma.order.findFirst = jest.fn(async () => ({ brandId: 'marca-1' }));
    const h = buildService(prisma, { fetchDeliveryQuote: jest.fn() });
    await expect(
      h.service.quote(USER, { deliveryOrderId: 'delivery-1' }),
    ).rejects.toMatchObject({
      response: { code: 'CHANNEL_SHIPPING_NO_CONNECTION' },
    });
    expect(prisma.integrationConnection.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ brandId: 'marca-1' }),
      }),
    );
  });
});

describe('ChannelShippingService.quote', () => {
  it('grava QUOTED com o quoteId e devolve preco e ETA', async () => {
    const { prisma, requests } = buildPrisma({});
    const fetchDeliveryQuote = jest.fn(async () => ({
      quoteId: 'quote-1',
      feeCents: 1_290,
      etaMinutes: 32,
      expiresAt: '2026-07-31T13:00:00.000Z',
    }));
    const h = buildService(prisma, { fetchDeliveryQuote });

    const result = await h.service.quote(USER, {
      deliveryOrderId: 'delivery-1',
    });

    expect(result).toMatchObject({
      quoteId: 'quote-1',
      feeCents: 1_290,
      etaMinutes: 32,
    });
    expect(requests[0]).toMatchObject({
      tenantId: 'tenant-1',
      branchId: 'branch-1',
      connectionId: 'conn-1',
      deliveryOrderId: 'delivery-1',
      status: 'QUOTED',
      quoteId: 'quote-1',
    });
  });

  it('corrida de duas cotacoes na MESMA entrega: 409, nunca 500 cru', async () => {
    // `deliveryOrderId` e UNICO (uma entrega, um pedido de entregador) e a
    // leitura de `existing` nao tranca nada: dois tablets do balcao passam os
    // dois pelo `existing == null` e o segundo colide no indice. Sem
    // tratamento, o operador recebia 500 Internal Server Error, nao sabia se
    // cotou e repetia o clique.
    const { prisma } = buildPrisma({});
    prisma.channelDriverRequest.create = jest.fn(async () => {
      throw Object.assign(new Error('unique'), { code: 'P2002' });
    });
    const fetchDeliveryQuote = jest.fn(async () => ({
      quoteId: 'quote-1',
      feeCents: 1_290,
      etaMinutes: 32,
    }));
    const h = buildService(prisma, { fetchDeliveryQuote });

    await expect(
      h.service.quote(USER, { deliveryOrderId: 'delivery-1' }),
    ).rejects.toMatchObject({
      // MESMA resposta do guard de cima: a outra cotacao venceu a corrida.
      response: expect.objectContaining({
        code: 'CHANNEL_SHIPPING_REQUEST_ALREADY_LIVE',
      }),
    });
  });

  it('erro de banco que NAO e colisao continua subindo (nada de mascarar)', async () => {
    const { prisma } = buildPrisma({});
    prisma.channelDriverRequest.create = jest.fn(async () => {
      throw Object.assign(new Error('conexao caiu'), { code: 'P1001' });
    });
    const fetchDeliveryQuote = jest.fn(async () => ({ quoteId: 'quote-1' }));
    const h = buildService(prisma, { fetchDeliveryQuote });

    await expect(
      h.service.quote(USER, { deliveryOrderId: 'delivery-1' }),
    ).rejects.toMatchObject({ code: 'P1001' });
  });

  it('cota por lat/lng na forma EXATA que o adapter aceita', async () => {
    const { prisma } = buildPrisma({});
    const fetchDeliveryQuote = jest.fn(async () => ({ quoteId: 'quote-1' }));
    const h = buildService(prisma, { fetchDeliveryQuote });

    await h.service.quote(USER, { deliveryOrderId: 'delivery-1' });

    // `{latitude, longitude}` e nada mais: o adapter discrimina a forma por
    // `'orderId' in input`, e campo extra so vira ruido no contrato.
    expect(fetchDeliveryQuote.mock.calls[0][1]).toEqual({
      latitude: -23.5,
      longitude: -46.6,
    });
  });

  it('entrega vinda de pedido de canal cota por {orderId}', async () => {
    const { prisma } = buildPrisma({
      deliveries: [{ ...DELIVERY, orderId: 'order-local-1' }],
      links: [
        {
          tenantId: 'tenant-1',
          branchId: 'branch-1',
          orderId: 'order-local-1',
          externalId: 'ifood-order-7',
        },
      ],
    });
    const fetchDeliveryQuote = jest.fn(async () => ({ quoteId: 'quote-1' }));
    const h = buildService(prisma, { fetchDeliveryQuote });

    await h.service.quote(USER, { deliveryOrderId: 'delivery-1' });

    expect(fetchDeliveryQuote.mock.calls[0][1]).toEqual({
      orderId: 'ifood-order-7',
    });
  });

  it('sem cobertura devolve indisponivel tipado (nunca sucesso)', async () => {
    const { prisma, requests } = buildPrisma({});
    const fetchDeliveryQuote = jest.fn(async () => ({
      unavailable: true,
      reason: 'NO_COVERAGE',
    }));
    const h = buildService(prisma, { fetchDeliveryQuote });

    const result = await h.service.quote(USER, {
      deliveryOrderId: 'delivery-1',
    });

    expect(result).toEqual({ unavailable: true, reason: 'NO_COVERAGE' });
    // Nada gravado: nao existe cotacao para confirmar depois.
    expect(requests).toHaveLength(0);
  });

  it('recusa recotar por cima de pedido VIVO (o caminho de dois motoboys)', async () => {
    const { prisma } = buildPrisma({
      requests: [
        {
          id: 'req-1',
          tenantId: 'tenant-1',
          branchId: 'branch-1',
          connectionId: 'conn-1',
          deliveryOrderId: 'delivery-1',
          status: 'REQUESTED',
          quoteId: 'quote-0',
        },
      ],
    });
    const h = buildService(prisma, { fetchDeliveryQuote: jest.fn() });

    await expect(
      h.service.quote(USER, { deliveryOrderId: 'delivery-1' }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('entrega inexistente na filial e 404', async () => {
    const { prisma } = buildPrisma({ deliveries: [] });
    const h = buildService(prisma, { fetchDeliveryQuote: jest.fn() });

    await expect(
      h.service.quote(USER, { deliveryOrderId: 'delivery-1' }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('entrega ja entregue nao recebe entregador', async () => {
    const { prisma } = buildPrisma({
      deliveries: [{ ...DELIVERY, status: DeliveryStatus.DELIVERED }],
    });
    const h = buildService(prisma, { fetchDeliveryQuote: jest.fn() });

    await expect(
      h.service.quote(USER, { deliveryOrderId: 'delivery-1' }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('adapter sem shipping degrada com motivo, nunca 500', async () => {
    const { prisma } = buildPrisma({});
    const h = buildService(prisma, {});

    await expect(
      h.service.quote(USER, { deliveryOrderId: 'delivery-1' }),
    ).resolves.toEqual({
      unavailable: true,
      reason: 'ADAPTER_WITHOUT_SHIPPING',
    });
  });

  it('entrega COM entregador da casa nao pode chamar o do parceiro', async () => {
    // ASSIGNED e cotavel de proposito, mas `courierId` preenchido significa
    // que ja existe motoboy da casa: cotar aqui e o caminho para duas motos no
    // mesmo endereco, com a casa pagando o frete do parceiro.
    const { prisma } = buildPrisma({
      deliveries: [
        {
          ...DELIVERY,
          status: DeliveryStatus.ASSIGNED,
          courierId: 'courier-9',
        },
      ],
    });
    const fetchDeliveryQuote = jest.fn();
    const h = buildService(prisma, { fetchDeliveryQuote });

    await expect(
      h.service.quote(USER, { deliveryOrderId: 'delivery-1' }),
    ).rejects.toMatchObject({
      response: { code: 'CHANNEL_SHIPPING_OWN_COURIER_ASSIGNED' },
    });
    expect(fetchDeliveryQuote).not.toHaveBeenCalled();
  });

  it('a recotacao NAO rebaixa uma linha que virou REQUESTED durante a chamada ao parceiro', async () => {
    // TOCTOU real: entre o guard de `isLive` e a escrita ha duas consultas e
    // uma chamada HTTP (~1s). Se outro operador chamar o entregador nesse
    // intervalo, um `update` cego devolveria a linha para QUOTED, a tela
    // reexibiria "Confirmar" e o proximo clique despacharia um SEGUNDO motoboy.
    const requests = [
      {
        id: 'req-1',
        tenantId: 'tenant-1',
        branchId: 'branch-1',
        connectionId: 'conn-1',
        deliveryOrderId: 'delivery-1',
        externalOrderId: 'ext-1',
        quoteId: 'quote-antiga',
        feeCents: 900,
        etaMinutes: 20,
        quoteExpiresAt: null,
        status: 'QUOTED',
        trackingUrl: null,
        failureReason: null,
        requestedByUserId: 'user-1',
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    ];
    const { prisma } = buildPrisma({ requests });
    const fetchDeliveryQuote = jest.fn(async () => {
      // O outro tablet reservou a linha enquanto o parceiro respondia.
      requests[0].status = 'REQUESTED';
      return { quoteId: 'quote-nova', feeCents: 1_100, etaMinutes: 25 };
    });
    const h = buildService(prisma, { fetchDeliveryQuote });

    await expect(
      h.service.quote(USER, { deliveryOrderId: 'delivery-1' }),
    ).rejects.toMatchObject({
      response: { code: 'CHANNEL_SHIPPING_REQUEST_ALREADY_LIVE' },
    });
    expect(requests[0].status).toBe('REQUESTED');
    expect(requests[0].quoteId).toBe('quote-antiga');
  });

  it('a recotacao traz a CONEXAO junto, senao a entrega trava em 409 para sempre', async () => {
    // A linha nasceu na conexao A; a filial reconectou e agora a ativa e B.
    // Sem gravar `connectionId`, `request()` compara A com B, recusa com
    // CHANNEL_SHIPPING_NO_CONNECTION e recotar nunca conserta.
    const requests = [
      {
        id: 'req-1',
        tenantId: 'tenant-1',
        branchId: 'branch-1',
        connectionId: 'conn-antiga',
        deliveryOrderId: 'delivery-1',
        externalOrderId: null,
        quoteId: 'quote-antiga',
        feeCents: 900,
        etaMinutes: 20,
        quoteExpiresAt: null,
        status: 'CANCELLED',
        trackingUrl: null,
        failureReason: 'cancelado antes',
        requestedByUserId: 'user-1',
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    ];
    const { prisma } = buildPrisma({ requests });
    const h = buildService(prisma, {
      fetchDeliveryQuote: jest.fn(async () => ({ quoteId: 'quote-nova' })),
    });

    await h.service.quote(USER, { deliveryOrderId: 'delivery-1' });

    expect(requests[0]).toMatchObject({
      connectionId: 'conn-1',
      quoteId: 'quote-nova',
      status: 'QUOTED',
      failureReason: null,
    });
  });
});

/** O adapter do contrato (2): builder PURO + a unica chamada que cria pedido. */
function externalOrderAdapter(
  create: AnyRecord,
  requestDriver: AnyRecord = jest.fn(async () => ({ accepted: true as const })),
) {
  return {
    buildShippingExternalOrderPayload: jest.fn((input: AnyRecord) => ({
      built: true,
      input,
    })),
    createShippingExternalOrder: create,
    requestDriver,
  };
}

describe('ChannelShippingService.request', () => {
  const quoted = (overrides: AnyRecord = {}) => ({
    id: 'req-1',
    tenantId: 'tenant-1',
    branchId: 'branch-1',
    connectionId: 'conn-1',
    deliveryOrderId: 'delivery-1',
    externalOrderId: null,
    externalOrderAt: null,
    quoteId: 'quote-1',
    feeCents: 1_290,
    etaMinutes: 32,
    quoteExpiresAt: new Date(Date.now() + 300_000),
    status: 'QUOTED',
    trackingUrl: null,
    failureReason: null,
    // Endereco estruturado ja completado pelo operador na tela.
    addressStreet: 'Rua A',
    addressNumber: '100',
    addressComplement: null,
    addressDistrict: 'Centro',
    addressCity: 'Sao Paulo',
    addressState: 'SP',
    addressPostalCode: '01234567',
    customerPhone: '5511999990000',
    ...overrides,
  });

  it('registra o pedido externo e para em REQUESTED — 202 NAO e ASSIGNED', async () => {
    const { prisma, requests } = buildPrisma({ requests: [quoted()] });
    const create = jest.fn(async () => ({
      externalOrderId: 'ifood-order-1',
      trackingUrl: 'https://meupedido.ifood.com.br/ifood-order-1',
    }));
    const adapter = externalOrderAdapter(create);
    const h = buildService(prisma, adapter);

    const result = await h.service.request(USER, {
      deliveryOrderId: 'delivery-1',
      quoteId: 'quote-1',
    });

    expect(result).toEqual({
      status: 'REQUESTED',
      id: 'req-1',
      trackingUrl: 'https://meupedido.ifood.com.br/ifood-order-1',
      externalOrderId: 'ifood-order-1',
    });
    expect(requests[0].status).toBe('REQUESTED');
    expect(requests[0].externalOrderId).toBe('ifood-order-1');
    // Registrar NAO e ter entregador: o carimbo existe, o status para em
    // REQUESTED e a corrida so vira ASSIGNED pelo evento do parceiro.
    expect(requests[0].externalOrderAt).toBeInstanceOf(Date);
    // O entregador foi pedido com o id que o REGISTRO devolveu.
    expect(adapter.requestDriver).toHaveBeenCalledWith(
      expect.anything(),
      'ifood-order-1',
      'quote-1',
    );
    expect(h.audits.map((entry) => entry.action)).toEqual([
      'channel.shipping.external_order_registered',
      'channel.shipping.driver_requested',
    ]);
  });

  it('o corpo do parceiro sai do BUILDER, com o dado real da entrega', async () => {
    const { prisma } = buildPrisma({ requests: [quoted()] });
    const create = jest.fn(async () => ({
      externalOrderId: 'ifood-order-1',
      trackingUrl: null,
    }));
    const adapter = externalOrderAdapter(create);
    const h = buildService(prisma, adapter);

    await h.service.request(USER, {
      deliveryOrderId: 'delivery-1',
      quoteId: 'quote-1',
    });

    const input = adapter.buildShippingExternalOrderPayload.mock.calls[0][0];
    expect(input).toMatchObject({
      reference: { deliveryOrderId: 'delivery-1', code: '#D-1042' },
      quoteId: 'quote-1',
      customer: {
        name: 'Ana',
        // `CountryCode` e `AreaCode` sao campos SEPARADOS do lado de la.
        phone: { countryCode: '55', areaCode: '11', number: '999990000' },
      },
      // `MerchantFee` e a taxa que a CASA cobrou, em centavos inteiros.
      merchantFeeCents: 890,
      totalCents: 4_990,
    });
    expect(input.delivery.address).toMatchObject({
      street: 'Rua A',
      number: '100',
      district: 'Centro',
      city: 'Sao Paulo',
      state: 'SP',
      postalCode: '01234567',
      country: 'BR',
      latitude: -23.5,
      longitude: -46.6,
    });
    // Preco do item vem do PEDIDO interno, com o complemento somado — o Json da
    // entrega nao tem preco nenhum.
    expect(input.items).toEqual([
      {
        name: 'X-Salada',
        quantity: 2,
        unitPriceCents: 2_495,
        totalCents: 4_990,
        externalCode: 'SKU-1',
      },
    ]);
    // E o corpo que foi para a rede e o que o builder devolveu, sem remendo.
    expect(create).toHaveBeenCalledWith(expect.anything(), {
      built: true,
      input,
    });
  });

  it('dado faltando recusa ANTES da reserva, dizendo QUAL campo', async () => {
    const { prisma, requests } = buildPrisma({
      requests: [quoted({ addressNumber: null, addressPostalCode: null })],
    });
    const create = jest.fn();
    const h = buildService(prisma, externalOrderAdapter(create));

    await expect(
      h.service.request(USER, {
        deliveryOrderId: 'delivery-1',
        quoteId: 'quote-1',
      }),
    ).rejects.toMatchObject({
      response: {
        code: 'CHANNEL_SHIPPING_EXTERNAL_ORDER_INCOMPLETE',
        missing: ['NUMBER', 'POSTAL_CODE'],
      },
    });
    expect(create).not.toHaveBeenCalled();
    // Recusa de VALIDACAO nao pode prender a entrega em REQUESTED.
    expect(requests[0].status).toBe('QUOTED');
  });

  it('taxa de entrega ausente e LACUNA, nunca um zero enviado ao parceiro', async () => {
    const { prisma } = buildPrisma({
      requests: [quoted()],
      deliveries: [{ ...DELIVERY, deliveryFeeCents: null }],
    });
    const create = jest.fn();
    const h = buildService(prisma, externalOrderAdapter(create));

    await expect(
      h.service.request(USER, {
        deliveryOrderId: 'delivery-1',
        quoteId: 'quote-1',
      }),
    ).rejects.toMatchObject({
      response: { missing: ['MERCHANT_FEE'] },
    });
    expect(create).not.toHaveBeenCalled();
  });

  it('registro sem confirmacao marca REGISTRO — repetir duplicaria o pedido', async () => {
    const { prisma, requests } = buildPrisma({ requests: [quoted()] });
    const create = jest.fn(async () => {
      throw new Error('socket hang up');
    });
    const h = buildService(prisma, externalOrderAdapter(create));

    await expect(
      h.service.request(USER, {
        deliveryOrderId: 'delivery-1',
        quoteId: 'quote-1',
      }),
    ).rejects.toMatchObject({
      response: { code: 'CHANNEL_SHIPPING_EXTERNAL_ORDER_UNCONFIRMED' },
    });
    // Marca PROPRIA: pode existir um pedido no parceiro cujo id nunca chegou
    // aqui. "Aguarde o entregador" seria a instrucao errada.
    expect(requests[0].status).toBe('REQUESTED');
    expect(requests[0].failureReason).toMatch(
      /^RESPOSTA_NAO_CONFIRMADA_REGISTRO:/,
    );
    expect(requests[0].externalOrderId).toBeNull();
  });

  it('registro RECUSADO nao criou pedido: FAILED com o motivo do parceiro', async () => {
    const { prisma, requests } = buildPrisma({ requests: [quoted()] });
    const create = jest.fn(async () => ({
      unavailable: true as const,
      reason: 'ServiceAreaMismatch',
    }));
    const h = buildService(prisma, externalOrderAdapter(create));

    await expect(
      h.service.request(USER, {
        deliveryOrderId: 'delivery-1',
        quoteId: 'quote-1',
      }),
    ).rejects.toMatchObject({
      response: {
        code: 'CHANNEL_SHIPPING_EXTERNAL_ORDER_REFUSED',
        reason: 'ServiceAreaMismatch',
      },
    });
    expect(requests[0].status).toBe('FAILED');
    expect(requests[0].externalOrderId).toBeNull();
  });

  it('2xx sem identificador e resposta NAO confirmada — o pedido some daqui', async () => {
    const { prisma, requests } = buildPrisma({ requests: [quoted()] });
    const create = jest.fn(async () => ({
      externalOrderId: '',
      trackingUrl: null,
    }));
    const h = buildService(prisma, externalOrderAdapter(create));

    await expect(
      h.service.request(USER, {
        deliveryOrderId: 'delivery-1',
        quoteId: 'quote-1',
      }),
    ).rejects.toMatchObject({
      response: { code: 'CHANNEL_SHIPPING_EXTERNAL_ORDER_UNCONFIRMED' },
    });
    expect(requests[0].status).toBe('REQUESTED');
  });

  it('registrou e o entregador falhou: o id FICA — a retentativa nao registra de novo', async () => {
    const { prisma, requests } = buildPrisma({ requests: [quoted()] });
    const create = jest.fn(async () => ({
      externalOrderId: 'ifood-order-1',
      trackingUrl: 'https://meupedido.ifood.com.br/ifood-order-1',
    }));
    const requestDriver = jest.fn(async () => {
      throw new IntegrationAdapterError(
        'IFOOD_REQUEST_DRIVER_FAILED',
        'sem entregador',
        false,
      );
    });
    const h = buildService(prisma, externalOrderAdapter(create, requestDriver));

    await expect(
      h.service.request(USER, {
        deliveryOrderId: 'delivery-1',
        quoteId: 'quote-1',
      }),
    ).rejects.toMatchObject({
      response: { code: 'CHANNEL_SHIPPING_REQUEST_REFUSED' },
    });
    expect(requests[0].status).toBe('FAILED');
    // O pedido EXISTE no parceiro: perder o id criaria um segundo pedido para
    // o mesmo cliente na proxima tentativa.
    expect(requests[0].externalOrderId).toBe('ifood-order-1');
    expect(requests[0].trackingUrl).toBe(
      'https://meupedido.ifood.com.br/ifood-order-1',
    );

    // Segunda tentativa: caminho de PEDIR ENTREGADOR, sem registrar de novo.
    const again = jest.fn(async () => ({ accepted: true as const }));
    const second = buildService(prisma, externalOrderAdapter(create, again));
    await second.service.request(USER, {
      deliveryOrderId: 'delivery-1',
      quoteId: 'quote-1',
    });
    expect(create).toHaveBeenCalledTimes(1);
    expect(again).toHaveBeenCalledWith(
      expect.anything(),
      'ifood-order-1',
      'quote-1',
    );
  });

  it('recusa quando a entrega ganhou entregador da casa DEPOIS da cotacao', async () => {
    // Entre cotar e confirmar cabe outro tablet atribuindo o entregador da
    // casa: a checagem tem de estar nos dois pontos, nao so na cotacao.
    const { prisma, requests } = buildPrisma({
      requests: [quoted({ externalOrderId: 'ifood-order-9' })],
      deliveries: [
        {
          ...DELIVERY,
          status: DeliveryStatus.ASSIGNED,
          courierId: 'courier-9',
        },
      ],
    });
    const requestDriver = jest.fn();
    const h = buildService(prisma, { requestDriver });

    await expect(
      h.service.request(USER, {
        deliveryOrderId: 'delivery-1',
        quoteId: 'quote-1',
      }),
    ).rejects.toMatchObject({
      response: { code: 'CHANNEL_SHIPPING_OWN_COURIER_ASSIGNED' },
    });
    expect(requestDriver).not.toHaveBeenCalled();
    expect(requests[0].status).toBe('QUOTED');
  });

  it('pedido que ja existe no parceiro usa requestDriver', async () => {
    const { prisma, requests } = buildPrisma({
      requests: [quoted({ externalOrderId: 'ifood-order-9' })],
    });
    const requestDriver = jest.fn(async () => ({ accepted: true as const }));
    const h = buildService(prisma, { requestDriver });

    await h.service.request(USER, {
      deliveryOrderId: 'delivery-1',
      quoteId: 'quote-1',
    });

    expect(requestDriver).toHaveBeenCalledWith(
      expect.anything(),
      'ifood-order-9',
      'quote-1',
    );
    expect(requests[0].status).toBe('REQUESTED');
  });

  /**
   * `partner()` filtra o STATUS inline, mas o rebaixamento da matriz de
   * autoridade deixa a conexao ACTIVE — e chamar entregador e escrita no
   * provedor com frete pago pela casa. O kill switch unico tem de valer aqui
   * como no drain e nas escritas de merchant.
   */
  it('matriz rebaixada para espelho: 409 INTEGRATION_EFFECT_BLOCKED antes da reserva', async () => {
    const { prisma, requests } = buildPrisma({
      requests: [quoted({ externalOrderId: 'ifood-order-9' })],
      authorityPolicy: {
        authorityMode: 'CONTROL_PLANE_READ',
        ownsOrderLifecycle: false,
        ownsStockEffects: false,
        ownsKitchenTickets: false,
        ownsBilling: false,
        ownsFiscal: false,
      },
    });
    const requestDriver = jest.fn(async () => ({ accepted: true as const }));
    const h = buildService(prisma, { requestDriver });

    const attempt = h.service.request(USER, {
      deliveryOrderId: 'delivery-1',
      quoteId: 'quote-1',
    });
    await expect(attempt).rejects.toBeInstanceOf(ConflictException);
    await attempt.catch((error: ConflictException) => {
      expect(error.getResponse()).toMatchObject({
        code: 'INTEGRATION_EFFECT_BLOCKED',
        capability: 'COMMAND_PROVIDER',
        reason: 'authority_control_plane_read',
      });
    });
    expect(requestDriver).not.toHaveBeenCalled();
    // Antes da RESERVA: a linha continua QUOTED, nada preso em REQUESTED.
    expect(requests[0].status).toBe('QUOTED');
  });

  it('matriz sem linha (default restritivo) tambem recusa o Sob Demanda', async () => {
    const { prisma } = buildPrisma({
      requests: [quoted({ externalOrderId: 'ifood-order-9' })],
      authorityPolicy: null,
    });
    const requestDriver = jest.fn(async () => ({ accepted: true as const }));
    const h = buildService(prisma, { requestDriver });

    await expect(
      h.service.request(USER, {
        deliveryOrderId: 'delivery-1',
        quoteId: 'quote-1',
      }),
    ).rejects.toMatchObject({
      response: { code: 'INTEGRATION_EFFECT_BLOCKED' },
    });
    expect(requestDriver).not.toHaveBeenCalled();
  });

  it('cotacao EXPIRADA e recusada ANTES de chamar o parceiro', async () => {
    const { prisma } = buildPrisma({
      requests: [quoted({ quoteExpiresAt: new Date(Date.now() - 1_000) })],
    });
    const create = jest.fn();
    const h = buildService(prisma, externalOrderAdapter(create));

    await expect(
      h.service.request(USER, {
        deliveryOrderId: 'delivery-1',
        quoteId: 'quote-1',
      }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(create).not.toHaveBeenCalled();
  });

  it('quoteId diferente do gravado e recusado (a casa nao paga preco nao visto)', async () => {
    const { prisma } = buildPrisma({ requests: [quoted()] });
    const create = jest.fn();
    const h = buildService(prisma, externalOrderAdapter(create));

    await expect(
      h.service.request(USER, {
        deliveryOrderId: 'delivery-1',
        quoteId: 'quote-outra',
      }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(create).not.toHaveBeenCalled();
  });

  it('sem cotacao previa nao chama entregador', async () => {
    const { prisma } = buildPrisma({ requests: [] });
    const h = buildService(prisma, externalOrderAdapter(jest.fn()));

    await expect(
      h.service.request(USER, {
        deliveryOrderId: 'delivery-1',
        quoteId: 'quote-1',
      }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('segundo clique encontra REQUESTED e para — nunca dois motoboys', async () => {
    const { prisma } = buildPrisma({
      requests: [quoted({ status: 'REQUESTED' })],
    });
    const create = jest.fn();
    const h = buildService(prisma, externalOrderAdapter(create));

    await expect(
      h.service.request(USER, {
        deliveryOrderId: 'delivery-1',
        quoteId: 'quote-1',
      }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(create).not.toHaveBeenCalled();
  });

  it('recusa COMPROVADA do parceiro volta para FAILED com motivo', async () => {
    const { prisma, requests } = buildPrisma({
      requests: [quoted({ externalOrderId: 'ifood-order-9' })],
    });
    const requestDriver = jest.fn(async () => {
      // 4xx tipado do adapter: `retryable:false` prova que nada foi mobilizado.
      throw new IntegrationAdapterError(
        'IFOOD_SHIPPING_NO_DRIVER',
        'sem entregador',
        false,
      );
    });
    const h = buildService(prisma, { requestDriver });

    await expect(
      h.service.request(USER, {
        deliveryOrderId: 'delivery-1',
        quoteId: 'quote-1',
      }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(requests[0].status).toBe('FAILED');
    expect(requests[0].failureReason).toBe('IFOOD_SHIPPING_NO_DRIVER');
    expect(h.emitted.at(-1)).toMatchObject({ event: 'delivery.updated' });
  });

  it.each([
    [
      '5xx do parceiro',
      new IntegrationAdapterError(
        'IFOOD_REQUEST_DRIVER_FAILED',
        'HTTP 503',
        true,
      ),
    ],
    ['erro de rede cru (sem tipo)', new Error('socket hang up')],
  ])(
    'efeito DESCONHECIDO (%s) NAO vira FAILED: a linha fica REQUESTED',
    async (_label, error) => {
      const { prisma, requests } = buildPrisma({
        requests: [quoted({ externalOrderId: 'ifood-order-9' })],
      });
      const requestDriver = jest.fn(async () => {
        throw error;
      });
      const h = buildService(prisma, { requestDriver });

      await expect(
        h.service.request(USER, {
          deliveryOrderId: 'delivery-1',
          quoteId: 'quote-1',
        }),
      ).rejects.toBeInstanceOf(ConflictException);
      // FAILED liberaria um segundo pedido — e a corrida pode ter sido aceita
      // sem a resposta chegar. Dois motoboys no mesmo endereco e o unico erro
      // caro desta feature.
      expect(requests[0].status).toBe('REQUESTED');
      // Marca GENERICA: o pedido ja existia do outro lado, entao nao ha risco
      // de duplicar pedido — so de duplicar entregador.
      expect(requests[0].failureReason).toMatch(/^RESPOSTA_NAO_CONFIRMADA:/);
      expect(requests[0].failureReason).not.toMatch(/_REGISTRO:/);
    },
  );

  it('depois de um efeito desconhecido, chamar de novo e bloqueado', async () => {
    const { prisma } = buildPrisma({
      requests: [quoted({ externalOrderId: 'ifood-order-9' })],
    });
    const requestDriver = jest.fn(async () => {
      throw new Error('socket hang up');
    });
    const h = buildService(prisma, { requestDriver });

    await expect(
      h.service.request(USER, {
        deliveryOrderId: 'delivery-1',
        quoteId: 'quote-1',
      }),
    ).rejects.toBeInstanceOf(ConflictException);
    await expect(
      h.service.request(USER, {
        deliveryOrderId: 'delivery-1',
        quoteId: 'quote-1',
      }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(requestDriver).toHaveBeenCalledTimes(1);
  });

  it('adapter sem registro de pedido externo e parede honesta ANTES da reserva', async () => {
    const { prisma, requests } = buildPrisma({ requests: [quoted()] });
    // Adapter que sabe pedir entregador mas nao sabe REGISTRAR: a entrega que
    // nasceu aqui nao existe no parceiro, e chamar `requestDriver` com um id
    // que nao existe do outro lado so gastaria um 4xx.
    const h = buildService(prisma, { requestDriver: jest.fn() });

    await expect(
      h.service.request(USER, {
        deliveryOrderId: 'delivery-1',
        quoteId: 'quote-1',
      }),
    ).rejects.toMatchObject({
      response: { code: 'ADAPTER_WITHOUT_EXTERNAL_DELIVERY' },
    });
    // Nada reservado: a entrega nao fica presa em REQUESTED sem ninguem la.
    expect(requests[0].status).toBe('QUOTED');
  });
});

describe('ChannelShippingService.externalOrder', () => {
  const quotedRow = (overrides: AnyRecord = {}) => ({
    id: 'req-1',
    tenantId: 'tenant-1',
    branchId: 'branch-1',
    connectionId: 'conn-1',
    deliveryOrderId: 'delivery-1',
    externalOrderId: null,
    externalOrderAt: null,
    quoteId: 'quote-1',
    status: 'QUOTED',
    addressStreet: null,
    addressNumber: null,
    addressComplement: null,
    addressDistrict: null,
    addressCity: null,
    addressState: null,
    addressPostalCode: null,
    customerPhone: null,
    ...overrides,
  });

  it('sem rascunho, lista o que falta e ja aproveita o que a entrega tem', async () => {
    const { prisma } = buildPrisma({ requests: [] });
    const h = buildService(prisma, {});

    const result = await h.service.externalOrder(USER, 'delivery-1');

    expect(result.required).toBe(true);
    // Bairro e telefone a entrega ja tem; o resto o dono completa na tela.
    expect(result.draft.district).toBe('Centro');
    expect(result.draft.phone).toBe('5511999990000');
    expect(result.missing).toEqual([
      'STREET',
      'NUMBER',
      'CITY',
      'STATE',
      'POSTAL_CODE',
    ]);
    expect(result.merchantFeeCents).toBe(890);
    expect(result.items).toEqual([
      {
        name: 'X-Salada',
        quantity: 2,
        unitPriceCents: 2_495,
        externalCode: 'SKU-1',
      },
    ]);
  });

  it('entrega que NASCEU no parceiro nao tem o que registrar nem o que faltar', async () => {
    const { prisma } = buildPrisma({
      requests: [],
      links: [
        {
          tenantId: 'tenant-1',
          branchId: 'branch-1',
          orderId: 'order-1',
          externalId: 'ifood-order-7',
        },
      ],
    });
    const h = buildService(prisma, {});

    const result = await h.service.externalOrder(USER, 'delivery-1');

    expect(result.required).toBe(false);
    // Pedir CEP para um pedido do iFood que ja foi entregue uma vez com aquele
    // endereco seria trabalho inventado.
    expect(result.missing).toEqual([]);
    expect(result.externalOrderId).toBe('ifood-order-7');
  });

  it('entrega sem pedido interno: itens sem PRECO viram lacuna, nao um zero', async () => {
    const { prisma } = buildPrisma({
      requests: [],
      deliveries: [{ ...DELIVERY, orderId: null }],
    });
    const h = buildService(prisma, {});

    const result = await h.service.externalOrder(USER, 'delivery-1');

    expect(result.items).toEqual([
      {
        name: 'X-Salada',
        quantity: 2,
        unitPriceCents: null,
        externalCode: null,
      },
    ]);
    expect(result.missing).toContain('ITEM_PRICE');
  });

  it('salvar normaliza o que grava e recalcula o que ainda falta', async () => {
    const { prisma, requests } = buildPrisma({ requests: [quotedRow()] });
    const h = buildService(prisma, {});

    const result = await h.service.saveExternalOrder(USER, 'delivery-1', {
      street: '  Rua A  ',
      number: '100',
      city: 'Sao Paulo',
      state: 'sp',
      postalCode: '01234-567',
      district: 'Centro',
      phone: '(11) 99999-0000',
      complement: '   ',
    });

    expect(requests[0].addressStreet).toBe('Rua A');
    expect(requests[0].addressState).toBe('SP');
    expect(requests[0].addressPostalCode).toBe('01234567');
    expect(requests[0].customerPhone).toBe('5511999990000');
    // Vazio volta a ser NULL: "" passaria pela validacao e mandaria endereco
    // incompleto para o parceiro.
    expect(requests[0].addressComplement).toBeNull();
    expect(result.missing).toEqual([]);
  });

  it.each([
    ['UF que nao existe', { state: 'XX' }, 'STATE'],
    ['CEP com 7 digitos', { postalCode: '1234567' }, 'POSTAL_CODE'],
    ['telefone sem DDD', { phone: '99999-0000' }, 'PHONE'],
    ['celular que nao comeca com 9', { phone: '11899990000' }, 'PHONE'],
  ])(
    'campo preenchido e inutilizavel e RECUSADO com nome (%s)',
    async (_label, patch, gap) => {
      const { prisma, requests } = buildPrisma({ requests: [quotedRow()] });
      const h = buildService(prisma, {});

      await expect(
        h.service.saveExternalOrder(USER, 'delivery-1', {
          street: 'Rua A',
          number: '100',
          district: 'Centro',
          city: 'Sao Paulo',
          state: 'SP',
          postalCode: '01234567',
          phone: '11999990000',
          ...patch,
        }),
      ).rejects.toMatchObject({
        response: {
          code: 'CHANNEL_SHIPPING_EXTERNAL_ORDER_INVALID',
          invalid: [gap],
        },
      });
      // Nada gravado: um `null` silencioso faria o campo voltar ao valor antigo
      // na tela e o dono sairia achando que salvou.
      expect(requests[0].addressStreet).toBeNull();
    },
  );

  it('campo VAZIO nao e campo invalido — salvar parcial e o caso normal', async () => {
    const { prisma, requests } = buildPrisma({ requests: [quotedRow()] });
    const h = buildService(prisma, {});

    const result = await h.service.saveExternalOrder(USER, 'delivery-1', {
      street: 'Rua A',
      number: '100',
      district: 'Centro',
    });

    expect(requests[0].addressStreet).toBe('Rua A');
    expect(result.missing).toEqual(['CITY', 'STATE', 'POSTAL_CODE']);
  });

  it('sem cotacao nao ha onde guardar o rascunho', async () => {
    const { prisma } = buildPrisma({ requests: [] });
    const h = buildService(prisma, {});

    await expect(
      h.service.saveExternalOrder(USER, 'delivery-1', { number: '100' }),
    ).rejects.toMatchObject({
      response: { code: 'CHANNEL_SHIPPING_QUOTE_REQUIRED' },
    });
  });

  it('pedido ja registrado nao aceita reescrita: o que saiu daqui, saiu', async () => {
    const { prisma } = buildPrisma({
      requests: [quotedRow({ externalOrderId: 'ifood-order-1' })],
    });
    const h = buildService(prisma, {});

    await expect(
      h.service.saveExternalOrder(USER, 'delivery-1', { number: '999' }),
    ).rejects.toMatchObject({
      response: { code: 'CHANNEL_SHIPPING_EXTERNAL_ORDER_ALREADY_REGISTERED' },
    });
  });

  it('pedido VIVO nao aceita reescrita por baixo', async () => {
    const { prisma } = buildPrisma({
      requests: [quotedRow({ status: 'REQUESTED' })],
    });
    const h = buildService(prisma, {});

    await expect(
      h.service.saveExternalOrder(USER, 'delivery-1', { number: '999' }),
    ).rejects.toMatchObject({
      response: { code: 'CHANNEL_SHIPPING_REQUEST_ALREADY_LIVE' },
    });
  });
});

describe('ChannelShippingService.cancel', () => {
  const live = (overrides: AnyRecord = {}) => ({
    id: 'req-1',
    tenantId: 'tenant-1',
    branchId: 'branch-1',
    connectionId: 'conn-1',
    deliveryOrderId: 'delivery-1',
    externalOrderId: 'ifood-order-1',
    quoteId: 'quote-1',
    status: 'ASSIGNED',
    trackingUrl: null,
    failureReason: null,
    ...overrides,
  });

  it('cancela so o entregador e grava CANCELLED', async () => {
    const { prisma, requests } = buildPrisma({ requests: [live()] });
    const cancelRequestDriver = jest.fn(async () => ({ ok: true }));
    const h = buildService(prisma, { cancelRequestDriver });

    const result = await h.service.cancel(USER, 'req-1', 'cliente desistiu');

    expect(result).toEqual({ ok: true, status: 'CANCELLED' });
    expect(cancelRequestDriver).toHaveBeenCalledWith(
      expect.anything(),
      'ifood-order-1',
      'cliente desistiu',
    );
    expect(requests[0].status).toBe('CANCELLED');
  });

  it('ok:false ("nao havia entregador") encerra CANCELLED com o motivo do parceiro', async () => {
    const { prisma, requests } = buildPrisma({ requests: [live()] });
    const cancelRequestDriver = jest.fn(async () => ({
      ok: false,
      reason: 'OrderStatusInvalid: nenhum entregador alocado',
    }));
    const h = buildService(prisma, { cancelRequestDriver });

    await expect(h.service.cancel(USER, 'req-1')).resolves.toEqual({
      ok: true,
      status: 'CANCELLED',
    });
    // O mundo ja esta como o operador queria — mas o motivo fica escrito, senao
    // a tela sugere que a casa dispensou alguem que nunca existiu.
    expect(requests[0].failureReason).toBe(
      'OrderStatusInvalid: nenhum entregador alocado',
    );
  });

  it('recusa do parceiro NAO marca CANCELLED aqui', async () => {
    const { prisma, requests } = buildPrisma({ requests: [live()] });
    const cancelRequestDriver = jest.fn(async () => {
      throw Object.assign(new Error('tarde demais'), {
        code: 'IFOOD_CANCEL_TOO_LATE',
      });
    });
    const h = buildService(prisma, { cancelRequestDriver });

    await expect(h.service.cancel(USER, 'req-1')).rejects.toBeInstanceOf(
      ConflictException,
    );
    // O motoboy segue a caminho: a tela nao pode dizer que cancelou.
    expect(requests[0].status).toBe('ASSIGNED');
  });

  it('pedido que nao esta vivo e 409', async () => {
    const { prisma } = buildPrisma({
      requests: [live({ status: 'CANCELLED' })],
    });
    const h = buildService(prisma, { cancelRequestDriver: jest.fn() });

    await expect(h.service.cancel(USER, 'req-1')).rejects.toBeInstanceOf(
      ConflictException,
    );
  });
});

describe('applyChannelDriverRequestEvents', () => {
  const connection = {
    id: 'conn-1',
    tenantId: 'tenant-1',
    branchId: 'branch-1',
  };

  const requested = (overrides: AnyRecord = {}) => ({
    id: 'req-1',
    tenantId: 'tenant-1',
    branchId: 'branch-1',
    connectionId: 'conn-1',
    deliveryOrderId: 'delivery-1',
    externalOrderId: 'ifood-order-1',
    status: 'REQUESTED',
    failureReason: null,
    ...overrides,
  });

  it('REQUEST_DRIVER_SUCCESS e o UNICO caminho para ASSIGNED', async () => {
    const { prisma, requests } = buildPrisma({ requests: [requested()] });
    const sink: string[] = [];

    const applied = await applyChannelDriverRequestEvents(
      prisma as any,
      connection,
      [{ fullCode: 'REQUEST_DRIVER_SUCCESS', orderId: 'ifood-order-1' }],
      sink,
    );

    expect(applied).toBe(1);
    expect(requests[0].status).toBe('ASSIGNED');
    expect(sink).toEqual(['delivery-1']);
  });

  it('REQUEST_DRIVER_FAILED grava motivo LEGIVEL', async () => {
    const { prisma, requests } = buildPrisma({ requests: [requested()] });

    await applyChannelDriverRequestEvents(
      prisma as any,
      connection,
      [
        {
          fullCode: 'REQUEST_DRIVER_FAILED',
          orderId: 'ifood-order-1',
          metadata: { reason: 'Nenhum entregador disponivel na regiao' },
        },
      ],
      [],
    );

    expect(requests[0].status).toBe('FAILED');
    expect(requests[0].failureReason).toBe(
      'Nenhum entregador disponivel na regiao',
    );
  });

  it('falha sem motivo no payload ainda grava um motivo (nunca "falhou" mudo)', async () => {
    const { prisma, requests } = buildPrisma({ requests: [requested()] });

    await applyChannelDriverRequestEvents(
      prisma as any,
      connection,
      [{ fullCode: 'REQUEST_DRIVER_FAILED', orderId: 'ifood-order-1' }],
      [],
    );

    expect(requests[0].failureReason).toBe('REQUEST_DRIVER_FAILED');
  });

  it('nao ressuscita pedido ja CANCELLED pelo operador', async () => {
    const { prisma, requests } = buildPrisma({
      requests: [requested({ status: 'CANCELLED' })],
    });

    const applied = await applyChannelDriverRequestEvents(
      prisma as any,
      connection,
      [{ fullCode: 'REQUEST_DRIVER_SUCCESS', orderId: 'ifood-order-1' }],
      [],
    );

    expect(applied).toBe(0);
    expect(requests[0].status).toBe('CANCELLED');
  });

  it('evento repetido (polling reentrega ate o ack) nao conta duas vezes', async () => {
    const { prisma } = buildPrisma({ requests: [requested()] });
    const events = [
      { fullCode: 'REQUEST_DRIVER_SUCCESS', orderId: 'ifood-order-1' },
      { fullCode: 'REQUEST_DRIVER_SUCCESS', orderId: 'ifood-order-1' },
    ];

    const applied = await applyChannelDriverRequestEvents(
      prisma as any,
      connection,
      events,
      [],
    );

    expect(applied).toBe(1);
  });

  it('ignora eventos de outros grupos e payload nao-array', async () => {
    const { prisma, requests } = buildPrisma({ requests: [requested()] });

    expect(
      await applyChannelDriverRequestEvents(
        prisma as any,
        connection,
        [{ fullCode: 'ASSIGN_DRIVER', orderId: 'ifood-order-1' }],
        [],
      ),
    ).toBe(0);
    expect(
      await applyChannelDriverRequestEvents(
        prisma as any,
        connection,
        null,
        [],
      ),
    ).toBe(0);
    expect(requests[0].status).toBe('REQUESTED');
  });

  it('a escrita carrega tenant literal e o estado anterior', async () => {
    const { prisma } = buildPrisma({ requests: [requested()] });

    await applyChannelDriverRequestEvents(
      prisma as any,
      connection,
      [{ fullCode: 'REQUEST_DRIVER_SUCCESS', orderId: 'ifood-order-1' }],
      [],
    );

    expect(prisma.channelDriverRequest.updateMany).toHaveBeenCalledWith({
      where: {
        tenantId: 'tenant-1',
        connectionId: 'conn-1',
        externalOrderId: 'ifood-order-1',
        status: 'REQUESTED',
      },
      data: { status: 'ASSIGNED', failureReason: null },
    });
  });
});

describe('partnerDefinitelyRefused', () => {
  it('so o erro TIPADO com retryable=false prova que nada aconteceu', () => {
    expect(
      partnerDefinitelyRefused(
        new IntegrationAdapterError('IFOOD_X', 'recusado', false),
      ),
    ).toBe(true);
  });

  it.each([
    ['5xx tipado', new IntegrationAdapterError('IFOOD_X', 'HTTP 503', true)],
    ['erro sem tipo', new Error('socket hang up')],
    ['nao-erro', null],
    ['string', 'falhou'],
  ])('%s conta como efeito DESCONHECIDO (default seguro)', (_label, error) => {
    expect(partnerDefinitelyRefused(error)).toBe(false);
  });
});

describe('ChannelShippingService.state (o shape que a Central de Rotas le)', () => {
  it('sem pedido de entregador a resposta e null — estado normal, nao erro', async () => {
    const { prisma } = buildPrisma({ requests: [] });
    const h = buildService(prisma, {});

    await expect(h.service.state(USER, 'delivery-1')).resolves.toBeNull();
  });

  it('devolve o pedido PLANO com safeDeliveryScore junto', async () => {
    const { prisma } = buildPrisma({
      requests: [
        {
          id: 'req-1',
          tenantId: 'tenant-1',
          branchId: 'branch-1',
          connectionId: 'conn-1',
          deliveryOrderId: 'delivery-1',
          externalOrderId: 'ifood-order-1',
          quoteId: 'quote-1',
          feeCents: 1_290,
          etaMinutes: 30,
          quoteExpiresAt: null,
          status: 'ASSIGNED',
          trackingUrl: 'https://meupedido.ifood.com.br/ifood-order-1',
          failureReason: null,
          requestedByUserId: 'user-1',
          createdAt: new Date('2026-07-31T12:00:00.000Z'),
          updatedAt: new Date('2026-07-31T12:05:00.000Z'),
        },
      ],
    });
    const fetchSafeDeliveryScore = jest.fn(async () => ({
      unavailable: false,
      score: 87,
      rules: [],
    }));
    const h = buildService(prisma, { fetchSafeDeliveryScore });

    const result = await h.service.state(USER, 'delivery-1');

    // PLANO: um envelope {request, safeDelivery} faria a tela procurar
    // `status` no lugar errado e nunca mostrar o entregador.
    expect(result).toMatchObject({
      id: 'req-1',
      status: 'ASSIGNED',
      trackingUrl: 'https://meupedido.ifood.com.br/ifood-order-1',
      safeDeliveryScore: 87,
    });
  });

  it('score indisponivel vira null, nunca um numero inventado', async () => {
    const { prisma } = buildPrisma({
      requests: [
        {
          id: 'req-1',
          tenantId: 'tenant-1',
          branchId: 'branch-1',
          connectionId: 'conn-1',
          deliveryOrderId: 'delivery-1',
          externalOrderId: 'ifood-order-1',
          quoteId: 'quote-1',
          feeCents: null,
          etaMinutes: null,
          quoteExpiresAt: null,
          status: 'REQUESTED',
          trackingUrl: null,
          failureReason: null,
          requestedByUserId: null,
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      ],
    });
    // 200 com corpo `null` e o que a sonda mediu em TODOS os pedidos: 2xx sem
    // score e "nao ha score", nao um objeto vazio para exibir.
    const fetchSafeDeliveryScore = jest.fn(async () => ({
      unavailable: true,
      reason: 'NO_SCORE',
    }));
    const h = buildService(prisma, { fetchSafeDeliveryScore });

    const result = await h.service.state(USER, 'delivery-1');

    expect(result?.safeDeliveryScore).toBeNull();
  });
});

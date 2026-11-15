import { OrderOrigin, OrderChannel, OrderStatus } from '@prisma/client';
import type { JwtPayload } from '../auth/auth.types';
import type { AuditLogService } from '../audit/audit.service';
import type { PrismaService } from '../database/prisma.service';
import type { ReportsService } from '../reports/reports.service';
import { DocumentsService } from './documents.service';

/**
 * A comanda e o documento que o analista da homologacao confere IMPRESSO:
 * pedido de canal precisa do bloco ENTREGA inteiro, e pedido da casa precisa
 * preservar itens e modificadores sem inventar um canal externo.
 */

const USER = {
  sub: 'user-1',
  tenantId: 'tenant-1',
  branchId: 'branch-1',
} as unknown as JwtPayload;

const BRANCH = {
  name: 'Célula Zero',
  timezone: 'America/Sao_Paulo',
  currency: 'BRL',
  locale: 'pt-BR',
};

type Harness = {
  service: DocumentsService;
  prisma: {
    kitchenTicket: { findFirst: jest.Mock };
    integrationExternalRecord: { findFirst: jest.Mock };
    branch: { findFirst: jest.Mock };
    user: { findUnique: jest.Mock };
  };
};

function harness(): Harness {
  const prisma = {
    paymentReversal: { findMany: jest.fn().mockResolvedValue([]) },
    kitchenTicket: { findFirst: jest.fn() },
    integrationExternalRecord: { findFirst: jest.fn() },
    branch: { findFirst: jest.fn().mockResolvedValue(BRANCH) },
    user: { findUnique: jest.fn().mockResolvedValue(null) },
  };
  const service = new DocumentsService(
    prisma as unknown as PrismaService,
    {} as AuditLogService,
    {} as ReportsService,
  );
  return { service, prisma };
}

function baseTicket(order: Record<string, unknown>) {
  return {
    id: 'ticket-abcdef-1',
    cancelledAt: null,
    createdAt: new Date('2026-08-21T14:58:00.000Z'),
    kitchenStation: { name: 'Chapa', type: 'KITCHEN' },
    order: {
      id: 'order-1234567',
      code: null,
      origin: OrderOrigin.INTERNAL,
      channel: OrderChannel.DINE_IN,
      originRef: null,
      customerName: null,
      customerPhone: null,
      fulfillmentNote: null,
      createdBy: 'user-1',
      sentAt: new Date('2026-08-21T14:58:00.000Z'),
      session: { table: { code: '12' } },
      channelLink: null,
      ...order,
    },
    items: [
      {
        orderItem: {
          cancelledAt: null,
          quantity: 2,
          notes: 'sem picles',
          product: { name: 'X-Burger' },
          modifiers: [{ groupNameSnapshot: 'Ponto', nameSnapshot: 'Ao ponto' }],
        },
      },
    ],
  };
}

const IFOOD_LINK = {
  connectionId: 'conn-1',
  externalId: 'ext-uuid-1',
  pickupCode: '9876',
  customerPhoneLocalizer: '12345678',
  deliveredBy: 'IFOOD',
  orderTiming: 'SCHEDULED',
  scheduledTo: new Date('2026-08-21T22:00:00.000Z'),
  preparationStartAt: new Date('2026-08-21T21:20:00.000Z'),
  customerDocument: '12345678901',
  paymentContext: {
    methods: [
      { method: 'CASH', brand: null, prepaid: false, changeForCents: 10000 },
    ],
  },
  benefits: [{ valueCents: 500, sponsor: 'IFOOD', description: 'Cupom 5' }],
};

const MIRROR_PAYLOAD = {
  displayId: '3683',
  customerName: 'Maria Silva',
  customerPhone: '0800 007 0110',
  deliveredBy: 'IFOOD',
  deliveryObservations: 'Deixar na portaria\nNão tocar a campainha',
  orderObservations: 'Sem talher',
  deliveryAddress: {
    formatted: 'Rua TESTE, 999',
    neighborhood: 'Centro',
    complement: 'Ap 12',
    reference: 'Portão azul',
    latitude: 0,
    longitude: 0,
  },
  orderTiming: 'SCHEDULED',
  scheduledTo: '2026-08-21T22:00:00.000Z',
  scheduledToEnd: '2026-08-21T22:30:00.000Z',
  preparationStartAt: '2026-08-21T21:20:00.000Z',
};

describe('DocumentsService.ticket — comanda da casa', () => {
  it('inclui origem e atendimento sem inventar canal externo', async () => {
    const h = harness();
    h.prisma.kitchenTicket.findFirst.mockResolvedValue(baseTicket({}));

    const envelope = await h.service.ticket(USER, 'ticket-abcdef-1', 'KITCHEN');
    const data = envelope.data;

    expect(envelope.type).toBe('KITCHEN_TICKET');
    expect(data).toEqual({
      ticketCode: 'K-TICKET',
      station: 'Chapa',
      table: '12',
      orderCode: '#ORDER-',
      attendant: null,
      origin: OrderOrigin.INTERNAL,
      channelType: OrderChannel.DINE_IN,
      billCode: null,
      customerName: null,
      orderNotes: null,
      sentAt: '2026-08-21T14:58:00.000Z',
      scheduledFor: null,
      promisedBy: null,
      itemCount: 2,
      items: [
        {
          quantity: 2,
          name: 'X-Burger',
          notes: 'sem picles',
          modifiers: [{ group: 'Ponto', name: 'Ao ponto' }],
        },
      ],
    });
    expect('channel' in data).toBe(false);
    // Pedido da casa nao le espelho de canal.
    expect(h.prisma.integrationExternalRecord.findFirst).not.toHaveBeenCalled();
  });
});

describe('DocumentsService.ticket — aviso de alteracao do pedido', () => {
  it('o aviso RETIRAR nasce cancelado e mesmo assim sai, com os itens que sairam', async () => {
    const h = harness();
    const ticket = baseTicket({ status: OrderStatus.IN_PREPARATION });
    Object.assign(ticket, {
      status: 'CANCELLED',
      cancelledAt: new Date('2026-11-06T22:10:00.000Z'),
      changeKind: 'REMOVAL',
    });
    ticket.items = [
      {
        orderItem: {
          cancelledAt: new Date('2026-11-06T22:10:00.000Z'),
          status: 'CANCELLED',
          quantity: 1,
          notes: null,
          product: { name: 'Calabresa' },
          modifiers: [],
        },
      },
    ] as never;
    h.prisma.kitchenTicket.findFirst.mockResolvedValue(ticket);

    const { data } = await h.service.ticket(USER, 'ticket-abcdef-1', 'KITCHEN');

    expect(data.change).toEqual({
      kind: 'REMOVAL',
      replaces: null,
      title: 'RETIRAR',
      hint: 'NÃO faça os itens abaixo. O resto continua valendo.',
    });
    expect(data.items).toEqual([
      { quantity: 1, name: 'Calabresa', notes: null, modifiers: [] },
    ]);
  });

  it('o aviso CANCELADO sai mesmo com o pedido cancelado', async () => {
    const h = harness();
    const ticket = baseTicket({
      status: OrderStatus.CANCELLED,
      cancelledAt: new Date('2026-11-06T22:10:00.000Z'),
    });
    Object.assign(ticket, {
      status: 'CANCELLED',
      cancelledAt: new Date('2026-11-06T22:10:00.000Z'),
      changeKind: 'CANCELLATION',
    });
    h.prisma.kitchenTicket.findFirst.mockResolvedValue(ticket);
    const { data } = await h.service.ticket(USER, 'ticket-abcdef-1', 'KITCHEN');
    expect(data.change?.kind).toBe('CANCELLATION');
  });

  it('a comanda normal cancelada continua recusada', async () => {
    const h = harness();
    const ticket = baseTicket({});
    Object.assign(ticket, { status: 'CANCELLED', changeKind: null });
    h.prisma.kitchenTicket.findFirst.mockResolvedValue(ticket);
    await expect(
      h.service.ticket(USER, 'ticket-abcdef-1', 'KITCHEN'),
    ).rejects.toThrow('Esta comanda foi cancelada');
  });
});

describe('DocumentsService.ticket — pizza meio a meio e QUANDO', () => {
  it('os sabores saem como metades e o agendado leva a hora combinada', async () => {
    const h = harness();
    const ticket = baseTicket({
      channel: OrderChannel.TAKEAWAY,
      session: null,
      code: '#R-4F8EE0',
      promisedAt: new Date('2026-11-06T22:30:00.000Z'),
      promisedDeadlineAt: new Date('2026-11-06T22:30:00.000Z'),
    });
    ticket.items = [
      {
        orderItem: {
          cancelledAt: null,
          quantity: 1,
          notes: null,
          product: {
            name: 'Pizza Doce Grande (8 pedaços) - 1 ou 2 sabores',
            builderKind: 'HALF_AND_HALF',
          },
          modifiers: [
            {
              groupNameSnapshot: 'Sabores doces (grande)',
              nameSnapshot: 'Abacaxi',
              quantity: 1,
              modifier: {
                modifierGroup: {
                  builderRole: 'HALVES',
                  pricingMode: 'MAX_OF_SELECTED',
                },
              },
            },
            {
              groupNameSnapshot: 'Sabores doces (grande)',
              nameSnapshot: 'Banoffee',
              quantity: 1,
              modifier: {
                modifierGroup: {
                  builderRole: 'HALVES',
                  pricingMode: 'MAX_OF_SELECTED',
                },
              },
            },
          ],
        },
      },
    ] as never;
    h.prisma.kitchenTicket.findFirst.mockResolvedValue(ticket);

    const { data } = await h.service.ticket(USER, 'ticket-abcdef-1', 'KITCHEN');

    expect(data.items).toEqual([
      {
        quantity: 1,
        name: 'Pizza Doce Grande (8 pedaços)',
        notes: null,
        modifiers: [],
        flavors: [
          { portion: '1/2', name: 'Abacaxi' },
          { portion: '1/2', name: 'Banoffee' },
        ],
      },
    ]);
    expect(data.scheduledFor).toBe('2026-11-06T22:30:00.000Z');
    // Agendado nao repete o prazo: a hora combinada ja e a promessa.
    expect(data.promisedBy).toBeNull();
  });

  it('pedido para agora leva o prazo prometido ao cliente', async () => {
    const h = harness();
    h.prisma.kitchenTicket.findFirst.mockResolvedValue(
      baseTicket({
        promisedAt: null,
        promisedDeadlineAt: new Date('2026-08-21T15:38:00.000Z'),
      }),
    );
    const { data } = await h.service.ticket(USER, 'ticket-abcdef-1', 'KITCHEN');
    expect(data.scheduledFor).toBeNull();
    expect(data.promisedBy).toBe('2026-08-21T15:38:00.000Z');
  });

  it('entrega lancada no painel: prazo e via do entregador vem da DeliveryOrder', async () => {
    const h = harness();
    h.prisma.kitchenTicket.findFirst.mockResolvedValue(
      baseTicket({
        channel: OrderChannel.DELIVERY,
        session: null,
        code: '#D-6D6DE2',
        customerName: 'Mariana Lopes',
        promisedAt: null,
        promisedDeadlineAt: null,
      }),
    );
    const deliveryOrder = {
      findFirst: jest.fn().mockResolvedValue({
        promisedAt: null,
        promisedDeadlineAt: new Date('2026-08-21T15:40:00.000Z'),
        customerName: 'Mariana Lopes',
        phone: '(15) 99812-3344',
        addressLine: 'Rua Humberto de Campos, 210',
        neighborhood: null,
        latitude: -23.4976,
        longitude: -47.4578,
        distanceMeters: 3100,
        totalCents: 8790,
        paymentStatus: 'PENDING',
        paymentMethod: null,
        amountReceivedCents: null,
        changeCents: 0,
      }),
    };
    (h.prisma as unknown as Record<string, unknown>).deliveryOrder =
      deliveryOrder;

    const { data } = await h.service.ticket(USER, 'ticket-abcdef-1', 'KITCHEN');

    expect(data.scheduledFor).toBeNull();
    expect(data.promisedBy).toBe('2026-08-21T15:40:00.000Z');
    expect(data.courier).toMatchObject({
      orderCode: '#D-6D6DE2',
      source: 'STORE',
      customerPhone: '(15) 99812-3344',
      address: { line: 'Rua Humberto de Campos, 210' },
      payment: { kind: 'UNKNOWN', totalCents: 8790 },
    });
    expect(deliveryOrder.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { tenantId: 'tenant-1', orderId: 'order-1234567' },
      }),
    );
  });
});

describe('DocumentsService.ticket — valores na comanda', () => {
  it('retirada leva preco da linha, adicional e o bloco de valores da conta', async () => {
    const h = harness();
    const ticket = baseTicket({
      channel: OrderChannel.TAKEAWAY,
      session: null,
      code: '#R-7A21C0',
      subtotalCents: 7000,
      totalCents: 7000,
    });
    ticket.items = [
      {
        orderItem: {
          cancelledAt: null,
          quantity: 2,
          notes: null,
          unitPriceCents: 3500,
          product: { name: 'X-Burguer' },
          modifiers: [
            {
              groupNameSnapshot: 'Adicionais',
              nameSnapshot: 'Bacon',
              quantity: 1,
              priceCents: 500,
            },
          ],
        },
      },
    ] as never;
    h.prisma.kitchenTicket.findFirst.mockResolvedValue(ticket);
    const billFind = jest.fn().mockResolvedValue({
      subtotalCents: 7000,
      discountCents: 0,
      totalCents: 7000,
      paidCents: 0,
      items: [
        {
          orderItemId: 'oi-1',
          nameSnapshot: 'X-Burguer',
          quantity: 2,
          totalCents: 7000,
        },
      ],
      payments: [],
    });
    Object.assign(h.prisma as unknown as Record<string, unknown>, {
      bill: { findFirst: billFind },
      publicOrderTicket: { findFirst: jest.fn().mockResolvedValue(null) },
      deliveryOrder: { findFirst: jest.fn().mockResolvedValue(null) },
    });

    const { data } = await h.service.ticket(USER, 'ticket-abcdef-1', 'KITCHEN');

    expect(data.items[0]).toMatchObject({
      totalCents: 7000,
      modifiers: [{ group: 'Adicionais', name: 'Bacon', priceCents: 500 }],
    });
    expect(data.charge).toMatchObject({
      kind: 'FULL',
      totalCents: 7000,
      status: 'TO_CHARGE',
      dueCents: 7000,
    });
    expect(billFind).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { tenantId: 'tenant-1', orderId: 'order-1234567' },
      }),
    );
  });

  it('o telefone do cliente vai para a comanda (o iFood tem o dele no bloco ENTREGA)', async () => {
    const h = harness();
    h.prisma.kitchenTicket.findFirst.mockResolvedValue(
      baseTicket({
        channel: OrderChannel.TAKEAWAY,
        session: null,
        customerName: 'eloa',
        customerPhone: ' (15) 99812-3344 ',
      }),
    );
    const { data } = await h.service.ticket(USER, 'ticket-abcdef-1', 'KITCHEN');
    expect(data.customerName).toBe('eloa');
    expect(data.customerPhone).toBe('(15) 99812-3344');
  });

  it('mesa nao le a conta nem poe preco na comanda', async () => {
    const h = harness();
    h.prisma.kitchenTicket.findFirst.mockResolvedValue(baseTicket({}));
    const billFind = jest.fn();
    Object.assign(h.prisma as unknown as Record<string, unknown>, {
      bill: { findFirst: billFind },
    });
    const { data } = await h.service.ticket(USER, 'ticket-abcdef-1', 'KITCHEN');
    expect('charge' in data).toBe(false);
    expect('totalCents' in data.items[0]).toBe(false);
    expect(billFind).not.toHaveBeenCalled();
  });
});

describe('DocumentsService.ticket — contexto de produção', () => {
  it('identifica autor do pedido, comanda, origem, pedido e observações sem vazar outro tenant', async () => {
    const h = harness();
    h.prisma.kitchenTicket.findFirst.mockResolvedValue(
      baseTicket({
        code: '#M-ABC123',
        createdBy: 'waiter-original',
        customerName: 'Cliente A',
        fulfillmentNote: 'Entrada primeiro\nSem talheres',
        session: { table: { code: '12' }, bill: { id: 'bill-123456' } },
      }),
    );
    h.prisma.user.findUnique.mockResolvedValue({
      name: 'Garçom que registrou',
    });
    const result = await h.service.ticket(USER, 'ticket-abcdef-1', 'KITCHEN');
    expect(result.data).toMatchObject({
      orderCode: '#M-ABC123',
      attendant: 'Garçom que registrou',
      billCode: 'B-BILL-1',
      customerName: 'Cliente A',
      orderNotes: 'Entrada primeiro\nSem talheres',
      origin: 'INTERNAL',
      channelType: 'DINE_IN',
    });
    expect(h.prisma.user.findUnique).toHaveBeenCalledWith({
      where: { id: 'waiter-original', tenantId: USER.tenantId },
      select: { name: true },
    });
    expect(h.prisma.kitchenTicket.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: 'ticket-abcdef-1',
          tenantId: USER.tenantId,
          branchId: USER.branchId,
        },
      }),
    );
  });

  it('recusa ticket cancelado e não imprime uma comanda com todos os itens cancelados', async () => {
    const h = harness();
    h.prisma.kitchenTicket.findFirst.mockResolvedValue({
      ...baseTicket({}),
      status: 'CANCELLED',
    });
    await expect(
      h.service.ticket(USER, 'ticket-abcdef-1', 'KITCHEN'),
    ).rejects.toThrow('cancelada');
    const ticket = baseTicket({});
    ticket.items[0].orderItem.cancelledAt = new Date() as never;
    h.prisma.kitchenTicket.findFirst.mockResolvedValue(ticket);
    await expect(
      h.service.ticket(USER, 'ticket-abcdef-1', 'KITCHEN'),
    ).rejects.toThrow('itens ativos');
  });
});

describe('DocumentsService.ticket — comanda de pedido iFood', () => {
  it('monta o bloco ENTREGA com vinculo + espelho: displayId, cliente, localizador, coleta, endereco c/ referencia, pagamento, cupom, CPF, janela e observacoes', async () => {
    const h = harness();
    h.prisma.kitchenTicket.findFirst.mockResolvedValue(
      baseTicket({
        code: '3683',
        origin: OrderOrigin.IFOOD,
        originRef: 'ext-uuid-1',
        customerName: 'Maria Silva',
        customerPhone: '0800 007 0110',
        fulfillmentNote:
          'Entrega: Rua TESTE, 999 (Ap 12 · Centro)\nObs.: Deixar na portaria\nNão tocar a campainha\nLogistica do parceiro — entregador do iFood.\nPago no aplicativo — NAO cobrar na entrega.',
        session: null,
        channelLink: IFOOD_LINK,
      }),
    );
    h.prisma.integrationExternalRecord.findFirst.mockResolvedValue({
      payload: MIRROR_PAYLOAD,
    });

    const envelope = await h.service.ticket(USER, 'ticket-abcdef-1', 'KITCHEN');
    const data = envelope.data;

    // O espelho e lido pelo vinculo (conexao + id externo), o mais recente.
    expect(h.prisma.integrationExternalRecord.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          connectionId: 'conn-1',
          externalId: 'ext-uuid-1',
          committedAt: { not: null },
        }) as unknown,
        orderBy: { committedAt: 'desc' },
      }),
    );
    expect(data.table).toBe('3683');
    expect(data.channel).toEqual({
      provider: 'IFOOD',
      displayId: '3683',
      customerName: 'Maria Silva',
      customerPhone: '0800 007 0110',
      localizer: '12345678',
      pickupCode: '9876',
      deliveredBy: 'IFOOD',
      address: {
        line: 'Rua TESTE, 999',
        complement: 'Ap 12',
        neighborhood: 'Centro',
        reference: 'Portão azul',
      },
      payment: [
        { method: 'CASH', brand: null, prepaid: false, changeForCents: 10000 },
      ],
      benefits: [{ valueCents: 500, sponsor: 'IFOOD', description: 'Cupom 5' }],
      customerDocument: '12345678901',
      schedule: {
        orderTiming: 'SCHEDULED',
        scheduledTo: '2026-08-21T22:00:00.000Z',
        scheduledToEnd: '2026-08-21T22:30:00.000Z',
        preparationStartAt: '2026-08-21T21:20:00.000Z',
      },
      deliveryObservations: 'Deixar na portaria\nNão tocar a campainha',
      orderObservations: 'Sem talher',
    });
  });

  it('sem espelho, cai para a nota do pedido: endereco e observacoes (multilinha) sobrevivem; o que so o espelho tem fica null', async () => {
    const h = harness();
    h.prisma.kitchenTicket.findFirst.mockResolvedValue(
      baseTicket({
        code: '3683',
        origin: OrderOrigin.IFOOD,
        originRef: 'ext-uuid-1',
        customerName: 'Maria Silva',
        fulfillmentNote:
          'Entrega: Rua TESTE, 999 (Ap 12 · Centro)\nObs.: Deixar na portaria\nNão tocar a campainha\nLogistica do parceiro — entregador do iFood.\nTaxa de entrega: R$ 5,00',
        session: null,
        channelLink: { ...IFOOD_LINK, deliveredBy: null },
      }),
    );
    h.prisma.integrationExternalRecord.findFirst.mockResolvedValue(null);

    const envelope = await h.service.ticket(USER, 'ticket-abcdef-1', 'KITCHEN');
    const channel = envelope.data.channel;

    expect(channel?.address).toEqual({
      line: 'Rua TESTE, 999 (Ap 12 · Centro)',
      complement: null,
      neighborhood: null,
      reference: null,
    });
    expect(channel?.deliveryObservations).toBe(
      'Deixar na portaria\nNão tocar a campainha',
    );
    // "Logistica do parceiro" na nota = entregador do iFood.
    expect(channel?.deliveredBy).toBe('IFOOD');
    // Fim da janela so existe no espelho: sem ele, null (nunca inventado).
    expect(channel?.schedule?.scheduledToEnd).toBeNull();
    expect(channel?.schedule?.scheduledTo).toBe('2026-08-21T22:00:00.000Z');
  });

  it('pedido iFood sem vinculo e sem nota: bloco presente, tudo null, sem lancar', async () => {
    const h = harness();
    h.prisma.kitchenTicket.findFirst.mockResolvedValue(
      baseTicket({
        code: '77',
        origin: OrderOrigin.IFOOD,
        session: null,
        channelLink: null,
      }),
    );

    const envelope = await h.service.ticket(USER, 'ticket-abcdef-1', 'KITCHEN');
    const channel = envelope.data.channel;

    expect(h.prisma.integrationExternalRecord.findFirst).not.toHaveBeenCalled();
    expect(channel).toEqual({
      provider: 'IFOOD',
      displayId: '77',
      customerName: null,
      customerPhone: null,
      localizer: null,
      pickupCode: null,
      deliveredBy: null,
      address: null,
      payment: [],
      benefits: [],
      customerDocument: null,
      schedule: null,
      deliveryObservations: null,
      orderObservations: null,
    });
  });
});

/**
 * A COMANDA IMPRESSA NA ORDEM DO CARDAPIO (14/11/2026). Na Dom Vitorio a
 * comanda de "2 Pizzas Classicas" saiu com a 2a pizza antes da 1a e a borda
 * de uma no meio dos sabores da outra: as opcoes do item nascem juntas, com o
 * MESMO `createdAt`, e voltam do banco na ordem do uuid. O banco aqui devolve
 * as opcoes nesse formato e nessa ordem (2a pizza, borda da 1a, 1a pizza),
 * com a posicao de cada uma e os passos do produto. Dentro do passo da 2a
 * pizza o uuid e o alfabeto poem a Marguerita antes da Mucarela; so o
 * `sortOrder` diz o contrario. Os sabores da pizza do montador saem das
 * opcoes e viram metades (`ticket-item-layout.ts`): a ordem deles tambem e a
 * do cardapio.
 */
describe('DocumentsService.ticket — opcoes na ordem do cardapio', () => {
  const MESMA_HORA = new Date('2026-11-14T23:34:00.000Z');
  const VINCULADO = new Date('2026-10-01T12:00:00.000Z');
  const passo = (modifierGroupId: string, sortOrder: number) => ({
    id: `vinculo-${modifierGroupId}`,
    modifierGroupId,
    sortOrder,
    createdAt: VINCULADO,
  });
  const opcao = (
    id: string,
    grupo: string,
    nome: string,
    modifierGroupId: string,
    sortOrder: number,
    builderRole = 'STANDARD',
    pricingMode = 'ADDITIVE',
  ) => ({
    id,
    orderItemId: 'item-pizza',
    modifierId: `mod-${id}`,
    groupNameSnapshot: grupo,
    nameSnapshot: nome,
    priceCents: 0,
    quantity: 1,
    createdAt: MESMA_HORA,
    modifier: {
      modifierGroupId,
      sortOrder,
      modifierGroup: { builderRole, pricingMode },
    },
  });
  const SABORES_1 = '1a pizza classica - sabores';
  const BORDA_1 = '1a pizza classica - borda';
  const SABORES_2 = '2a pizza classica - sabores';
  const DOCES = 'Sabores doces (grande)';

  function comandaDoBanco() {
    const ticket = baseTicket({});
    ticket.items = [
      {
        orderItem: {
          cancelledAt: null,
          quantity: 1,
          notes: null,
          product: {
            name: '2 Pizzas Classicas',
            // Embaralhados: a posicao vem do `sortOrder`.
            modifierGroups: [
              passo('segunda-sabores', 2),
              passo('primeira-sabores', 0),
              passo('primeira-borda', 1),
            ],
          },
          modifiers: [
            opcao('0a', SABORES_2, 'Marguerita', 'segunda-sabores', 6),
            opcao('1b', BORDA_1, 'Sem borda', 'primeira-borda', 2),
            opcao('2c', SABORES_1, 'Cala Catu', 'primeira-sabores', 2),
            opcao('3d', SABORES_2, 'Muçarela', 'segunda-sabores', 4),
          ],
        },
      },
      {
        orderItem: {
          cancelledAt: null,
          quantity: 1,
          notes: null,
          product: {
            name: 'Pizza Doce Grande (8 pedaços) - 1 ou 2 sabores',
            builderKind: 'HALF_AND_HALF',
            modifierGroups: [passo('sabores-doces', 0)],
          },
          // O uuid e o alfabeto poem o Abacaxi primeiro; o grupo, o Banoffee.
          modifiers: [
            opcao(
              '4e',
              DOCES,
              'Abacaxi',
              'sabores-doces',
              3,
              'HALVES',
              'MAX_OF_SELECTED',
            ),
            opcao(
              '5f',
              DOCES,
              'Banoffee',
              'sabores-doces',
              1,
              'HALVES',
              'MAX_OF_SELECTED',
            ),
          ],
        },
      },
    ] as never;
    return ticket;
  }

  it('os itens e os sabores do montador saem na ordem do cardapio, e a consulta pede as posicoes', async () => {
    const h = harness();
    h.prisma.kitchenTicket.findFirst.mockResolvedValue(comandaDoBanco());

    const { data } = await h.service.ticket(USER, 'ticket-abcdef-1', 'KITCHEN');

    expect(data.items).toEqual([
      {
        quantity: 1,
        name: '2 Pizzas Classicas',
        notes: null,
        modifiers: [
          { group: SABORES_1, name: 'Cala Catu' },
          { group: BORDA_1, name: 'Sem borda' },
          { group: SABORES_2, name: 'Muçarela' },
          { group: SABORES_2, name: 'Marguerita' },
        ],
      },
      {
        quantity: 1,
        name: 'Pizza Doce Grande (8 pedaços)',
        notes: null,
        modifiers: [],
        flavors: [
          { portion: '1/2', name: 'Banoffee' },
          { portion: '1/2', name: 'Abacaxi' },
        ],
      },
    ]);

    // Sem estes campos o banco de verdade nao traz a posicao, e a ordenacao
    // vira a ordem de chegada (a do uuid).
    type No = { [chave: string]: No };
    const [[args]] = h.prisma.kitchenTicket.findFirst.mock
      .calls as unknown as Array<[No]>;
    const orderItem = args.include.items.include.orderItem.include;
    expect(orderItem.product).toEqual({
      include: {
        modifierGroups: {
          select: {
            id: true,
            modifierGroupId: true,
            sortOrder: true,
            createdAt: true,
          },
        },
      },
    });
    expect(orderItem.modifiers.include.modifier).toEqual({
      select: {
        modifierGroupId: true,
        sortOrder: true,
        modifierGroup: { select: { builderRole: true, pricingMode: true } },
      },
    });
  });
});

/**
 * =====================================================================
 * A FOLHA DE CAIXA CONFERE CONTRA A GAVETA, LÍQUIDA DE ESTORNO
 * =====================================================================
 *
 * O resumo de caixa é o papel que o operador segura enquanto conta as notas. Ele
 * somava o dinheiro BRUTO enquanto a tela e a coluna `expectedCashCents` já
 * mostravam o líquido — então, no fim de todo turno em que alguém devolveu
 * dinheiro em espécie, a folha acusava um furo do tamanho exato da devolução.
 */
function caixaHarness(register: Record<string, unknown>) {
  const prisma = {
    paymentReversal: { findMany: jest.fn().mockResolvedValue([]) },
    cashRegister: { findFirst: jest.fn().mockResolvedValue(register) },
    branch: { findFirst: jest.fn().mockResolvedValue(BRANCH) },
    user: { findUnique: jest.fn().mockResolvedValue(null) },
  };
  const service = new DocumentsService(
    prisma as unknown as PrismaService,
    {} as AuditLogService,
    {} as ReportsService,
  );
  return { service, prisma };
}

const CAIXA_BASE = {
  id: 'reg-1',
  name: 'Caixa 1',
  status: 'CLOSED',
  openedBy: 'user-1',
  closedBy: 'user-1',
  openedAt: new Date('2026-08-28T12:00:00.000Z'),
  closedAt: new Date('2026-08-28T23:00:00.000Z'),
  openingAmountCents: 20_000,
  closingAmountCents: 63_000,
  expectedCashCents: null,
  differenceCents: null,
  note: null,
  movements: [],
};

describe('DocumentsService.cashSummary — estorno no meio do turno', () => {
  it('o recebido em espécie sai LÍQUIDO do que voltou ao cliente', async () => {
    const h = caixaHarness({
      ...CAIXA_BASE,
      paymentRecords: [
        {
          method: 'CASH',
          amountCents: 50_000,
          reversals: [
            { amountCents: 7_000, createdAt: new Date('2026-08-28T20:00:00Z') },
          ],
        },
      ],
    });

    const doc = await h.service.cashSummary(USER, 'reg-1');
    const data = (doc as { data: Record<string, unknown> }).data;
    const drawer = data.drawer as Record<string, number>;

    expect(drawer.cashReceived).toBe(43_000);
    // E o esperado desce junto: é ele que o operador compara com as notas.
    expect(drawer.expected).toBe(20_000 + 43_000);
    expect(drawer.difference).toBe(0);
  });

  it('a folha DIZ quanto voltou, em vez de esconder na subtração', async () => {
    // Um total menor sem explicação na folha é a segunda pior forma de errar:
    // o dono procura o furo que não existe.
    const h = caixaHarness({
      ...CAIXA_BASE,
      paymentRecords: [
        {
          method: 'CASH',
          amountCents: 50_000,
          reversals: [
            { amountCents: 7_000, createdAt: new Date('2026-08-28T20:00:00Z') },
          ],
        },
      ],
    });

    const doc = await h.service.cashSummary(USER, 'reg-1');
    const data = (doc as { data: Record<string, unknown> }).data;

    expect(data.reversedCents).toBe(7_000);
    expect(data.payments).toContainEqual(
      expect.objectContaining({
        method: 'CASH',
        amountCents: 43_000,
        reversedCents: 7_000,
      }),
    );
  });

  it('forma INTEIRAMENTE estornada continua na folha, e não some', async () => {
    /*
     * O CONTRAPESO. Filtrar por líquido > 0 apagaria do papel o fato de que ali
     * entrou e saiu dinheiro — e sumir é pior do que mostrar zero: o operador
     * que lembra de ter recebido no Pix e não o encontra na folha conclui que a
     * folha está quebrada.
     */
    const h = caixaHarness({
      ...CAIXA_BASE,
      paymentRecords: [
        { method: 'CASH', amountCents: 50_000, reversals: [] },
        {
          method: 'PIX_EXTERNAL',
          amountCents: 9_000,
          reversals: [
            { amountCents: 9_000, createdAt: new Date('2026-08-28T20:00:00Z') },
          ],
        },
      ],
    });

    const doc = await h.service.cashSummary(USER, 'reg-1');
    const data = (doc as { data: Record<string, unknown> }).data;

    expect(data.payments).toContainEqual(
      expect.objectContaining({
        method: 'PIX_EXTERNAL',
        amountCents: 0,
        reversedCents: 9_000,
      }),
    );
    // O Pix estornado NÃO toca a gaveta: só CASH entra no dinheiro em espécie.
    expect((data.drawer as Record<string, number>).cashReceived).toBe(50_000);
  });

  it('turno sem estorno nenhum imprime exatamente como antes', async () => {
    // A outra metade da promessa: a correção não pode ter mudado a folha do dia
    // normal, que é a esmagadora maioria delas.
    const h = caixaHarness({
      ...CAIXA_BASE,
      paymentRecords: [{ method: 'CASH', amountCents: 43_000, reversals: [] }],
    });

    const doc = await h.service.cashSummary(USER, 'reg-1');
    const data = (doc as { data: Record<string, unknown> }).data;

    expect((data.drawer as Record<string, number>).cashReceived).toBe(43_000);
    expect(data.reversedCents).toBe(0);
    expect(data.payments).toEqual([
      {
        method: 'CASH',
        count: 1,
        grossCents: 43_000,
        amountCents: 43_000,
        reversedCents: 0,
        reversedCount: 0,
      },
    ]);
  });
});

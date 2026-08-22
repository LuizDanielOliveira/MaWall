import { OrderOrigin } from '@prisma/client';
import type { JwtPayload } from '../auth/auth.types';
import type { AuditLogService } from '../audit/audit.service';
import type { PrismaService } from '../database/prisma.service';
import type { ReportsService } from '../reports/reports.service';
import { DocumentsService } from './documents.service';
import type { TicketDocumentData } from './documents.types';

/**
 * A comanda e o documento que o analista da homologacao confere IMPRESSO:
 * pedido de canal precisa do bloco ENTREGA inteiro, e pedido da casa precisa
 * continuar exatamente como era (sem nem a chave `channel`).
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
    kitchenTicket: { findFirst: jest.fn() },
    integrationExternalRecord: { findFirst: jest.fn() },
    branch: { findFirst: jest.fn(async () => BRANCH) },
    user: { findUnique: jest.fn(async () => null) },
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
          modifiers: [
            { groupNameSnapshot: 'Ponto', nameSnapshot: 'Ao ponto' },
          ],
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
  it('continua identica: sem a chave `channel` e com MESA no rotulo', async () => {
    const h = harness();
    h.prisma.kitchenTicket.findFirst.mockResolvedValue(baseTicket({}));

    const envelope = await h.service.ticket(USER, 'ticket-abcdef-1', 'KITCHEN');
    const data = envelope.data as TicketDocumentData;

    expect(envelope.type).toBe('KITCHEN_TICKET');
    expect(data).toEqual({
      ticketCode: 'K-TICKET',
      station: 'Chapa',
      table: '12',
      orderCode: '#ORDER-',
      attendant: null,
      sentAt: '2026-08-21T14:58:00.000Z',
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
    const data = envelope.data as TicketDocumentData;

    // O espelho e lido pelo vinculo (conexao + id externo), o mais recente.
    expect(h.prisma.integrationExternalRecord.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          connectionId: 'conn-1',
          externalId: 'ext-uuid-1',
          committedAt: { not: null },
        }),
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
    const channel = (envelope.data as TicketDocumentData).channel;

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
    const channel = (envelope.data as TicketDocumentData).channel;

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

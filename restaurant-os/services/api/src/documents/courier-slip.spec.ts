import { OrderChannel, OrderOrigin, PaymentMethod } from '@prisma/client';
import { loadCourierSlip, storePaymentOf } from './courier-slip';
import type { DocumentEnvelope, TicketDocumentData } from './documents.types';
import { renderEnvelopeToEscPos } from '../printing/escpos-documents';
import { encodeCp860 } from '../printing/escpos-encoder';

/*
 * VIA DO ENTREGADOR NA ENTREGA DO PAINEL (06/11/2026). A Caserita, no primeiro
 * dia real: "pedido balcao quando for entrega ... imprimir entrega e cozinha
 * igual e normalmente por link publico". Ate aqui so o cardapio digital
 * ganhava a via; a entrega lancada pela equipe saia so com a comanda.
 */

const TENANT = 'tenant-1';
const delivery = {
  customerName: '  Mariana Lopes ',
  phone: '(15) 99812-3344',
  addressLine: 'Rua Humberto de Campos, 210 - Vila Progresso, Sorocaba - SP',
  neighborhood: null,
  latitude: -23.4976,
  longitude: -47.4578,
  distanceMeters: 3100,
  totalCents: 8790,
  paymentStatus: 'PENDING',
  paymentMethod: null as PaymentMethod | null,
  amountReceivedCents: null as number | null,
  changeCents: 0,
};

function reader(
  options: {
    firstTicketId?: string;
    delivery?: typeof delivery | null;
    publicTicket?: Record<string, unknown> | null;
  } = {},
) {
  const calls = { deliveryWhere: null as unknown, publicCalled: false };
  return {
    calls,
    client: {
      kitchenTicket: {
        findFirst: jest.fn(async () => ({
          id: options.firstTicketId ?? 'ticket-1',
        })),
      },
      deliveryOrder: {
        findFirst: jest.fn(async (args: { where: unknown }) => {
          calls.deliveryWhere = args.where;
          return options.delivery === undefined ? delivery : options.delivery;
        }),
      },
      publicOrderTicket: {
        findFirst: jest.fn(async () => {
          calls.publicCalled = true;
          return options.publicTicket ?? null;
        }),
      },
    },
  };
}

const order = (
  origin: OrderOrigin,
  channel: OrderChannel = OrderChannel.DELIVERY,
) => ({ id: 'order-abcdef12', origin, channel, code: '#D-6D6DE2' });

const load = (r: ReturnType<typeof reader>, o = order(OrderOrigin.INTERNAL)) =>
  loadCourierSlip(r.client as never, {
    tenantId: TENANT,
    ticketId: 'ticket-1',
    itemCount: 3,
    order: o,
  });

describe('loadCourierSlip — entrega lancada no painel', () => {
  it('monta a via com os dados da DeliveryOrder do pedido', async () => {
    const r = reader();
    const slip = await load(r);
    expect(r.calls.deliveryWhere).toEqual({
      tenantId: TENANT,
      orderId: 'order-abcdef12',
    });
    expect(r.calls.publicCalled).toBe(false);
    expect(slip).toEqual({
      orderCode: '#D-6D6DE2',
      itemCount: 3,
      source: 'STORE',
      customerName: 'Mariana Lopes',
      customerPhone: '(15) 99812-3344',
      address: {
        line: 'Rua Humberto de Campos, 210 - Vila Progresso, Sorocaba - SP',
        complement: null,
        district: null,
        city: null,
        reference: null,
      },
      latitude: -23.4976,
      longitude: -47.4578,
      distanceMeters: 3100,
      customerNote: null,
      // Sem forma registrada na hora da comanda: cobra o total e confirma.
      payment: {
        kind: 'UNKNOWN',
        totalCents: 8790,
        cashTenderedCents: null,
        cashChangeCents: null,
      },
    });
  });

  it('so a PRIMEIRA comanda do pedido leva a via', async () => {
    expect(await load(reader({ firstTicketId: 'ticket-0' }))).toBeNull();
  });

  it('sem DeliveryOrder, sem via (e sem lancar)', async () => {
    expect(await load(reader({ delivery: null }))).toBeNull();
  });

  it('nunca lanca: erro de leitura vira comanda sem via', async () => {
    const r = reader();
    r.client.deliveryOrder.findFirst.mockRejectedValueOnce(new Error('db'));
    await expect(load(r)).resolves.toBeNull();
  });

  it('retirada, balcao e mesa do painel nao ganham via', async () => {
    for (const channel of [
      OrderChannel.TAKEAWAY,
      OrderChannel.COUNTER,
      OrderChannel.DINE_IN,
    ]) {
      expect(
        await load(reader(), order(OrderOrigin.INTERNAL, channel)),
      ).toBeNull();
    }
  });

  it('iFood fica de fora: a comanda dele ja tem o bloco do parceiro', async () => {
    const r = reader();
    expect(await load(r, order(OrderOrigin.IFOOD))).toBeNull();
    expect(r.client.kitchenTicket.findFirst).not.toHaveBeenCalled();
  });

  it('cardapio digital continua lendo o ticket publico', async () => {
    const r = reader({ publicTicket: null });
    expect(await load(r, order(OrderOrigin.PUBLIC_LINK))).toBeNull();
    expect(r.calls.publicCalled).toBe(true);
    expect(r.client.deliveryOrder.findFirst).not.toHaveBeenCalled();
  });
});

describe('storePaymentOf — pagamento da entrega do painel', () => {
  const base = {
    paymentStatus: 'PENDING',
    paymentMethod: null as PaymentMethod | null,
    totalCents: 5000,
    amountReceivedCents: null as number | null,
    changeCents: 0,
  };

  it.each([
    [PaymentMethod.CREDIT_MACHINE, 'CARD'],
    [PaymentMethod.DEBIT_MACHINE, 'CARD'],
    [PaymentMethod.CARD_TERMINAL_CREDIT, 'CARD'],
    [PaymentMethod.PIX_EXTERNAL, 'PIX'],
    [PaymentMethod.VOUCHER, 'VOUCHER'],
    [PaymentMethod.COURTESY, 'PREPAID'],
    [PaymentMethod.PENDING, 'UNKNOWN'],
  ])('%s vira %s', (method, kind) => {
    expect(storePaymentOf({ ...base, paymentMethod: method }).kind).toBe(kind);
  });

  it('ja pago (PREPAID) nao cobra nada', () => {
    expect(storePaymentOf({ ...base, paymentStatus: 'PREPAID' }).kind).toBe(
      'PREPAID',
    );
  });

  it('dinheiro com troco leva quanto o cliente da e o troco', () => {
    expect(
      storePaymentOf({
        ...base,
        paymentMethod: PaymentMethod.CASH,
        amountReceivedCents: 10000,
        changeCents: 5000,
      }),
    ).toEqual({
      kind: 'CASH',
      totalCents: 5000,
      cashTenderedCents: 10000,
      cashChangeCents: 5000,
    });
  });
});

describe('via da entrega do painel no papel', () => {
  const { decodeEscPos } =
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    require('../../../../apps/desktop/src/security.cjs') as {
      decodeEscPos: (base64: string, role: string) => Buffer;
    };
  const latin = (value: string) =>
    Buffer.from(encodeCp860(value)).toString('latin1');

  async function envelope(
    payment: Partial<typeof delivery> = {},
  ): Promise<DocumentEnvelope> {
    const slip = await load(reader({ delivery: { ...delivery, ...payment } }));
    const data: TicketDocumentData = {
      ticketCode: 'K-6D6DE2',
      station: 'Cozinha',
      table: '#D-6D6DE2',
      orderCode: '#D-6D6DE2',
      attendant: 'Maycon',
      origin: 'INTERNAL',
      channelType: 'DELIVERY',
      customerName: 'Mariana Lopes',
      orderNotes: delivery.addressLine,
      sentAt: '2026-11-06T21:22:00.000Z',
      promisedBy: '2026-11-06T22:02:00.000Z',
      itemCount: 3,
      items: [
        { quantity: 1, name: 'X-Salada', notes: null, modifiers: [] },
        { quantity: 2, name: 'Coca-Cola 2 litros', notes: null, modifiers: [] },
      ],
      ...(slip ? { courier: slip } : {}),
    };
    return {
      type: 'KITCHEN_TICKET',
      title: 'Comanda Cozinha',
      issuedAt: '2026-11-06T21:22:30.000Z',
      layout: 'thermal-80mm',
      branch: {
        name: 'Sabor que Vicia',
        timezone: 'America/Sao_Paulo',
        currency: 'BRL',
        locale: 'pt-BR',
      },
      footer: [],
      data,
    };
  }

  it('sai a comanda e, cortada, a via com endereco, telefone e valor', async () => {
    const text = Buffer.from(renderEnvelopeToEscPos(await envelope())).toString(
      'latin1',
    );
    const [comanda, via] = text.split('\x1dVB\x00');
    expect(comanda).toContain('ENTREGA');
    expect(comanda).toMatch(/Prazo do cliente\s+06\/11, 19:02/);
    expect(via).toContain('VIA DO ENTREGADOR');
    expect(via).toContain('ENTREGA #D-6D6DE2');
    expect(via).toContain('Mariana Lopes');
    expect(via).toContain('(15) 99812-3344');
    // A rua sai em letra larga, 21 colunas por linha.
    expect(via).toContain('Rua Humberto de');
    expect(via).toContain('Campos, 210');
    // Sem QR no perfil do Desktop, sem "aponte a camera".
    expect(via).not.toContain('APONTE');
    expect(via).toContain('COBRAR NA ENTREGA');
    expect(via).toContain('R$ 87,90');
    expect(via).toContain('Confirmar com a loja');
  });

  it('ja pago na loja nao diz "cardapio digital"', async () => {
    const text = Buffer.from(
      renderEnvelopeToEscPos(await envelope({ paymentStatus: 'PREPAID' })),
    ).toString('latin1');
    expect(text).toContain(latin('NÃO COBRAR NADA DO CLIENTE'));
    expect(text).toContain('Pago na loja');
    expect(text).not.toContain(latin('cardápio digital'));
  });

  it('passa no validador do MaWall Desktop instalado', async () => {
    const bytes = renderEnvelopeToEscPos(await envelope());
    expect(() =>
      decodeEscPos(Buffer.from(bytes).toString('base64'), 'kitchen'),
    ).not.toThrow();
  });
});

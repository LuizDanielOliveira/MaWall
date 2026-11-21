import { OrderChannel, OrderOrigin, OrderStatus } from '@prisma/client';
import type { JwtPayload } from '../auth/auth.types';
import type { PrismaService } from '../database/prisma.service';
import type { ReportQueryDto } from './dto/report-query.dto';
import { ReportsService } from './reports.service';

const USER: JwtPayload = {
  sub: 'u1',
  tenantId: 't1',
  branchId: 'b1',
  email: 'owner@example.test',
};
const QUERY: ReportQueryDto = { from: '2026-07-01', to: '2026-07-31' };

type ChannelLinkFixture = {
  grossCents: number | null;
  deliveryFeeCents: number | null;
  commissionCents: number | null;
  paymentFeeCents: number | null;
  netCents: number | null;
  financeSource: string | null;
};

type ChannelItemFixture = {
  quantity: number;
  unitPriceCents: number;
  productId: string;
  deliveredAt: Date | null;
  product: { name: string; costCents: number };
};

type ChannelOrderFixture = {
  id: string;
  origin: OrderOrigin;
  channel: OrderChannel;
  status: OrderStatus;
  totalCents: number | null;
  subtotalCents: number | null;
  createdAt: Date;
  sentAt: Date | null;
  channelLink: ChannelLinkFixture | null;
  items: ChannelItemFixture[];
};

type FindManyArgs = {
  where: {
    tenantId: string;
    branchId: string;
    createdAt: { gte: Date; lt: Date };
    session?: unknown;
  };
};

function at(iso: string) {
  return new Date(iso);
}

function order(
  overrides: Partial<ChannelOrderFixture> = {},
): ChannelOrderFixture {
  return {
    id: overrides.id ?? 'o1',
    origin: OrderOrigin.IFOOD,
    channel: OrderChannel.DELIVERY,
    status: OrderStatus.DELIVERED,
    totalCents: 5000,
    subtotalCents: 5000,
    createdAt: at('2026-07-10T12:00:00Z'),
    sentAt: at('2026-07-10T12:02:00Z'),
    // Sem vinculo de canal por padrao: e o caso do pedido interno/link
    // publico, que nao paga comissao.
    channelLink: null,
    items: [
      {
        quantity: 2,
        unitPriceCents: 2500,
        productId: 'p1',
        deliveredAt: at('2026-07-10T12:30:00Z'),
        product: { name: 'Pizza', costCents: 800 },
      },
    ],
    ...overrides,
  };
}

/** Financeiro congelado no ChannelOrderLink, como o Prisma o devolve. */
function link(overrides: Partial<ChannelLinkFixture> = {}): ChannelLinkFixture {
  return {
    grossCents: 5000,
    deliveryFeeCents: 500,
    commissionCents: 600,
    paymentFeeCents: null,
    netCents: 4400,
    financeSource: 'ESTIMATE',
    ...overrides,
  };
}

function subject(orders: ChannelOrderFixture[]) {
  const findMany = jest
    .fn<Promise<ChannelOrderFixture[]>, [FindManyArgs]>()
    .mockResolvedValue(orders);
  const prisma = {
    branch: {
      findUnique: jest.fn().mockResolvedValue({
        id: USER.branchId,
        tenantId: USER.tenantId,
        locale: 'pt-BR',
        currency: 'BRL',
        timezone: 'America/Sao_Paulo',
      }),
    },
    order: { findMany },
  } as unknown as PrismaService;
  return { service: new ReportsService(prisma), findMany };
}

describe('ReportsService.channels', () => {
  it('separa receita, ticket e volume por origem comercial', async () => {
    const { service } = subject([
      order({ id: 'a', origin: OrderOrigin.IFOOD, totalCents: 5000 }),
      order({ id: 'b', origin: OrderOrigin.IFOOD, totalCents: 3000 }),
      order({
        id: 'c',
        origin: OrderOrigin.INTERNAL,
        channel: OrderChannel.DINE_IN,
        totalCents: 2000,
      }),
    ]);

    const report = await service.channels(USER, QUERY);
    const ifood = report.channels.find((c) => c.origin === OrderOrigin.IFOOD)!;
    const internal = report.channels.find(
      (c) => c.origin === OrderOrigin.INTERNAL,
    )!;

    expect(ifood.orders).toBe(2);
    expect(ifood.revenueCents).toBe(8000);
    expect(ifood.averageTicketCents).toBe(4000);
    expect(internal.revenueCents).toBe(2000);
    expect(report.totals.revenueCents).toBe(10000);
    // 8000/10000 — o dono precisa saber quanto do faturamento depende do canal.
    expect(ifood.revenueSharePercent).toBe(80);
  });

  it('nao conta pedido cancelado como receita', async () => {
    const { service } = subject([
      order({ id: 'a', totalCents: 5000 }),
      order({ id: 'b', status: OrderStatus.CANCELLED, totalCents: 9999 }),
    ]);

    const report = await service.channels(USER, QUERY);
    const ifood = report.channels[0];
    expect(ifood.revenueCents).toBe(5000);
    expect(ifood.orders).toBe(1);
    expect(ifood.cancelledOrders).toBe(1);
    // 1 de 2 que chegaram, nao 1 de 1 concluido.
    expect(ifood.cancellationRate).toBe(50);
    expect(ifood.itemsSold).toBe(2);
  });

  it('devolve zero em vez de NaN quando o canal so teve cancelamento', async () => {
    const { service } = subject([
      order({ status: OrderStatus.CANCELLED, totalCents: 4000 }),
    ]);
    const ifood = await service
      .channels(USER, QUERY)
      .then((r) => r.channels[0]);

    expect(ifood.orders).toBe(0);
    expect(ifood.revenueCents).toBe(0);
    expect(ifood.averageTicketCents).toBe(0);
    expect(ifood.marginPercent).toBe(0);
    expect(Number.isFinite(ifood.cancellationRate)).toBe(true);
    expect(ifood.cancellationRate).toBe(100);
  });

  it('mede aceite e entrega pela mediana, imune a um pedido esquecido', async () => {
    const { service } = subject([
      order({
        id: 'a',
        createdAt: at('2026-07-10T12:00:00Z'),
        sentAt: at('2026-07-10T12:01:00Z'),
      }),
      order({
        id: 'b',
        createdAt: at('2026-07-10T12:00:00Z'),
        sentAt: at('2026-07-10T12:03:00Z'),
      }),
      order({
        id: 'c',
        createdAt: at('2026-07-10T12:00:00Z'),
        // Esquecido a noite toda: destruiria a media, nao move a mediana.
        sentAt: at('2026-07-11T04:00:00Z'),
      }),
    ]);

    const ifood = await service
      .channels(USER, QUERY)
      .then((r) => r.channels[0]);
    expect(ifood.medianAcceptanceSeconds).toBe(180);
  });

  it('so mede entrega quando TODOS os itens sairam', async () => {
    const { service } = subject([
      order({
        items: [
          {
            quantity: 1,
            unitPriceCents: 1000,
            productId: 'p1',
            deliveredAt: at('2026-07-10T12:20:00Z'),
            product: { name: 'A', costCents: 0 },
          },
          {
            quantity: 1,
            unitPriceCents: 1000,
            productId: 'p2',
            deliveredAt: null,
            product: { name: 'B', costCents: 0 },
          },
        ],
      }),
    ]);
    const ifood = await service
      .channels(USER, QUERY)
      .then((r) => r.channels[0]);
    expect(ifood.medianFulfillmentSeconds).toBeNull();
  });

  it('usa o ultimo item entregue como marco de conclusao', async () => {
    const { service } = subject([
      order({
        createdAt: at('2026-07-10T12:00:00Z'),
        items: [
          {
            quantity: 1,
            unitPriceCents: 1000,
            productId: 'p1',
            deliveredAt: at('2026-07-10T12:10:00Z'),
            product: { name: 'A', costCents: 0 },
          },
          {
            quantity: 1,
            unitPriceCents: 1000,
            productId: 'p2',
            deliveredAt: at('2026-07-10T12:25:00Z'),
            product: { name: 'B', costCents: 0 },
          },
        ],
      }),
    ]);
    const ifood = await service
      .channels(USER, QUERY)
      .then((r) => r.channels[0]);
    expect(ifood.medianFulfillmentSeconds).toBe(25 * 60);
  });

  it('calcula margem descontando o custo do produto', async () => {
    const { service } = subject([order({ totalCents: 5000 })]);
    const ifood = await service
      .channels(USER, QUERY)
      .then((r) => r.channels[0]);
    // 2 unidades x 800 de custo.
    expect(ifood.costCents).toBe(1600);
    expect(ifood.marginCents).toBe(3400);
    expect(ifood.marginPercent).toBe(68);
  });

  it('lista os produtos mais vendidos dentro de cada canal', async () => {
    const { service } = subject([
      order({
        id: 'a',
        items: [
          {
            quantity: 1,
            unitPriceCents: 1000,
            productId: 'p1',
            deliveredAt: null,
            product: { name: 'Barato', costCents: 0 },
          },
          {
            quantity: 3,
            unitPriceCents: 4000,
            productId: 'p2',
            deliveredAt: null,
            product: { name: 'Caro', costCents: 0 },
          },
        ],
      }),
    ]);
    const ifood = await service
      .channels(USER, QUERY)
      .then((r) => r.channels[0]);
    expect(ifood.topProducts[0]).toMatchObject({
      productId: 'p2',
      name: 'Caro',
      quantity: 3,
      revenueCents: 12000,
    });
  });

  it('quebra tambem por canal de atendimento dentro da origem', async () => {
    const { service } = subject([
      order({ id: 'a', channel: OrderChannel.DELIVERY }),
      order({ id: 'b', channel: OrderChannel.DELIVERY }),
      order({ id: 'c', channel: OrderChannel.TAKEAWAY }),
    ]);
    const ifood = await service
      .channels(USER, QUERY)
      .then((r) => r.channels[0]);
    expect(ifood.byChannel).toEqual([
      { channel: OrderChannel.DELIVERY, orders: 2, revenueCents: 10_000 },
      { channel: OrderChannel.TAKEAWAY, orders: 1, revenueCents: 5000 },
    ]);
  });

  it('byChannel traz o dinheiro de cada canal: o salao (mesa pelos itens) separado do balcao dentro do INTERNAL', async () => {
    const { service } = subject([
      // Mesa: total zero gravado, 3 x 12,00 nos itens.
      order({
        id: 'mesa',
        origin: OrderOrigin.INTERNAL,
        channel: OrderChannel.DINE_IN,
        totalCents: 0,
        items: [
          {
            quantity: 3,
            unitPriceCents: 1200,
            productId: 'p1',
            deliveredAt: null,
            product: { name: 'Pizza', costCents: 0 },
          },
        ],
      }),
      order({
        id: 'balcao',
        origin: OrderOrigin.INTERNAL,
        channel: OrderChannel.TAKEAWAY,
        totalCents: 2500,
      }),
      order({
        id: 'balcao-cancelado',
        origin: OrderOrigin.INTERNAL,
        channel: OrderChannel.TAKEAWAY,
        status: OrderStatus.CANCELLED,
        totalCents: 9000,
      }),
    ]);
    const report = await service.channels(USER, QUERY);
    const interno = report.channels.find(
      (row) => row.origin === OrderOrigin.INTERNAL,
    );

    expect(interno?.byChannel).toEqual([
      { channel: OrderChannel.DINE_IN, orders: 1, revenueCents: 3600 },
      { channel: OrderChannel.TAKEAWAY, orders: 1, revenueCents: 2500 },
    ]);
    // A soma por canal fecha com a receita da origem: nada some nem duplica.
    expect(
      interno?.byChannel.reduce((sum, row) => sum + row.revenueCents, 0),
    ).toBe(interno?.revenueCents);
  });

  it('corta pelo createdAt do pedido, nao pelo fechamento de conta', async () => {
    const { service, findMany } = subject([]);
    await service.channels(USER, QUERY);
    // Pedido de marketplace nao tem sessao nem conta: filtrar por conta
    // fechada zeraria o canal inteiro.
    const args = findMany.mock.calls.at(0)?.at(0);
    if (!args) throw new Error('Expected reports query to call findMany.');
    const { where } = args;
    expect(where.createdAt).toEqual({
      gte: new Date('2026-07-01T03:00:00.000Z'),
      lt: new Date('2026-08-01T03:00:00.000Z'),
    });
    expect(where.session).toBeUndefined();
    expect(where).toMatchObject({ tenantId: 't1', branchId: 'b1' });
  });

  it('devolve estrutura vazia sem quebrar quando nao ha pedido', async () => {
    const { service } = subject([]);
    const report = await service.channels(USER, QUERY);
    expect(report.channels).toEqual([]);
    expect(report.totals).toEqual({
      orders: 0,
      cancelledOrders: 0,
      revenueCents: 0,
    });
  });

  /**
   * O financeiro por canal e uma ESTIMATIVA congelada no ChannelOrderLink (a
   * comissao real nao existe via API do parceiro). O que os testes protegem:
   * null nunca virar zero — mostrar "R$ 0 de taxa" quando ninguem configurou a
   * comissao esconderia exatamente o custo que este relatorio existe para
   * revelar.
   */
  it('soma bruto, comissao, taxa de entrega e liquido dos vinculos de canal', async () => {
    const { service } = subject([
      order({ id: 'a', channelLink: link() }),
      order({
        id: 'b',
        channelLink: link({
          grossCents: 3000,
          deliveryFeeCents: 0,
          commissionCents: 360,
          netCents: 2640,
        }),
      }),
    ]);

    const ifood = await service
      .channels(USER, QUERY)
      .then((r) => r.channels[0]);
    expect(ifood.finance).toEqual({
      grossCents: 8000,
      commissionCents: 960,
      deliveryFeeCents: 500,
      paymentFeeCents: null,
      netCents: 7040,
      ordersWithoutCommission: 0,
      ordersWithoutTotal: 0,
      reconciledOrders: 0,
    });
  });

  it('soma a taxa de pagamento so dos vinculos que a informaram', async () => {
    const { service } = subject([
      order({ id: 'a', channelLink: link({ paymentFeeCents: 160 }) }),
      order({ id: 'b', channelLink: link({ paymentFeeCents: 96 }) }),
      // Prepaid desconhecido: taxa null e "nao sei" — fora da soma, sem
      // contador de aviso novo (ordersWithoutCommission segue sendo o unico).
      order({ id: 'c', channelLink: link({ paymentFeeCents: null }) }),
    ]);
    const ifood = await service
      .channels(USER, QUERY)
      .then((r) => r.channels[0]);
    expect(ifood.finance!.paymentFeeCents).toBe(256);
    expect(ifood.finance!.ordersWithoutCommission).toBe(0);
  });

  it('conta os pedidos conciliados no parceiro (financeSource=PARTNER)', async () => {
    const { service } = subject([
      order({ id: 'a', channelLink: link({ financeSource: 'PARTNER' }) }),
      order({ id: 'b', channelLink: link({ financeSource: 'ESTIMATE' }) }),
      // Link anterior a feature: fonte nula nao e conciliado.
      order({ id: 'c', channelLink: link({ financeSource: null }) }),
    ]);
    const ifood = await service
      .channels(USER, QUERY)
      .then((r) => r.channels[0]);
    // E o numero que separa "estimativa" de "extrato" na tela.
    expect(ifood.finance!.reconciledOrders).toBe(1);
  });

  it('origem sem comissao configurada: conta os pedidos e NAO inventa zero', async () => {
    const { service } = subject([
      order({
        id: 'a',
        channelLink: link({
          commissionCents: null,
          netCents: null,
        }),
      }),
      order({
        id: 'b',
        channelLink: link({
          grossCents: 3000,
          commissionCents: null,
          netCents: null,
        }),
      }),
    ]);

    const ifood = await service
      .channels(USER, QUERY)
      .then((r) => r.channels[0]);
    // A tela usa ordersWithoutCommission > 0 para pedir "configure a
    // comissao"; commissionCents zero aqui diria "canal sem taxa", que e
    // mentira.
    expect(ifood.finance).toEqual({
      grossCents: 8000,
      commissionCents: null,
      deliveryFeeCents: 1000,
      paymentFeeCents: null,
      netCents: null,
      ordersWithoutCommission: 2,
      ordersWithoutTotal: 0,
      reconciledOrders: 0,
    });
  });

  it('pedido sem total informado fica FORA do Bruto e e sinalizado, nunca somado como zero', async () => {
    const { service } = subject([
      order({ id: 'a', channelLink: link() }),
      order({
        id: 'b',
        channelLink: link({
          grossCents: 3000,
          deliveryFeeCents: null,
          commissionCents: null,
          netCents: null,
        }),
      }),
      order({
        id: 'c',
        // Payload sem total: o materializer congela gross null (nunca zero) —
        // o relatorio precisa manter a distincao, nao dissolve-la na soma.
        channelLink: link({
          grossCents: null,
          deliveryFeeCents: null,
          commissionCents: null,
          netCents: null,
        }),
      }),
    ]);

    const ifood = await service
      .channels(USER, QUERY)
      .then((r) => r.channels[0]);
    // Soma so dos informados (5000 + 3000); o pedido sem total NAO entra como
    // zero — e a ausencia dele e contada para a tela avisar que o Bruto e
    // parcial (senao as colunas parariam de fechar sem explicacao).
    expect(ifood.finance!.grossCents).toBe(8000);
    expect(ifood.finance!.ordersWithoutTotal).toBe(1);
    // Taxa de entrega: mesma regra — soma so a informada.
    expect(ifood.finance!.deliveryFeeCents).toBe(500);
  });

  it('canal onde NENHUM vinculo informou total ou taxa devolve null, nao zero', async () => {
    const { service } = subject([
      order({
        channelLink: link({
          grossCents: null,
          deliveryFeeCents: null,
          commissionCents: null,
          netCents: null,
        }),
      }),
    ]);

    const ifood = await service
      .channels(USER, QUERY)
      .then((r) => r.channels[0]);
    expect(ifood.finance).toEqual({
      grossCents: null,
      commissionCents: null,
      deliveryFeeCents: null,
      paymentFeeCents: null,
      netCents: null,
      ordersWithoutCommission: 1,
      ordersWithoutTotal: 1,
      reconciledOrders: 0,
    });
  });

  it('mistura de configurado e nao configurado: soma so os configurados e sinaliza o resto', async () => {
    const { service } = subject([
      order({ id: 'a', channelLink: link() }),
      order({
        id: 'b',
        channelLink: link({ commissionCents: null, netCents: null }),
      }),
    ]);

    const ifood = await service
      .channels(USER, QUERY)
      .then((r) => r.channels[0]);
    expect(ifood.finance!.commissionCents).toBe(600);
    expect(ifood.finance!.netCents).toBe(4400);
    expect(ifood.finance!.ordersWithoutCommission).toBe(1);
  });

  it('origem sem vinculo de canal (pedido interno) tem finance null, nao zerado', async () => {
    const { service } = subject([
      order({
        id: 'a',
        origin: OrderOrigin.INTERNAL,
        channel: OrderChannel.DINE_IN,
      }),
    ]);

    const internal = await service
      .channels(USER, QUERY)
      .then((r) => r.channels[0]);
    // Pedido interno nao paga comissao: "R$ 0 de taxa" sugeriria que ha taxa.
    expect(internal.finance).toBeNull();
  });

  it('pedido cancelado nao entra no financeiro do canal', async () => {
    const { service } = subject([
      order({ id: 'a', channelLink: link() }),
      order({
        id: 'b',
        status: OrderStatus.CANCELLED,
        channelLink: link({ grossCents: 99999, commissionCents: 9999 }),
      }),
    ]);

    const ifood = await service
      .channels(USER, QUERY)
      .then((r) => r.channels[0]);
    // Comissao de venda que nao aconteceu nao e custo do periodo.
    expect(ifood.finance!.grossCents).toBe(5000);
    expect(ifood.finance!.commissionCents).toBe(600);
  });

  it('comissao configurada em 0% e um numero, nao ausencia', async () => {
    const { service } = subject([
      order({
        id: 'a',
        channelLink: link({ commissionCents: 0, netCents: 5000 }),
      }),
    ]);

    const ifood = await service
      .channels(USER, QUERY)
      .then((r) => r.channels[0]);
    expect(ifood.finance!.commissionCents).toBe(0);
    expect(ifood.finance!.ordersWithoutCommission).toBe(0);
  });
});

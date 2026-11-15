import {
  BillStatus,
  KitchenTicketStatus,
  OrderChannel,
  OrderItemStatus,
  OrderOrigin,
  OrderStatus,
  StationType,
} from '@prisma/client';
import { OrderAmendService } from './order-amend.service';

/**
 * A PREVIA DO "EDITAR PEDIDO" NA ORDEM DO CARDAPIO (14/11/2026).
 *
 * O papel impresso de verdade ja sai com as opcoes na ordem do cardapio
 * (`documents/`), e o carrinho do modal le `GET /orders/:id` (ja em ordem). A
 * previa (`POST /orders/:id/amend/preview`) lia as opcoes na ordem do banco: as
 * opcoes do item nascem juntas, com o MESMO `createdAt`, e voltam na ordem do
 * uuid — a 2a pizza antes da 1a e a borda no meio dos sabores. As escolhas da
 * venda nova vinham na ordem da requisicao.
 */
const user = { sub: 'u', tenantId: 'tenant-1', branchId: 'branch-1' };
const MESMA_HORA = new Date('2026-11-14T23:34:00.000Z');
const PODE_TIRAR = ['order.item.cancel'];

const passos = [
  { modifierGroupId: 'segunda-sabores', sortOrder: 2 },
  { modifierGroupId: 'primeira-sabores', sortOrder: 0 },
  { modifierGroupId: 'primeira-borda', sortOrder: 1 },
];
const grupoDe: Record<string, string> = {
  'primeira-sabores': '1a pizza classica - sabores',
  'primeira-borda': '1a pizza classica - borda',
  'segunda-sabores': '2a pizza classica - sabores',
};

function opcao(id: string, nome: string, grupo: string, posicao: number) {
  return {
    id,
    tenantId: user.tenantId,
    branchId: user.branchId,
    orderItemId: 'item-pizza',
    modifierId: `mod-${id}`,
    groupNameSnapshot: grupoDe[grupo],
    nameSnapshot: nome,
    priceCents: 0,
    quantity: 1,
    createdAt: MESMA_HORA,
    modifier: { modifierGroupId: grupo, sortOrder: posicao },
  };
}

/**
 * Na ordem do uuid, contraria a do cardapio: entre os passos e DENTRO do passo
 * da 2a pizza, onde a Marguerita (posicao 6) vem antes da Mucarela (posicao
 * 4). Quem decide a ordem dentro do passo e o `sortOrder`: nem o uuid nem o
 * nome (pelo alfabeto a Marguerita tambem viria antes).
 */
const opcoesDoBanco = () => [
  opcao('0a', 'Marguerita', 'segunda-sabores', 6),
  opcao('1b', 'Sem borda', 'primeira-borda', 2),
  opcao('2c', 'Cala Catu', 'primeira-sabores', 2),
  opcao('3d', 'Muçarela', 'segunda-sabores', 4),
];
const EM_ORDEM = 'Cala Catu · Sem borda · Muçarela · Marguerita';

function item(
  id: string,
  nome: string,
  quantidade: number,
  modifiers: ReturnType<typeof opcoesDoBanco>,
) {
  return {
    id,
    orderId: 'pedido-1',
    productId: `produto-${id}`,
    kitchenStationId: 'cozinha',
    quantity: quantidade,
    unitPriceCents: 9800,
    status: OrderItemStatus.IN_PREPARATION,
    notes: null,
    createdAt: MESMA_HORA,
    product: { name: nome, modifierGroups: passos },
    modifiers,
  };
}

function pedido(items: ReturnType<typeof item>[]) {
  return {
    id: 'pedido-1',
    origin: OrderOrigin.INTERNAL,
    channel: OrderChannel.DELIVERY,
    tableSessionId: null,
    status: OrderStatus.IN_PREPARATION,
    brandId: null,
    totalCents: 29400,
    subtotalCents: 29400,
    items,
    kitchenTickets: [
      {
        id: 'comanda-1',
        kitchenStationId: 'cozinha',
        status: KitchenTicketStatus.OPEN,
        kitchenStation: { name: 'Cozinha', type: StationType.KITCHEN },
      },
    ],
    bill: {
      id: 'conta-1',
      status: BillStatus.OPEN,
      paidCents: 0,
      discountCents: 0,
      serviceFeeCents: 0,
      totalCents: 29400,
    },
    delivery: null,
  };
}

/** A escolha que a tela manda: so o id da opcao. */
const escolha = (modifier: { modifierId: string }) => ({
  modifierId: modifier.modifierId,
  quantity: 1,
});

function servico(
  order: ReturnType<typeof pedido>,
  venda?: {
    product: Record<string, unknown>;
    resolvidas: Array<Record<string, unknown>>;
    posicoes: Array<{ id: string; modifierGroupId: string; sortOrder: number }>;
  },
) {
  const prisma = {
    order: { findFirst: jest.fn().mockResolvedValue(order) },
    paymentCharge: { findFirst: jest.fn().mockResolvedValue(null) },
    publicOrderTicket: { findFirst: jest.fn().mockResolvedValue(null) },
    kitchenStation: {
      findMany: jest
        .fn()
        .mockResolvedValue([{ id: 'cozinha', name: 'Cozinha' }]),
    },
    modifier: {
      findMany: jest.fn().mockResolvedValue(venda?.posicoes ?? []),
    },
  };
  const directOrders = {
    prepareLines: jest.fn().mockResolvedValue({
      streetSale: false,
      productById: new Map(
        venda ? [[venda.product.id as string, venda.product]] : [],
      ),
      resolvedByLine: new Map(
        venda
          ? [[0, { ok: true, modifiers: venda.resolvidas, extraCents: 0 }]]
          : [],
      ),
      stationIdOf: () => 'cozinha',
    }),
  };
  const service = new OrderAmendService(
    prisma as never,
    directOrders as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
  );
  return { service, prisma };
}

const detalhes = (preview: {
  papers: Array<{ lines: Array<{ name: string; detail: string }> }>;
}) =>
  preview.papers.flatMap((paper) =>
    paper.lines.map((line) => `${line.name}: ${line.detail}`),
  );

describe('previa do Editar pedido: opcoes na ordem do cardapio', () => {
  it('a pizza que FICA no papel de substituicao sai na ordem do cardapio', async () => {
    const order = pedido([
      item('item-pizza', '2 Pizzas Classicas', 1, opcoesDoBanco()),
      item('item-coca', 'Coca', 2, []),
    ]);
    const { service } = servico(order);
    // A Coca cai de 2 para 1; a pizza fica como esta.
    const preview = await service.preview(
      user as never,
      'pedido-1',
      {
        items: [
          {
            productId: 'produto-item-pizza',
            quantity: 1,
            modifiers: opcoesDoBanco().map(escolha),
          },
          { productId: 'produto-item-coca', quantity: 1 },
        ],
      },
      PODE_TIRAR,
    );
    expect(preview.papers.map((paper) => paper.kind)).toEqual(['REPLACEMENT']);
    expect(detalhes(preview)).toContain(`2 Pizzas Classicas: ${EM_ORDEM}`);
  });

  it('a unidade que fica na reducao (2 viram 1) sai na ordem do cardapio', async () => {
    const order = pedido([
      item('item-pizza', '2 Pizzas Classicas', 2, opcoesDoBanco()),
    ]);
    const { service } = servico(order);
    const preview = await service.preview(
      user as never,
      'pedido-1',
      {
        items: [
          {
            productId: 'produto-item-pizza',
            quantity: 1,
            modifiers: opcoesDoBanco().map(escolha),
          },
        ],
      },
      PODE_TIRAR,
    );
    expect(detalhes(preview)).toEqual([`2 Pizzas Classicas: ${EM_ORDEM}`]);
  });

  it('a pizza NOVA sai na ordem do cardapio, nao na da requisicao', async () => {
    const order = pedido([item('item-coca', 'Coca', 1, [])]);
    const resolvidas = opcoesDoBanco().map((modifier) => ({
      modifierId: modifier.modifierId,
      groupName: modifier.groupNameSnapshot,
      name: modifier.nameSnapshot,
      priceCents: 0,
      quantity: 1,
    }));
    const { service, prisma } = servico(order, {
      product: {
        id: 'pizza-nova',
        name: '2 Pizzas Classicas',
        priceCents: 9800,
        modifierGroups: passos,
      },
      // A resolucao devolve na ordem da requisicao (a do uuid aqui).
      resolvidas,
      posicoes: opcoesDoBanco().map((modifier) => ({
        id: modifier.modifierId,
        ...modifier.modifier,
      })),
    });
    const preview = await service.preview(
      user as never,
      'pedido-1',
      {
        items: [
          { productId: 'produto-item-coca', quantity: 1 },
          {
            productId: 'pizza-nova',
            quantity: 1,
            modifiers: resolvidas.map(escolha),
          },
        ],
      },
      PODE_TIRAR,
    );
    expect(preview.papers.map((paper) => paper.kind)).toEqual(['ADDITION']);
    expect(detalhes(preview)).toEqual([`2 Pizzas Classicas: ${EM_ORDEM}`]);
    // A consulta das posicoes fica no escopo da filial.
    expect(prisma.modifier.findMany).toHaveBeenCalledWith({
      where: {
        id: { in: resolvidas.map((modifier) => modifier.modifierId) },
        tenantId: user.tenantId,
        branchId: user.branchId,
      },
      select: { id: true, modifierGroupId: true, sortOrder: true },
    });
  });

  it('sem escolha na venda nova, nenhuma consulta a mais', async () => {
    const order = pedido([item('item-coca', 'Coca', 1, [])]);
    const { service, prisma } = servico(order, {
      product: {
        id: 'agua',
        name: 'Agua',
        priceCents: 500,
        modifierGroups: [],
      },
      resolvidas: [],
      posicoes: [],
    });
    await service.preview(
      user as never,
      'pedido-1',
      {
        items: [
          { productId: 'produto-item-coca', quantity: 1 },
          { productId: 'agua', quantity: 1 },
        ],
      },
      PODE_TIRAR,
    );
    expect(prisma.modifier.findMany).not.toHaveBeenCalled();
  });
});

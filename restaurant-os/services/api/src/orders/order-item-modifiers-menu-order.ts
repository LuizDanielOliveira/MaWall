/**
 * AS OPCOES NA ORDEM DO CARDAPIO NAS TELAS DE OPERACAO (14/11/2026).
 *
 * `modifier-menu-order.ts` ja punha em ordem a comanda impressa, o recibo e a
 * tela da cozinha. A lista de pedidos (que a Tela de Tudo tambem le), o detalhe
 * do pedido, a mesa e a conta continuavam devolvendo as opcoes na ordem do
 * banco — sem `orderBy`, e para opcoes gravadas juntas, com o mesmo
 * `createdAt`: a 2a pizza antes da 1a, a borda de uma no meio dos sabores da
 * outra.
 *
 * Estas leituras pedem so o MINIMO que a ordenacao precisa — os passos do
 * produto (`ProductModifierGroup`: grupo e posicao, e a data e o id do
 * vinculo, que desempatam dois passos na mesma posicao do mesmo jeito em toda
 * leitura) e o grupo e a posicao de cada opcao (`Modifier`) — e TIRAM esses
 * campos de apoio da resposta depois de ordenar. O contrato e o tamanho do
 * que vai ao painel nao mudam: a lista roda a cada evento de pedido, e um
 * `product.modifierGroups` so com posicoes enganaria quem o lesse como o
 * `ProductModifierGroup` do painel (que traz o `modifierGroup` inteiro).
 *
 * O detalhe e os pedidos da sessao ja devolviam o `modifier` inteiro em cada
 * opcao do item: ali ele FICA (`itemInMenuOrderKeepingModifier`), e sai so o
 * que esta leitura acrescentou.
 *
 * Lista que nao veio (o Prisma sempre traz a incluida; quem nao traz e o teste
 * que monta o pedido pela metade) passa como esta, sem ordenar — o mesmo que a
 * cozinha faz em `withMenuOrderedModifiers`.
 */
import {
  sortModifiersByMenu,
  type MenuGroupPosition,
  type MenuOrderedModifier,
} from './modifier-menu-order';

/**
 * Os passos do produto, so com o que a ordenacao le. A data e o id do vinculo
 * desempatam dois passos com o mesmo `sortOrder` (`modifier-menu-order.ts`).
 */
export const MENU_ORDER_PRODUCT_INCLUDE = {
  modifierGroups: {
    select: {
      id: true,
      modifierGroupId: true,
      sortOrder: true,
      createdAt: true,
    },
  },
} as const;

/** As opcoes do item com o grupo e a posicao de cada uma no cardapio. */
export const MENU_ORDER_MODIFIERS = {
  include: {
    modifier: { select: { modifierGroupId: true, sortOrder: true } },
  },
} as const;

type ProductWithMenuGroups = { modifierGroups: MenuGroupPosition[] };

/** O item como as leituras acima o trazem do banco. */
export type ItemWithMenuSupport = {
  product: ProductWithMenuGroups | null;
  modifiers: MenuOrderedModifier[];
};

type WithoutMenuGroups<P> = P extends ProductWithMenuGroups
  ? Omit<P, 'modifierGroups'>
  : P;

/** O item na ordem do cardapio, sem nenhum campo de apoio. */
export type ItemInMenuOrder<I extends ItemWithMenuSupport> = Omit<
  I,
  'product' | 'modifiers'
> & {
  product: WithoutMenuGroups<I['product']>;
  modifiers: Array<Omit<I['modifiers'][number], 'modifier'>>;
};

/** O item na ordem do cardapio, mantendo o `modifier` que ja era contrato. */
export type ItemInMenuOrderKeepingModifier<I extends ItemWithMenuSupport> =
  Omit<I, 'product'> & { product: WithoutMenuGroups<I['product']> };

type EntryWithOrderItem = { orderItem: ItemWithMenuSupport | null };

/** Distribui sobre `null`: a linha manual da conta nao tem item de pedido. */
type OrderItemInMenuOrder<I> = I extends ItemWithMenuSupport
  ? ItemInMenuOrder<I>
  : I;

export type EntryInMenuOrder<E extends EntryWithOrderItem> = Omit<
  E,
  'orderItem'
> & { orderItem: OrderItemInMenuOrder<E['orderItem']> };

type WithItems = { items: ItemWithMenuSupport[] };
type WithEntries = { items: EntryWithOrderItem[] };
type WithTickets = { kitchenTickets: WithEntries[] };

export type OrderInMenuOrder<O extends WithItems> = Omit<O, 'items'> & {
  items: Array<ItemInMenuOrder<O['items'][number]>>;
};

export type OrderInMenuOrderKeepingModifier<O extends WithItems> = Omit<
  O,
  'items'
> & { items: Array<ItemInMenuOrderKeepingModifier<O['items'][number]>> };

export type EntriesInMenuOrder<B extends WithEntries> = Omit<B, 'items'> & {
  items: Array<EntryInMenuOrder<B['items'][number]>>;
};

type TicketsInMenuOrder<O extends WithTickets> = {
  kitchenTickets: Array<EntriesInMenuOrder<O['kitchenTickets'][number]>>;
};

export type OrderDetailInMenuOrder<O extends WithItems & WithTickets> = Omit<
  O,
  'items' | 'kitchenTickets'
> & {
  items: Array<ItemInMenuOrderKeepingModifier<O['items'][number]>>;
} & TicketsInMenuOrder<O>;

type SessionOrderInMenuOrder<O extends WithItems & WithTickets> = Omit<
  O,
  'items' | 'kitchenTickets'
> & {
  items: Array<ItemInMenuOrder<O['items'][number]>>;
} & TicketsInMenuOrder<O>;

export type SessionInMenuOrder<
  S extends { orders: Array<WithItems & WithTickets> },
> = Omit<S, 'orders'> & {
  orders: Array<SessionOrderInMenuOrder<S['orders'][number]>>;
};

/** Mapeia so a lista que veio; a que nao veio passa como esta. */
function mapEach<T, U>(list: readonly T[], map: (entry: T) => U): U[] {
  return Array.isArray(list) ? list.map(map) : (list as unknown as U[]);
}

function withoutMenuGroups<P extends ProductWithMenuGroups | null>(
  product: P,
): WithoutMenuGroups<P> {
  if (!product || typeof product !== 'object') {
    return product as WithoutMenuGroups<P>;
  }
  const { modifierGroups: _groups, ...visible } = product;
  void _groups;
  return visible as WithoutMenuGroups<P>;
}

function sortedModifiers<I extends ItemWithMenuSupport>(
  item: I,
): I['modifiers'] {
  if (!Array.isArray(item.modifiers)) return item.modifiers;
  return sortModifiersByMenu(item.modifiers, item.product?.modifierGroups);
}

/**
 * As opcoes do item na ordem do cardapio, e o item sem os campos de apoio
 * (`product.modifierGroups` e o `modifier` de cada opcao).
 */
export function itemInMenuOrder<I extends ItemWithMenuSupport>(
  item: I,
): ItemInMenuOrder<I> {
  const modifiers = mapEach(
    sortedModifiers(item),
    ({ modifier: _position, ...visible }) => {
      void _position;
      return visible;
    },
  );
  return {
    ...item,
    product: withoutMenuGroups(item.product),
    modifiers,
  } as unknown as ItemInMenuOrder<I>;
}

/**
 * Como `itemInMenuOrder`, mas mantendo o `modifier` de cada opcao: para as
 * leituras que ja o devolviam inteiro (detalhe e pedidos da sessao).
 */
export function itemInMenuOrderKeepingModifier<I extends ItemWithMenuSupport>(
  item: I,
): ItemInMenuOrderKeepingModifier<I> {
  return {
    ...item,
    product: withoutMenuGroups(item.product),
    modifiers: sortedModifiers(item),
  } as unknown as ItemInMenuOrderKeepingModifier<I>;
}

/**
 * A linha que carrega um item de pedido (`orderItem`): a linha da conta (nula
 * na linha manual) e o item da comanda.
 */
export function entryInMenuOrder<E extends EntryWithOrderItem>(
  entry: E,
): EntryInMenuOrder<E> {
  return {
    ...entry,
    orderItem: entry.orderItem
      ? itemInMenuOrder(entry.orderItem)
      : entry.orderItem,
  } as unknown as EntryInMenuOrder<E>;
}

/** O pedido da lista: cada item em ordem e sem os campos de apoio. */
export function orderItemsInMenuOrder<O extends WithItems>(
  order: O,
): OrderInMenuOrder<O> {
  return {
    ...order,
    items: mapEach(order.items, (item) => itemInMenuOrder(item)),
  } as unknown as OrderInMenuOrder<O>;
}

/** Os pedidos da sessao: cada item em ordem, mantendo o `modifier`. */
export function orderItemsInMenuOrderKeepingModifier<O extends WithItems>(
  order: O,
): OrderInMenuOrderKeepingModifier<O> {
  return {
    ...order,
    items: mapEach(order.items, (item) => itemInMenuOrderKeepingModifier(item)),
  } as unknown as OrderInMenuOrderKeepingModifier<O>;
}

/** A conta (ou a comanda): cada linha com o item em ordem e sem apoio. */
export function entriesInMenuOrder<B extends WithEntries>(
  holder: B,
): EntriesInMenuOrder<B> {
  return {
    ...holder,
    items: mapEach(holder.items, (entry) => entryInMenuOrder(entry)),
  } as unknown as EntriesInMenuOrder<B>;
}

/**
 * O detalhe do pedido: os itens mantem o `modifier` (ja era contrato); os
 * itens das comandas perdem a posicao, que foi lida so para ordenar.
 */
export function orderDetailInMenuOrder<O extends WithItems & WithTickets>(
  order: O,
): OrderDetailInMenuOrder<O> {
  return {
    ...order,
    items: mapEach(order.items, (item) => itemInMenuOrderKeepingModifier(item)),
    kitchenTickets: mapEach(order.kitchenTickets, (ticket) =>
      entriesInMenuOrder(ticket),
    ),
  } as unknown as OrderDetailInMenuOrder<O>;
}

/** A sessao da mesa: os itens de cada pedido e de cada comanda em ordem. */
export function sessionOrdersInMenuOrder<
  S extends { orders: Array<WithItems & WithTickets> },
>(session: S): SessionInMenuOrder<S> {
  return {
    ...session,
    orders: mapEach(session.orders, (order) => ({
      ...order,
      items: mapEach(order.items, (item) => itemInMenuOrder(item)),
      kitchenTickets: mapEach(order.kitchenTickets, (ticket) =>
        entriesInMenuOrder(ticket),
      ),
    })),
  } as unknown as SessionInMenuOrder<S>;
}

/**
 * As opcoes que a resolucao devolveu (na ordem da requisicao — a Comanda viva
 * manda as escolhas ordenadas por id) na ordem do cardapio, a partir do
 * produto ja lido com os passos e as opcoes de cada passo. Serve a quem grava:
 * o rotulo da linha da conta sai com elas.
 */
export function resolvedModifiersInMenuOrder<R extends { modifierId: string }>(
  resolved: readonly R[],
  productGroups: ReadonlyArray<
    MenuGroupPosition & {
      modifierGroup: {
        modifiers: ReadonlyArray<{ id: string; sortOrder: number }>;
      };
    }
  >,
): R[] {
  const positionOf = new Map<string, MenuGroupPosition>();
  for (const link of productGroups) {
    for (const option of link.modifierGroup.modifiers) {
      positionOf.set(option.id, {
        modifierGroupId: link.modifierGroupId,
        sortOrder: option.sortOrder,
      });
    }
  }
  return chosenModifiersInMenuOrder(resolved, productGroups, positionOf);
}

/**
 * As escolhas que so trazem o `modifierId` (a resolucao da venda, a sacola da
 * edicao do pedido) na ordem do cardapio: os passos do produto dao a ordem dos
 * blocos e `positionOf` (opcao -> grupo e posicao) a ordem dentro de cada um.
 * A escolha que nao esta no mapa segue a regra de `sortModifiersByMenu` para a
 * opcao sem posicao. Nada some, e a lista recebida nao e mudada.
 */
export function chosenModifiersInMenuOrder<R extends { modifierId: string }>(
  chosen: readonly R[],
  productGroups: readonly MenuGroupPosition[] | null | undefined,
  positionOf: ReadonlyMap<string, MenuGroupPosition>,
): R[] {
  return sortModifiersByMenu(
    chosen.map((entry) => ({
      entry,
      modifier: positionOf.get(entry.modifierId) ?? null,
    })),
    productGroups,
  ).map(({ entry }) => entry);
}

import { Prisma, ProductType, StationType } from '@prisma/client';

export type SaleAvailability = {
  isActive: boolean;
  isAvailable: boolean;
  type: ProductType;
  kitchenStationId: string | null;
  category: { isActive: boolean } | null;
  kitchenStation: { isActive: boolean } | null;
};

/** A praca que recebe o item de produto sem praca propria. */
export type DefaultStation = { id: string; name: string };

/**
 * UMA REGRA SO PARA A PRACA DO ITEM (04/11/2026).
 *
 * O defeito que isto fecha: o painel marcava "Bloqueado" todo produto sem praca,
 * a loja publica vendia os mesmos produtos, e o aceite recusava. O cliente pedia,
 * as vezes pagava, e o pedido nunca entrava. Do iFood o mesmo item entrava sem
 * comanda, e a cozinha nao ficava sabendo.
 *
 * As tres decisoes, e por que cada uma e a que e:
 *
 * 1. SEM PRACA E FALTA DE CADASTRO, nao decisao de ninguem: o item vai para a
 *    praca padrao da filial. Travar a venda por causa de um campo vazio cobrava
 *    do cliente o que era uma pendencia de cadastro.
 * 2. SO RECUSA POR FALTA DE PRACA QUANDO A FILIAL NAO TEM NENHUMA ATIVA: ai nao
 *    existe quem prepare, e nao ha padrao para escolher.
 * 3. PRACA INATIVA E DECISAO DO DONO: desligar o Bar significa nao vender o que
 *    sai do Bar, entao trava em todo canal proprio. Canal externo nao pode
 *    recusar (o pedido ja existe no parceiro): ver `channelStationRoute`.
 *
 * Servico (`ProductType.SERVICE`) nao passa pela cozinha e a venda de Rua
 * (`operationalView === 'STREET'`) nasce entregue: nenhum dos dois usa a padrao.
 */
export const NO_ACTIVE_STATION_MESSAGE =
  'Esta filial não tem nenhuma praça ativa. Ative uma praça para vender.';

type StationCandidate = DefaultStation & {
  type: StationType;
  sortOrder: number;
};

/**
 * Ordem de BYTES no nome, e nao `localeCompare` nem o `ORDER BY` do banco: a
 * resposta tem de ser a mesma em toda requisicao e em todo processo, senao dois
 * pedidos da mesma filial caem em pracas diferentes por causa de um collation.
 */
function compareStations(left: StationCandidate, right: StationCandidate) {
  if (left.sortOrder !== right.sortOrder) {
    return left.sortOrder - right.sortOrder;
  }
  if (left.name !== right.name) return left.name < right.name ? -1 : 1;
  if (left.id === right.id) return 0;
  return left.id < right.id ? -1 : 1;
}

/**
 * A primeira COZINHA, e sem cozinha a primeira praca de qualquer tipo. Recebe so
 * pracas ATIVAS (`findDefaultStation` ja filtra; `kitchen-stations` tambem).
 */
export function pickDefaultStation<Station extends StationCandidate>(
  activeStations: readonly Station[],
): Station | null {
  const sorted = [...activeStations].sort(compareStations);
  return (
    sorted.find((station) => station.type === StationType.KITCHEN) ??
    sorted[0] ??
    null
  );
}

/**
 * A leitura unica da praca padrao. Recebe o cliente de quem chama para ler dentro
 * da transacao de quem ja tem uma.
 */
export async function findDefaultStation(
  db: Pick<Prisma.TransactionClient, 'kitchenStation'>,
  scope: { tenantId: string; branchId: string },
): Promise<DefaultStation | null> {
  const stations = await db.kitchenStation.findMany({
    where: {
      tenantId: scope.tenantId,
      branchId: scope.branchId,
      isActive: true,
    },
    select: { id: true, name: true, type: true, sortOrder: true },
  });
  const station = pickDefaultStation(stations);
  return station ? { id: station.id, name: station.name } : null;
}

/** Este produto depende da praca padrao para chegar a alguem? */
export function needsDefaultStation(product: {
  type: ProductType;
  kitchenStationId: string | null;
}) {
  return product.type !== ProductType.SERVICE && !product.kitchenStationId;
}

/**
 * A praca gravada em `OrderItem.kitchenStationId` nos canais proprios. Quem chama
 * ja passou por `productStationBlocker`: praca propria aqui e praca ativa.
 */
export function itemStationId(
  product: { type: ProductType; kitchenStationId: string | null },
  defaultStation: DefaultStation | null,
): string | null {
  if (product.kitchenStationId) return product.kitchenStationId;
  return needsDefaultStation(product) ? (defaultStation?.id ?? null) : null;
}

/**
 * O CERNE DA REGRA, sem saber de onde o dado veio.
 *
 * Existe separado de `productStationBlocker` por causa do cardapio publico, que
 * nao le `kitchenStationId` (a praca e topologia da cozinha e nao sai para um
 * estranho): ele sabe so quais produtos estao em praca inativa, e aquele
 * `'NONE'` no lugar de `'ACTIVE'` nao muda a resposta. Quem tem praca ativa mora
 * numa filial com praca ativa, e ai `'NONE'` tambem nao trava.
 */
export function stationSaleBlocker(input: {
  type: ProductType;
  ownStation: 'NONE' | 'ACTIVE' | 'INACTIVE';
  streetSale: boolean;
  branchHasActiveStation: boolean;
}) {
  if (input.ownStation === 'INACTIVE') return 'station_inactive' as const;
  if (
    !input.streetSale &&
    input.type !== ProductType.SERVICE &&
    input.ownStation === 'NONE' &&
    !input.branchHasActiveStation
  )
    return 'station_required' as const;
  return null;
}

/** `defaultStation` so e consultado quando `needsDefaultStation` responde sim. */
export function productStationBlocker(
  product: Pick<
    SaleAvailability,
    'type' | 'kitchenStationId' | 'kitchenStation'
  >,
  streetSale: boolean,
  defaultStation: DefaultStation | null,
) {
  return stationSaleBlocker({
    type: product.type,
    ownStation:
      product.kitchenStation && !product.kitchenStation.isActive
        ? 'INACTIVE'
        : product.kitchenStationId
          ? 'ACTIVE'
          : 'NONE',
    streetSale,
    branchHasActiveStation: defaultStation !== null,
  });
}

export function saleAvailabilityBlocker(
  product: SaleAvailability,
  streetSale: boolean,
  defaultStation: DefaultStation | null,
) {
  if (!product.isActive) return 'inactive';
  if (!product.isAvailable) return 'unavailable';
  if (product.category && !product.category.isActive)
    return 'category_inactive';
  return productStationBlocker(product, streetSale, defaultStation);
}

/**
 * O DESTINO DO ITEM DE CANAL EXTERNO. O pedido do iFood nunca e recusado: ele ja
 * existe no parceiro, o cliente ja pagou la, e recusar aqui so faria a comida nao
 * sair. Por isso praca inativa, que trava a venda propria, aqui DESVIA.
 *
 * - `OWN`: a praca do item esta ativa. O caso normal.
 * - `SERVICE`: servico nao passa pela cozinha.
 * - `DEFAULT`: sem praca, foi para a padrao. Falta de cadastro, sem pendencia:
 *   o painel ja mostra "vai para Cozinha (padrao)" no produto.
 * - `DIVERTED`: a praca do item esta inativa e a comanda foi para a padrao. O dono
 *   desligou aquela praca sem pausar o item no parceiro, e precisa saber.
 * - `INACTIVE_OWN`: praca inativa e nenhuma ativa na filial. A comanda fica na
 *   propria praca inativa, porque o KDS nao filtra por praca ativa: o cozinheiro
 *   ve o pedido, que e melhor que comanda nenhuma.
 * - `UNROUTED`: sem praca e sem nenhuma ativa. `KitchenTicket` exige praca, entao
 *   nao ha comanda possivel. E o unico destino em que a cozinha nao fica sabendo.
 */
export type ChannelStationRoute = {
  kind:
    'OWN' | 'SERVICE' | 'DEFAULT' | 'DIVERTED' | 'INACTIVE_OWN' | 'UNROUTED';
  stationId: string | null;
};

export function channelStationRoute(
  item: {
    type: ProductType;
    kitchenStationId: string | null;
    kitchenStation: { isActive: boolean } | null;
  },
  defaultStation: DefaultStation | null,
): ChannelStationRoute {
  const own = item.kitchenStationId;
  const ownInactive = Boolean(
    own && item.kitchenStation && !item.kitchenStation.isActive,
  );
  if (own && !ownInactive) return { kind: 'OWN', stationId: own };
  if (item.type === ProductType.SERVICE) {
    return { kind: 'SERVICE', stationId: null };
  }
  if (defaultStation) {
    return {
      kind: ownInactive ? 'DIVERTED' : 'DEFAULT',
      stationId: defaultStation.id,
    };
  }
  return own
    ? { kind: 'INACTIVE_OWN', stationId: own }
    : { kind: 'UNROUTED', stationId: null };
}

/** Database counterpart of the canonical direct-sale availability policy.
 * Price, modifiers, stock and payment are still revalidated by order creation.
 * `branchHasActiveStation` espelha o terceiro argumento do bloqueador acima: sem
 * praca propria so trava quando a filial nao tem nenhuma ativa.
 */
export function saleAvailabilityWhere(
  streetSale: boolean,
  branchHasActiveStation: boolean,
): Prisma.ProductWhereInput {
  return {
    isActive: true,
    isAvailable: true,
    AND: [
      { OR: [{ categoryId: null }, { category: { isActive: true } }] },
      {
        OR: [
          { kitchenStationId: null },
          { kitchenStation: { isActive: true } },
        ],
      },
      ...(streetSale || branchHasActiveStation
        ? []
        : [
            {
              OR: [
                { type: ProductType.SERVICE },
                { kitchenStationId: { not: null } },
              ],
            },
          ]),
    ],
  };
}

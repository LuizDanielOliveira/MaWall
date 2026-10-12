import { Prisma, PurchaseOrderStatus } from '@prisma/client';
import { resolveProductCogs } from '../../costing/cogs';
import type { PrismaService } from '../../database/prisma.service';
import { localClock } from './business-read-model';

/**
 * CARDAPIO E ESTOQUE PARA A SINAPSE, COM PROFUNDIDADE E TOTAIS HONESTOS.
 *
 * Antes a Sinapse lia os 150 primeiros pratos e os 120 primeiros insumos e
 * chamava isso de "total": num cardapio maior, "voce tem 150 pratos" era
 * mentira. E nao enxergava a ficha tecnica de um prato, nem o custo e o valor
 * do estoque, nem as compras. Aqui:
 *
 * - o total e contado a parte; quando a lista vem cortada, `dadosIncompletos`
 *   diz quanto ficou de fora (e so assim a resposta pode dizer "parcial");
 * - `produto` filtra pelo nome e traz a ficha tecnica de cada prato achado,
 *   com o custo de cada insumo. A ficha e tela de Estoque: so sai para quem
 *   ve o estoque (`inventory.view`), e a pegada da conversa passa a exigi-la;
 * - o estoque traz custo medio e valor parado de cada insumo e o resumo das
 *   compras, que a tela de Estoque ja mostra a quem tem `inventory.view`.
 *   Fornecedor nao entra: o nome pode ser de uma pessoa.
 */

export const MENU_LIST_LIMIT = 150;
export const MENU_MATCH_LIMIT = 10;
export const INVENTORY_LIST_LIMIT = 120;

type CatalogPrisma = Pick<
  PrismaService,
  'product' | 'ingredient' | 'purchaseOrder'
>;

const PRODUCT_SELECT = {
  id: true,
  name: true,
  priceCents: true,
  // Custo via autoridade unica (src/costing/cogs.ts). Ler `costCents`
  // sozinho fazia a IA dizer "margem 100%" para todo prato que tem receita
  // cadastrada e custo manual zerado.
  costCents: true,
  recipe: {
    select: {
      items: {
        select: {
          ingredientId: true,
          quantity: true,
          ingredient: {
            select: { name: true, averageCostCents: true, unit: true },
          },
        },
      },
    },
  },
  isAvailable: true,
  category: { select: { name: true } },
} as const;

const UNIT_LABEL: Readonly<Record<string, string>> = {
  KG: 'kg',
  G: 'g',
  L: 'l',
  ML: 'ml',
  UNIT: 'un',
  BOX: 'cx',
  PACKAGE: 'pct',
};

export type MenuRead = Readonly<{
  output: Readonly<Record<string, unknown>>;
  /** Ref e nome de cada prato lido (as fontes clicaveis). */
  sources: ReadonlyArray<readonly [string, string]>;
  /** A ficha tecnica entrou: a conversa passa a exigir `inventory.view`. */
  usedRecipe: boolean;
}>;

export async function readMenu(
  deps: Readonly<{
    prisma: CatalogPrisma;
    matrix?: () => Promise<unknown>;
  }>,
  input: Readonly<{
    tenantId: string;
    branchId: string;
    produto: string | null;
    canSeeRecipe: boolean;
  }>,
): Promise<MenuRead> {
  const { prisma } = deps;
  // tenantId escrito em cada consulta (gate de escopo de tenant).
  const { tenantId, branchId } = input;
  const wanted = normalize(input.produto ?? '');

  if (wanted) {
    // Sem acento e sem caixa ("file" acha "Filé"): o filtro e feito aqui,
    // sobre os nomes, e so os achados sao lidos inteiros.
    const names = await prisma.product.findMany({
      where: { tenantId, branchId, isActive: true },
      select: { id: true, name: true },
      orderBy: [{ name: 'asc' }],
      take: 3_000,
    });
    const matched = names.filter((product) =>
      normalize(product.name).includes(wanted),
    );
    const ids = matched.slice(0, MENU_MATCH_LIMIT).map((product) => product.id);
    const products =
      ids.length > 0
        ? await prisma.product.findMany({
            where: { tenantId, branchId, isActive: true, id: { in: ids } },
            select: PRODUCT_SELECT,
            orderBy: [{ name: 'asc' }],
          })
        : [];
    const items = products.map((product) => ({
      ...menuItem(product),
      ...(input.canSeeRecipe ? { fichaTecnica: recipeOf(product) } : {}),
    }));
    return {
      output: {
        totalActive: names.length,
        filtro: input.produto?.trim() ?? '',
        encontrados: matched.length,
        products: items,
        ...(matched.length > MENU_MATCH_LIMIT
          ? {
              observacao: `${matched.length} pratos com esse nome; vieram os ${MENU_MATCH_LIMIT} primeiros por ordem alfabética.`,
            }
          : {}),
        ...(matched.length === 0
          ? { observacao: 'Nenhum prato ativo com esse nome.' }
          : {}),
        ...(!input.canSeeRecipe
          ? {
              fichaTecnica:
                'A ficha técnica (insumos, quantidades e custo de cada um) fica na tela de Estoque e exige a permissão "Visualizar estoque".',
            }
          : {}),
      },
      sources: products.map((product) => [`menu:${product.id}`, product.name]),
      usedRecipe: input.canSeeRecipe && products.length > 0,
    };
  }

  const [products, total, matrix] = await Promise.all([
    prisma.product.findMany({
      where: { tenantId, branchId, isActive: true },
      select: PRODUCT_SELECT,
      orderBy: [{ name: 'asc' }],
      take: MENU_LIST_LIMIT,
    }),
    prisma.product.count({ where: { tenantId, branchId, isActive: true } }),
    deps.matrix ? deps.matrix().catch(() => null) : Promise.resolve(null),
  ]);
  return {
    output: {
      totalActive: total,
      products: products.map(menuItem),
      engineering: matrix,
      ...(total > products.length
        ? {
            dadosIncompletos: `A lista traz os ${products.length} primeiros pratos por ordem alfabética, de ${total} ativos; para um prato específico, peça pelo nome.`,
          }
        : {}),
    },
    sources: products.map((product) => [`menu:${product.id}`, product.name]),
    usedRecipe: false,
  };
}

type ProductRow = {
  id: string;
  name: string;
  priceCents: number;
  costCents: number;
  isAvailable: boolean;
  category: { name: string } | null;
  recipe: {
    items: Array<{
      ingredientId: string;
      quantity: Prisma.Decimal;
      ingredient: { name: string; averageCostCents: number; unit: string };
    }>;
  } | null;
};

function menuItem(product: ProductRow) {
  const cogs = resolveProductCogs(product);
  return {
    ref: `menu:${product.id}`,
    name: product.name,
    category: product.category?.name ?? 'Sem categoria',
    priceCents: product.priceCents,
    costCents: cogs.known ? cogs.unitCostCents : null,
    costSource: cogs.source,
    marginPct:
      cogs.known && product.priceCents > 0
        ? Math.round((1 - cogs.unitCostCents / product.priceCents) * 100)
        : null,
    available: product.isAvailable,
  };
}

/** A ficha do prato: insumo, quantidade por porcao e o custo dela. */
function recipeOf(product: ProductRow) {
  const items = product.recipe?.items ?? [];
  if (items.length === 0) return [];
  return items.map((item) => {
    const quantity = Number(item.quantity);
    const cost = item.ingredient.averageCostCents;
    return {
      insumo: item.ingredient.name,
      quantidadePorPorcao: Math.round(quantity * 1000) / 1000,
      unidade: UNIT_LABEL[item.ingredient.unit] ?? item.ingredient.unit,
      custoNaPorcaoCents: cost > 0 ? Math.round(quantity * cost) : null,
    };
  });
}

/* -------------------------------------------------------------------------- */
/* Estoque                                                                     */
/* -------------------------------------------------------------------------- */

const OPEN_PURCHASE_STATUSES: readonly PurchaseOrderStatus[] = [
  PurchaseOrderStatus.ORDERED,
  PurchaseOrderStatus.PARTIALLY_RECEIVED,
];

export async function readInventory(
  deps: Readonly<{
    prisma: CatalogPrisma;
    risk?: () => Promise<unknown>;
  }>,
  input: Readonly<{
    tenantId: string;
    branchId: string;
    timeZone: string;
    now: Date;
  }>,
) {
  const { prisma } = deps;
  // tenantId escrito em cada consulta (gate de escopo de tenant).
  const { tenantId, branchId } = input;
  const since = new Date(input.now.getTime() - 30 * 24 * 60 * 60_000);
  const [listed, all, risk, open, drafts, received] = await Promise.all([
    prisma.ingredient.findMany({
      where: { tenantId, branchId, isActive: true },
      select: {
        name: true,
        currentStock: true,
        minimumStock: true,
        unit: true,
        averageCostCents: true,
      },
      orderBy: { name: 'asc' },
      take: INVENTORY_LIST_LIMIT,
    }),
    // O valor parado e o total contam TODOS os ativos, nao so a lista.
    prisma.ingredient.findMany({
      where: { tenantId, branchId, isActive: true },
      select: { currentStock: true, averageCostCents: true },
      take: 10_000,
    }),
    deps.risk ? deps.risk().catch(() => null) : Promise.resolve(null),
    prisma.purchaseOrder.findMany({
      where: {
        tenantId,
        branchId,
        status: { in: [...OPEN_PURCHASE_STATUSES] },
      },
      select: { totalCents: true, expectedAt: true },
      take: 500,
    }),
    prisma.purchaseOrder.count({
      where: { tenantId, branchId, status: PurchaseOrderStatus.DRAFT },
    }),
    prisma.purchaseOrder.aggregate({
      where: {
        tenantId,
        branchId,
        status: PurchaseOrderStatus.RECEIVED,
        receivedAt: { gte: since, lte: input.now },
      },
      _sum: { totalCents: true },
      _count: { _all: true },
    }),
  ]);

  const stockValue = all.reduce(
    (total, item) =>
      total + Math.round(Number(item.currentStock) * item.averageCostCents),
    0,
  );
  const nextDelivery = open
    .map((order) => order.expectedAt)
    .filter((date): date is Date => date instanceof Date && date >= input.now)
    .sort((left, right) => left.getTime() - right.getTime())[0];
  return {
    totalActive: all.length,
    valorTotalEmEstoqueCents: stockValue,
    ingredients: listed.map((item) => {
      const currentStock = Number(item.currentStock);
      return {
        name: item.name,
        currentStock,
        minimumStock: Number(item.minimumStock),
        unit: item.unit,
        custoMedioCents: item.averageCostCents,
        valorEmEstoqueCents: Math.round(currentStock * item.averageCostCents),
      };
    }),
    compras: {
      periodo: 'últimos 30 dias',
      pedidosEmAberto: open.length,
      valorEmAbertoCents: open.reduce(
        (total, order) => total + order.totalCents,
        0,
      ),
      rascunhos: drafts,
      proximaEntregaPrevista: nextDelivery
        ? dayMonth(nextDelivery, input.timeZone)
        : null,
      recebidasNoPeriodo: received._count._all,
      valorRecebidoNoPeriodoCents: received._sum.totalCents ?? 0,
    },
    risk,
    ...(all.length > listed.length
      ? {
          dadosIncompletos: `A lista traz os ${listed.length} primeiros insumos por ordem alfabética, de ${all.length} ativos; o valor parado conta todos.`,
        }
      : {}),
  };
}

function dayMonth(date: Date, timeZone: string): string {
  const key = localClock(date, timeZone).dateKey;
  return `${key.slice(8, 10)}/${key.slice(5, 7)}`;
}

function normalize(value: string): string {
  return value
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLocaleLowerCase('pt-BR')
    .replace(/\s+/g, ' ')
    .trim();
}

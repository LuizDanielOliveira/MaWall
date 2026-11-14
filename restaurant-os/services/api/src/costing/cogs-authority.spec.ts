import { OrderItemStatus, OrderOrigin, Prisma } from '@prisma/client';
import type { JwtPayload } from '../auth/auth.types';
import { MenuIntelService } from '../core-ai/menu/menu-intel.service';
import { RecipesService } from '../inventory/recipes.service';
import { StockService } from '../inventory/stock.service';
import { ProductsService } from '../products/products.service';
import { ReportsService } from '../reports/reports.service';
import { ReportQueryDto } from '../reports/dto/report-query.dto';

/**
 * UM PRATO, UM CUSTO — EM TODOS OS PONTOS DE LEITURA (P0-05, item 8).
 *
 * A auditoria achou TRÊS custos divergentes para o mesmo prato, dois deles no
 * MESMO relatório (`ReportsService.full()` devolve `overview` e `products`
 * lado a lado):
 *
 *   * `ReportsService.products()` e `channels()` liam `Product.costCents`;
 *   * `ReportsService.overview()` lia `StockMovement.totalCostCents`, que a
 *     baixa gravava com a média móvel do ingrediente NAQUELE instante;
 *   * `RecipesService` derivava da receita, com precedência própria e
 *     arredondamento por linha;
 *   * e ainda: `MenuIntelService` (engenharia de cardápio), `ProductsService`
 *     (tela do cardápio) e o cérebro (`toolMenu`) tinham cada um a sua leitura.
 *
 * Este spec cerca todos eles com o MESMO prato e exige o MESMO número. Ele é o
 * RED do item 8: contra a implementação anterior, o hambúrguer sai a 1.200
 * (custo manual) no relatório de produtos, 450 (receita) na ficha técnica e
 * 900 (média móvel × quantidade) no razão do estoque.
 */
describe('autoridade única de COGS — um custo em todos os pontos de leitura', () => {
  const TENANT = 'tenant-1';
  const BRANCH = 'branch-1';
  const PRODUCT = 'product-hamburguer';
  const user = {
    sub: 'user-1',
    tenantId: TENANT,
    branchId: BRANCH,
  } as unknown as JwtPayload;

  /**
   * O PRATO. Receita cadastrada (0,15 kg de carne a R$ 30,00 + 1 pão a
   * R$ 0,50 = R$ 5,00 por unidade) e um custo manual VELHO e divergente
   * (R$ 12,00) que nunca foi apagado — o cenário real de quem cadastrou o
   * custo na mão antes de montar a ficha técnica.
   */
  const RECIPE_UNIT_COST_CENTS = 500;
  const MANUAL_COST_CENTS = 1_200;

  function branchRegionalization() {
    return {
      branch: {
        findUnique: jest.fn().mockResolvedValue({
          id: BRANCH,
          tenantId: TENANT,
          locale: 'pt-BR',
          currency: 'BRL',
          timezone: 'America/Sao_Paulo',
        }),
      },
    };
  }

  const recipeItems = [
    {
      id: 'recipe-item-carne',
      ingredientId: 'carne',
      quantity: new Prisma.Decimal(0.15),
      ingredient: {
        id: 'carne',
        name: 'Carne',
        unit: 'KG',
        averageCostCents: 3_000,
        currentStock: new Prisma.Decimal(20),
        minimumStock: new Prisma.Decimal(1),
        isActive: true,
      },
    },
    {
      id: 'recipe-item-pao',
      ingredientId: 'pao',
      quantity: new Prisma.Decimal(1),
      ingredient: {
        id: 'pao',
        name: 'Pão',
        unit: 'UN',
        averageCostCents: 50,
        currentStock: new Prisma.Decimal(200),
        minimumStock: new Prisma.Decimal(10),
        isActive: true,
      },
    },
  ];

  const recipe = {
    id: 'recipe-1',
    instructions: null,
    createdAt: new Date('2026-08-01T00:00:00Z'),
    updatedAt: new Date('2026-08-01T00:00:00Z'),
    items: recipeItems,
  };

  const product = {
    id: PRODUCT,
    tenantId: TENANT,
    branchId: BRANCH,
    categoryId: 'cat-1',
    name: 'Hambúrguer',
    priceCents: 3_000,
    costCents: MANUAL_COST_CENTS,
    recipe,
  };

  /** Item VENDIDO — sem snapshot ainda (pedido anterior ao congelamento). */
  const soldItem = {
    quantity: 2,
    unitPriceCents: 3_000,
    productId: PRODUCT,
    deliveredAt: new Date('2026-08-07T20:00:00Z'),
    unitCostSnapshotCents: null,
    costSourceSnapshot: null,
    product: {
      name: 'Hambúrguer',
      costCents: MANUAL_COST_CENTS,
      category: { name: 'Lanches' },
      recipe: { items: recipeItems },
    },
  };

  const query = new ReportQueryDto();
  query.from = '2026-08-07';
  query.to = '2026-08-07';

  it('relatório de produtos, relatório de canais, ficha técnica, engenharia de cardápio, tela do cardápio e razão do estoque concordam', async () => {
    // ---- 1. Relatório de produtos ----------------------------------------
    const reports = new ReportsService({
      ...branchRegionalization(),
      orderItem: { findMany: jest.fn().mockResolvedValue([soldItem]) },
      order: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'order-1',
            origin: OrderOrigin.PUBLIC_LINK,
            channel: 'DELIVERY',
            status: 'DELIVERED',
            totalCents: 6_000,
            subtotalCents: 6_000,
            createdAt: new Date('2026-08-07T19:00:00Z'),
            sentAt: new Date('2026-08-07T19:05:00Z'),
            channelLink: null,
            items: [soldItem],
          },
        ]),
      },
    } as never);

    const productsReport = await reports.products(user, query);
    const productsRow = productsReport.products[0];

    // ---- 2. Relatório de canais ------------------------------------------
    const channelsReport = await reports.channels(user, query);
    const channelRow = channelsReport.channels[0];

    // ---- 3. Ficha técnica -------------------------------------------------
    const recipes = new RecipesService(
      { product: { findFirst: jest.fn().mockResolvedValue(product) } } as never,
      { create: jest.fn() } as never,
      { emitToBranch: jest.fn() } as never,
    );
    const sheet = await recipes.findByProduct(user, PRODUCT);

    // ---- 4. Engenharia de cardápio ---------------------------------------
    let storedMatrix: { items: Array<{ costCents: number }> } | null = null;
    const menuIntel = new MenuIntelService({
      ...branchRegionalization(),
      product: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: PRODUCT,
            name: 'Hambúrguer',
            categoryId: 'cat-1',
            priceCents: 3_000,
            costCents: MANUAL_COST_CENTS,
            recipe: { items: recipeItems },
          },
        ]),
      },
      orderItem: {
        groupBy: jest
          .fn()
          .mockResolvedValue([{ productId: PRODUCT, _sum: { quantity: 2 } }]),
      },
      $transaction: jest.fn().mockImplementation(async (run: unknown) => {
        const result = await (
          run as (
            tx: unknown,
          ) => Promise<{ items: Array<{ costCents: number }> }>
        )({
          $queryRaw: jest.fn().mockResolvedValue([{ locked: true }]),
          aiInsight: {
            findUnique: jest.fn().mockResolvedValue(null),
            findFirst: jest.fn().mockResolvedValue(null),
            upsert: jest.fn(),
          },
        });
        storedMatrix = result;
        return result;
      }),
    } as never);
    await menuIntel.computeAndStore(TENANT, BRANCH);
    const menuItem = storedMatrix!.items[0];

    // ---- 5. Tela do cardápio (ProductsService) ---------------------------
    const products = new ProductsService(
      {
        product: {
          findMany: jest.fn().mockResolvedValue([
            {
              id: PRODUCT,
              name: 'Hambúrguer',
              priceCents: 3_000,
              costCents: MANUAL_COST_CENTS,
              recipe: { items: recipeItems },
            },
          ]),
        },
        kitchenStation: { findMany: jest.fn().mockResolvedValue([]) },
      } as never,
      { create: jest.fn() } as never,
      { emitToBranch: jest.fn() } as never,
    );
    const catalogRow = (await products.findAll(user))[0];

    // ---- 6. Razão do estoque (o que vira o CMV do overview) --------------
    const movements: Array<{ totalCostCents: number }> = [];
    const stock = new StockService(
      { $transaction: jest.fn() } as never,
      { create: jest.fn() } as never,
      { emitToBranch: jest.fn() } as never,
      {
        ensureBranchSettings: jest.fn().mockResolvedValue({
          allowNegativeStock: true,
          stockConsumptionTiming: 'ON_BILL_CLOSED',
        }),
      } as never,
    );
    await stock.consumeOrderItems(
      {
        orderItem: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'item-1',
            status: OrderItemStatus.DELIVERED,
            quantity: 2,
            stockConsumedAt: null,
            recipeSnapshot: null,
            product: { name: 'Hambúrguer', recipe: { items: recipeItems } },
          }),
          update: jest.fn(),
        },
        ingredient: {
          updateMany: jest.fn().mockResolvedValue({ count: 1 }),
          findFirstOrThrow: jest
            .fn()
            .mockImplementation(({ where }: { where: { id: string } }) =>
              Promise.resolve({
                id: where.id,
                name: where.id,
                unit: 'KG',
                currentStock: new Prisma.Decimal(10),
                minimumStock: new Prisma.Decimal(1),
                averageCostCents: 0,
              }),
            ),
        },
        stockMovement: {
          findFirst: jest.fn().mockResolvedValue(null),
          create: jest.fn().mockImplementation((argument: unknown) => {
            movements.push(
              (argument as { data: { totalCostCents: number } }).data,
            );
            return Promise.resolve({ id: 'movement' });
          }),
        },
        operationalAlert: {
          findFirst: jest.fn().mockResolvedValue(null),
          create: jest.fn(),
          update: jest.fn(),
        },
      } as never,
      user,
      ['item-1'],
    );
    const ledgerCostCents = movements.reduce(
      (total, movement) => total + movement.totalCostCents,
      0,
    );

    // ---- O VEREDITO -------------------------------------------------------
    // Custo UNITÁRIO idêntico em todo ponto que expõe custo por unidade.
    expect(sheet.effectiveCostCents).toBe(RECIPE_UNIT_COST_CENTS);
    expect(menuItem.costCents).toBe(RECIPE_UNIT_COST_CENTS);
    expect(catalogRow.effectiveCostCents).toBe(RECIPE_UNIT_COST_CENTS);
    expect(catalogRow.costSource).toBe('RECIPE');

    // Custo da LINHA (2 unidades) idêntico em todo ponto agregado — inclusive
    // no razão do estoque, que é de onde sai o CMV do `overview`. Era ele
    // contra `products` no MESMO `full()`.
    const expectedLineCost = RECIPE_UNIT_COST_CENTS * 2;
    expect(productsRow.costCents).toBe(expectedLineCost);
    expect(channelRow.costCents).toBe(expectedLineCost);
    expect(ledgerCostCents).toBe(expectedLineCost);

    // E nenhum deles é o custo manual velho, que era a resposta antiga.
    expect(productsRow.costCents).not.toBe(MANUAL_COST_CENTS * 2);
    expect(productsRow.costSources).toEqual(['RECIPE']);
    expect(productsRow.unitsWithoutCost).toBe(0);
  });

  /**
   * Item COM snapshot: o congelado vence em TODOS os pontos de leitura de item
   * vendido, mesmo depois de a receita mudar. É o que impede a margem de
   * ontem de se mover quando o cadastro muda hoje.
   */
  it('item congelado responde o mesmo custo nos relatórios, mesmo com a receita alterada', async () => {
    const FROZEN = 480;
    const frozenItem = {
      ...soldItem,
      unitCostSnapshotCents: FROZEN,
      costSourceSnapshot: 'RECIPE',
      product: {
        ...soldItem.product,
        // Receita reescrita depois da venda: ingrediente três vezes mais caro.
        recipe: {
          items: [
            {
              ingredientId: 'carne',
              quantity: new Prisma.Decimal(0.15),
              ingredient: { name: 'Carne', averageCostCents: 9_000 },
            },
          ],
        },
      },
    };

    const reports = new ReportsService({
      ...branchRegionalization(),
      orderItem: { findMany: jest.fn().mockResolvedValue([frozenItem]) },
      order: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'order-1',
            origin: OrderOrigin.PUBLIC_LINK,
            channel: 'DELIVERY',
            status: 'DELIVERED',
            totalCents: 6_000,
            subtotalCents: 6_000,
            createdAt: new Date('2026-08-07T19:00:00Z'),
            sentAt: new Date('2026-08-07T19:05:00Z'),
            channelLink: null,
            items: [frozenItem],
          },
        ]),
      },
    } as never);

    const productsRow = (await reports.products(user, query)).products[0];
    const channelRow = (await reports.channels(user, query)).channels[0];

    expect(productsRow.costCents).toBe(FROZEN * 2);
    expect(channelRow.costCents).toBe(FROZEN * 2);
    expect(productsRow.costSources).toEqual(['FROZEN']);
  });

  /**
   * RED — A RECEITA SEM PREÇO ERA A PIOR MENTIRA DO RELATÓRIO.
   *
   * Ficha técnica montada, ingredientes ainda em `averageCostCents = 0` (o
   * default do schema, preservado por `StockService.manualIn` quando a entrada
   * de estoque não traz preço unitário). O degrau RECIPE respondia
   * `{ unitCostCents: 0, known: true }` e ATROPELAVA o custo manual de R$ 12,00
   * que já estava lá — então `products()` devolvia `costCents: 0`,
   * `marginPercent: 100`, `costSources: ['RECIPE']` e `unitsWithoutCost: 0`.
   *
   * O relatório AFIRMAVA conhecer o custo. Pior que não saber: é uma regressão
   * contra o comportamento anterior, que ao menos mostrava os R$ 12,00.
   */
  it('receita sem preço não apaga o custo manual do relatório', async () => {
    const semPrecoNaReceita = {
      ...soldItem,
      product: {
        name: 'Hambúrguer',
        costCents: MANUAL_COST_CENTS,
        category: { name: 'Lanches' },
        recipe: {
          items: [
            {
              ingredientId: 'carne',
              quantity: new Prisma.Decimal(0.2),
              ingredient: { name: 'Carne', averageCostCents: 0 },
            },
            {
              ingredientId: 'pao',
              quantity: new Prisma.Decimal(1),
              ingredient: { name: 'Pão', averageCostCents: 0 },
            },
          ],
        },
      },
    };
    const reports = new ReportsService({
      ...branchRegionalization(),
      orderItem: { findMany: jest.fn().mockResolvedValue([semPrecoNaReceita]) },
    } as never);

    const row = (await reports.products(user, query)).products[0];

    expect(row.costCents).toBe(MANUAL_COST_CENTS * 2);
    expect(row.costSources).toEqual(['MANUAL']);
    expect(row.marginPercent).not.toBe(100);
    expect(row.unitsWithPartialCost).toBe(0);
  });

  /**
   * Receita PARCIALMENTE precificada: o número é o melhor disponível, mas é um
   * PISO. O relatório entrega o piso E diz quantas unidades vieram dele — sem
   * isso, margem subestimada e margem apurada ficam indistinguíveis na tela.
   */
  it('receita parcialmente precificada é entregue como piso, e contada', async () => {
    const parcial = {
      ...soldItem,
      product: {
        name: 'Hambúrguer',
        costCents: MANUAL_COST_CENTS,
        category: { name: 'Lanches' },
        recipe: {
          items: [
            {
              ingredientId: 'carne',
              quantity: new Prisma.Decimal(0.2),
              ingredient: { name: 'Carne', averageCostCents: 3_000 },
            },
            {
              ingredientId: 'queijo',
              quantity: new Prisma.Decimal(0.05),
              ingredient: { name: 'Queijo', averageCostCents: 0 },
            },
          ],
        },
      },
    };
    const reports = new ReportsService({
      ...branchRegionalization(),
      orderItem: { findMany: jest.fn().mockResolvedValue([parcial]) },
    } as never);

    const row = (await reports.products(user, query)).products[0];

    expect(row.costCents).toBe(600 * 2);
    expect(row.costSources).toEqual(['RECIPE']);
    expect(row.unitsWithoutCost).toBe(0);
    expect(row.unitsWithPartialCost).toBe(2);
  });

  /**
   * HONESTIDADE: prato sem receita e sem custo manual não vira "margem 100%"
   * silenciosa — o relatório conta quantas unidades saíram sem custo conhecido.
   */
  it('prato sem custo em nenhum degrau é contado como desconhecido', async () => {
    const semCusto = {
      ...soldItem,
      product: {
        name: 'Água',
        costCents: 0,
        category: { name: 'Bebidas' },
        recipe: null,
      },
    };
    const reports = new ReportsService({
      ...branchRegionalization(),
      orderItem: { findMany: jest.fn().mockResolvedValue([semCusto]) },
    } as never);

    const row = (await reports.products(user, query)).products[0];
    expect(row.costCents).toBe(0);
    expect(row.unitsWithoutCost).toBe(2);
    expect(row.costSources).toEqual(['UNKNOWN']);
  });

  /**
   * OS AGREGADOS NÃO SÃO O MESMO NÚMERO — E ISSO É PROJETO, NÃO BUG.
   * ================================================================
   *
   * A autoridade única garante a BASE DE CUSTO POR UNIDADE: o mesmo prato
   * responde o mesmo custo unitário em todo ponto de leitura, e o razão do
   * estoque grava esse mesmo unitário. O que ela NÃO garante — e nunca poderia
   * — é que `Σ products[].costCents` bata com `overview.inventory.cmvCents`.
   *
   * Os dois testes abaixo existem para que ninguém "conserte" a diferença:
   *
   *   (1) ESCOPO — `products()` recorta por `bill.closedAt` e só enxerga venda
   *       com sessão de mesa; o CMV recorta por `stockMovement.createdAt` e
   *       inclui balcão e delivery, que não têm `session.bill`.
   *   (2) COBERTURA — prato sem receita não produz movimento de estoque
   *       nenhum: o custo dele entra em `products[]` e em NADA no CMV.
   *
   * O cabeçalho de `cogs.ts`, a migration e o doc de `ProductsReport` dizem
   * exatamente isso. Se um dia alguém quiser mesmo reconciliar, o caminho é um
   * `cmvReconciliation` explícito no `overview()` — não apagar um dos lados.
   */
  describe('os agregados divergem por escopo e por cobertura', () => {
    it('(1) products() conta mesa, conta própria e iFood; só o que foi vendido', async () => {
      let capturedWhere: Record<string, unknown> = {};
      const reports = new ReportsService({
        ...branchRegionalization(),
        orderItem: {
          findMany: jest
            .fn()
            .mockImplementation(
              ({ where }: { where: Record<string, never> }) => {
                capturedWhere = where;
                return Promise.resolve([]);
              },
            ),
        },
      } as never);

      await reports.products(user, query);

      // Antes só a conta de sessão de mesa contava, e balcão, link e iFood sumiam
      // do relatório de produtos embora a baixa deles escrevesse o CMV. Conta
      // precisa estar FECHADA; o iFood corta pela criação, porque não fecha conta.
      const orderScope = capturedWhere.order as {
        OR: [
          {
            origin: { notIn: string[] };
            OR: [
              { session: { bill: Record<string, unknown> } },
              { bill: Record<string, unknown> },
            ];
          },
          { origin: { in: string[] }; createdAt: unknown },
        ];
      };
      // Marketplace (iFood e 99Food) corta pela criacao: os dois nao fecham
      // conta aqui. O resto continua pela conta fechada.
      const [comConta, marketplace] = orderScope.OR;
      expect(comConta.OR[0].session.bill.closedAt).toBeDefined();
      expect(comConta.OR[1].bill.closedAt).toBeDefined();
      expect(comConta.origin.notIn).toEqual(['IFOOD', 'NINETYNINE_FOOD']);
      expect(marketplace.origin.in).toEqual(['IFOOD', 'NINETYNINE_FOOD']);
      expect(marketplace.createdAt).toBeDefined();
    });

    it('(2) prato sem receita entra em products() e em NADA no razão do estoque', async () => {
      const semReceita = {
        ...soldItem,
        product: {
          name: 'Refrigerante lata',
          costCents: 300,
          category: { name: 'Bebidas' },
          recipe: null,
        },
      };
      const reports = new ReportsService({
        ...branchRegionalization(),
        orderItem: { findMany: jest.fn().mockResolvedValue([semReceita]) },
      } as never);
      const row = (await reports.products(user, query)).products[0];

      const movements: Array<{ totalCostCents: number }> = [];
      const stock = new StockService(
        { $transaction: jest.fn() } as never,
        { create: jest.fn() } as never,
        { emitToBranch: jest.fn() } as never,
        {
          ensureBranchSettings: jest.fn().mockResolvedValue({
            allowNegativeStock: true,
            stockConsumptionTiming: 'ON_BILL_CLOSED',
          }),
        } as never,
      );
      await stock.consumeOrderItems(
        {
          orderItem: {
            findFirst: jest.fn().mockResolvedValue({
              id: 'item-1',
              status: OrderItemStatus.DELIVERED,
              quantity: 2,
              stockConsumedAt: null,
              recipeSnapshot: null,
              product: { name: 'Refrigerante lata', recipe: null },
            }),
            update: jest.fn(),
          },
          ingredient: { updateMany: jest.fn(), findFirstOrThrow: jest.fn() },
          stockMovement: {
            findFirst: jest.fn().mockResolvedValue(null),
            create: jest.fn().mockImplementation((argument: unknown) => {
              movements.push(
                (argument as { data: { totalCostCents: number } }).data,
              );
              return Promise.resolve({ id: 'movement' });
            }),
          },
          operationalAlert: {
            findFirst: jest.fn().mockResolvedValue(null),
            create: jest.fn(),
            update: jest.fn(),
          },
        } as never,
        user,
        ['item-1'],
      );

      // O MESMO item: R$ 6,00 na margem por produto, R$ 0,00 no CMV.
      expect(row.costCents).toBe(600);
      expect(row.costSources).toEqual(['MANUAL']);
      expect(movements).toHaveLength(0);
    });
  });
});

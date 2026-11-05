import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Prisma, StockMovementType } from '@prisma/client';
import { AuditLogService } from '../audit/audit.service';
import type { JwtPayload } from '../auth/auth.types';
import { PrismaService } from '../database/prisma.service';
import {
  beginFiscalConfigurationChange,
  recordFiscalConfigurationChange,
} from '../fiscal/fiscal-configuration';
import { StockService } from '../inventory/stock.service';
import { RealtimeService } from '../realtime/realtime.service';
import type { SeparateBrandDto } from './dto/brand-separation.dto';

/** O que a marca leva para o estoque proprio. Zerado e o padrao: nada se move. */
export type StockStart = 'ZERO' | 'HALF' | 'ALL';

type Scope = { tenantId: string; branchId: string };

type CategoryRow = {
  id: string;
  name: string;
  mainStoreHidden: boolean;
};

/**
 * SEPARAR UMA MARCA: cardapio e estoque proprios, com os pedidos caindo no mesmo
 * lugar. Cozinha, entregas, caixa e a tela de pedidos nao mudam.
 *
 * NADA E APAGADO, e essa e a regra que decide o desenho. Separar e COPIAR: a marca
 * ganha os proprios produtos, complementos e fichas, e os originais continuam
 * vendendo nas outras lojas, com o preco e o estoque de sempre. Pedido antigo
 * segue apontando para o produto antigo, entao relatorio e historico nao mudam.
 *
 * A COPIA LEVA TODAS AS COLUNAS, por construcao: as linhas sao lidas inteiras e so
 * o que nao pode repetir sai (`id`, datas, colunas geradas). Listar campo a campo
 * foi o que perdeu `pricingMode` e `priceMultiplierBps` na primeira versao da
 * importacao, e o meio a meio passava a somar em vez de cobrar o maior.
 *
 * O ESTOQUE ACOMPANHA O PRODUTO. A baixa segue a ficha tecnica: basta a ficha da
 * copia apontar para o insumo da marca, e `consumeOrderItemsAtTiming` nao muda uma
 * linha. Por isso estoque proprio exige cardapio proprio: o mesmo produto em duas
 * lojas tem uma ficha so, e nao ha de qual estoque baixar.
 *
 * O IFOOD NAO PERCEBE. O vinculo e o preco de canal das conexoes desta marca passam
 * a apontar para a copia, com o mesmo id externo: o item la continua o mesmo, e o
 * pedido novo cai no produto novo.
 * Vinculo carimbado pela PUBLICACAO guarda o id do produto antigo como codigo
 * externo: o planejador (`catalog-publication.ts`) reconhece esse codigo e diz
 * UPDATE, nao CREATE. `sourceProductId`/`sourceCategoryId` guardam a origem: cupom
 * da filial, clube e destaque aceitam a copia pelo original.
 */
@Injectable()
export class BrandSeparationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditLogService,
    private readonly realtime: RealtimeService,
    // OPCIONAL e no FIM: o spec de banco constroi com tres argumentos.
    @Optional() private readonly stock?: StockService,
  ) {}

  /** A previa: o que a separacao faria, sem gravar nada. */
  async preview(user: JwtPayload, brandId: string) {
    const scope = this.scope(user);
    const brand = await this.findBrand(scope, brandId);
    const plan = await this.readPlan(this.prisma, scope, brandId);
    const withRecipe = plan.products.filter((product) =>
      plan.recipes.some((recipe) => recipe.productId === product.id),
    ).length;
    return {
      brand: {
        id: brand.id,
        name: brand.name,
        ownMenuAt: brand.ownMenuAt,
        ownStockAt: brand.ownStockAt,
      },
      menu: {
        categories: plan.categoriesToCopy.length,
        products: plan.products.length,
        groups: plan.groups.length,
        options: plan.modifiers.length,
        withRecipe,
        // O que ja e so dela nao precisa de copia: fica como esta.
        alreadyOwnCategories: plan.ownCategories.length,
        // Vinculos do iFood e precos de canal que passam a apontar para a copia.
        partnerLinks: plan.mappings.length,
        channelPrices: plan.channelPrices.length,
      },
      stock: {
        ingredients: plan.ingredients.map((ingredient) => ({
          id: ingredient.id,
          name: ingredient.name,
          unit: ingredient.unit,
          currentStock: Number(ingredient.currentStock),
        })),
      },
    };
  }

  async separate(user: JwtPayload, brandId: string, dto: SeparateBrandDto) {
    const scope = this.scope(user);
    const brand = await this.findBrand(scope, brandId);
    const wantsMenu = dto.menu === true;
    const wantsStock = dto.stock === true;
    if (!wantsMenu && !wantsStock) {
      throw new BadRequestException('Escolha o que separar.');
    }
    if (wantsMenu && brand.ownMenuAt) {
      throw new ConflictException('O cardápio desta marca já é próprio.');
    }
    if (wantsStock && brand.ownStockAt) {
      throw new ConflictException('O estoque desta marca já é próprio.');
    }
    // O mesmo produto em duas lojas tem uma ficha so: nao ha de qual estoque baixar.
    if (wantsStock && !wantsMenu && !brand.ownMenuAt) {
      throw new BadRequestException(
        'Estoque próprio precisa de cardápio próprio.',
      );
    }
    if (wantsMenu) {
      const plan = await this.readPlan(this.prisma, scope, brandId);
      if (
        plan.categoriesToCopy.length === 0 &&
        plan.ownCategories.length === 0
      ) {
        throw new BadRequestException(
          'Esta marca ainda não tem categoria para separar.',
        );
      }
    }
    const stockStart: StockStart = dto.stockStart ?? 'ZERO';
    const publication = { actorId: user.sub, reason: 'BRAND_SEPARATED' };

    const outcome = await this.prisma.$transaction(async (tx) => {
      await beginFiscalConfigurationChange(tx, scope, publication);
      const now = new Date();
      const menu = wantsMenu
        ? await this.copyMenu(tx, scope, brandId, now)
        : { categories: [], products: [], groups: 0, options: 0, recipes: 0 };
      const stock = wantsStock
        ? await this.copyStock(tx, scope, brandId, stockStart, user.sub)
        : { ingredients: 0, moved: 0, touched: [] as string[] };
      // Duas pessoas separando ao mesmo tempo: o lock fiscal serializa, e a
      // segunda encontra a marca ja carimbada. Ela nao copia de novo, mas tambem
      // nao pode responder "separada" com zeros: a transacao dela volta.
      const stamped = await tx.brand.updateMany({
        where: {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          id: brandId,
          ...(wantsMenu ? { ownMenuAt: null } : {}),
          ...(wantsStock ? { ownStockAt: null } : {}),
        },
        data: {
          ...(wantsMenu ? { ownMenuAt: now } : {}),
          ...(wantsStock ? { ownStockAt: now } : {}),
        },
      });
      if (stamped.count === 0) {
        throw new ConflictException(
          'Esta marca acabou de ser separada por outra pessoa.',
        );
      }
      await recordFiscalConfigurationChange(tx, scope, publication, {
        categoryIds: menu.categories,
        productIds: menu.products,
      });
      return {
        categories: menu.categories.length,
        products: menu.products.length,
        groups: menu.groups,
        options: menu.options,
        recipes: menu.recipes,
        ingredients: stock.ingredients,
        moved: stock.moved,
        touched: stock.touched,
      };
    });
    const { touched, ...result } = outcome;

    await this.audit.create({
      ...scope,
      userId: user.sub,
      action: 'storefront.brand_separated',
      entity: 'Brand',
      entityId: brandId,
      after: {
        menu: wantsMenu,
        stock: wantsStock,
        ...(wantsStock ? { stockStart } : {}),
        ...result,
      },
    });
    this.realtime.emitToBranch(scope.tenantId, scope.branchId, 'menu.updated', {
      entity: 'category',
    });
    // Saldo movido pode cruzar o minimo dos DOIS lados: o alerta e recalculado
    // como numa saida, e as outras telas de Estoque releem a lista.
    for (const ingredientId of touched) {
      this.realtime.emitToBranch(
        scope.tenantId,
        scope.branchId,
        'stock.updated',
        { ingredientId },
      );
      await this.stock?.refreshIngredientAlert(user, ingredientId);
    }
    return { separated: { menu: wantsMenu, stock: wantsStock }, ...result };
  }

  /**
   * O que a separacao mexe. Uma leitura so para a previa e para a gravacao: a tela
   * nao pode prometer um numero e o servidor copiar outro.
   */
  private async readPlan(
    db: Pick<
      Prisma.TransactionClient,
      | 'categoryBrand'
      | 'category'
      | 'product'
      | 'productModifierGroup'
      | 'modifierGroup'
      | 'modifier'
      | 'recipe'
      | 'recipeItem'
      | 'ingredient'
      | 'integrationConnection'
      | 'integrationMapping'
      | 'productChannelPrice'
    >,
    scope: Scope,
    brandId: string,
  ) {
    const links = await db.categoryBrand.findMany({
      where: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        brandId,
      },
      select: { categoryId: true },
    });
    const categoryIds = links.map((link) => link.categoryId);
    const [categories, otherLinks] = await Promise.all([
      db.category.findMany({
        where: {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          id: { in: categoryIds },
        },
        orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }, { id: 'asc' }],
      }),
      db.categoryBrand.findMany({
        where: {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          categoryId: { in: categoryIds },
          brandId: { not: brandId },
        },
        select: { categoryId: true },
      }),
    ]);
    // Ja e so dela quando nenhuma outra loja a vende: nem marca, nem a principal.
    const shared = new Set(otherLinks.map((link) => link.categoryId));
    const isOwn = (category: CategoryRow) =>
      category.mainStoreHidden && !shared.has(category.id);
    const categoriesToCopy = categories.filter((category) => !isOwn(category));
    const ownCategories = categories.filter((category) => isOwn(category));
    const copyIds = categoriesToCopy.map((category) => category.id);
    const ownIds = ownCategories.map((category) => category.id);

    const products = await db.product.findMany({
      where: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        categoryId: { in: copyIds },
      },
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }, { id: 'asc' }],
      omit: { searchFolded: true },
    });
    const ownProducts = await db.product.findMany({
      where: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        categoryId: { in: ownIds },
      },
      select: { id: true },
    });
    const productIds = products.map((product) => product.id);
    const groupLinks = await db.productModifierGroup.findMany({
      where: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        productId: { in: productIds },
      },
    });
    const groupIds = [...new Set(groupLinks.map((l) => l.modifierGroupId))];
    // Grupo que um produto JA so da marca divide com um produto de fora tambem
    // vira copia, e o produto ja dela passa a usar a copia: senao a marca ficaria
    // com dois "Sabores", e editar um nao mudaria o outro.
    const ownProductIds = ownProducts.map((product) => product.id);
    const ownLinks = ownProductIds.length
      ? await db.productModifierGroup.findMany({
          where: {
            tenantId: scope.tenantId,
            branchId: scope.branchId,
            productId: { in: ownProductIds },
          },
        })
      : [];
    const ownOnlyGroupIds = [
      ...new Set(ownLinks.map((l) => l.modifierGroupId)),
    ].filter((id) => !groupIds.includes(id));
    const outsideLinks = ownOnlyGroupIds.length
      ? await db.productModifierGroup.findMany({
          where: {
            tenantId: scope.tenantId,
            branchId: scope.branchId,
            modifierGroupId: { in: ownOnlyGroupIds },
            productId: { notIn: [...productIds, ...ownProductIds] },
          },
          select: { modifierGroupId: true },
        })
      : [];
    const allGroupIds = [
      ...groupIds,
      ...new Set(outsideLinks.map((l) => l.modifierGroupId)),
    ];
    const ownRelinks = ownLinks.filter((l) =>
      allGroupIds.includes(l.modifierGroupId),
    );
    const [groups, modifiers, recipes] = await Promise.all([
      db.modifierGroup.findMany({
        where: {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          id: { in: allGroupIds },
        },
      }),
      db.modifier.findMany({
        where: {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          modifierGroupId: { in: allGroupIds },
        },
      }),
      db.recipe.findMany({
        where: {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          productId: { in: productIds },
        },
      }),
    ]);
    const connections = await db.integrationConnection.findMany({
      where: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        brandId,
      },
      select: { id: true },
    });
    const connectionIds = connections.map((connection) => connection.id);
    const [mappings, channelPrices] = await Promise.all([
      db.integrationMapping.findMany({
        where: {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          connectionId: { in: connectionIds },
          localEntityType: 'Product',
          localEntityId: { in: productIds },
          archivedAt: null,
        },
        select: { id: true, localEntityId: true },
      }),
      db.productChannelPrice.findMany({
        where: {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          connectionId: { in: connectionIds },
          productId: { in: productIds },
        },
        select: { id: true, productId: true },
      }),
    ]);

    // Os insumos que as fichas desta marca usam, copiadas ou ja dela. So os da
    // operacao: insumo que ja e da marca nao se copia de novo.
    const ownRecipes = await db.recipe.findMany({
      where: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        productId: { in: ownProducts.map((product) => product.id) },
      },
      select: { id: true },
    });
    const recipeIds = [...recipes, ...ownRecipes].map((recipe) => recipe.id);
    const items = await db.recipeItem.findMany({
      where: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        recipeId: { in: recipeIds },
      },
      select: { ingredientId: true },
    });
    const ingredients = await db.ingredient.findMany({
      where: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        id: { in: [...new Set(items.map((item) => item.ingredientId))] },
        brandId: null,
      },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
    });

    return {
      categoriesToCopy,
      ownCategories,
      products,
      groupLinks,
      ownRelinks,
      groups,
      modifiers,
      recipes,
      mappings,
      channelPrices,
      ingredients,
    };
  }

  private async copyMenu(
    tx: Prisma.TransactionClient,
    scope: Scope,
    brandId: string,
    now: Date,
  ) {
    const plan = await this.readPlan(tx, scope, brandId);

    const categoryOf = new Map<string, string>();
    for (const category of plan.categoriesToCopy) {
      const { id, createdAt, updatedAt, searchFolded, ...fields } = category;
      void createdAt;
      void updatedAt;
      void searchFolded;
      const copyId = randomUUID();
      categoryOf.set(id, copyId);
      await tx.category.create({
        data: {
          ...fields,
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          id: copyId,
          sourceCategoryId: id,
          mainStoreHidden: true,
          updatedAt: now,
        },
      });
    }
    const oldCategoryIds = [...categoryOf.keys()];
    const categoryCodes = await tx.categoryFiscalCode.findMany({
      where: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        categoryId: { in: oldCategoryIds },
      },
    });
    if (categoryCodes.length > 0) {
      await tx.categoryFiscalCode.createMany({
        data: categoryCodes.map(({ id, createdAt, updatedAt, ...fields }) => {
          void id;
          void createdAt;
          void updatedAt;
          return {
            ...fields,
            tenantId: scope.tenantId,
            branchId: scope.branchId,
            id: randomUUID(),
            categoryId: categoryOf.get(fields.categoryId) as string,
          };
        }),
      });
    }

    // A marca sai das categorias da operacao e entra nas proprias. As originais
    // seguem nas outras lojas.
    await tx.categoryBrand.deleteMany({
      where: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        brandId,
        categoryId: { in: oldCategoryIds },
      },
    });
    if (categoryOf.size > 0) {
      await tx.categoryBrand.createMany({
        data: [...categoryOf.values()].map((categoryId) => ({
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          categoryId,
          brandId,
        })),
      });
    }

    const productOf = new Map<string, string>();
    if (plan.products.length > 0) {
      await tx.product.createMany({
        data: plan.products.map((product) => {
          const { id, createdAt, updatedAt, ...fields } = product;
          void createdAt;
          void updatedAt;
          const copyId = randomUUID();
          productOf.set(id, copyId);
          return {
            ...fields,
            tenantId: scope.tenantId,
            branchId: scope.branchId,
            id: copyId,
            sourceProductId: id,
            categoryId: categoryOf.get(fields.categoryId as string) as string,
            updatedAt: now,
          };
        }),
      });
    }
    const oldProductIds = [...productOf.keys()];
    const productCodes = await tx.productFiscalCode.findMany({
      where: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        productId: { in: oldProductIds },
      },
    });
    if (productCodes.length > 0) {
      await tx.productFiscalCode.createMany({
        data: productCodes.map(({ id, createdAt, updatedAt, ...fields }) => {
          void id;
          void createdAt;
          void updatedAt;
          return {
            ...fields,
            tenantId: scope.tenantId,
            branchId: scope.branchId,
            id: randomUUID(),
            productId: productOf.get(fields.productId) as string,
          };
        }),
      });
    }

    // Complementos: uma copia por grupo, como no original, e com TODAS as colunas.
    const groupOf = new Map<string, string>();
    if (plan.groups.length > 0) {
      await tx.modifierGroup.createMany({
        data: plan.groups.map((group) => {
          const { id, createdAt, updatedAt, ...fields } = group;
          void createdAt;
          void updatedAt;
          const copyId = randomUUID();
          groupOf.set(id, copyId);
          return {
            ...fields,
            tenantId: scope.tenantId,
            branchId: scope.branchId,
            id: copyId,
            updatedAt: now,
          };
        }),
      });
    }
    if (plan.modifiers.length > 0) {
      await tx.modifier.createMany({
        data: plan.modifiers.map((modifier) => {
          const { id, createdAt, updatedAt, ...fields } = modifier;
          void id;
          void createdAt;
          void updatedAt;
          return {
            ...fields,
            tenantId: scope.tenantId,
            branchId: scope.branchId,
            id: randomUUID(),
            modifierGroupId: groupOf.get(fields.modifierGroupId) as string,
            updatedAt: now,
          };
        }),
      });
    }
    if (plan.groupLinks.length > 0) {
      await tx.productModifierGroup.createMany({
        data: plan.groupLinks.map((link) => {
          const { id, createdAt, ...fields } = link;
          void id;
          void createdAt;
          return {
            ...fields,
            tenantId: scope.tenantId,
            branchId: scope.branchId,
            id: randomUUID(),
            productId: productOf.get(fields.productId) as string,
            modifierGroupId: groupOf.get(fields.modifierGroupId) as string,
          };
        }),
      });
    }

    for (const link of plan.ownRelinks) {
      await tx.productModifierGroup.updateMany({
        where: {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          id: link.id,
        },
        data: { modifierGroupId: groupOf.get(link.modifierGroupId) as string },
      });
    }

    // Fichas tecnicas: ainda no insumo da operacao. Se o estoque tambem se separar,
    // `copyStock` troca o insumo depois, na mesma transacao.
    const recipeOf = new Map<string, string>();
    if (plan.recipes.length > 0) {
      await tx.recipe.createMany({
        data: plan.recipes.map((recipe) => {
          const { id, createdAt, updatedAt, ...fields } = recipe;
          void createdAt;
          void updatedAt;
          const copyId = randomUUID();
          recipeOf.set(id, copyId);
          return {
            ...fields,
            tenantId: scope.tenantId,
            branchId: scope.branchId,
            id: copyId,
            productId: productOf.get(fields.productId) as string,
            updatedAt: now,
          };
        }),
      });
      const items = await tx.recipeItem.findMany({
        where: {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          recipeId: { in: [...recipeOf.keys()] },
        },
      });
      if (items.length > 0) {
        await tx.recipeItem.createMany({
          data: items.map((item) => {
            const { id, createdAt, ...fields } = item;
            void id;
            void createdAt;
            return {
              ...fields,
              tenantId: scope.tenantId,
              branchId: scope.branchId,
              id: randomUUID(),
              recipeId: recipeOf.get(fields.recipeId) as string,
            };
          }),
        });
      }
    }

    // O iFood desta marca passa a cair na copia, com o mesmo item externo.
    for (const mapping of plan.mappings) {
      await tx.integrationMapping.updateMany({
        where: {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          id: mapping.id,
        },
        data: { localEntityId: productOf.get(mapping.localEntityId) as string },
      });
    }
    for (const price of plan.channelPrices) {
      await tx.productChannelPrice.updateMany({
        where: {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          id: price.id,
        },
        data: { productId: productOf.get(price.productId) as string },
      });
    }

    // Cupom, banner e story DESTA marca que apontavam para o original.
    for (const [from, to] of productOf) {
      await tx.coupon.updateMany({
        where: {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          brandId,
          rewardProductId: from,
        },
        data: { rewardProductId: to },
      });
    }
    await this.retarget(tx, scope, brandId, 'PRODUCT', productOf);
    await this.retarget(tx, scope, brandId, 'CATEGORY', categoryOf);

    return {
      categories: [...categoryOf.values()],
      products: [...productOf.values()],
      groups: groupOf.size,
      options: plan.modifiers.length,
      recipes: recipeOf.size,
    };
  }

  /** Banner e story guardam o alvo em texto (`targetRef`), sem chave estrangeira. */
  private async retarget(
    tx: Prisma.TransactionClient,
    scope: Scope,
    brandId: string,
    targetKind: 'PRODUCT' | 'CATEGORY',
    map: Map<string, string>,
  ) {
    const refs = [...map.keys()];
    const [banners, stories] = await Promise.all([
      tx.storefrontBanner.findMany({
        where: {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          brandId,
          targetKind,
          targetRef: { in: refs },
        },
        select: { id: true, targetRef: true },
      }),
      tx.storefrontStory.findMany({
        where: {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          brandId,
          targetKind,
          targetRef: { in: refs },
        },
        select: { id: true, targetRef: true },
      }),
    ]);
    for (const banner of banners) {
      await tx.storefrontBanner.updateMany({
        where: {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          id: banner.id,
        },
        data: { targetRef: map.get(banner.targetRef as string) as string },
      });
    }
    for (const story of stories) {
      await tx.storefrontStory.updateMany({
        where: {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          id: story.id,
        },
        data: { targetRef: map.get(story.targetRef) as string },
      });
    }
  }

  /**
   * Cada insumo que a marca usa ganha uma copia dela, e as fichas passam a apontar
   * para a copia. O saldo: zerado nao move nada; metade ou tudo sai da operacao com
   * um par de movimentos, para o historico de cada lado fechar.
   */
  private async copyStock(
    tx: Prisma.TransactionClient,
    scope: Scope,
    brandId: string,
    start: StockStart,
    actorId: string,
  ) {
    // Relido aqui, depois de `copyMenu`: as fichas copiadas ja sao da marca.
    const plan = await this.readPlan(tx, scope, brandId);
    const ownProducts = await tx.product.findMany({
      where: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        category: { brands: { some: { brandId } } },
      },
      select: { id: true },
    });
    const recipes = await tx.recipe.findMany({
      where: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        productId: { in: ownProducts.map((product) => product.id) },
      },
      select: { id: true },
    });
    const recipeIds = recipes.map((recipe) => recipe.id);
    let moved = 0;
    const touched: string[] = [];
    for (const ingredient of plan.ingredients) {
      const available = ingredient.currentStock;
      const quantity =
        start === 'ZERO' || available.lte(0)
          ? new Prisma.Decimal(0)
          : start === 'ALL'
            ? available
            : available.div(2).toDecimalPlaces(3);
      const { id, createdAt, updatedAt, ...fields } = ingredient;
      void createdAt;
      void updatedAt;
      const copy = await tx.ingredient.create({
        data: {
          ...fields,
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          id: randomUUID(),
          brandId,
          currentStock: quantity,
        },
        select: { id: true },
      });
      touched.push(id, copy.id);
      await tx.recipeItem.updateMany({
        where: {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          recipeId: { in: recipeIds },
          ingredientId: id,
        },
        data: { ingredientId: copy.id },
      });
      if (quantity.gt(0)) {
        moved += 1;
        await tx.ingredient.updateMany({
          where: {
            tenantId: scope.tenantId,
            branchId: scope.branchId,
            id,
          },
          data: { currentStock: { decrement: quantity } },
        });
        const movement = {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          quantity,
          unitCostCents: fields.averageCostCents,
          totalCostCents: Math.round(
            quantity.toNumber() * fields.averageCostCents,
          ),
          reason: 'Estoque próprio da marca',
          referenceType: 'BRAND_SEPARATION',
          referenceId: brandId,
          createdBy: actorId,
        };
        await tx.stockMovement.createMany({
          data: [
            {
              ...movement,
              tenantId: scope.tenantId,
              branchId: scope.branchId,
              ingredientId: id,
              type: StockMovementType.TRANSFER_OUT,
            },
            {
              ...movement,
              tenantId: scope.tenantId,
              branchId: scope.branchId,
              ingredientId: copy.id,
              type: StockMovementType.TRANSFER_IN,
            },
          ],
        });
      }
    }
    return { ingredients: plan.ingredients.length, moved, touched };
  }

  private async findBrand(scope: Scope, brandId: string) {
    const brand = await this.prisma.brand.findFirst({
      where: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        id: brandId,
      },
      select: { id: true, name: true, ownMenuAt: true, ownStockAt: true },
    });
    if (!brand) throw new NotFoundException('Marca não encontrada');
    return brand;
  }

  private scope(user: JwtPayload): Scope {
    if (!user.branchId) {
      throw new BadRequestException('Usuário sem filial ativa');
    }
    return { tenantId: user.tenantId, branchId: user.branchId };
  }
}

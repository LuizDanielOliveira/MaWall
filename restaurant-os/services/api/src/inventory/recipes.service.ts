import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { JwtPayload } from '../auth/auth.types';
import { AuditLogService } from '../audit/audit.service';
import {
  liveRecipeLines,
  recipeUnitCostCents,
  resolveProductCogs,
} from '../costing/cogs';
import { PrismaService } from '../database/prisma.service';
import { RealtimeService } from '../realtime/realtime.service';
import { UpdateRecipeDto } from './dto/update-recipe.dto';

@Injectable()
export class RecipesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditLogService: AuditLogService,
    private readonly realtimeService: RealtimeService,
  ) {}

  async findByProduct(user: JwtPayload, productId: string) {
    const branchId = this.getBranchId(user);
    const product = await this.prisma.product.findFirst({
      where: {
        id: productId,
        tenantId: user.tenantId,
        branchId,
      },
      include: {
        recipe: {
          include: {
            items: {
              orderBy: { createdAt: 'asc' },
              include: { ingredient: true },
            },
          },
        },
      },
    });

    if (!product) throw new NotFoundException('Produto não encontrado');
    return this.serializeRecipe(product);
  }

  async update(user: JwtPayload, productId: string, dto: UpdateRecipeDto) {
    const branchId = this.getBranchId(user);
    const product = await this.prisma.product.findFirst({
      where: {
        id: productId,
        tenantId: user.tenantId,
        branchId,
      },
      include: {
        recipe: {
          include: { items: true },
        },
        category: {
          select: {
            mainStoreHidden: true,
            brands: { select: { brandId: true } },
          },
        },
      },
    });
    if (!product) throw new NotFoundException('Produto não encontrado');

    const ingredientIds = dto.items.map((item) => item.ingredientId);
    if (ingredientIds.length > 0) {
      const ingredients = await this.prisma.ingredient.findMany({
        where: {
          id: { in: ingredientIds },
          tenantId: user.tenantId,
          branchId,
          isActive: true,
        },
        select: { id: true, brandId: true },
      });
      if (ingredients.length !== ingredientIds.length) {
        throw new BadRequestException(
          'Um ou mais ingredientes não pertencem a esta filial',
        );
      }
      // A baixa segue a ficha: insumo do estoque proprio de outra marca faria
      // este produto consumir o que nao e dele. O da operacao pode (embalagem).
      const sellers = new Set(
        (product.category?.brands ?? []).map((link) => link.brandId),
      );
      if (
        ingredients.some(
          (ingredient) =>
            ingredient.brandId && !sellers.has(ingredient.brandId),
        )
      ) {
        throw new BadRequestException(
          'Este insumo é do estoque de outra marca.',
        );
      }
      // E so vale quando a loja da marca e a UNICA que vende o produto: se a
      // principal ou outra marca tambem vendem, a venda delas baixaria o
      // estoque dela.
      const soDaMarca =
        product.category?.mainStoreHidden === true && sellers.size === 1;
      if (!soDaMarca && ingredients.some((ingredient) => ingredient.brandId)) {
        throw new BadRequestException(
          'Este produto vende em mais de uma loja: use um insumo da operação.',
        );
      }
    }

    await this.prisma.$transaction(async (tx) => {
      const recipe = product.recipe
        ? await tx.recipe.update({
            where: { id: product.recipe.id },
            data: {
              instructions: this.normalizeText(dto.instructions),
            },
          })
        : await tx.recipe.create({
            data: {
              tenantId: user.tenantId,
              branchId,
              productId,
              instructions: this.normalizeText(dto.instructions),
            },
          });

      await tx.recipeItem.deleteMany({
        where: { recipeId: recipe.id },
      });

      if (dto.items.length > 0) {
        await tx.recipeItem.createMany({
          data: dto.items.map((item) => ({
            tenantId: user.tenantId,
            branchId,
            recipeId: recipe.id,
            ingredientId: item.ingredientId,
            quantity: item.quantity,
          })),
        });
      }
    });

    const recipe = await this.findByProduct(user, productId);
    await this.auditLogService.create({
      tenantId: user.tenantId,
      branchId,
      userId: user.sub,
      action: 'recipe.updated',
      entity: 'Product',
      entityId: productId,
      before: this.toJson(product.recipe),
      after: this.toJson(recipe),
    });
    this.realtimeService.emitToBranch(
      user.tenantId,
      branchId,
      'recipe.updated',
      {
        productId,
        recipe,
      },
    );
    this.realtimeService.emitToBranch(user.tenantId, branchId, 'menu.updated', {
      entity: 'recipe',
      productId,
    });
    return recipe;
  }

  private serializeRecipe(product: {
    id: string;
    name: string;
    priceCents: number;
    costCents: number;
    recipe: {
      id: string;
      instructions: string | null;
      createdAt: Date;
      updatedAt: Date;
      items: Array<{
        id: string;
        ingredientId: string;
        quantity: Prisma.Decimal;
        ingredient: {
          id: string;
          name: string;
          unit: string;
          averageCostCents: number;
          currentStock: Prisma.Decimal;
          minimumStock: Prisma.Decimal;
          isActive: boolean;
        };
      }>;
    } | null;
  }) {
    const items =
      product.recipe?.items.map((item) => {
        const quantity = Number(item.quantity);
        const lineCostCents = Math.round(
          quantity * item.ingredient.averageCostCents,
        );
        return {
          ...item,
          quantity,
          lineCostCents,
          ingredient: {
            ...item.ingredient,
            currentStock: Number(item.ingredient.currentStock),
            minimumStock: Number(item.ingredient.minimumStock),
          },
        };
      }) ?? [];
    // A FICHA TÉCNICA NÃO DECIDE MAIS O CUSTO SOZINHA.
    //
    // Ela tinha a própria precedência ("tem receita? usa receita; senão, usa o
    // manual") arredondando linha a linha, enquanto os relatórios usavam outra
    // — três custos para o mesmo prato. Agora a decisão é de `resolveProductCogs`
    // e o total vem de `recipeUnitCostCents` (um arredondamento só, no fim).
    // `lineCostCents` continua exibido por linha, para o cozinheiro ver de onde
    // o custo vem; ele deixou de ser a base da soma.
    const cogs = resolveProductCogs({
      costCents: product.costCents,
      recipe: product.recipe,
    });
    const recipeCostCents =
      recipeUnitCostCents(liveRecipeLines(product.recipe)) ?? 0;
    const effectiveCostCents = cogs.unitCostCents;
    const marginCents = product.priceCents - effectiveCostCents;
    const marginPercent =
      product.priceCents > 0
        ? Math.round((marginCents / product.priceCents) * 10_000) / 100
        : null;

    return {
      product: {
        id: product.id,
        name: product.name,
        priceCents: product.priceCents,
        manualCostCents: product.costCents,
      },
      recipe: product.recipe
        ? {
            id: product.recipe.id,
            productId: product.id,
            instructions: product.recipe.instructions,
            createdAt: product.recipe.createdAt,
            updatedAt: product.recipe.updatedAt,
            items,
          }
        : null,
      recipeCostCents,
      effectiveCostCents,
      /** Degrau da autoridade única que respondeu (RECIPE | MANUAL | UNKNOWN). */
      costSource: cogs.source,
      /** Falso = custo não cadastrado; a margem abaixo é ilustrativa. */
      costKnown: cogs.known,
      /**
       * O custo é um PISO: parte dos ingredientes desta receita ainda está sem
       * preço (`averageCostCents = 0`). Esta é a tela onde o dono CONSEGUE
       * consertar isso, então é aqui que a ressalva mais vale — sem ela, o
       * custo aparece com a mesma cara de um custo apurado.
       */
      costPartial: cogs.partial === true,
      /** Quantos ingredientes da receita estão sem preço. */
      unpricedIngredientCount: cogs.unpricedLines ?? 0,
      marginCents,
      marginPercent,
    };
  }

  private normalizeText(value?: string | null) {
    const normalized = value?.trim();
    return normalized || null;
  }

  private getBranchId(user: JwtPayload) {
    if (!user.branchId) {
      throw new BadRequestException('Usuário sem filial ativa');
    }
    return user.branchId;
  }

  private toJson(value: unknown): Prisma.InputJsonValue {
    return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
  }
}

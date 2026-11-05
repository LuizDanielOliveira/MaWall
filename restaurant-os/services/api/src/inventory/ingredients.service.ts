import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, StockMovementType } from '@prisma/client';
import type { JwtPayload } from '../auth/auth.types';
import { AuditLogService } from '../audit/audit.service';
import { PrismaService } from '../database/prisma.service';
import { RealtimeService } from '../realtime/realtime.service';
import { CreateIngredientDto } from './dto/create-ingredient.dto';
import { IngredientQueryDto } from './dto/ingredient-query.dto';
import { UpdateIngredientDto } from './dto/update-ingredient.dto';
import { StockService } from './stock.service';

@Injectable()
export class IngredientsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditLogService: AuditLogService,
    private readonly realtimeService: RealtimeService,
    private readonly stockService: StockService,
  ) {}

  async findAll(
    user: JwtPayload,
    query: IngredientQueryDto = new IngredientQueryDto(),
  ) {
    const branchId = this.getBranchId(user);
    const search = query.search?.trim();
    const records = await this.prisma.ingredient.findMany({
      where: {
        tenantId: user.tenantId,
        branchId,
        // `none` e o estoque da operacao; sem filtro, todos os estoques.
        ...(query.brandId
          ? { brandId: query.brandId === 'none' ? null : query.brandId }
          : {}),
        ...(query.unit ? { unit: query.unit } : {}),
        ...(search
          ? {
              name: {
                contains: search,
                mode: 'insensitive',
              },
            }
          : {}),
      },
      orderBy: { name: 'asc' },
      include: {
        // Dois estoques podem ter o mesmo nome: a tela precisa dizer de quem e.
        brand: { select: { name: true } },
        _count: {
          select: {
            recipeItems: true,
            stockMovements: true,
          },
        },
      },
    });

    const filtered = records.filter((ingredient) => {
      const current = Number(ingredient.currentStock);
      const minimum = Number(ingredient.minimumStock);
      if (query.zeroStock && current > 0) return false;
      if (query.lowStock && current > minimum) return false;
      return true;
    });

    filtered.sort((a, b) => {
      if (query.sort === 'low-stock') {
        return (
          Number(a.currentStock) -
          Number(a.minimumStock) -
          (Number(b.currentStock) - Number(b.minimumStock))
        );
      }
      if (query.sort === 'highest-stock') {
        return Number(b.currentStock) - Number(a.currentStock);
      }
      return a.name.localeCompare(b.name);
    });

    const skip = (query.page - 1) * query.limit;
    return {
      data: filtered
        .slice(skip, skip + query.limit)
        .map((ingredient) => this.serializeIngredient(ingredient)),
      total: filtered.length,
      page: query.page,
      limit: query.limit,
    };
  }

  async findOne(user: JwtPayload, id: string) {
    const branchId = this.getBranchId(user);
    const ingredient = await this.prisma.ingredient.findFirst({
      where: {
        id,
        tenantId: user.tenantId,
        branchId,
      },
      include: {
        stockMovements: {
          orderBy: { createdAt: 'desc' },
          take: 30,
        },
        recipeItems: {
          include: {
            recipe: {
              include: {
                product: {
                  select: {
                    id: true,
                    name: true,
                    priceCents: true,
                    isActive: true,
                  },
                },
              },
            },
          },
        },
        wasteRecords: {
          orderBy: { createdAt: 'desc' },
          take: 10,
        },
      },
    });

    if (!ingredient) {
      throw new NotFoundException('Ingrediente não encontrado');
    }

    return {
      ...this.serializeIngredient(ingredient),
      stockMovements: ingredient.stockMovements.map((movement) => ({
        ...movement,
        quantity: Number(movement.quantity),
      })),
      recipeItems: ingredient.recipeItems.map((item) => ({
        ...item,
        quantity: Number(item.quantity),
      })),
      wasteRecords: ingredient.wasteRecords.map((record) => ({
        ...record,
        quantity: Number(record.quantity),
      })),
    };
  }

  async create(user: JwtPayload, dto: CreateIngredientDto) {
    const branchId = this.getBranchId(user);
    const name = dto.name.trim();
    const initialStock = dto.currentStock ?? 0;
    const brandId = await this.ownStockBrand(
      user.tenantId,
      branchId,
      dto.brandId,
    );
    await this.ensureUniqueName(user.tenantId, branchId, name, brandId);

    const result = await this.prisma.$transaction(async (tx) => {
      const ingredient = await tx.ingredient.create({
        data: {
          tenantId: user.tenantId,
          branchId,
          brandId,
          name,
          unit: dto.unit,
          currentStock: initialStock,
          minimumStock: dto.minimumStock ?? 0,
          averageCostCents: dto.averageCostCents ?? 0,
          isActive: dto.isActive ?? true,
        },
      });

      if (initialStock > 0) {
        await tx.stockMovement.create({
          data: {
            tenantId: user.tenantId,
            branchId,
            ingredientId: ingredient.id,
            type: StockMovementType.MANUAL_IN,
            quantity: initialStock,
            unitCostCents: dto.averageCostCents ?? 0,
            totalCostCents: Math.round(
              initialStock * (dto.averageCostCents ?? 0),
            ),
            reason: 'Estoque inicial',
            referenceType: 'INGREDIENT_CREATED',
            referenceId: ingredient.id,
            createdBy: user.sub,
          },
        });
      }

      return ingredient;
    });

    await this.auditLogService.create({
      tenantId: user.tenantId,
      branchId,
      userId: user.sub,
      action: 'ingredient.created',
      entity: 'Ingredient',
      entityId: result.id,
      after: this.toJson(result),
    });
    this.emit(user, branchId, 'ingredient.created', result.id);
    await this.stockService.refreshIngredientAlert(user, result.id);
    return this.findOne(user, result.id);
  }

  async update(user: JwtPayload, id: string, dto: UpdateIngredientDto) {
    const branchId = this.getBranchId(user);
    const current = await this.prisma.ingredient.findFirst({
      where: { id, tenantId: user.tenantId, branchId },
      include: {
        _count: {
          select: { recipeItems: true, stockMovements: true },
        },
      },
    });
    if (!current) throw new NotFoundException('Ingrediente não encontrado');

    const name = dto.name?.trim();
    if (name && name.toLocaleLowerCase() !== current.name.toLocaleLowerCase()) {
      await this.ensureUniqueName(
        user.tenantId,
        branchId,
        name,
        current.brandId,
        id,
      );
    }

    if (
      dto.unit &&
      dto.unit !== current.unit &&
      (current._count.recipeItems > 0 || current._count.stockMovements > 0)
    ) {
      throw new BadRequestException(
        'A unidade não pode ser alterada após uso em receita ou movimento',
      );
    }

    const updated = await this.prisma.ingredient.update({
      where: { id },
      data: {
        ...(name !== undefined ? { name } : {}),
        ...(dto.unit !== undefined ? { unit: dto.unit } : {}),
        ...(dto.minimumStock !== undefined
          ? { minimumStock: dto.minimumStock }
          : {}),
        ...(dto.averageCostCents !== undefined
          ? { averageCostCents: dto.averageCostCents }
          : {}),
        ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
      },
    });

    await this.auditLogService.create({
      tenantId: user.tenantId,
      branchId,
      userId: user.sub,
      action: 'ingredient.updated',
      entity: 'Ingredient',
      entityId: id,
      before: this.toJson(current),
      after: this.toJson(updated),
    });
    this.emit(user, branchId, 'ingredient.updated', id);
    await this.stockService.refreshIngredientAlert(user, id);
    return this.findOne(user, id);
  }

  /** So marca separada tem estoque proprio: as outras usam o da operacao. */
  private async ownStockBrand(
    tenantId: string,
    branchId: string,
    brandId: string | undefined,
  ) {
    if (!brandId) return null;
    const brand = await this.prisma.brand.findFirst({
      where: { tenantId, branchId, id: brandId },
      select: { ownStockAt: true },
    });
    if (!brand) throw new BadRequestException('Marca nao encontrada');
    if (!brand.ownStockAt) {
      throw new BadRequestException('Esta marca usa o estoque da operação.');
    }
    return brandId;
  }

  /** O nome e unico dentro de cada estoque: a marca separada tem a sua Mussarela. */
  private async ensureUniqueName(
    tenantId: string,
    branchId: string,
    name: string,
    brandId: string | null,
    ignoreId?: string,
  ) {
    const duplicate = await this.prisma.ingredient.findFirst({
      where: {
        tenantId,
        branchId,
        brandId,
        name: { equals: name, mode: 'insensitive' },
        ...(ignoreId ? { NOT: { id: ignoreId } } : {}),
      },
      select: { id: true },
    });
    if (duplicate) {
      throw new ConflictException('Já existe um ingrediente com esse nome');
    }
  }

  private serializeIngredient<
    T extends {
      currentStock: Prisma.Decimal;
      minimumStock: Prisma.Decimal;
      averageCostCents: number;
    },
  >(ingredient: T) {
    const currentStock = Number(ingredient.currentStock);
    const minimumStock = Number(ingredient.minimumStock);
    return {
      ...ingredient,
      currentStock,
      minimumStock,
      stockValueCents: Math.round(currentStock * ingredient.averageCostCents),
      stockStatus:
        currentStock <= 0 ? 'OUT' : currentStock <= minimumStock ? 'LOW' : 'OK',
    };
  }

  private emit(
    user: JwtPayload,
    branchId: string,
    event: string,
    ingredientId: string,
  ) {
    this.realtimeService.emitToBranch(user.tenantId, branchId, event, {
      ingredientId,
    });
    this.realtimeService.emitToBranch(
      user.tenantId,
      branchId,
      'stock.updated',
      {
        ingredientId,
      },
    );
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

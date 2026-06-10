import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ProductType } from '@prisma/client';
import type { Prisma } from '@prisma/client';
import type { JwtPayload } from '../auth/auth.types';
import { PrismaService } from '../database/prisma.service';
import { RealtimeService } from '../realtime/realtime.service';
import { CreateProductDto } from './dto/create-product.dto';
import { ProductQueryDto } from './dto/product-query.dto';
import { UpdateProductAvailabilityDto } from './dto/update-product-availability.dto';
import { UpdateProductDto } from './dto/update-product.dto';

@Injectable()
export class ProductsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly realtimeService: RealtimeService,
  ) {}

  private getBranchId(user: JwtPayload) {
    if (!user.branchId) {
      throw new BadRequestException('Usuário sem filial ativa');
    }

    return user.branchId;
  }

  async findAll(
    user: JwtPayload,
    query: ProductQueryDto = new ProductQueryDto(),
  ) {
    const branchId = this.getBranchId(user);
    const search = query.search?.trim();
    const where: Prisma.ProductWhereInput = {
      tenantId: user.tenantId,
      branchId,
      ...(query.categoryId
        ? {
            categoryId:
              query.categoryId === 'none' ? null : query.categoryId,
          }
        : {}),
      ...(query.kitchenStationId
        ? {
            kitchenStationId:
              query.kitchenStationId === 'none'
                ? null
                : query.kitchenStationId,
          }
        : {}),
      ...(query.isActive === undefined ? {} : { isActive: query.isActive }),
      ...(query.isAvailable === undefined
        ? {}
        : { isAvailable: query.isAvailable }),
      ...(query.type ? { type: query.type } : {}),
      ...(search
        ? {
            OR: [
              {
                name: {
                  contains: search,
                  mode: 'insensitive',
                },
              },
              {
                description: {
                  contains: search,
                  mode: 'insensitive',
                },
              },
              {
                sku: {
                  contains: search,
                  mode: 'insensitive',
                },
              },
              {
                category: {
                  name: {
                    contains: search,
                    mode: 'insensitive',
                  },
                },
              },
              {
                kitchenStation: {
                  name: {
                    contains: search,
                    mode: 'insensitive',
                  },
                },
              },
            ],
          }
        : {}),
    };

    return this.prisma.product.findMany({
      where,
      orderBy: [{ category: { sortOrder: 'asc' } }, { name: 'asc' }],
      select: {
        id: true,
        tenantId: true,
        branchId: true,
        categoryId: true,
        kitchenStationId: true,
        type: true,
        sku: true,
        name: true,
        description: true,
        imageUrl: true,
        priceCents: true,
        costCents: true,
        preparationTimeMinutes: true,
        isActive: true,
        isAvailable: true,
        createdAt: true,
        updatedAt: true,
        category: {
          select: {
            id: true,
            name: true,
            sortOrder: true,
            isActive: true,
          },
        },
        kitchenStation: {
          select: {
            id: true,
            name: true,
            type: true,
            sortOrder: true,
            isActive: true,
          },
        },
        modifierGroups: {
          select: {
            modifierGroup: {
              select: {
                id: true,
                name: true,
                minSelected: true,
                maxSelected: true,
                isRequired: true,
              },
            },
          },
        },
      },
    });
  }

  async findOne(user: JwtPayload, id: string) {
    const branchId = this.getBranchId(user);

    const product = await this.prisma.product.findFirst({
      where: {
        id,
        tenantId: user.tenantId,
        branchId,
      },
      include: {
        category: true,
        kitchenStation: true,
        modifierGroups: {
          include: {
            modifierGroup: {
              include: {
                modifiers: {
                  orderBy: {
                    sortOrder: 'asc',
                  },
                },
              },
            },
          },
        },
        recipe: {
          include: {
            items: {
              include: {
                ingredient: true,
              },
            },
          },
        },
      },
    });

    if (!product) {
      throw new NotFoundException('Produto não encontrado');
    }

    return product;
  }

  async create(user: JwtPayload, dto: CreateProductDto) {
    const branchId = this.getBranchId(user);
    const name = dto.name.trim();
    const sku = this.normalizeOptionalText(dto.sku);

    await this.validateCategory(user.tenantId, branchId, dto.categoryId);
    await this.validateKitchenStation(user.tenantId, branchId, dto.kitchenStationId);

    const duplicate = await this.prisma.product.findFirst({
      where: {
        tenantId: user.tenantId,
        branchId,
        name: {
          equals: name,
          mode: 'insensitive',
        },
      },
    });

    if (duplicate) {
      throw new ConflictException('Já existe um produto com esse nome');
    }

    await this.validateUniqueSku(user.tenantId, branchId, sku);

    const isActive = dto.isActive ?? true;
    const data: Prisma.ProductUncheckedCreateInput = {
      tenantId: user.tenantId,
      branchId,
      categoryId: dto.categoryId ?? null,
      kitchenStationId: dto.kitchenStationId ?? null,
      type: dto.type ?? ProductType.SIMPLE,
      sku,
      name,
      description: this.normalizeOptionalText(dto.description),
      imageUrl: this.normalizeOptionalText(dto.imageUrl),
      priceCents: dto.priceCents,
      costCents: dto.costCents ?? 0,
      preparationTimeMinutes: dto.preparationTimeMinutes ?? null,
      isActive,
      isAvailable: isActive ? (dto.isAvailable ?? true) : false,
    };

    const product = await this.prisma.product.create({ data });
    const fullProduct = await this.findOne(user, product.id);

    this.emitProductEvent(user, branchId, 'product.created', fullProduct);

    return fullProduct;
  }

  async update(user: JwtPayload, id: string, dto: UpdateProductDto) {
    const branchId = this.getBranchId(user);

    const current = await this.prisma.product.findFirst({
      where: {
        id,
        tenantId: user.tenantId,
        branchId,
      },
    });

    if (!current) {
      throw new NotFoundException('Produto não encontrado');
    }

    if (dto.categoryId !== undefined && dto.categoryId !== null) {
      await this.validateCategory(user.tenantId, branchId, dto.categoryId);
    }

    if (dto.kitchenStationId !== undefined && dto.kitchenStationId !== null) {
      await this.validateKitchenStation(user.tenantId, branchId, dto.kitchenStationId);
    }

    const name = dto.name?.trim();
    const sku =
      dto.sku === undefined ? undefined : this.normalizeOptionalText(dto.sku);

    if (name && name.toLocaleLowerCase() !== current.name.toLocaleLowerCase()) {
      const duplicate = await this.prisma.product.findFirst({
        where: {
          tenantId: user.tenantId,
          branchId,
          name: {
            equals: name,
            mode: 'insensitive',
          },
          NOT: {
            id,
          },
        },
      });

      if (duplicate) {
        throw new ConflictException('Já existe um produto com esse nome');
      }
    }

    if (sku !== undefined && sku !== current.sku) {
      await this.validateUniqueSku(user.tenantId, branchId, sku, id);
    }

    const data: Prisma.ProductUncheckedUpdateInput = {};

    if (dto.categoryId !== undefined) data.categoryId = dto.categoryId;
    if (dto.kitchenStationId !== undefined) data.kitchenStationId = dto.kitchenStationId;
    if (dto.type !== undefined) data.type = dto.type;
    if (sku !== undefined) data.sku = sku;
    if (name !== undefined) data.name = name;
    if (dto.description !== undefined) {
      data.description = this.normalizeOptionalText(dto.description);
    }
    if (dto.imageUrl !== undefined) {
      data.imageUrl = this.normalizeOptionalText(dto.imageUrl);
    }
    if (dto.priceCents !== undefined) data.priceCents = dto.priceCents;
    if (dto.costCents !== undefined) data.costCents = dto.costCents;
    if (dto.preparationTimeMinutes !== undefined) {
      data.preparationTimeMinutes = dto.preparationTimeMinutes;
    }
    if (dto.isActive !== undefined) {
      data.isActive = dto.isActive;
      if (!dto.isActive && dto.isAvailable === undefined) {
        data.isAvailable = false;
      }
    }
    if (dto.isAvailable !== undefined) {
      data.isAvailable = dto.isActive === false ? false : dto.isAvailable;
    }

    await this.prisma.product.update({
      where: { id },
      data,
    });

    const product = await this.findOne(user, id);
    this.emitProductEvent(user, branchId, 'product.updated', product);

    return product;
  }

  async updateAvailability(
    user: JwtPayload,
    id: string,
    dto: UpdateProductAvailabilityDto,
  ) {
    const branchId = this.getBranchId(user);

    const current = await this.prisma.product.findFirst({
      where: {
        id,
        tenantId: user.tenantId,
        branchId,
      },
    });

    if (!current) {
      throw new NotFoundException('Produto não encontrado');
    }

    if (!current.isActive && dto.isAvailable) {
      throw new BadRequestException(
        'Ative o produto antes de marcá-lo como disponível',
      );
    }

    await this.prisma.product.update({
      where: { id },
      data: {
        isAvailable: dto.isAvailable,
      },
    });

    const product = await this.findOne(user, id);
    this.emitProductEvent(
      user,
      branchId,
      'product.availability_changed',
      product,
    );

    return product;
  }

  private async validateCategory(
    tenantId: string,
    branchId: string,
    categoryId?: string | null,
  ) {
    if (!categoryId) {
      return;
    }

    const category = await this.prisma.category.findFirst({
      where: {
        id: categoryId,
        tenantId,
        branchId,
      },
    });

    if (!category) {
      throw new BadRequestException('Categoria inválida');
    }
  }

  private async validateKitchenStation(
    tenantId: string,
    branchId: string,
    kitchenStationId?: string | null,
  ) {
    if (!kitchenStationId) {
      return;
    }

    const station = await this.prisma.kitchenStation.findFirst({
      where: {
        id: kitchenStationId,
        tenantId,
        branchId,
      },
    });

    if (!station) {
      throw new BadRequestException('Estação inválida');
    }
  }

  private async validateUniqueSku(
    tenantId: string,
    branchId: string,
    sku: string | null,
    ignoreId?: string,
  ) {
    if (!sku) {
      return;
    }

    const duplicate = await this.prisma.product.findFirst({
      where: {
        tenantId,
        branchId,
        sku: {
          equals: sku,
          mode: 'insensitive',
        },
        ...(ignoreId ? { NOT: { id: ignoreId } } : {}),
      },
      select: {
        id: true,
      },
    });

    if (duplicate) {
      throw new ConflictException('Já existe um produto com este SKU');
    }
  }

  private normalizeOptionalText(value?: string | null) {
    const normalized = value?.trim();
    return normalized ? normalized : null;
  }

  private emitProductEvent(
    user: JwtPayload,
    branchId: string,
    event:
      | 'product.created'
      | 'product.updated'
      | 'product.availability_changed',
    product: unknown,
  ) {
    this.realtimeService.emitToBranch(user.tenantId, branchId, event, {
      product,
    });
    this.realtimeService.emitToBranch(user.tenantId, branchId, 'menu.updated', {
      entity: 'product',
      product,
    });
  }
}

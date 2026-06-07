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
import { CreateProductDto } from './dto/create-product.dto';
import { UpdateProductAvailabilityDto } from './dto/update-product-availability.dto';
import { UpdateProductDto } from './dto/update-product.dto';

@Injectable()
export class ProductsService {
  constructor(private readonly prisma: PrismaService) {}

  private getBranchId(user: JwtPayload) {
    if (!user.branchId) {
      throw new BadRequestException('Usuário sem filial ativa');
    }

    return user.branchId;
  }

  async findAll(user: JwtPayload) {
    const branchId = this.getBranchId(user);

    return this.prisma.product.findMany({
      where: {
        tenantId: user.tenantId,
        branchId,
      },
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
          },
        },
        kitchenStation: {
          select: {
            id: true,
            name: true,
            type: true,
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

    await this.validateCategory(user.tenantId, branchId, dto.categoryId);
    await this.validateKitchenStation(user.tenantId, branchId, dto.kitchenStationId);

    const duplicate = await this.prisma.product.findFirst({
      where: {
        tenantId: user.tenantId,
        branchId,
        name: dto.name,
      },
    });

    if (duplicate) {
      throw new ConflictException('Já existe um produto com esse nome');
    }

    const data: Prisma.ProductUncheckedCreateInput = {
      tenantId: user.tenantId,
      branchId,
      categoryId: dto.categoryId ?? null,
      kitchenStationId: dto.kitchenStationId ?? null,
      type: dto.type ?? ProductType.SIMPLE,
      sku: dto.sku ?? null,
      name: dto.name,
      description: dto.description ?? null,
      imageUrl: dto.imageUrl ?? null,
      priceCents: dto.priceCents,
      costCents: dto.costCents ?? 0,
      preparationTimeMinutes: dto.preparationTimeMinutes ?? null,
      isActive: dto.isActive ?? true,
      isAvailable: dto.isAvailable ?? true,
    };

    return this.prisma.product.create({ data });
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

    if (dto.name && dto.name !== current.name) {
      const duplicate = await this.prisma.product.findFirst({
        where: {
          tenantId: user.tenantId,
          branchId,
          name: dto.name,
          NOT: {
            id,
          },
        },
      });

      if (duplicate) {
        throw new ConflictException('Já existe um produto com esse nome');
      }
    }

    const data: Prisma.ProductUncheckedUpdateInput = {};

    if (dto.categoryId !== undefined) data.categoryId = dto.categoryId;
    if (dto.kitchenStationId !== undefined) data.kitchenStationId = dto.kitchenStationId;
    if (dto.type !== undefined) data.type = dto.type;
    if (dto.sku !== undefined) data.sku = dto.sku;
    if (dto.name !== undefined) data.name = dto.name;
    if (dto.description !== undefined) data.description = dto.description;
    if (dto.imageUrl !== undefined) data.imageUrl = dto.imageUrl;
    if (dto.priceCents !== undefined) data.priceCents = dto.priceCents;
    if (dto.costCents !== undefined) data.costCents = dto.costCents;
    if (dto.preparationTimeMinutes !== undefined) {
      data.preparationTimeMinutes = dto.preparationTimeMinutes;
    }
    if (dto.isActive !== undefined) data.isActive = dto.isActive;
    if (dto.isAvailable !== undefined) data.isAvailable = dto.isAvailable;

    return this.prisma.product.update({
      where: { id },
      data,
    });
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

    return this.prisma.product.update({
      where: { id },
      data: {
        isAvailable: dto.isAvailable,
      },
    });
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
}
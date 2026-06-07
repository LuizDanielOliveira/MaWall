import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { JwtPayload } from '../auth/auth.types';
import { PrismaService } from '../database/prisma.service';
import { CreateCategoryDto } from './dto/create-category.dto';
import { UpdateCategoryDto } from './dto/update-category.dto';

@Injectable()
export class CategoriesService {
  constructor(private readonly prisma: PrismaService) {}

  private getBranchId(user: JwtPayload) {
    if (!user.branchId) {
      throw new BadRequestException('Usuário sem filial ativa');
    }

    return user.branchId;
  }

  async findAll(user: JwtPayload) {
    const branchId = this.getBranchId(user);

    return this.prisma.category.findMany({
      where: {
        tenantId: user.tenantId,
        branchId,
      },
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      select: {
        id: true,
        tenantId: true,
        branchId: true,
        name: true,
        sortOrder: true,
        isActive: true,
        createdAt: true,
        updatedAt: true,
        _count: {
          select: {
            products: true,
          },
        },
      },
    });
  }

  async findOne(user: JwtPayload, id: string) {
    const branchId = this.getBranchId(user);

    const category = await this.prisma.category.findFirst({
      where: {
        id,
        tenantId: user.tenantId,
        branchId,
      },
      include: {
        products: {
          select: {
            id: true,
            name: true,
            priceCents: true,
            isActive: true,
            isAvailable: true,
          },
          orderBy: {
            name: 'asc',
          },
        },
      },
    });

    if (!category) {
      throw new NotFoundException('Categoria não encontrada');
    }

    return category;
  }

  async create(user: JwtPayload, dto: CreateCategoryDto) {
    const branchId = this.getBranchId(user);

    const duplicate = await this.prisma.category.findFirst({
      where: {
        tenantId: user.tenantId,
        branchId,
        name: dto.name,
      },
    });

    if (duplicate) {
      throw new ConflictException('Já existe uma categoria com esse nome');
    }

    const data: Prisma.CategoryUncheckedCreateInput = {
      tenantId: user.tenantId,
      branchId,
      name: dto.name,
      sortOrder: dto.sortOrder ?? 0,
      isActive: dto.isActive ?? true,
    };

    return this.prisma.category.create({ data });
  }

  async update(user: JwtPayload, id: string, dto: UpdateCategoryDto) {
    const branchId = this.getBranchId(user);

    const current = await this.prisma.category.findFirst({
      where: {
        id,
        tenantId: user.tenantId,
        branchId,
      },
    });

    if (!current) {
      throw new NotFoundException('Categoria não encontrada');
    }

    if (dto.name && dto.name !== current.name) {
      const duplicate = await this.prisma.category.findFirst({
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
        throw new ConflictException('Já existe uma categoria com esse nome');
      }
    }

    const data: Prisma.CategoryUncheckedUpdateInput = {};

    if (dto.name !== undefined) data.name = dto.name;
    if (dto.sortOrder !== undefined) data.sortOrder = dto.sortOrder;
    if (dto.isActive !== undefined) data.isActive = dto.isActive;

    return this.prisma.category.update({
      where: { id },
      data,
    });
  }
}
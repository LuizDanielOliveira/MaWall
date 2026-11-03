import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { JwtPayload } from '../auth/auth.types';
import { PrismaService } from '../database/prisma.service';
import { RealtimeService } from '../realtime/realtime.service';
import { CategoryQueryDto } from './dto/category-query.dto';
import { CreateCategoryDto } from './dto/create-category.dto';
import { UpdateCategoryDto } from './dto/update-category.dto';
import {
  beginFiscalConfigurationChange,
  recordFiscalConfigurationChange,
} from '../fiscal/fiscal-configuration';

@Injectable()
export class CategoriesService {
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
    query: CategoryQueryDto = new CategoryQueryDto(),
  ) {
    const branchId = this.getBranchId(user);
    const search = query.search?.trim();
    const where: Prisma.CategoryWhereInput = {
      tenantId: user.tenantId,
      branchId,
      ...(query.isActive === undefined ? {} : { isActive: query.isActive }),
      ...(search
        ? {
            name: {
              contains: search,
              mode: 'insensitive',
            },
          }
        : {}),
    };

    return this.prisma.category.findMany({
      where,
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      select: {
        id: true,
        tenantId: true,
        branchId: true,
        brands: { select: { brandId: true } },
        name: true,
        sortOrder: true,
        // Sai na listagem porque é o que a tela usa para mostrar o estado do
        // destaque: um campo gravável que não volta na leitura deixa o operador
        // sem saber se o clique dele pegou.
        isFeatured: true,
        // O formulario de edicao devolve o que recebeu: sem este campo, salvar
        // uma categoria apagaria a nota dela na vitrine.
        publicNote: true,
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
            // O número que decide a ordem sai junto com a ordem: uma lista
            // ordenada por um campo invisível não é conferível.
            sortOrder: true,
          },
          /**
           * SEGUE A CURADORIA, e não o alfabeto.
           *
           * Esta é literalmente a mesma lista que o cardápio público mostra
           * dentro desta categoria — só que por outra rota. Ordená-la por nome
           * aqui e por `sortOrder` lá daria duas respostas diferentes para a
           * mesma pergunta, e é assim que o operador para de acreditar na tela.
           * O nome permanece como desempate pelo mesmo motivo do cardápio: com
           * todos os produtos em `sortOrder: 0`, nada muda de lugar.
           */
          orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
        },
      },
    });

    if (!category) {
      throw new NotFoundException('Categoria não encontrada');
    }

    return category;
  }

  /** Marca de outra filial e recusa legivel, nao erro de chave estrangeira. */
  private async ownBrandIds(
    tenantId: string,
    branchId: string,
    brandIds: string[] | undefined,
  ) {
    if (!brandIds?.length) return [];
    const found = await this.prisma.brand.count({
      where: { tenantId, branchId, id: { in: brandIds } },
    });
    if (found !== brandIds.length) {
      throw new BadRequestException('Marca nao encontrada');
    }
    return brandIds;
  }

  /**
   * O nome e unico na filial, mas dentro de uma marca a tela so mostra as
   * categorias dela: quem colide com uma escondida precisa saber onde procurar.
   */
  private async duplicateName(
    tenantId: string,
    branchId: string,
    duplicateId: string,
    brandIds: string[] | undefined,
  ) {
    const visible =
      !brandIds?.length ||
      (await this.prisma.categoryBrand.count({
        where: {
          tenantId,
          branchId,
          categoryId: duplicateId,
          brandId: { in: brandIds },
        },
      })) > 0;
    return new ConflictException(
      visible
        ? 'Já existe uma categoria com esse nome'
        : 'Esse nome já existe em outra loja. Em "Todas as marcas", ligue a categoria aqui.',
    );
  }

  async create(user: JwtPayload, dto: CreateCategoryDto) {
    const branchId = this.getBranchId(user);
    const name = dto.name.trim();

    const duplicate = await this.prisma.category.findFirst({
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
      throw await this.duplicateName(
        user.tenantId,
        branchId,
        duplicate.id,
        dto.brandIds,
      );
    }

    const brandIds = await this.ownBrandIds(
      user.tenantId,
      branchId,
      dto.brandIds,
    );

    const data: Prisma.CategoryUncheckedCreateInput = {
      tenantId: user.tenantId,
      branchId,
      name,
      sortOrder: dto.sortOrder ?? 0,
      isFeatured: dto.isFeatured ?? false,
      isActive: dto.isActive ?? true,
      // Loja App v5: a nota da secao na vitrine. Vazio vira `null`, nunca "".
      publicNote: dto.publicNote?.trim() || null,
    };

    const category = await this.prisma.$transaction(async (tx) => {
      const scope = { tenantId: user.tenantId, branchId };
      const publication = { actorId: user.sub, reason: 'CATEGORY_CREATED' };
      await beginFiscalConfigurationChange(tx, scope, publication);
      const created = await tx.category.create({ data });
      if (brandIds.length > 0) {
        await tx.categoryBrand.createMany({
          data: brandIds.map((brandId) => ({
            tenantId: user.tenantId,
            branchId,
            categoryId: created.id,
            brandId,
          })),
        });
      }
      await recordFiscalConfigurationChange(tx, scope, publication, {
        categoryIds: [created.id],
        productIds: [],
      });
      return created;
    });

    this.emitCategoryEvent(user, branchId, 'category.created', category);

    return category;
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

    const name = dto.name?.trim();

    if (name && name.toLocaleLowerCase() !== current.name.toLocaleLowerCase()) {
      const duplicate = await this.prisma.category.findFirst({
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
        const own = await this.prisma.categoryBrand.findMany({
          where: { tenantId: user.tenantId, branchId, categoryId: id },
          select: { brandId: true },
        });
        throw await this.duplicateName(
          user.tenantId,
          branchId,
          duplicate.id,
          own.map((row) => row.brandId),
        );
      }
    }

    const brandIds =
      dto.brandIds === undefined
        ? undefined
        : await this.ownBrandIds(user.tenantId, branchId, dto.brandIds);

    const data: Prisma.CategoryUncheckedUpdateInput = {};

    if (name !== undefined) data.name = name;
    if (dto.sortOrder !== undefined) data.sortOrder = dto.sortOrder;
    if (dto.isFeatured !== undefined) data.isFeatured = dto.isFeatured;
    if (dto.isActive !== undefined) data.isActive = dto.isActive;
    if (dto.publicNote !== undefined) {
      data.publicNote = dto.publicNote?.trim() || null;
    }

    const category = await this.prisma.$transaction(async (tx) => {
      const scope = { tenantId: user.tenantId, branchId };
      const publication = { actorId: user.sub, reason: 'CATEGORY_EDITED' };
      await beginFiscalConfigurationChange(tx, scope, publication);
      const updated = await tx.category.update({ where: { id }, data });
      if (brandIds) {
        await tx.categoryBrand.deleteMany({
          where: { tenantId: user.tenantId, branchId, categoryId: id },
        });
        if (brandIds.length > 0) {
          await tx.categoryBrand.createMany({
            data: brandIds.map((brandId) => ({
              tenantId: user.tenantId,
              branchId: current.branchId,
              categoryId: id,
              brandId,
            })),
          });
        }
      }
      await recordFiscalConfigurationChange(tx, scope, publication, {
        categoryIds: [id],
        productIds: [],
      });
      return updated;
    });

    this.emitCategoryEvent(user, branchId, 'category.updated', category);

    return category;
  }

  private emitCategoryEvent(
    user: JwtPayload,
    branchId: string,
    event: 'category.created' | 'category.updated',
    category: unknown,
  ) {
    this.realtimeService.emitToBranch(user.tenantId, branchId, event, {
      category,
    });
    this.realtimeService.emitToBranch(user.tenantId, branchId, 'menu.updated', {
      entity: 'category',
      category,
    });
  }
}

import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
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

const STORES_FORBIDDEN =
  'Só quem gerencia a filial escolhe em quais lojas a categoria aparece.';
const NO_STORE =
  'Escolha ao menos uma loja. Para tirar de todas, desative a categoria.';

type CategoryAccess = { canChooseStores?: boolean };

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
        mainStoreHidden: true,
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
   * Duas categorias so conflitam quando alguma loja venderia as duas. Marca
   * separada tem a propria "Bebidas", ao lado da "Bebidas" da operacao: quem
   * pede em cada loja ve uma so. Sem marcas, tudo e a loja principal e a regra
   * continua sendo a de sempre, um nome por filial.
   */
  private async overlappingName(
    tenantId: string,
    branchId: string,
    name: string,
    stores: { mainStoreHidden: boolean; brandIds: string[] },
    exceptId?: string,
  ) {
    const candidates = await this.prisma.category.findMany({
      where: {
        tenantId,
        branchId,
        name: { equals: name, mode: 'insensitive' },
        ...(exceptId ? { NOT: { id: exceptId } } : {}),
      },
      select: {
        id: true,
        mainStoreHidden: true,
        brands: { select: { brandId: true } },
      },
    });
    const hit = candidates.find(
      (candidate) =>
        (!candidate.mainStoreHidden && !stores.mainStoreHidden) ||
        candidate.brands.some((link) => stores.brandIds.includes(link.brandId)),
    );
    return hit?.id ?? null;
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

  async create(
    user: JwtPayload,
    dto: CreateCategoryDto,
    access: CategoryAccess = {},
  ) {
    const branchId = this.getBranchId(user);
    const name = dto.name.trim();
    const mainStoreHidden = dto.mainStoreHidden === true;
    if (
      (dto.brandIds?.length || mainStoreHidden) &&
      !access.canChooseStores &&
      !(await this.isDefaultStores(user.tenantId, branchId, dto))
    ) {
      throw new ForbiddenException(STORES_FORBIDDEN);
    }
    if (mainStoreHidden && !dto.brandIds?.length) {
      throw new BadRequestException(NO_STORE);
    }

    const duplicate = await this.overlappingName(
      user.tenantId,
      branchId,
      name,
      {
        mainStoreHidden,
        brandIds: dto.brandIds ?? [],
      },
    );

    if (duplicate) {
      throw await this.duplicateName(
        user.tenantId,
        branchId,
        duplicate,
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
      mainStoreHidden,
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

  async update(
    user: JwtPayload,
    id: string,
    dto: UpdateCategoryDto,
    access: CategoryAccess = {},
  ) {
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
      const own = await this.prisma.categoryBrand.findMany({
        where: { tenantId: user.tenantId, branchId, categoryId: id },
        select: { brandId: true },
      });
      const ownIds = own.map((row) => row.brandId);
      const duplicate = await this.overlappingName(
        user.tenantId,
        branchId,
        name,
        {
          mainStoreHidden: dto.mainStoreHidden ?? current.mainStoreHidden,
          brandIds: dto.brandIds ?? ownIds,
        },
        id,
      );
      if (duplicate) {
        throw await this.duplicateName(
          user.tenantId,
          branchId,
          duplicate,
          ownIds,
        );
      }
    }

    const brandIds =
      dto.brandIds === undefined
        ? undefined
        : await this.ownBrandIds(user.tenantId, branchId, dto.brandIds);
    const stores = await this.storeChange(user, id, current, dto, brandIds);
    if (stores.changed && !access.canChooseStores) {
      throw new ForbiddenException(STORES_FORBIDDEN);
    }
    if (stores.changed && stores.emptied) {
      throw new BadRequestException(NO_STORE);
    }

    const data: Prisma.CategoryUncheckedUpdateInput = {};

    if (name !== undefined) data.name = name;
    if (dto.sortOrder !== undefined) data.sortOrder = dto.sortOrder;
    if (dto.isFeatured !== undefined) data.isFeatured = dto.isFeatured;
    if (dto.mainStoreHidden !== undefined) {
      data.mainStoreHidden = dto.mainStoreHidden;
    }
    if (dto.isActive !== undefined) data.isActive = dto.isActive;
    if (dto.publicNote !== undefined) {
      data.publicNote = dto.publicNote?.trim() || null;
    }

    const category = await this.prisma.$transaction(async (tx) => {
      const scope = { tenantId: user.tenantId, branchId };
      const publication = { actorId: user.sub, reason: 'CATEGORY_EDITED' };
      await beginFiscalConfigurationChange(tx, scope, publication);
      const updated = await tx.category.update({ where: { id }, data });
      if (brandIds && stores.linksChanged) {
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

  /**
   * "Todas as marcas e a principal" e o que toda categoria nova recebia antes
   * de existir escolha: o formulario antigo (ainda em cache no navegador de
   * quem nao recarregou) manda isso em toda criacao. Nao e uma escolha de
   * loja, e nao exige a permissao.
   */
  private async isDefaultStores(
    tenantId: string,
    branchId: string,
    dto: CreateCategoryDto,
  ) {
    if (dto.mainStoreHidden === true || !dto.brandIds?.length) return false;
    const all = await this.prisma.brand.count({
      where: { tenantId, branchId },
    });
    return all === new Set(dto.brandIds).size;
  }

  /**
   * O formulario reenvia as lojas em todo salvamento: so conta como mudanca o
   * que de fato muda, senao quem so renomeia a categoria seria barrado.
   */
  private async storeChange(
    user: JwtPayload,
    id: string,
    current: { branchId: string; mainStoreHidden: boolean },
    dto: UpdateCategoryDto,
    brandIds: string[] | undefined,
  ) {
    if (brandIds === undefined && dto.mainStoreHidden === undefined) {
      return { changed: false, linksChanged: false, emptied: false };
    }
    const links = await this.prisma.categoryBrand.findMany({
      where: {
        tenantId: user.tenantId,
        branchId: current.branchId,
        categoryId: id,
      },
      select: { brandId: true },
    });
    const before = new Set(links.map((link) => link.brandId));
    const after = brandIds ?? [...before];
    const linksChanged =
      after.length !== before.size ||
      after.some((brandId) => !before.has(brandId));
    const hidden = dto.mainStoreHidden ?? current.mainStoreHidden;
    return {
      changed: linksChanged || hidden !== current.mainStoreHidden,
      linksChanged,
      emptied: hidden && after.length === 0,
    };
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

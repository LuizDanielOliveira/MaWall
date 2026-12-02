import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Prisma, ProductType } from '@prisma/client';
import { MAX_MONEY_INPUT_CENTS } from '@restaurant-os/money-core';
import type { JwtPayload } from '../auth/auth.types';
import { AuditLogService } from '../audit/audit.service';
import { resolveProductCogs } from '../costing/cogs';
import {
  lockCurrentAiActionLease,
  markAiActionEffectCommitted,
  type AiActionLease,
} from '../database/ai-action-lease';
import { PrismaService } from '../database/prisma.service';
import {
  ChannelAvailabilityService,
  type ChannelAvailabilityResult,
} from '../integrations/channel-availability.service';
import { RealtimeService } from '../realtime/realtime.service';
import {
  assertExpectedPriceHasPrice,
  describeChannelOutcomes,
  priceChangedConflict,
  type ChannelOutcomeInput,
  type ChannelOutcomeView,
} from './channel-outcome';
import { CreateProductDto } from './dto/create-product.dto';
import {
  BulkUpdateProductsDto,
  PRODUCT_BULK_ACTIONS,
  PRODUCT_BULK_LIMIT,
} from './dto/bulk-update-products.dto';
import { ProductQueryDto } from './dto/product-query.dto';
import { ReorderProductsDto } from './dto/reorder-products.dto';
import { UpdateProductAvailabilityDto } from './dto/update-product-availability.dto';
import { UpdateProductDto } from './dto/update-product.dto';
import { UpdateProductModifierGroupsDto } from './dto/update-product-modifier-groups.dto';
import { normalizeProductVideoUrl } from './product-video';
import { normalizeProductGalleryImageUrls } from './product-gallery';
import { builderConfiguration } from '../orders/builder-pricing';
import {
  describeRule,
  MODIFIER_PRICING_MODES,
  type ModifierPricingMode,
} from '../orders/modifier-selection';
import {
  priceFromCentsOf,
  type PublicModifierGroup,
  type PublicModifierOption,
} from '../public-store/public-menu.service';
import { foldCommercialSearch } from '../common/commercial-search';
import { findDefaultStation, needsDefaultStation } from './sale-availability';
import {
  beginFiscalConfigurationChange,
  recordFiscalConfigurationChange,
} from '../fiscal/fiscal-configuration';

/**
 * O PRECO DE ANTES que o cadastro grava (Loja publica 2.0, 17/11/2026).
 *
 * `undefined` = o formulario nao mandou, nada muda. `null` ou `0` = limpar: o
 * campo vazio do painel vira "sem preco de antes", nunca um "De R$ 0,00". Um
 * valor so e aceito MAIOR que o preco que o produto vai ter: "De R$ 30 por
 * R$ 40" e uma promocao invertida, e o dono precisa saber na hora de salvar,
 * nao descobrir na loja que o risco sumiu.
 *
 * Se depois o PRECO subir acima deste valor, a coluna fica como esta e o
 * cardapio publico simplesmente para de publica-la (`publicCompareAtCents`):
 * quem decide o que a loja mostra e a comparacao na hora da leitura.
 */
export function compareAtCentsToStore(
  compareAtCents: number | null | undefined,
  priceCents: number,
): number | null | undefined {
  if (compareAtCents === undefined) return undefined;
  if (compareAtCents === null || compareAtCents === 0) return null;
  if (compareAtCents <= priceCents) {
    throw new BadRequestException(
      'O preço de antes precisa ser maior que o preço de venda.',
    );
  }
  return compareAtCents;
}

@Injectable()
export class ProductsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly realtimeService: RealtimeService,
    private readonly auditLogService: AuditLogService,
    // OPCIONAL e no FIM: os specs constroem o servico com tres argumentos
    // posicionais e continuam validos. Sem ele injetado a marcacao local segue
    // igual — o que se perde e a propagacao para o canal.
    @Optional()
    private readonly channelAvailability?: ChannelAvailabilityService,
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
    const search = query.search?.trim()
      ? foldCommercialSearch(query.search.trim())
      : undefined;
    const where: Prisma.ProductWhereInput = {
      tenantId: user.tenantId,
      branchId,
      ...(query.categoryId
        ? {
            categoryId: query.categoryId === 'none' ? null : query.categoryId,
          }
        : {}),
      ...(query.kitchenStationId
        ? {
            kitchenStationId:
              query.kitchenStationId === 'none' ? null : query.kitchenStationId,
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
                searchFolded: {
                  contains: search,
                  mode: 'insensitive',
                },
              },
              {
                category: {
                  searchFolded: {
                    contains: search,
                    mode: 'insensitive',
                  },
                },
              },
              {
                kitchenStation: {
                  searchFolded: {
                    contains: search,
                    mode: 'insensitive',
                  },
                },
              },
            ],
          }
        : {}),
    };

    const products = await this.prisma.product.findMany({
      where,
      /**
       * A MESMA ordem do cardápio público, e não uma ordem só do admin.
       *
       * Esta é a lista onde o dono ARRASTA os cards. Se ela ordenasse por nome
       * enquanto o link público ordena por `sortOrder`, arrastar produziria um
       * efeito que a própria tela não mostra: o operador não conseguiria
       * conferir o que fez, e a lição que ele tira é que a tela mente. Duas
       * ordens para a mesma lista custam a confiança na tela inteira.
       *
       * `category.sortOrder` continua na frente porque é a curadoria de SEÇÃO,
       * e ela emoldura a de item — é a mesma precedência que o cardápio público
       * monta (categorias ordenadas, produtos dentro delas). O nome fecha como
       * desempate pelo mesmo contrato de migração: com todos os produtos em
       * `sortOrder: 0`, nada muda de lugar.
       *
       * OS OUTROS LEITORES DO CATÁLOGO, decididos um a um (busca por `orderBy`
       * em consultas de `product`):
       *
       * - `categories.service.ts` (`findOne`): SEGUE a curadoria. É a mesma
       *   lista — os produtos de uma categoria — vista por outra rota.
       * - `public-store/public-menu.service.ts`: SEGUE a curadoria. É a razão
       *   de o campo existir.
       * - `partner-api/partner-query.service.ts`: NÃO segue. Ordena por
       *   `createdAt, id` porque é a chave do cursor de paginação; trocá-la
       *   quebraria a paginação, e ninguém lê aquele endpoint como vitrine.
       * - `integrations/catalog-publication.service.ts`: NÃO segue hoje.
       *   Ordena por `name, id` para estabilizar o fingerprint do cardápio
       *   publicado no marketplace — reordenar a vitrine passaria a gerar
       *   publicação nova. Decisão do dono daquele módulo, anotada aqui porque
       *   é o único outro lugar onde a ordem CHEGA ao cliente final.
       * - `integrations/integration-reconciliation.service.ts`: NÃO segue.
       *   `isActive desc, name asc` é lista de CONFERÊNCIA, onde se procura um
       *   nome; alfabético é o que se procura.
       * - `kitchen-stations.service.ts` (`findOne`): NÃO segue, e é o caso que
       *   mais parece com o de `categories` — mesma forma de consulta, decisão
       *   oposta. A pergunta ali é "quais itens saem por esta estação?", e ela
       *   se responde procurando um nome numa lista; estação não é seção de
       *   cardápio e ninguém a exibe para cliente. Alfabético é o que se
       *   procura.
       * - `menu-intel`, `kitchen-ranking`, `menu-stock`, `direct-order`: NÃO
       *   seguem. Nenhuma é vitrine — são busca por chave, diagnóstico ou
       *   ranking pela métrica própria de cada uma.
       */
      orderBy: [
        { category: { sortOrder: 'asc' } },
        { sortOrder: 'asc' },
        { name: 'asc' },
      ],
      select: {
        // Receita SÓ para o custo — a tela do cardápio calculava a margem a
        // partir de `costCents` cru e mostrava "sem custo" para todo prato com
        // ficha técnica cadastrada. `effectiveCostCents` abaixo é a autoridade
        // única; `costCents` continua saindo porque é o campo EDITÁVEL do
        // formulário, e não porque alguém deva derivar margem dele.
        recipe: {
          select: {
            items: {
              select: {
                ingredientId: true,
                quantity: true,
                ingredient: { select: { name: true, averageCostCents: true } },
              },
            },
          },
        },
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
        videoUrl: true,
        galleryImageUrls: true,
        priceCents: true,
        // O editor devolve o que recebeu (ver `tags` abaixo): sem ele, a lista
        // abria o produto com o "preco de antes" vazio.
        compareAtCents: true,
        costCents: true,
        preparationTimeMinutes: true,
        isActive: true,
        isAvailable: true,
        // Sai no payload porque é a tela que reordena: sem o número, a lista
        // chega ordenada e o operador não tem como saber por quê.
        sortOrder: true,
        // O editor devolve o que recebeu: sem estes dois, salvar um produto
        // apagava as etiquetas e desfazia o meio a meio dele.
        tags: true,
        builderKind: true,
        createdAt: true,
        updatedAt: true,
        category: {
          select: {
            id: true,
            brands: { select: { brandId: true } },
            mainStoreHidden: true,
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

    // O painel e o garcom nao reescrevem a regra da praca padrao: o servidor diz
    // para onde cada produto sem praca vai, e todas as telas leem a mesma resposta.
    const fallbackStation = products.some(needsDefaultStation)
      ? await findDefaultStation(this.prisma, {
          tenantId: user.tenantId,
          branchId,
        })
      : null;

    // So com `?withPriceFrom=true`: sem ele, nenhuma leitura a mais e nenhum
    // campo novo na resposta (o `select` acima nao muda em nenhum dos casos).
    const priceFrom =
      query.withPriceFrom === true
        ? await this.priceFromByProduct(user.tenantId, branchId, products)
        : null;

    return products.map(({ recipe, ...product }) => {
      const cogs = resolveProductCogs({ costCents: product.costCents, recipe });
      return {
        ...product,
        ...(priceFrom
          ? {
              /** O "a partir de" que a loja publica mostra no cartao. */
              priceFromCents: priceFrom.get(product.id) ?? product.priceCents,
            }
          : {}),
        /** Custo por unidade segundo a autoridade única (src/costing/cogs.ts). */
        effectiveCostCents: cogs.known ? cogs.unitCostCents : null,
        /** Degrau que respondeu: RECIPE | MANUAL | UNKNOWN. */
        costSource: cogs.source,
        /**
         * Só no produto que depende dela. `{ id, name }`: o item vai para essa
         * praça. `null`: a filial não tem nenhuma praça ativa e o pedido recusa.
         */
        ...(needsDefaultStation(product) ? { fallbackStation } : {}),
      };
    });
  }

  /**
   * As tres leituras do "a partir de", no MESMO formato da loja publica
   * (`PublicMenuService.build`): vinculos, grupos e opcoes em consultas
   * separadas e cruzadas em memoria, nunca `include`, porque o guarda de
   * isolamento do Prisma so inspeciona linhas de TOPO. Recortadas pelos
   * produtos da lista, nao pela filial inteira.
   */
  private async priceFromByProduct(
    tenantId: string,
    branchId: string,
    products: ReadonlyArray<{
      id: string;
      priceCents: number;
      builderKind: string | null;
    }>,
  ) {
    if (products.length === 0) return new Map<string, number>();
    const links = await this.prisma.productModifierGroup.findMany({
      where: {
        tenantId,
        branchId,
        productId: { in: products.map((product) => product.id) },
      },
      select: { productId: true, modifierGroupId: true, sortOrder: true },
      orderBy: { sortOrder: 'asc' },
    });
    const groupIds = [...new Set(links.map((link) => link.modifierGroupId))];
    const [groups, options] = groupIds.length
      ? await Promise.all([
          this.prisma.modifierGroup.findMany({
            where: { tenantId, branchId, id: { in: groupIds } },
            select: {
              id: true,
              name: true,
              description: true,
              minSelected: true,
              maxSelected: true,
              isRequired: true,
              isActive: true,
              pricingMode: true,
              builderRole: true,
            },
          }),
          this.prisma.modifier.findMany({
            where: { tenantId, branchId, modifierGroupId: { in: groupIds } },
            select: {
              id: true,
              modifierGroupId: true,
              name: true,
              priceCents: true,
              priceMultiplierBps: true,
              isActive: true,
            },
          }),
        ])
      : [[], []];
    return listPriceFromCents(products, links, groups, options);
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
          orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
          include: {
            modifierGroup: {
              include: {
                modifiers: {
                  orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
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

    const cogs = resolveProductCogs(product);
    return {
      ...product,
      effectiveCostCents: cogs.known ? cogs.unitCostCents : null,
      costSource: cogs.source,
    };
  }

  async create(user: JwtPayload, dto: CreateProductDto) {
    const branchId = this.getBranchId(user);
    const name = dto.name.trim();
    const sku = this.normalizeOptionalText(dto.sku);

    await this.validateCategory(user.tenantId, branchId, dto.categoryId);
    await this.validateKitchenStation(
      user.tenantId,
      branchId,
      dto.kitchenStationId,
    );

    if (
      await this.overlappingProductName(
        user.tenantId,
        branchId,
        name,
        dto.categoryId,
      )
    ) {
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
      videoUrl: normalizeProductVideoUrl(dto.videoUrl),
      galleryImageUrls: normalizeProductGalleryImageUrls(dto.galleryImageUrls),
      priceCents: dto.priceCents,
      compareAtCents:
        compareAtCentsToStore(dto.compareAtCents, dto.priceCents) ?? null,
      costCents: dto.costCents ?? 0,
      // Tempo de preparo nunca nulo: alimenta o timer da cozinha/bar.
      preparationTimeMinutes: dto.preparationTimeMinutes ?? 10,
      // Mesmo default da coluna: produto novo entra empatado e o nome desempata.
      sortOrder: dto.sortOrder ?? 0,
      isActive,
      isAvailable: isActive ? (dto.isAvailable ?? true) : false,
      // Loja App v5: etiquetas normalizadas (sem vazio, sem repetida) e o
      // compositor. Os dois nascem nos defaults da coluna quando ausentes.
      tags: normalizeProductTags(dto.tags),
      builderKind: dto.builderKind ?? 'NONE',
    };

    const product = await this.prisma.$transaction(async (tx) => {
      const scope = { tenantId: user.tenantId, branchId };
      const publication = { actorId: user.sub, reason: 'PRODUCT_CREATED' };
      await beginFiscalConfigurationChange(tx, scope, publication);
      const created = await tx.product.create({ data });
      await recordFiscalConfigurationChange(tx, scope, publication, {
        productIds: [created.id],
        categoryIds: [],
      });
      return created;
    });
    const fullProduct = await this.findOne(user, product.id);

    this.emitProductEvent(user, branchId, 'product.created', fullProduct);

    return fullProduct;
  }

  async bulkUpdate(user: JwtPayload, dto: BulkUpdateProductsDto) {
    const branchId = this.getBranchId(user);
    if (
      !Array.isArray(dto.productIds) ||
      dto.productIds.length < 1 ||
      dto.productIds.length > PRODUCT_BULK_LIMIT ||
      dto.productIds.some(
        (id) => typeof id !== 'string' || !id.trim() || id.length > 191,
      ) ||
      new Set(dto.productIds).size !== dto.productIds.length ||
      !PRODUCT_BULK_ACTIONS.includes(dto.action)
    )
      throw new BadRequestException(
        'Selecione de 1 a 100 produtos diferentes e uma ação válida.',
      );
    if (
      dto.action === 'price'
        ? typeof dto.priceCents !== 'number' ||
          !Number.isInteger(dto.priceCents) ||
          dto.priceCents < 0 ||
          dto.priceCents > MAX_MONEY_INPUT_CENTS
        : dto.priceCents !== undefined
    )
      throw new BadRequestException(
        'Informe um preço válido somente na alteração de preço.',
      );

    const scope = { tenantId: user.tenantId, branchId };
    const ids = [...dto.productIds].sort();
    const catalogBatchId = randomUUID();
    const outcomes: ChannelAvailabilityResult['outcomes'] = [];
    const result = await this.prisma.$transaction(
      async (tx) => {
        if (dto.action === 'deactivate')
          await beginFiscalConfigurationChange(tx, scope, {
            actorId: user.sub,
            reason: 'PRODUCTS_DEACTIVATED',
          });
        // Lock the complete selection in a stable order before touching either
        // local rows or channel commands. A concurrent pause cannot turn a resume
        // into a stale no-op, and overlapping batches do not reverse lock order.
        const locked = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
        SELECT "id" FROM "Product"
        WHERE "tenantId" = ${scope.tenantId} AND "branchId" = ${scope.branchId}
          AND "id" IN (${Prisma.join(ids)})
        ORDER BY "id" FOR UPDATE
      `);
        if (locked.length !== ids.length)
          throw new NotFoundException(
            'Um ou mais produtos não foram encontrados nesta filial.',
          );
        const current = await tx.product.findMany({
          where: {
            tenantId: scope.tenantId,
            branchId: scope.branchId,
            id: { in: ids },
          },
          orderBy: { id: 'asc' },
        });
        if (current.length !== ids.length)
          throw new ConflictException(
            'A seleção de produtos mudou. Atualize e tente novamente.',
          );
        if (
          dto.action === 'resume' &&
          current.some((product) => !product.isActive)
        )
          throw new BadRequestException(
            'Ative todos os produtos selecionados antes de disponibilizá-los.',
          );

        const updatedIds: string[] = [];
        const unchangedIds: string[] = [];
        const availabilityIds: string[] = [];
        for (const product of current) {
          const data: Prisma.ProductUpdateManyMutationInput =
            dto.action === 'price'
              ? { priceCents: dto.priceCents }
              : dto.action === 'deactivate'
                ? { isActive: false, isAvailable: false }
                : { isAvailable: dto.action === 'resume' };
          const changed =
            (typeof data.priceCents === 'number' &&
              data.priceCents !== product.priceCents) ||
            (typeof data.isActive === 'boolean' &&
              data.isActive !== product.isActive) ||
            (typeof data.isAvailable === 'boolean' &&
              data.isAvailable !== product.isAvailable);
          if (!changed) {
            unchangedIds.push(product.id);
            continue;
          }
          const moved = await tx.product.updateMany({
            where: {
              tenantId: scope.tenantId,
              branchId: scope.branchId,
              id: product.id,
              updatedAt: product.updatedAt,
              priceCents: product.priceCents,
              isActive: product.isActive,
              isAvailable: product.isAvailable,
            },
            data,
          });
          if (moved.count !== 1)
            throw new ConflictException(
              'Um produto mudou durante a alteração. Nenhum produto foi alterado.',
            );
          updatedIds.push(product.id);
          if (
            typeof data.isAvailable === 'boolean' &&
            data.isAvailable !== product.isAvailable
          )
            availabilityIds.push(product.id);
        }

        const context = {
          reason:
            dto.action === 'price'
              ? 'Preço alterado em lote no cardápio'
              : 'Disponibilidade alterada em lote no cardápio',
          actorId: user.sub,
          requestedBy: 'cardapio',
          catalogBatchId,
        };
        if (availabilityIds.length) {
          const propagated = await this.channelAvailability?.propagate(
            tx,
            scope,
            availabilityIds,
            dto.action === 'resume',
            context,
          );
          if (propagated) outcomes.push(...propagated.outcomes);
        }
        if (dto.action === 'price') {
          for (const id of updatedIds) {
            const propagated = await this.channelAvailability?.propagatePrice(
              tx,
              scope,
              id,
              dto.priceCents!,
              context,
            );
            if (propagated) outcomes.push(...propagated.outcomes);
          }
        }
        const products = updatedIds.length
          ? await tx.product.findMany({
              where: {
                tenantId: scope.tenantId,
                branchId: scope.branchId,
                id: { in: updatedIds },
              },
              orderBy: { id: 'asc' },
            })
          : [];
        if (dto.action === 'deactivate' && updatedIds.length)
          await recordFiscalConfigurationChange(
            tx,
            scope,
            {
              actorId: user.sub,
              reason: 'PRODUCTS_DEACTIVATED',
            },
            { productIds: updatedIds, categoryIds: [] },
          );
        return { updatedIds, unchangedIds, products };
      },
      // Match the HTTP idempotency kernel's bounded 30s budget for direct calls.
      // A batch performs up to 100 local writes plus scoped outbox writes; no HTTP.
      { maxWait: 5_000, timeout: 30_000 },
    );

    // The HTTP receipt can own an outer transaction: returning from the inner
    // callback is not its COMMIT. Never drain or announce that uncommitted work.
    if (result.updatedIds.length)
      this.prisma.deferAfterCommit(() => {
        if (outcomes.length)
          this.channelAvailability?.drainNow({ outcomes }, user);
        for (const product of result.products)
          this.emitProductEvent(user, branchId, 'product.updated', product);
      });
    return { updatedIds: result.updatedIds, unchangedIds: result.unchangedIds };
  }

  async update(user: JwtPayload, id: string, dto: UpdateProductDto) {
    const branchId = this.getBranchId(user);
    assertExpectedPriceHasPrice(dto);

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
      await this.validateKitchenStation(
        user.tenantId,
        branchId,
        dto.kitchenStationId,
      );
    }

    const name = dto.name?.trim();
    const sku =
      dto.sku === undefined ? undefined : this.normalizeOptionalText(dto.sku);

    if (name && name.toLocaleLowerCase() !== current.name.toLocaleLowerCase()) {
      const duplicate = await this.overlappingProductName(
        user.tenantId,
        branchId,
        name,
        dto.categoryId !== undefined ? dto.categoryId : current.categoryId,
        id,
      );
      if (duplicate) {
        throw new ConflictException('Já existe um produto com esse nome');
      }
    }

    if (sku !== undefined && sku !== current.sku) {
      await this.validateUniqueSku(user.tenantId, branchId, sku, id);
    }

    const data: Prisma.ProductUncheckedUpdateInput = {};

    if (dto.categoryId !== undefined) data.categoryId = dto.categoryId;
    if (dto.kitchenStationId !== undefined)
      data.kitchenStationId = dto.kitchenStationId;
    if (dto.type !== undefined) data.type = dto.type;
    if (sku !== undefined) data.sku = sku;
    if (name !== undefined) data.name = name;
    if (dto.description !== undefined) {
      data.description = this.normalizeOptionalText(dto.description);
    }
    if (dto.imageUrl !== undefined) {
      data.imageUrl = this.normalizeOptionalText(dto.imageUrl);
    }
    if (dto.videoUrl !== undefined) {
      data.videoUrl = normalizeProductVideoUrl(dto.videoUrl);
    }
    if (dto.galleryImageUrls !== undefined) {
      data.galleryImageUrls = normalizeProductGalleryImageUrls(
        dto.galleryImageUrls,
      );
    }
    if (dto.priceCents !== undefined) data.priceCents = dto.priceCents;
    const compareAtCents = compareAtCentsToStore(
      dto.compareAtCents,
      dto.priceCents ?? current.priceCents,
    );
    if (compareAtCents !== undefined) data.compareAtCents = compareAtCents;
    if (dto.costCents !== undefined) data.costCents = dto.costCents;
    if (dto.preparationTimeMinutes !== undefined) {
      data.preparationTimeMinutes = dto.preparationTimeMinutes;
    }
    if (dto.sortOrder !== undefined) data.sortOrder = dto.sortOrder;
    if (dto.isActive !== undefined) {
      data.isActive = dto.isActive;
      if (!dto.isActive && dto.isAvailable === undefined) {
        data.isAvailable = false;
      }
    }
    if (dto.isAvailable !== undefined) {
      data.isAvailable = dto.isActive === false ? false : dto.isAvailable;
    }
    if (dto.tags !== undefined) data.tags = normalizeProductTags(dto.tags);
    if (dto.builderKind !== undefined) data.builderKind = dto.builderKind;

    const results: ChannelAvailabilityResult[] = [];
    const changes: ChannelOutcomeInput[] = [];
    let channels: ChannelOutcomeView[] = [];
    await this.prisma.$transaction(async (tx) => {
      const fiscalChanged =
        dto.categoryId !== undefined ||
        name !== undefined ||
        sku !== undefined ||
        dto.isActive !== undefined;
      const scope = { tenantId: user.tenantId, branchId };
      const publication = { actorId: user.sub, reason: 'PRODUCT_EDITED' };
      // DESFAZER SEGURO: o preco so volta se ainda for o que a tela trocou. A
      // comparacao e contra o MESMO retrato que condiciona a gravacao abaixo
      // (`priceCents: current.priceCents` no `where`), entao uma troca feita
      // por outra pessoa entre a leitura e a gravacao cai no ramo da corrida.
      if (
        dto.expectedPriceCents !== undefined &&
        current.priceCents !== dto.expectedPriceCents
      )
        throw priceChangedConflict(current.priceCents);
      if (fiscalChanged)
        await beginFiscalConfigurationChange(tx, scope, publication);
      const claimed = await tx.product.updateMany({
        where: {
          id,
          tenantId: user.tenantId,
          branchId,
          updatedAt: current.updatedAt,
          priceCents: current.priceCents,
          isAvailable: current.isAvailable,
          isActive: current.isActive,
        },
        data,
      });
      if (claimed.count !== 1) {
        // Corrida no Desfazer: quem chegou antes mudou o PRECO. A tela precisa
        // do codigo e do preco de agora para dizer "o preco ja e outro", e nao
        // o "atualize e tente de novo" generico.
        if (dto.expectedPriceCents !== undefined) {
          const fresh = await tx.product.findFirst({
            where: { id, tenantId: user.tenantId, branchId },
            select: { priceCents: true },
          });
          if (fresh && fresh.priceCents !== dto.expectedPriceCents)
            throw priceChangedConflict(fresh.priceCents);
        }
        throw new ConflictException(
          'O produto mudou enquanto a alteração era aplicada. Atualize e tente novamente.',
        );
      }

      if (fiscalChanged)
        await recordFiscalConfigurationChange(tx, scope, publication, {
          productIds: [id],
          categoryIds: [],
        });

      // A tela de edicao tambem marca 86 (o campo `isAvailable` do formulario, e
      // o `isActive: false` que arrasta a disponibilidade junto). So propaga
      // quando o valor MUDOU: reenviar o mesmo estado a cada salvamento de preco
      // gastaria cota do parceiro por nada.
      if (
        typeof data.isAvailable === 'boolean' &&
        data.isAvailable !== current.isAvailable
      ) {
        const availabilityResult = await this.channelAvailability?.propagate(
          tx,
          { tenantId: user.tenantId, branchId },
          [id],
          data.isAvailable,
          {
            reason: data.isAvailable
              ? 'Produto disponibilizado no cadastro'
              : 'Produto marcado como indisponivel no cadastro',
            actorId: user.sub,
            requestedBy: 'cardapio',
          },
        );
        // Guardar o resultado; o escoamento ocorre somente depois do commit.
        if (availabilityResult) {
          results.push(availabilityResult);
          changes.push({
            change: 'AVAILABILITY',
            outcomes: availabilityResult.outcomes,
          });
        }
      }

      // Preco novo no cadastro sobe ao parceiro por PATCH, sem republicar.
      // So quando MUDOU: salvar o formulario sem mexer no preco nao pode
      // gastar cota nem escrever comando.
      if (
        typeof data.priceCents === 'number' &&
        data.priceCents !== current.priceCents
      ) {
        const priceResult = await this.channelAvailability?.propagatePrice(
          tx,
          { tenantId: user.tenantId, branchId },
          id,
          data.priceCents,
          {
            reason: 'Preco alterado no cadastro',
            actorId: user.sub,
            requestedBy: 'cardapio',
          },
        );
        if (priceResult) {
          results.push(priceResult);
          changes.push({ change: 'PRICE', outcomes: priceResult.outcomes });
        }
      }

      // Dentro da transacao: as conexoes ja estao travadas pela propagacao, e
      // uma falha aqui desfaz a troca junto em vez de devolver 500 de uma
      // escrita ja gravada.
      channels = await describeChannelOutcomes(tx, scope, changes);
    });
    for (const result of results)
      this.channelAvailability?.drainNow(result, user);

    const product = await this.findOne(user, id);
    this.emitProductEvent(user, branchId, 'product.updated', product);

    // `channels` e ADITIVO: tudo o que a rota devolvia continua igual, e o
    // evento de tempo real segue sem ele (descreve a troca, nao o produto).
    return { ...product, channels };
  }

  async updateAvailability(
    user: JwtPayload,
    id: string,
    dto: UpdateProductAvailabilityDto,
    actionLease?: AiActionLease,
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

    if (actionLease && current.isAvailable === dto.isAvailable) {
      throw new ConflictException(
        'A precondição da ação de IA não está mais vigente.',
      );
    }

    let availabilityResult: ChannelAvailabilityResult | undefined;
    let channels: ChannelOutcomeView[] = [];
    await this.prisma.$transaction(async (tx) => {
      if (
        actionLease &&
        !(await lockCurrentAiActionLease(
          tx,
          { tenantId: user.tenantId, branchId },
          actionLease,
        ))
      ) {
        throw new ConflictException(
          'A tentativa da ação de IA expirou ou foi substituída.',
        );
      }

      const claimed = await tx.product.updateMany({
        where: {
          id,
          tenantId: user.tenantId,
          branchId,
          isAvailable: current.isAvailable,
        },
        data: {
          isAvailable: dto.isAvailable,
        },
      });
      if (claimed.count !== 1) {
        throw new ConflictException(
          'O produto mudou enquanto a disponibilidade era aplicada.',
        );
      }

      // O 86 MANUAL atravessa a porta: o botao de disponibilidade e a rota que
      // o salao usa quando acaba o prato, e ate aqui ele parava no cardapio
      // local — o marketplace continuava vendendo. Dentro da transacao de
      // proposito: se a troca de disponibilidade nao valer, a pausa some junto.
      availabilityResult = await this.channelAvailability?.propagate(
        tx,
        { tenantId: user.tenantId, branchId },
        [id],
        dto.isAvailable,
        {
          reason: dto.isAvailable
            ? 'Produto disponibilizado no cardapio'
            : 'Produto marcado como indisponivel no cardapio',
          actorId: user.sub,
          requestedBy: actionLease ? 'ia-disponibilidade' : 'cardapio',
        },
      );

      if (
        actionLease &&
        !(await markAiActionEffectCommitted(
          tx,
          { tenantId: user.tenantId, branchId },
          actionLease,
        ))
      ) {
        throw new ConflictException(
          'Não foi possível registrar o efeito da ação de IA.',
        );
      }

      // So descreve a troca que ACONTECEU: apertar "pausar" num item ja
      // pausado continua chamando a propagacao como antes (ela responde
      // ALREADY_IN_STATE), mas a tela nao tem envio nenhum para mostrar.
      if (availabilityResult && current.isAvailable !== dto.isAvailable)
        channels = await describeChannelOutcomes(
          tx,
          { tenantId: user.tenantId, branchId },
          [{ change: 'AVAILABILITY', outcomes: availabilityResult.outcomes }],
        );
    });

    // DEPOIS do commit: o 86 da tela tem que chegar ao parceiro em ate 2 s, e
    // a varredura de 5 s nao garante isso. Se a transacao nao fechou, nao
    // chega aqui — e nao ha comando para escoar.
    if (availabilityResult) {
      this.channelAvailability?.drainNow(availabilityResult, user);
    }

    const product = await this.findOne(user, id);
    this.emitProductEvent(
      user,
      branchId,
      'product.availability_changed',
      product,
    );

    // `channels` e ADITIVO, como no `update`.
    return { ...product, channels };
  }

  /**
   * REORDENA A VITRINE de uma categoria — a lista INTEIRA, numa escrita só.
   *
   * POR QUE NÃO UMA CHAMADA POR PRODUTO. A alternativa óbvia era só deixar o
   * `sortOrder` no `PATCH /products/:id` e mandar uma requisição por card
   * arrastado. Esse campo existe e continua existindo (serve para "coloque
   * este item na posição 3"), mas ele não é o caminho da reordenação, por três
   * razões que não são de estilo:
   *
   * 1. ESTADO INTERMEDIÁRIO INCOERENTE, e ele é PÚBLICO. Arrastar um card para
   *    o topo de uma lista de vinte renumera os vinte. Vinte requisições
   *    independentes significam que, entre a terceira e a quarta, existe uma
   *    vitrine com dois produtos na mesma posição — e ela é servida a quem
   *    abrir o link naquele instante, porque `GET /public/.../menu` lê o banco,
   *    não espera o operador terminar.
   * 2. FALHA PARCIAL SEM VOLTA. A quinta requisição cai (Wi-Fi do salão, 429 do
   *    throttler). A tela mostra a ordem nova, o banco tem metade dela, e nada
   *    no sistema sabe qual das duas é a verdade — nem o operador, que viu a
   *    tela certa.
   * 3. CONCORRÊNCIA SILENCIOSA. Dois gerentes reordenando a mesma categoria
   *    produzem um intercalamento que nenhum dos dois pediu.
   *
   * Então a rota recebe a ordem inteira e a aplica numa transação: ou a
   * categoria toda muda, ou nada muda.
   *
   * POR QUE O CONJUNTO PRECISA SER EXATO. A lista enviada tem de conter todos
   * os produtos da categoria e mais nenhum. Aceitar um subconjunto seria
   * reintroduzir pela porta dos fundos o problema (1): os produtos de fora
   * ficariam com o `sortOrder` antigo, empatando com as posições novas, e a
   * ordem final seria decidida pelo desempate alfabético em pedaços aleatórios
   * da lista. Quando o conjunto não bate, alguém criou, apagou ou moveu de
   * categoria um produto enquanto a tela estava aberta: é 409, a tela recarrega
   * e o operador decide de novo com a lista certa. Isso inclui os INATIVOS — a
   * tela precisa mandar todos, não só os que estão à venda hoje.
   *
   * RBAC e escopo: `product.manage`, o mesmo de qualquer outra escrita de
   * produto, e todo `where` carrega `tenantId`/`branchId` — inclusive os de
   * dentro da transação, onde os ids já foram validados. Repetir o escopo ali
   * não é redundância: é o que mantém a garantia caso a validação acima mude.
   */
  async reorder(user: JwtPayload, dto: ReorderProductsDto) {
    const branchId = this.getBranchId(user);
    const categoryId = dto.categoryId ?? null;

    if (categoryId) {
      await this.validateCategory(user.tenantId, branchId, categoryId);
    }

    // A checagem de duplicata mora AQUI, e não só no `@ArrayUnique` do DTO: o
    // serviço é chamado direto por testes e pode ser chamado por outro caminho
    // interno amanhã, e um id repetido faria dois produtos brigarem pela mesma
    // posição com o vencedor decidido pela ordem de execução.
    const unique = new Set(dto.productIds);
    if (unique.size !== dto.productIds.length) {
      throw new BadRequestException(
        'A lista repete o mesmo produto mais de uma vez',
      );
    }

    const current = await this.prisma.product.findMany({
      where: {
        tenantId: user.tenantId,
        branchId,
        categoryId,
      },
      select: { id: true, name: true, sortOrder: true },
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
    });

    const known = new Set(current.map((product) => product.id));
    if (dto.productIds.some((id) => !known.has(id))) {
      throw new BadRequestException(
        'A lista contém produto que não pertence a esta categoria nesta filial',
      );
    }

    if (dto.productIds.length !== current.length) {
      throw new ConflictException(
        `A categoria tem ${current.length} produto(s) e a lista enviada tem ${dto.productIds.length}. Recarregue o cardápio: o conjunto mudou enquanto a tela estava aberta.`,
      );
    }

    // A POSIÇÃO NO ARRAY VIRA O NÚMERO. O cliente envia ordem, não números:
    // números vindos da tela seriam uma segunda fonte de verdade sobre a mesma
    // coisa, e bastaria um arrasto para as duas divergirem.
    //
    // FORMA DE CALLBACK, E NÃO LOTE (29/11/2026). Toda mutação HTTP corre
    // dentro da transação AMBIENTE da idempotência, e o proxy do
    // `PrismaService` recusa `$transaction([...])` ali com
    // `IDEMPOTENT_AMBIENT_TRANSACTION_REQUIRES_CALLBACK`: era o 500 de
    // `PUT /products/reorder` (o mesmo defeito de `optimizeCourierRoute`,
    // DL-02). As escritas seguem em ordem, na mesma transação: ou a categoria
    // toda muda, ou nada muda.
    await this.prisma.$transaction(async (tx) => {
      for (const [index, id] of dto.productIds.entries()) {
        await tx.product.updateMany({
          where: {
            id,
            tenantId: user.tenantId,
            branchId,
            categoryId,
          },
          data: { sortOrder: index },
        });
      }
    });

    await this.auditLogService.create({
      tenantId: user.tenantId,
      branchId,
      userId: user.sub,
      action: 'product.reordered',
      // A entidade alterada é a ORDEM de uma categoria, não um produto: um log
      // por produto transformaria um arrasto em vinte linhas de trilha e
      // esconderia a única coisa que aconteceu.
      entity: 'Category',
      entityId: categoryId,
      before: this.toJson(current),
      after: this.toJson(
        dto.productIds.map((id, index) => ({ id, sortOrder: index })),
      ),
      metadata: this.toJson({ categoryId }),
    });

    this.realtimeService.emitToBranch(
      user.tenantId,
      branchId,
      'product.reordered',
      { categoryId, productIds: dto.productIds },
    );
    this.realtimeService.emitToBranch(user.tenantId, branchId, 'menu.updated', {
      entity: 'product_order',
      categoryId,
    });

    // Devolve a lista relida do banco, e não um "ok": a tela troca o estado
    // otimista pela verdade do servidor sem uma segunda requisição, e é o mesmo
    // formato que ela já consome em `GET /products`.
    return this.findAll(user, { categoryId: categoryId ?? 'none' });
  }

  async getModifierGroups(user: JwtPayload, id: string) {
    const branchId = this.getBranchId(user);
    await this.ensureProduct(user.tenantId, branchId, id);

    return this.prisma.productModifierGroup.findMany({
      where: {
        tenantId: user.tenantId,
        branchId,
        productId: id,
      },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
      include: {
        modifierGroup: {
          include: {
            modifiers: {
              orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
            },
          },
        },
      },
    });
  }

  async updateModifierGroups(
    user: JwtPayload,
    id: string,
    dto: UpdateProductModifierGroupsDto,
  ) {
    const branchId = this.getBranchId(user);
    const product = await this.ensureProduct(user.tenantId, branchId, id);
    const current = await this.getModifierGroups(user, id);
    const groupIds = dto.groups.map((group) => group.modifierGroupId);

    if (groupIds.length > 0) {
      const validGroups = await this.prisma.modifierGroup.findMany({
        where: {
          id: { in: groupIds },
          tenantId: user.tenantId,
          branchId,
        },
        select: {
          id: true,
          builderRole: true,
          pricingMode: true,
          minSelected: true,
          maxSelected: true,
          isRequired: true,
          isActive: true,
        },
      });

      if (validGroups.length !== groupIds.length) {
        throw new BadRequestException(
          'Um ou mais grupos de modificadores não pertencem a esta filial',
        );
      }
      const composition = builderConfiguration(
        product.builderKind,
        validGroups,
      );
      if (composition.kind === 'invalid')
        throw new BadRequestException(composition.error);
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.productModifierGroup.deleteMany({
        where: {
          tenantId: user.tenantId,
          branchId,
          productId: id,
        },
      });

      if (dto.groups.length > 0) {
        await tx.productModifierGroup.createMany({
          // O escopo vem do PRODUTO ja validado acima, nunca do DTO: se viesse
          // da entrada, a FK composta seria satisfeita pelo proprio atacante e
          // a garantia do banco viraria decorativa.
          data: dto.groups.map((group) => ({
            tenantId: user.tenantId,
            branchId,
            productId: id,
            modifierGroupId: group.modifierGroupId,
            sortOrder: group.sortOrder,
          })),
        });
      }
    });

    const groups = await this.getModifierGroups(user, id);

    await this.auditLogService.create({
      tenantId: user.tenantId,
      branchId,
      userId: user.sub,
      action: 'product.modifier_groups_updated',
      entity: 'Product',
      entityId: id,
      before: this.toJson(current),
      after: this.toJson(groups),
      metadata: this.toJson({
        productName: product.name,
      }),
    });

    this.realtimeService.emitToBranch(
      user.tenantId,
      branchId,
      'product.modifier_groups_updated',
      { productId: id, groups },
    );
    this.realtimeService.emitToBranch(user.tenantId, branchId, 'menu.updated', {
      entity: 'product_modifier_groups',
      productId: id,
    });

    return groups;
  }

  /**
   * O nome so conflita quando as LOJAS se cruzam, a mesma regra das categorias:
   * a copia de uma marca separada e homonima do original de proposito, e dentro
   * da marca o dono pode cadastrar o "Brotinho" que a operacao tambem tem.
   * Produto sem categoria vende na loja principal.
   */
  private async overlappingProductName(
    tenantId: string,
    branchId: string,
    name: string,
    categoryId: string | null | undefined,
    exceptId?: string,
  ) {
    const stores = (
      category: {
        mainStoreHidden: boolean;
        brands: { brandId: string }[];
      } | null,
    ) => ({
      main: !(category?.mainStoreHidden ?? false),
      brandIds: (category?.brands ?? []).map((link) => link.brandId),
    });
    const [category, candidates] = await Promise.all([
      categoryId
        ? this.prisma.category.findFirst({
            where: { tenantId, branchId, id: categoryId },
            select: {
              mainStoreHidden: true,
              brands: { select: { brandId: true } },
            },
          })
        : null,
      this.prisma.product.findMany({
        where: {
          tenantId,
          branchId,
          name: { equals: name, mode: 'insensitive' },
          ...(exceptId ? { NOT: { id: exceptId } } : {}),
        },
        select: {
          id: true,
          category: {
            select: {
              mainStoreHidden: true,
              brands: { select: { brandId: true } },
            },
          },
        },
      }),
    ]);
    const mine = stores(category);
    const hit = candidates.find((candidate) => {
      const theirs = stores(candidate.category);
      return (
        (theirs.main && mine.main) ||
        theirs.brandIds.some((brandId) => mine.brandIds.includes(brandId))
      );
    });
    return hit?.id ?? null;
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

  private async ensureProduct(
    tenantId: string,
    branchId: string,
    productId: string,
  ) {
    const product = await this.prisma.product.findFirst({
      where: {
        id: productId,
        tenantId,
        branchId,
      },
    });

    if (!product) {
      throw new NotFoundException('Produto não encontrado');
    }

    return product;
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
      'product.created' | 'product.updated' | 'product.availability_changed',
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

  private toJson(value: unknown): Prisma.InputJsonValue {
    return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
  }
}

/**
 * ETIQUETAS DO CARD (Loja App v5): aparadas, sem vazias e sem repetidas — o
 * DTO ja limitou quantidade e tamanho. Exportada porque a vitrine e o teste a
 * reusam; `undefined` vira a lista vazia da coluna.
 */
export function normalizeProductTags(tags: readonly string[] | undefined) {
  if (!tags) return [];
  const seen = new Set<string>();
  const normalized: string[] = [];
  for (const tag of tags) {
    const trimmed = tag.trim();
    if (!trimmed) continue;
    const key = trimmed.toLocaleLowerCase('pt-BR');
    if (seen.has(key)) continue;
    seen.add(key);
    normalized.push(trimmed);
  }
  return normalized;
}

/**
 * O "A PARTIR DE" OFICIAL da lista do cardapio (app do dono, onda S3).
 *
 * Nao e uma conta nova: monta os grupos de cada produto exatamente como
 * `PublicMenuService.build` monta (grupo inativo fica de fora, `required` =
 * obrigatorio ou minimo > 0, opcao disponivel = ativa, modo de cobranca fora
 * do vocabulario vira ADDITIVE) e chama a MESMA `priceFromCentsOf` da loja.
 * O que a loja faz quando a conta nao fecha (montador invalido, todos os
 * sabores pausados) tambem e o mesmo: cai no preco de tabela. O spec
 * `products-price-from.spec.ts` roda a loja publica e esta lista sobre os
 * mesmos dados e exige o mesmo numero.
 */
export function listPriceFromCents(
  products: ReadonlyArray<{
    id: string;
    priceCents: number;
    builderKind: string | null;
  }>,
  links: ReadonlyArray<{ productId: string; modifierGroupId: string }>,
  groups: ReadonlyArray<{
    id: string;
    name: string;
    description: string | null;
    minSelected: number;
    maxSelected: number;
    isRequired: boolean;
    isActive: boolean;
    pricingMode: string;
    builderRole: string | null;
  }>,
  options: ReadonlyArray<{
    id: string;
    modifierGroupId: string;
    name: string;
    priceCents: number;
    priceMultiplierBps: number | null;
    isActive: boolean;
  }>,
): Map<string, number> {
  const groupById = new Map(groups.map((group) => [group.id, group]));
  const optionsByGroup = new Map<string, PublicModifierOption[]>();
  for (const option of options) {
    const bucket = optionsByGroup.get(option.modifierGroupId) ?? [];
    bucket.push({
      id: option.id,
      name: option.name,
      priceCents: option.priceCents,
      priceMultiplierBps: option.priceMultiplierBps ?? 10000,
      available: option.isActive,
      imageUrl: null,
      description: null,
    });
    optionsByGroup.set(option.modifierGroupId, bucket);
  }
  const groupsByProduct = new Map<string, PublicModifierGroup[]>();
  for (const link of links) {
    const group = groupById.get(link.modifierGroupId);
    if (!group || group.isActive === false) continue;
    const bucket = groupsByProduct.get(link.productId) ?? [];
    bucket.push({
      id: group.id,
      name: group.name,
      description: group.description,
      minSelected: group.minSelected,
      maxSelected: group.maxSelected,
      required: group.isRequired || group.minSelected > 0,
      rule: describeRule(group),
      pricingMode: (MODIFIER_PRICING_MODES as readonly string[]).includes(
        group.pricingMode,
      )
        ? (group.pricingMode as ModifierPricingMode)
        : 'ADDITIVE',
      builderRole: group.builderRole ?? 'STANDARD',
      options: optionsByGroup.get(group.id) ?? [],
    });
    groupsByProduct.set(link.productId, bucket);
  }
  const result = new Map<string, number>();
  for (const product of products) {
    const priceFrom = priceFromCentsOf(
      product.priceCents,
      groupsByProduct.get(product.id) ?? [],
      product.builderKind ?? undefined,
    );
    result.set(
      product.id,
      Number.isFinite(priceFrom) ? priceFrom : product.priceCents,
    );
  }
  return result;
}

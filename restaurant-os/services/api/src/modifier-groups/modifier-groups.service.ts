import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import type { JwtPayload } from '../auth/auth.types';
import { AuditLogService } from '../audit/audit.service';
import { PrismaService } from '../database/prisma.service';
import {
  ChannelAvailabilityService,
  type ChannelOptionAvailabilityResult,
} from '../integrations/channel-availability.service';
import { normalizeImageUrlInput } from '../public-store/storefront-image-url';
import { RealtimeService } from '../realtime/realtime.service';
import {
  assertExpectedPriceHasPrice,
  describeChannelOutcomes,
  priceChangedConflict,
  type ChannelOutcomeInput,
  type ChannelOutcomeView,
} from '../products/channel-outcome';
import { CreateModifierGroupDto } from './dto/create-modifier-group.dto';
import { CreateModifierDto } from './dto/create-modifier.dto';
import { ModifierGroupQueryDto } from './dto/modifier-group-query.dto';
import { UpdateModifierGroupDto } from './dto/update-modifier-group.dto';
import { UpdateModifierDto } from './dto/update-modifier.dto';
import type { SetOptionAvailabilityByNameDto } from './dto/set-option-availability-by-name.dto';
import {
  foldOptionName,
  groupsInSameMenu,
} from './option-availability-by-name';
import {
  builderGroupProblem,
  validBuilderMultiplier,
} from '../orders/builder-pricing';

@Injectable()
export class ModifierGroupsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditLogService: AuditLogService,
    private readonly realtimeService: RealtimeService,
    // OPCIONAL pelo mesmo motivo do ProductsService: um spec que construa o
    // servico sem a propagacao continua valido, e propagacao ausente e melhor
    // que servico que nao sobe.
    @Optional()
    private readonly channelAvailability?: ChannelAvailabilityService,
    /*
     * A CONFIGURACAO, por ultimo e opcional (Loja App v5): so para ler
     * `MEDIA_PUBLIC_BASE_URL`, a origem que toda imagem da loja precisa ter.
     * Sem ela injetada (spec construido por posicao) nenhuma foto de opcao pode
     * ser gravada — que e exatamente o comportamento da instalacao sem
     * armazenamento de imagens ativo.
     */
    @Optional()
    private readonly config?: ConfigService,
  ) {}

  private getBranchId(user: JwtPayload) {
    if (!user.branchId) {
      throw new BadRequestException('Usuário sem filial ativa');
    }

    return user.branchId;
  }

  async findAll(
    user: JwtPayload,
    query: ModifierGroupQueryDto = new ModifierGroupQueryDto(),
  ) {
    const branchId = this.getBranchId(user);
    const search = query.search?.trim();

    return this.prisma.modifierGroup.findMany({
      where: {
        tenantId: user.tenantId,
        branchId,
        ...(query.isActive === undefined ? {} : { isActive: query.isActive }),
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
                  modifiers: {
                    some: {
                      name: {
                        contains: search,
                        mode: 'insensitive',
                      },
                    },
                  },
                },
              ],
            }
          : {}),
      },
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      include: this.groupInclude(),
    });
  }

  async findOne(user: JwtPayload, id: string) {
    const branchId = this.getBranchId(user);
    const group = await this.prisma.modifierGroup.findFirst({
      where: {
        id,
        tenantId: user.tenantId,
        branchId,
      },
      include: this.groupInclude(),
    });

    if (!group) {
      throw new NotFoundException('Grupo de modificadores não encontrado');
    }

    return group;
  }

  async create(user: JwtPayload, dto: CreateModifierGroupDto) {
    const branchId = this.getBranchId(user);
    const name = dto.name.trim();
    this.validateSelectionRules(
      dto.minSelected,
      dto.maxSelected,
      dto.isRequired ?? false,
      dto.pricingMode ?? 'ADDITIVE',
    );
    await this.ensureUniqueGroupName(user.tenantId, branchId, name);
    const builderProblem = builderGroupProblem({
      ...dto,
      pricingMode: dto.pricingMode ?? 'ADDITIVE',
      isRequired: dto.isRequired ?? false,
    });
    if (builderProblem) throw new BadRequestException(builderProblem);

    const group = await this.prisma.modifierGroup.create({
      data: {
        tenantId: user.tenantId,
        branchId,
        name,
        description: this.normalizeOptionalText(dto.description),
        minSelected: dto.minSelected,
        maxSelected: dto.maxSelected,
        isRequired: dto.isRequired ?? false,
        isActive: dto.isActive ?? true,
        sortOrder: dto.sortOrder ?? 0,
        pricingMode: dto.pricingMode ?? 'ADDITIVE',
        builderRole: dto.builderRole ?? 'STANDARD',
      },
    });

    await this.auditLogService.create({
      tenantId: user.tenantId,
      branchId,
      userId: user.sub,
      action: 'modifier_group.created',
      entity: 'ModifierGroup',
      entityId: group.id,
      after: this.toJson(group),
    });

    const fullGroup = await this.findOne(user, group.id);
    this.emit(user, branchId, 'modifier_group.created', fullGroup);
    return fullGroup;
  }

  async update(user: JwtPayload, id: string, dto: UpdateModifierGroupDto) {
    const branchId = this.getBranchId(user);
    const current = await this.findOne(user, id);
    const name = dto.name?.trim();
    const minSelected = dto.minSelected ?? current.minSelected;
    const maxSelected = dto.maxSelected ?? current.maxSelected;
    const isRequired = dto.isRequired ?? current.isRequired;
    const pricingMode = dto.pricingMode ?? current.pricingMode ?? 'ADDITIVE';
    const builderRole = dto.builderRole ?? current.builderRole ?? 'STANDARD';
    const builderProblem = builderGroupProblem({
      builderRole,
      pricingMode,
      minSelected,
      maxSelected,
      isRequired,
    });
    if (builderProblem) throw new BadRequestException(builderProblem);

    this.validateSelectionRules(
      minSelected,
      maxSelected,
      isRequired,
      pricingMode,
    );

    if (name && name.toLocaleLowerCase() !== current.name.toLocaleLowerCase()) {
      await this.ensureUniqueGroupName(user.tenantId, branchId, name, id);
    }

    const data: Prisma.ModifierGroupUncheckedUpdateInput = {};
    if (name !== undefined) data.name = name;
    if (dto.description !== undefined) {
      data.description = this.normalizeOptionalText(dto.description);
    }
    if (dto.minSelected !== undefined) data.minSelected = dto.minSelected;
    if (dto.maxSelected !== undefined) data.maxSelected = dto.maxSelected;
    if (dto.isRequired !== undefined) data.isRequired = dto.isRequired;
    if (dto.isActive !== undefined) data.isActive = dto.isActive;
    if (dto.sortOrder !== undefined) data.sortOrder = dto.sortOrder;
    if (dto.pricingMode !== undefined) data.pricingMode = dto.pricingMode;
    if (dto.builderRole !== undefined) data.builderRole = dto.builderRole;

    await this.prisma.modifierGroup.update({
      where: { id },
      data,
    });

    const group = await this.findOne(user, id);

    await this.auditLogService.create({
      tenantId: user.tenantId,
      branchId,
      userId: user.sub,
      action: 'modifier_group.updated',
      entity: 'ModifierGroup',
      entityId: id,
      before: this.toJson(current),
      after: this.toJson(group),
    });

    this.emit(user, branchId, 'modifier_group.updated', group);
    return group;
  }

  async createModifier(
    user: JwtPayload,
    groupId: string,
    dto: CreateModifierDto,
  ) {
    const branchId = this.getBranchId(user);
    const group = await this.findOne(user, groupId);
    this.validateBuilderMultiplier(
      dto.priceMultiplierBps ?? 10000,
      group.builderRole,
    );
    const name = dto.name.trim();
    await this.ensureUniqueModifierName(user.tenantId, branchId, groupId, name);

    const modifier = await this.prisma.modifier.create({
      data: {
        tenantId: user.tenantId,
        branchId,
        modifierGroupId: groupId,
        name,
        description: this.normalizeOptionalText(dto.description),
        priceCents: dto.priceCents ?? 0,
        priceMultiplierBps: dto.priceMultiplierBps ?? 10000,
        isActive: dto.isActive ?? true,
        sortOrder: dto.sortOrder ?? 0,
        // Loja App v5: a foto da opcao passa pela regra de origem de toda
        // imagem da loja (https + dominio do armazenamento da plataforma).
        imageUrl:
          normalizeImageUrlInput(
            dto.imageUrl,
            'A foto da opcao',
            this.config?.get<string>('MEDIA_PUBLIC_BASE_URL'),
          ) ?? null,
      },
    });

    await this.auditLogService.create({
      tenantId: user.tenantId,
      branchId,
      userId: user.sub,
      action: 'modifier.created',
      entity: 'Modifier',
      entityId: modifier.id,
      after: this.toJson(modifier),
    });

    this.emit(user, branchId, 'modifier.created', modifier);
    return modifier;
  }

  async updateModifier(
    user: JwtPayload,
    groupId: string,
    modifierId: string,
    dto: UpdateModifierDto,
  ) {
    const branchId = this.getBranchId(user);
    assertExpectedPriceHasPrice(dto);
    const current = await this.prisma.modifier.findFirst({
      where: {
        id: modifierId,
        modifierGroupId: groupId,
        tenantId: user.tenantId,
        branchId,
      },
    });

    if (!current) {
      throw new NotFoundException('Modificador não encontrado');
    }
    if (dto.priceMultiplierBps !== undefined) {
      const group = await this.findOne(user, groupId);
      this.validateBuilderMultiplier(dto.priceMultiplierBps, group.builderRole);
    }

    const name = dto.name?.trim();
    if (name && name.toLocaleLowerCase() !== current.name.toLocaleLowerCase()) {
      await this.ensureUniqueModifierName(
        user.tenantId,
        branchId,
        groupId,
        name,
        modifierId,
      );
    }

    const data: Prisma.ModifierUncheckedUpdateInput = {};
    if (name !== undefined) data.name = name;
    if (dto.description !== undefined) {
      data.description = this.normalizeOptionalText(dto.description);
    }
    if (dto.priceCents !== undefined) data.priceCents = dto.priceCents;
    if (dto.priceMultiplierBps !== undefined)
      data.priceMultiplierBps = dto.priceMultiplierBps;
    if (dto.isActive !== undefined) data.isActive = dto.isActive;
    if (dto.sortOrder !== undefined) data.sortOrder = dto.sortOrder;
    if (dto.imageUrl !== undefined) {
      data.imageUrl = normalizeImageUrlInput(
        dto.imageUrl,
        'A foto da opcao',
        this.config?.get<string>('MEDIA_PUBLIC_BASE_URL'),
      );
    }

    const results: ChannelOptionAvailabilityResult[] = [];
    const changes: ChannelOutcomeInput[] = [];
    let channels: ChannelOutcomeView[] = [];
    const modifier = await this.prisma.$transaction(async (tx) => {
      // DESFAZER SEGURO do preco do sabor: mesma regra do produto
      // (`ProductsService.update`). O retrato comparado e o que condiciona a
      // gravacao logo abaixo; uma troca no meio cai no ramo da corrida.
      if (
        dto.expectedPriceCents !== undefined &&
        current.priceCents !== dto.expectedPriceCents
      )
        throw priceChangedConflict(current.priceCents);
      const claimed = await tx.modifier.updateMany({
        where: {
          id: modifierId,
          modifierGroupId: groupId,
          tenantId: user.tenantId,
          branchId,
          updatedAt: current.updatedAt,
          priceCents: current.priceCents,
          isActive: current.isActive,
        },
        data,
      });
      if (claimed.count !== 1) {
        if (dto.expectedPriceCents !== undefined) {
          const fresh = await tx.modifier.findFirst({
            where: {
              id: modifierId,
              modifierGroupId: groupId,
              tenantId: user.tenantId,
              branchId,
            },
            select: { priceCents: true },
          });
          if (fresh && fresh.priceCents !== dto.expectedPriceCents)
            throw priceChangedConflict(fresh.priceCents);
        }
        throw new ConflictException(
          'O complemento mudou enquanto a alteração era aplicada. Atualize e tente novamente.',
        );
      }
      const saved = await tx.modifier.findFirstOrThrow({
        where: {
          id: modifierId,
          tenantId: user.tenantId,
          branchId,
          modifierGroupId: groupId,
        },
      });

      await this.auditLogService.createWithin(tx, {
        tenantId: user.tenantId,
        branchId,
        userId: user.sub,
        action: 'modifier.updated',
        entity: 'Modifier',
        entityId: modifierId,
        before: this.toJson(current),
        after: this.toJson(saved),
      });

      // O "86" DO COMPLEMENTO ATRAVESSA A PORTA (03/09/2026).
      //
      // Ate aqui pausar "Adicionar bacon" na tela mudava so o cardapio daqui: o
      // complemento seguia vendavel no iFood dentro de todos os lanches que o
      // carregam, e o pedido entrava com um adicional que a cozinha nao tem. A
      // homologacao do modulo Catalogo nomeia os dois criterios que fecham isto
      // (PATCH /options/status e /options/price).
      //
      // So propaga o que MUDOU: salvar o formulario sem mexer em disponibilidade
      // ou preco nao pode gastar cota do parceiro nem escrever comando.
      const target = { optionId: modifierId, modifierGroupId: groupId };
      if (
        typeof data.isActive === 'boolean' &&
        data.isActive !== current.isActive
      ) {
        const availabilityResult =
          await this.channelAvailability?.propagateOption(
            tx,
            { tenantId: user.tenantId, branchId },
            target,
            data.isActive,
            {
              reason: data.isActive
                ? 'Complemento disponibilizado no cadastro'
                : 'Complemento marcado como indisponivel no cadastro',
              actorId: user.sub,
              requestedBy: 'cardapio',
            },
          );
        // O escoamento só começa depois que o estado e o comando foram commitados.
        if (availabilityResult) {
          results.push(availabilityResult);
          changes.push({
            change: 'AVAILABILITY',
            outcomes: availabilityResult.outcomes,
          });
        }
      }
      if (
        typeof data.priceCents === 'number' &&
        data.priceCents !== current.priceCents
      ) {
        const priceResult =
          await this.channelAvailability?.propagateOptionPrice(
            tx,
            { tenantId: user.tenantId, branchId },
            target,
            data.priceCents,
            {
              reason: 'Preco do complemento alterado no cadastro',
              actorId: user.sub,
              requestedBy: 'cardapio',
            },
          );
        if (priceResult) {
          results.push(priceResult);
          changes.push({ change: 'PRICE', outcomes: priceResult.outcomes });
        }
      }

      // Para onde foi a troca (app do dono): dentro da transacao, como no
      // produto. So conexoes que PUBLICAM o grupo chegam aqui — a propagacao
      // do complemento ja descarta as outras sem desfecho.
      channels = await describeChannelOutcomes(
        tx,
        { tenantId: user.tenantId, branchId },
        changes,
      );
      return saved;
    });
    for (const result of results)
      this.channelAvailability?.drainNow(result, user);

    this.emit(user, branchId, 'modifier.updated', modifier);
    // `channels` e ADITIVO: o evento segue com o complemento, sem ele.
    return { ...modifier, channels };
  }

  async syncModifierAvailability(
    user: JwtPayload,
    groupId: string,
    modifierId: string,
  ) {
    const branchId = this.getBranchId(user);
    const availability = this.channelAvailability;
    if (!availability)
      throw new ServiceUnavailableException(
        'Sincronização de canais indisponível.',
      );
    const result = await this.prisma.$transaction(
      async (tx) => {
        const [current] = await tx.$queryRaw<
          Array<{ id: string; isActive: boolean }>
        >(Prisma.sql`
        SELECT "id", "isActive" FROM "Modifier"
        WHERE "tenantId"=${user.tenantId} AND "branchId"=${branchId}
          AND "modifierGroupId"=${groupId} AND "id"=${modifierId}
        FOR UPDATE`);
        if (!current) throw new NotFoundException('Modificador não encontrado');
        const propagation = await availability.reapplyOption(
          tx,
          { tenantId: user.tenantId, branchId },
          { optionId: modifierId, modifierGroupId: groupId },
          current.isActive,
          {
            actorId: user.sub,
            reason:
              'Disponibilidade atual reaplicada explicitamente aos canais',
            requestedBy: 'cardapio',
          },
        );
        await this.auditLogService.createWithin(tx, {
          tenantId: user.tenantId,
          branchId,
          userId: user.sub,
          action: 'modifier.availability_sync_requested',
          entity: 'Modifier',
          entityId: modifierId,
          before: { isActive: current.isActive },
          after: this.toJson({
            isActive: current.isActive,
            modifierGroupId: groupId,
            ...propagation,
          }),
        });
        return { isActive: current.isActive, propagation };
      },
      { maxWait: 5_000, timeout: 30_000 },
    );
    this.prisma.deferAfterCommit(() =>
      availability.drainNow(result.propagation, user),
    );
    return {
      optionId: modifierId,
      isActive: result.isActive,
      enqueued: result.propagation.enqueued,
      skipped: result.propagation.outcomes.filter(
        (outcome) => outcome.decision !== 'ENQUEUED',
      ).length,
    };
  }

  /**
   * "ESGOTAR EM TODO LUGAR" (Loja publica 2.0, 17/11/2026).
   *
   * Acabou a calabresa: ela esta no grupo de sabores da pizza grande, no da
   * broto, no do combo, no da promocao de terca. Pausar uma por uma deixava
   * sempre uma esquecida vendendo. Aqui o gesto vale para TODA opcao com o
   * mesmo nome (sem acento, sem caixa) nos grupos do MESMO cardapio da filial
   * (`groupsInSameMenu`: a marca com cardapio proprio e outro cardapio).
   *
   * Uma transacao so: ou todas as opcoes mudam, ou nenhuma. Cada opcao que
   * MUDOU ganha a propria linha de auditoria e o proprio comando ao canal (o
   * mesmo `propagateOption` da pausa de uma opcao); a que ja estava no estado
   * pedido nao gasta nada. Devolve quantas mudaram, para a tela dizer.
   */
  async setAvailabilityByName(
    user: JwtPayload,
    dto: SetOptionAvailabilityByNameDto,
  ) {
    const branchId = this.getBranchId(user);
    const tenantId = user.tenantId;
    const folded = foldOptionName(String(dto.name ?? ''));
    if (!folded || typeof dto.isActive !== 'boolean')
      throw new BadRequestException('Informe o nome da opção e o novo estado.');

    const origin = await this.prisma.modifierGroup.findFirst({
      where: { id: dto.groupId, tenantId, branchId },
      select: { id: true },
    });
    if (!origin) throw new NotFoundException('Grupo não encontrado');

    const groupIds = await this.groupsInSameMenuAs(
      tenantId,
      branchId,
      origin.id,
    );
    const candidates = await this.prisma.modifier.findMany({
      where: { tenantId, branchId, modifierGroupId: { in: groupIds } },
      select: { id: true, name: true, isActive: true, modifierGroupId: true },
    });
    const matches = candidates.filter(
      (option) => foldOptionName(option.name) === folded,
    );
    if (matches.length === 0)
      throw new NotFoundException(
        'Nenhuma opção com esse nome neste cardápio.',
      );
    const toChange = matches.filter(
      (option) => option.isActive !== dto.isActive,
    );

    const results: ChannelOptionAvailabilityResult[] = [];
    const saved = await this.prisma.$transaction(
      async (tx) => {
        if (toChange.length === 0) return [];
        const ids = toChange.map((option) => option.id);
        const claimed = await tx.modifier.updateMany({
          where: {
            tenantId,
            branchId,
            id: { in: ids },
            isActive: !dto.isActive,
          },
          data: { isActive: dto.isActive },
        });
        if (claimed.count !== ids.length)
          throw new ConflictException(
            'Alguma opção mudou enquanto a alteração era aplicada. Atualize e tente novamente.',
          );
        for (const option of toChange) {
          await this.auditLogService.createWithin(tx, {
            tenantId,
            branchId,
            userId: user.sub,
            action: 'modifier.availability_everywhere',
            entity: 'Modifier',
            entityId: option.id,
            before: { isActive: option.isActive },
            after: this.toJson({
              isActive: dto.isActive,
              name: option.name,
              modifierGroupId: option.modifierGroupId,
              requestedName: dto.name.trim(),
              originGroupId: origin.id,
              changedTogether: ids.length,
            }),
          });
          const propagation = await this.channelAvailability?.propagateOption(
            tx,
            { tenantId, branchId },
            { optionId: option.id, modifierGroupId: option.modifierGroupId },
            dto.isActive,
            {
              reason: dto.isActive
                ? 'Complemento disponibilizado em todo lugar'
                : 'Complemento esgotado em todo lugar',
              actorId: user.sub,
              requestedBy: 'cardapio',
            },
          );
          if (propagation) results.push(propagation);
        }
        return tx.modifier.findMany({
          where: { tenantId, branchId, id: { in: ids } },
        });
      },
      { maxWait: 5_000, timeout: 30_000 },
    );
    // O escoamento so comeca depois que o estado e os comandos foram gravados.
    for (const result of results)
      this.channelAvailability?.drainNow(result, user);
    for (const modifier of saved)
      this.emit(user, branchId, 'modifier.updated', modifier);

    return {
      name: dto.name.trim(),
      isActive: dto.isActive,
      matched: matches.length,
      changed: toChange.length,
      groups: new Set(matches.map((option) => option.modifierGroupId)).size,
    };
  }

  /** Ver `groupsInSameMenu`. Toda consulta leva tenantId e branchId. */
  private async groupsInSameMenuAs(
    tenantId: string,
    branchId: string,
    originGroupId: string,
  ): Promise<string[]> {
    const [groups, separated] = await Promise.all([
      this.prisma.modifierGroup.findMany({
        where: { tenantId, branchId },
        select: { id: true },
      }),
      this.prisma.brand.findMany({
        where: { tenantId, branchId, ownMenuAt: { not: null } },
        select: { id: true },
      }),
    ]);
    const groupIds = groups.map((group) => group.id);
    if (separated.length === 0) return groupIds;

    const categoryLinks = await this.prisma.categoryBrand.findMany({
      where: {
        tenantId,
        branchId,
        brandId: { in: separated.map((brand) => brand.id) },
      },
      select: { categoryId: true, brandId: true },
    });
    const brandsOfCategory = new Map<string, string[]>();
    for (const link of categoryLinks) {
      const bucket = brandsOfCategory.get(link.categoryId) ?? [];
      bucket.push(link.brandId);
      brandsOfCategory.set(link.categoryId, bucket);
    }
    const [products, links] = await Promise.all([
      brandsOfCategory.size
        ? this.prisma.product.findMany({
            where: {
              tenantId,
              branchId,
              categoryId: { in: [...brandsOfCategory.keys()] },
            },
            select: { id: true, categoryId: true },
          })
        : Promise.resolve(
            [] as Array<{ id: string; categoryId: string | null }>,
          ),
      this.prisma.productModifierGroup.findMany({
        where: { tenantId, branchId },
        select: { productId: true, modifierGroupId: true },
      }),
    ]);
    const separatedBrandsOfProduct = new Map<string, string[]>();
    for (const product of products) {
      const brands = product.categoryId
        ? brandsOfCategory.get(product.categoryId)
        : undefined;
      if (brands?.length) separatedBrandsOfProduct.set(product.id, brands);
    }
    return groupsInSameMenu({
      originGroupId,
      groupIds,
      links,
      separatedBrandsOfProduct,
    });
  }

  private groupInclude() {
    return {
      modifiers: {
        orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      },
      products: {
        orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
        include: {
          product: {
            select: {
              id: true,
              name: true,
              isActive: true,
              isAvailable: true,
            },
          },
        },
      },
      _count: {
        select: {
          modifiers: true,
          products: true,
        },
      },
    } satisfies Prisma.ModifierGroupInclude;
  }

  private validateBuilderMultiplier(value: number, role?: string) {
    if (
      !validBuilderMultiplier(value) ||
      (role !== 'SIZE' && value !== 10000)
    ) {
      throw new BadRequestException(
        'O multiplicador deve ser de 0,25 a 10 e só pode mudar em opções de tamanho.',
      );
    }
  }

  private validateSelectionRules(
    minSelected: number,
    maxSelected: number,
    isRequired: boolean,
    pricingMode: string = 'ADDITIVE',
  ) {
    if (maxSelected < minSelected) {
      throw new BadRequestException(
        'O máximo de escolhas não pode ser menor que o mínimo',
      );
    }

    if (isRequired && minSelected < 1) {
      throw new BadRequestException(
        'Grupo obrigatório precisa exigir ao menos uma escolha',
      );
    }

    // Loja App v5 (D6): "cobrar so a mais cara" so tem leitura com DUAS ou
    // mais escolhas — com uma, a mais cara e a unica, e o modo nao diz nada.
    if (pricingMode === 'MAX_OF_SELECTED' && maxSelected < 2) {
      throw new BadRequestException(
        'Cobrar só a opção mais cara exige que o grupo aceite ao menos 2 escolhas (meia a meia)',
      );
    }
  }

  private async ensureUniqueGroupName(
    tenantId: string,
    branchId: string,
    name: string,
    ignoreId?: string,
  ) {
    const duplicate = await this.prisma.modifierGroup.findFirst({
      where: {
        tenantId,
        branchId,
        name: {
          equals: name,
          mode: 'insensitive',
        },
        ...(ignoreId ? { NOT: { id: ignoreId } } : {}),
      },
      select: { id: true },
    });

    if (duplicate) {
      // O nome e unico na filial inteira; dentro de uma marca separada o
      // homonimo pode estar na outra loja, fora da lente.
      throw new ConflictException(
        'Já existe um grupo de modificadores com esse nome (pode ser de outra loja)',
      );
    }
  }

  private async ensureUniqueModifierName(
    tenantId: string,
    branchId: string,
    groupId: string,
    name: string,
    ignoreId?: string,
  ) {
    const duplicate = await this.prisma.modifier.findFirst({
      where: {
        tenantId,
        branchId,
        modifierGroupId: groupId,
        name: {
          equals: name,
          mode: 'insensitive',
        },
        ...(ignoreId ? { NOT: { id: ignoreId } } : {}),
      },
      select: { id: true },
    });

    if (duplicate) {
      throw new ConflictException('Já existe uma opção com esse nome no grupo');
    }
  }

  private normalizeOptionalText(value?: string | null) {
    const normalized = value?.trim();
    return normalized ? normalized : null;
  }

  private emit(
    user: JwtPayload,
    branchId: string,
    event: string,
    entity: unknown,
  ) {
    this.realtimeService.emitToBranch(user.tenantId, branchId, event, entity);
    this.realtimeService.emitToBranch(user.tenantId, branchId, 'menu.updated', {
      entity: 'modifier',
    });
  }

  private toJson(value: unknown): Prisma.InputJsonValue {
    return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
  }
}

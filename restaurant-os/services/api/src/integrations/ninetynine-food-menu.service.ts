import {
  connectionCategoryScope,
  connectionProductScope,
} from './connection-brand';
import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { IntegrationEntityType } from '@prisma/client';
import type { JwtPayload } from '../auth/auth.types';
import { AuditLogService } from '../audit/audit.service';
import { PrismaService } from '../database/prisma.service';
import { AdapterRegistryService } from './adapter-registry.service';
import {
  IntegrationAdapterError,
  type AdapterContext,
} from './contracts/integration-adapter';
import { IntegrationConnectionsService } from './integration-connections.service';
import { IntegrationKillSwitchService } from './integration-kill-switch.service';
import { NINETYNINE_FOOD_PROVIDER } from './adapters/ninetynine-food.protocol';

/**
 * CARDAPIO NA 99FOOD: envio INTEIRO (uploadV2), nao o fluxo de diferencas do
 * iFood.
 *
 * O id de cada item na 99Food e o id do PRODUTO no MaWall (`app_item_id`).
 * Assim o pedido que volta traz o proprio produto como referencia e casa
 * sozinho: o envio grava esse vinculo (`IntegrationMapping`) para cada
 * produto que subiu.
 *
 * Fica de fora, com o motivo na previa: produto inativo ou indisponivel,
 * produto do montador de pizza (sabores por fracao ainda nao tem par na
 * 99Food) e produto sem preco e sem complemento pago. Foto nao vai: a 99Food
 * so aceita imagem hospedada pelo endpoint de upload dela.
 */

/** Limites de texto da 99Food (ItemStruct/ContentStruct/CateStruct). */
const ITEM_NAME_MAX = 50;
const ITEM_DESC_MAX = 300;
const CATEGORY_NAME_MAX = 100;
const CONTENT_NAME_MAX = 50;
const MENU_ID = 'mawall';
const UNCATEGORIZED_ID = 'mawall-sem-categoria';

export type NinetyNineFoodMenuSource = {
  categories: Array<{
    id: string;
    name: string;
    sortOrder: number;
    isActive: boolean;
  }>;
  products: Array<{
    id: string;
    name: string;
    description: string | null;
    categoryId: string | null;
    priceCents: number;
    isActive: boolean;
    isAvailable: boolean;
    sortOrder: number;
    builderKind: string;
    /** Preco proprio deste canal (`ProductChannelPrice`), se houver. */
    channelPriceCents: number | null;
    groups: Array<{
      id: string;
      name: string;
      minSelected: number;
      maxSelected: number;
      isRequired: boolean;
      isActive: boolean;
      modifiers: Array<{
        id: string;
        name: string;
        description: string | null;
        priceCents: number;
        isActive: boolean;
      }>;
    }>;
  }>;
};

export type NinetyNineFoodMenu = {
  menus: Array<{
    app_menu_id: string;
    menu_name: string;
    app_category_ids: string[];
  }>;
  categories: Array<{
    app_category_id: string;
    category_name: string;
    app_item_ids: string[];
  }>;
  items: Array<Record<string, unknown>>;
  skipped: Array<{ productId: string; name: string; reason: string }>;
};

/** Monta o cardapio da 99Food. Puro: testado sem banco e sem rede. */
export function buildNinetyNineFoodMenu(
  source: NinetyNineFoodMenuSource,
): NinetyNineFoodMenu {
  const skipped: NinetyNineFoodMenu['skipped'] = [];
  const items: NinetyNineFoodMenu['items'] = [];
  const byCategory = new Map<string, string[]>();
  const activeCategories = new Map(
    source.categories
      .filter((category) => category.isActive)
      .map((category) => [category.id, category]),
  );

  const products = [...source.products].sort(
    (left, right) => left.sortOrder - right.sortOrder,
  );
  for (const product of products) {
    if (!product.isActive) continue;
    if (!product.isAvailable) {
      skipped.push(skip(product, 'Indisponivel agora'));
      continue;
    }
    if (product.builderKind && product.builderKind !== 'NONE') {
      skipped.push(
        skip(product, 'Montador de pizza ainda nao vai para a 99Food'),
      );
      continue;
    }
    const groups = product.groups
      .filter((group) => group.isActive)
      .map((group) => ({
        content: {
          app_content_id: group.id,
          content_name: clip(group.name, CONTENT_NAME_MAX),
          is_required: group.isRequired || group.minSelected > 0 ? 1 : 2,
          quantity_min_permitted: Math.max(0, group.minSelected),
          quantity_max_permitted: Math.max(
            Math.max(0, group.minSelected),
            group.maxSelected,
          ),
          buy_mode: 0,
        },
        sub_item_list: group.modifiers
          .filter((modifier) => modifier.isActive)
          .map((modifier) => ({
            app_sub_item_id: modifier.id,
            sub_item_name: clip(modifier.name, ITEM_NAME_MAX),
            ...(modifier.description
              ? { short_desc: clip(modifier.description, ITEM_DESC_MAX) }
              : {}),
            item_type: 1,
            status: 1,
            price: Math.max(0, modifier.priceCents),
          })),
      }))
      .filter((group) => group.sub_item_list.length > 0);

    const price = product.channelPriceCents ?? product.priceCents;
    const hasPaidOption = groups.some((group) =>
      group.sub_item_list.some((option) => option.price > 0),
    );
    if (price <= 0 && !hasPaidOption) {
      skipped.push(skip(product, 'Sem preco'));
      continue;
    }

    items.push({
      app_item_id: product.id,
      item_name: clip(product.name, ITEM_NAME_MAX),
      ...(product.description
        ? { short_desc: clip(product.description, ITEM_DESC_MAX) }
        : {}),
      item_type: 0,
      // A especificacao diz texto, mas a API real recusa: `price` e int64
      // ("cannot unmarshal string into ... price of type int64").
      price: Math.max(0, price),
      ...(groups.length > 0 ? { content_with_sub_item: groups } : {}),
    });
    const categoryId =
      product.categoryId && activeCategories.has(product.categoryId)
        ? product.categoryId
        : UNCATEGORIZED_ID;
    const list = byCategory.get(categoryId) ?? [];
    list.push(product.id);
    byCategory.set(categoryId, list);
  }

  const orderedCategories = [...activeCategories.values()]
    .sort((left, right) => left.sortOrder - right.sortOrder)
    .filter((category) => byCategory.has(category.id))
    .map((category) => ({
      app_category_id: category.id,
      category_name: clip(category.name, CATEGORY_NAME_MAX),
      app_item_ids: byCategory.get(category.id) ?? [],
    }));
  if (byCategory.has(UNCATEGORIZED_ID)) {
    orderedCategories.push({
      app_category_id: UNCATEGORIZED_ID,
      category_name: 'Outros',
      app_item_ids: byCategory.get(UNCATEGORIZED_ID) ?? [],
    });
  }

  return {
    menus:
      orderedCategories.length > 0
        ? [
            {
              app_menu_id: MENU_ID,
              menu_name: 'Cardapio',
              app_category_ids: orderedCategories.map(
                (category) => category.app_category_id,
              ),
            },
          ]
        : [],
    categories: orderedCategories,
    items,
    skipped,
  };
}

function clip(value: string, max: number): string {
  const text = value.replace(/\s+/g, ' ').trim();
  return text.length > max ? text.slice(0, max).trimEnd() : text;
}

function skip(product: { id: string; name: string }, reason: string) {
  return { productId: product.id, name: product.name, reason };
}

type MenuCapable = {
  uploadMenu?: (
    context: AdapterContext,
    menu: { menus: unknown[]; categories: unknown[]; items: unknown[] },
  ) => Promise<{ taskId: string | null }>;
  menuTask?: (
    context: AdapterContext,
    taskId: string,
  ) => Promise<{ status: number | null; message: string | null }>;
};

@Injectable()
export class NinetyNineFoodMenuService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly connections: IntegrationConnectionsService,
    private readonly registry: AdapterRegistryService,
    private readonly audit: AuditLogService,
    private readonly killSwitch: IntegrationKillSwitchService,
  ) {}

  /** O que subiria agora: contagens e o que fica de fora, sem rede. */
  async preview(user: JwtPayload, publicId: string) {
    const { branchId, connection } = await this.scope(user, publicId);
    const menu = buildNinetyNineFoodMenu(
      await this.loadSource(
        user.tenantId,
        branchId,
        connection.id,
        connection.brandId,
      ),
    );
    return summary(menu);
  }

  /** Envia o cardapio inteiro e grava o vinculo produto <-> item. */
  async upload(user: JwtPayload, publicId: string) {
    const { branchId, connection, adapter } = await this.scope(user, publicId);
    if (typeof adapter.uploadMenu !== 'function') {
      throw new NotFoundException('Esta conexao nao envia cardapio.');
    }
    // Enviar cardapio e escrita no provedor: mesma trava da pausa e do aceite.
    await this.killSwitch.assert(
      { tenantId: user.tenantId, connectionId: connection.id },
      'COMMAND_PROVIDER',
    );
    const menu = buildNinetyNineFoodMenu(
      await this.loadSource(
        user.tenantId,
        branchId,
        connection.id,
        connection.brandId,
      ),
    );
    if (menu.items.length === 0) {
      throw new BadRequestException({
        code: 'NINETYNINE_FOOD_MENU_EMPTY',
        message: 'Nenhum produto pode subir agora (veja os motivos na previa).',
      });
    }
    let taskId: string | null;
    try {
      ({ taskId } = await adapter.uploadMenu(
        this.connections.context(connection),
        { menus: menu.menus, categories: menu.categories, items: menu.items },
      ));
    } catch (error) {
      throw partnerError(error, 'NINETYNINE_FOOD_MENU_UPLOAD_FAILED');
    }
    const linked = await this.linkProducts(
      user,
      branchId,
      connection.id,
      menu.items.map((item) => ({
        productId: String(item.app_item_id),
        name: String(item.item_name),
      })),
    );
    await this.audit.create({
      tenantId: user.tenantId,
      branchId,
      userId: user.sub,
      action: 'ninetynine_food.menu_uploaded',
      entity: 'IntegrationConnection',
      entityId: connection.id,
      after: {
        taskId,
        items: menu.items.length,
        categories: menu.categories.length,
        skipped: menu.skipped.length,
        linked,
      },
      metadata: { provider: connection.provider, publicId },
    });
    return { taskId, linked, ...summary(menu) };
  }

  /** Andamento da tarefa: 0 esperando, 1 ok, 2 falhou, 3 vai repetir, 4 rodando. */
  async task(user: JwtPayload, publicId: string, taskId: string) {
    const { connection, adapter } = await this.scope(user, publicId);
    if (!/^[0-9A-Za-z_-]{1,64}$/.test(taskId)) {
      throw new BadRequestException('Tarefa invalida.');
    }
    if (typeof adapter.menuTask !== 'function') {
      throw new NotFoundException('Esta conexao nao envia cardapio.');
    }
    let result: { status: number | null; message: string | null };
    try {
      result = await adapter.menuTask(
        this.connections.context(connection),
        taskId,
      );
    } catch (error) {
      throw partnerError(error, 'NINETYNINE_FOOD_MENU_TASK_UNAVAILABLE');
    }
    return { taskId, status: result.status, message: result.message };
  }

  private async scope(user: JwtPayload, publicId: string) {
    if (!user.branchId) {
      throw new BadRequestException('Usuario sem filial ativa.');
    }
    const branchId = user.branchId;
    const connection = await this.connections.findScoped(
      user.tenantId,
      branchId,
      publicId,
    );
    this.connections.assertManagementScope(connection);
    if (connection.provider !== NINETYNINE_FOOD_PROVIDER) {
      throw new NotFoundException('Integracao nao encontrada.');
    }
    const adapter = this.registry.get(
      connection.provider,
      connection.adapterVersion,
    ) as unknown as MenuCapable;
    return { branchId, connection, adapter };
  }

  /**
   * So o cardapio DESTA loja: com marca, as categorias da marca; sem marca, a
   * loja principal. O mesmo recorte do iFood — uma filial com 3 marcas tem 3
   * lojas na 99Food e nenhuma recebe produto da outra.
   */
  private async loadSource(
    tenantId: string,
    branchId: string,
    connectionId: string,
    brandId: string | null | undefined,
  ): Promise<NinetyNineFoodMenuSource> {
    const [categories, products] = await Promise.all([
      this.prisma.category.findMany({
        where: { tenantId, branchId, ...connectionCategoryScope(brandId) },
        select: { id: true, name: true, sortOrder: true, isActive: true },
      }),
      this.prisma.product.findMany({
        where: {
          tenantId,
          branchId,
          isActive: true,
          ...connectionProductScope(brandId),
        },
        select: {
          id: true,
          name: true,
          description: true,
          categoryId: true,
          priceCents: true,
          isActive: true,
          isAvailable: true,
          sortOrder: true,
          builderKind: true,
          channelPrices: {
            where: { connectionId },
            select: { priceCents: true },
            take: 1,
          },
          modifierGroups: {
            orderBy: { sortOrder: 'asc' },
            select: {
              modifierGroup: {
                select: {
                  id: true,
                  name: true,
                  minSelected: true,
                  maxSelected: true,
                  isRequired: true,
                  isActive: true,
                  modifiers: {
                    orderBy: { sortOrder: 'asc' },
                    select: {
                      id: true,
                      name: true,
                      description: true,
                      priceCents: true,
                      isActive: true,
                    },
                  },
                },
              },
            },
          },
        },
      }),
    ]);
    return {
      categories,
      products: products.map((product) => ({
        id: product.id,
        name: product.name,
        description: product.description,
        categoryId: product.categoryId,
        priceCents: product.priceCents,
        isActive: product.isActive,
        isAvailable: product.isAvailable,
        sortOrder: product.sortOrder,
        builderKind: product.builderKind,
        channelPriceCents: product.channelPrices[0]?.priceCents ?? null,
        groups: product.modifierGroups.map((link) => link.modifierGroup),
      })),
    };
  }

  /**
   * Vinculo produto <-> item da 99Food (id do item = id do produto). Produto
   * que ja tem esse vinculo fica como esta; outro vinculo vivo do mesmo
   * produto nesta conexao e arquivado — o cardapio enviado passa a ser a
   * verdade.
   */
  private async linkProducts(
    user: JwtPayload,
    branchId: string,
    connectionId: string,
    items: Array<{ productId: string; name: string }>,
  ): Promise<number> {
    return this.prisma.$transaction(async (tx) => {
      const connection = await tx.integrationConnection.findUnique({
        where: { id: connectionId, tenantId: user.tenantId },
        select: { executionRevision: true },
      });
      const live = await tx.integrationMapping.findMany({
        where: {
          tenantId: user.tenantId,
          branchId,
          connectionId,
          externalEntityType: IntegrationEntityType.PRODUCT,
          localEntityType: 'Product',
          archivedAt: null,
        },
        select: { id: true, externalId: true, localEntityId: true },
      });
      const now = new Date();
      let created = 0;
      for (const item of items) {
        const own = live.filter((row) => row.localEntityId === item.productId);
        if (own.length === 1 && own[0].externalId === item.productId) continue;
        if (own.length > 0) {
          await tx.integrationMapping.updateMany({
            where: {
              id: { in: own.map((row) => row.id) },
              tenantId: user.tenantId,
              branchId,
              connectionId,
              archivedAt: null,
            },
            data: {
              archivedAt: now,
              archivedBy: user.sub,
              archiveReason: 'Cardapio enviado a 99Food',
            },
          });
        }
        await tx.integrationMapping.create({
          data: {
            tenantId: user.tenantId,
            branchId,
            connectionId,
            executionRevision: connection?.executionRevision ?? 1,
            externalEntityType: IntegrationEntityType.PRODUCT,
            externalId: item.productId,
            localEntityType: 'Product',
            localEntityId: item.productId,
            createdBy: user.sub,
            metadata: {
              source: 'ninetynine-food-menu',
              partnerName: item.name,
            },
          },
        });
        created += 1;
      }
      return created;
    });
  }
}

function summary(menu: NinetyNineFoodMenu) {
  return {
    items: menu.items.length,
    categories: menu.categories.length,
    skipped: menu.skipped,
  };
}

/**
 * Recusa ou falha da 99Food -> 400 com o codigo e a mensagem dela. Sem isto o
 * erro do adapter subia como 500 e a tela dizia "servico indisponivel".
 */
function partnerError(error: unknown, fallbackCode: string) {
  const code =
    error instanceof IntegrationAdapterError ? error.code : fallbackCode;
  const message =
    error instanceof Error && error.message
      ? error.message.slice(0, 300)
      : 'A 99Food nao respondeu.';
  return new BadRequestException({ code, message });
}
